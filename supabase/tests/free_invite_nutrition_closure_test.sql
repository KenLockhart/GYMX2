begin;
select plan(56);

insert into auth.users (id, email, raw_user_meta_data) values
  ('f5300000-0000-0000-0000-000000000001', 'closure-admin@example.test', '{"display_name":"Closure Admin"}'),
  ('f5300000-0000-0000-0000-000000000002', 'closure-owner@example.test', '{"display_name":"Closure Owner"}'),
  ('f5300000-0000-0000-0000-000000000010', 'registered-nutritionist@example.test', '{"display_name":"Registered Nutritionist","account_type":"nutritionist","requested_professional_region":"NY"}'),
  ('f5300000-0000-0000-0000-000000000011', 'converted-nutritionist@example.test', '{"display_name":"Converted Nutritionist","account_type":"nutritionist","requested_professional_region":"CA"}'),
  ('f5300000-0000-0000-0000-000000000012', 'held-nutritionist@example.test', '{"display_name":"Held Nutritionist","account_type":"nutritionist","requested_professional_region":"WA"}'),
  ('f5300000-0000-0000-0000-000000000013', 'requested-fitness@example.test', '{"display_name":"Requested Fitness"}'),
  ('f5300000-0000-0000-0000-000000000014', 'approved-fitness@example.test', '{"display_name":"Approved Fitness"}'),
  ('f5300000-0000-0000-0000-000000000015', 'needs-info-fitness@example.test', '{"display_name":"Needs Info Fitness"}'),
  ('f5300000-0000-0000-0000-000000000016', 'coach-activation@example.test', '{"display_name":"Coach Activation"}'),
  ('f5300000-0000-0000-0000-000000000017', 'combined-activation@example.test', '{"display_name":"Combined Activation"}'),
  ('f5300000-0000-0000-0000-000000000018', 'protected-admin@example.test', '{"display_name":"Protected Admin"}'),
  ('f5300000-0000-0000-0000-000000000019', 'protected-owner@example.test', '{"display_name":"Protected Owner"}'),
  ('f5300000-0000-0000-0000-000000000020', 'stale-binding@example.test', '{"display_name":"Stale Binding","account_type":"nutritionist","requested_professional_region":"OR"}'),
  ('f5300000-0000-0000-0000-000000000021', 'lifetime-nutritionist@example.test', '{"display_name":"Lifetime Nutritionist","account_type":"nutritionist","requested_professional_region":"IL"}'),
  ('f5300000-0000-0000-0000-000000000022', 'future-start-nutritionist@example.test', '{"display_name":"Future Start Nutritionist","account_type":"nutritionist","requested_professional_region":"MI"}');

update public.profiles set role = 'admin'
where id in ('f5300000-0000-0000-0000-000000000001', 'f5300000-0000-0000-0000-000000000018');
update public.profiles set role = 'coach'
where id in (
  'f5300000-0000-0000-0000-000000000002', 'f5300000-0000-0000-0000-000000000010',
  'f5300000-0000-0000-0000-000000000011', 'f5300000-0000-0000-0000-000000000012',
  'f5300000-0000-0000-0000-000000000016', 'f5300000-0000-0000-0000-000000000017',
  'f5300000-0000-0000-0000-000000000020', 'f5300000-0000-0000-0000-000000000021',
  'f5300000-0000-0000-0000-000000000022'
);
insert into private.site_owner(user_id, granted_by)
values ('f5300000-0000-0000-0000-000000000002', 'f5300000-0000-0000-0000-000000000001');

insert into public.coach_activations(coach_id, plan) values
  ('f5300000-0000-0000-0000-000000000010', 'nutritionist'),
  ('f5300000-0000-0000-0000-000000000011', 'nutritionist'),
  ('f5300000-0000-0000-0000-000000000012', 'nutritionist'),
  ('f5300000-0000-0000-0000-000000000016', 'coach'),
  ('f5300000-0000-0000-0000-000000000017', 'coach_nutritionist'),
  ('f5300000-0000-0000-0000-000000000020', 'nutritionist'),
  ('f5300000-0000-0000-0000-000000000021', 'nutritionist'),
  ('f5300000-0000-0000-0000-000000000022', 'nutritionist');

