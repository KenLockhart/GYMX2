begin;
-- Let the restricted service-role assertion resolve pgTAP helpers inside this
-- transaction; the rollback below restores the original schema privilege.
grant usage on schema extensions to service_role;
select plan(42);

insert into auth.users (id, email, raw_user_meta_data) values
  ('d9000000-0000-4000-8000-000000000001', 'remove-admin@example.test', '{"display_name":"Removal Admin"}'),
  ('d9000000-0000-4000-8000-000000000002', 'remove-affiliate@example.test', '{"display_name":"Removed Partner"}'),
  ('d9000000-0000-4000-8000-000000000003', 'remove-other@example.test', '{"display_name":"Other User"}'),
  ('d9000000-0000-4000-8000-000000000004', 'remove-buyer@example.test', '{"display_name":"Synthetic Buyer"}'),
  ('d9000000-0000-4000-8000-000000000005', 'rate-partner@example.test', '{"display_name":"Rate Change Partner"}'),
  ('d9000000-0000-4000-8000-000000000006', 'rate-buyer@example.test', '{"display_name":"Rate Change Buyer"}');
update public.profiles set role = 'admin'
where id = 'd9000000-0000-4000-8000-000000000001';
insert into public.affiliates (user_id, code, status, stripe_account_id, payouts_enabled)
values
  ('d9000000-0000-4000-8000-000000000002', 'remove-partner', 'approved', 'acct_synthetic_preserved', true),
  ('d9000000-0000-4000-8000-000000000003', 'remove-rejected', 'rejected', null, false),
  ('d9000000-0000-4000-8000-000000000005', 'rate-partner', 'approved', null, false);
insert into public.referrals (referred_user_id, affiliate_id, expires_at)
values ('d9000000-0000-4000-8000-000000000004', 'd9000000-0000-4000-8000-000000000002', now() + interval '1 year');
insert into public.affiliate_clicks (affiliate_id)
values ('d9000000-0000-4000-8000-000000000002');
insert into public.affiliate_payouts (id, affiliate_id, amount_cents, stripe_transfer_id)
values ('da000000-0000-4000-8000-000000000001', 'd9000000-0000-4000-8000-000000000002', 2500, 'tr_synthetic_preserved');
insert into public.purchases (
  id, member_id, item_title, amount_cents, fee_cents, stripe_session_id, kind
) values (
  'dc000000-0000-4000-8000-000000000001',
  'd9000000-0000-4000-8000-000000000004',
  'Synthetic membership', 10000, 1000, 'cs_affiliate_removal_member_0001', 'membership'
), (
  'dc000000-0000-4000-8000-000000000002',
  'd9000000-0000-4000-8000-000000000004',
  'New eligible purchase after removal', 10000, 1000, 'cs_affiliate_removal_member_0002', 'membership'
), (
  'dc000000-0000-4000-8000-000000000003',
  'd9000000-0000-4000-8000-000000000006',
  'Original rate-change purchase', 10000, 1000, 'cs_affiliate_rate_member_0003', 'membership'
), (
  'dc000000-0000-4000-8000-000000000004',
  'd9000000-0000-4000-8000-000000000006',
  'Later rate-change purchase', 10000, 1000, 'cs_affiliate_rate_member_0004', 'membership'
), (
  'dc000000-0000-4000-8000-000000000005',
  'd9000000-0000-4000-8000-000000000006',
  'Legacy direct-write compatibility purchase', 10000, 1000, 'cs_affiliate_legacy_0005', 'membership'
), (
  'dc000000-0000-4000-8000-000000000006',
  'd9000000-0000-4000-8000-000000000006',
  'Guard rejection test purchase', 10000, 1000, 'cs_affiliate_guard_0006', 'membership'
);
insert into public.commissions (
  id, affiliate_id, kind, purchase_id, referred_user_id, description,
  base_cents, rate, amount_cents, status, available_at
) values (
  'db000000-0000-4000-8000-000000000001',
  'd9000000-0000-4000-8000-000000000002', 'signup', 'dc000000-0000-4000-8000-000000000001',
  'd9000000-0000-4000-8000-000000000004', 'Sign-up bonus (first purchase)', 0, '$5.00 flat',
  500, 'pending', now() - interval '60 days'
), (
  'db000000-0000-4000-8000-000000000002',
  'd9000000-0000-4000-8000-000000000002', 'sale', 'dc000000-0000-4000-8000-000000000001',
  'd9000000-0000-4000-8000-000000000004', 'Sale: Synthetic membership', 10000, '10%',
  1000, 'pending', now() - interval '60 days'
), (
  'db000000-0000-4000-8000-000000000003',
  'd9000000-0000-4000-8000-000000000005', 'signup', 'dc000000-0000-4000-8000-000000000003',
  'd9000000-0000-4000-8000-000000000006', 'Sign-up bonus (first purchase)', 0, '$5.00 flat',
  500, 'pending', now() - interval '60 days'
), (
  'db000000-0000-4000-8000-000000000004',
  'd9000000-0000-4000-8000-000000000005', 'sale', 'dc000000-0000-4000-8000-000000000003',
  'd9000000-0000-4000-8000-000000000006', 'Sale: Original rate-change purchase', 10000, '10%',
  1000, 'pending', now() - interval '60 days'
);

