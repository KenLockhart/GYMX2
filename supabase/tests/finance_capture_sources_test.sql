begin;
set local search_path = public, extensions;
select no_plan();

-- Synthetic identities are intentionally recognizable so the privacy assertions below can
-- prove that profile, address, title, and email values never enter capture facts.
insert into auth.users (id, email, raw_user_meta_data) values
  ('fcf00000-0000-4000-8000-000000000001', 'capture-admin@example.test', '{"display_name":"Capture Admin"}'),
  ('fcf00000-0000-4000-8000-000000000002', 'capture-buyer@example.test', '{"display_name":"Private Buyer Marker"}'),
  ('fcf00000-0000-4000-8000-000000000003', 'capture-affiliate@example.test', '{"display_name":"Capture Affiliate"}');
update public.profiles set role = 'coach' where id = 'fcf00000-0000-4000-8000-000000000001';
insert into public.affiliates (user_id, code, status, stripe_account_id, payouts_enabled)
values ('fcf00000-0000-4000-8000-000000000003', 'capture-affiliate', 'approved', 'acct_affiliate_unverified', true);

select is((select active from finance.capture_configuration where singleton), false,
  'capture starts inactive');
select is((select processing_enabled from finance.capture_configuration where singleton), false,
  'capture starts processing-paused');

-- Legacy writes remain available while capture is inert and create no evidence/job history.
insert into public.purchases (
  id, member_id, item_title, amount_cents, fee_cents, currency, stripe_session_id, shipping_cents, kind
) values (
  'fcf10000-0000-4000-8000-000000000001', 'fcf00000-0000-4000-8000-000000000002',
  'Private purchase title marker', 9999, 999, 'usd', 'cs_capture_inactive_0001', 500, 'membership'
);
select is((select count(*) from public.purchases where id = 'fcf10000-0000-4000-8000-000000000001'),
  1::bigint, 'an ordinary purchase write succeeds before activation');
select is((select count(*) from finance.capture_sources where source_kind = 'purchase'
  and source_reference = 'fcf10000-0000-4000-8000-000000000001'),
  0::bigint, 'inactive capture does not enqueue source evidence');

select finance.finance_capture_operator_set(
  true, true, 'stripe', 'acct_capture_platform', false,
  '2026-12-01 00:00:00+00'::timestamptz, 'finance-capture-test', 'Synthetic test activation'
);
select finance.finance_capture_operator_set(
  true, false, 'stripe', 'acct_capture_platform', false,
  '2026-12-01 00:00:00+00'::timestamptz, 'finance-capture-test', 'Synthetic processing pause'
);
select is((select active from finance.capture_configuration where singleton), true,
  'pausing leaves source capture active');
select is((select processing_enabled from finance.capture_configuration where singleton), false,
  'operator pause disables processing independently');
select is((select count(*) from finance.audit_log where entity_type = 'capture_configuration'
  and action = 'capture.configuration.changed'), 2::bigint,
  'activation and pause each write an audit record');

insert into public.purchases (
  id, member_id, item_title, amount_cents, fee_cents, currency, stripe_session_id,
  shipping_cents, shipping_name, shipping_address, kind
) values (
  'fcf10000-0000-4000-8000-000000000002', 'fcf00000-0000-4000-8000-000000000002',
  'Private purchase title marker', 12000, 1200, 'usd', 'cs_capture_active_0002',
  700, 'Private Buyer Marker', '{"line1":"77 Secret Lane","city":"CaptureTown"}', 'membership'
);
select is((select count(*) from finance.capture_sources where source_kind = 'purchase'
  and source_reference = 'fcf10000-0000-4000-8000-000000000002' and change_kind = 'purchase_paid'),
  1::bigint, 'active capture writes a purchase source while processing is paused');
select is((select count(*) from finance.capture_jobs j join finance.capture_sources s
  on s.id = j.capture_source_id where s.source_kind = 'purchase'
    and s.source_reference = 'fcf10000-0000-4000-8000-000000000002' and j.status = 'pending'),
  1::bigint, 'paused capture keeps its durable job pending');
select is((select facts->>'amount_cents' from finance.capture_sources
  where source_kind = 'purchase' and source_reference = 'fcf10000-0000-4000-8000-000000000002'
    and change_kind = 'purchase_paid'), '12000', 'purchase minor units are captured as decimal strings');
select is((select jsonb_typeof(facts->'amount_cents') from finance.capture_sources
  where source_kind = 'purchase' and source_reference = 'fcf10000-0000-4000-8000-000000000002'
    and change_kind = 'purchase_paid'), 'string', 'purchase cents are not JSON numbers');
select is((select occurred_at is null and observed_at is not null from finance.capture_sources
  where source_kind = 'purchase' and source_reference = 'fcf10000-0000-4000-8000-000000000002'
    and change_kind = 'purchase_paid'), true,
  'unknown payment occurrence stays null while database observation time is retained');
