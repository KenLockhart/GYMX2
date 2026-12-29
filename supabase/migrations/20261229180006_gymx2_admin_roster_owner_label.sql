-- Keep the owner designation separate from the Admin role and billing state.
-- Old deployments can still read admin_registration_roster() during rollout.
create or replace function public.admin_registration_roster_with_owner()
returns table (
  id uuid, email text, display_name text, role public.user_role, coach_requested boolean,
  created_at timestamptz, requested_professional_classification text, requested_professional_region text,
  access_state text, email_verified boolean, registration_plan text, is_owner boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  return query
    select r.*, s.user_id is not null
    from public.admin_registration_roster() r
    left join private.site_owner s on s.user_id=r.id and r.role='admin';
end $$;
revoke all on function public.admin_registration_roster_with_owner() from public, anon;
grant execute on function public.admin_registration_roster_with_owner() to authenticated;
notify pgrst,'reload schema';
