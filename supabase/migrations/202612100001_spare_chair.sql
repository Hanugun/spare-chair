begin;

create schema spare_chair_private;
revoke all on schema spare_chair_private from public, anon, authenticated;

create table public.spare_chairs (
  id uuid primary key,
  room text not null check (room ~ '^[a-z0-9][a-z0-9-]{1,31}$'),
  host_name text not null check (char_length(host_name) between 1 and 28),
  spot text not null check (char_length(spot) between 2 and 64),
  topic text not null check (char_length(topic) between 4 and 78),
  opener text not null check (char_length(opener) between 4 and 108),
  category text not null check (category in ('play', 'build', 'chill')),
  state text not null default 'open' check (state in ('open', 'held', 'met', 'closed')),
  ticket_id uuid,
  held_until timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null default (statement_timestamp() + interval '20 minutes'),
  version integer not null default 1,
  check ((state = 'held') = (held_until is not null)),
  check ((state in ('held', 'met')) = (ticket_id is not null))
);

create table spare_chair_private.access (
  chair_id uuid primary key references public.spare_chairs(id) on delete cascade,
  host_key uuid not null,
  guest_key uuid
);

create index spare_chairs_room_created on public.spare_chairs (room, created_at desc);
create index spare_chair_access_host on spare_chair_private.access (host_key);
create index spare_chair_access_guest on spare_chair_private.access (guest_key)
  where guest_key is not null;

alter table public.spare_chairs enable row level security;
revoke all on public.spare_chairs from public, anon, authenticated;
grant select on public.spare_chairs to anon, authenticated;
create policy "Read current invitations" on public.spare_chairs
  for select to anon, authenticated using (expires_at > statement_timestamp());

alter table spare_chair_private.access enable row level security;
revoke all on spare_chair_private.access from public, anon, authenticated;

create function public.spare_chair_open(
  p_id uuid, p_room text, p_host text, p_spot text, p_topic text, p_opener text,
  p_category text, p_key uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  chair public.spare_chairs;
begin
  if p_id is null or p_room is null or p_key is null then
    raise exception 'The chair is missing its room or browser ID.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_room || ':host:' || p_key::text, 0));

  select s.* into chair
    from public.spare_chairs s
    join spare_chair_private.access a on a.chair_id = s.id
    where s.id = p_id and a.host_key = p_key;
  if found then
    return to_jsonb(chair);
  end if;

  if exists (
    select 1 from public.spare_chairs s
    join spare_chair_private.access a on a.chair_id = s.id
    where a.host_key = p_key and s.room = p_room
      and s.state in ('open', 'held') and s.expires_at > clock_timestamp()
  ) then
    raise exception 'You already have a chair open in this room.';
  end if;

  insert into public.spare_chairs (id, room, host_name, spot, topic, opener, category)
    values (p_id, p_room, btrim(p_host), btrim(p_spot), btrim(p_topic), btrim(p_opener), p_category)
    returning * into chair;
  insert into spare_chair_private.access (chair_id, host_key) values (chair.id, p_key);
  return to_jsonb(chair);
end;
$$;

create function public.spare_chair_change(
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

  if keys.host_key is distinct from p_key then
    raise exception 'Only the host can change this chair.';
  end if;

  if p_action = 'meet' then
    if chair.state <> 'held' or chair.held_until <= right_now or chair.ticket_id is distinct from p_ticket then
      raise exception 'This ticket has expired.';
    end if;
    update public.spare_chairs set state = 'met', held_until = null, version = version + 1
      where id = chair.id returning * into chair;
  else
    update public.spare_chairs
      set state = 'closed', ticket_id = null, held_until = null, version = version + 1
      where id = chair.id returning * into chair;
  end if;

  return to_jsonb(chair);
end;
$$;

create function public.spare_chair_mine(p_room text, p_key uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'host', (
      select to_jsonb(s) from public.spare_chairs s
      join spare_chair_private.access a on a.chair_id = s.id
      where s.room = p_room and a.host_key = p_key
        and s.expires_at > statement_timestamp() and s.state in ('open', 'held')
      order by s.created_at desc limit 1
    ),
    'guest', (
      select to_jsonb(s) from public.spare_chairs s
      join spare_chair_private.access a on a.chair_id = s.id
      where s.room = p_room and a.guest_key = p_key
        and s.state = 'held' and s.held_until > statement_timestamp()
      order by s.held_until desc limit 1
    )
  );
$$;

revoke all on function public.spare_chair_open(uuid, text, text, text, text, text, text, uuid)
  from public, anon, authenticated;
revoke all on function public.spare_chair_change(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.spare_chair_mine(text, uuid) from public, anon, authenticated;
grant execute on function public.spare_chair_open(uuid, text, text, text, text, text, text, uuid)
  to anon, authenticated;
grant execute on function public.spare_chair_change(uuid, uuid, text, uuid) to anon, authenticated;
grant execute on function public.spare_chair_mine(text, uuid) to anon, authenticated;

alter publication supabase_realtime add table public.spare_chairs;

commit;