select is((select facts->>'platform_fee_cents' from finance.capture_sources
  where source_kind = 'purchase' and source_reference = 'fcf10000-0000-4000-8000-000000000002'
    and change_kind = 'purchase_paid'), '1200', 'application fee is preserved as a distinct source component');
select is((select facts->>'shipping_cents' from finance.capture_sources
  where source_kind = 'purchase' and source_reference = 'fcf10000-0000-4000-8000-000000000002'
    and change_kind = 'purchase_paid'), '700', 'shipping is preserved as a distinct source component');
select is((select count(*) from finance.capture_required_domain_stages
  where source_kind = 'purchase' and source_reference = 'fcf10000-0000-4000-8000-000000000002'
    and stage = 'commission.create'), 1::bigint,
  'purchase capture creates its durable commission obligation before materialization');

update public.purchases set refunded_at = '2026-12-14 18:00:00+00'::timestamptz
where id = 'fcf10000-0000-4000-8000-000000000002';
select is((select count(*) from finance.capture_sources where source_kind = 'purchase'
  and source_reference = 'fcf10000-0000-4000-8000-000000000002'
  and change_kind = 'purchase_refunded'), 1::bigint,
  'the first persisted refund marker becomes a separate non-cash source observation');
select ok((select count(*) = 3 and bool_and(stage in ('commission.create','refund.record','commission.void'))
  from finance.capture_required_domain_stages where source_kind = 'purchase'
    and source_reference = 'fcf10000-0000-4000-8000-000000000002'),
  'refund adds the required refund and commission-void domain obligations');

insert into public.purchases (
  id, member_id, item_title, amount_cents, fee_cents, currency, stripe_session_id, kind
) values (
  'fcf10000-0000-4000-8000-000000000003', 'fcf00000-0000-4000-8000-000000000002',
  'Unknown currency title', 5000, 500, 'unknown', 'private-buyer@example.test', 'membership'
);
select is((select facts->>'currency_code' from finance.capture_sources
  where source_kind = 'purchase' and source_reference = 'fcf10000-0000-4000-8000-000000000003'
    and change_kind = 'purchase_paid'), null,
  'unknown purchase currency is preserved as unknown rather than guessed');
select is((select facts->>'decision_code' from finance.capture_sources
  where source_kind = 'purchase' and source_reference = 'fcf10000-0000-4000-8000-000000000003'
    and change_kind = 'purchase_paid'), 'payment_reference_unavailable',
  'unsafe payment reference is reduced to a safe attention code');
select ok(not exists (select 1 from finance.capture_sources
  where source_kind = 'purchase' and source_reference = 'fcf10000-0000-4000-8000-000000000003'
    and facts::text like '%private-buyer@example.test%'),
  'unclassified payment references are not copied raw into capture facts');
delete from public.purchases where id = 'fcf10000-0000-4000-8000-000000000003';
select is((select count(*) from finance.capture_sources where source_kind = 'purchase'
  and source_reference = 'fcf10000-0000-4000-8000-000000000003'
  and change_kind = 'purchase_deleted'), 1::bigint,
  'purchase deletion captures bounded allowlisted OLD facts');

-- Program hold and payment sources use a persisted attempt binding and never synthesize an amount.
insert into public.programs (
  id, coach_id, title, description, published, platform_owned, pricing_mode, price_cents,
  offer_revision, audience, payment_terms_accepted_at
) values (
  'fcf20000-0000-4000-8000-000000000001', 'fcf00000-0000-4000-8000-000000000001',
  'Private program title marker', 'Private program description marker', true, true, 'one_time',
  12000, 1, 'selected_members', now()
);
insert into public.program_checkout_attempts (
  id, program_id, member_id, seller_id, program_title_snapshot, program_description_snapshot,
  platform_owned, pricing_mode, offer_revision, price_cents, currency, merchant_account_id,
  connected_account_id, livemode, seller_fee_percent, seller_fee_cents, provider_request_snapshot,
  creator_request_key, status, idempotency_key, stripe_session_id, stripe_payment_intent_id,
  stripe_invoice_id
) values (
  'fcf21000-0000-4000-8000-000000000001', 'fcf20000-0000-4000-8000-000000000001',
  'fcf00000-0000-4000-8000-000000000002', 'fcf00000-0000-4000-8000-000000000001',
  'Private program title marker', 'Private program description marker', true, 'one_time', 1, 12000,
  'usd', 'acct_capture_platform', 'acct_capture_connected', false, 0, 0, '{}',
  'capture-program-request', 'open', 'capture-program-idempotency-1', 'cs_capture_program_0001',
  'pi_capture_program_0001', 'in_capture_program_0001'
);
insert into public.program_billing_events (
  stripe_event_id, attempt_id, event_type, stripe_session_id, stripe_payment_intent_id
) values (
  'evt_capture_dispute_0001', 'fcf21000-0000-4000-8000-000000000001',
  'charge.dispute.created', 'cs_capture_program_0001', 'pi_capture_program_0001'
);
update public.program_checkout_attempts set status = 'held'
where id = 'fcf21000-0000-4000-8000-000000000001';
select is((select count(*) from finance.capture_sources where source_kind = 'program_hold'
  and source_reference = 'fcf21000-0000-4000-8000-000000000001'
  and change_kind = 'program_hold_placed'), 1::bigint,
  'held attempt transition creates one operational hold source');
