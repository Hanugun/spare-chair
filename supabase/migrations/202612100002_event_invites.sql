begin;

alter table public.spare_chairs add column is_group boolean not null default false;

create function public.spare_chair_open(
  p_id uuid, p_room text, p_host text, p_spot text, p_topic text, p_opener text,
  p_category text, p_key uuid, p_is_group boolean
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  chair public.spare_chairs;
begin
  if p_id is null or p_room is null or p_key is null then
    raise exception 'The invitation is missing its event or browser ID.';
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
    raise exception 'You already have an invitation open at this event.';
  end if;

  insert into public.spare_chairs (id, room, host_name, spot, topic, opener, category, is_group)
    values (p_id, p_room, btrim(p_host), btrim(p_spot), btrim(p_topic), btrim(p_opener), p_category, coalesce(p_is_group, false))
    returning * into chair;
  insert into spare_chair_private.access (chair_id, host_key) values (chair.id, p_key);
  return to_jsonb(chair);
end;
$$;

-- Old app builds can still open a solo invitation.
create or replace function public.spare_chair_open(
  p_id uuid, p_room text, p_host text, p_spot text, p_topic text, p_opener text,
  p_category text, p_key uuid
) returns jsonb
language sql security invoker set search_path = ''
as $$
  select public.spare_chair_open(p_id, p_room, p_host, p_spot, p_topic, p_opener, p_category, p_key, false);
$$;

revoke all on function public.spare_chair_open(uuid, text, text, text, text, text, text, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.spare_chair_open(uuid, text, text, text, text, text, text, uuid, boolean)
  to anon, authenticated;

commit;
