begin;
select plan(12);

-- Each cancellation is a separate active grant because the schema permits only one current grant
-- per user. The 51st request is deliberately ordered just after the first page.
create temporary table free_invite_cancel_fairness_fixture (
  invite_id uuid primary key,
  user_id uuid not null unique,
  email text not null unique,
  stripe_customer_id text not null unique,
  stripe_subscription_id text not null unique,
  stripe_schedule_id text not null unique,
  effective_end_at timestamptz not null
) on commit drop;

insert into free_invite_cancel_fairness_fixture
select
  ('e3000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  ('e2000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'free-invite-cancel-' || lpad(n::text, 3, '0') || '@example.test',
  'cus_cancel_fairness_' || lpad(n::text, 3, '0'),
  'sub_cancel_fairness_' || lpad(n::text, 3, '0'),
  'sched_cancel_fairness_' || lpad(n::text, 3, '0'),
  transaction_timestamp() + interval '30 days'
from generate_series(1, 51) as series(n);

insert into auth.users (id, email, raw_user_meta_data)
select user_id, email, jsonb_build_object('display_name', 'Cancel fairness ' || email, 'account_type', 'member')
from free_invite_cancel_fairness_fixture;

insert into public.free_invites (
  id, email, email_normalized, role, duration_months, is_lifetime, status, created_by, redeemed_by,
  accepted_at, stripe_customer_id, stripe_subscription_id, stripe_livemode, stripe_coupon_id,
  stripe_price_id, stripe_schedule_id, monthly_price_cents, comp_started_at, comp_ends_at,
  comp_is_lifetime, comp_monthly_value_cents, grant_kind, user_cancel_requested_at
)
select
  invite_id, email, lower(email), 'member', 3, false, 'active_comp', null, user_id,
  transaction_timestamp(), stripe_customer_id, stripe_subscription_id, false,
  'coupon_cancel_fairness_' || lpad(row_number() over (order by invite_id)::text, 3, '0'),
  'price_regular_test', stripe_schedule_id, 800, transaction_timestamp() - interval '1 day',
  effective_end_at, false, 800, 'existing', transaction_timestamp() - interval '1 minute'
from free_invite_cancel_fairness_fixture;

insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id, status,
  current_period_end, cancel_at, last_event_created, last_event_id, free_invite_id,
  comp_started_at, comp_ends_at, comp_is_lifetime, comp_monthly_value_cents
)
select
  user_id, 'regular', stripe_subscription_id, stripe_customer_id, 'price_regular_test', 'active',
  transaction_timestamp() + interval '3 months', effective_end_at, 1,
  'evt_cancel_fairness_' || right(stripe_subscription_id, 3), invite_id,
  transaction_timestamp() - interval '1 day', effective_end_at, false, 800
from free_invite_cancel_fairness_fixture;

set local request.jwt.claims = '{"sub":"e2000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select * from public.service_list_pending_free_invite_user_cancellations(50)$$,
  '42501', null, 'authenticated callers cannot read the service cancellation recovery queue'
);
select throws_ok(
  $$select public.service_confirm_free_invite_comp_cancellation(
    'e3000000-0000-4000-8000-000000000001', 'sub_cancel_fairness_001',
    'sched_cancel_fairness_001', (select effective_end_at from free_invite_cancel_fairness_fixture limit 1)
  )$$,
  '42501', null, 'authenticated callers cannot forge cancellation reconciliation'
);

set local request.jwt.claims = '{"role":"service_role"}';
create temporary table free_invite_cancel_first_scan on commit drop as
select pending.payload
from public.service_list_pending_free_invite_user_cancellations(50) as pending(payload);

select is((select count(*)::integer from free_invite_cancel_first_scan), 50,
  'the first bounded scan returns exactly 50 of 51 pending cancellations');
select is((select count(*)::integer from free_invite_cancel_first_scan
  where payload ->> 'invite_id' = 'e3000000-0000-4000-8000-000000000051'), 0,
  'the ordered 51st cancellation is initially outside the first page');

select is(public.service_confirm_free_invite_comp_cancellation(
  'e3000000-0000-4000-8000-000000000051', 'sub_cancel_fairness_051',
  'sched_wrong_fairness_test',
  (select effective_end_at from free_invite_cancel_fairness_fixture where invite_id = 'e3000000-0000-4000-8000-000000000051')
), false, 'a provider mismatch leaves a cancellation unconfirmed');

select ok((select bool_and(public.service_confirm_free_invite_comp_cancellation(
    (payload ->> 'invite_id')::uuid,
    payload ->> 'stripe_subscription_id',
    payload ->> 'stripe_schedule_id',
    (payload ->> 'effective_comp_ends_at')::timestamptz
  )) from free_invite_cancel_first_scan),
  'all 50 initially scanned cancellations can be confirmed with matching provider state');

create temporary table free_invite_cancel_second_scan on commit drop as
select pending.payload
from public.service_list_pending_free_invite_user_cancellations(50) as pending(payload);
select is((select count(*)::integer from free_invite_cancel_second_scan), 50,
  'the second fair scan is bounded to 50 sticky cancellations');
select is((select count(*)::integer from free_invite_cancel_second_scan
  where payload ->> 'invite_id' = 'e3000000-0000-4000-8000-000000000051'), 1,
  'the initially unseen, still-unconfirmed 51st cancellation is returned by the next scan');
select is((select count(distinct invite_id)::integer from (
    select payload ->> 'invite_id' as invite_id from free_invite_cancel_first_scan
    union all
    select payload ->> 'invite_id' as invite_id from free_invite_cancel_second_scan
  ) scans), 51, 'two successive bounded scans cover all 51 opted-out grants');
select ok(not exists (
  select 1
  from free_invite_cancel_first_scan scan
  join public.free_invites invite on invite.id = (scan.payload ->> 'invite_id')::uuid
  where invite.user_cancel_requested_at is distinct from
    (scan.payload ->> 'user_cancel_requested_at')::timestamptz
), 'successful reconciliation preserves every sticky request timestamp');
select ok((select user_cancel_requested_at is not null
  from public.free_invites where id = 'e3000000-0000-4000-8000-000000000051'),
  'the remaining request keeps its sticky opt-out timestamp');
select is(public.service_confirm_free_invite_comp_cancellation(
  'e3000000-0000-4000-8000-000000000051', 'sub_cancel_fairness_051',
  'sched_cancel_fairness_051',
  (select effective_end_at from free_invite_cancel_fairness_fixture where invite_id = 'e3000000-0000-4000-8000-000000000051')
), true, 'the initially unseen request can be confirmed on a later recovery pass');

select * from finish();
rollback;
