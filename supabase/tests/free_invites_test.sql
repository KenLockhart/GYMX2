begin;
select plan(138);

-- Fixtures are synthetic. The owner row models the manual bootstrap performed by a trusted
-- database operator; production migrations intentionally do not select or seed an owner.
insert into auth.users (id, email, raw_user_meta_data) values
  ('f1000000-0000-0000-0000-000000000001', 'free-invite-owner@example.test', '{"display_name":"Invite owner"}'),
  ('f1000000-0000-0000-0000-000000000002', 'free-invite-admin@example.test', '{"display_name":"Invite admin"}');

update public.profiles set role = 'admin'
where id in ('f1000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000002');
insert into private.site_owner(user_id, granted_by)
values ('f1000000-0000-0000-0000-000000000001', null);

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select public.admin_create_free_invite(
    'finite-invite@example.test', 'Finite', 'Invite', 'coach', 3::smallint, false, null,
    repeat('a', 64), 4000, false
  )$$,
  'an Admin can create a finite professional invite'
);
select throws_ok(
  $$select public.admin_create_free_invite(
    'lifetime-denied@example.test', 'Lifetime', 'Denied', 'member', null, true, null,
    repeat('b', 64), 800, false
  )$$,
  '42501', null, 'only the site owner can create a Lifetime invite'
);
select is(
  jsonb_array_length(public.admin_list_free_invites(null, null, 'pending', 'free-invite-admin@example.test', null, null)),
  1, 'sender filtering resolves an email to the authenticated creator'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select public.admin_create_free_invite(
    'lifetime-allowed@example.test', 'Lifetime', 'Allowed', 'member', null, true, null,
    repeat('c', 64), 800, false
  )$$,
  'the site owner can create a Lifetime invite'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.admin_revoke_free_invite((
    select (invite_row ->> 'id')::uuid
    from jsonb_array_elements(public.admin_list_free_invites(null, null, 'pending', null, null, null)) as rows(invite_row)
    where invite_row ->> 'email' = 'lifetime-allowed@example.test'
  ))$$,
  '42501', null, 'an Admin cannot revoke an owner-controlled Lifetime invite'
);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  public.admin_revoke_free_invite((
    select (invite_row ->> 'id')::uuid
    from jsonb_array_elements(public.admin_list_free_invites(null, null, 'pending', null, null, null)) as rows(invite_row)
    where invite_row ->> 'email' = 'lifetime-allowed@example.test'
  )),
  true, 'the site owner can revoke a Lifetime invite'
);
reset role;

insert into public.free_invites (
  email, email_normalized, role, duration_months, is_lifetime, status, code_hash,
  created_by, sent_at, expires_at, monthly_price_cents, comp_is_lifetime,
  comp_monthly_value_cents, grant_kind
) values (
  'free-invite-member@example.test', 'free-invite-member@example.test', 'member', 3, false,
  'pending', repeat('d', 64), 'f1000000-0000-0000-0000-000000000002', now(), now() + interval '14 days',
  800, false, 800, 'signup'
);

set local request.jwt.claims = '{"role":"service_role"}';
select is(
  (select outcome from public.service_validate_free_invite_code(repeat('d', 64), repeat('1', 64))),
  'valid', 'a valid invite hash resolves to its pending invite'
);
select is(
  (select outcome from public.service_validate_free_invite_code(repeat('e', 64), repeat('2', 64))),
  'invalid', 'an unknown invite hash returns a neutral invalid result'
);
select is(
  (select outcome from public.service_reserve_free_invite_redemption(
    repeat('d', 64), 'free-invite-member@example.test', 'member', repeat('3', 64), false
  )),
  'consent_required', 'an invite reservation requires billing consent'
);
select is(
  (select outcome from public.service_reserve_free_invite_redemption(
    repeat('d', 64), 'free-invite-member@example.test', 'member', repeat('3', 64), true
  )),
  'reserved', 'a consented invite is atomically reserved'
);
select is(
  (select redemption_id from public.service_reserve_free_invite_redemption(
    repeat('d', 64), 'free-invite-member@example.test', 'member', repeat('3', 64), true
  )),
  (select id from public.free_invite_redemptions where invite_id = (select id from public.free_invites where code_hash = repeat('d', 64))),
  'retry reuses the same code-generation reservation'
);
select ok(public.service_attach_free_invite_setup_session(
  (select id from public.free_invite_redemptions where invite_id = (select id from public.free_invites where code_hash = repeat('d', 64))),
  'cs_test_invite_setup_0001', now() + interval '1 hour'
), 'timed invite setup attaches one bounded Checkout session');
select ok(public.service_mark_free_invite_payment_ready(
  (select id from public.free_invite_redemptions where invite_id = (select id from public.free_invites where code_hash = repeat('d', 64))),
  'pm_test_invite_0001', 'cus_test_invite_0001'
), 'verified setup attaches the payment method before account creation');
select throws_ok(
  $$insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (
    'f1000000-0000-0000-0000-000000000008', 'wrong-invite@example.test',
    '{"account_type":"member","coach_requested":"false"}',
    jsonb_build_object('free_invite_redemption_id', (select id::text from public.free_invite_redemptions where invite_id = (select id from public.free_invites where code_hash = repeat('d', 64))))
  )$$,
  'P0001', null, 'an Auth account with the wrong email cannot consume a reservation'
);
select lives_ok(
  $$insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (
    'f1000000-0000-0000-0000-000000000003', 'free-invite-member@example.test',
    '{"display_name":"Invited Member","account_type":"member","coach_requested":"false","free_invite_redemption_id":"ignored-user-metadata"}',
    jsonb_build_object('free_invite_redemption_id', (select id::text from public.free_invite_redemptions where invite_id = (select id from public.free_invites where code_hash = repeat('d', 64))))
  )$$,
  'the server-controlled app_metadata redemption binds Auth creation atomically'
);
select is(
  (select status from public.free_invites where code_hash = repeat('d', 64)),
  'accepted', 'successful Auth creation consumes the invite in the same transaction'
);
select is(
  (select state from public.free_invite_redemptions where invite_id = (select id from public.free_invites where code_hash = repeat('d', 64))),
  'account_created', 'the redemption records its Auth account binding'
);
select ok(
  exists (select 1 from public.free_invite_customer_exclusions where user_id = 'f1000000-0000-0000-0000-000000000003'),
  'a redeemed invite permanently excludes customer-side referral commissions'
);

insert into public.free_invites (
  email, email_normalized, role, duration_months, is_lifetime, status, code_hash,
  created_by, sent_at, expires_at, monthly_price_cents, comp_is_lifetime,
  comp_monthly_value_cents, grant_kind
) values (
  'free-invite-spoof@example.test', 'free-invite-spoof@example.test', 'member', 1, false,
  'pending', repeat('f', 64), 'f1000000-0000-0000-0000-000000000002', now(), now() + interval '14 days',
  800, false, 800, 'signup'
);
select lives_ok(
  $$insert into auth.users (id, email, raw_user_meta_data) values (
    'f1000000-0000-0000-0000-000000000004', 'free-invite-spoof@example.test',
    jsonb_build_object('account_type','member','coach_requested','false',
      'free_invite_redemption_id',(select id::text from public.free_invite_redemptions where invite_id = (select id from public.free_invites where code_hash = repeat('d', 64))))
  )$$,
  'a public user_metadata lookalike cannot consume a free invite'
);
select is(
  (select status from public.free_invites where code_hash = repeat('f', 64)),
  'pending', 'a user_metadata-only claim leaves the invite unconsumed'
);

insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000005', 'free-invite-upgrade@example.test',
  '{"display_name":"Member requesting Coach","account_type":"member","coach_requested":"true"}'
);
select ok(private.has_role('f1000000-0000-0000-0000-000000000005', 'member'),
  'an ordinary Member requesting Coach keeps existing Member access');

insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000014', 'direct-member-signup@example.test',
  '{"display_name":"Direct Member","account_type":"member"}'
);
select ok((select raw_app_meta_data ->> 'gymx2_member_registration_id' =
    'unregistered:f1000000-0000-0000-0000-000000000014'
  from auth.users where id = 'f1000000-0000-0000-0000-000000000014'),
  'a direct GoTrue Member signup receives a server-controlled payment gate marker');
select is(public.service_member_signup_verification_status('direct-member-signup@example.test'),
  'payment_pending', 'the Auth Send Email Hook can block direct unconfirmed Member verification');
insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000015', 'direct-coach-signup@example.test',
  '{"display_name":"Direct Coach Applicant","account_type":"coach"}'
);
select is((select raw_app_meta_data ->> 'gymx2_member_registration_id' from auth.users
  where id = 'f1000000-0000-0000-0000-000000000015'), null,
  'pending professional signup intent remains on its separate credential-registration path');

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (
  'f1000000-0000-0000-0000-000000000007', 'member-registration@example.test',
  '{"display_name":"Member registration","account_type":"member"}',
  '{"gymx2_member_registration_id":"server-signed-claim"}'
);
select is(public.service_member_signup_verification_status('member-registration@example.test'),
  'payment_pending', 'an unconfirmed server-marked Member registration requires payment proof');
update auth.users set raw_user_meta_data = raw_user_meta_data || '{"account_type":"coach"}'
where id = 'f1000000-0000-0000-0000-000000000007';
update public.profiles set role = 'coach' where id = 'f1000000-0000-0000-0000-000000000007';
select is(public.service_member_signup_verification_status('member-registration@example.test'),
  'payment_pending', 'mutable user metadata or profile role cannot bypass the marked registration gate');
insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id,
  status, current_period_end, last_event_created, last_event_id
) values (
  'f1000000-0000-0000-0000-000000000007', 'regular', 'sub_member_registration_test',
  'cus_member_registration_test', 'price_regular_test', 'active', now() + interval '30 days',
  1, 'evt_member_registration_test'
);
select is(public.service_member_signup_verification_status('member-registration@example.test'),
  'paid', 'a marked registration is released only after current paid Regular proof');

insert into public.free_invites (
  email, email_normalized, role, duration_months, is_lifetime, status, code_hash,
  created_by, sent_at, expires_at, monthly_price_cents, comp_is_lifetime,
  comp_monthly_value_cents, grant_kind
) values (
  'free-invite-coach@example.test', 'free-invite-coach@example.test', 'coach', 6, false,
  'pending', repeat('9', 64), 'f1000000-0000-0000-0000-000000000002', now(), now() + interval '14 days',
  4000, false, 4000, 'signup'
);
select is((select outcome from public.service_reserve_free_invite_redemption(
  repeat('9', 64), 'free-invite-coach@example.test', 'coach', repeat('8', 64), true)),
  'reserved', 'a professional invite receives its own reservation');
select ok(public.service_attach_free_invite_setup_session(
  (select id from public.free_invite_redemptions where invite_id = (select id from public.free_invites where code_hash = repeat('9', 64))),
  'cs_test_invite_setup_0002', now() + interval '1 hour'
), 'professional signup setup binds a distinct checkout session');
select ok(public.service_mark_free_invite_payment_ready(
  (select id from public.free_invite_redemptions where invite_id = (select id from public.free_invites where code_hash = repeat('9', 64))),
  'pm_test_invite_0002', 'cus_test_invite_0002'
), 'professional signup is also card-ready before Auth creation');
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values (
  'f1000000-0000-0000-0000-000000000006', 'free-invite-coach@example.test',
  '{"display_name":"Invited Coach","account_type":"coach","coach_requested":"true"}',
  jsonb_build_object('free_invite_redemption_id', (select id::text from public.free_invite_redemptions where invite_id = (select id from public.free_invites where code_hash = repeat('9', 64))))
);
select is((select role::text from public.profiles where id = 'f1000000-0000-0000-0000-000000000006'),
  'member', 'the existing profile schema stores pending applicants in its Member shell');
select ok(not private.has_role('f1000000-0000-0000-0000-000000000006', 'member'),
  'invite-bound professional applicants receive no Member capabilities');
select ok(exists (select 1 from public.free_invite_professional_applicants where user_id = 'f1000000-0000-0000-0000-000000000006' and role = 'coach'),
  'the trusted invite role is recorded separately for pending professional activation');

-- Caller-supplied emails cannot poison an invite's email rate bucket. Unknown codes use a
-- separate opaque bucket, while attempts against a real code are counted against its stored email.
insert into public.free_invites (
  email, email_normalized, role, duration_months, is_lifetime, status, code_hash,
  created_by, sent_at, expires_at, monthly_price_cents, comp_is_lifetime,
  comp_monthly_value_cents, grant_kind
) values (
  'rate-victim@example.test', 'rate-victim@example.test', 'member', 3, false,
  'pending', repeat('1', 64), 'f1000000-0000-0000-0000-000000000002', now(), now() + interval '14 days',
  800, false, 800, 'signup'
);
select is((
  select count(*)::integer from generate_series(1, 6) as g(n)
  cross join lateral public.service_reserve_free_invite_redemption(
    repeat('0', 64), 'rate-victim@example.test', 'member', lpad(to_hex(100 + g.n), 64, '0'), true
  ) r where r.outcome = 'invalid'
), 6, 'invalid-code attempts naming a victim email do not consume that email bucket');
select is((select outcome from public.service_reserve_free_invite_redemption(
  repeat('1', 64), 'rate-victim@example.test', 'member', repeat('4', 64), true)),
  'reserved', 'a genuine invite remains reservable after invalid-code victim-email attempts');

insert into public.free_invites (
  email, email_normalized, role, duration_months, is_lifetime, status, code_hash,
  created_by, sent_at, expires_at, monthly_price_cents, comp_is_lifetime,
  comp_monthly_value_cents, grant_kind
) values (
  'rate-limited@example.test', 'rate-limited@example.test', 'member', 3, false,
  'pending', repeat('2', 64), 'f1000000-0000-0000-0000-000000000002', now(), now() + interval '14 days',
  800, false, 800, 'signup'
);
select is((
  select count(*)::integer from generate_series(1, 6) as g(n)
  cross join lateral public.service_reserve_free_invite_redemption(
    repeat('2', 64), 'rate-limited@example.test', 'member', lpad(to_hex(200 + g.n), 64, '0'), true
  ) r where r.outcome = 'reserved'
), 6, 'six valid-code retries remain available across distinct IP buckets');
select is((select outcome from public.service_reserve_free_invite_redemption(
  repeat('2', 64), 'rate-limited@example.test', 'member', repeat('5', 64), true)),
  'rate_limited', 'valid-code retries are still bounded by the invite email bucket');