select ok(not (select facts ? 'amount_cents' from finance.capture_sources
  where source_kind = 'program_hold' and source_reference = 'fcf21000-0000-4000-8000-000000000001'
    and change_kind = 'program_hold_placed'),
  'program hold facts do not invent an amount');
select is((select facts->>'event_type' from finance.capture_sources
  where source_kind = 'program_hold' and source_reference = 'fcf21000-0000-4000-8000-000000000001'
    and change_kind = 'program_hold_placed'), 'charge.dispute.created',
  'hold facts retain the safe persisted provider event type');
select is((select facts->>'merchant_account_id' from finance.capture_sources
  where source_kind = 'program_hold' and source_reference = 'fcf21000-0000-4000-8000-000000000001'
    and change_kind = 'program_hold_placed'), 'acct_capture_platform',
  'hold facts preserve the persisted merchant account binding');
select is((select facts->>'connected_account_id' from finance.capture_sources
  where source_kind = 'program_hold' and source_reference = 'fcf21000-0000-4000-8000-000000000001'
    and change_kind = 'program_hold_placed'), 'acct_capture_connected',
  'hold facts preserve the persisted connected account binding');
update public.program_checkout_attempts set status = 'settled'
where id = 'fcf21000-0000-4000-8000-000000000001';
select is((select count(*) from finance.capture_sources where source_kind = 'program_hold'
  and source_reference = 'fcf21000-0000-4000-8000-000000000001'
  and change_kind = 'program_hold_released'), 1::bigint,
  'held-to-nonheld transition is captured as a hold release');
insert into public.program_checkout_attempts (
  id, program_id, member_id, seller_id, program_title_snapshot, program_description_snapshot,
  platform_owned, pricing_mode, offer_revision, price_cents, currency, merchant_account_id,
  connected_account_id, livemode, seller_fee_percent, seller_fee_cents, provider_request_snapshot,
  creator_request_key, status, idempotency_key, stripe_session_id
) values (
  'fcf21000-0000-4000-8000-000000000002', 'fcf20000-0000-4000-8000-000000000001',
  'fcf00000-0000-4000-8000-000000000002', 'fcf00000-0000-4000-8000-000000000001',
  'Private program title marker', 'Private program description marker', true, 'one_time', 1, 12000,
  'usd', 'acct_capture_platform', null, false, 0, 0, '{}', 'capture-program-request-delete',
  'held', 'capture-program-idempotency-2', 'cs_capture_program_0002'
);
delete from public.program_checkout_attempts where id = 'fcf21000-0000-4000-8000-000000000002';
select is((select count(*) from finance.capture_sources where source_kind = 'program_hold'
  and source_reference = 'fcf21000-0000-4000-8000-000000000002'
  and change_kind = 'program_hold_deleted'), 1::bigint,
  'deleting a held attempt captures only its bounded hold facts');
insert into public.program_payment_records (
  id, attempt_id, stripe_invoice_id, stripe_payment_intent_id, amount_cents, currency
) values (
  'fcf22000-0000-4000-8000-000000000001', 'fcf21000-0000-4000-8000-000000000001',
  'in_capture_program_0001', 'pi_capture_program_0001', 12000, 'usd'
);
select is((select facts->>'amount_cents' from finance.capture_sources
  where source_kind = 'program_payment' and source_reference = 'fcf22000-0000-4000-8000-000000000001'
    and change_kind = 'program_payment_recorded'), '12000',
  'program payment amount remains a decimal string');
select is((select facts->>'connected_account_id' from finance.capture_sources
  where source_kind = 'program_payment' and source_reference = 'fcf22000-0000-4000-8000-000000000001'
    and change_kind = 'program_payment_recorded'), 'acct_capture_connected',
  'program payment facts retain source-connected account context');
delete from public.program_payment_records where id = 'fcf22000-0000-4000-8000-000000000001';
select is((select count(*) from finance.capture_sources where source_kind = 'program_payment'
  and source_reference = 'fcf22000-0000-4000-8000-000000000001'
  and change_kind = 'program_payment_deleted'), 1::bigint,
  'program payment deletion captures its old allowlisted facts');

