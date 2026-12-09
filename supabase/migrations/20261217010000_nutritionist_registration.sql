-- Nutritionist self-registration on the professional registration foundation (20261216010000).
--
-- A Nutritionist pays the Nutritionist plan at registration, verifies their email, finishes
-- onboarding and activates like a Coach. Activation does NOT approve nutrition_education: that
-- capability stays requested until GYMX2 approves a verified credential with the exact
-- professional_classification and US state (private.has_professional_capability, 20261205010000).
-- Until then the account is active and the profile is published, but nutrition authoring, the
-- Nutritionist tools and nutrition discovery stay locked (owner decision, 2026-12-09).
--
-- Security notes (for review before this ships):
--   * Role change stays server-side: complete_coach_registration() sets role = 'coach' only for a
--     Member-role applicant with a confirmed email and a paid membership that covers their plan.
--   * activate_coach_account() approves fitness_training only for the Coach and combined plans.
--     It never approves nutrition_education.

-- Any professional applicant (Coach, Nutritionist, or combined) can register once paid. The plan
-- is read from the signup request and fixed here; payment must cover it.
create or replace function public.complete_coach_registration()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  current_role_value public.user_role;
  requested boolean;
  plan_value text;
begin
  if caller is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 0));
  select role, coach_requested
    into current_role_value, requested
  from public.profiles where id = caller for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.coach_activations a where a.coach_id = caller) then
    return 'registered';
  end if;
  plan_value := private.registration_plan(caller);
  if current_role_value <> 'member' or not requested or plan_value is null then
    return 'not_applicant';
  end if;
  if not exists (
    select 1 from auth.users u where u.id = caller and u.email_confirmed_at is not null
  ) then
    return 'email_unverified';
  end if;
  if not private.coach_membership_paid(caller) then
    return 'payment_required';
  end if;

  update public.profiles set role = 'coach', coach_requested = false where id = caller;
  insert into public.coach_activations (coach_id, plan) values (caller, plan_value);
  return 'registered';
end;
$$;

create or replace function public.activate_coach_account()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  activation public.coach_activations%rowtype;
  cap_id uuid;
begin
  if caller is null or not private.has_role(caller, 'coach') then
    raise exception 'Coach access required' using errcode = '42501';
  end if;
  select * into activation from public.coach_activations
  where coach_id = caller for update;
  if not found then
    raise exception 'This account was set up by GYMX2. Submit your profile for review instead.'
      using errcode = 'P0001';
  end if;
  if activation.activated_at is not null then
    return 'active';
  end if;
  if not exists (
    select 1 from auth.users u where u.id = caller and u.email_confirmed_at is not null
  ) then
    raise exception 'Verify your email first' using errcode = 'P0001';
  end if;
  if not private.coach_membership_paid(caller) then
    raise exception 'Your membership payment is not confirmed yet' using errcode = 'P0001';
  end if;

  perform private.publish_coach_draft(caller);

  -- Fitness coaching is not a regulated title, so the Coach plans unlock it at activation.
  -- Nutrition education is never approved here: it needs an approved credential for the state.
  if activation.plan in ('coach', 'coach_nutritionist') then
    insert into public.coach_professional_capabilities (
      coach_id, capability, classification, status, source, reviewed_by, reviewed_at, review_note
    ) values (
      caller, 'fitness_training', 'fitness_trainer', 'approved', 'coach_activation',
      null, now(), 'Activated after paid registration and onboarding.'
    )
    on conflict (coach_id, capability, classification, jurisdiction_region) do update
      set status = 'approved', source = 'coach_activation', reviewed_by = null, reviewed_at = now(),
          review_note = 'Activated after paid registration and onboarding.', updated_at = now()
    returning id into cap_id;
    insert into public.coach_professional_capability_events (capability_id, actor_id, action, note)
    values (cap_id, caller, 'approved', 'Activated after paid registration and onboarding.');
  end if;

  update public.coach_activations
  set onboarding_completed_at = now(), activated_at = now(), updated_at = now()
  where coach_id = caller;
  return 'activated';
end;
$$;

revoke all on function public.complete_coach_registration(), public.activate_coach_account()
  from public, anon;
grant execute on function public.complete_coach_registration(), public.activate_coach_account()
  to authenticated;