-- A closed nutritionist-only account's already-issued JWT is fenced from profile, membership,
-- and coach-capability RLS even before the access token expires.
insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000011', 'stale-closed@example.test',
  '{"display_name":"Closed account","account_type":"coach","coach_requested":"true"}'
);
update public.profiles set role = 'coach' where id = 'f1000000-0000-0000-0000-000000000011';
insert into public.free_invites (
  id, email, email_normalized, role, duration_months, status, accepted_at, redeemed_by, stripe_subscription_id,
  monthly_price_cents, comp_started_at, comp_ends_at, comp_monthly_value_cents, ended_at, grant_kind
) values (
  'd1000000-0000-0000-0000-000000000011', 'stale-closed@example.test', 'stale-closed@example.test', 'nutritionist', 1, 'ended', now(),
  'f1000000-0000-0000-0000-000000000011', 'sub_stale_closed_test', 5000,
  now() - interval '2 months', now() - interval '1 month', 5000, now(), 'signup'
);
insert into public.free_invite_account_closures(
  user_id, invite_id, email_normalized, reason, status, closed_at, stripe_subscription_id
) values (
  'f1000000-0000-0000-0000-000000000011', 'd1000000-0000-0000-0000-000000000011', 'stale-closed@example.test',
  'nutritionist_credential_rejected', 'closed', now(), 'sub_stale_closed_test'
);
insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id, status,
  current_period_end, last_event_created, last_event_id,
  free_invite_id, comp_started_at, comp_ends_at, comp_is_lifetime, comp_monthly_value_cents
) values (
  'f1000000-0000-0000-0000-000000000011', 'coach', 'sub_stale_closed_test', 'cus_stale_closed_test',
  'price_staleclosedtest', 'active', now() + interval '1 month',
  1, 'evt_stale_closed_test', 'd1000000-0000-0000-0000-000000000011', now() - interval '2 months',
  now() - interval '1 month', false, 5000
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000011","role":"authenticated"}';
select ok(private.is_free_invite_account_closed((select auth.uid())),
  'closure state is checked from the durable database marker');
select ok(not private.has_role((select auth.uid()), 'coach'::public.user_role),
  'a closed account loses Coach authorization before JWT expiry');
select is((select count(*)::integer from public.profiles where id = (select auth.uid())), 0,
  'a stale token cannot read its own closed profile');
select is((select count(*)::integer from public.platform_memberships where member_id = (select auth.uid())), 0,
  'a stale token cannot read closed-account membership billing data');
select is((select count(*)::integer from public.coach_professional_capabilities where coach_id = (select auth.uid())), 0,
  'a stale token cannot read closed-account coach capabilities');
reset role;
set local request.jwt.claims = '{"role":"service_role"}';

-- End reconciliation accepts the effective Stripe ended_at only at or after the stored comp end.
insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000012', 'comp-ended@example.test',
  '{"display_name":"Expired Comp","account_type":"member"}'
);
insert into public.free_invites (
  id, email, email_normalized, role, duration_months, is_lifetime, status, created_by, redeemed_by,
  accepted_at, stripe_customer_id, stripe_subscription_id, stripe_livemode, stripe_coupon_id,
  stripe_price_id, stripe_schedule_id, monthly_price_cents, comp_started_at, comp_ends_at,
  comp_is_lifetime, comp_monthly_value_cents, grant_kind
) values (
  'd1000000-0000-0000-0000-000000000012', 'comp-ended@example.test', 'comp-ended@example.test', 'member', 1, false, 'active_comp',
  'f1000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000012', now() - interval '1 day',
  'cus_comp_ended_test', 'sub_comp_ended_test', false, 'coupon_comp_ended_test', 'price_regular_test',
  'sched_comp_ended_test', 800, now() - interval '1 day', now() - interval '1 hour', false, 800, 'existing'
);
insert into finance.free_invite_comp_evidence(
  invite_id, user_id, role, duration_months, is_lifetime, stripe_subscription_id,
  monthly_forgone_value_cents, total_forgone_value_cents, comp_ends_at, occurred_at, status
) values (
  'd1000000-0000-0000-0000-000000000012', 'f1000000-0000-0000-0000-000000000012', 'member', 1, false,
  'sub_comp_ended_test', 800, 800, now() - interval '1 hour', now() - interval '1 day', 'active'
);
insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id, status,
  current_period_end, last_event_created, last_event_id, free_invite_id,
  comp_started_at, comp_ends_at, comp_is_lifetime, comp_monthly_value_cents
) values (
  'f1000000-0000-0000-0000-000000000012', 'regular', 'sub_comp_ended_test', 'cus_comp_ended_test',
  'price_regular_test', 'active', now() + interval '1 month',
  1, 'evt_comp_ended_test', 'd1000000-0000-0000-0000-000000000012', now() - interval '1 day', now() - interval '1 hour', false, 800
);
select is((select count(*)::integer from public.service_list_free_invites_due_to_end(50) d
  where d ->> 'invite_id' = 'd1000000-0000-0000-0000-000000000012'), 1,
  'the end scan returns an active comp whose effective boundary has passed');
select is(public.service_end_free_invite_comp(
  'd1000000-0000-0000-0000-000000000012', 'sub_comp_ended_test', now() - interval '61 minutes'), false,
  'an ended_at before the comp boundary cannot end the comp even if cancellation was requested earlier');
select is(public.service_end_free_invite_comp(
  'd1000000-0000-0000-0000-000000000012', 'sub_comp_ended_test', now() - interval '1 hour'), true,
  'the effective Stripe ended_at at the comp boundary ends the comp');
select is(public.service_end_free_invite_comp(
  'd1000000-0000-0000-0000-000000000012', 'sub_comp_ended_test', now() - interval '1 hour'), true,
  'replaying the same verified ended_at is idempotent');
select ok((select i.status = 'ended' and e.status = 'ended' and m.status = 'canceled'
    and o.kind = 'ended' and o.state = 'queued'
  from public.free_invites i
  join finance.free_invite_comp_evidence e on e.invite_id = i.id
  join public.platform_memberships m on m.free_invite_id = i.id
  join public.free_invite_outbox o on o.invite_id = i.id and o.kind = 'ended'
  where i.id = 'd1000000-0000-0000-0000-000000000012'),
  'end reconciliation records ended evidence, membership state, and one ended notice');

-- The leased provider payload is immutable across retries and fenced by its current lease token.
update public.free_invite_outbox set state = 'leased', lease_token = 'f1000000-0000-0000-0000-000000000099',
  lease_expires_at = now() + interval '5 minutes'
where invite_id = 'd1000000-0000-0000-0000-000000000012' and kind = 'ended';
select is(public.service_prepare_free_invite_outbox_delivery(
  (select id from public.free_invite_outbox where invite_id = 'd1000000-0000-0000-0000-000000000012' and kind = 'ended'),
  'f1000000-0000-0000-0000-000000000099',
  jsonb_build_object('to','comp-ended@example.test','subject','Your comp ended','html','<p>Ended</p>','text','Ended')
), jsonb_build_object('to','comp-ended@example.test','subject','Your comp ended','html','<p>Ended</p>','text','Ended'),
  'the first valid lease freezes the exact email payload');
select is(public.service_prepare_free_invite_outbox_delivery(
  (select id from public.free_invite_outbox where invite_id = 'd1000000-0000-0000-0000-000000000012' and kind = 'ended'),
  'f1000000-0000-0000-0000-000000000099',
  jsonb_build_object('to','comp-ended@example.test','subject','Changed forecast','html','<p>Changed</p>','text','Changed')
) ->> 'subject', 'Your comp ended', 'a retry returns the frozen payload instead of changing its idempotency body');
update public.free_invite_outbox set lease_token = 'f1000000-0000-0000-0000-000000000098'
where invite_id = 'd1000000-0000-0000-0000-000000000012' and kind = 'ended';
select ok(public.service_prepare_free_invite_outbox_delivery(
  (select id from public.free_invite_outbox where invite_id = 'd1000000-0000-0000-0000-000000000012' and kind = 'ended'),
  'f1000000-0000-0000-0000-000000000099',
  jsonb_build_object('to','comp-ended@example.test','subject','Stale write','html','<p>Stale</p>','text','Stale')
) is null, 'a stale lease cannot overwrite a prepared delivery');
select is((select delivery_payload ->> 'subject' from public.free_invite_outbox
  where invite_id = 'd1000000-0000-0000-0000-000000000012' and kind = 'ended'), 'Your comp ended',
  'stale lease fencing preserves the frozen provider body');

-- Preview changes update the current forecast but never requeue a reminder that was already sent.
insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000013', 'reminder-forecast@example.test',
  '{"display_name":"Reminder Forecast","account_type":"member"}'
);
insert into public.free_invites (
  id, email, email_normalized, role, duration_months, is_lifetime, status, created_by, redeemed_by,
  accepted_at, stripe_customer_id, stripe_subscription_id, stripe_livemode, stripe_coupon_id,
  stripe_price_id, stripe_schedule_id, monthly_price_cents, comp_started_at, comp_ends_at,
  comp_is_lifetime, comp_monthly_value_cents, grant_kind
) values (
  'd1000000-0000-0000-0000-000000000013', 'reminder-forecast@example.test', 'reminder-forecast@example.test', 'member', 3, false,
  'active_comp', 'f1000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000013',
  now(), 'cus_reminder_forecast_test', 'sub_reminder_forecast_test', false,
  'coupon_reminder_forecast_test', 'price_regular_test', 'sched_reminder_forecast_test',
  800, now() - interval '2 months', now() + interval '1 month', false, 800, 'existing'
);
insert into finance.free_invite_comp_evidence(
  invite_id, user_id, role, duration_months, is_lifetime, stripe_subscription_id,
  monthly_forgone_value_cents, total_forgone_value_cents, comp_ends_at, occurred_at, status
) values (
  'd1000000-0000-0000-0000-000000000013', 'f1000000-0000-0000-0000-000000000013', 'member', 3, false,
  'sub_reminder_forecast_test', 800, 2400, now() + interval '1 month', now(), 'active'
);
insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id, status,
  current_period_end, last_event_created, last_event_id, free_invite_id,
  comp_started_at, comp_ends_at, comp_is_lifetime, comp_monthly_value_cents
) values (
  'f1000000-0000-0000-0000-000000000013', 'regular', 'sub_reminder_forecast_test',
  'cus_reminder_forecast_test', 'price_regular_test', 'active',
  now() + interval '3 months', 1, 'evt_reminder_forecast_test', 'd1000000-0000-0000-0000-000000000013',
  now() - interval '2 months', now() + interval '1 month', false, 800
);
select is(public.service_set_free_invite_first_charge(
  'd1000000-0000-0000-0000-000000000013', 'sub_reminder_forecast_test', 'sched_reminder_forecast_test',
  now() + interval '35 days', 3500, 'usd'), true,
  'a positive Stripe preview records the current reminder snapshot');
