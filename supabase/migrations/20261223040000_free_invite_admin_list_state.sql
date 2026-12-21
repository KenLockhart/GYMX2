begin;

create or replace function private.free_invite_effective_status(
  target_status text,
  target_expires_at timestamptz
)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when target_status = 'pending'
      and target_expires_at is not null
      and target_expires_at <= now()
      then 'expired'
    else target_status
  end;
$$;
revoke all on function private.free_invite_effective_status(text, timestamptz) from public, anon, authenticated, service_role;

create or replace function private.free_invite_admin_projection(target_invite_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', fi.id,
    'email', fi.email,
    'first_name', fi.first_name,
    'last_name', fi.last_name,
    'role', fi.role,
    'duration_months', fi.duration_months,
    'is_lifetime', fi.is_lifetime,
    'status', private.free_invite_effective_status(fi.status, fi.expires_at),
    'sent_by_email', coalesce(u.email::text, 'Former administrator'),
    'sent_at', fi.sent_at,
    'expires_at', fi.expires_at,
    'comp_started_at', fi.comp_started_at,
    'comp_ends_at', fi.comp_ends_at,
    'early_end_at', fi.early_end_at,
    'created_at', fi.created_at,
    'updated_at', fi.updated_at
  )
  from public.free_invites fi
  left join auth.users u on u.id = fi.created_by
  where fi.id = target_invite_id;
$$;
revoke all on function private.free_invite_admin_projection(uuid) from public, anon, authenticated, service_role;

create or replace function public.admin_list_free_invites(
  target_role text default null,
  target_duration text default null,
  target_status text default null,
  target_sent_by text default null,
  target_from timestamptz default null,
  target_to timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if target_role is not null and target_role not in ('member', 'coach', 'nutritionist', 'coach_nutritionist') then
    raise exception 'Invalid invite role' using errcode = '22023';
  end if;
  if target_duration is not null and target_duration not in ('1', '3', '6', '12', 'lifetime') then
    raise exception 'Invalid invite duration' using errcode = '22023';
  end if;
  if target_status is not null and target_status not in ('pending', 'accepted', 'expired', 'revoked', 'active_comp', 'converted', 'ended') then
    raise exception 'Invalid invite status' using errcode = '22023';
  end if;
  if target_sent_by is not null and char_length(lower(btrim(target_sent_by))) not between 3 and 320 then
    raise exception 'Invalid sender email' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(private.free_invite_admin_projection(fi.id) order by fi.sent_at desc nulls last, fi.created_at desc), '[]'::jsonb)
    into result
  from public.free_invites fi
  where (target_role is null or fi.role = target_role)
    and (target_duration is null or
      (target_duration = 'lifetime' and fi.is_lifetime) or
      (target_duration <> 'lifetime' and fi.duration_months = target_duration::smallint))
    and (target_status is null or private.free_invite_effective_status(fi.status, fi.expires_at) = target_status)
    and (target_sent_by is null or exists (
      select 1 from auth.users sender
      where sender.id = fi.created_by and lower(btrim(sender.email)) = lower(btrim(target_sent_by))
    ))
    and (target_from is null or coalesce(fi.sent_at, fi.created_at) >= target_from)
    and (target_to is null or coalesce(fi.sent_at, fi.created_at) < target_to + interval '1 day');
  return result;
end;
$$;
revoke all on function public.admin_list_free_invites(text, text, text, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_list_free_invites(text, text, text, text, timestamptz, timestamptz) to authenticated;

commit;