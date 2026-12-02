begin;
select extensions.plan(68);

insert into auth.users (id, email, raw_user_meta_data) values
  ('f1000000-0000-4000-8000-000000000001', 'studio-admin@example.test', '{"display_name":"Studio Admin"}'),
  ('f1000000-0000-4000-8000-000000000002', 'studio-member-one@example.test', '{"display_name":"Member One"}'),
  ('f1000000-0000-4000-8000-000000000003', 'studio-member-two@example.test', '{"display_name":"Member Two"}'),
  ('f1000000-0000-4000-8000-000000000004', 'studio-member-three@example.test', '{"display_name":"Member Three"}'),
  ('f1000000-0000-4000-8000-000000000005', 'studio-outsider@example.test', '{"display_name":"Outsider"}');

update public.profiles set role = 'admin' where id = 'f1000000-0000-4000-8000-000000000001';
insert into public.coach_members (coach_id, member_id) values
  ('f1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002'),
  ('f1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000003'),
  ('f1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000004');

insert into public.programs (
  id, coach_id, title, description, published, platform_owned,
  pricing_mode, price_cents, offer_revision, audience, payment_terms_accepted_at
) values
  ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'One-time strength plan', 'Frozen checkout title.', true, true, 'one_time', 10000, 1, 'selected_members', now()),
  ('f2000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001', 'Monthly mobility plan', 'Monthly access.', true, true, 'monthly', 12000, 1, 'selected_members', now()),
  ('f2000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000001', 'Held payment plan', 'Refund hold test.', true, true, 'one_time', 10000, 1, 'selected_members', now()),
  ('f2000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000001', 'Empty paid plan', 'No lessons yet.', true, true, 'one_time', 10000, 1, 'selected_members', now()),
  ('f2000000-0000-4000-8000-000000000005', 'f1000000-0000-4000-8000-000000000001', 'Unledgered refund plan', 'Monthly PI risk test.', true, true, 'monthly', 12000, 1, 'selected_members', now()),
  ('f2000000-0000-4000-8000-000000000006', 'f1000000-0000-4000-8000-000000000001', 'Unbound one-time refund plan', 'Atomic one-time risk test.', true, true, 'one_time', 10000, 1, 'selected_members', now());
insert into public.program_audience_members (program_id, member_id) values
  ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002'),
  ('f2000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000003'),
  ('f2000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000004'),
  ('f2000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000002'),
  ('f2000000-0000-4000-8000-000000000005', 'f1000000-0000-4000-8000-000000000002'),
  ('f2000000-0000-4000-8000-000000000006', 'f1000000-0000-4000-8000-000000000004');
insert into public.program_days (id, program_id, day_number, title, instructions, pillar) values
  ('f3000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001', 1, 'Day one', 'Private details', 'body'),
  ('f3000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000002', 1, 'Day one', 'Private details', 'mind'),
  ('f3000000-0000-4000-8000-000000000003', 'f2000000-0000-4000-8000-000000000003', 1, 'Day one', 'Private details', 'spirit'),
  ('f3000000-0000-4000-8000-000000000004', 'f2000000-0000-4000-8000-000000000005', 1, 'Day one', 'Private details', 'body'),
  ('f3000000-0000-4000-8000-000000000006', 'f2000000-0000-4000-8000-000000000006', 1, 'Day one', 'Private details', 'body');

