-- Stage A compatibility preparation for private tracking preferences.
-- This additive migration does not revoke profiles SELECT; direct reads remain exposed until
-- the separately reviewed Stage B enforcement migration is deployed.

create function public.read_my_profile_tracking_preferences()
returns table (
  share_tracking boolean,
  protein_target_g integer,
  calorie_target integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
begin
  if caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  return query
  select p.share_tracking, p.protein_target_g, p.calorie_target
  from public.profiles p
  where p.id = caller_id;
end;
$$;
revoke all on function public.read_my_profile_tracking_preferences()
  from public, anon, authenticated;
grant execute on function public.read_my_profile_tracking_preferences()
  to authenticated;

create function public.read_linked_member_tracking_preferences(target_member_id uuid)
returns table (
  share_tracking boolean,
  protein_target_g integer,
  calorie_target integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
begin
  if caller_id is null or target_member_id is null or target_member_id = caller_id then
    return;
  end if;

  -- Tracking preferences are shared only through the existing approved trainer boundary.
  -- In particular, a nutrition education capability or admin role does not grant this access.
  if not (select private.has_professional_capability(caller_id, 'fitness_training'))
     or not (select private.can_view_tracking(target_member_id)) then
    return;
  end if;

  return query
  select p.share_tracking, p.protein_target_g, p.calorie_target
  from public.profiles p
  join public.coach_members cm
    on cm.member_id = p.id
   and cm.coach_id = caller_id
  where p.id = target_member_id
    and p.role::text = 'member'
    and (select private.can_view_tracking(target_member_id));
end;
$$;
revoke all on function public.read_linked_member_tracking_preferences(uuid)
  from public, anon, authenticated;
grant execute on function public.read_linked_member_tracking_preferences(uuid)
  to authenticated;

create function public.list_linked_member_identities()
returns table (id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
begin
  if caller_id is null
     or not (
       (select private.has_professional_capability(caller_id, 'fitness_training'))
       or (select private.has_professional_capability(caller_id, 'nutrition_education'))
     ) then
    return;
  end if;

  -- No input IDs: return only the caller's current linked member identities.
  return query
  select p.id, p.display_name
  from public.coach_members cm
  join public.profiles p on p.id = cm.member_id
  where cm.coach_id = caller_id
    and p.role::text = 'member'
  order by p.display_name, p.id;
end;
$$;
revoke all on function public.list_linked_member_identities()
  from public, anon, authenticated;
grant execute on function public.list_linked_member_identities()
  to authenticated;
