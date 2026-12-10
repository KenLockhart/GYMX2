-- Coach self-registration, activation and per-credential review (P0, 2026-12-09).
--
-- Account states are kept apart:
--   role                profiles.role ('member' while applying, 'coach' once registered)
--   email verification  auth.users.email_confirmed_at
--   membership payment  platform_memberships / platform_test_entitlements, a professional tier
--                       ('coach', 'nutritionist' or 'coach_nutritionist') matching the plan chosen
--                       at signup (coach_activations.plan once registered)
--   onboarding          coach_activations.onboarding_completed_at
--   activation          coach_activations.activated_at
--   credential reviews  coach_credentials.status, one per credential
-- Credential review never changes role, membership or activation, and activation never waits for a
-- credential. Coaches made by an Admin before this change have no coach_activations row and keep
-- today's behaviour (no Coach fee, no lapse rule, Admin profile review).

-- 1. Professional tiers on the existing platform membership ----------------------------------------
-- One subscription per account. A professional plan is Coach, Nutritionist or Coach + Nutritionist
-- (one combined subscription, never two). The app sells only the Coach plan until the Nutritionist
-- and combined journeys ship; the database accepts all three so they need no second tier change.
alter table public.platform_memberships drop constraint platform_memberships_tier_check;
alter table public.platform_memberships add constraint platform_memberships_tier_check
  check (tier in ('regular', 'premium', 'coach', 'nutritionist', 'coach_nutritionist'));
alter table public.platform_test_entitlements drop constraint platform_test_entitlements_tier_check;
alter table public.platform_test_entitlements add constraint platform_test_entitlements_tier_check
  check (tier in ('regular', 'premium', 'coach', 'nutritionist', 'coach_nutritionist'));
alter table public.platform_checkout_attempts drop constraint platform_checkout_attempts_tier_check;
alter table public.platform_checkout_attempts add constraint platform_checkout_attempts_tier_check
  check (tier in ('regular', 'premium', 'coach', 'nutritionist', 'coach_nutritionist'));