select ok((select i.first_charge_currency = 'USD'
    and o.payload ->> 'first_charge_currency' = 'USD'
  from public.free_invites i join public.free_invite_outbox o on o.invite_id = i.id and o.kind = 'reminder'
  where i.id = 'd1000000-0000-0000-0000-000000000013'),
  'lowercase Stripe currency is canonicalized in persistence and the reminder payload');
update public.free_invite_outbox set state = 'sent', sent_at = now(),
  delivery_payload = jsonb_build_object('to','reminder-forecast@example.test','subject','First charge','html','<p>$35</p>','text','$35')
where invite_id = 'd1000000-0000-0000-0000-000000000013' and kind = 'reminder';
select is(public.service_set_free_invite_first_charge(
  'd1000000-0000-0000-0000-000000000013', 'sub_reminder_forecast_test', 'sched_reminder_forecast_test',
  now() + interval '36 days', 4000, 'USD'), true,
  'a later Stripe preview can update the current forecast');
select ok((select o.state = 'sent' and o.sent_at is not null
    and o.delivery_payload ->> 'subject' = 'First charge'
    and i.first_charge_amount_cents = 4000
  from public.free_invite_outbox o join public.free_invites i on i.id = o.invite_id
  where o.invite_id = 'd1000000-0000-0000-0000-000000000013' and o.kind = 'reminder'),
  'a sent reminder stays sent with its delivered body while the invite forecast updates');

set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated"}';
-- A finite invite cannot be ended while its schedule still has a paid current phase. Keep the
-- grant and membership aligned at a 20-day paid phase followed by a three-month comp.
update public.free_invites set
  comp_started_at = now() + interval '20 days',
  comp_ends_at = now() + interval '110 days',
  first_charge_at = now() + interval '110 days'
where id = 'd1000000-0000-0000-0000-000000000013';
update public.platform_memberships set
  comp_started_at = now() + interval '20 days',
  comp_ends_at = now() + interval '110 days',
  current_period_end = now() + interval '20 days'
where free_invite_id = 'd1000000-0000-0000-0000-000000000013';
update finance.free_invite_comp_evidence set comp_ends_at = now() + interval '110 days'
where invite_id = 'd1000000-0000-0000-0000-000000000013';
select throws_ok(
  $$select public.admin_schedule_free_invite_early_end('d1000000-0000-0000-0000-000000000013')$$,
  'P0001','The finite comp period has not started yet',
  'the Owner cannot end a finite comp during the paid current phase before its future comp phase'
);
select throws_ok(
  $$select public.admin_schedule_free_invite_early_end('d1000000-0000-0000-0000-000000000013')$$,
  'P0001','The finite comp period has not started yet',
  'retrying before the future comp phase starts is still rejected'
);
select ok((select i.early_end_requested_at is null and i.early_end_notice_end_at is null
      and not exists (select 1 from public.free_invite_outbox o where o.invite_id = i.id and o.kind = 'early_ending')
      and not exists (select 1 from public.free_invite_audit_events a where a.invite_id = i.id and a.action = 'end_early')
    from public.free_invites i
    where i.id = 'd1000000-0000-0000-0000-000000000013'),
  'pre-start rejections leave notice state, outbox, and audit unchanged');
update public.free_invites set
  comp_started_at = now() - interval '1 day',
  comp_ends_at = now() + interval '1 month',
  first_charge_at = now() + interval '35 days'
where id = 'd1000000-0000-0000-0000-000000000013';
update public.platform_memberships set
  comp_started_at = now() - interval '1 day',
  comp_ends_at = now() + interval '1 month'
where free_invite_id = 'd1000000-0000-0000-0000-000000000013';
update finance.free_invite_comp_evidence set comp_ends_at = now() + interval '1 month'
where invite_id = 'd1000000-0000-0000-0000-000000000013';
update public.free_invites set comp_ends_at = now() + interval '6 days'
where id = 'd1000000-0000-0000-0000-000000000013';
select throws_ok(
  $$select public.admin_schedule_free_invite_early_end('d1000000-0000-0000-0000-000000000013')$$,
  'P0001',null,'the Owner cannot shorten a finite comp inside its seven-day natural-end window'
);
update public.free_invites set comp_ends_at = now() + interval '1 month'
where id = 'd1000000-0000-0000-0000-000000000013';
select lives_ok($$select public.admin_schedule_free_invite_early_end('d1000000-0000-0000-0000-000000000013')$$,
  'the Owner can schedule the notice for a started finite comp');
select lives_ok($$select public.admin_schedule_free_invite_early_end('d1000000-0000-0000-0000-000000000013')$$,
  'a repeat request for a started comp reuses the same early-end request');
select is((select count(*)::integer = 1 from public.free_invite_outbox
    where invite_id = 'd1000000-0000-0000-0000-000000000013' and kind = 'early_ending')
    and (select count(*)::integer = 1 from public.free_invite_audit_events
      where invite_id = 'd1000000-0000-0000-0000-000000000013' and action = 'end_early'),
  true, 'a started-comp retry does not duplicate the notice or audit event');
update public.free_invites set
  early_end_requested_at = now() - interval '12 days',
  early_end_notice_end_at = now() - interval '5 days'
where id = 'd1000000-0000-0000-0000-000000000013';
update public.free_invite_outbox set state = 'leased',
  lease_token = 'f1000000-0000-0000-0000-000000000018',
  lease_expires_at = now() + interval '5 minutes'
where invite_id = 'd1000000-0000-0000-0000-000000000013' and kind = 'early_ending';
set local request.jwt.claims = '{"role":"service_role"}';
select is(public.service_finish_free_invite_outbox(
  (select id from public.free_invite_outbox where invite_id = 'd1000000-0000-0000-0000-000000000013' and kind = 'early_ending'),
  'f1000000-0000-0000-0000-000000000018'
), true, 'a delayed finite-comp notice sends successfully');
select is(public.service_confirm_free_invite_early_end(
  'd1000000-0000-0000-0000-000000000013', 'sub_reminder_forecast_test', 'sched_reminder_forecast_test',
  to_timestamp(floor(extract(epoch from (select early_end_notice_end_at from public.free_invites
    where id = 'd1000000-0000-0000-0000-000000000013')))::double precision),
  null, null, null
), true, 'a finite comp reuses its existing verified schedule without a Lifetime creation operation');
select ok((select early_end_schedule_id = 'sched_reminder_forecast_test'
    and stripe_schedule_id = 'sched_reminder_forecast_test'
    and stripe_schedule_operation_key is null
  from public.free_invites where id = 'd1000000-0000-0000-0000-000000000013'),
  'finite early-end confirmation preserves the original schedule ownership contract');

-- An active signup comp cannot be duplicated through the existing-account path, even for a
-- matching role and duration. The check occurs before the caller can perform Stripe mutations.
set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.admin_apply_free_invite_existing(
    'free-invite-member@example.test', 'f1000000-0000-0000-0000-000000000003',
    'member', 3::smallint, false, null, 800, false
  )$$,
  'P0001', null, 'an existing-account action cannot duplicate an active signup comp'
);
select is((select count(*)::integer from public.free_invites
  where redeemed_by = 'f1000000-0000-0000-0000-000000000003' and status in ('accepted','active_comp')),
  1, 'a rejected duplicate leaves exactly one active operation for the user');

-- A non-owner cannot apply a finite comp while an active Lifetime signup comp is attached to the
-- account. The protected rejection occurs in SQL before any external billing call.
insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000008', 'active-lifetime@example.test',
  '{"display_name":"Active Lifetime","account_type":"member"}'
);
insert into public.free_invites (
  email, email_normalized, role, is_lifetime, status, created_by, redeemed_by, accepted_at,
  stripe_customer_id, stripe_subscription_id, stripe_livemode, stripe_coupon_id, stripe_price_id,
  monthly_price_cents, comp_started_at, comp_is_lifetime, comp_monthly_value_cents, grant_kind
) values (
  'active-lifetime@example.test', 'active-lifetime@example.test', 'member', true, 'active_comp',
  'f1000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000008', now(),
  'cus_active_lifetime_test', 'sub_active_lifetime_test', false, 'coupon_active_lifetime_test',
  'price_regular_test', 800, now() - interval '1 day', true, 800, 'signup'
);
set local request.jwt.claims = '{"role":"service_role"}';
select is(public.service_reserve_free_invite_lifetime_early_end_schedule(
  (select id from public.free_invites where email_normalized = 'active-lifetime@example.test'),
  'f1000000-0000-0000-0000-000000000008', now() + interval '7 days'
), null, 'a Lifetime schedule operation cannot start before an Owner-authorized delivered notice');
set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.admin_apply_free_invite_existing(
    'active-lifetime@example.test', 'f1000000-0000-0000-0000-000000000008',
    'member', 1::smallint, false, null, 800, false
  )$$,
  '42501', null, 'only the site owner can act on an account with an active Lifetime comp'
);
select is((select count(*)::integer from public.free_invites
  where redeemed_by = 'f1000000-0000-0000-0000-000000000008' and status in ('accepted','active_comp')),
  1, 'a non-owner Lifetime conflict creates no second comp operation');

