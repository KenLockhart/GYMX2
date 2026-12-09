-- Affiliate payout claims (20261215050000): Admin only, exclusive claims, transfer recorded
-- before completion, release only without a transfer, and no commission paid twice.
begin;
set local search_path = public, extensions;
grant usage on schema extensions to authenticated;
select plan(32);

insert into auth.users (id, email, raw_user_meta_data) values
  ('7d100000-0000-4000-8000-000000000001', 'claim-admin@example.test', '{"display_name":"Claim Admin"}'),
  ('7d100000-0000-4000-8000-000000000002', 'claim-affiliate@example.test', '{"display_name":"Claim Partner"}'),
  ('7d100000-0000-4000-8000-000000000003', 'claim-buyer@example.test', '{"display_name":"Claim Buyer"}');
update public.profiles set role = 'admin' where id = '7d100000-0000-4000-8000-000000000001';
insert into public.affiliates (user_id, code, status, stripe_account_id, payouts_enabled)
values ('7d100000-0000-4000-8000-000000000002', 'claim-partner', 'approved', 'acct_synthetic_claims', true);
update public.affiliate_settings set min_payout_cents = 2500;

insert into public.purchases (id, member_id, item_title, amount_cents, fee_cents, stripe_session_id, kind)
select ('7d200000-0000-4000-8000-00000000000' || n)::uuid, '7d100000-0000-4000-8000-000000000003',
  'Synthetic membership ' || n, 10000, 1000, 'cs_affiliate_claims_000' || n, 'membership'
from generate_series(1, 6) as n;
-- c1-c5 are ready at $15 each; c6 is not available yet.
insert into public.commissions (id, affiliate_id, kind, purchase_id, description, base_cents, rate,
  amount_cents, status, available_at)
select ('7d300000-0000-4000-8000-00000000000' || n)::uuid, '7d100000-0000-4000-8000-000000000002', 'sale',
  ('7d200000-0000-4000-8000-00000000000' || n)::uuid, 'Synthetic sale ' || n, 10000, '15%', 1500, 'pending',
  case when n = 6 then now() + interval '30 days' else now() - interval '1 day' end
from generate_series(1, 6) as n;

-- 1-3: who can call it.
select ok(not has_function_privilege('anon', 'public.admin_claim_affiliate_payout(uuid, uuid[])', 'execute'),
  'signed-out visitors cannot claim payouts');
select ok(not has_table_privilege('authenticated', 'private.affiliate_payout_claims', 'select')
  and not has_table_privilege('service_role', 'private.affiliate_payout_attempts', 'insert'),
  'the claim tables are reachable only through the functions');
set local role authenticated;
set local request.jwt.claims = '{"sub":"7d100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.admin_claim_affiliate_payout('7d100000-0000-4000-8000-000000000002',
  array['7d300000-0000-4000-8000-000000000001'::uuid, '7d300000-0000-4000-8000-000000000002'::uuid])$$,
  '42501', null, 'the affiliate cannot claim their own payout');

-- 4-8: input checks.
set local request.jwt.claims = '{"sub":"7d100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.admin_claim_affiliate_payout('7d100000-0000-4000-8000-000000000002',
  array['7d300000-0000-4000-8000-000000000001'::uuid, '7d300000-0000-4000-8000-000000000001'::uuid])$$,
  '22023', null, 'duplicate commission ids are refused');
select throws_ok($$select public.admin_claim_affiliate_payout('7d100000-0000-4000-8000-000000000002',
  array['7d300000-0000-4000-8000-000000000001'::uuid, '7d300000-0000-4000-8000-000000000006'::uuid])$$,
  '40001', null, 'a commission that is not available yet cannot be claimed');
select throws_ok($$select public.admin_claim_affiliate_payout('7d100000-0000-4000-8000-000000000002',
  array['7d300000-0000-4000-8000-000000000001'::uuid])$$,
  'P0001', 'The ready total is below the payout minimum', 'a claim below the payout minimum is refused');
select throws_ok($$select public.admin_claim_affiliate_payout('7d100000-0000-4000-8000-000000000002', '{}')$$,
  'P0001', 'There are no eligible commissions ready to pay', 'an empty claim with nothing open is refused');
reset role;
select is((select count(*)::int from private.affiliate_payout_attempts), 0, 'refused claims leave no attempt');

-- 9-13: a claim is exclusive.
set local role authenticated;
set local request.jwt.claims = '{"sub":"7d100000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.a1', public.admin_claim_affiliate_payout('7d100000-0000-4000-8000-000000000002',
  array['7d300000-0000-4000-8000-000000000001'::uuid, '7d300000-0000-4000-8000-000000000002'::uuid])::text, true);
select is((current_setting('test.a1')::jsonb ->> 'amount_cents')::int, 3000, 'the claim totals the claimed commissions');
select is((current_setting('test.a1')::jsonb ->> 'resumed')::boolean, false, 'the first claim starts a new attempt');
select set_config('test.a1_again', public.admin_claim_affiliate_payout('7d100000-0000-4000-8000-000000000002',
  array['7d300000-0000-4000-8000-000000000003'::uuid, '7d300000-0000-4000-8000-000000000004'::uuid])::text, true);
select is(current_setting('test.a1_again')::jsonb ->> 'attempt_id', current_setting('test.a1')::jsonb ->> 'attempt_id',
  'a second click gets the open attempt back, not a new one');
select is((current_setting('test.a1_again')::jsonb ->> 'resumed')::boolean, true, 'the second click is told it resumed');
reset role;
select is((select count(*)::int from private.affiliate_payout_claims), 2,
  'only the first claim''s commissions are claimed');