-- Whether a paid tier covers a professional plan: the combined plan covers both disciplines.
create function private.professional_tier_covers(paid_tier text, plan text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select paid_tier = plan
    or (paid_tier = 'coach_nutritionist' and plan in ('coach', 'nutritionist'));
$$;
revoke all on function private.professional_tier_covers(text, text) from public, anon;
grant execute on function private.professional_tier_covers(text, text) to authenticated, service_role;

-- Professional memberships cost more than Premium and include Premium shopping access, so a
-- professional never needs a second platform subscription (only one may be active per account).
-- minimum_tier 'coach' / 'nutritionist' / 'coach_nutritionist' asks for that professional plan.
create or replace function private.has_platform_tier(target_member_id uuid, minimum_tier text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.role() = 'authenticated'
      and target_member_id is distinct from (select auth.uid())
      and not (select private.is_admin()) then false
    when exists (
      select 1 from public.platform_membership_deletion_locks pdl
      where pdl.member_id = target_member_id
    ) then false
    when minimum_tier = 'regular' then exists (
      select 1
      from public.platform_memberships pm
      where pm.member_id = target_member_id
        and pm.status = 'active'
        and pm.current_period_end > now()
    ) or exists (
      select 1
      from public.platform_test_entitlements pte
      where pte.member_id = target_member_id
        and pte.tier in ('regular', 'premium', 'coach', 'nutritionist', 'coach_nutritionist')
        and pte.revoked_at is null
    )
    when minimum_tier = 'premium' then exists (
      select 1
      from public.platform_memberships pm
      where pm.member_id = target_member_id
        and pm.tier in ('premium', 'coach', 'nutritionist', 'coach_nutritionist')
        and pm.status = 'active'
        and pm.current_period_end > now()
    ) or exists (
      select 1
      from public.platform_test_entitlements pte
      where pte.member_id = target_member_id
        and pte.tier in ('premium', 'coach', 'nutritionist', 'coach_nutritionist')
        and pte.revoked_at is null
    )
    when minimum_tier in ('coach', 'nutritionist', 'coach_nutritionist') then exists (
      select 1
      from public.platform_memberships pm
      where pm.member_id = target_member_id
        and private.professional_tier_covers(pm.tier, minimum_tier)
        and pm.status = 'active'
        and pm.current_period_end > now()
    ) or exists (
      select 1
      from public.platform_test_entitlements pte
      where pte.member_id = target_member_id
        and private.professional_tier_covers(pte.tier, minimum_tier)
        and pte.revoked_at is null
    )
    else false
  end;
$$;
revoke all on function private.has_platform_tier(uuid, text) from public;
grant execute on function private.has_platform_tier(uuid, text) to authenticated, service_role;

-- Same bodies as 20261117220000; only the accepted tiers change.
create or replace function public.reserve_platform_checkout(
  target_member_id uuid,
  target_tier text,
  target_customer_id text default null,
  target_customer_email text default null
)
returns table (
  outcome text,
  request_id uuid,
  stripe_session_id text,
  expires_at timestamptz,
  existing_tier text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  pending public.platform_checkout_attempts%rowtype;
  new_request_id uuid;
  new_expiry timestamptz;
begin
  if target_tier not in ('regular', 'premium', 'coach', 'nutritionist', 'coach_nutritionist') then
    raise exception 'Invalid platform tier';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_member_id::text, 0));

  if exists (
    select 1 from public.platform_membership_deletion_locks pdl
    where pdl.member_id = target_member_id
  ) then
    return query select 'account_deleting'::text, null::uuid, null::text, null::timestamptz, null::text;
    return;
  end if;

  if exists (
    select 1
    from public.platform_memberships pm
    where pm.member_id = target_member_id
      and pm.status not in ('canceled', 'incomplete_expired')
  ) then
    return query select 'subscription_pending'::text, null::uuid, null::text, null::timestamptz, null::text;
    return;
  end if;

  if private.has_platform_tier(target_member_id, target_tier) then
    return query select 'already_entitled'::text, null::uuid, null::text, null::timestamptz, null::text;
    return;
  end if;

  select * into pending
  from public.platform_checkout_attempts pca
  where pca.member_id = target_member_id
  for update;

  if found then
    -- An expired reservation cannot be discarded here: its Stripe session may have completed and
    -- charged while webhook delivery was delayed. The server must retrieve and verify that exact
    -- session, then release this request only after confirming expiry or reconciling completion.
    return query
      select 'pending'::text, pending.request_id, pending.stripe_session_id,
             pending.expires_at, pending.tier;
    return;
  end if;

  new_request_id := gen_random_uuid();
  -- Leave one hour of headroom below Stripe's 24-hour Checkout ceiling so creation latency cannot
  -- produce a session that outlives the reservation that authorizes it.
  new_expiry := now() + interval '23 hours';
  insert into public.platform_checkout_attempts (
    member_id, tier, request_id, stripe_customer_id, customer_email, expires_at
  ) values (
    target_member_id, target_tier, new_request_id, target_customer_id,
    target_customer_email, new_expiry
  );

  return query
    select 'reserved'::text, new_request_id, null::text, new_expiry, target_tier;
end;
$$;

create or replace function public.sync_platform_membership(
  target_member_id uuid,
  target_tier text,
  target_subscription_id text,
  target_customer_id text,
  target_price_id text,
  target_status text,
  target_current_period_end timestamptz,
  target_cancel_at_period_end boolean,
  target_event_created bigint,
  target_event_id text,
  target_checkout_request_id uuid,
  target_expected_revision bigint
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_member_id uuid;
  saved_event_created bigint;
  saved_revision bigint;
begin
  if target_tier not in ('regular', 'premium', 'coach', 'nutritionist', 'coach_nutritionist') then
    raise exception 'Invalid platform tier';
  end if;
  if target_status not in (
    'active', 'canceled', 'incomplete', 'incomplete_expired', 'past_due',
    'paused', 'trialing', 'unpaid'
  ) then
    raise exception 'Invalid platform subscription status';
  end if;
  if target_current_period_end is null
    or (target_event_created is null) <> (target_event_id is null)
    or target_event_created < 0
    or target_expected_revision < 0
  then
    raise exception 'Invalid platform subscription state';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_member_id::text, 0));
  if exists (
    select 1 from public.platform_membership_deletion_locks pdl
    where pdl.member_id = target_member_id
  ) or not exists (
    select 1 from public.profiles p where p.id = target_member_id
  ) then
    return 'deleting';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_subscription_id, 1));

  select pm.member_id, pm.last_event_created, pm.state_revision
    into saved_member_id, saved_event_created, saved_revision
  from public.platform_memberships pm
  where pm.stripe_subscription_id = target_subscription_id
  for update;

  if found and saved_member_id <> target_member_id then
    raise exception 'Platform subscription belongs to a different account';
  end if;
  if (found and target_expected_revision is distinct from saved_revision)
    or (not found and target_expected_revision is not null)
  then
    return 'conflict';
  end if;
  insert into public.platform_memberships (
    member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id,
    status, current_period_end, cancel_at_period_end, last_event_created, last_event_id,
    state_revision
  ) values (
    target_member_id, target_tier, target_subscription_id, target_customer_id,
    target_price_id, target_status, target_current_period_end,
    target_cancel_at_period_end, target_event_created, target_event_id, 1
  )
  on conflict (stripe_subscription_id) do update set
    tier = excluded.tier,
    stripe_customer_id = excluded.stripe_customer_id,
    stripe_price_id = excluded.stripe_price_id,
    status = excluded.status,
    current_period_end = excluded.current_period_end,
    cancel_at_period_end = excluded.cancel_at_period_end,
    last_event_created = case
      when excluded.last_event_created is null then public.platform_memberships.last_event_created
      when public.platform_memberships.last_event_created is null then excluded.last_event_created
      else greatest(public.platform_memberships.last_event_created, excluded.last_event_created)
    end,
    last_event_id = case
      when excluded.last_event_created is not null
        and (public.platform_memberships.last_event_created is null
          or excluded.last_event_created >= public.platform_memberships.last_event_created)
        then excluded.last_event_id
      else public.platform_memberships.last_event_id
    end,
    state_revision = public.platform_memberships.state_revision + 1,
    updated_at = now()
  where public.platform_memberships.member_id = excluded.member_id;

  if target_checkout_request_id is not null then
    delete from public.platform_checkout_attempts pca
    where pca.member_id = target_member_id
      and pca.request_id = target_checkout_request_id;
  end if;
  return 'applied';