grant insert on public.videos to service_role;
grant update on public.program_days to service_role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
insert into public.videos (id, coach_id, cloudflare_uid, title, status, visibility, paid_program_exclusive)
values
  ('f4000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'lesson-private-uid', 'Private lesson', 'ready', 'private', true),
  ('f4000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001', 'ordinary-library-uid', 'Ordinary Library video', 'ready', 'private', false);
reset role;
update public.program_days set video_id = 'f4000000-0000-4000-8000-000000000001'
where id = 'f3000000-0000-4000-8000-000000000001';

grant usage on schema extensions to authenticated, service_role;
grant execute on function extensions.is(anyelement, anyelement, text),
  extensions.throws_ok(text, character, text, text) to authenticated, service_role;
-- The local schema-only clone intentionally omits baseline ACLs; add only the ordinary
-- authenticated grants needed for these RLS assertions. The test transaction rolls them back.
grant select on public.programs, public.program_days, public.program_enrollments,
  public.program_audience_members, public.program_access_grants to authenticated;
grant insert on public.program_enrollments, public.program_days, public.videos to authenticated;
grant update (program_id) on public.program_days to authenticated;
grant select on public.programs, public.program_days, public.program_enrollments to service_role;
grant update, delete on public.program_days to service_role;
grant usage on schema private to authenticated, service_role;
grant execute on function private.owns_program(uuid) to authenticated;
grant execute on function private.has_role(uuid, public.user_role) to service_role;

select extensions.throws_ok(
  $$insert into public.programs (id, coach_id, title, published, platform_owned)
    values ('f2000000-0000-4000-8000-000000000010', 'f1000000-0000-4000-8000-000000000001', 'Free successor', true, true)$$,
  '23514', null, 'the database rejects newly created free Programs'
);
select extensions.throws_ok(
  $$insert into public.programs (id, coach_id, title, published, platform_owned, pricing_mode, price_cents, offer_revision)
    values ('f2000000-0000-4000-8000-000000000011', 'f1000000-0000-4000-8000-000000000001', 'Null price', true, true, 'one_time', null, 1)$$,
  '23514', null, 'the database rejects explicit NULL pricing'
);
select extensions.throws_ok(
  $$insert into public.programs (id, coach_id, title, published, platform_owned, pricing_mode, price_cents, offer_revision)
    values ('f2000000-0000-4000-8000-000000000012', 'f1000000-0000-4000-8000-000000000001', 'Missing payment terms', true, true, 'one_time', 10000, 1)$$,
  '23514', null, 'the database rejects a paid offer without accepted platform payment terms'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select extensions.throws_ok(
  $$select public.create_or_update_program_studio(null, 'Bad roster', '', null, 'one_time', 10000, 'selected_members', array['f1000000-0000-4000-8000-000000000005'::uuid], false, true)$$,
  '22023', null, 'the owner RPC rejects a non-linked selected member atomically'
);
select extensions.throws_ok(
  $$insert into public.videos (id, coach_id, cloudflare_uid, title, status, visibility, paid_program_exclusive)
    values ('f4000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'spoofed-paid-video', 'Spoof', 'ready', 'private', true)$$,
  '42501', null, 'a signed-in user cannot forge exclusive video provenance'
);
select extensions.throws_ok(
  $$insert into public.program_days (id, program_id, day_number, title, instructions, pillar, video_id)
    values ('f3000000-0000-4000-8000-000000000005', 'f2000000-0000-4000-8000-000000000001', 2, 'Ordinary video bypass', '', 'body', 'f4000000-0000-4000-8000-000000000002')$$,
  '23514', null, 'the database rejects ordinary Library media on a paid lesson even through direct table access'
);
select extensions.throws_ok(
  $$update public.program_days set program_id = 'f2000000-0000-4000-8000-000000000005' where id = 'f3000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'a signed-in owner cannot move a lesson between Program parents'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select extensions.is((select count(*)::int from public.programs where id = 'f2000000-0000-4000-8000-000000000001'), 1, 'the selected member can discover the offer');
select extensions.is((select count(*)::int from public.program_days where program_id = 'f2000000-0000-4000-8000-000000000001'), 0, 'unpaid members cannot read curriculum rows');
select extensions.is((select day_count::int from public.get_program_preview_day_count(array['f2000000-0000-4000-8000-000000000001'::uuid])), 1, 'the offer shows only a safe lesson count');
select extensions.throws_ok(
  $$insert into public.program_enrollments (program_id, member_id, started_on)
    values ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002', (now() at time zone 'America/New_York')::date)$$,
  '42501', null, 'unpaid members cannot start a paid program directly'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1000000-0000-4000-8000-000000000004","role":"authenticated"}';
select extensions.is((select count(*)::int from public.programs where id = 'f2000000-0000-4000-8000-000000000001'), 0, 'unselected members cannot discover the offer');
reset role;

create temporary table studio_attempts (kind text primary key, attempt_id uuid not null);
grant select, insert on studio_attempts to service_role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
insert into studio_attempts
select 'one_time', id from public.reserve_program_checkout(
  'f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002',
  'acct_syntheticplatform', null, false, 'https://gymx2.example.test', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
);
select extensions.is((select count(*)::int from studio_attempts where kind = 'one_time'), 1, 'a complete fake checkout creates one durable attempt');
select extensions.is((select (provider_request_snapshot->'checkout_request'->>'customer_creation') from public.program_checkout_attempts where id = (select attempt_id from studio_attempts where kind = 'one_time')), 'always', 'one-time checkout freezes customer creation for later binding');
select extensions.throws_ok(
  $$delete from public.program_days where id = 'f3000000-0000-4000-8000-000000000001'$$,
  '23503', null, 'an open checkout locks the last lesson against removal'
);
select extensions.is((select count(*)::int from public.reserve_program_checkout(
  'f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002',
  'acct_syntheticplatform', null, false, 'https://gymx2.example.test', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
)), 1, 'retry returns the existing attempt without duplicating it');
select extensions.throws_ok(
  $$select * from public.reserve_program_checkout('f2000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000002', 'acct_syntheticplatform', null, false, 'https://gymx2.example.test', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')$$,
  '22023', null, 'checkout rejects a published paid Program without a lesson'
);
select extensions.is(public.bind_program_checkout_session(
  (select attempt_id from studio_attempts where kind = 'one_time'), 'cs_program_one', 'payment',
  'pi_program_one', null, 'cus_program_one', true, 10000, 'usd', 'acct_syntheticplatform', null, false
), true, 'the exact fake session and customer bind to the attempt');
select extensions.throws_ok(
  $$select * from public.reserve_program_checkout('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002', 'acct_syntheticplatform', null, false, 'https://gymx2.example.test', 'abababab-abab-4bab-8bab-abababababab')$$,
  '22023', null, 'a paid one-time session awaiting its webhook cannot create another charge'
);
select extensions.is(public.grant_program_payment(
  (select attempt_id from studio_attempts where kind = 'one_time'), 'pi_program_one', null,
  'cus_program_one', null, 9999, 'usd', 'acct_syntheticplatform', null, false, 'payment', null,
  'evt_program_paid', 'checkout.session.completed'
), false, 'an invalid settlement is rejected before consuming its event ID');
select extensions.is(public.grant_program_payment(
  (select attempt_id from studio_attempts where kind = 'one_time'), 'pi_program_one', null,
  'cus_program_one', null, 10000, 'usd', 'acct_syntheticplatform', null, false, 'payment', null,
  'evt_program_paid', 'checkout.session.completed'
), true, 'the corrected exact settlement can safely reuse the event ID');
select extensions.is((select count(*)::int from public.program_access_grants where source_attempt_id = (select attempt_id from studio_attempts where kind = 'one_time') and status = 'active'), 1, 'one-time settlement creates one durable access grant');
select extensions.is((select count(*)::int from public.program_enrollments where program_id = 'f2000000-0000-4000-8000-000000000001' and member_id = 'f1000000-0000-4000-8000-000000000002'), 1, 'settlement creates the member enrollment');
select extensions.is(public.authorize_program_video_playback(
  'f2000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001',
  'f4000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002', 'lesson-private-uid'
), true, 'paid buyer can authorize only the exact private Program lesson UID');
select extensions.is(public.authorize_program_video_playback(
  'f2000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001',
  'f4000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002', 'different-private-uid'
), false, 'an authorized lesson cannot mint a token for another Cloudflare UID');
select extensions.is(public.authorize_program_video_playback(
  'f2000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001',
  'f4000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000003', 'lesson-private-uid'
), false, 'another member cannot reuse the lesson binding');
select extensions.is(public.grant_program_payment(
  (select attempt_id from studio_attempts where kind = 'one_time'), 'pi_program_one', null,
  'cus_program_one', null, 10000, 'usd', 'acct_syntheticplatform', null, false, 'payment', null,
  'evt_program_duplicate', 'checkout.session.completed'
), true, 'an exact duplicate receipt is idempotent');
select extensions.throws_ok(
  $$delete from public.program_days where id = 'f3000000-0000-4000-8000-000000000001'$$,
  '23503', null, 'purchased curriculum cannot be removed'
);

insert into studio_attempts
select 'monthly', id from public.reserve_program_checkout(
  'f2000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000003',
  'acct_syntheticplatform', null, false, 'https://gymx2.example.test', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
);
select extensions.is(public.bind_program_checkout_session(
  (select attempt_id from studio_attempts where kind = 'monthly'), 'cs_program_monthly', 'subscription',
  null, 'sub_program_monthly', 'cus_program_monthly', false, 12000, 'usd', 'acct_syntheticplatform', null, false
), true, 'a monthly Checkout session binds its exact subscription/customer');
select extensions.is(public.grant_program_payment(
  (select attempt_id from studio_attempts where kind = 'monthly'), 'pi_program_invoice_one', 'in_program_one',
  'cus_program_monthly', 'sub_program_monthly', 12000, 'usd', 'acct_syntheticplatform', null, false, 'subscription', now() + interval '1 month',
  'evt_program_invoice_one', 'invoice.paid'
), true, 'only a settled monthly invoice grants its paid period');
select extensions.is(public.grant_program_payment(
  (select attempt_id from studio_attempts where kind = 'monthly'), 'pi_program_invoice_one', 'in_program_one',
  'cus_program_monthly', 'sub_program_monthly', 12000, 'usd', 'acct_syntheticplatform', null, false, 'subscription', now() + interval '2 months',
  'evt_program_invoice_reused', 'invoice.paid'
), false, 'reusing a PaymentIntent with another invoice period cannot extend access');
select extensions.is(public.sync_program_subscription_lifecycle(
  (select attempt_id from studio_attempts where kind = 'monthly'), 'sub_program_monthly', 'cus_program_monthly',
  'acct_syntheticplatform', null, false, 'past_due', false
), true, 'the persisted subscription status can be reconciled');
update public.program_access_grants set paid_through = now() - interval '1 day'
where source_attempt_id = (select attempt_id from studio_attempts where kind = 'monthly');
update public.program_checkout_attempts set paid_through = now() - interval '1 day'
where id = (select attempt_id from studio_attempts where kind = 'monthly');
select extensions.throws_ok(
  $$select * from public.reserve_program_checkout('f2000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000003', 'acct_syntheticplatform', null, false, 'https://gymx2.example.test', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')$$,
  '22023', null, 'an elapsed past-due subscription must reconcile before another contract starts'
);
select extensions.is(public.grant_program_payment(
  (select attempt_id from studio_attempts where kind = 'monthly'), 'pi_program_invoice_two', 'in_program_two',
  'cus_program_monthly', 'sub_program_monthly', 12000, 'usd', 'acct_syntheticplatform', null, false, 'subscription', now() + interval '2 months',
  'evt_program_invoice_two', 'invoice.paid'
), true, 'a distinct settled renewal extends the monthly paid period');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'monthly'), 'cs_program_monthly',
  'pi_program_invoice_one', 'sub_program_monthly', 'cus_program_monthly', 12000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_partial_refund', 'charge.refunded'
), true, 'a partial refund against a historical renewal PI holds the whole subscription grant');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'monthly'), 'cs_program_monthly',
  'pi_program_invoice_one', 'sub_program_monthly', 'cus_program_monthly', 12000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_partial_refund', 'charge.refunded'
), true, 'duplicate refund delivery is idempotently recognized so cancellation can retry');
select extensions.is(public.grant_program_payment(
  (select attempt_id from studio_attempts where kind = 'monthly'), 'pi_program_invoice_three', 'in_program_three',
  'cus_program_monthly', 'sub_program_monthly', 12000, 'usd', 'acct_syntheticplatform', null, false, 'subscription', now() + interval '3 months',
  'evt_program_invoice_three', 'invoice.paid'
), false, 'a later paid invoice cannot restore access after a refund hold');
select extensions.is(public.sync_program_subscription_lifecycle(
  (select attempt_id from studio_attempts where kind = 'monthly'), 'sub_program_monthly', 'cus_program_monthly',
  'acct_syntheticplatform', null, false, 'active', false
), true, 'the registered subscription can still be reconciled for cancellation');
select extensions.is((select status from public.program_access_grants where source_attempt_id = (select attempt_id from studio_attempts where kind = 'monthly')), 'held', 'subscription lifecycle events never reactivate held access');

insert into studio_attempts
select 'unledgered_hold', id from public.reserve_program_checkout(
  'f2000000-0000-4000-8000-000000000005', 'f1000000-0000-4000-8000-000000000002',
  'acct_syntheticplatform', null, false, 'https://gymx2.example.test', '12121212-1212-4121-8121-121212121212'
);
select extensions.is((select count(*)::int from studio_attempts where kind = 'unledgered_hold'), 1, 'the monthly risk case begins with no bound Checkout or subscription');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'cs_program_unledgered',
  'pi_program_unledgered_refund', 'sub_program_unledgered', 'cus_program_unledgered', 12000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_unledgered_hold', 'charge.dispute.created'
), true, 'an initial monthly risk event atomically binds its Checkout, customer, PI and subscription while holding');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'cs_program_unledgered',
  'pi_program_unledgered_refund', 'sub_program_unledgered', 'cus_program_unledgered', 12000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_unledgered_hold', 'charge.dispute.created'
), true, 'an exact duplicate risk event can retry cancellation after a provider failure');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'cs_program_changed',
  'pi_program_unledgered_refund', 'sub_program_unledgered', 'cus_program_unledgered', 12000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_unledgered_hold', 'charge.dispute.created'
), false, 'reusing a risk event ID with a different verified session is rejected');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'cs_program_unledgered',
  'pi_program_unledgered_refund', 'sub_wrong', 'cus_program_unledgered', 12000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_unledgered_wrong_sub', 'charge.dispute.created'
), false, 'a monthly risk hold cannot replace the already bound subscription');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'cs_program_unledgered',
  'pi_program_unledgered_refund', 'sub_program_unledgered', 'cus_program_unledgered', 12000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_unledgered_wrong_sub', 'charge.dispute.created'
), true, 'a corrected verified retry can reuse an event ID rejected for a binding mismatch');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'cs_program_wrong',
  'pi_program_unledgered_refund', 'sub_program_unledgered', 'cus_program_unledgered', 12000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_unledgered_wrong_session', 'charge.dispute.created'
), false, 'a monthly risk hold rejects a mismatched Checkout Session');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'cs_program_unledgered',
  'pi_program_unledgered_refund', 'sub_program_unledgered', 'cus_wrong', 12000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_unledgered_wrong_customer', 'charge.dispute.created'
), false, 'a monthly risk hold rejects a mismatched customer');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'cs_program_unledgered',
  'pi_program_unledgered_refund', 'sub_program_unledgered', 'cus_program_unledgered', 11999, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_unledgered_wrong_amount', 'charge.dispute.created'
), false, 'a monthly risk hold rejects a mismatched amount');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'cs_program_unledgered',
  'pi_program_unledgered_refund', 'sub_program_unledgered', 'cus_program_unledgered', 12000, 'eur',
  'acct_syntheticplatform', null, false, 'evt_program_unledgered_wrong_currency', 'charge.dispute.created'
), false, 'a monthly risk hold rejects a mismatched currency');
select extensions.is((
  select stripe_session_id || '|' || stripe_payment_intent_id || '|' || stripe_subscription_id
    || '|' || stripe_customer_id || '|' || status
  from public.program_checkout_attempts where id = (select attempt_id from studio_attempts where kind = 'unledgered_hold')
), 'cs_program_unledgered|pi_program_unledgered_refund|sub_program_unledgered|cus_program_unledgered|held',
  'the atomic monthly hold persists every verified binding and the terminal hold state');