insert into public.coach_professional_capabilities(
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region, source
) values
  ('f5300000-0000-0000-0000-000000000010', 'nutrition_education', 'nutritionist', 'rejected', 'US', 'NY', 'nutrition_application'),
  ('f5300000-0000-0000-0000-000000000011', 'nutrition_education', 'nutritionist', 'rejected', 'US', 'CA', 'nutrition_application'),
  ('f5300000-0000-0000-0000-000000000012', 'nutrition_education', 'nutritionist', 'rejected', 'US', 'WA', 'nutrition_application'),
  ('f5300000-0000-0000-0000-000000000020', 'nutrition_education', 'nutritionist', 'rejected', 'US', 'OR', 'nutrition_application'),
  ('f5300000-0000-0000-0000-000000000021', 'nutrition_education', 'nutritionist', 'rejected', 'US', 'IL', 'nutrition_application'),
  ('f5300000-0000-0000-0000-000000000022', 'nutrition_education', 'nutritionist', 'rejected', 'US', 'MI', 'nutrition_application')
on conflict (coach_id, capability, classification, jurisdiction_region) do update set
  status = excluded.status,
  source = excluded.source,
  credential_id = null,
  credential_revision = null,
  reviewed_by = 'f5300000-0000-0000-0000-000000000001',
  reviewed_at = now(),
  review_note = 'Nutritionist credential rejected for closure fixture.',
  updated_at = now();
insert into public.coach_professional_capabilities(coach_id, capability, classification, status, source)
values
  ('f5300000-0000-0000-0000-000000000013', 'fitness_training', 'fitness_trainer', 'requested', 'admin_role'),
  ('f5300000-0000-0000-0000-000000000014', 'fitness_training', 'fitness_trainer', 'approved', 'legacy_seed'),
  ('f5300000-0000-0000-0000-000000000015', 'fitness_training', 'fitness_trainer', 'needs_info', 'admin_role');

insert into public.free_invites (
  id, email, email_normalized, role, duration_months, is_lifetime, status, created_by, redeemed_by, accepted_at,
  stripe_customer_id, stripe_subscription_id, stripe_livemode, stripe_coupon_id, stripe_price_id,
  monthly_price_cents, comp_started_at, comp_ends_at, comp_is_lifetime, comp_monthly_value_cents,
  grant_kind, converted_at, converted_invoice_id, converted_amount_cents
) values
  ('d5300000-0000-0000-0000-000000000010', 'registered-nutritionist@example.test', 'registered-nutritionist@example.test', 'nutritionist', 3, false, 'active_comp', 'f5300000-0000-0000-0000-000000000001', 'f5300000-0000-0000-0000-000000000010', now(), 'cus_closure_signup', 'sub_closure_signup', false, 'coupon_closure_signup', 'price_nutritionist_test', 5000, now() - interval '1 day', now() + interval '89 days', false, 5000, 'signup', null, null, null),
  ('d5300000-0000-0000-0000-000000000012', 'held-nutritionist@example.test', 'held-nutritionist@example.test', 'nutritionist', 3, false, 'active_comp', 'f5300000-0000-0000-0000-000000000001', 'f5300000-0000-0000-0000-000000000012', now(), 'cus_closure_held', 'sub_closure_held', false, 'coupon_closure_held', 'price_nutritionist_test', 5000, now() - interval '1 day', now() + interval '89 days', false, 5000, 'signup', null, null, null),
  ('d5300000-0000-0000-0000-000000000020', 'stale-binding@example.test', 'stale-binding@example.test', 'nutritionist', 3, false, 'active_comp', 'f5300000-0000-0000-0000-000000000001', 'f5300000-0000-0000-0000-000000000020', now(), 'cus_closure_stale', 'sub_closure_stale', false, 'coupon_closure_stale', 'price_nutritionist_test', 5000, now() - interval '1 day', now() + interval '89 days', false, 5000, 'signup', null, null, null),
  ('d5300000-0000-0000-0000-000000000011', 'converted-nutritionist@example.test', 'converted-nutritionist@example.test', 'nutritionist', 3, false, 'converted', 'f5300000-0000-0000-0000-000000000001', 'f5300000-0000-0000-0000-000000000011', now() - interval '35 days', 'cus_closure_converted', 'sub_closure_converted', false, 'coupon_closure_converted', 'price_nutritionist_test', 5000, now() - interval '35 days', now() - interval '5 days', false, 5000, 'existing', now() - interval '4 days', 'in_closure_converted', 5000),
  ('d5300000-0000-0000-0000-000000000021', 'lifetime-nutritionist@example.test', 'lifetime-nutritionist@example.test', 'nutritionist', null, true, 'active_comp', 'f5300000-0000-0000-0000-000000000001', 'f5300000-0000-0000-0000-000000000021', now(), 'cus_closure_lifetime', 'sub_closure_lifetime', false, null, 'price_nutritionist_test', 5000, now() - interval '1 day', null, true, 5000, 'existing', null, null, null),
  ('d5300000-0000-0000-0000-000000000022', 'future-start-nutritionist@example.test', 'future-start-nutritionist@example.test', 'nutritionist', 3, false, 'active_comp', 'f5300000-0000-0000-0000-000000000001', 'f5300000-0000-0000-0000-000000000022', now(), 'cus_closure_future', 'sub_closure_future', false, 'coupon_closure_future', 'price_nutritionist_test', 5000, now() + interval '30 days', now() + interval '120 days', false, 5000, 'existing', null, null, null);