-- Same-role retry reuses the existing operation; a different role cannot race a second comp
-- operation into the account while the first is still pending.
insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000009', 'existing-coach@example.test',
  '{"display_name":"Existing Coach","account_type":"coach","coach_requested":"true"}'
);
update public.profiles set role = 'coach' where id = 'f1000000-0000-0000-0000-000000000009';
update public.coach_professional_capabilities set
  status = 'approved', source = 'legacy_seed', reviewed_at = now(),
  review_note = 'Existing approved Coach capability fixture.'
where coach_id = 'f1000000-0000-0000-0000-000000000009'
  and capability = 'fitness_training';
insert into public.free_invites (
  email, email_normalized, role, duration_months, is_lifetime, status, created_by,
  redeemed_by, accepted_at, monthly_price_cents, comp_is_lifetime,
  comp_monthly_value_cents, grant_kind
) values (
  'existing-coach@example.test', 'existing-coach@example.test', 'coach', 3, false,
  'accepted', 'f1000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000009', now(),
  4000, false, 4000, 'existing'
);
select is(
  (public.admin_apply_free_invite_existing(
    'existing-coach@example.test', 'f1000000-0000-0000-0000-000000000009',
    'coach', 3::smallint, false, null, 4000, false
  ) ->> 'id'),
  (select id::text from public.free_invites where redeemed_by = 'f1000000-0000-0000-0000-000000000009' and status = 'accepted'),
  'a retry of the same pending existing-account role reuses its invite ID'
);
select throws_ok(
  $$select public.admin_apply_free_invite_existing(
    'existing-coach@example.test', 'f1000000-0000-0000-0000-000000000009',
    'coach_nutritionist', 3::smallint, false, null, 7500, false
  )$$,
  'P0001', null, 'a concurrent different-role comp is rejected before another billing mutation'
);
select is((select count(*)::integer from public.free_invites
  where redeemed_by = 'f1000000-0000-0000-0000-000000000009' and status in ('accepted','active_comp')),
  1, 'serializing role operations leaves one active operation');

-- A Stripe subscription may be used by sequential comp records, while an old invoice-period
-- replay is fenced from converting the later comp by its exact invite and period boundary.
insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000010', 'sequential-comp@example.test',
  '{"display_name":"Sequential Comps","account_type":"member"}'
);
insert into public.free_invites (
  email, email_normalized, role, duration_months, is_lifetime, status, created_by,
  redeemed_by, accepted_at, stripe_customer_id, stripe_subscription_id, stripe_livemode,
  stripe_coupon_id, stripe_price_id, monthly_price_cents, comp_started_at, comp_ends_at,
  comp_is_lifetime, comp_monthly_value_cents, converted_at, converted_invoice_id,
  converted_amount_cents, grant_kind
) values (
  'sequential-comp@example.test', 'sequential-comp@example.test', 'member', 1, false, 'converted',
  'f1000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000010',
  now() - interval '60 days', 'cus_sequential_comp_test', 'sub_reused_comp_test', false,
  'coupon_old_comp_test', 'price_regular_test', 800, now() - interval '60 days', now() - interval '30 days',
  false, 800, now() - interval '30 days', 'in_old_comp_test', 800, 'existing'
);
select lives_ok(
  $$insert into public.free_invites (
    email, email_normalized, role, duration_months, is_lifetime, status, created_by,
    redeemed_by, accepted_at, stripe_customer_id, stripe_subscription_id, stripe_livemode,
    stripe_coupon_id, stripe_price_id, stripe_schedule_id, monthly_price_cents,
    comp_started_at, comp_ends_at, comp_is_lifetime, comp_monthly_value_cents, grant_kind
  ) values (
    'sequential-comp@example.test', 'sequential-comp@example.test', 'member', 3, false, 'active_comp',
    'f1000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000010', now(),
    'cus_sequential_comp_test', 'sub_reused_comp_test', false, 'coupon_new_comp_test',
    'price_regular_test', 'sched_new_comp_test', 800, now(), now() + interval '60 days', false, 800, 'existing'
  )$$,
  'historical and current comp records can share a Stripe subscription across sequential terms'
);
set local request.jwt.claims = '{"role":"service_role"}';
select is(public.service_record_free_invite_conversion(
  (select id from public.free_invites where stripe_schedule_id = 'sched_new_comp_test'),
  'sub_reused_comp_test', 'in_old_comp_test', now() - interval '30 days', 800
), false, 'an old invoice period cannot convert a later comp on the same subscription');
select is((select status from public.free_invites where stripe_schedule_id = 'sched_new_comp_test'),
  'active_comp', 'a stale invoice leaves the current comp active');
update public.free_invites set status = 'ended', ended_at = now(),
  comp_started_at = now() - interval '2 days', comp_ends_at = now() - interval '1 day'
where stripe_schedule_id = 'sched_new_comp_test';
insert into finance.free_invite_comp_evidence(
  invite_id, user_id, role, duration_months, is_lifetime, stripe_subscription_id,
  monthly_forgone_value_cents, total_forgone_value_cents, comp_ends_at, occurred_at, status
) values (
  (select id from public.free_invites where stripe_schedule_id = 'sched_new_comp_test'),
  'f1000000-0000-0000-0000-000000000010', 'member', 3, false, 'sub_reused_comp_test',
  800, 2400, now() - interval '1 day', now() - interval '2 days', 'ended'
);
select is(public.service_record_free_invite_conversion(
  (select id from public.free_invites where stripe_schedule_id = 'sched_new_comp_test'),
  'sub_reused_comp_test', 'in_paid_after_end_test', now(), 800
), true, 'a delayed positive base invoice can convert the exact ended comp after its paid period begins');
select is((select status from public.free_invites where stripe_schedule_id = 'sched_new_comp_test'),
  'converted', 'late paid conversion advances ended finance and invite evidence');
select is(public.service_record_free_invite_conversion(
  'd1000000-0000-0000-0000-000000000011', 'sub_stale_closed_test',
  'in_closed_account_after_end_test', now(), 5000
), false, 'a terminally closed credential-rejected account cannot convert after its comp ends');

insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000016', 'lifetime-early-ended@example.test',
  '{"display_name":"Lifetime early end","account_type":"member"}'
);
insert into public.free_invites (
  id,email,email_normalized,role,is_lifetime,status,created_by,redeemed_by,accepted_at,
  stripe_customer_id,stripe_subscription_id,stripe_livemode,stripe_coupon_id,stripe_price_id,
  stripe_schedule_id,monthly_price_cents,comp_started_at,comp_ends_at,comp_is_lifetime,
  comp_monthly_value_cents,grant_kind
) values (
  'd1000000-0000-0000-0000-000000000015','lifetime-early-ended@example.test','lifetime-early-ended@example.test',
  'member',true,'active_comp','f1000000-0000-0000-0000-000000000002',
  'f1000000-0000-0000-0000-000000000016',now(),'cus_early_lifetime_test','sub_early_lifetime_test',false,
  'coupon_early_lifetime_test','price_regular_test',null,800,
  now()-interval '1 month',null,true,800,'existing'
);
set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.admin_schedule_free_invite_early_end('d1000000-0000-0000-0000-000000000015')$$,
  'only the site Owner can authorize a Lifetime early-end notice');
update public.free_invites set
  early_end_requested_at = now() - interval '12 days',
  early_end_notice_end_at = now() - interval '5 days'
where id = 'd1000000-0000-0000-0000-000000000015';
update public.free_invite_outbox set state = 'leased',
  lease_token = 'f1000000-0000-0000-0000-000000000017',
  lease_expires_at = now() + interval '5 minutes'
where invite_id = 'd1000000-0000-0000-0000-000000000015' and kind = 'early_ending';
set local request.jwt.claims = '{"role":"service_role"}';
select is(public.service_finish_free_invite_outbox(
  (select id from public.free_invite_outbox where invite_id = 'd1000000-0000-0000-0000-000000000015' and kind = 'early_ending'),
  'f1000000-0000-0000-0000-000000000017'
), true, 'a delayed early-end email delivery completes under its lease');
select ok((select early_end_notice_sent_at is not null
    and early_end_notice_end_at >= now() + interval '7 days'
    and extract(epoch from early_end_notice_end_at) = floor(extract(epoch from early_end_notice_end_at))
  from public.free_invites where id = 'd1000000-0000-0000-0000-000000000015'),
  'the confirmed Lifetime notice boundary starts at least seven days after successful delivery');