select extensions.is(public.sync_program_subscription_lifecycle(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'sub_program_unledgered', 'cus_program_unledgered',
  'acct_syntheticplatform', null, false, 'canceled', false
), true, 'the provider cancellation can be recorded for a held pregrant subscription');
select extensions.is((select status from public.program_checkout_attempts where id = (select attempt_id from studio_attempts where kind = 'unledgered_hold')), 'held', 'terminal cancellation does not erase the held checkout fence');
select extensions.throws_ok(
  $$select * from public.reserve_program_checkout('f2000000-0000-4000-8000-000000000005', 'f1000000-0000-4000-8000-000000000002', 'acct_syntheticplatform', null, false, 'https://gymx2.example.test', '34343434-3434-4343-8343-343434343434')$$,
  '22023', null, 'a held pregrant subscription cannot create a replacement checkout'
);
select extensions.is(public.grant_program_payment(
  (select attempt_id from studio_attempts where kind = 'unledgered_hold'), 'pi_program_unledgered_refund', 'in_program_unledgered',
  'cus_program_unledgered', 'sub_program_unledgered', 12000, 'usd', 'acct_syntheticplatform', null, false, 'subscription', now() + interval '1 month',
  'evt_program_unledgered_paid', 'invoice.paid'
), false, 'a later settlement cannot reopen the unledgered held attempt');
select extensions.is((select count(*)::int from public.program_payment_records where attempt_id = (select attempt_id from studio_attempts where kind = 'unledgered_hold')), 0, 'the pre-settlement risk hold did not forge a payment receipt');