-- Commission source facts preserve canonical base/amount cents, but hash an unknown rate string.
insert into public.commissions (
  id, affiliate_id, kind, description, base_cents, rate, amount_cents, status, available_at
) values (
  'fcf30000-0000-4000-8000-000000000001', 'fcf00000-0000-4000-8000-000000000003',
  'signup', 'Private description marker', 10000, 'buyer.private@example.test', 750, 'pending', now()
);
select is((select facts->>'base_cents' from finance.capture_sources
  where source_kind = 'commission' and source_reference = 'fcf30000-0000-4000-8000-000000000001'
    and change_kind = 'commission_created'), '10000', 'commission base cents are preserved as a string');
select is((select facts->>'amount_cents' from finance.capture_sources
  where source_kind = 'commission' and source_reference = 'fcf30000-0000-4000-8000-000000000001'
    and change_kind = 'commission_created'), '750', 'commission amount cents are preserved as a string');
select is((select facts->>'commission_kind' from finance.capture_sources
  where source_kind = 'commission' and source_reference = 'fcf30000-0000-4000-8000-000000000001'
    and change_kind = 'commission_created'), 'signup',
  'explicit signup kind survives an unknown rate that is retained only as a digest');
select is((select facts->>'rate_text' from finance.capture_sources
  where source_kind = 'commission' and source_reference = 'fcf30000-0000-4000-8000-000000000001'
    and change_kind = 'commission_created'), null, 'unknown commission rate text is omitted');
select ok((select facts->>'rate_digest' ~ '^[a-f0-9]{64}$'
    and (facts->>'rate_length')::integer = char_length('buyer.private@example.test')
    and facts->>'decision_code' = 'unrecognized_commission_rate'
  from finance.capture_sources where source_kind = 'commission'
    and source_reference = 'fcf30000-0000-4000-8000-000000000001'
    and change_kind = 'commission_created'),
  'unknown commission rate keeps only digest, length, and a safe attention code');
select ok(not exists (select 1 from finance.capture_sources
  where source_kind = 'commission' and source_reference = 'fcf30000-0000-4000-8000-000000000001'
    and facts::text like '%buyer.private@example.test%'),
  'PII-like unknown commission rate is never copied raw');
select ok(not exists (select 1 from finance.capture_sources
  where facts::text like '%Private description marker%'),
  'commission description is not captured');
delete from public.commissions where id = 'fcf30000-0000-4000-8000-000000000001';
select is((select count(*) from finance.capture_sources where source_kind = 'commission'
  and source_reference = 'fcf30000-0000-4000-8000-000000000001'
  and change_kind = 'commission_deleted'), 1::bigint, 'commission deletion is captured');

-- Paid commission transitions must use the same persisted eligibility proof as production.
insert into public.purchases (
  id, member_id, item_title, amount_cents, fee_cents, currency, stripe_session_id,
  shipping_cents, kind
) values (
  'fcf10000-0000-4000-8000-000000000004', 'fcf00000-0000-4000-8000-000000000002',
  'Synthetic eligible membership purchase', 10000, 0, 'usd', 'cs_capture_eligible_0004',
  0, 'membership'
);
select is(private.affiliate_purchase_eligibility('fcf10000-0000-4000-8000-000000000004'),
  'eligible', 'paid commission fixture is backed by an eligible membership purchase');
insert into public.commissions (
  id, affiliate_id, kind, purchase_id, description, base_cents, rate, amount_cents, status, available_at
) values (
  'fcf30000-0000-4000-8000-000000000004', 'fcf00000-0000-4000-8000-000000000003',
  'sale', 'fcf10000-0000-4000-8000-000000000004', 'Synthetic eligible sale commission',
  10000, '5%', 500, 'pending', now()
);
update public.commissions set status = 'paid'
where id = 'fcf30000-0000-4000-8000-000000000004';
select is((select count(*) from finance.capture_sources where source_kind = 'commission'
  and source_reference = 'fcf30000-0000-4000-8000-000000000004'
  and change_kind = 'commission_paid'), 1::bigint,
  'eligible commission paid transition is captured');
insert into public.commissions (
  id, affiliate_id, kind, description, base_cents, rate, amount_cents, status, available_at
) values (
  'fcf30000-0000-4000-8000-000000000003', 'fcf00000-0000-4000-8000-000000000003',
  'signup', 'Synthetic flat-rate commission', 0, '$5.00 flat', 500, 'pending', now()
);
select is((select facts->>'rate_text' from finance.capture_sources
  where source_kind = 'commission' and source_reference = 'fcf30000-0000-4000-8000-000000000003'
    and change_kind = 'commission_created'), '$5.00 flat',
  'known native USD flat rate format remains available as source evidence');
select is((select facts->>'commission_kind' from finance.capture_sources
  where source_kind = 'commission' and source_reference = 'fcf30000-0000-4000-8000-000000000003'
    and change_kind = 'commission_created'), 'signup',
  'explicit signup kind remains in the source snapshot alongside a known native rate');
select is((select purchase_id::text from public.commissions
  where id = 'fcf30000-0000-4000-8000-000000000004'),
  'fcf10000-0000-4000-8000-000000000004',
  'paid sale commission is bound to the exact purchase before cascade testing');