select is(public.service_confirm_free_invite_early_end(
  'd1000000-0000-0000-0000-000000000015', 'sub_early_lifetime_test', null,
  to_timestamp(floor(extract(epoch from (select early_end_notice_end_at from public.free_invites
    where id = 'd1000000-0000-0000-0000-000000000015')))::double precision),
  null, null, null
), true, 'Lifetime notice without a saved card keeps the native cancel fallback');
select is((public.service_reserve_free_invite_lifetime_early_end_schedule(
  'd1000000-0000-0000-0000-000000000015', 'f1000000-0000-0000-0000-000000000016',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000015')
) ->> 'operation_key'), 'gymx2-free-invite-lifetime-early-end:d1000000-0000-0000-0000-000000000015',
  'a saved-card Lifetime retry reserves a stable schedule operation');
update public.free_invites set early_end_schedule_operation_started_at = now() - interval '25 hours'
where id = 'd1000000-0000-0000-0000-000000000015';
select is((public.service_reserve_free_invite_lifetime_early_end_schedule(
  'd1000000-0000-0000-0000-000000000015', 'f1000000-0000-0000-0000-000000000016',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000015')
) ->> 'manual_attention'), 'true',
  'an ambiguous no-ID Stripe create older than 24 hours fails closed for manual attention');
select is(public.service_attach_free_invite_lifetime_early_end_schedule(
  'd1000000-0000-0000-0000-000000000015', 'f1000000-0000-0000-0000-000000000016',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000015'),
  'gymx2-free-invite-lifetime-early-end:d1000000-0000-0000-0000-000000000015',
  'sub_sched_early_lifetime_test'
), true, 'a verified recovered schedule attaches to its durable Lifetime operation');
select is(public.service_attach_free_invite_lifetime_early_end_schedule(
  'd1000000-0000-0000-0000-000000000015', 'f1000000-0000-0000-0000-000000000016',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000015'),
  'gymx2-free-invite-lifetime-early-end:d1000000-0000-0000-0000-000000000015',
  'sub_sched_different_lifetime_test'
), false, 'a Lifetime operation cannot be rebound to a different Stripe schedule');
select ok((select row ->> 'operation_schedule_id' = 'sub_sched_early_lifetime_test'
    and row ->> 'early_end_schedule_id' is null
    and row ->> 'manual_attention' = 'false'
  from public.service_list_pending_free_invite_early_ends(50) row
  where row ->> 'invite_id' = 'd1000000-0000-0000-0000-000000000015'),
  'an attached but unconfigured Lifetime schedule remains visible to recovery');
select is(public.service_confirm_free_invite_early_end(
  'd1000000-0000-0000-0000-000000000015', 'sub_early_lifetime_test', 'sub_sched_early_lifetime_test',
  to_timestamp(floor(extract(epoch from (select early_end_notice_end_at from public.free_invites
    where id = 'd1000000-0000-0000-0000-000000000015')))::double precision),
  null, null, null
), true, 'a verified saved card replaces Lifetime native cancel with its paid schedule');
select ok((select early_end_schedule_id = 'sub_sched_early_lifetime_test'
    and first_charge_at is null
  from public.free_invites where id = 'd1000000-0000-0000-0000-000000000015'),
  'Lifetime schedule confirmation stores the exact schedule while zero-dollar credits remain pending');
update public.free_invites set first_charge_checked_at = now() - interval '1 hour'
where id = 'd1000000-0000-0000-0000-000000000015';
select is((select row ->> 'early_end_schedule_id' from public.service_list_free_invites_needing_first_charge(50) row
  where row ->> 'invite_id' = 'd1000000-0000-0000-0000-000000000015'),
  'sub_sched_early_lifetime_test',
  'early-end recovery exposes the exact Stripe schedule identity for a Lifetime paid transition');
select is(public.service_set_free_invite_first_charge(
  'd1000000-0000-0000-0000-000000000015', 'sub_early_lifetime_test', 'sub_sched_early_lifetime_test',
  (select early_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000015'),
  800, 'usd'), true,
  'the first positive lowercase-USD preview is accepted after the Lifetime schedule transition');
select ok((select first_charge_currency = 'USD'
    from public.free_invites where id = 'd1000000-0000-0000-0000-000000000015'),
  'the positive Lifetime preview is persisted with canonical USD');
update public.free_invites set status = 'ended', ended_at = early_end_at, comp_ends_at = early_end_at
where id = 'd1000000-0000-0000-0000-000000000015';
insert into finance.free_invite_comp_evidence(
  invite_id,user_id,role,duration_months,is_lifetime,stripe_subscription_id,
  monthly_forgone_value_cents,total_forgone_value_cents,comp_ends_at,occurred_at,status
) values (
  'd1000000-0000-0000-0000-000000000015','f1000000-0000-0000-0000-000000000016',
  'member',null,true,'sub_early_lifetime_test',800,null,now()+interval '7 days',now()-interval '1 month','ended'
);
select is(public.service_record_free_invite_conversion(
  'd1000000-0000-0000-0000-000000000015','sub_early_lifetime_test',
  'in_early_lifetime_paid_test',now()+interval '8 days',800
),true,'a Lifetime comp that moved to an early-end paid phase can convert on its exact Stripe invoice');

-- A customer opt-out is sticky and takes priority over an already delivered Admin early-end
-- notice, its pending paid transition, and any queued first-charge reminder.
reset role;
insert into auth.users (id, email, raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000020', 'user-cancel@example.test',
  '{"display_name":"User Cancel","account_type":"member"}'
);
insert into public.free_invites (
  id,email,email_normalized,role,duration_months,is_lifetime,status,created_by,redeemed_by,accepted_at,
  stripe_customer_id,stripe_subscription_id,stripe_livemode,stripe_coupon_id,stripe_price_id,stripe_schedule_id,
  monthly_price_cents,comp_started_at,comp_ends_at,comp_is_lifetime,comp_monthly_value_cents,grant_kind,
  early_end_requested_at,early_end_notice_end_at,early_end_notice_sent_at
) values (
  'd1000000-0000-0000-0000-000000000020','user-cancel@example.test','user-cancel@example.test','member',3,false,
  'active_comp','f1000000-0000-0000-0000-000000000002','f1000000-0000-0000-0000-000000000020',now(),
  'cus_user_cancel_test','sub_user_cancel_test',false,'coupon_user_cancel_test','price_regular_test','sched_user_cancel_test',
  800,now()-interval '1 month',now()+interval '30 days',false,800,'existing',
  now()-interval '1 day',to_timestamp(ceil(extract(epoch from now()+interval '7 days'))::double precision),now()
);
insert into public.platform_memberships (
  member_id,tier,stripe_subscription_id,stripe_customer_id,stripe_price_id,status,current_period_end,
  last_event_created,last_event_id,free_invite_id,comp_started_at,comp_ends_at,comp_is_lifetime,comp_monthly_value_cents
) values (
  'f1000000-0000-0000-0000-000000000020','regular','sub_user_cancel_test','cus_user_cancel_test','price_regular_test','active',
  now()+interval '3 months',1,'evt_user_cancel_test','d1000000-0000-0000-0000-000000000020',
  now()-interval '1 month',now()+interval '30 days',false,800
);
insert into finance.free_invite_comp_evidence(
  invite_id,user_id,role,duration_months,is_lifetime,stripe_subscription_id,
  monthly_forgone_value_cents,total_forgone_value_cents,comp_ends_at,occurred_at,status
) values (
  'd1000000-0000-0000-0000-000000000020','f1000000-0000-0000-0000-000000000020',
  'member',3,false,'sub_user_cancel_test',800,2400,now()+interval '30 days',now(),'active'
);
set local request.jwt.claims = '{"role":"service_role"}';
select is(public.service_schedule_free_invite_comp_cancellation(
  'd1000000-0000-0000-0000-000000000020','sub_user_cancel_test','sched_user_cancel_test',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000020')
),true,'the account holder can cancel at the confirmed notice boundary');
select ok((select i.user_cancel_requested_at is not null and pm.cancel_at = i.early_end_notice_end_at
  from public.free_invites i join public.platform_memberships pm on pm.free_invite_id = i.id
  where i.id = 'd1000000-0000-0000-0000-000000000020'),
  'the opt-out marker and desired membership end are committed before Stripe reconciliation');
select is(public.service_schedule_free_invite_comp_cancellation(
  'd1000000-0000-0000-0000-000000000020','sub_user_cancel_test','sched_user_cancel_test',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000020')
),true,'replaying the same user cancellation is idempotent');
select is(public.service_set_free_invite_first_charge(
  'd1000000-0000-0000-0000-000000000020','sub_user_cancel_test','sched_user_cancel_test',
  now()+interval '8 days',800,'usd'
),false,'a sticky opt-out rejects any new first-charge reminder snapshot');
select is(public.service_confirm_free_invite_early_end(
  'd1000000-0000-0000-0000-000000000020','sub_user_cancel_test','sched_user_cancel_test',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000020'),
  null,null,null
),false,'a delayed Admin transition cannot replace the user cancellation with a paid phase');
set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.admin_schedule_free_invite_early_end('d1000000-0000-0000-0000-000000000020')$$,
  'P0001',null,'the Owner cannot add an early-end paid phase after customer cancellation'
);
set local request.jwt.claims = '{"role":"service_role"}';
select is((select (row ->> 'effective_comp_ends_at')::timestamptz
  from public.service_list_pending_free_invite_user_cancellations(50) row
  where row ->> 'invite_id' = 'd1000000-0000-0000-0000-000000000020'),
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000020'),
  'the retry payload carries the same finite notice boundary shown to the member');