insert into studio_attempts
select 'unbound_one_time_hold', id from public.reserve_program_checkout(
  'f2000000-0000-4000-8000-000000000006', 'f1000000-0000-4000-8000-000000000004',
  'acct_syntheticplatform', null, false, 'https://gymx2.example.test', '56565656-5656-4565-8565-565656565656'
);
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unbound_one_time_hold'), 'cs_program_one_time_atomic',
  'pi_program_one_time_atomic', null, 'cus_program_one_time_atomic', 10000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_one_time_atomic', 'charge.refunded'
), true, 'an initial one-time risk event atomically binds its session, customer and PI while holding');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unbound_one_time_hold'), 'cs_program_wrong',
  'pi_program_one_time_atomic', null, 'cus_program_one_time_atomic', 10000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_one_time_wrong_session', 'charge.refunded'
), false, 'a one-time risk retry cannot change the bound Checkout Session');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unbound_one_time_hold'), 'cs_program_one_time_atomic',
  'pi_program_one_time_atomic', null, 'cus_wrong', 10000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_one_time_wrong_customer', 'charge.refunded'
), false, 'a one-time risk retry cannot change the bound customer');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unbound_one_time_hold'), 'cs_program_one_time_atomic',
  'pi_program_one_time_atomic', 'sub_wrong', 'cus_program_one_time_atomic', 10000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_one_time_wrong_subscription', 'charge.refunded'
), false, 'one-time risk cannot be rebound as a subscription');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unbound_one_time_hold'), 'cs_program_one_time_atomic',
  'pi_program_one_time_atomic', null, 'cus_program_one_time_atomic', 9999, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_one_time_wrong_amount', 'charge.refunded'
), false, 'one-time risk hold rejects the wrong amount');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unbound_one_time_hold'), 'cs_program_one_time_atomic',
  'pi_program_one_time_atomic', null, 'cus_program_one_time_atomic', 10000, 'eur',
  'acct_syntheticplatform', null, false, 'evt_program_one_time_wrong_currency', 'charge.refunded'
), false, 'one-time risk hold rejects the wrong currency');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'unbound_one_time_hold'), 'cs_program_one_time_atomic',
  'pi_program_one_time_atomic', null, 'cus_program_one_time_atomic', 10000, 'usd',
  'acct_syntheticplatform', null, false, 'evt_program_one_time_atomic', 'charge.refunded'
), true, 'an exact duplicate one-time risk event is idempotent');
select extensions.is(public.grant_program_payment(
  (select attempt_id from studio_attempts where kind = 'unbound_one_time_hold'), 'pi_program_one_time_atomic', null,
  'cus_program_one_time_atomic', null, 10000, 'usd', 'acct_syntheticplatform', null, false, 'payment', null,
  'evt_program_one_time_late_paid', 'checkout.session.completed'
), false, 'a later one-time settlement cannot race past the atomic hold');
select extensions.is((select count(*)::int from public.program_access_grants where source_attempt_id = (select attempt_id from studio_attempts where kind = 'unbound_one_time_hold')), 0, 'the unbound one-time hold prevents any access grant');