end;
$$;

-- 2. Coach account activation -------------------------------------------------------------------
create table public.coach_activations (
  coach_id uuid primary key references public.profiles (id) on delete cascade,
  registration_source text not null default 'self_service'
    check (registration_source = 'self_service'),
  -- The professional plan chosen at signup. It decides which paid tier keeps the account current.
  plan text not null default 'coach' check (plan in ('coach', 'nutritionist', 'coach_nutritionist')),
  registered_at timestamptz not null default now(),
  onboarding_completed_at timestamptz,
  activated_at timestamptz,
  -- Set when the Coach membership stops being paid; cleared when it is paid again.
  membership_lapsed_at timestamptz,
  updated_at timestamptz not null default now(),
  check (activated_at is null or onboarding_completed_at is not null)
);
alter table public.coach_activations enable row level security;
revoke all on public.coach_activations from public, anon, authenticated;
grant select on public.coach_activations to authenticated;
grant all on public.coach_activations to service_role;
create policy "Coaches and admins read activation state"
on public.coach_activations for select to authenticated
using (coach_id = (select auth.uid()) or (select private.is_admin()));

-- The professional plan an account pays for: the registered plan, or for an applicant the plan
-- implied by the disciplines requested at signup or in a nutrition application (both = combined).
-- A Member who asked to coach from their profile has no such row: their fitness_trainer request
-- means the Coach plan. Null for everyone else.
create function private.registration_plan(target_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select a.plan from public.coach_activations a where a.coach_id = target_user_id),
    (
      select case
        when bool_or(c.capability = 'fitness_training') and bool_or(c.capability = 'nutrition_education')
          then 'coach_nutritionist'
        when bool_or(c.capability = 'nutrition_education') then 'nutritionist'
        when bool_or(c.capability = 'fitness_training') then 'coach'
        when p.requested_professional_classification = 'fitness_trainer' then 'coach'
      end
      from public.profiles p
      left join public.coach_professional_capabilities c
        on c.coach_id = p.id and c.source in ('signup', 'nutrition_application')
      where p.id = target_user_id
        and p.role::text = 'member'
        and p.coach_requested
      group by p.requested_professional_classification
    )
  );
$$;