insert into public.free_invite_professional_applicants(user_id, invite_id, role) values
  ('f5300000-0000-0000-0000-000000000010', 'd5300000-0000-0000-0000-000000000010', 'nutritionist'),
  ('f5300000-0000-0000-0000-000000000012', 'd5300000-0000-0000-0000-000000000012', 'nutritionist'),
  ('f5300000-0000-0000-0000-000000000020', 'd5300000-0000-0000-0000-000000000020', 'nutritionist');

insert into public.platform_memberships(
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id, status,
  current_period_end, last_event_created, last_event_id, free_invite_id,
  comp_started_at, comp_ends_at, comp_is_lifetime, comp_monthly_value_cents
) values
  ('f5300000-0000-0000-0000-000000000010', 'nutritionist', 'sub_closure_signup', 'cus_closure_signup', 'price_nutritionist_test', 'active', now() + interval '89 days', 1, 'evt_closure_signup', 'd5300000-0000-0000-0000-000000000010', now() - interval '1 day', now() + interval '89 days', false, 5000),
  ('f5300000-0000-0000-0000-000000000012', 'nutritionist', 'sub_closure_held', 'cus_closure_held', 'price_nutritionist_test', 'active', now() + interval '89 days', 2, 'evt_closure_held', 'd5300000-0000-0000-0000-000000000012', now() - interval '1 day', now() + interval '89 days', false, 5000),
  ('f5300000-0000-0000-0000-000000000020', 'nutritionist', 'sub_closure_stale', 'cus_closure_stale', 'price_nutritionist_test', 'active', now() + interval '89 days', 3, 'evt_closure_stale', 'd5300000-0000-0000-0000-000000000020', now() - interval '1 day', now() + interval '89 days', false, 5000),
  ('f5300000-0000-0000-0000-000000000011', 'nutritionist', 'sub_closure_converted', 'cus_closure_converted', 'price_nutritionist_test', 'active', now() + interval '25 days', 4, 'evt_closure_converted', 'd5300000-0000-0000-0000-000000000011', now() - interval '35 days', now() - interval '5 days', false, 5000),
  ('f5300000-0000-0000-0000-000000000021', 'nutritionist', 'sub_closure_lifetime', 'cus_closure_lifetime', 'price_nutritionist_test', 'active', now() + interval '3650 days', 5, 'evt_closure_lifetime', 'd5300000-0000-0000-0000-000000000021', now() - interval '1 day', null, true, 5000),
  ('f5300000-0000-0000-0000-000000000022', 'nutritionist', 'sub_closure_future', 'cus_closure_future', 'price_nutritionist_test', 'active', now() + interval '120 days', 6, 'evt_closure_future', 'd5300000-0000-0000-0000-000000000022', now() + interval '30 days', now() + interval '120 days', false, 5000);