-- 14-19: completion needs a recorded transfer; release works only before one.
set local role authenticated;
set local request.jwt.claims = '{"sub":"7d100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(format($$select public.admin_complete_affiliate_payout(%L)$$,
  current_setting('test.a1')::jsonb ->> 'attempt_id'), '23514', null, 'a payout cannot complete without a recorded transfer');
select lives_ok(format($$select public.admin_release_affiliate_payout(%L)$$,
  current_setting('test.a1')::jsonb ->> 'attempt_id'), 'an attempt without a transfer can be released');
reset role;
select is((select count(*)::int from private.affiliate_payout_claims), 0, 'releasing gives the commissions back');
select is((select status from private.affiliate_payout_attempts
  where id = (current_setting('test.a1')::jsonb ->> 'attempt_id')::uuid), 'released', 'the attempt is marked released');
set local role authenticated;
set local request.jwt.claims = '{"sub":"7d100000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.a2', public.admin_claim_affiliate_payout('7d100000-0000-4000-8000-000000000002',
  array['7d300000-0000-4000-8000-000000000001'::uuid, '7d300000-0000-4000-8000-000000000002'::uuid])::text, true);
select isnt(current_setting('test.a2')::jsonb ->> 'attempt_id', current_setting('test.a1')::jsonb ->> 'attempt_id',
  'released commissions can be claimed by a new attempt');
select throws_ok(format($$select public.admin_record_affiliate_payout_transfer(%L, 'not-a-transfer')$$,
  current_setting('test.a2')::jsonb ->> 'attempt_id'), '22023', null, 'only a Stripe transfer id can be recorded');

-- 20-27: record, then complete; completion is idempotent and nothing is paid twice.
select lives_ok(format($$select public.admin_record_affiliate_payout_transfer(%L, 'tr_synthetic_claims_1')$$,
  current_setting('test.a2')::jsonb ->> 'attempt_id'), 'the transfer id is recorded');
select throws_ok(format($$select public.admin_release_affiliate_payout(%L)$$,
  current_setting('test.a2')::jsonb ->> 'attempt_id'), '23514', null, 'an attempt with a transfer cannot be released');
select throws_ok(format($$select public.admin_record_affiliate_payout_transfer(%L, 'tr_synthetic_claims_2')$$,
  current_setting('test.a2')::jsonb ->> 'attempt_id'), '23514', null, 'a second, different transfer cannot be recorded');
select set_config('test.done', public.admin_complete_affiliate_payout(
  (current_setting('test.a2')::jsonb ->> 'attempt_id')::uuid)::text, true);
select set_config('test.done_again', public.admin_complete_affiliate_payout(
  (current_setting('test.a2')::jsonb ->> 'attempt_id')::uuid)::text, true);
select is(current_setting('test.done_again')::jsonb ->> 'payout_id', current_setting('test.done')::jsonb ->> 'payout_id',
  'completing again returns the same payout');
reset role;
select is((select count(*)::int from public.affiliate_payouts where stripe_transfer_id = 'tr_synthetic_claims_1'), 1,
  'one payout row is written for the transfer');
select is((select count(*)::int from public.commissions
  where status = 'paid' and payout_id = (current_setting('test.done')::jsonb ->> 'payout_id')::uuid), 2,
  'both claimed commissions are marked paid with the payout');
select is((select amount_cents from public.affiliate_payouts
  where id = (current_setting('test.done')::jsonb ->> 'payout_id')::uuid), 3000, 'the payout records the claimed amount');
set local role authenticated;
set local request.jwt.claims = '{"sub":"7d100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.admin_claim_affiliate_payout('7d100000-0000-4000-8000-000000000002',
  array['7d300000-0000-4000-8000-000000000001'::uuid, '7d300000-0000-4000-8000-000000000003'::uuid])$$,
  '40001', null, 'a paid commission cannot be claimed again');

-- 28-32: a commission voided while the transfer is in flight is reported, not paid.
select set_config('test.a3', public.admin_claim_affiliate_payout('7d100000-0000-4000-8000-000000000002',
  array['7d300000-0000-4000-8000-000000000003'::uuid, '7d300000-0000-4000-8000-000000000004'::uuid])::text, true);
reset role;
update public.commissions set status = 'void' where id = '7d300000-0000-4000-8000-000000000004';
set local role authenticated;
set local request.jwt.claims = '{"sub":"7d100000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.admin_record_affiliate_payout_transfer(
  (current_setting('test.a3')::jsonb ->> 'attempt_id')::uuid, 'tr_synthetic_claims_3');
select set_config('test.done3', public.admin_complete_affiliate_payout(
  (current_setting('test.a3')::jsonb ->> 'attempt_id')::uuid)::text, true);
select is((current_setting('test.done3')::jsonb ->> 'exception_count')::int, 1,
  'the voided commission is reported as an exception');
reset role;
select is((select status::text from public.commissions where id = '7d300000-0000-4000-8000-000000000004'), 'void',
  'the voided commission stays void');
select is((select status::text from public.commissions where id = '7d300000-0000-4000-8000-000000000003'), 'paid',
  'the other claimed commission is paid');
select ok(exists (select 1 from private.affiliate_payout_claims where commission_id = '7d300000-0000-4000-8000-000000000004'),
  'the exception stays claimed, so it can never be paid again');
select is((select count(*)::int from private.affiliate_payout_attempts where status = 'processing'), 0,
  'no attempt is left open');

select * from finish();
rollback;