insert into public.free_invite_outbox(invite_id,kind,payload,available_at) values (
  'd1000000-0000-0000-0000-000000000020','reminder','{}'::jsonb,now()
);
update public.free_invite_outbox set state = 'leased',
  lease_token = 'f1000000-0000-0000-0000-000000000020',lease_expires_at = now()+interval '5 minutes'
where invite_id = 'd1000000-0000-0000-0000-000000000020' and kind = 'reminder';
select is(public.service_finish_free_invite_outbox(
  (select id from public.free_invite_outbox where invite_id = 'd1000000-0000-0000-0000-000000000020' and kind = 'reminder'),
  'f1000000-0000-0000-0000-000000000020'
),true,'a leased first-charge reminder is fenced off after the user cancellation marker');
select ok((select state = 'cancelled' and sent_at is null
  from public.free_invite_outbox where invite_id = 'd1000000-0000-0000-0000-000000000020' and kind = 'reminder'),
  'the suppressed reminder is cancelled without being recorded as delivered');
select throws_ok(
  $$update public.free_invites set user_cancel_requested_at = null where id = 'd1000000-0000-0000-0000-000000000020'$$,
  'P0001',null,'a user cancellation marker cannot be cleared by a later lifecycle operation'
);
update public.free_invites set early_end_notice_end_at = now()-interval '1 second'
where id = 'd1000000-0000-0000-0000-000000000020';
select is(public.service_has_pending_free_invite_billing('f1000000-0000-0000-0000-000000000020'),true,
  'expired opt-out intent blocks plan mutation while the bound membership is nonterminal');
update public.platform_memberships set status = 'canceled'
where free_invite_id = 'd1000000-0000-0000-0000-000000000020';
select is(public.service_has_pending_free_invite_billing('f1000000-0000-0000-0000-000000000020'),false,
  'terminal provider state releases the narrow opt-out mutation guard');
select is(public.service_end_free_invite_comp(
  'd1000000-0000-0000-0000-000000000020','sub_user_cancel_test',now()
),true,'a canceled subscription can end at the delivered finite notice boundary before its natural term');
select is((select status from public.free_invites where id = 'd1000000-0000-0000-0000-000000000020'),
  'ended','effective notice cancellation closes the comp without waiting for the natural finite end');
select is((public.service_get_free_invite_comp_marker(
  'd1000000-0000-0000-0000-000000000020','sub_user_cancel_test'
) ->> 'stripe_customer_id'), 'cus_user_cancel_test',
  'the service marker exposes the exact customer binding verified against Stripe');
select is(public.service_record_free_invite_conversion(
  'd1000000-0000-0000-0000-000000000020','sub_user_cancel_test','in_paid_after_user_optout',
  now()+interval '1 second',1200
),true,'a real paid base invoice is retained when it races an overdue user opt-out');
select ok((select i.status = 'converted' and i.converted_invoice_id = 'in_paid_after_user_optout'
    and i.converted_amount_cents = 1200 and e.status = 'converted'
    and i.user_cancel_requested_at is not null and pm.cancel_at = i.ended_at
  from public.free_invites i
  join finance.free_invite_comp_evidence e on e.invite_id = i.id
  join public.platform_memberships pm on pm.free_invite_id = i.id
  where i.id = 'd1000000-0000-0000-0000-000000000020'),
  'conversion evidence and sticky intent remain while membership records the actual terminal time');
update public.platform_memberships set status = 'active'
where free_invite_id = 'd1000000-0000-0000-0000-000000000020';
select is((select count(*)::integer from public.service_list_pending_free_invite_user_cancellations(50) row
  where row ->> 'invite_id' = 'd1000000-0000-0000-0000-000000000020'),
  1,'converted nonterminal memberships remain in sticky-cancellation recovery');
select is(public.service_has_pending_free_invite_billing('f1000000-0000-0000-0000-000000000020'),true,
  'an overdue converted subscription stays blocked from same-subscription plan mutation');
select is(public.service_mark_converted_free_invite_subscription_canceled(
  'd1000000-0000-0000-0000-000000000020','sub_user_cancel_test',now()
),true,'verified Stripe termination synchronizes only the converted membership row');
select ok((select i.status = 'converted' and i.converted_invoice_id = 'in_paid_after_user_optout'
    and pm.status = 'canceled'
  from public.free_invites i join public.platform_memberships pm on pm.free_invite_id = i.id
  where i.id = 'd1000000-0000-0000-0000-000000000020'),
  'terminal sync releases the plan guard without erasing conversion provenance');

insert into auth.users (id,email,raw_user_meta_data) values (
  'f1000000-0000-0000-0000-000000000021','lifetime-user-cancel@example.test',
  '{"display_name":"Lifetime User Cancel","account_type":"member"}'
);
insert into public.free_invites (
  id,email,email_normalized,role,is_lifetime,status,created_by,redeemed_by,accepted_at,
  stripe_customer_id,stripe_subscription_id,stripe_livemode,stripe_coupon_id,stripe_price_id,
  monthly_price_cents,comp_started_at,comp_is_lifetime,comp_monthly_value_cents,grant_kind,
  early_end_requested_at,early_end_notice_end_at,early_end_notice_sent_at,
  early_end_schedule_operation_key,early_end_schedule_operation_started_at,
  early_end_schedule_operation_schedule_id
) values (
  'd1000000-0000-0000-0000-000000000021','lifetime-user-cancel@example.test','lifetime-user-cancel@example.test',
  'member',true,'active_comp','f1000000-0000-0000-0000-000000000002','f1000000-0000-0000-0000-000000000021',now(),
  'cus_lifetime_user_cancel_test','sub_lifetime_user_cancel_test',false,'coupon_lifetime_user_cancel_test',
  'price_regular_test',800,now()-interval '1 month',true,800,'existing',
  now()-interval '1 day',to_timestamp(ceil(extract(epoch from now()+interval '7 days'))::double precision),now(),
  'gymx2-free-invite-lifetime-early-end:d1000000-0000-0000-0000-000000000021',now()-interval '1 minute',
  'sub_sched_lifetime_user_cancel_test'
);
insert into public.platform_memberships (
  member_id,tier,stripe_subscription_id,stripe_customer_id,stripe_price_id,status,current_period_end,
  last_event_created,last_event_id,free_invite_id,comp_started_at,comp_ends_at,comp_is_lifetime,comp_monthly_value_cents
) values (
  'f1000000-0000-0000-0000-000000000021','regular','sub_lifetime_user_cancel_test','cus_lifetime_user_cancel_test',
  'price_regular_test','active',now()+interval '3 months',1,'evt_lifetime_user_cancel_test',
  'd1000000-0000-0000-0000-000000000021',now()-interval '1 month',null,true,800
);
select is(public.service_schedule_free_invite_comp_cancellation(
  'd1000000-0000-0000-0000-000000000021','sub_lifetime_user_cancel_test','sub_sched_lifetime_user_cancel_test',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000021')
),true,'Lifetime cancellation can bind the verified attached but not-yet-configured operation schedule');
select is(public.service_confirm_free_invite_comp_cancellation(
  'd1000000-0000-0000-0000-000000000021','sub_lifetime_user_cancel_test','sub_sched_lifetime_user_cancel_test',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000021')
),true,'the Lifetime user cancellation is confirmed against its exact attached schedule and membership end');
select ok((select user_cancel_confirmed_at is not null
    and stripe_schedule_id = 'sub_sched_lifetime_user_cancel_test'
  from public.free_invites where id = 'd1000000-0000-0000-0000-000000000021'),
  'a confirmed Lifetime opt-out retains both provider proof and the operation schedule identity');