delete from public.purchases where id = 'fcf10000-0000-4000-8000-000000000004';
select is((select count(*) from public.purchases
  where id = 'fcf10000-0000-4000-8000-000000000004'), 0::bigint,
  'eligible purchase is deleted to exercise the commission foreign-key action');
select is((select purchase_id::text from public.commissions
  where id = 'fcf30000-0000-4000-8000-000000000004'), null::text,
  'purchase deletion clears the commission binding through its declared FK');
select is((select coalesce(array_agg(change_kind order by change_kind), '{}'::text[])
  from finance.capture_sources where source_kind = 'commission'
    and source_reference = 'fcf30000-0000-4000-8000-000000000004'),
  array['commission_created','commission_paid','commission_status_changed']::text[],
  'persisted source rows show the exact added commission update kind');
select is((select count(*) from finance.capture_sources where source_kind = 'commission'
  and source_reference = 'fcf30000-0000-4000-8000-000000000004'
  and change_kind = 'commission_status_changed'), 1::bigint,
  'commission purchase-FK nulling captures a valid non-cash source update');
select ok((select facts ? 'purchase_id' and jsonb_typeof(facts->'purchase_id') = 'null'
  from finance.capture_sources where source_kind = 'commission'
    and source_reference = 'fcf30000-0000-4000-8000-000000000004'
    and change_kind = 'commission_status_changed'),
  'commission update preserves the known null purchase binding without inventing a movement');
update public.commissions set status = 'void'
where id = 'fcf30000-0000-4000-8000-000000000003';
select is((select count(*) from finance.capture_sources where source_kind = 'commission'
  and source_reference = 'fcf30000-0000-4000-8000-000000000003'
  and change_kind = 'commission_voided'), 1::bigint, 'commission void transition is captured');

-- The legacy payout row is a source record, not a second provider movement. Its absent
-- currency and account scope remain absent for the canonical reader to hold for evidence.
insert into public.affiliate_payouts (id, affiliate_id, amount_cents, stripe_transfer_id)
values ('fcf40000-0000-4000-8000-000000000001', 'fcf00000-0000-4000-8000-000000000003',
  2500, 'tr_capture_payout_0001');
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout'
  and source_reference = 'fcf40000-0000-4000-8000-000000000001'
  and change_kind = 'affiliate_payout_paid'), 1::bigint, 'legacy payout record is captured as its source fact');
select ok(not (select facts ? 'currency_code' or facts ? 'account_id' or facts ? 'livemode'
  from finance.capture_sources where source_kind = 'affiliate_payout'
    and source_reference = 'fcf40000-0000-4000-8000-000000000001'
    and change_kind = 'affiliate_payout_paid'),
  'payout facts do not guess missing currency, account, or mode');
delete from public.affiliate_payouts where id = 'fcf40000-0000-4000-8000-000000000001';
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout'
  and source_reference = 'fcf40000-0000-4000-8000-000000000001'
  and change_kind = 'affiliate_payout_deleted'), 1::bigint, 'payout deletion captures bounded old facts');

-- A commission's released membership reassigned to a new attempt retains both immutable claim
-- histories; neither membership change is treated as cash.
insert into public.commissions (
  id, affiliate_id, kind, description, base_cents, rate, amount_cents, status, available_at
) values (
  'fcf30000-0000-4000-8000-000000000002', 'fcf00000-0000-4000-8000-000000000003',
  'sale', 'Synthetic claim identity', 10000, 'seller.private@example.test', 500, 'pending', now()
);
select ok((select facts->>'commission_kind' = 'sale'
    and facts->>'rate_text' is null
    and facts->>'rate_digest' ~ '^[a-f0-9]{64}$'
    and facts->>'rate_length' = char_length('seller.private@example.test')::text
  from finance.capture_sources where source_kind = 'commission'
    and source_reference = 'fcf30000-0000-4000-8000-000000000002'
    and change_kind = 'commission_created'),
  'explicit sale kind survives privacy hashing of an unrecognized rate');
select ok(not exists (select 1 from finance.capture_sources
  where source_kind = 'commission' and source_reference = 'fcf30000-0000-4000-8000-000000000002'
    and facts::text like '%seller.private@example.test%'),
  'unrecognized sale rate is not retained raw');
insert into private.affiliate_payout_attempts (id, affiliate_id, amount_cents, commission_count)
values ('fcf41000-0000-4000-8000-000000000001', 'fcf00000-0000-4000-8000-000000000003', 500, 1);
insert into private.affiliate_payout_claims (commission_id, attempt_id)
values ('fcf30000-0000-4000-8000-000000000002', 'fcf41000-0000-4000-8000-000000000001');
update private.affiliate_payout_attempts set status = 'released', finished_at = clock_timestamp()
where id = 'fcf41000-0000-4000-8000-000000000001';
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_attempt'
  and source_reference = 'fcf41000-0000-4000-8000-000000000001'
  and change_kind = 'payout_attempt_released'), 1::bigint,
  'released payout attempt state is captured without a transfer');