insert into public.payout_accounts(coach_id, stripe_account_id, charges_enabled, payouts_enabled)
values ('f5300000-0000-0000-0000-000000000010', 'acct_closure_history', true, true);
insert into finance.free_invite_comp_evidence(
  invite_id, user_id, role, duration_months, is_lifetime, stripe_subscription_id,
  monthly_forgone_value_cents, total_forgone_value_cents, comp_ends_at, converted_amount_cents,
  occurred_at, status
) values (
  'd5300000-0000-0000-0000-000000000011', 'f5300000-0000-0000-0000-000000000011',
  'nutritionist', 3, false, 'sub_closure_converted', 5000, 15000,
  now() - interval '5 days', 5000, now() - interval '35 days', 'converted'
);
insert into finance.free_invite_comp_evidence(
  invite_id, user_id, role, duration_months, is_lifetime, stripe_subscription_id,
  monthly_forgone_value_cents, total_forgone_value_cents, comp_ends_at, occurred_at, status
) values
  ('d5300000-0000-0000-0000-000000000021', 'f5300000-0000-0000-0000-000000000021', 'nutritionist', null, true, 'sub_closure_lifetime', 5000, null, null, now() - interval '1 day', 'active'),
  ('d5300000-0000-0000-0000-000000000022', 'f5300000-0000-0000-0000-000000000022', 'nutritionist', 3, false, 'sub_closure_future', 5000, 15000, now() + interval '120 days', now(), 'active');

set local request.jwt.claims = '{"role":"service_role"}';
select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000010') ->> 'outcome'),
  'pending_cancel', 'a registered Nutritionist with the internal Coach enum and Nutritionist activation begins closure');
select is((
  select count(*)::integer from public.service_list_pending_free_invite_account_closures(100) as pending(item)
  where pending.item ->> 'invite_id' = 'd5300000-0000-0000-0000-000000000010'
), 1, 'the exact Nutritionist invite appears in the pending closure list');
select is((public.service_revalidate_free_invite_nutritionist_closure(
  'f5300000-0000-0000-0000-000000000010', 'd5300000-0000-0000-0000-000000000010', 'sub_closure_signup'
) ->> 'outcome'), 'pending_cancel', 'revalidation returns the exact pending current subscription tuple');
select is(public.service_complete_free_invite_nutritionist_closure(
  'f5300000-0000-0000-0000-000000000010', 'd5300000-0000-0000-0000-000000000010', 'sub_closure_signup'
), true, 'the verified exact Nutritionist subscription can finish closure');
select is((select status from public.free_invite_account_closures where user_id = 'f5300000-0000-0000-0000-000000000010'),
  'closed', 'the Nutritionist closure is durably closed');
select is((select status from public.free_invites where id = 'd5300000-0000-0000-0000-000000000010'),
  'ended', 'the rejected Nutritionist comp ends');
select is((select status from public.platform_memberships where member_id = 'f5300000-0000-0000-0000-000000000010'),
  'canceled', 'the bound Nutritionist membership is canceled');
select is((select count(*)::integer from public.profiles where id = 'f5300000-0000-0000-0000-000000000010'),
  1, 'closure retains the Nutritionist profile');
select is((select count(*)::integer from auth.users where id = 'f5300000-0000-0000-0000-000000000010'),
  1, 'closure retains the Auth identity for durable history');
select is((select count(*)::integer from public.payout_accounts where coach_id = 'f5300000-0000-0000-0000-000000000010'),
  1, 'closure preserves Stripe Connect payout history');
select ok(not private.has_role('f5300000-0000-0000-0000-000000000010', 'coach'::public.user_role),
  'durable closure removes Coach authorization');

set local role authenticated;
set local request.jwt.claims = '{"sub":"f5300000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*)::integer from public.profiles where id = auth.uid()), 0,
  'an already-issued JWT cannot read the closed profile');
select is((select count(*)::integer from public.platform_memberships where member_id = auth.uid()), 0,
  'an already-issued JWT cannot read the closed membership');
select is((select count(*)::integer from public.coach_professional_capabilities where coach_id = auth.uid()), 0,
  'an already-issued JWT cannot read closed professional capabilities');
select throws_ok($$select public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000010')$$,
  '42501', null, 'authenticated callers cannot prepare a Nutritionist closure');