-- Expand-phase compatibility: old service writers may insert one row only for an active approved affiliate.
-- This does not make separate legacy sale/signup writes atomic.
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select lives_ok(
  $$insert into public.commissions (
      id,affiliate_id,kind,purchase_id,referred_user_id,description,base_cents,rate,amount_cents,available_at
    ) values (
      'db000000-0000-4000-8000-000000000005',
      'd9000000-0000-4000-8000-000000000005','sale',
      'dc000000-0000-4000-8000-000000000005',
      'd9000000-0000-4000-8000-000000000006',
      'Legacy direct sale',10000,'10%',1000,now() - interval '60 days'
    )$$,
  'legacy service INSERT remains compatible for an approved affiliate during expand'
);
reset role;
update public.affiliates set status='paused' where user_id='d9000000-0000-4000-8000-000000000005';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select throws_ok(
  $$insert into public.commissions (
      id,affiliate_id,kind,purchase_id,referred_user_id,description,base_cents,rate,amount_cents,available_at
    ) values (
      'db000000-0000-4000-8000-000000000006',
      'd9000000-0000-4000-8000-000000000005','sale',
      'dc000000-0000-4000-8000-000000000006',
      'd9000000-0000-4000-8000-000000000006',
      'Paused affiliate direct sale',10000,'10%',1000,now()
    )$$,
  '23514',null,'legacy INSERT is rejected for a paused affiliate'
);
select throws_ok(
  $$insert into public.commissions (
      id,affiliate_id,kind,purchase_id,referred_user_id,description,base_cents,rate,amount_cents,available_at
    ) values (
      'db000000-0000-4000-8000-000000000007',
      'd9000000-0000-4000-8000-000000000099','sale',
      'dc000000-0000-4000-8000-000000000006',
      'd9000000-0000-4000-8000-000000000006',
      'Missing affiliate direct sale',10000,'10%',1000,now()
    )$$,
  '23514',null,'legacy INSERT is rejected for a missing affiliate'
);
reset role;
update public.affiliates set status='approved' where user_id='d9000000-0000-4000-8000-000000000005';
select throws_ok(
  $$select public.admin_remove_affiliate('d9000000-0000-4000-8000-000000000002', 'Admin removal reason')$$,
  '42501', null, 'unauthenticated callers cannot remove affiliates'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"d9000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok(
  $$select public.admin_remove_affiliate('d9000000-0000-4000-8000-000000000002', 'Admin removal reason')$$,
  '42501', null, 'a non-admin cannot remove an affiliate'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"d9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.admin_remove_affiliate('d9000000-0000-4000-8000-000000000002', 'short')$$,
  '22023', null, 'the Admin RPC rejects an underspecified reason'
);
select isnt(
  public.admin_remove_affiliate('d9000000-0000-4000-8000-000000000002', 'Policy violation confirmed'),
  null::uuid, 'an Admin can remove the affiliate through the audited RPC'
);
select is(
  (select first_call.id = retry_call.id
   from (select public.admin_remove_affiliate('d9000000-0000-4000-8000-000000000002', 'A different retry reason') as id) as first_call
   cross join (select public.admin_remove_affiliate('d9000000-0000-4000-8000-000000000002', 'Yet another retry reason') as id) as retry_call),
  true,
  'repeated removal returns the original event without adding a second event'
);
select is((select status::text from public.affiliates where user_id = 'd9000000-0000-4000-8000-000000000002'), 'rejected', 'removal stops the active link using the existing status enum');
select ok((select removed_at is not null and removed_by = 'd9000000-0000-4000-8000-000000000001' and removal_reason = 'Policy violation confirmed' from public.affiliates where user_id = 'd9000000-0000-4000-8000-000000000002'), 'removal records actor, timestamp, and reason');
select is((select stripe_account_id from public.affiliates where user_id = 'd9000000-0000-4000-8000-000000000002'), 'acct_synthetic_preserved', 'the connected payout account remains attached');
select is((select code from public.affiliates where user_id = 'd9000000-0000-4000-8000-000000000002'), 'remove-partner', 'the affiliate identity and link code remain recorded');
select is((select count(*)::int from public.referrals where affiliate_id = 'd9000000-0000-4000-8000-000000000002'), 1, 'referral history is retained');
select is((select count(*)::int from public.affiliate_clicks where affiliate_id = 'd9000000-0000-4000-8000-000000000002'), 1, 'click history is retained');
select is((select count(*)::int from public.commissions where affiliate_id = 'd9000000-0000-4000-8000-000000000002'), 2, 'commission history is retained');
select is((select count(*)::int from public.affiliate_payouts where affiliate_id = 'd9000000-0000-4000-8000-000000000002'), 1, 'payout history is retained');
select is(
  (select eligibility from public.affiliate_commission_eligibility(array['db000000-0000-4000-8000-000000000002'::uuid])),
  'eligible', 'an already recorded eligible balance remains eligible after affiliate removal'
);
reset role;
select is((select count(*)::int from private.affiliate_removal_audit where affiliate_id = 'd9000000-0000-4000-8000-000000000002'), 1, 'the immutable audit event is recorded once');

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select throws_ok(
  $$update public.affiliates set removed_at = now(), removed_by = 'd9000000-0000-4000-8000-000000000001', removal_reason = 'Forged removal' where user_id = 'd9000000-0000-4000-8000-000000000003'$$,
  '23514', null, 'a raw marker write without its matching audit event is denied'
);
select throws_ok(
  $$update public.affiliates set removed_at = null, removed_by = null, removal_reason = null where user_id = 'd9000000-0000-4000-8000-000000000002'$$,
  '23514', null, 'a removal marker cannot be cleared'
);
select throws_ok(
  $$update public.affiliates set status = 'approved' where user_id = 'd9000000-0000-4000-8000-000000000002'$$,
  '23514', null, 'a removed affiliate cannot be resumed'
);
select throws_ok(
  $$update public.affiliates set application = 'New application', sale_percent = 99 where user_id = 'd9000000-0000-4000-8000-000000000002'$$,
  '23514', null, 'a removed affiliate cannot reapply or change rates'
);
select throws_ok(
  $$update private.affiliate_removal_audit set reason = 'Edited' where affiliate_id = 'd9000000-0000-4000-8000-000000000002'$$,
  '42501', null, 'the service role cannot edit the audit table directly'
);
select is(
  public.record_affiliate_commissions(
    'd9000000-0000-4000-8000-000000000002',
    '[{"kind":"signup","purchase_id":"dc000000-0000-4000-8000-000000000001","referred_user_id":"d9000000-0000-4000-8000-000000000004","description":"Sign-up bonus (first purchase)","base_cents":0,"rate":"$5.00 flat","amount_cents":500,"available_at":"2026-10-01T00:00:00Z"},{"kind":"sale","purchase_id":"dc000000-0000-4000-8000-000000000001","referred_user_id":"d9000000-0000-4000-8000-000000000004","description":"Sale: Synthetic membership","base_cents":10000,"rate":"10%","amount_cents":1000,"available_at":"2026-10-01T00:00:00Z"}]'::jsonb
  ), 0, 'an exact retry of recorded history remains idempotent after removal'
);
select is(
  public.affiliate_purchase_eligibility('dc000000-0000-4000-8000-000000000002'),
  'eligible', 'the new post-removal commission candidate is a genuinely eligible purchase'
);
select throws_ok(
  $$select public.record_affiliate_commissions('d9000000-0000-4000-8000-000000000002', '[{"kind":"sale","purchase_id":"dc000000-0000-4000-8000-000000000002","referred_user_id":"d9000000-0000-4000-8000-000000000004","description":"Sale: New eligible purchase after removal","base_cents":10000,"rate":"10%","amount_cents":1000,"available_at":"2026-10-01T00:00:00Z"}]'::jsonb)$$,
  '23514', null, 'a new commission cannot be added after removal without authoritative paid-time proof'
);
update public.affiliate_settings set signup_bonus_cents = 1000 where id = true;
select is(
  public.record_affiliate_commissions(
    'd9000000-0000-4000-8000-000000000005',
    '[{"kind":"sale","purchase_id":"dc000000-0000-4000-8000-000000000004","referred_user_id":"d9000000-0000-4000-8000-000000000006","description":"Sale: Later rate-change purchase","base_cents":10000,"rate":"10%","amount_cents":1000,"available_at":"2026-10-01T00:00:00Z"},{"kind":"signup","purchase_id":"dc000000-0000-4000-8000-000000000004","referred_user_id":"d9000000-0000-4000-8000-000000000006","description":"Sign-up bonus (first purchase)","base_cents":0,"rate":"$10.00 flat","amount_cents":1000,"available_at":"2026-10-01T00:00:00Z"}]'::jsonb
  ), 1, 'a new sale is recorded even when the one-time bonus was already awarded under older rates'
);
select is(
  (select settings.signup_bonus_cents = 1000 and commission.rate = '$5.00 flat'
   from public.affiliate_settings as settings
   cross join public.commissions as commission
   where settings.id = true and commission.affiliate_id = 'd9000000-0000-4000-8000-000000000005'
     and commission.kind = 'signup' and commission.referred_user_id = 'd9000000-0000-4000-8000-000000000006'),
  true, 'the earlier five-dollar bonus remains unchanged after the default changes to ten dollars'
);
select throws_ok(
  $$select public.record_affiliate_commissions('d9000000-0000-4000-8000-000000000005', '[{"kind":"sale","purchase_id":"dc000000-0000-4000-8000-000000000003","referred_user_id":"d9000000-0000-4000-8000-000000000006","description":"Sale: Original rate-change purchase","base_cents":10000,"rate":"10%","amount_cents":1000,"available_at":"2026-10-01T00:00:00Z"},{"kind":"signup","purchase_id":"dc000000-0000-4000-8000-000000000003","referred_user_id":"d9000000-0000-4000-8000-000000000006","description":"Sign-up bonus (first purchase)","base_cents":0,"rate":"$10.00 flat","amount_cents":1000,"available_at":"2026-10-01T00:00:00Z"}]'::jsonb)$$,
  '23514', null, 'an exact same-purchase retry cannot rewrite the recorded bonus facts'
);
select is(
  (select amount_cents from public.commissions where affiliate_id = 'd9000000-0000-4000-8000-000000000005' and kind = 'sale' and purchase_id = 'dc000000-0000-4000-8000-000000000003'),
  1000, 'the prior sale remains unchanged when a same-purchase replay conflicts'
);
select throws_ok(
  $$insert into public.commissions (affiliate_id, kind, referred_user_id, description, base_cents, rate, amount_cents, available_at) values ('d9000000-0000-4000-8000-000000000002', 'signup', 'd9000000-0000-4000-8000-000000000004', 'Direct insert', 0, '$5 flat', 500, now())$$,
  '23514', null, 'the temporary compatibility trigger rejects direct inserts after removal'
);
select lives_ok(
  $$update public.commissions set status = 'void' where id = 'db000000-0000-4000-8000-000000000001' and status = 'pending'$$,
  'a later refund may still void an unpaid recorded commission'
);
select lives_ok(
  $$update public.affiliate_payouts set paid_by = 'd9000000-0000-4000-8000-000000000001' where id = 'da000000-0000-4000-8000-000000000001'$$,
  'payout history remains updateable by the trusted server workflow'
);
select is((select status::text from public.affiliates where user_id = 'd9000000-0000-4000-8000-000000000003'), 'rejected', 'an ordinary rejected application remains distinct from a removed record');
select lives_ok(
  $$update public.affiliates set status = 'pending' where user_id = 'd9000000-0000-4000-8000-000000000003' and status = 'rejected'$$,
  'an ordinary rejected application can still follow the existing reapplication path'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"d9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select isnt(
  public.admin_remove_affiliate('d9000000-0000-4000-8000-000000000005', 'Rate-change test removal'),
  null::uuid, 'the rate-change test affiliate can be removed after its recorded earnings exist'
);
select isnt(
  public.admin_remove_affiliate('d9000000-0000-4000-8000-000000000003', 'No payout obligation removal'),
  null::uuid, 'the no-obligation test affiliate can be removed'
);
reset role;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select lives_ok(
  $$update public.affiliates set stripe_account_id = 'acct_rate_setup_synthetic' where user_id = 'd9000000-0000-4000-8000-000000000005'$$,
  'a removed affiliate with a recorded eligible unpaid commission may attach its first payout account'
);
select throws_ok(
  $$update public.affiliates set stripe_account_id = 'acct_replacement_synthetic' where user_id = 'd9000000-0000-4000-8000-000000000005'$$,
  '23514', null, 'the payout account cannot be replaced after the one-time setup'
);
select throws_ok(
  $$update public.affiliates set stripe_account_id = 'acct_no_owed_synthetic' where user_id = 'd9000000-0000-4000-8000-000000000003'$$,
  '23514', null, 'a removed affiliate without an eligible unpaid balance cannot attach a payout account'
);
reset role;

select lives_ok(
  $$delete from public.profiles where id = 'd9000000-0000-4000-8000-000000000001'$$,
  'removing the Admin profile does not block profile cleanup'
);
select ok(
  (select affiliate.removed_by = 'd9000000-0000-4000-8000-000000000001'
      and audit.removed_by = 'd9000000-0000-4000-8000-000000000001'
   from public.affiliates as affiliate
   join private.affiliate_removal_audit as audit on audit.affiliate_id = affiliate.user_id
   where affiliate.user_id = 'd9000000-0000-4000-8000-000000000002'),
  'the removed actor UUID remains in the tombstone and immutable audit history'
);

select * from finish();
rollback;

-- Two-session race schedule for QA:
-- A: begin; select user_id from public.affiliates where user_id = <affiliate> for update;
-- A: call public.record_affiliate_commissions(<affiliate>, <new rows>);
-- B: call public.admin_remove_affiliate(<affiliate>, <reason>); verify B waits for A;
-- A: commit; B: commit; verify the batch is wholly recorded before the removal event.
-- Reverse the lock order in a second run: removal commits first and the batch fails without rows.
-- This source-only TAP file does not claim that sequential assertions exercise concurrency.