insert into private.affiliate_payout_attempts (id, affiliate_id, amount_cents, commission_count)
values ('fcf41000-0000-4000-8000-000000000002', 'fcf00000-0000-4000-8000-000000000003', 500, 1);
update private.affiliate_payout_claims
set attempt_id = 'fcf41000-0000-4000-8000-000000000002'
where commission_id = 'fcf30000-0000-4000-8000-000000000002';
update private.affiliate_payout_attempts set stripe_transfer_id = 'tr_capture_paid_0002'
where id = 'fcf41000-0000-4000-8000-000000000002';
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_attempt'
  and source_reference = 'fcf41000-0000-4000-8000-000000000002'
  and change_kind = 'payout_attempt_transfer_recorded'), 1::bigint,
  'transfer reference recording is captured as attempt evidence');
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_claim'
  and source_reference = 'fcf41000-0000-4000-8000-000000000001:fcf30000-0000-4000-8000-000000000002'
  and change_kind = 'payout_claim_added'), 1::bigint,
  'first claim membership is keyed by attempt and commission');
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_claim'
  and source_reference = 'fcf41000-0000-4000-8000-000000000001:fcf30000-0000-4000-8000-000000000002'
  and change_kind = 'payout_claim_removed'), 1::bigint,
  'matching delete retains the released attempt membership identity');
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_claim'
  and source_reference = 'fcf41000-0000-4000-8000-000000000002:fcf30000-0000-4000-8000-000000000002'
  and change_kind = 'payout_claim_added'), 1::bigint,
  'updating a claim to a new attempt records a distinct immutable membership');
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_claim'
  and source_reference like '%:fcf30000-0000-4000-8000-000000000002'), 3::bigint,
  'release and claim reassignment preserve old add/remove and new add histories');
update private.affiliate_payout_attempts set status = 'paid', finished_at = clock_timestamp()
where id = 'fcf41000-0000-4000-8000-000000000002';
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_attempt'
  and source_reference = 'fcf41000-0000-4000-8000-000000000002'
  and change_kind = 'payout_attempt_completed'), 1::bigint,
  'paid attempt completion is captured separately after its transfer reference');
delete from private.affiliate_payout_claims where commission_id = 'fcf30000-0000-4000-8000-000000000002';
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_claim'
  and source_reference = 'fcf41000-0000-4000-8000-000000000002:fcf30000-0000-4000-8000-000000000002'
  and change_kind = 'payout_claim_removed'), 1::bigint,
  'deleting a reassigned claim captures the new attempt membership removal');
delete from private.affiliate_payout_attempts where id = 'fcf41000-0000-4000-8000-000000000001';
delete from private.affiliate_payout_attempts where id = 'fcf41000-0000-4000-8000-000000000002';
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_attempt'
  and source_reference = 'fcf41000-0000-4000-8000-000000000001'
  and change_kind = 'payout_attempt_deleted'), 1::bigint,
  'attempt deletion preserves bounded old-row facts');

-- Apparel evidence is reduced to payment/order facts; catalog content and customer PII stay out.
insert into private.printful_catalog_products (id, store_id, external_product_id, provider_name, last_seen_revision)
values ('fcf50000-0000-4000-8000-000000000001', '19050731', '880901', 'Synthetic apparel', 1);
insert into private.printful_managed_items (item_id, product_id)
values ('fcf50000-0000-4000-8000-000000000001', 'fcf50000-0000-4000-8000-000000000001');
insert into private.printful_catalog_variants (
  id, store_id, product_id, external_variant_id, provider_name, synced,
  configuration_fingerprint, configuration_complete, last_seen_revision
) values (
  'fcf50000-0000-4000-8000-000000000002', '19050731', 'fcf50000-0000-4000-8000-000000000001',
  '880902', 'Synthetic apparel variant', true, repeat('a', 64), true, 1
);
insert into private.printful_apparel_orders (
  id, product_id, item_id, variant_id, approval_version, catalog_revision,
  external_product_id, sync_variant_id, provider_external_variant_id, catalog_variant_id,
  configuration_fingerprint, design_identity_fingerprint, item_title, variant_label, guest_email,
  quoted_address, quote_address_sha256, status_token_sha256, status_token_expires_at,
  customer_price_cents, quote_currency, quote_subtotal_cents, quote_discount_cents,
  quote_shipping_cents, quote_tax_cents, quote_vat_cents, quote_additional_fee_cents,
  quote_fulfillment_fee_cents, quote_digitization_cents, quote_total_cents,
  quote_cost_facts_complete, quote_created_at, quote_expires_at, provider_external_id,
  stripe_session_id, classification, status, stripe_payment_intent_id, stripe_paid_cents,
  stripe_livemode, stripe_event_id, stripe_net_revenue_cents
) values (
  'fcf50000-0000-4000-8000-000000000003', 'fcf50000-0000-4000-8000-000000000001',
  'fcf50000-0000-4000-8000-000000000001', 'fcf50000-0000-4000-8000-000000000002', 1, 1,
  '880901', '880902', 'capture-variant', '880902', repeat('a', 64), repeat('b', 64),
  'Private Shirt Marker', 'Blue / M', 'private-buyer@example.test',
  '{"line1":"77 Secret Lane","city":"CaptureTown"}', repeat('c', 64), repeat('d', 64),
  now() + interval '1 day', 3500, 'USD', 3500, 0, 0, 0, 0, 0, 0, 0, 3500, true,
  now(), now() + interval '1 day', repeat('e', 32), 'cs_capture_apparel_0001', 'apparel',
  'paid_waiting_net', 'pi_capture_apparel_0001', 3500, false, 'evt_capture_apparel_0001', 2600
);
select is((select facts->>'amount_cents' from finance.capture_sources
  where source_kind = 'apparel_order' and source_reference = 'fcf50000-0000-4000-8000-000000000003'
    and change_kind = 'apparel_order_paid'), '3500',
  'apparel paid cents are captured as the actual charged amount string');