insert into studio_attempts
select 'held', id from public.reserve_program_checkout(
  'f2000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000004',
  'acct_syntheticplatform', null, false, 'https://gymx2.example.test', 'ffffffff-ffff-4fff-8fff-ffffffffffff'
);
select extensions.is(public.bind_program_checkout_session(
  (select attempt_id from studio_attempts where kind = 'held'), 'cs_program_held', 'payment',
  'pi_program_held', null, 'cus_program_held', false, 10000, 'usd', 'acct_syntheticplatform', null, false
), true, 'the held case starts from an exact bound session');
select extensions.is(public.hold_program_payment(
  (select attempt_id from studio_attempts where kind = 'held'), 'cs_program_held', 'pi_program_held', null,
  'cus_program_held', 10000, 'usd', 'acct_syntheticplatform', null, false, 'evt_program_hold', 'charge.refunded'
), true, 'a refund hold is recorded before any grant');
select extensions.is(public.grant_program_payment(
  (select attempt_id from studio_attempts where kind = 'held'), 'pi_program_held', null,
  'cus_program_held', null, 10000, 'usd', 'acct_syntheticplatform', null, false, 'payment', null,
  'evt_program_late_paid', 'checkout.session.completed'
), false, 'a later paid event cannot reopen held access');
select extensions.is((select count(*)::int from public.program_access_grants where source_attempt_id = (select attempt_id from studio_attempts where kind = 'held')), 0, 'a pre-grant refund hold prevents access creation');

reset role;
select * from extensions.finish();
rollback;