-- A paid, current membership for the account's professional plan (Stripe-confirmed row or an
-- Admin test grant). A Coach plan never pays for a Nutritionist or combined plan.
create function private.coach_membership_paid(target_coach_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with plan as (select private.registration_plan(target_coach_id) as value)
  select plan.value is not null
    and not exists (
      select 1 from public.platform_membership_deletion_locks pdl
      where pdl.member_id = target_coach_id
    )
    and (
      exists (
        select 1 from public.platform_memberships pm
        where pm.member_id = target_coach_id
          and private.professional_tier_covers(pm.tier, plan.value)
          and pm.status = 'active'
          and pm.current_period_end > now()
      )
      or exists (
        select 1 from public.platform_test_entitlements pte
        where pte.member_id = target_coach_id
          and private.professional_tier_covers(pte.tier, plan.value)
          and pte.revoked_at is null
      )
    )
  from plan;
$$;

-- Owner rule: after the Coach membership lapses the account stays in good standing for 30 days.
-- From day 31 the public profile is hidden until payment is current. Coaches without a
-- self-service registration (made by an Admin) are never affected.
create function private.coach_in_good_standing(target_coach_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not exists (
      select 1 from public.coach_activations a where a.coach_id = target_coach_id
    ) then true
    when private.coach_membership_paid(target_coach_id) then true
    else coalesce((
      select greatest(
        a.membership_lapsed_at,
        (select max(pm.current_period_end) from public.platform_memberships pm
          where pm.member_id = a.coach_id and pm.status = 'active'
            and private.professional_tier_covers(pm.tier, a.plan)),
        (select max(pte.revoked_at) from public.platform_test_entitlements pte
          where pte.member_id = a.coach_id and private.professional_tier_covers(pte.tier, a.plan))
      ) > now() - interval '30 days'
      from public.coach_activations a
      where a.coach_id = target_coach_id
    ), false)
  end;
$$;

-- Members see a Coach's public profile only once a self-registered Coach is active and in good
-- standing. Admin-made Coaches keep today's visibility.
create function private.coach_publicly_visible(target_coach_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not exists (
      select 1 from public.coach_activations a where a.coach_id = target_coach_id
    ) then true
    else exists (
      select 1 from public.coach_activations a
      where a.coach_id = target_coach_id and a.activated_at is not null
    ) and private.coach_in_good_standing(target_coach_id)
  end;
$$;
revoke all on function private.registration_plan(uuid), private.coach_membership_paid(uuid),
  private.coach_in_good_standing(uuid), private.coach_publicly_visible(uuid) from public, anon;
grant execute on function private.registration_plan(uuid), private.coach_membership_paid(uuid),
  private.coach_in_good_standing(uuid), private.coach_publicly_visible(uuid)
  to authenticated, service_role;

-- Records when a self-registered Coach's membership stops being paid (Stripe-synced rows only).
create function private.track_coach_membership_lapse()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.tier not in ('coach', 'nutritionist', 'coach_nutritionist') then
    return new;
  end if;
  if new.status = 'active' and new.current_period_end > now() then
    update public.coach_activations
    set membership_lapsed_at = null, updated_at = now()
    where coach_id = new.member_id and membership_lapsed_at is not null;
  else
    update public.coach_activations
    set membership_lapsed_at = least(now(), new.current_period_end), updated_at = now()
    where coach_id = new.member_id and membership_lapsed_at is null;
  end if;
  return new;
end;
$$;
revoke all on function private.track_coach_membership_lapse() from public, anon, authenticated;
create trigger platform_memberships_track_coach_lapse
after insert or update of status, current_period_end, tier on public.platform_memberships
for each row execute function private.track_coach_membership_lapse();

alter table public.coach_professional_capabilities
  drop constraint coach_professional_capabilities_source_check,
  add constraint coach_professional_capabilities_source_check
    check (source in ('legacy_seed', 'admin_role', 'nutrition_application', 'signup', 'coach_activation'));

-- Step 5 of the journey: a Coach applicant with a verified email and a paid Coach membership
-- becomes a Coach (onboarding not yet done). Idempotent. Payment is read from rows only the Stripe
-- webhook/server sync or an Admin test grant can write, never from the caller.
create function public.complete_coach_registration()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  current_role_value public.user_role;
  requested boolean;
  requested_classification text;
  plan_value text;
begin
  if caller is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 0));
  select role, coach_requested, requested_professional_classification
    into current_role_value, requested, requested_classification
  from public.profiles where id = caller for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.coach_activations a where a.coach_id = caller) then
    return 'registered';
  end if;
  if current_role_value <> 'member' or not requested
     or requested_classification is distinct from 'fitness_trainer' then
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

  -- Read the plan while the account is still an applicant; it is fixed from here on.
  plan_value := private.registration_plan(caller);
  update public.profiles set role = 'coach', coach_requested = false where id = caller;
  insert into public.coach_activations (coach_id, plan) values (caller, plan_value);
  return 'registered';