select throws_ok($$select public.service_revalidate_free_invite_nutritionist_closure('f5300000-0000-0000-0000-000000000010','d5300000-0000-0000-0000-000000000010','sub_closure_signup')$$,
  '42501', null, 'authenticated callers cannot revalidate a Nutritionist closure');
select throws_ok($$select public.service_complete_free_invite_nutritionist_closure('f5300000-0000-0000-0000-000000000010','d5300000-0000-0000-0000-000000000010','sub_closure_signup')$$,
  '42501', null, 'authenticated callers cannot complete a Nutritionist closure');
select throws_ok($$select count(*) from public.service_list_pending_free_invite_account_closures(50)$$,
  '42501', null, 'authenticated callers cannot list Nutritionist closures');
reset role;

set local request.jwt.claims = '{"role":"service_role"}';
select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000013') ->> 'outcome'),
  'not_applicable', 'a requested Fitness capability protects the account');
select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000014') ->> 'outcome'),
  'not_applicable', 'an approved Fitness capability protects the account');
select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000015') ->> 'outcome'),
  'not_applicable', 'a Fitness capability awaiting more information protects the account');
select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000016') ->> 'outcome'),
  'not_applicable', 'a Coach activation protects the account');
select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000017') ->> 'outcome'),
  'not_applicable', 'a Combined activation protects the account');
select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000018') ->> 'outcome'),
  'not_applicable', 'an Admin account cannot be closed by Nutritionist rejection');
select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000002') ->> 'outcome'),
  'not_applicable', 'a site Owner with internal Coach role cannot be closed');

select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000012') ->> 'outcome'),
  'pending_cancel', 'a Nutritionist closure can enter pending cancellation before identity changes');
insert into public.coach_professional_capabilities(coach_id, capability, classification, status, source)
values ('f5300000-0000-0000-0000-000000000012', 'fitness_training', 'fitness_trainer', 'requested', 'signup');
select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000012') ->> 'outcome'),
  'protected_pending_review', 'new Fitness identity turns a pending closure into a review hold');
select is((public.service_revalidate_free_invite_nutritionist_closure(
  'f5300000-0000-0000-0000-000000000012', 'd5300000-0000-0000-0000-000000000012', 'sub_closure_held'
) ->> 'outcome'), 'protected_pending_review', 'revalidation stops a protected pending cancellation');
select is((select count(*)::integer from public.service_list_pending_free_invite_account_closures(100) as pending(item)
  where pending.item ->> 'invite_id' = 'd5300000-0000-0000-0000-000000000012'), 0,
  'a newly protected identity is removed from provider cancellation retries');
select is(public.service_complete_free_invite_nutritionist_closure(
  'f5300000-0000-0000-0000-000000000012', 'd5300000-0000-0000-0000-000000000012', 'sub_closure_held'
), false, 'a newly protected identity cannot complete the stale closure');
select is((select status from public.free_invite_account_closures where user_id = 'f5300000-0000-0000-0000-000000000012'),
  'pending_cancel', 'protected pending closure remains a safety hold for trusted review');
select ok(private.is_free_invite_account_closed('f5300000-0000-0000-0000-000000000012'),
  'the SQL safety hold is not treated as a user initiated or automatic unban');

select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000011') ->> 'outcome'),
  'pending_cancel', 'an existing Nutritionist grant without a signup applicant marker can close after conversion');
select is((public.service_revalidate_free_invite_nutritionist_closure(
  'f5300000-0000-0000-0000-000000000011', 'd5300000-0000-0000-0000-000000000011', 'sub_closure_converted'
) ->> 'outcome'), 'pending_cancel', 'converted grant revalidation requires and accepts its exact bound current subscription');
select is(public.service_complete_free_invite_nutritionist_closure(
  'f5300000-0000-0000-0000-000000000011', 'd5300000-0000-0000-0000-000000000011', 'sub_closure_converted'
), true, 'the converted Nutritionist subscription can be canceled by exact binding');
select is((select status from public.free_invites where id = 'd5300000-0000-0000-0000-000000000011'),
  'converted', 'closure preserves the converted subscription classification');
select is((select converted_invoice_id || ':' || converted_amount_cents::text from public.free_invites where id = 'd5300000-0000-0000-0000-000000000011'),
  'in_closure_converted:5000', 'closure preserves conversion invoice and amount evidence');
