-- Comp invitations are separate from the plan catalogue and from professional purchase revenue.
-- The invite code is never stored in plaintext; only a one-way SHA-256 digest is persisted.

create table private.site_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null references public.profiles(id) on delete restrict,
  granted_at timestamptz not null default now(),
  granted_by uuid references public.profiles(id) on delete set null
);
alter table private.site_owner enable row level security;
revoke all on private.site_owner from public, anon, authenticated, service_role;

create or replace function private.is_site_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.site_owner owner_row
    where owner_row.user_id = (select auth.uid())
  );
$$;
revoke all on function private.is_site_owner() from public, anon, authenticated, service_role;

-- Admin promotion is a site-owner operation. The empty owner table deliberately fails closed
-- until the owner is bootstrapped explicitly by a trusted database operator.
create function private.guard_site_owner_admin_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.role = 'admin' and new.role is distinct from old.role
     and exists (select 1 from private.site_owner where user_id = old.id) then
    raise exception 'The site owner must be transferred before changing their Admin role'
      using errcode = '42501';
  end if;
  if new.role = 'admin' and (tg_op = 'INSERT' or old.role is distinct from new.role)
     and coalesce(auth.role(), '') in ('anon', 'authenticated', 'service_role')
     and not private.is_site_owner() then
    raise exception 'Only the GYMX2 site owner can make Admins'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_site_owner_admin_assignment() from public, anon, authenticated, service_role;
create trigger profiles_site_owner_admin_assignment
before insert or update of role on public.profiles
for each row execute function private.guard_site_owner_admin_assignment();

create table public.free_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (char_length(btrim(email)) between 3 and 320),
  email_normalized text not null check (email_normalized = lower(btrim(email_normalized))),
  first_name text check (first_name is null or char_length(first_name) <= 100),
  last_name text check (last_name is null or char_length(last_name) <= 100),
  role text not null check (role in ('member', 'coach', 'nutritionist', 'coach_nutritionist')),
  duration_months smallint,
  is_lifetime boolean not null default false,
  personal_note text check (personal_note is null or char_length(personal_note) <= 1000),
  status text not null default 'pending' check (status in (
    'pending', 'accepted', 'expired', 'revoked', 'active_comp', 'converted', 'ended'
  )),
  code_hash text unique check (code_hash is null or code_hash ~ '^[0-9a-f]{64}$'),
  code_generation integer not null default 1 check (code_generation > 0),
  created_by uuid references public.profiles(id) on delete set null,
  sent_at timestamptz,
  expires_at timestamptz,
  redeemed_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_livemode boolean,
  stripe_coupon_id text,
  stripe_price_id text,
  stripe_schedule_id text,
  stripe_schedule_operation_key text,
  stripe_schedule_operation_started_at timestamptz,
  monthly_price_cents integer check (monthly_price_cents is null or monthly_price_cents > 0),
  comp_started_at timestamptz,
  comp_ends_at timestamptz,
  comp_is_lifetime boolean not null default false,
  comp_monthly_value_cents integer check (comp_monthly_value_cents is null or comp_monthly_value_cents >= 0),
  early_end_requested_at timestamptz,
  early_end_notice_end_at timestamptz,
  early_end_notice_sent_at timestamptz,
  early_end_at timestamptz,
  early_end_schedule_id text,
  early_end_schedule_operation_key text,
  early_end_schedule_operation_started_at timestamptz,
  early_end_schedule_operation_schedule_id text,
  user_cancel_requested_at timestamptz,
  user_cancel_confirmed_at timestamptz,
  user_cancel_last_checked_at timestamptz,
  first_charge_at timestamptz,
  first_charge_amount_cents integer check (first_charge_amount_cents is null or first_charge_amount_cents >= 0),
  first_charge_currency text check (first_charge_currency is null or first_charge_currency ~ '^[A-Z]{3}$'),
  first_charge_verified_at timestamptz,
  first_charge_checked_at timestamptz,
  first_charge_source_kind text check (first_charge_source_kind is null or first_charge_source_kind in ('invoice_preview', 'subscription_schedule')),
  first_charge_source_id text,
  converted_at timestamptz,
  converted_invoice_id text,
  converted_amount_cents integer check (converted_amount_cents is null or converted_amount_cents > 0),
  ended_at timestamptz,
  notification_locale text check (notification_locale is null or notification_locale in ('en', 'es')),
  grant_kind text not null default 'signup' check (grant_kind in ('signup', 'existing')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((is_lifetime and duration_months is null) or
    (not is_lifetime and duration_months is not null and duration_months in (1, 3, 6, 12))),
  check (status <> 'pending' or code_hash is not null),
  check ((sent_at is null) = (expires_at is null)),
  check (expires_at is null or expires_at > sent_at),
  check ((status in ('accepted', 'active_comp', 'converted', 'ended')) = (accepted_at is not null)),
  check ((status in ('active_comp', 'converted', 'ended')) = (comp_started_at is not null)),
  check (comp_ends_at is null or comp_started_at is null or comp_ends_at > comp_started_at),
  check (not comp_is_lifetime or comp_ends_at is null or early_end_at is not null),
  check ((converted_at is null) = (converted_invoice_id is null)),
  check ((converted_at is null) = (converted_amount_cents is null)),
  check ((status = 'converted') = (converted_at is not null)),
  check (early_end_at is null or early_end_notice_sent_at is not null),
  check ((first_charge_at is null) = (first_charge_amount_cents is null)),
  check ((status = 'converted') = (converted_amount_cents is not null)),
  check ((first_charge_verified_at is null) = (first_charge_source_id is null)),
  check ((first_charge_source_kind is null) = (first_charge_source_id is null)),
  check ((stripe_schedule_operation_key is null) = (stripe_schedule_operation_started_at is null)),
  check ((early_end_schedule_operation_key is null) = (early_end_schedule_operation_started_at is null)),
  check (early_end_schedule_operation_schedule_id is null or early_end_schedule_operation_key is not null)
);
create index free_invites_admin_list_idx on public.free_invites(status, sent_at desc, id);
create index free_invites_email_idx on public.free_invites(email_normalized, created_at desc);
create index free_invites_sender_idx on public.free_invites(created_by, sent_at desc);
create unique index free_invites_one_pending_email_idx
  on public.free_invites(email_normalized) where status = 'pending';
create index free_invites_comp_end_idx
  on public.free_invites(comp_ends_at) where status = 'active_comp';
create index free_invites_user_operation_idx
  on public.free_invites(redeemed_by, created_at desc)
  where status in ('accepted', 'active_comp');
create unique index free_invites_one_current_subscription_idx
  on public.free_invites(stripe_subscription_id)
  where stripe_subscription_id is not null and status in ('accepted', 'active_comp');

create trigger free_invites_set_updated_at
before update on public.free_invites
for each row execute function public.set_updated_at();

create function public.guard_free_invite_user_cancel_marker()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.user_cancel_requested_at is not null
     and new.user_cancel_requested_at is distinct from old.user_cancel_requested_at then
    raise exception 'A user cancellation request cannot be cleared or rewritten' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger free_invites_user_cancel_marker_is_sticky
before update on public.free_invites
for each row execute function public.guard_free_invite_user_cancel_marker();

create table public.free_invite_redemptions (
  id uuid primary key default gen_random_uuid(),
  invite_id uuid not null references public.free_invites(id) on delete restrict,
  email_normalized text not null check (email_normalized = lower(btrim(email_normalized))),
  role text not null check (role in ('member', 'coach', 'nutritionist', 'coach_nutritionist')),
  duration_months smallint,
  is_lifetime boolean not null,
  code_generation integer not null check (code_generation > 0),
  state text not null default 'reserved' check (state in (
    'reserved', 'payment_ready', 'account_created', 'active_comp', 'failed', 'cancelled'
  )),
  setup_session_id text unique,
  setup_session_expires_at timestamptz,
  setup_attempt_generation integer not null default 1 check (setup_attempt_generation > 0),
  payment_method_id text,
  billing_consent_at timestamptz,
  stripe_customer_id text,
  stripe_subscription_id text unique,
  auth_user_id uuid references auth.users(id) on delete set null,
  failure_code text check (failure_code is null or failure_code ~ '^[a-z][a-z0-9_]{0,79}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (invite_id, code_generation),
  check ((is_lifetime and duration_months is null) or
    (not is_lifetime and duration_months is not null and duration_months in (1, 3, 6, 12))),
  check (is_lifetime or state not in ('payment_ready', 'account_created', 'active_comp')
    or payment_method_id is not null),
  check ((setup_session_id is null) = (setup_session_expires_at is null))
);
create unique index free_invite_redemptions_one_open_idx
  on public.free_invite_redemptions(invite_id)
  where state in ('reserved', 'payment_ready', 'account_created');
create index free_invite_redemptions_state_idx
  on public.free_invite_redemptions(state, updated_at desc);

create table public.free_invite_audit_events (
  id bigint generated always as identity primary key,
  invite_id uuid not null references public.free_invites(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in (
    'create', 'resend', 'revoke', 'redeem', 'apply_existing', 'end_early', 'conversion', 'end',
    'reopen_account', 'close_account', 'comp_start', 'converted_subscription_ended'
  )),
  target_user_id uuid references auth.users(id) on delete set null,
  occurred_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 4096)
);
create index free_invite_audit_events_invite_idx
  on public.free_invite_audit_events(invite_id, occurred_at desc, id desc);

create table public.free_invite_attempts (
  id bigint generated always as identity primary key,
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  attempted_at timestamptz not null default now()
);
create index free_invite_attempts_ip_time_idx on public.free_invite_attempts(ip_hash, attempted_at desc);
create index free_invite_attempts_email_time_idx on public.free_invite_attempts(email_hash, attempted_at desc);