select is((select facts->>'net_amount_cents' from finance.capture_sources
  where source_kind = 'apparel_order' and source_reference = 'fcf50000-0000-4000-8000-000000000003'
    and change_kind = 'apparel_order_paid'), '2600',
  'apparel net evidence stays a distinct optional component');
select ok(not exists (select 1 from finance.capture_sources
  where source_kind = 'apparel_order' and source_reference = 'fcf50000-0000-4000-8000-000000000003'
    and (facts::text like '%private-buyer@example.test%'
      or facts::text like '%77 Secret Lane%'
      or facts::text like '%Private Shirt Marker%')),
  'apparel guest email, address, and item title are excluded from facts');
update private.printful_apparel_orders set status = 'refund_pending'
where id = 'fcf50000-0000-4000-8000-000000000003';
select is((select count(*) from finance.capture_sources where source_kind = 'apparel_order'
  and source_reference = 'fcf50000-0000-4000-8000-000000000003'
  and change_kind = 'apparel_order_status_changed'), 1::bigint,
  'apparel refund status changes are captured as source observations');
delete from private.printful_apparel_orders where id = 'fcf50000-0000-4000-8000-000000000003';
select is((select count(*) from finance.capture_sources where source_kind = 'apparel_order'
  and source_reference = 'fcf50000-0000-4000-8000-000000000003'
  and change_kind = 'apparel_order_deleted'), 1::bigint,
  'apparel order deletion captures bounded old payment facts');

-- More than 200 claims and matching exception children are captured as individually bounded
-- facts. The attempt retains only count/digest and never packs IDs into one audit payload.
create temporary table finance_capture_test_claim_ids (
  commission_id uuid primary key
) on commit drop;
with inserted as (
  insert into public.commissions (
    id, affiliate_id, kind, description, base_cents, rate, amount_cents, status, available_at
  )
  select gen_random_uuid(), 'fcf00000-0000-4000-8000-000000000003', 'sale',
    'Synthetic bounded payout batch', 1000, '5%', 50, 'pending', now()
  from generate_series(1, 205)
  returning id
)
insert into finance_capture_test_claim_ids(commission_id)
select id from inserted;
insert into private.affiliate_payout_attempts (id, affiliate_id, amount_cents, commission_count)
values ('fcf41000-0000-4000-8000-000000000003', 'fcf00000-0000-4000-8000-000000000003', 10250, 205);
insert into private.affiliate_payout_claims (commission_id, attempt_id)
select commission_id, 'fcf41000-0000-4000-8000-000000000003'
from finance_capture_test_claim_ids;
update private.affiliate_payout_attempts
set status = 'paid',
    stripe_transfer_id = 'tr_capture_batch_0001',
    finished_at = clock_timestamp(),
    exception_commission_ids = array(
      select commission_id from finance_capture_test_claim_ids order by commission_id
    )
where id = 'fcf41000-0000-4000-8000-000000000003';
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_claim'
  and change_kind = 'payout_claim_added'
  and facts->>'attempt_id' = 'fcf41000-0000-4000-8000-000000000003'),
  205::bigint, 'all 205 payout claim memberships are independently captured');
select is((select facts->>'rate_text' from finance.capture_sources s
  join finance_capture_test_claim_ids c on c.commission_id::text = s.source_reference
  where s.source_kind = 'commission' and s.change_kind = 'commission_created' limit 1),
  '5%', 'known native percentage rate format remains available as source evidence');
select is((select count(*) from finance.capture_sources where source_kind = 'affiliate_payout_claim'
  and change_kind = 'payout_claim_exception'
  and facts->>'attempt_id' = 'fcf41000-0000-4000-8000-000000000003'),
  205::bigint, 'all 205 payout exceptions are independently captured');