select is((select status from finance.free_invite_comp_evidence where invite_id = 'd5300000-0000-0000-0000-000000000011'),
  'converted', 'closure preserves converted finance evidence');
select is((select status from public.platform_memberships where member_id = 'f5300000-0000-0000-0000-000000000011'),
  'canceled', 'closure cancels only the exact converted current membership');

select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000021') ->> 'outcome'),
  'pending_cancel', 'an existing Lifetime Nutritionist grant without a signup marker can close');
select is(public.service_complete_free_invite_nutritionist_closure(
  'f5300000-0000-0000-0000-000000000021', 'd5300000-0000-0000-0000-000000000021', 'sub_closure_lifetime'
), true, 'the Lifetime Nutritionist grant can complete credential closure');
select ok((select comp_is_lifetime and comp_ends_at is null and ended_at is not null
  from public.free_invites where id = 'd5300000-0000-0000-0000-000000000021'),
  'Lifetime closure records termination without inventing a finite comp end');
select is((select status from finance.free_invite_comp_evidence where invite_id = 'd5300000-0000-0000-0000-000000000021'),
  'ended', 'Lifetime closure retains its finance evidence as ended');
select ok((select comp_ends_at is null from finance.free_invite_comp_evidence
  where invite_id = 'd5300000-0000-0000-0000-000000000021'),
  'Lifetime finance evidence keeps its original NULL end boundary');
select is((select status from public.platform_memberships where member_id = 'f5300000-0000-0000-0000-000000000021'),
  'canceled', 'Lifetime closure immediately disables the matching membership');

select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000022') ->> 'outcome'),
  'pending_cancel', 'a future-start existing Nutritionist comp can enter closure');
select is(public.service_complete_free_invite_nutritionist_closure(
  'f5300000-0000-0000-0000-000000000022', 'd5300000-0000-0000-0000-000000000022', 'sub_closure_future'
), true, 'the exact future-start Nutritionist comp can complete closure');
select ok((select comp_started_at > now() and comp_ends_at > comp_started_at
  from public.free_invites where id = 'd5300000-0000-0000-0000-000000000022'),
  'closure preserves a future comp start and its later promised end');
select ok((select ended_at < comp_started_at from public.free_invites
  where id = 'd5300000-0000-0000-0000-000000000022'),
  'actual access termination is recorded separately from the future comp window');
select ok((select e.status = 'ended' and e.comp_ends_at = i.comp_ends_at
  from finance.free_invite_comp_evidence e join public.free_invites i on i.id = e.invite_id
  where i.id = 'd5300000-0000-0000-0000-000000000022'),
  'finance evidence preserves the future comp boundary while recording closure');
select is((select status from public.platform_memberships where member_id = 'f5300000-0000-0000-0000-000000000022'),
  'canceled', 'the future-start comp membership is canceled immediately');

select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000020') ->> 'outcome'),
  'pending_cancel', 'an exact signup Nutritionist binding begins closure');
update public.platform_memberships set stripe_subscription_id = 'sub_rebound_elsewhere'
where member_id = 'f5300000-0000-0000-0000-000000000020';
select is((public.service_close_free_invite_nutritionist_account('f5300000-0000-0000-0000-000000000020') ->> 'outcome'),
  'stale_pending_review', 'a rebound subscription cannot reuse an old pending closure');
select is((public.service_revalidate_free_invite_nutritionist_closure(
  'f5300000-0000-0000-0000-000000000020', 'd5300000-0000-0000-0000-000000000020', 'sub_closure_stale'
) ->> 'outcome'), 'stale_pending_review', 'revalidation rejects a mismatched current membership binding');
select is((select count(*)::integer from public.service_list_pending_free_invite_account_closures(100) as pending(item)
  where pending.item ->> 'invite_id' = 'd5300000-0000-0000-0000-000000000020'), 0,
  'a mismatched pending closure never reaches the Stripe worker');
select is(public.service_complete_free_invite_nutritionist_closure(
  'f5300000-0000-0000-0000-000000000020', 'd5300000-0000-0000-0000-000000000020', 'sub_closure_stale'
), false, 'a mismatched subscription cannot finalize the closure');

select * from finish();
rollback;
