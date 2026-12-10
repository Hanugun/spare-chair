begin;

-- Groups can say a guest is welcome to just listen.
alter table public.spare_chairs add column listen_in boolean not null default false;

create function public.spare_chair_open(
  p_id uuid, p_room text, p_host text, p_spot text, p_topic text, p_opener text,
  p_category text, p_key uuid, p_is_group boolean, p_listen_in boolean
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  chair public.spare_chairs;
begin
  chair := jsonb_populate_record(null::public.spare_chairs, public.spare_chair_open(
    p_id, p_room, p_host, p_spot, p_topic, p_opener, p_category, p_key, p_is_group));
  if coalesce(p_listen_in, false) and chair.is_group and not chair.listen_in and chair.state = 'open' then
    update public.spare_chairs set listen_in = true, version = version + 1
      where id = chair.id returning * into chair;
  end if;
  return to_jsonb(chair);
end;
$$;

revoke all on function public.spare_chair_open(uuid, text, text, text, text, text, text, uuid, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.spare_chair_open(uuid, text, text, text, text, text, text, uuid, boolean, boolean)
  to anon, authenticated;

-- Either the host or the guest can confirm that they found each other.
create or replace function public.spare_chair_change(
  p_id uuid, p_key uuid, p_action text, p_ticket uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  chair public.spare_chairs;
  keys spare_chair_private.access;
  right_now timestamptz;
begin
  if p_key is null or p_action is null or p_action not in ('claim', 'release', 'meet', 'close') then
    raise exception 'This chair action is unavailable.';
  end if;

  select * into chair from public.spare_chairs where id = p_id for update;
  right_now := clock_timestamp();
  if not found or chair.expires_at <= right_now or chair.state in ('met', 'closed') then
    raise exception 'This chair is no longer open.';
  end if;

  select * into strict keys from spare_chair_private.access where chair_id = chair.id;

  if p_action = 'claim' then
    if keys.host_key = p_key then
      raise exception 'You are hosting this chair.';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(chair.room || ':guest:' || p_key::text, 0));
    right_now := clock_timestamp();
    if chair.expires_at <= right_now then
      raise exception 'This chair is no longer open.';
    end if;

    if chair.state = 'held' and chair.held_until > right_now then
      if keys.guest_key = p_key then
        return to_jsonb(chair);
      end if;
      raise exception 'Someone else just took this chair.';
    end if;

    if exists (
      select 1 from public.spare_chairs s
      join spare_chair_private.access a on a.chair_id = s.id
      where a.guest_key = p_key and s.room = chair.room and s.id <> chair.id
        and s.state = 'held' and s.held_until > right_now
    ) then
      raise exception 'You already have a seat held in this room.';
    end if;

    update spare_chair_private.access set guest_key = p_key where chair_id = chair.id;
    update public.spare_chairs
      set state = 'held', ticket_id = gen_random_uuid(),
          held_until = least(right_now + interval '3 minutes', expires_at),
          version = version + 1
      where id = chair.id returning * into chair;
    return to_jsonb(chair);
  end if;

  if p_action = 'release' then
    if chair.state <> 'held' or keys.guest_key is distinct from p_key
      or chair.ticket_id is distinct from p_ticket or chair.held_until <= right_now then
      raise exception 'This ticket has expired.';
    end if;

    update spare_chair_private.access set guest_key = null where chair_id = chair.id;
    update public.spare_chairs
      set state = 'open', ticket_id = null, held_until = null, version = version + 1
      where id = chair.id returning * into chair;
    return to_jsonb(chair);
  end if;

  if p_action = 'meet' then
    if keys.host_key is distinct from p_key and keys.guest_key is distinct from p_key then
      raise exception 'Only the host or guest can confirm this meeting.';
    end if;
    if chair.state <> 'held' or chair.held_until <= right_now or chair.ticket_id is distinct from p_ticket then
      raise exception 'This ticket has expired.';
    end if;
    update public.spare_chairs set state = 'met', held_until = null, version = version + 1
      where id = chair.id returning * into chair;
    return to_jsonb(chair);
  end if;

  if keys.host_key is distinct from p_key then
    raise exception 'Only the host can change this chair.';
  end if;

  update public.spare_chairs
    set state = 'closed', ticket_id = null, held_until = null, version = version + 1
    where id = chair.id returning * into chair;
  return to_jsonb(chair);
end;
$$;

commit;