create table public.free_invite_customer_exclusions (
  user_id uuid primary key,
  first_invite_id uuid not null references public.free_invites(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index free_invite_customer_exclusions_invite_idx
  on public.free_invite_customer_exclusions(first_invite_id);

-- Invited professional applications use the existing auth/profile shell while awaiting verified
-- payment and registration. This immutable marker keeps that shell out of Member-role RLS gates.
-- It is created only for a new professional invite signup, never for a Member or existing account.
create table public.free_invite_professional_applicants (
  user_id uuid primary key,
  invite_id uuid not null references public.free_invites(id) on delete restrict,
  role text not null check (role in ('coach', 'nutritionist', 'coach_nutritionist')),
  created_at timestamptz not null default now()
);
alter table public.free_invite_professional_applicants enable row level security;

-- Existing-account Combined comps change billing only. This row makes the new professional side
-- actionable without granting it: the applicant supplies missing data, then the existing review
-- workflow approves only that capability.
create table public.free_invite_role_additions (
  invite_id uuid primary key references public.free_invites(id) on delete restrict,
  user_id uuid references auth.users(id) on delete set null,
  missing_capability text not null check (missing_capability in ('fitness_training', 'nutrition_education')),
  state text not null default 'needs_applicant_input' check (state in (
    'needs_applicant_input', 'pending_review', 'approved', 'rejected', 'revoked'
  )),
  classification text check (classification is null or classification in (
    'fitness_trainer', 'nutritionist', 'certified_nutrition_coach',
    'registered_dietitian', 'licensed_dietitian_nutritionist', 'sports_nutrition'
  )),
  jurisdiction_region text check (jurisdiction_region is null or private.is_us_state_code(jurisdiction_region)),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  review_note text not null default '' check (char_length(review_note) <= 500),
  check ((state in ('pending_review', 'approved', 'rejected', 'revoked')) = (submitted_at is not null)),
  check ((state in ('approved', 'rejected', 'revoked')) = (reviewed_at is not null)),
  check ((reviewed_at is null) = (reviewed_by is null)),
  check (missing_capability <> 'nutrition_education' or
    (state = 'needs_applicant_input' and classification is null and jurisdiction_region is null)
    or (classification is not null and jurisdiction_region is not null)),
  check (missing_capability <> 'fitness_training' or
    (classification is null or classification = 'fitness_trainer') and jurisdiction_region is null)
);
create index free_invite_role_additions_user_state_idx
  on public.free_invite_role_additions(user_id, state, created_at desc);
alter table public.free_invite_role_additions enable row level security;

create table public.free_invite_account_closures (
  user_id uuid primary key,
  invite_id uuid not null references public.free_invites(id) on delete restrict,
  email_normalized text not null check (email_normalized = lower(btrim(email_normalized))),
  reason text not null check (reason = 'nutritionist_credential_rejected'),
  status text not null default 'pending_cancel' check (status in ('pending_cancel', 'closed', 'reopened')),
  requested_at timestamptz not null default now(),
  closed_at timestamptz,
  reopened_at timestamptz,
  reopened_by uuid references public.profiles(id) on delete set null,
  stripe_subscription_id text,
  check ((status in ('closed', 'reopened')) = (closed_at is not null)),
  check ((status = 'reopened') = (reopened_at is not null and reopened_by is not null))
);
alter table public.free_invite_account_closures enable row level security;

create table public.free_invite_outbox (
  id uuid primary key default gen_random_uuid(),
  invite_id uuid not null references public.free_invites(id) on delete restrict,
  kind text not null check (kind in ('reminder', 'early_ending', 'ended')),
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 4096),
  delivery_payload jsonb
    check (delivery_payload is null or
      (jsonb_typeof(delivery_payload) = 'object' and pg_column_size(delivery_payload) <= 32768)),
  state text not null default 'queued' check (state in ('queued', 'leased', 'sent', 'failed', 'cancelled')),
  available_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  lease_token uuid,
  lease_expires_at timestamptz,
  sent_at timestamptz,
  last_error_code text check (last_error_code is null or last_error_code ~ '^[a-z][a-z0-9_]{0,79}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (invite_id, kind),
  check ((state = 'leased') = (lease_token is not null and lease_expires_at is not null)),
  check ((state = 'sent') = (sent_at is not null))
);
create index free_invite_outbox_due_idx
  on public.free_invite_outbox(available_at, created_at)
  where state in ('queued', 'failed', 'leased');
create trigger free_invite_outbox_set_updated_at
before update on public.free_invite_outbox
for each row execute function public.set_updated_at();

alter table public.platform_memberships
  add column free_invite_id uuid references public.free_invites(id) on delete restrict,
  add column comp_started_at timestamptz,
  add column comp_ends_at timestamptz,
  add column comp_is_lifetime boolean not null default false,
  add column comp_monthly_value_cents integer check (comp_monthly_value_cents is null or comp_monthly_value_cents >= 0),
  add column comp_early_end_at timestamptz,
  add column comp_first_charge_at timestamptz,
  add column comp_first_charge_amount_cents integer check (comp_first_charge_amount_cents is null or comp_first_charge_amount_cents >= 0),
  add column cancel_at timestamptz,
  add constraint platform_memberships_comp_metadata_check check (
    free_invite_id is null or
    (comp_started_at is not null and comp_monthly_value_cents is not null and
      (comp_is_lifetime or comp_ends_at is not null))
  );
alter table public.platform_memberships drop constraint if exists platform_memberships_tier_check;
alter table public.platform_memberships add constraint platform_memberships_tier_check
  check (tier in ('regular', 'premium', 'coach', 'nutritionist', 'coach_nutritionist'));
create index platform_memberships_free_invite_idx
  on public.platform_memberships(free_invite_id) where free_invite_id is not null;

create table finance.free_invite_comp_evidence (
  invite_id uuid primary key references public.free_invites(id) on delete restrict,
  user_id uuid not null,
  role text not null check (role in ('member', 'coach', 'nutritionist', 'coach_nutritionist')),
  duration_months smallint,
  is_lifetime boolean not null,
  stripe_subscription_id text not null,
  currency_code text not null default 'USD' check (currency_code = 'USD'),
  subscription_gross_amount_cents integer not null default 0 check (subscription_gross_amount_cents = 0),
  monthly_forgone_value_cents integer not null check (monthly_forgone_value_cents >= 0),
  total_forgone_value_cents integer,
  comp_ends_at timestamptz,
  first_charge_at timestamptz,
  first_charge_amount_cents integer check (first_charge_amount_cents is null or first_charge_amount_cents >= 0),
  converted_amount_cents integer check (converted_amount_cents is null or converted_amount_cents > 0),
  occurred_at timestamptz not null,
  status text not null check (status in ('active', 'converted', 'ended')),
  check ((first_charge_at is null) = (first_charge_amount_cents is null)),
  check ((is_lifetime and duration_months is null and total_forgone_value_cents is null) or
    (not is_lifetime and duration_months is not null and duration_months in (1, 3, 6, 12)
      and total_forgone_value_cents = monthly_forgone_value_cents * duration_months))
);
alter table finance.free_invite_comp_evidence enable row level security;
alter table finance.free_invite_comp_evidence force row level security;
revoke all on finance.free_invite_comp_evidence from public, anon, authenticated, service_role;

alter table public.free_invites enable row level security;
alter table public.free_invite_redemptions enable row level security;
alter table public.free_invite_audit_events enable row level security;
alter table public.free_invite_attempts enable row level security;
alter table public.free_invite_customer_exclusions enable row level security;
alter table public.free_invite_outbox enable row level security;
alter table public.free_invite_account_closures enable row level security;
alter table public.free_invite_professional_applicants enable row level security;
alter table public.free_invite_role_additions enable row level security;

create policy "Admins can read free invites"
on public.free_invites for select to authenticated
using ((select private.is_admin()));
create policy "Admins can read free invite audit events"
on public.free_invite_audit_events for select to authenticated
using ((select private.is_admin()));

revoke all on public.free_invites, public.free_invite_redemptions,
  public.free_invite_audit_events, public.free_invite_attempts,
  public.free_invite_customer_exclusions, public.free_invite_outbox,
  public.free_invite_account_closures, public.free_invite_professional_applicants,
  public.free_invite_role_additions
  from public, anon, authenticated, service_role;
grant select on public.free_invite_audit_events to authenticated;

comment on table public.free_invites is
  'Admin-issued, single-use comp invitations. code_hash is SHA-256; plaintext invite codes are never stored.';
comment on table public.free_invite_customer_exclusions is
  'Permanent customer-side exclusion from affiliate referral attribution and commissions; the user can still be an affiliate.';
comment on table finance.free_invite_comp_evidence is
  'Informational $0 subscription evidence and forgone plan value. It is not revenue and must not be journaled as positive income.';

create function private.guard_free_invite_referral()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or new.referred_user_id is distinct from old.referred_user_id)
     and exists (
       select 1 from public.free_invite_customer_exclusions e
       where e.user_id = new.referred_user_id
     ) then
    raise exception 'A free-invite customer cannot receive affiliate referral attribution'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_free_invite_referral() from public, anon, authenticated, service_role;
create trigger referrals_guard_free_invite_customer
before insert or update on public.referrals
for each row execute function private.guard_free_invite_referral();

create function private.guard_free_invite_customer_commission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  customer_id uuid;
  customer_binding_changed boolean;
begin
  if tg_op = 'INSERT' then
    customer_binding_changed := true;
  else
    customer_binding_changed := new.purchase_id is distinct from old.purchase_id
      or new.referred_user_id is distinct from old.referred_user_id;
  end if;
  if not customer_binding_changed then return new; end if;
  if new.kind = 'signup' then
    customer_id := new.referred_user_id;
  elsif new.kind = 'sale' and new.purchase_id is not null then
    select p.member_id into customer_id from public.purchases p where p.id = new.purchase_id;
  end if;
  if customer_id is not null and exists (
    select 1 from public.free_invite_customer_exclusions e where e.user_id = customer_id
  ) then
    raise exception 'A free-invite customer cannot earn a referral commission'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_free_invite_customer_commission() from public, anon, authenticated, service_role;
create trigger commissions_guard_free_invite_customer
before insert or update on public.commissions
for each row execute function private.guard_free_invite_customer_commission();

create function private.record_free_invite_attempt(target_ip_hash text, target_email_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  ip_attempts integer;
  email_attempts integer;
begin
  if target_ip_hash is null or target_ip_hash !~ '^[0-9a-f]{64}$'
     or target_email_hash is null or target_email_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid redemption attempt identity' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(hashtextextended(target_ip_hash, 0));
  perform pg_catalog.pg_advisory_xact_lock(hashtextextended(target_email_hash, 0));
  insert into public.free_invite_attempts(ip_hash, email_hash)
  values (target_ip_hash, target_email_hash);
  select count(*)::integer into ip_attempts
  from public.free_invite_attempts
  where ip_hash = target_ip_hash and attempted_at >= now() - interval '15 minutes';
  select count(*)::integer into email_attempts
  from public.free_invite_attempts
  where email_hash = target_email_hash and attempted_at >= now() - interval '15 minutes';
  return ip_attempts > 20 or email_attempts > 6;
end;
$$;
revoke all on function private.record_free_invite_attempt(text, text) from public, anon, authenticated, service_role;

create function private.free_invite_email_hash(target_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(convert_to(lower(btrim(target_email)), 'UTF8'), 'sha256'), 'hex');
$$;
revoke all on function private.free_invite_email_hash(text) from public, anon, authenticated, service_role;

create function public.service_validate_free_invite_code(
  target_code_hash text,
  target_ip_hash text
)
returns table (
  outcome text,
  email text,
  role text,
  duration_months smallint,
  is_lifetime boolean,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  invite_found boolean;
  candidate_id uuid;
  rate_limited boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_code_hash is null or target_code_hash !~ '^[0-9a-f]{64}$'
     or target_ip_hash is null or target_ip_hash !~ '^[0-9a-f]{64}$' then
    return query select 'invalid'::text, null::text, null::text, null::smallint, null::boolean, null::timestamptz;
    return;
  end if;
  select * into invite_row from public.free_invites
  where code_hash = target_code_hash;
  invite_found := found;
  candidate_id := invite_row.id;
  rate_limited := private.record_free_invite_attempt(
    target_ip_hash,
    case when invite_found then private.free_invite_email_hash(invite_row.email_normalized)
      else private.free_invite_email_hash('invalid:' || target_code_hash) end
  );
  if rate_limited then
    return query select 'rate_limited'::text, null::text, null::text, null::smallint, null::boolean, null::timestamptz;
    return;
  end if;

  if not invite_found then
    return query select 'invalid'::text, null::text, null::text, null::smallint, null::boolean, null::timestamptz;
    return;
  end if;
  -- Lock the same generation after the rate-limit advisory locks. Resend and validation both
  -- serialize on this invite row, so a stale expired-code read cannot expire a newly rotated code.
  select * into invite_row from public.free_invites
  where id = candidate_id and code_hash = target_code_hash
  for update;
  if not found then
    return query select 'invalid'::text, null::text, null::text, null::smallint, null::boolean, null::timestamptz;
    return;
  end if;
  if invite_row.status = 'pending' and invite_row.expires_at <= now() then
    update public.free_invites set status = 'expired'
    where id = invite_row.id and code_hash = target_code_hash
      and code_generation = invite_row.code_generation
      and status = 'pending' and expires_at = invite_row.expires_at
      and expires_at <= now();
    insert into public.free_invite_audit_events(invite_id, action, metadata)
    values (invite_row.id, 'end', jsonb_build_object('reason', 'expired'));
    return query select 'expired'::text, null::text, null::text, null::smallint, null::boolean, invite_row.expires_at;
    return;
  end if;
  if invite_row.status <> 'pending' then
    return query select case invite_row.status
      when 'revoked' then 'revoked' else 'used' end,
      null::text, null::text, null::smallint, null::boolean, invite_row.expires_at;
    return;
  end if;
  return query select 'valid'::text, invite_row.email, invite_row.role,
    invite_row.duration_months, invite_row.is_lifetime, invite_row.expires_at;
end;
$$;
revoke all on function public.service_validate_free_invite_code(text, text) from public, anon, authenticated;
grant execute on function public.service_validate_free_invite_code(text, text) to service_role;

create function public.service_reserve_free_invite_redemption(
  target_code_hash text,
  target_email text,
  target_role text,
  target_ip_hash text,
  target_billing_consent boolean
)
returns table (
  outcome text,
  redemption_id uuid,
  invite_id uuid,
  email text,
  role text,
  duration_months smallint,
  is_lifetime boolean,
  expires_at timestamptz,
  setup_session_id text,
  setup_session_expires_at timestamptz,
  state text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  candidate_id uuid;
  candidate_generation integer;
  candidate_email_hash text;
  redemption_row public.free_invite_redemptions%rowtype;
  normalized_email text := lower(btrim(coalesce(target_email, '')));
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_code_hash is null or target_code_hash !~ '^[0-9a-f]{64}$'
     or target_role not in ('member', 'coach', 'nutritionist', 'coach_nutritionist')
     or char_length(normalized_email) not between 3 and 320 then
    return query select 'invalid'::text, null::uuid, null::uuid, null::text, null::text,
      null::smallint, null::boolean, null::timestamptz, null::text, null::timestamptz, null::text;
    return;
  end if;
  if target_billing_consent is distinct from true then
    return query select 'consent_required'::text, null::uuid, null::uuid, null::text, null::text,
      null::smallint, null::boolean, null::timestamptz, null::text, null::timestamptz, null::text;
    return;
  end if;

  -- Never let an unauthenticated caller select another person's email rate bucket.
  -- Resolve the supplied code without a row lock first, then rate-limit against the invite's
  -- stored email (or an opaque invalid-code bucket) before locking that exact generation.
  select i.id, i.code_generation, private.free_invite_email_hash(i.email_normalized)
    into candidate_id, candidate_generation, candidate_email_hash
  from public.free_invites i
  where i.code_hash = target_code_hash;
  if not found then
    candidate_email_hash := private.free_invite_email_hash('invalid:' || target_code_hash);
  end if;
  if private.record_free_invite_attempt(
    target_ip_hash, candidate_email_hash
  ) then
    return query select 'rate_limited'::text, null::uuid, null::uuid, null::text, null::text,
      null::smallint, null::boolean, null::timestamptz, null::text, null::timestamptz, null::text;
    return;
  end if;

  select * into invite_row from public.free_invites
  where id = candidate_id
    and code_hash = target_code_hash
    and code_generation = candidate_generation
  for update;
  if not found then
    return query select 'invalid'::text, null::uuid, null::uuid, null::text, null::text,
      null::smallint, null::boolean, null::timestamptz, null::text, null::timestamptz, null::text;
    return;
  end if;
  if invite_row.email_normalized <> normalized_email then
    return query select 'email_mismatch'::text, null::uuid, invite_row.id, null::text, null::text,
      null::smallint, null::boolean, invite_row.expires_at, null::text, null::timestamptz, null::text;
    return;
  end if;
  if invite_row.role <> target_role then
    return query select 'role_mismatch'::text, null::uuid, invite_row.id, invite_row.email,
      invite_row.role, invite_row.duration_months, invite_row.is_lifetime,
      invite_row.expires_at, null::text, null::timestamptz, null::text;
    return;
  end if;
  if invite_row.status = 'pending' and invite_row.expires_at <= now() then
    update public.free_invites set status = 'expired'
    where id = invite_row.id;
    insert into public.free_invite_audit_events(invite_id, action, metadata)
    values (invite_row.id, 'end', jsonb_build_object('reason', 'expired'));
    return query select 'expired'::text, null::uuid, invite_row.id, null::text, null::text,
      null::smallint, null::boolean, invite_row.expires_at, null::text, null::timestamptz, null::text;
    return;
  end if;
  if invite_row.status <> 'pending' then
    return query select case invite_row.status
      when 'revoked' then 'revoked' else 'used' end,
      null::uuid, invite_row.id, null::text, null::text, null::smallint, null::boolean,
      invite_row.expires_at, null::text, null::timestamptz, null::text;
    return;
  end if;

  select * into redemption_row from public.free_invite_redemptions r
  where r.invite_id = invite_row.id and r.code_generation = invite_row.code_generation
  for update;
  if found then
    if redemption_row.state in ('reserved', 'payment_ready') then
      return query select 'reserved'::text, redemption_row.id, invite_row.id, invite_row.email,
        invite_row.role, invite_row.duration_months, invite_row.is_lifetime, invite_row.expires_at,
        redemption_row.setup_session_id, redemption_row.setup_session_expires_at, redemption_row.state;
    else
      return query select 'used'::text, null::uuid, invite_row.id, null::text, null::text,
        null::smallint, null::boolean, invite_row.expires_at, null::text, null::timestamptz,
        redemption_row.state;
    end if;
    return;
  end if;

  insert into public.free_invite_redemptions (
    invite_id, email_normalized, role, duration_months, is_lifetime, code_generation, state,
    billing_consent_at
  ) values (
    invite_row.id, normalized_email, invite_row.role, invite_row.duration_months,
    invite_row.is_lifetime, invite_row.code_generation, 'reserved', now()
  ) returning * into redemption_row;
  return query select 'reserved'::text, redemption_row.id, invite_row.id, invite_row.email,
    invite_row.role, invite_row.duration_months, invite_row.is_lifetime, invite_row.expires_at,
    null::text, null::timestamptz, redemption_row.state;
end;
$$;
revoke all on function public.service_reserve_free_invite_redemption(text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.service_reserve_free_invite_redemption(text, text, text, text, boolean) to service_role;

create function public.service_attach_free_invite_setup_session(
  target_redemption_id uuid,
  target_session_id text,
  target_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  redemption_row public.free_invite_redemptions%rowtype;
  invite_row public.free_invites%rowtype;
  updated_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  select * into redemption_row from public.free_invite_redemptions
  where id = target_redemption_id;
  if not found then return false; end if;
  select * into invite_row from public.free_invites
  where id = redemption_row.invite_id for update;
  select * into redemption_row from public.free_invite_redemptions
  where id = target_redemption_id for update;
  if invite_row.status <> 'pending' or invite_row.expires_at <= now()
     or invite_row.code_generation <> redemption_row.code_generation
     or invite_row.is_lifetime or redemption_row.state <> 'reserved'
     or target_session_id is null or char_length(target_session_id) > 255
     or target_expires_at is null or target_expires_at <= now() then
    return false;
  end if;
  if redemption_row.setup_session_id is not null
     and redemption_row.setup_session_expires_at > now()
     and redemption_row.setup_session_id <> target_session_id then
    return false;
  end if;
  update public.free_invite_redemptions
  set setup_session_id = target_session_id,
      setup_session_expires_at = target_expires_at,
      failure_code = null
  where id = target_redemption_id;
  get diagnostics updated_count = row_count;
  return updated_count = 1;
end;
$$;
revoke all on function public.service_attach_free_invite_setup_session(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.service_attach_free_invite_setup_session(uuid, text, timestamptz) to service_role;

create function public.service_mark_free_invite_payment_ready(
  target_redemption_id uuid,
  target_payment_method_id text,
  target_customer_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  redemption_row public.free_invite_redemptions%rowtype;
  invite_row public.free_invites%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  select * into redemption_row from public.free_invite_redemptions
  where id = target_redemption_id;
  if not found then return false; end if;
  select * into invite_row from public.free_invites
  where id = redemption_row.invite_id for update;
  select * into redemption_row from public.free_invite_redemptions
  where id = target_redemption_id for update;
  if invite_row.status <> 'pending' or invite_row.expires_at <= now()
     or invite_row.code_generation <> redemption_row.code_generation
     or invite_row.is_lifetime or redemption_row.state <> 'reserved'
     or redemption_row.setup_session_id is null
     or target_payment_method_id is null or target_customer_id is null then
    return false;
  end if;
  update public.free_invite_redemptions
  set state = 'payment_ready', payment_method_id = target_payment_method_id,
      stripe_customer_id = target_customer_id, failure_code = null
  where id = target_redemption_id;
  return true;
end;
$$;
revoke all on function public.service_mark_free_invite_payment_ready(uuid, text, text) from public, anon, authenticated;
grant execute on function public.service_mark_free_invite_payment_ready(uuid, text, text) to service_role;

create function public.service_fail_free_invite_redemption(
  target_redemption_id uuid,
  target_safe_error_code text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_safe_error_code is null or target_safe_error_code !~ '^[a-z][a-z0-9_]{0,79}$' then
    raise exception 'Invalid safe error code' using errcode = '22023';
  end if;
  update public.free_invite_redemptions
  set failure_code = target_safe_error_code
  where id = target_redemption_id and state in ('reserved', 'payment_ready', 'account_created');
  get diagnostics updated_count = row_count;
  return updated_count = 1;
end;
$$;
revoke all on function public.service_fail_free_invite_redemption(uuid, text) from public, anon, authenticated;
grant execute on function public.service_fail_free_invite_redemption(uuid, text) to service_role;

create function private.prepare_free_invite_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  redemption_id uuid;
  invite_row public.free_invites%rowtype;
  redemption_row public.free_invite_redemptions%rowtype;
  normalized_email text := lower(btrim(coalesce(new.email, '')));
  requested_role text := coalesce(new.raw_user_meta_data ->> 'account_type', '');
begin
  -- Only Admin API writes to app_metadata are trusted. Public sign-up user_metadata is mutable
  -- and must never reserve or bind a comp invite.
  if not (coalesce(new.raw_app_meta_data, '{}'::jsonb) ? 'free_invite_redemption_id') then
    new.raw_user_meta_data := coalesce(new.raw_user_meta_data, '{}'::jsonb) - 'free_invite_redemption_id';
    return new;
  end if;
  begin
    redemption_id := (new.raw_app_meta_data ->> 'free_invite_redemption_id')::uuid;
  exception when others then
    raise exception 'This invitation can’t be used with these sign-up details' using errcode = 'P0001';
  end;
  select * into redemption_row from public.free_invite_redemptions
  where id = redemption_id;
  if not found then
    raise exception 'This invitation can’t be used with these sign-up details' using errcode = 'P0001';
  end if;
  select * into invite_row from public.free_invites
  where id = redemption_row.invite_id for update;
  select * into redemption_row from public.free_invite_redemptions
  where id = redemption_id for update;
  if invite_row.status <> 'pending' or invite_row.code_hash is null
     or invite_row.expires_at <= now()
     or invite_row.code_generation <> redemption_row.code_generation
     or redemption_row.state not in ('reserved', 'payment_ready')
     or redemption_row.billing_consent_at is null
     or invite_row.email_normalized <> normalized_email
     or redemption_row.email_normalized <> normalized_email
     or invite_row.role <> requested_role or redemption_row.role <> requested_role
     or coalesce(new.raw_user_meta_data ->> 'coach_requested', '') <>
       (case when requested_role = 'member' then 'false' else 'true' end)
     or (not invite_row.is_lifetime and
       (redemption_row.state <> 'payment_ready' or redemption_row.payment_method_id is null)) then
    raise exception 'This invitation can’t be used with these sign-up details' using errcode = 'P0001';
  end if;

  -- The one-time claim handle is supplied by the trusted Admin API and retained only until the
  -- AFTER trigger binds it to this auth user. It is never the invite code or its hash.
  new.raw_user_meta_data := coalesce(new.raw_user_meta_data, '{}'::jsonb) - 'free_invite_redemption_id';
  return new;
end;
$$;
revoke all on function private.prepare_free_invite_auth_user() from public, anon, authenticated, service_role;
create trigger auth_users_prepare_free_invite
before insert on auth.users
for each row execute function private.prepare_free_invite_auth_user();

create function private.consume_free_invite_on_auth_user_create()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  redemption_id uuid;
  invite_row public.free_invites%rowtype;
  redemption_row public.free_invite_redemptions%rowtype;
  normalized_email text := lower(btrim(coalesce(new.email, '')));
  requested_role text := coalesce(new.raw_user_meta_data ->> 'account_type', '');
begin
  if not (coalesce(new.raw_app_meta_data, '{}'::jsonb) ? 'free_invite_redemption_id') then
    return new;
  end if;
  begin
    redemption_id := (new.raw_app_meta_data ->> 'free_invite_redemption_id')::uuid;
  exception when others then
    raise exception 'This invitation can’t be used with these sign-up details' using errcode = 'P0001';
  end;
  select * into redemption_row from public.free_invite_redemptions
  where id = redemption_id;
  if not found then
    raise exception 'This invitation can’t be used with these sign-up details' using errcode = 'P0001';
  end if;
  select * into invite_row from public.free_invites
  where id = redemption_row.invite_id for update;
  select * into redemption_row from public.free_invite_redemptions
  where id = redemption_id for update;
  if invite_row.status <> 'pending' or invite_row.code_hash is null
     or invite_row.expires_at <= now()
     or invite_row.code_generation <> redemption_row.code_generation
     or redemption_row.state not in ('reserved', 'payment_ready')
     or redemption_row.billing_consent_at is null
     or invite_row.email_normalized <> normalized_email
     or redemption_row.email_normalized <> normalized_email
     or invite_row.role <> requested_role or redemption_row.role <> requested_role
     or coalesce(new.raw_user_meta_data ->> 'coach_requested', '') <>
       (case when requested_role = 'member' then 'false' else 'true' end)
     or (not invite_row.is_lifetime and
       (redemption_row.state <> 'payment_ready' or redemption_row.payment_method_id is null)) then
    raise exception 'This invitation can’t be used with these sign-up details' using errcode = 'P0001';
  end if;

  update public.free_invites
  set status = 'accepted', redeemed_by = new.id,
      accepted_at = now(), grant_kind = 'signup'
  where id = invite_row.id;
  update public.free_invite_redemptions
  set state = 'account_created', auth_user_id = new.id, failure_code = null
  where id = redemption_id;
  insert into public.free_invite_customer_exclusions(user_id, first_invite_id)
  values (new.id, invite_row.id)
  on conflict (user_id) do nothing;
  if invite_row.role <> 'member' and invite_row.grant_kind = 'signup' then
    insert into public.free_invite_professional_applicants(user_id, invite_id, role)
    values (new.id, invite_row.id, invite_row.role)
    on conflict (user_id) do nothing;
  end if;
  insert into public.free_invite_audit_events(invite_id, action, target_user_id, metadata)
  values (invite_row.id, 'redeem', new.id,
    jsonb_build_object('role', invite_row.role, 'duration_months', invite_row.duration_months,
      'is_lifetime', invite_row.is_lifetime));

  update auth.users
  set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) - 'free_invite_redemption_id'
  where id = new.id;
  return new;
end;
$$;
revoke all on function private.consume_free_invite_on_auth_user_create() from public, anon, authenticated, service_role;
create trigger auth_users_consume_free_invite
after insert on auth.users
for each row execute function private.consume_free_invite_on_auth_user_create();

create or replace function private.is_free_invite_account_closed(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_user_id is not null and exists (
    select 1 from public.free_invite_account_closures c
    where c.user_id = target_user_id and c.status in ('pending_cancel', 'closed')
  );
$$;
revoke all on function private.is_free_invite_account_closed(uuid) from public, anon;
grant execute on function private.is_free_invite_account_closed(uuid) to authenticated, service_role;

create or replace function private.has_role(target_user_id uuid, expected_role public.user_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = target_user_id and p.role = expected_role
  ) and not private.is_free_invite_account_closed(target_user_id) and (
    expected_role <> 'member'::public.user_role
    or not exists (
      select 1 from public.free_invite_professional_applicants a
      where a.user_id = target_user_id
    )
  );
$$;

-- A closure may be applied after a JWT was issued. These restrictive policies prevent that stale
-- token from continuing to read or edit its own profile, membership, credential, or capability rows.
create policy "Free invite closure blocks stale profile access"
on public.profiles as restrictive for all to authenticated
using (not private.is_free_invite_account_closed((select auth.uid())))
with check (not private.is_free_invite_account_closed((select auth.uid())));
create policy "Free invite closure blocks stale membership access"
on public.platform_memberships as restrictive for all to authenticated
using (not private.is_free_invite_account_closed((select auth.uid())))
with check (not private.is_free_invite_account_closed((select auth.uid())));
create policy "Free invite closure blocks stale credential access"
on public.coach_credentials as restrictive for all to authenticated
using (not private.is_free_invite_account_closed((select auth.uid())))
with check (not private.is_free_invite_account_closed((select auth.uid())));
create policy "Free invite closure blocks stale credential event access"
on public.credential_events as restrictive for all to authenticated
using (not private.is_free_invite_account_closed((select auth.uid())))
with check (not private.is_free_invite_account_closed((select auth.uid())));
create policy "Free invite closure blocks stale capability access"
on public.coach_professional_capabilities as restrictive for all to authenticated
using (not private.is_free_invite_account_closed((select auth.uid())))
with check (not private.is_free_invite_account_closed((select auth.uid())));
create policy "Free invite closure blocks stale capability event access"
on public.coach_professional_capability_events as restrictive for all to authenticated
using (not private.is_free_invite_account_closed((select auth.uid())))
with check (not private.is_free_invite_account_closed((select auth.uid())));
create policy "Free invite closure blocks stale activation access"
on public.coach_activations as restrictive for all to authenticated
using (not private.is_free_invite_account_closed((select auth.uid())))
with check (not private.is_free_invite_account_closed((select auth.uid())));

create function private.free_invite_account_lookup(target_email text, target_role text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  normalized_email text := lower(btrim(coalesce(target_email, '')));
  target_user_id uuid;
  display_name text;
  profile_role text;
  coach_requested boolean;
  existing_role text;
  has_fitness boolean;
  has_nutrition boolean;
  has_rejected_nutrition boolean;
  kind text;
begin
  if target_role not in ('member', 'coach', 'nutritionist', 'coach_nutritionist')
     or char_length(normalized_email) not between 3 and 320 then
    return jsonb_build_object('kind', 'invalid', 'message', 'Enter a valid email and role.');
  end if;
  select u.id, p.display_name, p.role::text, p.coach_requested
    into target_user_id, display_name, profile_role, coach_requested
  from auth.users u
  join public.profiles p on p.id = u.id
  where lower(u.email) = normalized_email
  order by u.created_at desc
  limit 1;
  if not found then
    if exists (
      select 1 from public.free_invite_account_closures c
      where c.email_normalized = normalized_email and c.status in ('pending_cancel', 'closed')
    ) then
      return jsonb_build_object('kind', 'closed_or_rejected', 'message', 'A prior account for this address was closed.');
    end if;
    return jsonb_build_object('kind', 'not_found');
  end if;

  if exists (select 1 from public.free_invite_account_closures c
      where c.user_id = target_user_id and c.status in ('pending_cancel', 'closed')) then
    return jsonb_build_object('kind', 'closed_or_rejected', 'accountId', target_user_id,
      'displayName', display_name, 'existingRole', profile_role,
      'message', 'This account is closed and needs explicit confirmation.');
  end if;

  select
    exists (
      select 1 from public.coach_professional_capabilities c
      where c.coach_id = target_user_id and c.capability = 'fitness_training'
        and c.status in ('requested', 'approved', 'needs_info')
    ) or exists (
      select 1 from public.coach_activations a
      where a.coach_id = target_user_id and a.plan in ('coach', 'coach_nutritionist')
    ),
    exists (
      select 1 from public.coach_professional_capabilities c
      where c.coach_id = target_user_id and c.capability = 'nutrition_education'
        and c.status in ('requested', 'approved', 'needs_info')
    ) or exists (
      select 1 from public.coach_activations a
      where a.coach_id = target_user_id and a.plan in ('nutritionist', 'coach_nutritionist')
    )
  into has_fitness, has_nutrition;
  select exists (
    select 1 from public.coach_professional_capabilities c
    where c.coach_id = target_user_id and c.capability = 'nutrition_education'
      and c.status = 'rejected'
  ) into has_rejected_nutrition;

  if profile_role = 'admin' then
    existing_role := 'admin';
  elsif (has_fitness or has_nutrition or coach_requested) then
    if has_fitness and has_nutrition then existing_role := 'coach_nutritionist';
    elsif has_fitness then existing_role := 'coach';
    elsif has_nutrition then existing_role := 'nutritionist';
    elsif profile_role = 'coach' then existing_role := 'coach';
    else existing_role := 'member';
    end if;
  else
    existing_role := 'member';
  end if;

  if target_role in ('nutritionist', 'coach_nutritionist')
     and has_rejected_nutrition and not has_fitness then
    kind := 'closed_or_rejected';
  elsif target_role = existing_role then
    kind := 'same_role';
  elsif target_role = 'coach_nutritionist' and existing_role in ('coach', 'nutritionist') then
    kind := 'can_add_role';
  else
    kind := 'unrelated_role';
  end if;
  return jsonb_build_object('kind', kind, 'accountId', target_user_id,
    'displayName', display_name, 'existingRole', existing_role);
end;
$$;
revoke all on function private.free_invite_account_lookup(text, text) from public, anon, authenticated, service_role;

create function public.admin_free_invite_permissions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return jsonb_build_object('is_owner', private.is_site_owner());
end;
$$;
revoke all on function public.admin_free_invite_permissions() from public, anon;
grant execute on function public.admin_free_invite_permissions() to authenticated;

create function public.admin_lookup_free_invite_account(target_email text, target_role text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return private.free_invite_account_lookup(target_email, target_role);
end;
$$;
revoke all on function public.admin_lookup_free_invite_account(text, text) from public, anon;
grant execute on function public.admin_lookup_free_invite_account(text, text) to authenticated;

create function public.admin_get_free_invite_delivery_details(target_invite_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'personal_note', fi.personal_note,
      'notification_locale', coalesce(fi.notification_locale, 'en')
    )
    from public.free_invites fi where fi.id = target_invite_id
  );
end;
$$;
revoke all on function public.admin_get_free_invite_delivery_details(uuid) from public, anon;
grant execute on function public.admin_get_free_invite_delivery_details(uuid) to authenticated;

create function private.free_invite_admin_projection(target_invite_id uuid)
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
    'status', fi.status,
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

create function public.admin_list_free_invites(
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
    and (target_status is null or fi.status = target_status)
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

create function public.admin_free_invite_revenue_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  active_count integer;
  forgone_value bigint;
  lifetime_monthly bigint;
  converted_count integer;
  eligible_count integer;
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select count(*)::integer,
    coalesce(sum(case when not is_lifetime then coalesce(monthly_price_cents, comp_monthly_value_cents, 0) * duration_months else 0 end), 0)::bigint,
    coalesce(sum(case when is_lifetime then coalesce(monthly_price_cents, comp_monthly_value_cents, 0) else 0 end), 0)::bigint
    into active_count, forgone_value, lifetime_monthly
  from public.free_invites where status = 'active_comp'
    and (coalesce(early_end_at, early_end_notice_end_at, comp_ends_at) is null
      or coalesce(early_end_at, early_end_notice_end_at, comp_ends_at) > now());
  select count(*)::integer into converted_count
  from public.free_invites where status = 'converted';
  select count(*)::integer into eligible_count from public.free_invites
  where status in ('converted', 'ended');
  return jsonb_build_object(
    'active_comps', active_count,
    'forgone_value_cents', forgone_value,
    'lifetime_monthly_forgone_cents', lifetime_monthly,
    'conversion_count', converted_count,
    'conversion_rate', case when eligible_count = 0 then null::numeric else round(converted_count::numeric / eligible_count, 4) end
  );
end;
$$;
revoke all on function public.admin_free_invite_revenue_summary() from public, anon;
grant execute on function public.admin_free_invite_revenue_summary() to authenticated;

create function public.admin_create_free_invite(
  target_email text,
  target_first_name text,
  target_last_name text,
  target_role text,
  target_duration_months smallint,
  target_is_lifetime boolean,
  target_personal_note text,
  target_code_hash text,
  target_monthly_price_cents integer,
  target_confirm_closed_account boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  normalized_email text := lower(btrim(coalesce(target_email, '')));
  account_lookup jsonb;
  account_kind text;
  account_id uuid;
  invite_id uuid;
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if target_is_lifetime and not private.is_site_owner() then
    raise exception 'Only the GYMX2 site owner can create a Lifetime invite' using errcode = '42501';
  end if;
  if char_length(normalized_email) not between 3 and 320 or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or target_role not in ('member', 'coach', 'nutritionist', 'coach_nutritionist')
     or (target_is_lifetime and target_duration_months is not null)
     or (not target_is_lifetime and (target_duration_months is null or target_duration_months not in (1, 3, 6, 12)))
     or target_code_hash is null or target_code_hash !~ '^[0-9a-f]{64}$'
     or target_monthly_price_cents is null or target_monthly_price_cents <= 0 then
    raise exception 'Invalid invite details' using errcode = '22023';
  end if;
  account_lookup := private.free_invite_account_lookup(normalized_email, target_role);
  account_kind := account_lookup ->> 'kind';
  account_id := nullif(account_lookup ->> 'accountId', '')::uuid;
  if account_kind in ('same_role', 'can_add_role') then
    raise exception 'This account already has a matching role. Apply the comp to the existing account.' using errcode = 'P0001';
  elsif account_kind = 'unrelated_role' then
    raise exception 'This email belongs to an unrelated role. Use a separate email address.' using errcode = 'P0001';
  elsif account_kind = 'closed_or_rejected' then
    if target_confirm_closed_account is distinct from true then
      raise exception 'This address has a closed or rejected account. Confirm before sending an invite.' using errcode = 'P0001';
    end if;
    if account_id is not null then
      raise exception 'This email still belongs to a closed account. Use the existing-account action after review.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.free_invites (
    email, email_normalized, first_name, last_name, role, duration_months,
    is_lifetime, personal_note, status, code_hash, code_generation,
    created_by, sent_at, expires_at, monthly_price_cents, comp_is_lifetime,
    comp_monthly_value_cents, notification_locale, grant_kind
  ) values (
    lower(btrim(target_email)), normalized_email, nullif(btrim(target_first_name), ''),
    nullif(btrim(target_last_name), ''), target_role, target_duration_months,
    target_is_lifetime, nullif(btrim(target_personal_note), ''), 'pending', target_code_hash, 1,
    actor, now(), now() + interval '14 days', target_monthly_price_cents,
    target_is_lifetime, target_monthly_price_cents, 'en', 'signup'
  ) returning id into invite_id;
  insert into public.free_invite_audit_events(invite_id, actor_id, action, metadata)
  values (invite_id, actor, 'create', jsonb_build_object(
    'role', target_role, 'duration_months', target_duration_months,
    'is_lifetime', target_is_lifetime, 'email_normalized', normalized_email
  ));
  return private.free_invite_admin_projection(invite_id);
end;
$$;
revoke all on function public.admin_create_free_invite(text, text, text, text, smallint, boolean, text, text, integer, boolean) from public, anon;
grant execute on function public.admin_create_free_invite(text, text, text, text, smallint, boolean, text, text, integer, boolean) to authenticated;

create function public.admin_rotate_free_invite_code(target_invite_id uuid, target_code_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  invite_row public.free_invites%rowtype;
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if target_code_hash is null or target_code_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invite code hash' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites where id = target_invite_id for update;
  if not found then raise exception 'Invite not found' using errcode = 'P0002'; end if;
  if invite_row.is_lifetime and not private.is_site_owner() then
    raise exception 'Only the GYMX2 site owner can modify a Lifetime invite' using errcode = '42501';
  end if;
  if invite_row.status not in ('pending', 'expired') or invite_row.grant_kind <> 'signup' then
    raise exception 'This invite can no longer be resent' using errcode = 'P0001';
  end if;
  update public.free_invite_redemptions
  set state = 'cancelled', failure_code = 'invite_resent'
  where invite_id = target_invite_id
    and code_generation = invite_row.code_generation
    and state in ('reserved', 'payment_ready');
  update public.free_invites
  set status = 'pending', code_hash = target_code_hash,
      code_generation = code_generation + 1,
      sent_at = now(), expires_at = now() + interval '14 days'
  where id = target_invite_id;
  insert into public.free_invite_audit_events(invite_id, actor_id, action, metadata)
  values (target_invite_id, actor, 'resend', jsonb_build_object('generation', invite_row.code_generation + 1));
  return private.free_invite_admin_projection(target_invite_id);
end;
$$;
revoke all on function public.admin_rotate_free_invite_code(uuid, text) from public, anon;
grant execute on function public.admin_rotate_free_invite_code(uuid, text) to authenticated;

create function public.admin_revoke_free_invite(target_invite_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  invite_row public.free_invites%rowtype;
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select * into invite_row from public.free_invites where id = target_invite_id for update;
  if not found then raise exception 'Invite not found' using errcode = 'P0002'; end if;
  if invite_row.is_lifetime and not private.is_site_owner() then
    raise exception 'Only the GYMX2 site owner can modify a Lifetime invite' using errcode = '42501';
  end if;
  if invite_row.status not in ('pending', 'expired') or invite_row.grant_kind <> 'signup' then
    raise exception 'Only an unredeemed invite can be revoked' using errcode = 'P0001';
  end if;
  update public.free_invite_redemptions
  set state = 'cancelled', failure_code = 'invite_revoked'
  where invite_id = target_invite_id and state in ('reserved', 'payment_ready');
  update public.free_invites set status = 'revoked' where id = target_invite_id;
  insert into public.free_invite_audit_events(invite_id, actor_id, action)
  values (target_invite_id, actor, 'revoke');
  return true;
end;
$$;
revoke all on function public.admin_revoke_free_invite(uuid) from public, anon;
grant execute on function public.admin_revoke_free_invite(uuid) to authenticated;

create function public.admin_apply_free_invite_existing(
  target_email text,
  target_user_id uuid,
  target_role text,
  target_duration_months smallint,
  target_is_lifetime boolean,
  target_personal_note text,
  target_monthly_price_cents integer,
  target_confirm_closed_account boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  normalized_email text := lower(btrim(coalesce(target_email, '')));
  account_lookup jsonb;
  account_kind text;
  account_id uuid;
  invite_id uuid;
  prior_invite public.free_invites%rowtype;
  prior_operation_count integer;
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if target_is_lifetime and not private.is_site_owner() then
    raise exception 'Only the GYMX2 site owner can apply a Lifetime comp' using errcode = '42501';
  end if;
  if (target_is_lifetime and target_duration_months is not null)
     or (not target_is_lifetime and (target_duration_months is null or target_duration_months not in (1, 3, 6, 12)))
     or target_role not in ('member', 'coach', 'nutritionist', 'coach_nutritionist')
     or target_monthly_price_cents is null or target_monthly_price_cents <= 0 then
    raise exception 'Invalid existing-account comp details' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtextextended(target_user_id::text, 9001));
  account_lookup := private.free_invite_account_lookup(normalized_email, target_role);
  account_kind := account_lookup ->> 'kind';
  account_id := nullif(account_lookup ->> 'accountId', '')::uuid;
  if account_id is null or account_id <> target_user_id or account_kind = 'not_found' then
    raise exception 'The account changed after lookup. Refresh and try again.' using errcode = 'P0001';
  end if;
  if account_kind = 'closed_or_rejected' and target_confirm_closed_account is distinct from true then
    raise exception 'This account is closed or rejected. Confirm before applying a comp.' using errcode = 'P0001';
  end if;
  if account_kind not in ('same_role', 'can_add_role', 'closed_or_rejected') then
    raise exception 'This email belongs to an unrelated role. Use a separate email address.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.free_invite_account_closures c
    where c.user_id = target_user_id and c.status = 'pending_cancel'
  ) then
    raise exception 'Account closure is still being completed. Try again after it finishes.' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from auth.users u where u.id = target_user_id and lower(u.email) = normalized_email
  ) then
    raise exception 'The account email could not be verified.' using errcode = 'P0001';
  end if;

  -- Serialize against every accepted/active invite for this account, including signup grants and
  -- other target roles. This prevents an Admin action from stacking a second external schedule
  -- beside an invite signup or a different comp operation.
  perform 1 from public.free_invites fi
  where fi.redeemed_by = target_user_id and fi.status in ('accepted', 'active_comp')
  order by fi.created_at, fi.id for update;
  select count(*)::integer into prior_operation_count
  from public.free_invites fi
  where fi.redeemed_by = target_user_id and fi.status in ('accepted', 'active_comp');
  if prior_operation_count > 1 then
    raise exception 'This account has multiple active invite operations. Resolve them before applying another comp.'
      using errcode = 'P0001';
  end if;
  select * into prior_invite
  from public.free_invites fi
  where fi.redeemed_by = target_user_id and fi.status in ('accepted', 'active_comp')
  order by fi.created_at desc
  limit 1 for update;
  if found then
    if prior_invite.is_lifetime and not private.is_site_owner() then
      raise exception 'Only the site owner can act while this account has a Lifetime comp operation.'
        using errcode = '42501';
    end if;
    if prior_invite.grant_kind = 'existing'
       and prior_invite.role = target_role
       and prior_invite.duration_months is not distinct from target_duration_months
       and prior_invite.is_lifetime is not distinct from target_is_lifetime then
      return private.free_invite_admin_projection(prior_invite.id);
    end if;
    raise exception 'This account already has an incompatible pending or active invite comp.'
      using errcode = 'P0001';
  end if;

  insert into public.free_invites (
    email, email_normalized, role, duration_months, is_lifetime,
    personal_note, status, created_by, redeemed_by, accepted_at,
    monthly_price_cents, comp_is_lifetime, comp_monthly_value_cents,
    grant_kind, notification_locale
  ) values (
    normalized_email, normalized_email, target_role, target_duration_months,
    target_is_lifetime, nullif(btrim(target_personal_note), ''), 'accepted',
    actor, target_user_id, now(), target_monthly_price_cents,
    target_is_lifetime, target_monthly_price_cents, 'existing',
    (select p.locale from public.profiles p where p.id = target_user_id)
  ) returning id into invite_id;
  insert into public.free_invite_customer_exclusions(user_id, first_invite_id)
  values (target_user_id, invite_id)
  on conflict (user_id) do nothing;
  insert into public.free_invite_audit_events(invite_id, actor_id, action, target_user_id, metadata)
  values (invite_id, actor, 'apply_existing', target_user_id, jsonb_build_object(
    'role', target_role, 'duration_months', target_duration_months,
    'is_lifetime', target_is_lifetime
  ));
  return private.free_invite_admin_projection(invite_id);
end;
$$;
revoke all on function public.admin_apply_free_invite_existing(text, uuid, text, smallint, boolean, text, integer, boolean) from public, anon;
grant execute on function public.admin_apply_free_invite_existing(text, uuid, text, smallint, boolean, text, integer, boolean) to authenticated;

create function public.admin_reopen_free_invite_account(
  target_invite_id uuid,
  target_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  invite_row public.free_invites%rowtype;
  closure_row public.free_invite_account_closures%rowtype;
  had_closure boolean;
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtextextended(target_user_id::text, 9001));
  select * into invite_row from public.free_invites
  where id = target_invite_id and redeemed_by = target_user_id
    and grant_kind = 'existing' for update;
  if not found then
    raise exception 'The confirmed existing-account comp could not be verified' using errcode = 'P0001';
  end if;
  if invite_row.is_lifetime and not private.is_site_owner() then
    raise exception 'Only the GYMX2 site owner can reopen a Lifetime comp account' using errcode = '42501';
  end if;
  select * into closure_row from public.free_invite_account_closures
  where user_id = target_user_id for update;
  had_closure := found;
  if found and closure_row.status = 'pending_cancel' then
    raise exception 'Account closure is still being completed. Try again after it finishes.' using errcode = 'P0001';
  end if;
  if found and closure_row.status = 'closed' then
    update public.free_invite_account_closures
    set status = 'reopened', reopened_at = now(), reopened_by = actor
    where user_id = target_user_id;
  end if;
  insert into public.free_invite_audit_events(invite_id, actor_id, action, target_user_id, metadata)
  values (target_invite_id, actor, 'reopen_account', target_user_id,
    jsonb_build_object('credential_review', 'remains_required',
      'prior_closure', case when had_closure then closure_row.status else 'none' end));
  return true;
end;
$$;
revoke all on function public.admin_reopen_free_invite_account(uuid, uuid) from public, anon;
grant execute on function public.admin_reopen_free_invite_account(uuid, uuid) to authenticated;

create function public.admin_schedule_free_invite_early_end(target_invite_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  invite_row public.free_invites%rowtype;
  notice_end timestamptz;
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select * into invite_row from public.free_invites where id = target_invite_id for update;
  if not found then raise exception 'Invite not found' using errcode = 'P0002'; end if;
  if invite_row.is_lifetime and not private.is_site_owner() then
    raise exception 'Only the GYMX2 site owner can end a Lifetime comp early' using errcode = '42501';
  end if;
  if invite_row.status <> 'active_comp' then
    raise exception 'Only an active comp can be ended early' using errcode = 'P0001';
  end if;
  if invite_row.user_cancel_requested_at is not null then
    raise exception 'The account holder has already scheduled cancellation' using errcode = 'P0001';
  end if;
  if not invite_row.is_lifetime and invite_row.comp_ends_at <= now() + interval '7 days' then
    raise exception 'The finite comp is already within its seven-day end window' using errcode = 'P0001';
  end if;
  if invite_row.early_end_requested_at is not null then
    return private.free_invite_admin_projection(target_invite_id);
  end if;
  notice_end := to_timestamp(ceil(extract(epoch from now() + interval '7 days'))::double precision);
  update public.free_invites set
    early_end_requested_at = now(),
    early_end_notice_end_at = notice_end
  where id = target_invite_id;
  insert into public.free_invite_outbox(invite_id, kind, payload, available_at)
  values (target_invite_id, 'early_ending', jsonb_build_object(
    'role', invite_row.role, 'duration_months', invite_row.duration_months,
    'is_lifetime', invite_row.is_lifetime,
    'monthly_price_cents', coalesce(invite_row.monthly_price_cents, invite_row.comp_monthly_value_cents),
    'notice_end_at', notice_end
  ), now());
  insert into public.free_invite_audit_events(invite_id, actor_id, action, target_user_id)
  values (target_invite_id, actor, 'end_early', invite_row.redeemed_by);
  return private.free_invite_admin_projection(target_invite_id);
end;
$$;
revoke all on function public.admin_schedule_free_invite_early_end(uuid) from public, anon;
grant execute on function public.admin_schedule_free_invite_early_end(uuid) to authenticated;

create function public.service_attach_free_invite_coupon(
  target_invite_id uuid,
  target_coupon_id text,
  target_price_id text,
  target_monthly_price_cents integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_coupon_id is null or target_coupon_id !~ '^coupon_[A-Za-z0-9]+$'
     or target_price_id is null or target_price_id !~ '^price_[A-Za-z0-9]+$'
     or target_monthly_price_cents is null or target_monthly_price_cents <= 0 then
    raise exception 'Invalid free invite billing configuration' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites where id = target_invite_id for update;
  if not found or invite_row.status not in ('pending', 'accepted', 'active_comp') then
    return false;
  end if;
  if (invite_row.stripe_coupon_id is not null and invite_row.stripe_coupon_id <> target_coupon_id)
     or (invite_row.stripe_price_id is not null and invite_row.stripe_price_id <> target_price_id)
     or (invite_row.monthly_price_cents is not null and invite_row.monthly_price_cents <> target_monthly_price_cents) then
    return false;
  end if;
  update public.free_invites set stripe_coupon_id = target_coupon_id,
    stripe_price_id = target_price_id, monthly_price_cents = target_monthly_price_cents,
    comp_monthly_value_cents = target_monthly_price_cents
  where id = target_invite_id;
  return true;
end;
$$;
revoke all on function public.service_attach_free_invite_coupon(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.service_attach_free_invite_coupon(uuid, text, text, integer) to service_role;

create function public.service_get_free_invite_redemption(target_redemption_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'redemption_id', r.id, 'invite_id', r.invite_id, 'email', i.email,
      'role', r.role, 'duration_months', r.duration_months, 'is_lifetime', r.is_lifetime,
      'state', r.state, 'setup_session_id', r.setup_session_id,
      'setup_session_expires_at', r.setup_session_expires_at,
      'payment_method_id', r.payment_method_id, 'stripe_customer_id', r.stripe_customer_id,
      'stripe_subscription_id', r.stripe_subscription_id, 'auth_user_id', r.auth_user_id,
      'code_generation', r.code_generation, 'failure_code', r.failure_code,
      'coupon_id', i.stripe_coupon_id, 'price_id', i.stripe_price_id,
      'monthly_price_cents', coalesce(i.monthly_price_cents, i.comp_monthly_value_cents),
      'comp_started_at', i.comp_started_at, 'comp_ends_at', i.comp_ends_at,
      'early_end_at', i.early_end_at, 'first_charge_at', i.first_charge_at,
      'first_charge_amount_cents', i.first_charge_amount_cents,
      'first_charge_currency', i.first_charge_currency,
      'first_charge_source_id', i.first_charge_source_id,
      'invite_status', i.status, 'invite_expires_at', i.expires_at,
      'invite_code_generation', i.code_generation
    )
    from public.free_invite_redemptions r
    join public.free_invites i on i.id = r.invite_id
    where r.id = target_redemption_id
  );
end;
$$;
revoke all on function public.service_get_free_invite_redemption(uuid) from public, anon, authenticated;
grant execute on function public.service_get_free_invite_redemption(uuid) to service_role;

create function public.service_get_free_invite_for_billing(target_invite_id uuid, target_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'id', i.id, 'email', i.email, 'role', i.role,
      'duration_months', i.duration_months, 'is_lifetime', i.is_lifetime,
      'status', i.status, 'redeemed_by', i.redeemed_by,
      'stripe_customer_id', i.stripe_customer_id,
      'stripe_subscription_id', i.stripe_subscription_id,
      'stripe_coupon_id', i.stripe_coupon_id, 'stripe_price_id', i.stripe_price_id,
      'price_id', i.stripe_price_id,
      'stripe_schedule_id', i.stripe_schedule_id,
      'monthly_price_cents', i.monthly_price_cents,
      'early_end_requested_at', i.early_end_requested_at,
      'early_end_notice_end_at', i.early_end_notice_end_at,
      'early_end_notice_sent_at', i.early_end_notice_sent_at,
      'comp_started_at', i.comp_started_at, 'comp_ends_at', i.comp_ends_at,
      'early_end_at', i.early_end_at, 'early_end_schedule_id', i.early_end_schedule_id,
      'user_cancel_requested_at', i.user_cancel_requested_at,
      'user_cancel_confirmed_at', i.user_cancel_confirmed_at,
      'effective_comp_ends_at', case when i.comp_is_lifetime then coalesce(i.early_end_at,
        case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
        i.comp_ends_at) else least(i.comp_ends_at, coalesce(i.early_end_at,
        case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
        i.comp_ends_at)) end,
      'payment_method_id', current_redemption.payment_method_id,
      'setup_customer_id', current_redemption.stripe_customer_id,
      'redemption_id', current_redemption.id,
      'redemption_state', current_redemption.state,
      'prior_customer_id', prior.stripe_customer_id,
      'prior_subscription_id', prior.stripe_subscription_id,
      'prior_payment_method_id', prior.payment_method_id
    )
    from public.free_invites i
    left join lateral (
      select r.id, r.state, r.payment_method_id, r.stripe_customer_id
      from public.free_invite_redemptions r
      where r.invite_id = i.id and r.auth_user_id = target_user_id
      order by r.created_at desc limit 1
    ) current_redemption on true
    left join lateral (
      select old_i.stripe_customer_id, old_i.stripe_subscription_id, old_r.payment_method_id
      from public.free_invite_account_closures c
      join public.free_invites old_i on old_i.id = c.invite_id
      left join lateral (
        select r.payment_method_id from public.free_invite_redemptions r
        where r.invite_id = old_i.id and r.payment_method_id is not null
        order by r.created_at desc limit 1
      ) old_r on true
      where c.user_id = target_user_id and c.invite_id <> i.id
      order by c.requested_at desc limit 1
    ) prior on true
    where i.id = target_invite_id and i.redeemed_by = target_user_id
      and i.grant_kind in ('signup', 'existing')
  );
end;
$$;
revoke all on function public.service_get_free_invite_for_billing(uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_get_free_invite_for_billing(uuid, uuid) to service_role;

create function public.service_has_pending_free_invite_billing(target_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return exists (
    select 1
    from public.free_invites i
    left join public.free_invite_redemptions r on r.invite_id = i.id
    where i.redeemed_by = target_user_id
      and (
        (i.status = 'accepted' and (i.grant_kind = 'existing' or r.state = 'account_created'))
        or (i.status = 'active_comp' and (
          i.stripe_customer_id is null or i.stripe_subscription_id is null
          or not exists (
            select 1 from public.platform_memberships pm
            where pm.member_id = i.redeemed_by
              and pm.free_invite_id = i.id
              and pm.stripe_customer_id = i.stripe_customer_id
              and pm.stripe_subscription_id = i.stripe_subscription_id
          )
        ))
        or (i.status in ('active_comp', 'converted') and i.user_cancel_requested_at is not null
          and (case when i.comp_is_lifetime then coalesce(i.early_end_at,
            case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
            i.comp_ends_at) else least(i.comp_ends_at, coalesce(i.early_end_at,
            case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
            i.comp_ends_at)) end) <= now()
          and exists (
            select 1 from public.platform_memberships pm
            where pm.member_id = i.redeemed_by
              and pm.free_invite_id = i.id
              and pm.stripe_subscription_id = i.stripe_subscription_id
              and pm.status not in ('canceled', 'incomplete_expired')
          ))
      )
  ) or exists (
    select 1 from public.free_invite_account_closures c
    where c.user_id = target_user_id and c.status in ('pending_cancel', 'closed')
  );
end;
$$;
revoke all on function public.service_has_pending_free_invite_billing(uuid) from public, anon, authenticated;
grant execute on function public.service_has_pending_free_invite_billing(uuid) to service_role;

create function public.service_member_signup_verification_status(target_email text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  normalized_email text := lower(btrim(coalesce(target_email, '')));
  target_user_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if char_length(normalized_email) not between 3 and 320 then
    return 'not_registration';
  end if;
  -- Only the server-controlled app_metadata marker identifies a preverification Member
  -- registration. Auth users can mutate user_metadata before confirming their address, so neither
  -- account_type nor profile role is an authorization signal here.
  select u.id into target_user_id
  from auth.users u
  where lower(btrim(u.email)) = normalized_email
    and u.email_confirmed_at is null
    and nullif(u.raw_app_meta_data ->> 'gymx2_member_registration_id', '') is not null
  order by u.created_at desc limit 1;
  if target_user_id is null then return 'not_registration'; end if;
  if exists (
    select 1 from public.platform_memberships pm
    where pm.member_id = target_user_id and pm.tier = 'regular'
      and pm.status = 'active' and pm.current_period_end > now()
  ) then
    return 'paid';
  end if;
  return 'payment_pending';
end;
$$;
revoke all on function public.service_member_signup_verification_status(text) from public, anon, authenticated;
grant execute on function public.service_member_signup_verification_status(text) to service_role;

-- A public GoTrue Member signup can bypass the app's server action and trigger verification email
-- delivery directly. Mark new ordinary Member identities inside Auth's INSERT transaction so the
-- Send Email Hook can require paid proof before delivering any verification token. Trusted invite
-- redemptions and server-created Member-registration claims already carry their own marker.
create function private.mark_unverified_member_signup_for_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_account_type text := coalesce(new.raw_user_meta_data ->> 'account_type', 'member');
begin
  if nullif(new.raw_app_meta_data ->> 'free_invite_redemption_id', '') is not null
     or nullif(new.raw_app_meta_data ->> 'gymx2_member_registration_id', '') is not null
     or requested_account_type in ('coach', 'nutritionist', 'coach_nutritionist') then
    return new;
  end if;
  new.raw_app_meta_data := jsonb_set(
    coalesce(new.raw_app_meta_data, '{}'::jsonb),
    '{gymx2_member_registration_id}',
    to_jsonb('unregistered:' || new.id::text),
    true
  );
  return new;
end;
$$;
revoke all on function private.mark_unverified_member_signup_for_payment() from public, anon, authenticated, service_role;
create trigger auth_users_mark_member_signup_payment_gate
before insert on auth.users
for each row execute function private.mark_unverified_member_signup_for_payment();

create function public.service_get_free_invite_comp_marker(target_invite_id uuid, target_subscription_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'id', i.id, 'redeemed_by', i.redeemed_by, 'role', i.role,
      'duration_months', i.duration_months, 'is_lifetime', i.is_lifetime,
      'status', i.status, 'stripe_subscription_id', i.stripe_subscription_id,
      'stripe_customer_id', i.stripe_customer_id,
      'comp_started_at', i.comp_started_at, 'comp_ends_at', i.comp_ends_at,
      'early_end_at', i.early_end_at, 'early_end_notice_end_at', i.early_end_notice_end_at,
      'early_end_notice_sent_at', i.early_end_notice_sent_at,
      'user_cancel_requested_at', i.user_cancel_requested_at,
      'user_cancel_confirmed_at', i.user_cancel_confirmed_at,
      'effective_comp_ends_at', case when i.comp_is_lifetime then coalesce(i.early_end_at,
        case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
        i.comp_ends_at) else least(i.comp_ends_at, coalesce(i.early_end_at,
        case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
        i.comp_ends_at)) end,
      'monthly_price_cents', coalesce(i.monthly_price_cents, i.comp_monthly_value_cents)
    )
    from public.free_invites i
    where i.id = target_invite_id and i.stripe_subscription_id = target_subscription_id
      and i.status in ('active_comp', 'converted', 'ended')
  );
end;
$$;
revoke all on function public.service_get_free_invite_comp_marker(uuid, text) from public, anon, authenticated;
grant execute on function public.service_get_free_invite_comp_marker(uuid, text) to service_role;

create function public.service_is_free_invite_customer_excluded(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.role(), '') = 'service_role'
    and exists (select 1 from public.free_invite_customer_exclusions e where e.user_id = target_user_id);
$$;
revoke all on function public.service_is_free_invite_customer_excluded(uuid) from public, anon, authenticated;
grant execute on function public.service_is_free_invite_customer_excluded(uuid) to service_role;

create function public.service_attach_free_invite_existing_subscription(
  target_invite_id uuid,
  target_user_id uuid,
  target_customer_id text,
  target_subscription_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  attached_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_customer_id is null or target_subscription_id is null then
    raise exception 'Invalid existing subscription binding' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites
  where id = target_invite_id and redeemed_by = target_user_id for update;
  if not found or invite_row.grant_kind <> 'existing'
     or invite_row.status not in ('accepted', 'active_comp')
     or invite_row.stripe_coupon_id is null or invite_row.stripe_price_id is null
     or (invite_row.stripe_customer_id is not null and invite_row.stripe_customer_id <> target_customer_id)
     or (invite_row.stripe_subscription_id is not null and invite_row.stripe_subscription_id <> target_subscription_id) then
    return false;
  end if;
  select count(*)::integer into attached_count from public.platform_memberships pm
  where pm.member_id = target_user_id and pm.stripe_customer_id = target_customer_id
    and pm.stripe_subscription_id = target_subscription_id and pm.status = 'active';
  if attached_count <> 1 then return false; end if;
  update public.free_invites set stripe_customer_id = target_customer_id,
    stripe_subscription_id = target_subscription_id
  where id = target_invite_id;
  return true;
end;
$$;
revoke all on function public.service_attach_free_invite_existing_subscription(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.service_attach_free_invite_existing_subscription(uuid, uuid, text, text) to service_role;

create function private.free_invite_role_addition_projection(target_invite_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'invite_id', a.invite_id,
    'user_id', a.user_id,
    'email', i.email,
    'missing_capability', a.missing_capability,
    'state', a.state,
    'classification', a.classification,
    'region', a.jurisdiction_region,
    'created_at', a.created_at,
    'submitted_at', a.submitted_at,
    'reviewed_at', a.reviewed_at,
    'reviewed_by', a.reviewed_by,
    'review_note', a.review_note
  )
  from public.free_invite_role_additions a
  join public.free_invites i on i.id = a.invite_id
  where a.invite_id = target_invite_id;
$$;
revoke all on function private.free_invite_role_addition_projection(uuid) from public, anon, authenticated, service_role;

create function private.ensure_free_invite_role_addition(target_invite_id uuid, target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  has_fitness boolean;
  has_nutrition boolean;
  missing_capability text;
  capability_row public.coach_professional_capabilities%rowtype;
  initial_state text := 'needs_applicant_input';
begin
  select * into invite_row from public.free_invites
  where id = target_invite_id and redeemed_by = target_user_id
    and grant_kind = 'existing' and role = 'coach_nutritionist'
    and status = 'active_comp';
  if not found then return; end if;

  select
    coalesce(bool_or(c.capability = 'fitness_training' and c.status in ('requested', 'approved')), false),
    coalesce(bool_or(c.capability = 'nutrition_education' and c.status in ('requested', 'approved')), false)
  into has_fitness, has_nutrition
  from public.coach_professional_capabilities c where c.coach_id = target_user_id;

  if has_fitness and has_nutrition then return; end if;
  if has_fitness then missing_capability := 'nutrition_education';
  elsif has_nutrition then missing_capability := 'fitness_training';
  else return;
  end if;

  select * into capability_row from public.coach_professional_capabilities c
  where c.coach_id = target_user_id and c.capability = missing_capability
  order by case c.status when 'approved' then 0 when 'requested' then 1 else 2 end, c.updated_at desc
  limit 1;
  if found and capability_row.status = 'requested' then initial_state := 'pending_review';
  elsif found and capability_row.status = 'approved' then initial_state := 'approved';
  end if;

  insert into public.free_invite_role_additions(
    invite_id, user_id, missing_capability, state, classification, jurisdiction_region,
    submitted_at, reviewed_at, reviewed_by
  ) values (
    target_invite_id, target_user_id, missing_capability, initial_state,
    case when missing_capability = 'nutrition_education' and initial_state in ('pending_review', 'approved')
      then capability_row.classification else null end,
    case when missing_capability = 'nutrition_education' and initial_state in ('pending_review', 'approved')
      then capability_row.jurisdiction_region else null end,
    case when initial_state = 'needs_applicant_input' then null else coalesce(capability_row.created_at, now()) end,
    case when initial_state = 'approved' then coalesce(capability_row.reviewed_at, capability_row.created_at) else null end,
    case when initial_state = 'approved' then capability_row.reviewed_by else null end
  ) on conflict (invite_id) do nothing;
end;
$$;
revoke all on function private.ensure_free_invite_role_addition(uuid, uuid) from public, anon, authenticated, service_role;

create function private.sync_free_invite_role_addition_from_capability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.free_invite_role_additions a set
    state = case new.status
      when 'requested' then 'pending_review'
      when 'approved' then 'approved'
      when 'rejected' then 'rejected'
      else 'revoked' end,
    classification = new.classification,
    jurisdiction_region = case when new.capability = 'nutrition_education' then new.jurisdiction_region else null end,
    submitted_at = case when new.status = 'requested' then coalesce(a.submitted_at, now()) else coalesce(a.submitted_at, now()) end,
    reviewed_at = case when new.status = 'requested' then null else coalesce(new.reviewed_at, now()) end,
    reviewed_by = case when new.status = 'requested' then null else coalesce(new.reviewed_by, (select auth.uid())) end,
    review_note = case when new.status = 'requested' then '' else new.review_note end
  where a.user_id = new.coach_id and a.missing_capability = new.capability
    and exists (
      select 1 from public.free_invites i
      where i.id = a.invite_id and i.status in ('active_comp', 'converted', 'ended')
    );
  return new;
end;
$$;
revoke all on function private.sync_free_invite_role_addition_from_capability() from public, anon, authenticated, service_role;
create trigger coach_capabilities_sync_free_invite_addition
after insert or update of status, classification, jurisdiction_region, reviewed_by, reviewed_at, review_note
on public.coach_professional_capabilities
for each row execute function private.sync_free_invite_role_addition_from_capability();

create function public.get_my_free_invite_role_additions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(private.free_invite_role_addition_projection(a.invite_id)
      order by a.created_at desc, a.invite_id)
    from public.free_invite_role_additions a
    join public.free_invites i on i.id = a.invite_id
    where a.user_id = caller
      and a.state in ('needs_applicant_input', 'pending_review', 'rejected', 'revoked')
      and i.status in ('active_comp', 'converted')
      and not private.is_free_invite_account_closed(caller)
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.get_my_free_invite_role_additions() from public, anon;
grant execute on function public.get_my_free_invite_role_additions() to authenticated;

create function public.admin_list_free_invite_role_additions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'Admin access required' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(private.free_invite_role_addition_projection(a.invite_id)
      order by a.created_at desc, a.invite_id)
    from public.free_invite_role_additions a
    where a.state in ('needs_applicant_input', 'pending_review')
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_free_invite_role_additions() from public, anon;
grant execute on function public.admin_list_free_invite_role_additions() to authenticated;

create function public.submit_free_invite_role_addition(
  target_invite_id uuid,
  target_classification text default null,
  target_region text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  addition_row public.free_invite_role_additions%rowtype;
  capability_id uuid;
  existing_status text;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into addition_row from public.free_invite_role_additions a
  where a.invite_id = target_invite_id and a.user_id = caller for update;
  if not found then raise exception 'No matching role addition was found' using errcode = 'P0002'; end if;
  if private.is_free_invite_account_closed(caller) or not exists (
    select 1 from public.free_invites i where i.id = addition_row.invite_id
      and i.redeemed_by = caller and i.grant_kind = 'existing'
      and i.role = 'coach_nutritionist' and i.status in ('active_comp', 'converted')
      and (i.status <> 'converted' or exists (
        select 1 from public.platform_memberships pm
        where pm.member_id = caller and pm.free_invite_id = i.id
          and pm.tier = 'coach_nutritionist' and pm.status = 'active'
          and pm.current_period_end > now()
      ))
  ) then raise exception 'This comp or paid membership is no longer active' using errcode = 'P0001'; end if;
  if addition_row.state in ('pending_review', 'approved') then
    return private.free_invite_role_addition_projection(target_invite_id);
  end if;

  if addition_row.missing_capability = 'nutrition_education' then
    if target_classification not in (
      'nutritionist', 'certified_nutrition_coach', 'registered_dietitian',
      'licensed_dietitian_nutritionist', 'sports_nutrition'
    ) or not private.is_us_state_code(target_region) then
      raise exception 'Choose a nutrition qualification and US state' using errcode = '22023';
    end if;
    perform public.apply_for_nutrition_education(target_classification, target_region);
  else
    if target_classification is not null and target_classification <> 'fitness_trainer' then
      raise exception 'Choose the Coach capability' using errcode = '22023';
    end if;
    insert into public.coach_professional_capabilities(
      coach_id, capability, classification, status, source
    ) values (caller, 'fitness_training', 'fitness_trainer', 'requested', 'signup')
    on conflict (coach_id, capability, classification, jurisdiction_region) do update set
      status = 'requested', source = 'signup', credential_id = null,
      credential_revision = null, reviewed_by = null, reviewed_at = null,
      review_note = '', updated_at = now()
    where public.coach_professional_capabilities.status in ('rejected', 'revoked')
    returning id, status into capability_id, existing_status;
    if capability_id is null then
      select c.id, c.status into capability_id, existing_status
      from public.coach_professional_capabilities c
      where c.coach_id = caller and c.capability = 'fitness_training'
        and c.classification = 'fitness_trainer' and c.jurisdiction_region = 'US';
    else
      insert into public.coach_professional_capability_events(capability_id, actor_id, action)
      values (capability_id, caller, 'requested');
    end if;
    if existing_status = 'approved' then
      return private.free_invite_role_addition_projection(target_invite_id);
    end if;
  end if;

  update public.free_invite_role_additions set state = 'pending_review',
    classification = case when missing_capability = 'nutrition_education' then target_classification else 'fitness_trainer' end,
    jurisdiction_region = case when missing_capability = 'nutrition_education' then upper(target_region) else null end,
    submitted_at = coalesce(submitted_at, now()), reviewed_at = null, reviewed_by = null,
    review_note = ''
  where invite_id = target_invite_id;
  return private.free_invite_role_addition_projection(target_invite_id);
end;
$$;
revoke all on function public.submit_free_invite_role_addition(uuid, text, text) from public, anon;
grant execute on function public.submit_free_invite_role_addition(uuid, text, text) to authenticated;

create function public.admin_review_free_invite_role_addition(
  target_invite_id uuid,
  target_approve boolean,
  target_review_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  addition_row public.free_invite_role_additions%rowtype;
  capability_row public.coach_professional_capabilities%rowtype;
begin
  if not private.is_admin() then raise exception 'Admin access required' using errcode = '42501'; end if;
  if target_approve is null or char_length(coalesce(target_review_note, '')) > 500 then
    raise exception 'Invalid role-addition decision' using errcode = '22023';
  end if;
  select * into addition_row from public.free_invite_role_additions a
  where a.invite_id = target_invite_id for update;
  if not found then raise exception 'Role addition not found' using errcode = 'P0002'; end if;
  if addition_row.missing_capability = 'nutrition_education' then
    raise exception 'Nutrition applications use normal credential review' using errcode = 'P0001';
  end if;
  if addition_row.state <> 'pending_review' then
    raise exception 'The role addition is not awaiting review' using errcode = 'P0001';
  end if;
  select * into capability_row from public.coach_professional_capabilities c
  where c.coach_id = addition_row.user_id and c.capability = 'fitness_training'
    and c.classification = 'fitness_trainer' and c.status = 'requested' for update;
  if not found then raise exception 'The applicant request is no longer pending' using errcode = 'P0001'; end if;

  if target_approve then
    perform private.admin_change_user_role(addition_row.user_id, 'coach'::public.user_role, 'fitness_trainer');
    update public.coach_professional_capabilities set
      reviewed_by = actor, reviewed_at = now(),
      review_note = coalesce(nullif(btrim(target_review_note), ''), 'Coach capability approved after application review.'),
      updated_at = now()
    where id = capability_row.id;
  else
    update public.coach_professional_capabilities set status = 'rejected',
      reviewed_by = actor, reviewed_at = now(),
      review_note = coalesce(nullif(btrim(target_review_note), ''), 'Coach capability rejected after application review.'),
      updated_at = now()
    where id = capability_row.id;
    insert into public.coach_professional_capability_events(capability_id, actor_id, action, note)
    values (capability_row.id, actor, 'rejected', coalesce(nullif(btrim(target_review_note), ''), 'Coach capability rejected after application review.'));
  end if;
  update public.free_invite_role_additions set
    review_note = coalesce(nullif(btrim(target_review_note), ''), ''),
    reviewed_by = actor, reviewed_at = now()
  where invite_id = target_invite_id;
  return private.free_invite_role_addition_projection(target_invite_id);
end;
$$;
revoke all on function public.admin_review_free_invite_role_addition(uuid, boolean, text) from public, anon;
grant execute on function public.admin_review_free_invite_role_addition(uuid, boolean, text) to authenticated;

create function private.record_free_invite_finance_event(
  target_invite_id uuid,
  target_user_id uuid,
  target_subscription_id text,
  target_role text,
  target_duration_months smallint,
  target_is_lifetime boolean,
  target_monthly_price_cents integer,
  target_event_kind text,
  target_occurred_at timestamptz,
  target_invoice_id text,
  target_livemode boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  finance_event jsonb;
  finance_result jsonb;
  stable_record_id text;
  event_type text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_event_kind not in ('comp_granted', 'comp_converted')
     or target_role not in ('member', 'coach', 'nutritionist', 'coach_nutritionist')
     or target_monthly_price_cents is null or target_monthly_price_cents <= 0
     or target_occurred_at is null or target_livemode is null
     or (target_is_lifetime and target_duration_months is not null)
     or (not target_is_lifetime and (target_duration_months is null or target_duration_months not in (1, 3, 6, 12)))
     or (target_event_kind = 'comp_converted' and target_invoice_id is null) then
    raise exception 'Invalid free invite finance event' using errcode = '22023';
  end if;
  event_type := case target_event_kind
    when 'comp_granted' then 'subscription.comp_granted'
    else 'subscription.comp_converted' end;
  stable_record_id := case target_event_kind
    when 'comp_granted' then target_invite_id::text
    else target_invite_id::text || ':' || target_invoice_id end;
  finance_event := jsonb_build_object(
    'schema_version', 1,
    'event_key', 'gymx2:free_invite:' || target_event_kind || ':' || stable_record_id,
    'event_type', event_type,
    'occurred_at', target_occurred_at,
    'source', jsonb_build_object(
      'provider', 'gymx2', 'account_id', 'platform', 'livemode', target_livemode,
      'record_kind', 'free_invite', 'record_id', stable_record_id,
      'references', case when target_invoice_id is null then '{}'::jsonb
        else jsonb_build_object('invoice_id', target_invoice_id) end
    ),
    'transaction', jsonb_build_object(
      'original_order_id', target_invite_id::text,
      'invoice_id', target_invoice_id,
      'customer_account_id', target_user_id::text,
      'product_or_service_id', 'platform_membership:' || target_role,
      'membership_subscription_id', target_subscription_id,
      'currency_code', 'USD',
      'gross_amount_minor', '0',
      'processing_fee_minor', null,
      'fee_basis', 'unknown',
      'policy_version', 'free_invite_comp_v1'
    ),
    'allocations', '[]'::jsonb
  );
  finance_result := public.finance_record_event(finance_event);
  if coalesce(finance_result ->> 'status', '') not in ('recorded', 'duplicate') then
    raise exception 'Free invite finance event could not be recorded' using errcode = 'P0001';
  end if;
  return finance_result;
end;
$$;
revoke all on function private.record_free_invite_finance_event(uuid, uuid, text, text, smallint, boolean, integer, text, timestamptz, text, boolean) from public, anon, authenticated, service_role;

create function public.service_record_free_invite_subscription(
  target_invite_id uuid,
  target_redemption_id uuid,
  target_user_id uuid,
  target_customer_id text,
  target_subscription_id text,
  target_schedule_id text,
  target_comp_started_at timestamptz,
  target_comp_ends_at timestamptz,
  target_is_lifetime boolean,
  target_first_charge_at timestamptz,
  target_first_charge_amount_cents integer,
  target_first_charge_currency text,
  target_first_charge_source_kind text,
  target_first_charge_source_id text,
  target_livemode boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  redemption_row public.free_invite_redemptions%rowtype;
  expected_tier text;
  current_end timestamptz;
  normalized_first_charge_currency text := upper(target_first_charge_currency);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_customer_id is null or target_subscription_id is null
     or target_comp_started_at is null or target_livemode is null or target_is_lifetime is null
     or (target_is_lifetime and (target_comp_ends_at is not null or target_first_charge_at is not null
       or target_first_charge_amount_cents is not null or target_first_charge_currency is not null
       or target_first_charge_source_kind is not null or target_first_charge_source_id is not null))
     or (not target_is_lifetime and (
       target_comp_ends_at is null or target_schedule_id is null
       or target_comp_ends_at <= target_comp_started_at
       or not (
         (target_first_charge_at is null and target_first_charge_amount_cents is null
           and target_first_charge_currency is null and target_first_charge_source_kind is null
           and target_first_charge_source_id is null)
         or (target_first_charge_at is not null and target_first_charge_amount_cents is not null
           and target_first_charge_currency is not null and target_first_charge_source_kind is not null
           and target_first_charge_source_id is not null
           and target_first_charge_amount_cents > 0
           and normalized_first_charge_currency ~ '^[A-Z]{3}$'
           and target_first_charge_source_kind = 'subscription_schedule'
           and target_first_charge_source_id = target_schedule_id
           and target_first_charge_at >= target_comp_ends_at)
       )
     )) then
    raise exception 'Invalid free invite subscription state' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites where id = target_invite_id for update;
  if not found or invite_row.redeemed_by is distinct from target_user_id
     or invite_row.status not in ('accepted', 'active_comp')
     or invite_row.is_lifetime is distinct from target_is_lifetime
     or invite_row.stripe_coupon_id is null or invite_row.stripe_price_id is null then
    return false;
  end if;
  if target_redemption_id is not null then
    select * into redemption_row from public.free_invite_redemptions
    where id = target_redemption_id and invite_id = target_invite_id for update;
    if not found or redemption_row.auth_user_id is distinct from target_user_id
       or redemption_row.state not in ('payment_ready', 'account_created', 'active_comp')
       or (invite_row.grant_kind = 'existing' and redemption_row.billing_consent_at is null)
       or redemption_row.role is distinct from invite_row.role
       or redemption_row.duration_months is distinct from invite_row.duration_months
       or redemption_row.is_lifetime is distinct from invite_row.is_lifetime
       or (redemption_row.stripe_customer_id is not null
         and redemption_row.stripe_customer_id is distinct from target_customer_id)
       or (not target_is_lifetime and redemption_row.stripe_customer_id is null)
       or (redemption_row.stripe_subscription_id is not null
         and redemption_row.stripe_subscription_id <> target_subscription_id) then
      return false;
    end if;
  elsif invite_row.grant_kind <> 'existing' then
    return false;
  end if;
  if not target_is_lifetime and (
       invite_row.stripe_schedule_operation_key is null
       or invite_row.stripe_schedule_operation_started_at is null
       or invite_row.stripe_schedule_id is distinct from target_schedule_id
     ) then
    return false;
  end if;
  if invite_row.stripe_subscription_id is not null
     and invite_row.stripe_subscription_id <> target_subscription_id then
    return false;
  end if;
  expected_tier := case invite_row.role
    when 'member' then 'regular'
    when 'coach' then 'coach'
    when 'nutritionist' then 'nutritionist'
    else 'coach_nutritionist' end;
  select pm.current_period_end into current_end
  from public.platform_memberships pm
  where pm.member_id = target_user_id and pm.stripe_subscription_id = target_subscription_id
    and pm.stripe_customer_id = target_customer_id and pm.stripe_price_id = invite_row.stripe_price_id
    and pm.tier = expected_tier and pm.status = 'active'
  for update;
  if not found or current_end is null then
    return false;
  end if;

  update public.free_invites set
    status = 'active_comp', stripe_customer_id = target_customer_id,
    stripe_subscription_id = target_subscription_id,
    stripe_schedule_id = target_schedule_id,
    comp_started_at = target_comp_started_at, comp_ends_at = target_comp_ends_at,
    comp_is_lifetime = target_is_lifetime,
    stripe_livemode = target_livemode,
    monthly_price_cents = coalesce(monthly_price_cents, comp_monthly_value_cents),
    comp_monthly_value_cents = coalesce(monthly_price_cents, comp_monthly_value_cents),
    first_charge_at = target_first_charge_at,
    first_charge_amount_cents = target_first_charge_amount_cents,
    first_charge_currency = normalized_first_charge_currency,
    first_charge_verified_at = case when target_first_charge_at is null then null else now() end,
    first_charge_checked_at = now(),
    first_charge_source_kind = target_first_charge_source_kind,
    first_charge_source_id = target_first_charge_source_id
  where id = target_invite_id;
  update public.platform_memberships set
    free_invite_id = target_invite_id, comp_started_at = target_comp_started_at,
    comp_ends_at = target_comp_ends_at, comp_is_lifetime = target_is_lifetime,
    comp_monthly_value_cents = invite_row.monthly_price_cents,
    comp_first_charge_at = target_first_charge_at,
    comp_first_charge_amount_cents = target_first_charge_amount_cents
  where member_id = target_user_id and stripe_subscription_id = target_subscription_id;
  if target_redemption_id is not null then
    update public.free_invite_redemptions set state = 'active_comp',
      stripe_customer_id = target_customer_id, stripe_subscription_id = target_subscription_id,
      failure_code = null
    where id = target_redemption_id;
  end if;
  insert into finance.free_invite_comp_evidence(
    invite_id, user_id, role, duration_months, is_lifetime, stripe_subscription_id,
    monthly_forgone_value_cents, total_forgone_value_cents,
    comp_ends_at, first_charge_at, first_charge_amount_cents, occurred_at, status
  ) values (
    target_invite_id, target_user_id, invite_row.role, invite_row.duration_months,
    target_is_lifetime, target_subscription_id,
    coalesce(invite_row.monthly_price_cents, invite_row.comp_monthly_value_cents),
    case when target_is_lifetime then null else
      coalesce(invite_row.monthly_price_cents, invite_row.comp_monthly_value_cents) * invite_row.duration_months end,
    target_comp_ends_at, target_first_charge_at, target_first_charge_amount_cents, target_comp_started_at, 'active'
  ) on conflict (invite_id) do update set
    comp_ends_at = excluded.comp_ends_at,
    first_charge_at = excluded.first_charge_at,
    first_charge_amount_cents = excluded.first_charge_amount_cents,
    status = 'active';

  if invite_row.status <> 'active_comp' then
    perform private.record_free_invite_finance_event(
      target_invite_id, target_user_id, target_subscription_id, invite_row.role,
      invite_row.duration_months, target_is_lifetime,
      coalesce(invite_row.monthly_price_cents, invite_row.comp_monthly_value_cents),
      'comp_granted', target_comp_started_at, null, target_livemode
    );
    insert into public.free_invite_audit_events(invite_id, action, target_user_id, metadata)
    values (target_invite_id, 'comp_start', target_user_id, jsonb_build_object(
      'reason', 'comp_started', 'duration_months', invite_row.duration_months,
      'is_lifetime', target_is_lifetime
    ));
  end if;
  -- A Combined price comp never approves the extra professional capability. Preserve the
  -- existing side and create an explicit application/review task only after billing is confirmed.
  perform private.ensure_free_invite_role_addition(target_invite_id, target_user_id);
  if target_first_charge_at is not null then
    insert into public.free_invite_outbox(invite_id, kind, payload, available_at)
    values (target_invite_id, 'reminder', jsonb_build_object(
      'first_charge_at', target_first_charge_at,
      'first_charge_amount_cents', target_first_charge_amount_cents,
      'first_charge_currency', normalized_first_charge_currency
    ), greatest(now(), target_first_charge_at - interval '7 days'))
    on conflict (invite_id, kind) do update set
      payload = excluded.payload, available_at = excluded.available_at,
      state = 'queued'
    where public.free_invite_outbox.state not in ('sent', 'leased');
  end if;
  return true;
end;
$$;
revoke all on function public.service_record_free_invite_subscription(uuid, uuid, uuid, text, text, text, timestamptz, timestamptz, boolean, timestamptz, integer, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.service_record_free_invite_subscription(uuid, uuid, uuid, text, text, text, timestamptz, timestamptz, boolean, timestamptz, integer, text, text, text, boolean) to service_role;

create function public.service_set_free_invite_first_charge(
  target_invite_id uuid,
  target_subscription_id text,
  target_schedule_id text,
  target_first_charge_at timestamptz,
  target_first_charge_amount_cents integer,
  target_first_charge_currency text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  normalized_first_charge_currency text := upper(target_first_charge_currency);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_schedule_id is null or target_first_charge_at is null
     or target_first_charge_amount_cents is null or target_first_charge_amount_cents <= 0
     or normalized_first_charge_currency is null or normalized_first_charge_currency !~ '^[A-Z]{3}$' then
    raise exception 'Invalid first-charge snapshot' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites
  where id = target_invite_id and stripe_subscription_id = target_subscription_id
  for update;
  if not found or invite_row.status <> 'active_comp'
     or invite_row.comp_ends_at is null or target_first_charge_at < invite_row.comp_ends_at
     or invite_row.user_cancel_requested_at is not null
     or coalesce(invite_row.early_end_schedule_id, invite_row.stripe_schedule_id) is distinct from target_schedule_id then
    return false;
  end if;
  update public.free_invites set
    first_charge_at = target_first_charge_at,
    first_charge_amount_cents = target_first_charge_amount_cents,
    first_charge_currency = normalized_first_charge_currency,
    first_charge_verified_at = now(),
    first_charge_checked_at = now(),
    first_charge_source_kind = 'subscription_schedule',
    first_charge_source_id = target_schedule_id
  where id = target_invite_id;
  update public.platform_memberships set
    comp_first_charge_at = target_first_charge_at,
    comp_first_charge_amount_cents = target_first_charge_amount_cents
  where free_invite_id = target_invite_id and stripe_subscription_id = target_subscription_id;
  update finance.free_invite_comp_evidence set
    first_charge_at = target_first_charge_at,
    first_charge_amount_cents = target_first_charge_amount_cents
  where invite_id = target_invite_id;
  insert into public.free_invite_outbox(invite_id, kind, payload, available_at)
  values (target_invite_id, 'reminder', jsonb_build_object(
    'first_charge_at', target_first_charge_at,
    'first_charge_amount_cents', target_first_charge_amount_cents,
    'first_charge_currency', normalized_first_charge_currency
  ), greatest(now(), target_first_charge_at - interval '7 days'))
  on conflict (invite_id, kind) do update set
    payload = excluded.payload, available_at = excluded.available_at
  where public.free_invite_outbox.state not in ('sent', 'leased');
  return true;
end;
$$;
revoke all on function public.service_set_free_invite_first_charge(uuid, text, text, timestamptz, integer, text) from public, anon, authenticated;
grant execute on function public.service_set_free_invite_first_charge(uuid, text, text, timestamptz, integer, text) to service_role;

create function public.service_list_free_invites_needing_first_charge(target_limit integer default 50)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return query
  with candidates as (
    select i.id
    from public.free_invites i
    where i.status = 'active_comp'
      and (not i.comp_is_lifetime or (i.early_end_at is not null and i.early_end_schedule_id is not null))
      and i.stripe_schedule_id is not null and i.stripe_subscription_id is not null
      and i.stripe_customer_id is not null and i.first_charge_at is null
      and i.user_cancel_requested_at is null
      and coalesce(i.early_end_at, i.comp_ends_at) <= now() + interval '8 days'
      and (i.first_charge_checked_at is null
        or i.first_charge_checked_at <= now() - interval '1 hour')
    order by i.comp_ends_at, i.id
    limit greatest(1, least(coalesce(target_limit, 50), 100))
    for update skip locked
  ), checked as (
    update public.free_invites i set first_charge_checked_at = now()
    from candidates c where i.id = c.id
    returning i.*
  )
  select jsonb_build_object(
    'invite_id', i.id, 'user_id', i.redeemed_by, 'email', i.email,
    'locale', coalesce(i.notification_locale, 'en'), 'role', i.role,
    'duration_months', i.duration_months, 'is_lifetime', i.is_lifetime,
    'stripe_customer_id', i.stripe_customer_id,
    'stripe_subscription_id', i.stripe_subscription_id,
    'stripe_schedule_id', i.stripe_schedule_id,
    'stripe_coupon_id', i.stripe_coupon_id, 'stripe_price_id', i.stripe_price_id,
    'stripe_livemode', i.stripe_livemode, 'comp_started_at', i.comp_started_at,
    'comp_ends_at', i.comp_ends_at,
    'early_end_at', i.early_end_at,
    'early_end_schedule_id', i.early_end_schedule_id
  )
  from checked i;
end;
$$;
revoke all on function public.service_list_free_invites_needing_first_charge(integer) from public, anon, authenticated;
grant execute on function public.service_list_free_invites_needing_first_charge(integer) to service_role;

create function public.service_schedule_free_invite_comp_cancellation(
  target_invite_id uuid,
  target_subscription_id text,
  target_schedule_id text,
  target_cancel_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  changed integer;
  effective_end timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_cancel_at is null then
    raise exception 'Invalid cancellation schedule' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites
  where id = target_invite_id and stripe_subscription_id = target_subscription_id for update;
  if not found or (invite_row.status <> 'active_comp' and not (
    invite_row.status = 'converted' and invite_row.user_cancel_requested_at is not null
  )) then
    return false;
  end if;
  effective_end := case when invite_row.comp_is_lifetime then coalesce(invite_row.early_end_at,
    case when invite_row.early_end_notice_sent_at is not null then invite_row.early_end_notice_end_at end,
    invite_row.comp_ends_at) else least(invite_row.comp_ends_at, coalesce(invite_row.early_end_at,
    case when invite_row.early_end_notice_sent_at is not null then invite_row.early_end_notice_end_at end,
    invite_row.comp_ends_at)) end;
  if effective_end is null or effective_end is distinct from target_cancel_at or
     (target_schedule_id is null and not invite_row.comp_is_lifetime) or
     (invite_row.stripe_schedule_id is distinct from target_schedule_id and not (
       invite_row.comp_is_lifetime and target_schedule_id is not null
       and invite_row.stripe_schedule_id is null
       and invite_row.early_end_schedule_operation_schedule_id = target_schedule_id
     )) then
    return false;
  end if;
  update public.platform_memberships set cancel_at = target_cancel_at
  where free_invite_id = target_invite_id and stripe_subscription_id = target_subscription_id
    and member_id = invite_row.redeemed_by;
  get diagnostics changed = row_count;
  if changed <> 1 then return false; end if;
  update public.free_invites set
    user_cancel_requested_at = coalesce(user_cancel_requested_at, now()),
    stripe_schedule_id = coalesce(stripe_schedule_id, target_schedule_id)
  where id = target_invite_id;
  return true;
end;
$$;
revoke all on function public.service_schedule_free_invite_comp_cancellation(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.service_schedule_free_invite_comp_cancellation(uuid, text, text, timestamptz) to service_role;

create function public.service_list_pending_free_invite_user_cancellations(target_limit integer default 50)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return query
  with candidates as (
    select i.id
    from public.free_invites i
    where i.status in ('active_comp', 'converted') and i.user_cancel_requested_at is not null
      and exists (
        select 1 from public.platform_memberships pm
        where pm.free_invite_id = i.id
          and pm.stripe_subscription_id = i.stripe_subscription_id
          and pm.member_id = i.redeemed_by
          and pm.status not in ('canceled', 'incomplete_expired')
      )
    order by i.user_cancel_last_checked_at nulls first, i.user_cancel_requested_at, i.id
    limit greatest(1, least(coalesce(target_limit, 50), 100))
    for update of i skip locked
  ), claimed as (
    update public.free_invites i set user_cancel_last_checked_at = now()
    from candidates c where i.id = c.id
    returning i.*
  )
  select jsonb_build_object(
    'invite_id', i.id,
    'user_id', i.redeemed_by,
    'email', i.email,
    'role', i.role,
    'duration_months', i.duration_months,
    'is_lifetime', i.is_lifetime,
    'stripe_customer_id', i.stripe_customer_id,
    'stripe_subscription_id', i.stripe_subscription_id,
    'stripe_schedule_id', i.stripe_schedule_id,
    'stripe_price_id', i.stripe_price_id,
    'stripe_coupon_id', i.stripe_coupon_id,
    'stripe_livemode', i.stripe_livemode,
    'comp_ends_at', i.comp_ends_at,
    'early_end_at', i.early_end_at,
    'early_end_notice_end_at', i.early_end_notice_end_at,
    'early_end_notice_sent_at', i.early_end_notice_sent_at,
    'user_cancel_requested_at', i.user_cancel_requested_at,
    'user_cancel_confirmed_at', i.user_cancel_confirmed_at,
    'user_cancel_last_checked_at', i.user_cancel_last_checked_at,
    'effective_comp_ends_at', case when i.comp_is_lifetime then coalesce(i.early_end_at,
      case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
      i.comp_ends_at) else least(i.comp_ends_at, coalesce(i.early_end_at,
      case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
      i.comp_ends_at)) end
  )
  from claimed i
  order by i.user_cancel_last_checked_at, i.user_cancel_requested_at, i.id;
end;
$$;
revoke all on function public.service_list_pending_free_invite_user_cancellations(integer) from public, anon, authenticated;
grant execute on function public.service_list_pending_free_invite_user_cancellations(integer) to service_role;

create function public.service_confirm_free_invite_comp_cancellation(
  target_invite_id uuid,
  target_subscription_id text,
  target_schedule_id text,
  target_cancel_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  effective_end timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  select * into invite_row from public.free_invites
  where id = target_invite_id and stripe_subscription_id = target_subscription_id for update;
  if not found or invite_row.status not in ('active_comp', 'converted')
     or invite_row.user_cancel_requested_at is null then
    return false;
  end if;
  effective_end := case when invite_row.comp_is_lifetime then coalesce(invite_row.early_end_at,
    case when invite_row.early_end_notice_sent_at is not null then invite_row.early_end_notice_end_at end,
    invite_row.comp_ends_at) else least(invite_row.comp_ends_at, coalesce(invite_row.early_end_at,
    case when invite_row.early_end_notice_sent_at is not null then invite_row.early_end_notice_end_at end,
    invite_row.comp_ends_at)) end;
  if effective_end is distinct from target_cancel_at
     or invite_row.stripe_schedule_id is distinct from target_schedule_id
     or (target_schedule_id is null and not invite_row.comp_is_lifetime)
     or not exists (
       select 1 from public.platform_memberships pm
       where pm.free_invite_id = target_invite_id
         and pm.stripe_subscription_id = target_subscription_id
         and pm.member_id = invite_row.redeemed_by
         and pm.cancel_at = target_cancel_at
     ) then
    return false;
  end if;
  update public.free_invites set user_cancel_confirmed_at = coalesce(user_cancel_confirmed_at, now())
  where id = target_invite_id;
  return true;
end;
$$;
revoke all on function public.service_confirm_free_invite_comp_cancellation(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.service_confirm_free_invite_comp_cancellation(uuid, text, text, timestamptz) to service_role;

create function public.service_confirm_free_invite_early_end(
  target_invite_id uuid,
  target_subscription_id text,
  target_schedule_id text,
  target_early_end_at timestamptz,
  target_first_charge_at timestamptz,
  target_first_charge_amount_cents integer,
  target_first_charge_currency text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  notice_row public.free_invite_outbox%rowtype;
  no_payment_lifetime boolean;
  normalized_first_charge_currency text := upper(target_first_charge_currency);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_early_end_at is null then
    raise exception 'Invalid comp end date' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites
  where id = target_invite_id and stripe_subscription_id = target_subscription_id for update;
  if not found or invite_row.status <> 'active_comp'
     or invite_row.early_end_requested_at is null
     or invite_row.early_end_notice_sent_at is null
     or invite_row.early_end_notice_end_at is distinct from target_early_end_at then
    return false;
  end if;
  if invite_row.user_cancel_requested_at is not null then return false; end if;
  select * into notice_row from public.free_invite_outbox
  where invite_id = target_invite_id and kind = 'early_ending' and state = 'sent';
  if not found then return false; end if;
  no_payment_lifetime := invite_row.comp_is_lifetime and target_schedule_id is null
    and target_first_charge_at is null and target_first_charge_amount_cents is null
    and target_first_charge_currency is null;
  if not no_payment_lifetime and target_schedule_id is null then
    return false;
  end if;
  if not no_payment_lifetime and not (
    (target_first_charge_at is null and target_first_charge_amount_cents is null
      and target_first_charge_currency is null)
    or (target_first_charge_at = target_early_end_at
      and target_first_charge_amount_cents is not null and target_first_charge_amount_cents > 0
      and normalized_first_charge_currency is not null and normalized_first_charge_currency ~ '^[A-Z]{3}$')
  ) then
    return false;
  end if;
  if invite_row.early_end_at is not null then
    if invite_row.early_end_at = target_early_end_at
       and invite_row.early_end_schedule_id is not distinct from target_schedule_id then
      return true;
    end if;
    -- A Lifetime invite may initially use native cancel when no card exists. If the customer
    -- adds a verified default card before the boundary, transition it to a coupon-removal schedule.
    if not (invite_row.comp_is_lifetime and invite_row.early_end_at = target_early_end_at
      and invite_row.early_end_schedule_id is null and target_schedule_id is not null) then
      return false;
    end if;
  end if;
  if invite_row.comp_is_lifetime and target_schedule_id is not null
     and (invite_row.early_end_schedule_operation_key is null
       or invite_row.early_end_schedule_operation_schedule_id is distinct from target_schedule_id) then
    return false;
  end if;
  update public.free_invites set early_end_at = target_early_end_at,
    early_end_schedule_id = target_schedule_id,
    early_end_schedule_operation_schedule_id = case
      when comp_is_lifetime and target_schedule_id is not null then target_schedule_id
      else early_end_schedule_operation_schedule_id
    end,
    stripe_schedule_id = coalesce(target_schedule_id, stripe_schedule_id),
    comp_ends_at = target_early_end_at,
    first_charge_at = target_first_charge_at,
    first_charge_amount_cents = target_first_charge_amount_cents,
    first_charge_currency = normalized_first_charge_currency,
    first_charge_verified_at = case when target_first_charge_at is null then null else now() end,
    first_charge_checked_at = now(),
    first_charge_source_kind = case when target_first_charge_at is null then null else 'subscription_schedule' end,
    first_charge_source_id = case when target_first_charge_at is null then null else target_schedule_id end
  where id = target_invite_id;
  update public.platform_memberships set comp_ends_at = target_early_end_at,
    comp_first_charge_at = target_first_charge_at,
    comp_first_charge_amount_cents = target_first_charge_amount_cents,
    cancel_at = case when no_payment_lifetime then target_early_end_at else null end
  where free_invite_id = target_invite_id and stripe_subscription_id = target_subscription_id
    and member_id = invite_row.redeemed_by;
  update finance.free_invite_comp_evidence set comp_ends_at = target_early_end_at,
    first_charge_at = target_first_charge_at,
    first_charge_amount_cents = target_first_charge_amount_cents
  where invite_id = target_invite_id;
  if target_first_charge_at is not null then
    insert into public.free_invite_outbox(invite_id, kind, payload, available_at)
    values (target_invite_id, 'reminder', jsonb_build_object(
      'first_charge_at', target_first_charge_at,
      'first_charge_amount_cents', target_first_charge_amount_cents,
      'first_charge_currency', normalized_first_charge_currency
    ), greatest(now(), target_first_charge_at - interval '7 days'))
    on conflict (invite_id, kind) do update set
      payload = excluded.payload, available_at = excluded.available_at,
      state = 'queued'
    where public.free_invite_outbox.state not in ('sent', 'leased');
  end if;
  return true;
end;
$$;
revoke all on function public.service_confirm_free_invite_early_end(uuid, text, text, timestamptz, timestamptz, integer, text) from public, anon, authenticated;
grant execute on function public.service_confirm_free_invite_early_end(uuid, text, text, timestamptz, timestamptz, integer, text) to service_role;

create function public.service_record_free_invite_conversion(
  target_invite_id uuid,
  target_subscription_id text,
  target_invoice_id text,
  target_base_period_start timestamptz,
  target_paid_cents integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  conversion_boundary timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_invite_id is null or target_subscription_id is null or target_invoice_id is null
     or target_base_period_start is null
     or target_paid_cents is null or target_paid_cents <= 0 then
    raise exception 'Invalid comp conversion evidence' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites
  where id = target_invite_id and stripe_subscription_id = target_subscription_id for update;
  if not found then return false; end if;
  if invite_row.status = 'converted' then
    return invite_row.converted_invoice_id = target_invoice_id
      and invite_row.converted_amount_cents = target_paid_cents;
  end if;
  if invite_row.status not in ('active_comp', 'ended') or invite_row.stripe_livemode is null
     or private.is_free_invite_account_closed(invite_row.redeemed_by) then
    return false;
  end if;
  -- The caller supplies the base-plan line's service period, not invoice.created. A stale invoice
  -- from an earlier comp on a reused subscription cannot convert the current invite.
  conversion_boundary := case when invite_row.comp_is_lifetime then coalesce(invite_row.early_end_at,
    case when invite_row.early_end_notice_sent_at is not null then invite_row.early_end_notice_end_at end,
    invite_row.comp_ends_at) else least(invite_row.comp_ends_at, coalesce(invite_row.early_end_at,
    case when invite_row.early_end_notice_sent_at is not null then invite_row.early_end_notice_end_at end,
    invite_row.comp_ends_at)) end;
  if conversion_boundary is null or target_base_period_start < conversion_boundary then
    return false;
  end if;
  update public.free_invites set status = 'converted', converted_at = now(),
    converted_invoice_id = target_invoice_id, converted_amount_cents = target_paid_cents
  where id = invite_row.id;
  update finance.free_invite_comp_evidence set status = 'converted',
    converted_amount_cents = target_paid_cents
  where invite_id = invite_row.id;
  update public.platform_memberships set
    comp_ends_at = coalesce(comp_ends_at, now()),
    cancel_at = case when invite_row.user_cancel_requested_at is not null then cancel_at else null end
  where free_invite_id = invite_row.id and stripe_subscription_id = target_subscription_id;
  perform private.record_free_invite_finance_event(
    invite_row.id, invite_row.redeemed_by, target_subscription_id, invite_row.role,
    invite_row.duration_months, invite_row.is_lifetime,
    coalesce(invite_row.monthly_price_cents, invite_row.comp_monthly_value_cents),
    'comp_converted', now(), target_invoice_id, invite_row.stripe_livemode
  );
  insert into public.free_invite_audit_events(invite_id, action, target_user_id, metadata)
  values (invite_row.id, 'conversion', invite_row.redeemed_by, jsonb_build_object(
    'invoice_id', target_invoice_id, 'paid_base_amount_cents', target_paid_cents
  ));
  return true;
end;
$$;
revoke all on function public.service_record_free_invite_conversion(uuid, text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.service_record_free_invite_conversion(uuid, text, text, timestamptz, integer) to service_role;

create function public.service_list_free_invites_due_to_end(target_limit integer default 50)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return query
  select jsonb_build_object(
    'invite_id', i.id,
    'stripe_subscription_id', i.stripe_subscription_id,
    'comp_ends_at', i.comp_ends_at,
    'early_end_at', i.early_end_at
  )
  from public.free_invites i
  where i.status = 'active_comp'
    and i.stripe_subscription_id is not null
    and (case when i.comp_is_lifetime then coalesce(i.early_end_at,
      case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
      i.comp_ends_at) else least(i.comp_ends_at, coalesce(i.early_end_at,
      case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
      i.comp_ends_at)) end) <= now()
  order by (case when i.comp_is_lifetime then coalesce(i.early_end_at,
      case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
      i.comp_ends_at) else least(i.comp_ends_at, coalesce(i.early_end_at,
      case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
      i.comp_ends_at)) end), i.id
  limit greatest(1, least(coalesce(target_limit, 50), 100));
end;
$$;
revoke all on function public.service_list_free_invites_due_to_end(integer) from public, anon, authenticated;
grant execute on function public.service_list_free_invites_due_to_end(integer) to service_role;

-- Stripe canceled_at records when a future cancellation was requested; only ended_at proves the
-- subscription actually terminated. The worker supplies freshly retrieved ended_at after checking
-- status and invite metadata, and this RPC additionally requires the durable comp boundary.
create function public.service_end_free_invite_comp(
  target_invite_id uuid,
  target_subscription_id text,
  target_ended_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  end_boundary timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_invite_id is null or target_subscription_id is null or target_subscription_id = ''
     or target_ended_at is null or target_ended_at > now() + interval '5 minutes' then
    raise exception 'Invalid ended comp proof' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites i
  where i.id = target_invite_id and i.stripe_subscription_id = target_subscription_id
  for update;
  if not found then return false; end if;
  if invite_row.status = 'ended' then
    return invite_row.ended_at = target_ended_at;
  end if;
  if invite_row.status <> 'active_comp' then return false; end if;
  end_boundary := case when invite_row.comp_is_lifetime then coalesce(invite_row.early_end_at,
    case when invite_row.early_end_notice_sent_at is not null then invite_row.early_end_notice_end_at end,
    invite_row.comp_ends_at) else least(invite_row.comp_ends_at, coalesce(invite_row.early_end_at,
    case when invite_row.early_end_notice_sent_at is not null then invite_row.early_end_notice_end_at end,
    invite_row.comp_ends_at)) end;
  if end_boundary is null or target_ended_at < end_boundary then return false; end if;

  update public.free_invites set status = 'ended', ended_at = target_ended_at
  where id = invite_row.id and status = 'active_comp';
  update finance.free_invite_comp_evidence set status = 'ended'
  where invite_id = invite_row.id and status = 'active';
  update public.platform_memberships set status = 'canceled',
    current_period_end = least(current_period_end, target_ended_at),
    cancel_at = target_ended_at
  where free_invite_id = invite_row.id and stripe_subscription_id = target_subscription_id;
  insert into public.free_invite_outbox(invite_id, kind, payload, available_at)
  values (invite_row.id, 'ended', jsonb_build_object(
    'ended_at', target_ended_at,
    'comp_ends_at', invite_row.comp_ends_at,
    'early_end_at', invite_row.early_end_at
  ), now())
  on conflict (invite_id, kind) do update set
    payload = excluded.payload,
    available_at = excluded.available_at,
    state = 'queued', sent_at = null,
    lease_token = null, lease_expires_at = null, last_error_code = null
  where public.free_invite_outbox.state not in ('sent', 'leased');
  insert into public.free_invite_audit_events(invite_id, action, target_user_id, metadata)
  values (invite_row.id, 'end', invite_row.redeemed_by, jsonb_build_object(
    'reason', 'subscription_ended', 'stripe_subscription_id', target_subscription_id,
    'ended_at', target_ended_at, 'comp_boundary', end_boundary
  ));
  return true;
end;
$$;
revoke all on function public.service_end_free_invite_comp(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.service_end_free_invite_comp(uuid, text, timestamptz) to service_role;

create function public.service_mark_converted_free_invite_subscription_canceled(
  target_invite_id uuid,
  target_subscription_id text,
  target_ended_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  membership_status text;
  end_boundary timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_invite_id is null or target_subscription_id is null or target_subscription_id = ''
     or target_ended_at is null or target_ended_at > now() + interval '5 minutes' then
    raise exception 'Invalid converted subscription end proof' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites i
  where i.id = target_invite_id and i.stripe_subscription_id = target_subscription_id
  for update;
  if not found or invite_row.status <> 'converted' or invite_row.user_cancel_requested_at is null then
    return false;
  end if;
  end_boundary := case when invite_row.comp_is_lifetime then coalesce(invite_row.early_end_at,
    case when invite_row.early_end_notice_sent_at is not null then invite_row.early_end_notice_end_at end,
    invite_row.comp_ends_at) else least(invite_row.comp_ends_at, coalesce(invite_row.early_end_at,
    case when invite_row.early_end_notice_sent_at is not null then invite_row.early_end_notice_end_at end,
    invite_row.comp_ends_at)) end;
  if end_boundary is null or target_ended_at < end_boundary then return false; end if;

  select pm.status into membership_status from public.platform_memberships pm
  where pm.member_id = invite_row.redeemed_by
    and pm.free_invite_id = invite_row.id
    and pm.stripe_subscription_id = target_subscription_id
  for update;
  if not found then return false; end if;
  if membership_status in ('canceled', 'incomplete_expired') then return true; end if;

  update public.platform_memberships set status = 'canceled',
    current_period_end = case when current_period_end is null then target_ended_at
      else least(current_period_end, target_ended_at) end,
    cancel_at = coalesce(cancel_at, target_ended_at)
  where member_id = invite_row.redeemed_by
    and free_invite_id = invite_row.id
    and stripe_subscription_id = target_subscription_id;
  insert into public.free_invite_audit_events(invite_id, action, target_user_id, metadata)
  values (invite_row.id, 'converted_subscription_ended', invite_row.redeemed_by, jsonb_build_object(
    'stripe_subscription_id', target_subscription_id,
    'ended_at', target_ended_at,
    'comp_boundary', end_boundary
  ));
  return true;
end;
$$;
revoke all on function public.service_mark_converted_free_invite_subscription_canceled(uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.service_mark_converted_free_invite_subscription_canceled(uuid, text, timestamptz)
  to service_role;

create function public.service_list_pending_free_invite_redemptions(target_limit integer default 50)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return query
  select public.service_get_free_invite_redemption(r.id)
  from public.free_invite_redemptions r
  join public.free_invites i on i.id = r.invite_id
  where r.state = 'account_created' and i.status = 'accepted'
  order by r.updated_at, r.id
  limit greatest(1, least(coalesce(target_limit, 50), 100));
end;
$$;
revoke all on function public.service_list_pending_free_invite_redemptions(integer) from public, anon, authenticated;
grant execute on function public.service_list_pending_free_invite_redemptions(integer) to service_role;

create function public.service_list_pending_free_invite_early_ends(target_limit integer default 50)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return query
  select jsonb_build_object(
    'invite_id', i.id, 'user_id', i.redeemed_by, 'email', i.email,
    'role', i.role, 'duration_months', i.duration_months,
    'is_lifetime', i.comp_is_lifetime,
    'stripe_customer_id', i.stripe_customer_id,
    'stripe_subscription_id', i.stripe_subscription_id,
    'coupon_id', i.stripe_coupon_id, 'price_id', i.stripe_price_id,
    'monthly_price_cents', coalesce(i.monthly_price_cents, i.comp_monthly_value_cents),
    'notice_end_at', i.early_end_notice_end_at,
    'early_end_at', i.early_end_at,
    'early_end_schedule_id', i.early_end_schedule_id,
    'schedule_id', coalesce(i.early_end_schedule_operation_schedule_id, i.early_end_schedule_id),
    'operation_key', i.early_end_schedule_operation_key,
    'operation_started_at', i.early_end_schedule_operation_started_at,
    'operation_schedule_id', i.early_end_schedule_operation_schedule_id,
    'manual_attention', coalesce(i.comp_is_lifetime and i.early_end_schedule_id is null
      and i.early_end_schedule_operation_schedule_id is null
      and i.early_end_schedule_operation_started_at <= now() - interval '24 hours', false),
    'monitor_lifetime_cancel', i.comp_is_lifetime and i.early_end_at is not null
      and i.early_end_schedule_id is null,
    'first_charge_at', i.first_charge_at,
    'first_charge_amount_cents', i.first_charge_amount_cents,
    'first_charge_currency', i.first_charge_currency,
    'has_saved_payment_method', exists (
      select 1 from public.free_invite_redemptions r
      where r.invite_id = i.id and r.payment_method_id is not null
    )
  )
  from public.free_invites i
  where i.status = 'active_comp' and i.early_end_requested_at is not null
    and i.early_end_notice_sent_at is not null
    and (i.early_end_at is null or
      (i.comp_is_lifetime and i.early_end_at is not null and i.early_end_schedule_id is null))
  order by i.early_end_requested_at, i.id
  limit greatest(1, least(coalesce(target_limit, 50), 100));
end;
$$;
revoke all on function public.service_list_pending_free_invite_early_ends(integer) from public, anon, authenticated;
grant execute on function public.service_list_pending_free_invite_early_ends(integer) to service_role;

create function public.service_claim_free_invite_outbox(target_limit integer default 25)
returns table (
  outbox_id uuid,
  lease_token uuid,
  kind text,
  invite_id uuid,
  user_id uuid,
  email text,
  locale text,
  role text,
  duration_months smallint,
  is_lifetime boolean,
  comp_ends_at timestamptz,
  early_end_at timestamptz,
  notice_end_at timestamptz,
  first_charge_at timestamptz,
  first_charge_amount_cents integer,
  first_charge_currency text,
  monthly_price_cents integer,
  available_at timestamptz,
  attempts integer
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return query
  with due as (
    select o.id
    from public.free_invite_outbox o
    where o.available_at <= now()
      and (o.state in ('queued', 'failed') or
        (o.state = 'leased' and o.lease_expires_at <= now()))
    order by o.available_at, o.created_at, o.id
    limit greatest(1, least(coalesce(target_limit, 25), 100))
    for update skip locked
  ), claimed as (
    update public.free_invite_outbox o set
      state = 'leased', lease_token = gen_random_uuid(),
      lease_expires_at = now() + interval '5 minutes',
      attempts = o.attempts + 1, last_error_code = null
    from due where o.id = due.id
    returning o.*
  )
  select c.id, c.lease_token, c.kind, i.id, i.redeemed_by, i.email,
    coalesce(i.notification_locale, 'en'), i.role, i.duration_months, i.is_lifetime,
    i.comp_ends_at, i.early_end_at,
    i.early_end_notice_end_at,
    i.first_charge_at, i.first_charge_amount_cents, i.first_charge_currency,
    coalesce(i.monthly_price_cents, i.comp_monthly_value_cents), c.available_at, c.attempts
  from claimed c join public.free_invites i on i.id = c.invite_id;
end;
$$;
revoke all on function public.service_claim_free_invite_outbox(integer) from public, anon, authenticated;
grant execute on function public.service_claim_free_invite_outbox(integer) to service_role;

create function public.service_prepare_free_invite_outbox_delivery(
  target_outbox_id uuid,
  target_lease_token uuid,
  target_delivery_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  outbox_row public.free_invite_outbox%rowtype;
  invite_email text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_outbox_id is null or target_lease_token is null
     or target_delivery_payload is null or jsonb_typeof(target_delivery_payload) <> 'object'
     or target_delivery_payload - array['to', 'subject', 'html', 'text'] <> '{}'::jsonb
     or jsonb_typeof(target_delivery_payload -> 'to') <> 'string'
     or jsonb_typeof(target_delivery_payload -> 'subject') <> 'string'
     or jsonb_typeof(target_delivery_payload -> 'html') <> 'string'
     or jsonb_typeof(target_delivery_payload -> 'text') <> 'string'
     or char_length(target_delivery_payload ->> 'subject') not between 1 and 200
     or char_length(target_delivery_payload ->> 'html') not between 1 and 24000
     or char_length(target_delivery_payload ->> 'text') not between 1 and 8000
     or pg_column_size(target_delivery_payload) > 32768 then
    raise exception 'Invalid free invite delivery payload' using errcode = '22023';
  end if;
  select * into outbox_row from public.free_invite_outbox o
  where o.id = target_outbox_id and o.state = 'leased' and o.lease_token = target_lease_token
  for update;
  if not found then return null; end if;
  select i.email into invite_email from public.free_invites i where i.id = outbox_row.invite_id;
  if lower(btrim(target_delivery_payload ->> 'to')) <> lower(btrim(invite_email)) then
    raise exception 'Delivery recipient does not match invite' using errcode = '22023';
  end if;
  if outbox_row.delivery_payload is not null then
    return outbox_row.delivery_payload;
  end if;
  update public.free_invite_outbox set delivery_payload = target_delivery_payload
  where id = target_outbox_id and state = 'leased' and lease_token = target_lease_token
  returning delivery_payload into outbox_row.delivery_payload;
  return outbox_row.delivery_payload;
end;
$$;
revoke all on function public.service_prepare_free_invite_outbox_delivery(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.service_prepare_free_invite_outbox_delivery(uuid, uuid, jsonb) to service_role;

create function public.service_finish_free_invite_outbox(
  target_outbox_id uuid,
  target_lease_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  outbox_row public.free_invite_outbox%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  select * into outbox_row from public.free_invite_outbox
  where id = target_outbox_id and state = 'leased' and lease_token = target_lease_token for update;
  if not found then return false; end if;
  if outbox_row.kind = 'reminder' and exists (
    select 1 from public.free_invites i
    where i.id = outbox_row.invite_id and i.user_cancel_requested_at is not null
  ) then
    update public.free_invite_outbox set state = 'cancelled',
      lease_token = null, lease_expires_at = null, last_error_code = null
    where id = target_outbox_id;
    return true;
  end if;
  update public.free_invite_outbox set state = 'sent', sent_at = now(),
    lease_token = null, lease_expires_at = null, last_error_code = null
  where id = target_outbox_id;
  if outbox_row.kind = 'early_ending' then
    update public.free_invites set
      early_end_notice_sent_at = coalesce(early_end_notice_sent_at, now()),
      early_end_notice_end_at = case
        when early_end_notice_sent_at is null
          then case when comp_is_lifetime then greatest(coalesce(early_end_notice_end_at, now()),
            to_timestamp(ceil(extract(epoch from now() + interval '7 days'))::double precision))
            else least(comp_ends_at, greatest(coalesce(early_end_notice_end_at, now()),
              to_timestamp(ceil(extract(epoch from now() + interval '7 days'))::double precision))) end
        else early_end_notice_end_at
      end
    where id = outbox_row.invite_id;
  end if;
  return true;
end;
$$;
revoke all on function public.service_finish_free_invite_outbox(uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_finish_free_invite_outbox(uuid, uuid) to service_role;

create function public.service_fail_free_invite_outbox(
  target_outbox_id uuid,
  target_lease_token uuid,
  target_error_code text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  attempt_number integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_error_code is null or target_error_code !~ '^[a-z][a-z0-9_]{0,79}$' then
    raise exception 'Invalid safe error code' using errcode = '22023';
  end if;
  select attempts into attempt_number from public.free_invite_outbox
  where id = target_outbox_id and state = 'leased' and lease_token = target_lease_token for update;
  if not found then return false; end if;
  update public.free_invite_outbox set state = 'failed',
    available_at = now() + make_interval(mins => least(60, greatest(1, attempt_number * 2))),
    lease_token = null, lease_expires_at = null, last_error_code = target_error_code
  where id = target_outbox_id;
  return true;
end;
$$;
revoke all on function public.service_fail_free_invite_outbox(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.service_fail_free_invite_outbox(uuid, uuid, text) to service_role;

create function public.service_close_free_invite_nutritionist_account(target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  closure_row public.free_invite_account_closures%rowtype;
  existing_closure boolean;
  fitness_exists boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if exists (
    select 1 from private.site_owner so where so.user_id = target_user_id
  ) or exists (
    select 1 from public.profiles p
    where p.id = target_user_id and p.role in ('admin', 'coach')
  ) then
    return jsonb_build_object('outcome', 'not_applicable');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtextextended(target_user_id::text, 1901));
  select * into closure_row from public.free_invite_account_closures
  where user_id = target_user_id for update;
  existing_closure := found;
  if existing_closure and closure_row.status in ('pending_cancel', 'closed') then
    return jsonb_build_object(
      'outcome', closure_row.status, 'invite_id', closure_row.invite_id,
      'user_id', target_user_id, 'email', closure_row.email_normalized,
      'stripe_subscription_id', closure_row.stripe_subscription_id,
      'role', 'nutritionist'
    );
  end if;
  if not exists (
    select 1 from public.free_invite_professional_applicants a
    where a.user_id = target_user_id and a.role = 'nutritionist'
  ) then
    return jsonb_build_object('outcome', 'not_applicable');
  end if;
  select exists (
    select 1 from public.coach_professional_capabilities c
    where c.coach_id = target_user_id and c.capability = 'fitness_training'
      and c.status in ('requested', 'approved', 'needs_info')
  ) or exists (
    select 1 from public.coach_activations a
    where a.coach_id = target_user_id
  ) into fitness_exists;
  if fitness_exists then
    return jsonb_build_object('outcome', 'not_applicable');
  end if;
  select * into invite_row from public.free_invites i
  where i.redeemed_by = target_user_id and i.role = 'nutritionist'
    and i.status = 'active_comp' and i.stripe_subscription_id is not null
  order by i.comp_started_at desc limit 1 for update;
  if not found then
    return jsonb_build_object('outcome', 'not_applicable');
  end if;
  if existing_closure and closure_row.status = 'reopened' then
    update public.free_invite_account_closures set
      invite_id = invite_row.id, email_normalized = invite_row.email_normalized,
      status = 'pending_cancel', requested_at = now(), closed_at = null,
      reopened_at = null, reopened_by = null,
      stripe_subscription_id = invite_row.stripe_subscription_id
    where user_id = target_user_id;
  else
    insert into public.free_invite_account_closures(
      user_id, invite_id, email_normalized, reason, status, stripe_subscription_id
    ) values (
      target_user_id, invite_row.id, invite_row.email_normalized,
      'nutritionist_credential_rejected', 'pending_cancel', invite_row.stripe_subscription_id
    );
  end if;
  insert into public.free_invite_audit_events(invite_id, action, target_user_id, metadata)
  values (invite_row.id, 'close_account', target_user_id,
    jsonb_build_object('reason', 'nutritionist_credential_rejected', 'phase', 'pending_cancel'));
  return jsonb_build_object(
    'outcome', 'pending_cancel', 'invite_id', invite_row.id, 'user_id', target_user_id,
    'email', invite_row.email_normalized, 'stripe_subscription_id', invite_row.stripe_subscription_id,
    'role', 'nutritionist'
  );
end;
$$;
revoke all on function public.service_close_free_invite_nutritionist_account(uuid) from public, anon, authenticated;
grant execute on function public.service_close_free_invite_nutritionist_account(uuid) to service_role;

create function public.service_complete_free_invite_nutritionist_closure(
  target_user_id uuid,
  target_subscription_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  closure_row public.free_invite_account_closures%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtextextended(target_user_id::text, 1901));
  select * into closure_row from public.free_invite_account_closures
  where user_id = target_user_id for update;
  if not found then return false; end if;
  if closure_row.status = 'closed' then
    return closure_row.stripe_subscription_id = target_subscription_id;
  end if;
  if exists (
    select 1 from private.site_owner so where so.user_id = target_user_id
  ) or exists (
    select 1 from public.profiles p
    where p.id = target_user_id and p.role in ('admin', 'coach')
  ) then
    return false;
  end if;
  if closure_row.status <> 'pending_cancel'
     or closure_row.stripe_subscription_id is distinct from target_subscription_id then
    return false;
  end if;
  update public.free_invite_account_closures set status = 'closed', closed_at = now()
  where user_id = target_user_id;
  update public.free_invites set status = 'ended', ended_at = now(), comp_ends_at = now()
  where id = closure_row.invite_id and status = 'active_comp';
  update public.platform_memberships set status = 'canceled',
    current_period_end = least(current_period_end, now()), cancel_at = now()
  where member_id = target_user_id and stripe_subscription_id = target_subscription_id
    and free_invite_id = closure_row.invite_id;
  update finance.free_invite_comp_evidence set status = 'ended', comp_ends_at = now()
  where invite_id = closure_row.invite_id and status = 'active';
  insert into public.free_invite_audit_events(invite_id, action, target_user_id, metadata)
  values (closure_row.invite_id, 'close_account', target_user_id,
    jsonb_build_object('reason', 'nutritionist_credential_rejected', 'phase', 'closed'));
  return true;
end;
$$;
revoke all on function public.service_complete_free_invite_nutritionist_closure(uuid, text) from public, anon, authenticated;
grant execute on function public.service_complete_free_invite_nutritionist_closure(uuid, text) to service_role;

create function public.service_list_pending_free_invite_account_closures(target_limit integer default 50)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return query
  select jsonb_build_object(
    'user_id', c.user_id, 'invite_id', c.invite_id, 'email', c.email_normalized,
    'stripe_subscription_id', c.stripe_subscription_id, 'role', i.role, 'status', c.status
  )
  from public.free_invite_account_closures c
  join public.free_invites i on i.id = c.invite_id
  where c.status = 'pending_cancel'
    and not exists (select 1 from private.site_owner so where so.user_id = c.user_id)
    and not exists (select 1 from public.profiles p where p.id = c.user_id and p.role in ('admin', 'coach'))
  order by c.requested_at, c.user_id
  limit greatest(1, least(coalesce(target_limit, 50), 100));
end;
$$;
revoke all on function public.service_list_pending_free_invite_account_closures(integer) from public, anon, authenticated;
grant execute on function public.service_list_pending_free_invite_account_closures(integer) to service_role;