select is(public.service_confirm_free_invite_early_end(
  'd1000000-0000-0000-0000-000000000021','sub_lifetime_user_cancel_test','sub_sched_lifetime_user_cancel_test',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000021'),
  null,null,null
),false,'the opted-out Lifetime operation cannot become a paid successor phase');
select ok(public.service_reserve_free_invite_lifetime_early_end_schedule(
  'd1000000-0000-0000-0000-000000000021','f1000000-0000-0000-0000-000000000021',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000021')
) is null,'a Lifetime paid-phase retry reservation is fenced by the user cancellation marker');
select is(public.service_attach_free_invite_lifetime_early_end_schedule(
  'd1000000-0000-0000-0000-000000000021','f1000000-0000-0000-0000-000000000021',
  (select early_end_notice_end_at from public.free_invites where id = 'd1000000-0000-0000-0000-000000000021'),
  'gymx2-free-invite-lifetime-early-end:d1000000-0000-0000-0000-000000000021',
  'sub_sched_lifetime_user_cancel_test'
),false,'an attached Lifetime operation cannot proceed to schedule mutation after opt-out');

set local request.jwt.claims = '{"sub":"f1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((public.admin_free_invite_revenue_summary() ->> 'conversion_count')::integer,4,
  'the comp conversion summary counts paid transitions from early-ended Lifetime grants');
select is((public.admin_free_invite_revenue_summary() ->> 'conversion_rate')::numeric,0.6667::numeric,
  'conversion rate uses the converted and ended cohort, excluding active Lifetime grants');
set local request.jwt.claims = '{"role":"service_role"}';

-- Existing-account no-card setup is consent-bound, resumable, and service-only. Schedule
-- creation uses one durable idempotency key and persists the exact Stripe schedule identity.
set local request.jwt.claims = '{"role":"service_role"}';
select is((select count(*)::integer from public.free_invite_redemptions r
  join public.free_invites i on i.id = r.invite_id
  where i.email_normalized = 'existing-coach@example.test'), 0,
  'an accepted existing-account grant is not preloaded with a redemption');
select is((public.service_get_pending_free_invite_existing(
  'f1000000-0000-0000-0000-000000000009'
) ->> 'redemption_id'), null::text,
  'the signed-in account can load a valid pending grant before its first redemption');
select ok((public.service_prepare_free_invite_existing_setup(
  (select id from public.free_invites where email_normalized = 'existing-coach@example.test'),
  'f1000000-0000-0000-0000-000000000009'
) ->> 'state') = 'reserved' and
  (public.service_prepare_free_invite_existing_setup(
    (select id from public.free_invites where email_normalized = 'existing-coach@example.test'),
    'f1000000-0000-0000-0000-000000000009'
  ) ->> 'auth_user_id') = 'f1000000-0000-0000-0000-000000000009',
  'existing-account Setup Checkout reserves a redemption bound to the invited user');
select is((select count(*)::integer from public.free_invite_redemptions r
  join public.free_invites i on i.id = r.invite_id
  where i.email_normalized = 'existing-coach@example.test' and r.auth_user_id = 'f1000000-0000-0000-0000-000000000009'), 1,
  'the first setup preparation inserts exactly one durable redemption');
select is(public.service_confirm_free_invite_existing_setup_consent(
  (select id from public.free_invites where email_normalized = 'existing-coach@example.test'),
  'f1000000-0000-0000-0000-000000000009',
  (select id from public.free_invite_redemptions where auth_user_id = 'f1000000-0000-0000-0000-000000000009')
), true, 'explicit account-holder billing consent authorizes setup session creation');
select is(public.service_attach_free_invite_existing_setup_session(
  (select id from public.free_invites where email_normalized = 'existing-coach@example.test'),
  'f1000000-0000-0000-0000-000000000009',
  (select id from public.free_invite_redemptions where auth_user_id = 'f1000000-0000-0000-0000-000000000009'),
  'cs_test_setup_existing_test', now() + interval '2 hours', 'cus_1ExistingSetup123'
), true, 'a consented setup session binds only to its existing invite account');
select is(public.service_mark_free_invite_existing_payment_ready(
  (select id from public.free_invites where email_normalized = 'existing-coach@example.test'),
  'f1000000-0000-0000-0000-000000000009',
  (select id from public.free_invite_redemptions where auth_user_id = 'f1000000-0000-0000-0000-000000000009'),
  'pm_1ExistingSetup123', 'cus_1ExistingSetup123'
), true, 'verified setup payment method makes the existing grant recoverable');
select is((public.service_get_free_invite_existing_setup(
  (select id from public.free_invites where email_normalized = 'existing-coach@example.test'),
  'f1000000-0000-0000-0000-000000000009'
) ->> 'payment_method_id'), 'pm_1ExistingSetup123', 'setup return context exposes only the persisted payment method binding');
select is((select count(*)::integer from public.service_list_pending_free_invite_existing_setups(50) row
  where row ->> 'email' = 'existing-coach@example.test'), 1,
  'cron recovery sees only payment-ready existing setup grants');
select is((public.service_reserve_free_invite_schedule_operation(
  (select id from public.free_invites where email_normalized = 'existing-coach@example.test'),
  'f1000000-0000-0000-0000-000000000009'
) ->> 'operation_key'), 'gymx2-free-invite-schedule:' ||
  (select id::text from public.free_invites where email_normalized = 'existing-coach@example.test'),
  'schedule retry reservation uses one stable invite-scoped operation key');
select is(public.service_attach_free_invite_schedule_operation(
  (select id from public.free_invites where email_normalized = 'existing-coach@example.test'),
  'f1000000-0000-0000-0000-000000000009',
  'gymx2-free-invite-schedule:' || (select id::text from public.free_invites where email_normalized = 'existing-coach@example.test'),
  'sub_sched_existing_setup_test'
), true, 'the verified schedule ID is durably attached to its operation');
select is((public.service_reserve_free_invite_schedule_operation(
  (select id from public.free_invites where email_normalized = 'existing-coach@example.test'),
  'f1000000-0000-0000-0000-000000000009'
) ->> 'schedule_id'), 'sub_sched_existing_setup_test',
  'schedule retries return the same persisted Stripe schedule ID');
select is((public.service_get_pending_free_invite_existing(
  'f1000000-0000-0000-0000-000000000009'
) ->> 'redemption_id'),
  (select id::text from public.free_invite_redemptions where auth_user_id = 'f1000000-0000-0000-0000-000000000009'),
  'the signed-in member can recover the exact pending existing-account grant');

update public.free_invites set stripe_coupon_id = 'coupon_existing_setup_test',
  stripe_price_id = 'price_coach_test', monthly_price_cents = 4000
where email_normalized = 'existing-coach@example.test';
insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id, status,
  current_period_end, last_event_created, last_event_id
) values (
  'f1000000-0000-0000-0000-000000000009', 'coach', 'sub_sched_existing_setup_test',
  'cus_1ExistingSetup123', 'price_coach_test', 'active', now() + interval '1 month',
  1, 'evt_existing_setup_test'
);
select is(public.service_record_free_invite_subscription(
  (select id from public.free_invites where email_normalized = 'existing-coach@example.test'),
  (select id from public.free_invite_redemptions where auth_user_id = 'f1000000-0000-0000-0000-000000000009'),
  'f1000000-0000-0000-0000-000000000009', 'cus_1ExistingSetup123', 'sub_sched_existing_setup_test',
  'sub_sched_existing_setup_test', now(), now() + interval '3 months', false,
  now() + interval '4 months', 4000, 'usd', 'subscription_schedule', 'sub_sched_existing_setup_test', false
), true, 'comp activation accepts lowercase currency from an actual schedule preview');
select ok((select i.first_charge_currency = 'USD'
    and o.payload ->> 'first_charge_currency' = 'USD'
  from public.free_invites i join public.free_invite_outbox o on o.invite_id = i.id and o.kind = 'reminder'
  where i.email_normalized = 'existing-coach@example.test'),
  'comp activation stores canonical USD in the invite and reminder payload');

select * from finish();
rollback;
