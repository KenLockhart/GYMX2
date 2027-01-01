-- House access and directory visibility are independent. Only an explicit
-- staff-managed entry hides a coach. Account and billing records are untouched.
create table private.hidden_coach_profiles (
  coach_id uuid primary key references public.profiles(id) on delete cascade,
  hidden_at timestamptz not null default now(),
  hidden_by uuid references public.profiles(id) on delete set null
);
create index hidden_coach_profiles_hidden_by_idx on private.hidden_coach_profiles (hidden_by);
alter table private.hidden_coach_profiles enable row level security;
revoke all on table private.hidden_coach_profiles from public, anon, authenticated, service_role;

create function private.coach_profile_is_hidden(target_coach_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.hidden_coach_profiles h where h.coach_id = target_coach_id
  );
$$;
revoke all on function private.coach_profile_is_hidden(uuid) from public, anon, authenticated, service_role;
grant execute on function private.coach_profile_is_hidden(uuid) to authenticated;

-- The onboarding matcher reads profiles directly. Keep self and admin reads
-- subject to all existing policies, while suppressing hidden coach rows for others.
create policy "Respect hidden coach profiles" on public.profiles
as restrictive for select to authenticated
using (
  role <> 'coach'
  or id = (select auth.uid())
  or (select private.is_admin())
  or not private.coach_profile_is_hidden(id)
);

-- Security-definer directory functions bypass profile RLS. Check the same
-- list before applying the existing activation and good-standing rules.
CREATE OR REPLACE FUNCTION private.coach_publicly_visible(target_coach_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when private.coach_profile_is_hidden(target_coach_id) then false
    when not exists (
      select 1 from public.coach_activations a where a.coach_id = target_coach_id
    ) then true
    else exists (
      select 1 from public.coach_activations a
      where a.coach_id = target_coach_id and a.activated_at is not null
    ) and private.coach_in_good_standing(target_coach_id)
  end;
$function$;