select ok((select facts->>'exception_count' = '205'
    and facts->>'exception_digest' ~ '^[a-f0-9]{64}$'
    and not (facts ? 'commission_ids')
    and not (facts ? 'exception_commission_ids')
  from finance.capture_sources where source_kind = 'affiliate_payout_attempt'
    and source_reference = 'fcf41000-0000-4000-8000-000000000003'
    and change_kind = 'payout_attempt_completed'),
  'attempt payload summarizes exceptional IDs with count and digest only');
select is((select count(*) from finance.capture_jobs j join finance.capture_sources s
  on s.id = j.capture_source_id where s.source_kind = 'affiliate_payout_claim'
    and s.change_kind in ('payout_claim_added','payout_claim_exception')
    and s.facts->>'attempt_id' = 'fcf41000-0000-4000-8000-000000000003'
    and j.status = 'pending'), 410::bigint,
  'large claim and exception batches enqueue every bounded job without payload-size abort');
select ok(not exists (select 1 from finance.capture_sources s
  cross join lateral jsonb_each(s.facts) as item(key, value)
  where s.source_kind in ('affiliate_payout_claim','affiliate_payout_attempt')
    and s.facts->>'attempt_id' = 'fcf41000-0000-4000-8000-000000000003'
    and jsonb_typeof(item.value) in ('array','object')),
  'large attempt, claim, and exception facts contain no nested ID arrays or objects');
select ok(not exists (select 1 from finance.capture_sources s
  where s.source_kind in ('affiliate_payout_claim','affiliate_payout_attempt')
    and s.facts->>'attempt_id' = 'fcf41000-0000-4000-8000-000000000003'
    and pg_column_size(s.facts) >= 8192),
  'each large payout fact stays below the audit payload bound');

-- A source/job failure propagates through the source statement, rolling back all three writes.
create function public.finance_capture_test_reject_job()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'forced finance capture test failure' using errcode = 'P0001';
end;
$$;
create trigger finance_capture_test_reject_job
after insert on finance.capture_jobs
for each row execute function public.finance_capture_test_reject_job();
select throws_ok($$insert into public.purchases (
    id, member_id, item_title, amount_cents, fee_cents, currency, stripe_session_id, kind
  ) values (
    'fcf10000-0000-4000-8000-000000000099', 'fcf00000-0000-4000-8000-000000000002',
    'Atomic failure fixture', 1000, 100, 'usd', 'cs_capture_atomic_0099', 'membership'
  )$$,
  'P0001', 'forced finance capture test failure',
  'a durable job failure aborts the source write instead of being swallowed');
drop trigger finance_capture_test_reject_job on finance.capture_jobs;
drop function public.finance_capture_test_reject_job();
select is((select count(*) from public.purchases where id = 'fcf10000-0000-4000-8000-000000000099'),
  0::bigint, 'failed source insert is rolled back');
select is((select count(*) from finance.capture_sources where source_kind = 'purchase'
  and source_reference = 'fcf10000-0000-4000-8000-000000000099'),
  0::bigint, 'failed capture source insert is rolled back with the purchase');
select is((select count(*) from finance.capture_jobs j join finance.capture_sources s
  on s.id = j.capture_source_id where s.source_reference = 'fcf10000-0000-4000-8000-000000000099'),
  0::bigint, 'failed durable job insert leaves no orphan job');

-- No trigger-side operation is acknowledged or materialized while paused.
select ok((select bool_and(j.status = 'pending' and j.event_id is null and j.transaction_id is null)
  from finance.capture_jobs j), 'paused source jobs remain unclaimed and unmaterialized');
select is((select count(*) from finance.cash_movement_registry), 0::bigint,
  'source triggers alone do not create duplicate cash movements');
select ok(not has_function_privilege('service_role',
  'finance.enqueue_capture_source(text,text,text,timestamp with time zone,jsonb)', 'execute'),
  'application service_role cannot call the trigger-only enqueue helper');
select ok(not exists (
  select 1 from finance.capture_sources s
  cross join lateral jsonb_each(s.facts) as item(key, value)
  where jsonb_typeof(item.value) in ('array','object')
), 'all captured source facts are flat allowlisted objects');
select ok(not exists (select 1 from finance.capture_sources
  where pg_column_size(facts) >= 8192), 'every captured source fact remains below 8 KiB');
select ok(not exists (select 1 from finance.capture_sources
  where facts::text like '%Private Buyer Marker%'
     or facts::text like '%capture-buyer@example.test%'
     or facts::text like '%77 Secret Lane%'
     or facts::text like '%CaptureTown%'
     or facts::text like '%Private program title marker%'
     or facts::text like '%Private program description marker%'),
  'source facts exclude profile, address, and program title/description data');

select * from finish();
rollback;