end;
$$;

-- Copies the Coach's current draft to the public profile (same shape as Admin approval).
create function private.publish_coach_draft(
  target_coach_id uuid, expected_data jsonb, expected_photo_path text, validated_data jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft public.coach_profile_drafts%rowtype;
  coach_identity text;
begin
  select * into draft from public.coach_profile_drafts
  where coach_id = target_coach_id
  for update;
  if not found or draft.photo_path is null or jsonb_typeof(validated_data) is distinct from 'object' then
    raise exception 'Finish your profile and add a photo first' using errcode = 'P0001';
  end if;
  if draft.data is distinct from expected_data or draft.photo_path is distinct from expected_photo_path then
    raise exception 'Your draft changed while submitting. Review and submit again' using errcode = 'P0001';
  end if;
  coach_identity := case
    when validated_data->>'identity' in ('woman', 'man', 'nonbinary') then validated_data->>'identity'
  end;
  insert into public.coach_profiles_public (coach_id, data, photo_path, published_at, identity)
  values (draft.coach_id, validated_data - 'identity', draft.photo_path, now(), coach_identity)
  on conflict (coach_id) do update
    set data = excluded.data, photo_path = excluded.photo_path,
        published_at = excluded.published_at, identity = excluded.identity;
  update public.coach_profile_drafts
  set status = 'approved', review_note = '', submitted_at = coalesce(submitted_at, now()),
      reviewed_at = now(), reviewed_by = null
  where coach_id = target_coach_id;
end;
$$;
revoke all on function private.publish_coach_draft(uuid, jsonb, text, jsonb) from public, anon, authenticated, service_role;

-- Step 9: the Coach finishes onboarding. The account becomes active, trainer tools are approved
-- and the profile is published. No credential is required. The app checks every required profile
-- field before calling this; the database checks the parts that matter for access.
create function public.activate_coach_account(
  target_coach_id uuid, expected_data jsonb, expected_photo_path text, validated_data jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := target_coach_id;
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
    raise exception 'Your Coach membership payment is not confirmed yet' using errcode = 'P0001';
  end if;

  perform private.publish_coach_draft(caller, expected_data, expected_photo_path, validated_data);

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

  update public.coach_activations
  set onboarding_completed_at = now(), activated_at = now(), updated_at = now()
  where coach_id = caller;
  return 'activated';
end;
$$;

-- After activation a self-registered Coach's edits publish straight away (owner decision).
-- Admins can still unpublish with unpublish_coach_profile.
create function public.publish_my_coach_profile(
  target_coach_id uuid, expected_data jsonb, expected_photo_path text, validated_data jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := target_coach_id;
begin
  if caller is null or not private.has_role(caller, 'coach') then
    raise exception 'Coach access required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.coach_activations a
    where a.coach_id = caller and a.activated_at is not null
  ) then
    raise exception 'Finish onboarding first' using errcode = 'P0001';
  end if;
  perform private.publish_coach_draft(caller, expected_data, expected_photo_path, validated_data);
end;
$$;

revoke all on function public.complete_coach_registration() from public, anon;
grant execute on function public.complete_coach_registration() to authenticated;

-- The server uses the authenticated account ID and validates a specific draft before it invokes
-- either of these. Direct client calls must not be able to publish an unvalidated draft.
revoke all on function public.activate_coach_account(uuid, jsonb, text, jsonb),
  public.publish_my_coach_profile(uuid, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.activate_coach_account(uuid, jsonb, text, jsonb),
  public.publish_my_coach_profile(uuid, jsonb, text, jsonb) to service_role;

-- Hidden profiles (not yet active, or more than 30 days past a lapse) stay readable by the Coach
-- and Admins only.
drop policy "Signed-in people read published profiles" on public.coach_profiles_public;
create policy "Signed-in people read visible published profiles"
on public.coach_profiles_public for select to authenticated
using (
  coach_id = (select auth.uid())
  or (select private.is_admin())
  or private.coach_publicly_visible(coach_id)
);

create or replace function public.list_trainer_profiles()
returns table (coach_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select c.coach_id
  from public.coach_professional_capabilities c
  where (select auth.uid()) is not null
    and c.capability = 'fitness_training'
    and c.status = 'approved'
    and (select private.has_professional_capability(c.coach_id, 'fitness_training'))
    and (c.coach_id = (select auth.uid()) or private.coach_publicly_visible(c.coach_id));
$$;

create or replace function public.list_nutrition_education_profiles()
returns table (coach_id uuid, classification text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.coach_id, c.classification
  from public.coach_professional_capabilities c
  join public.coach_profiles_public published on published.coach_id = c.coach_id
  join public.profiles p on p.id = c.coach_id and p.role::text = 'coach'
  join public.coach_credentials cr
    on cr.id = c.credential_id
   and cr.coach_id = c.coach_id
   and cr.authorization_revision = c.credential_revision
   and cr.professional_classification = c.classification
   and cr.jurisdiction_country = c.jurisdiction_country
   and cr.jurisdiction_region = c.jurisdiction_region
  where (select auth.uid()) is not null
    and c.capability = 'nutrition_education'
    and c.status = 'approved'
    and cr.status = 'verified'
    and (cr.expires_on is null or cr.expires_on >= current_date)
    and c.jurisdiction_country = 'US'
    and private.is_us_state_code(c.jurisdiction_region)
    and (c.coach_id = (select auth.uid()) or private.coach_publicly_visible(c.coach_id))
  order by c.classification;
$$;

-- 3. Per-credential review ----------------------------------------------------------------------
-- Statuses: unverified = Not submitted, pending = Pending verification, verified = Approved,
-- rejected, info_requested = Additional information required, revoked. Expired is worked out from
-- expires_on, so an approved credential stops being public the day after it expires.
alter table public.coach_credentials drop constraint coach_credentials_status_check;
alter table public.coach_credentials add constraint coach_credentials_status_check
  check (status in ('unverified', 'pending', 'verified', 'rejected', 'info_requested', 'revoked'));
-- The expiry reminder is sent once per expiry date.
alter table public.coach_credentials add column expiry_reminder_for date;

-- 'note' rows are Admin-only internal review notes; the Coach never reads credential_events.
alter table public.credential_events drop constraint credential_events_action_check;
alter table public.credential_events add constraint credential_events_action_check
  check (action in (
    'added', 'requested', 'verified', 'rejected', 'changed', 'info_requested', 'revoked', 'note'
  ));

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'like', 'comment', 'reply', 'announcement', 'message', 'progress_reply', 'removed', 'mention',
    'nutrition_review', 'credential_received', 'credential_approved', 'credential_rejected',
    'credential_info_requested', 'credential_revoked', 'credential_expiring'
  ));
alter table public.notification_settings drop constraint notification_settings_type_check;
alter table public.notification_settings add constraint notification_settings_type_check
  check (type in (
    'like', 'comment', 'reply', 'announcement', 'message', 'progress_reply', 'removed', 'mention',
    'nutrition_review', 'credential_received', 'credential_approved', 'credential_rejected',
    'credential_info_requested', 'credential_revoked', 'credential_expiring'
  ));

create function private.notify_credential(
  target_coach_id uuid,
  target_credential_id uuid,
  target_type text,
  target_actor_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if target_type not in (
    'credential_received', 'credential_approved', 'credential_rejected',
    'credential_info_requested', 'credential_revoked', 'credential_expiring'
  ) then
    raise exception 'Invalid credential notification' using errcode = '22023';
  end if;
  insert into public.notifications (
    recipient_id, type, actor_id, link, group_key, count, updated_at
  ) values (
    target_coach_id, target_type, target_actor_id,
    '/profile/coach?tab=credentials',
    target_type || ':' || target_credential_id::text,
    1, now()
  )
  on conflict (recipient_id, group_key) where read_at is null
  do update set
    count = public.notifications.count + 1,
    actor_id = excluded.actor_id,
    link = excluded.link,
    updated_at = excluded.updated_at;
end;
$$;
revoke all on function private.notify_credential(uuid, uuid, text, uuid) from public, anon, authenticated;

-- Editing any detail sends a credential back to Not submitted, including the new statuses.
create or replace function private.credential_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.kind, new.organization, new.title, new.credential_number, new.issued_on,
      new.expires_on, new.document_path, new.professional_classification,
      new.jurisdiction_country, new.jurisdiction_region)
     is distinct from
     (old.kind, old.organization, old.title, old.credential_number, old.issued_on,
      old.expires_on, old.document_path, old.professional_classification,
      old.jurisdiction_country, old.jurisdiction_region)
  then
    new.authorization_revision := old.authorization_revision + 1;
    if old.status in ('pending', 'verified', 'rejected', 'info_requested', 'revoked') then
      new.status := 'unverified';
      new.verified_by := null;
      new.verified_at := null;
      new.verification_source := '';
    end if;
    insert into public.credential_events (credential_id, actor_id, action)
    values (new.id, (select auth.uid()), 'changed');
    with invalidated as (
      update public.coach_professional_capabilities
      set status = 'revoked', credential_id = null, credential_revision = null,
          reviewed_by = null, reviewed_at = null,
          review_note = 'Credential details changed; capability review is required.',
          updated_at = now()
      where credential_id = old.id and status = 'approved'
      returning id
    )
    insert into public.coach_professional_capability_events (
      capability_id, actor_id, action, note
    )
    select id, (select auth.uid()), 'revoked',
      'Credential details changed; capability review is required.'
    from invalidated;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- The Coach sends (or re-sends) a credential for review, during onboarding or any time after.
create or replace function public.request_credential_verification(target_credential_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  update public.coach_credentials
  set status = 'pending', admin_note = ''
  where id = target_credential_id
    and coach_id = caller
    and status in ('unverified', 'rejected', 'info_requested', 'revoked')
    and document_path is not null;
  if not found then
    raise exception 'Add a certificate document first' using errcode = 'P0001';
  end if;
  insert into public.credential_events (credential_id, actor_id, action)
  values (target_credential_id, caller, 'requested');
  perform private.notify_credential(caller, target_credential_id, 'credential_received', null);
end;
$$;

-- One Admin decision on one credential. Never touches role, membership, activation or the
-- Coach's other credentials. coach_note is shown to the Coach; internal_note is Admin-only.
create function public.review_credential(
  target_credential_id uuid,
  decision text,
  source text,
  coach_note text,
  internal_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  credential public.coach_credentials%rowtype;
  clean_source text := left(trim(coalesce(source, '')), 200);
  clean_note text := left(trim(coalesce(coach_note, '')), 500);
  clean_internal text := left(trim(coalesce(internal_note, '')), 500);
begin
  if not private.is_admin() then
    raise exception 'Only admins verify credentials' using errcode = '42501';
  end if;
  if decision not in ('approve', 'reject', 'request_info', 'revoke', 'note') then
    raise exception 'Choose a review decision' using errcode = '22023';
  end if;
  select * into credential from public.coach_credentials
  where id = target_credential_id
  for update;
  if not found then
    raise exception 'That credential wasn''t found' using errcode = 'P0001';
  end if;

  if decision = 'note' then
    if clean_internal = '' then
      raise exception 'Write the internal note first' using errcode = 'P0001';
    end if;
  elsif decision = 'approve' then
    if credential.status <> 'pending' then
      raise exception 'This credential isn''t waiting for verification' using errcode = 'P0001';
    end if;
    if clean_source = '' then
      raise exception 'Say where you checked it' using errcode = 'P0001';
    end if;
    update public.coach_credentials
    set status = 'verified', verification_source = clean_source, admin_note = clean_note,
        verified_by = caller, verified_at = now()
    where id = target_credential_id;
    insert into public.credential_events (credential_id, actor_id, action, note)
    values (target_credential_id, caller, 'verified', clean_source);
    perform private.notify_credential(credential.coach_id, target_credential_id, 'credential_approved', caller);
  elsif decision in ('reject', 'request_info') then
    if credential.status not in ('pending', 'info_requested') then
      raise exception 'This credential isn''t waiting for verification' using errcode = 'P0001';
    end if;
    if clean_note = '' then
      raise exception 'Tell the coach what is needed' using errcode = 'P0001';
    end if;
    update public.coach_credentials
    set status = case when decision = 'reject' then 'rejected' else 'info_requested' end,
        verification_source = '', admin_note = clean_note, verified_by = null, verified_at = null
    where id = target_credential_id;
    insert into public.credential_events (credential_id, actor_id, action, note)
    values (target_credential_id, caller,
            case when decision = 'reject' then 'rejected' else 'info_requested' end, clean_note);
    perform private.notify_credential(
      credential.coach_id, target_credential_id,
      case when decision = 'reject' then 'credential_rejected' else 'credential_info_requested' end,
      caller);
  else -- revoke
    if credential.status <> 'verified' then
      raise exception 'Only an approved credential can be revoked' using errcode = 'P0001';
    end if;
    if clean_note = '' then
      raise exception 'Tell the coach why it was revoked' using errcode = 'P0001';
    end if;
    update public.coach_credentials
    set status = 'revoked', verification_source = '', admin_note = clean_note,
        verified_by = null, verified_at = null
    where id = target_credential_id;
    insert into public.credential_events (credential_id, actor_id, action, note)
    values (target_credential_id, caller, 'revoked', clean_note);
    -- A capability that rested on this credential (for example nutrition education) stops too.
    with invalidated as (
      update public.coach_professional_capabilities
      set status = 'revoked', credential_id = null, credential_revision = null,
          reviewed_by = caller, reviewed_at = now(),
          review_note = 'The supporting credential was revoked.', updated_at = now()
      where credential_id = target_credential_id and status = 'approved'
      returning id
    )
    insert into public.coach_professional_capability_events (capability_id, actor_id, action, note)
    select id, caller, 'revoked', 'The supporting credential was revoked.' from invalidated;
    perform private.notify_credential(credential.coach_id, target_credential_id, 'credential_revoked', caller);
  end if;

  if clean_internal <> '' then
    insert into public.credential_events (credential_id, actor_id, action, note)
    values (target_credential_id, caller, 'note', clean_internal);
  end if;
end;
$$;
revoke all on function public.review_credential(uuid, text, text, text, text) from public, anon;
grant execute on function public.review_credential(uuid, text, text, text, text) to authenticated;

-- The older entry point keeps working for existing callers.
create or replace function public.verify_credential(target_credential_id uuid, approve boolean, source text, note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.review_credential(
    target_credential_id,
    case when approve then 'approve' else 'reject' end,
    source,
    note,
    null
  );
end;
$$;

-- What members see: approved, unexpired credentials only. Not submitted, pending, rejected,
-- more-information, revoked and expired credentials stay private to the Coach and Admins.
-- Columns are unchanged so existing callers keep working.
create or replace function public.public_coach_credentials(target_coach_id uuid)
returns table (kind text, organization text, title text, display_status text, expires_on date, verified_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select c.kind, c.organization, c.title, 'verified'::text, c.expires_on, c.verified_at
  from public.coach_credentials c
  where c.coach_id = target_coach_id
    and c.status = 'verified'
    and (c.expires_on is null or c.expires_on >= current_date)
    and private.coach_publicly_visible(target_coach_id)
  order by c.kind, c.verified_at, c.created_at;
$$;

-- Daily reminder (called by the existing morning cron with the service role): approved
-- credentials that expire within 30 days, once per expiry date.
create function public.notify_expiring_credentials()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  reminded integer := 0;
  due record;
begin
  for due in
    select c.id, c.coach_id, c.expires_on
    from public.coach_credentials c
    where c.status = 'verified'
      and c.expires_on is not null
      and c.expires_on between current_date and current_date + 30
      and c.expiry_reminder_for is distinct from c.expires_on
    for update skip locked
  loop
    update public.coach_credentials set expiry_reminder_for = due.expires_on where id = due.id;
    perform private.notify_credential(due.coach_id, due.id, 'credential_expiring', null);
    reminded := reminded + 1;
  end loop;
  return reminded;
end;
$$;
revoke all on function public.notify_expiring_credentials() from public, anon, authenticated;
grant execute on function public.notify_expiring_credentials() to service_role;
