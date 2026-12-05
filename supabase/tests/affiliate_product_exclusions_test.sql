begin;
select plan(43);

insert into auth.users (id, email, raw_user_meta_data) values
  ('e0000000-0000-4000-8000-000000000001', 'affiliate-admin@example.test', '{"display_name":"Affiliate Admin"}'),
  ('e0000000-0000-4000-8000-000000000002', 'affiliate-partner@example.test', '{"display_name":"Affiliate Partner"}'),
  ('e0000000-0000-4000-8000-000000000003', 'affiliate-other@example.test', '{"display_name":"Other Affiliate"}'),
  ('e0000000-0000-4000-8000-000000000004', 'affiliate-buyer@example.test', '{"display_name":"Synthetic Buyer"}');
update public.profiles
set role = 'admin'
where id = 'e0000000-0000-4000-8000-000000000001';
insert into public.affiliates (user_id, code, status) values
  ('e0000000-0000-4000-8000-000000000002', 'affpartner', 'approved'),
  ('e0000000-0000-4000-8000-000000000003', 'affother', 'approved');

insert into private.printful_catalog_products (
  id, store_id, external_product_id, provider_name, last_seen_revision
) values
  ('e1000000-0000-4000-8000-000000000001', '19050731', '880001', 'Synthetic apparel', 1),
  ('e1000000-0000-4000-8000-000000000002', '19050731', '880002', 'Synthetic accessory', 1);

-- These historical manual intents predate their later Printful mappings. Their
-- real provider order snapshots, inserted below, fence apparel by exact session.
insert into public.armory_checkout_intents (
  id, item_id, member_id, item_title, item_kind, item_category, price_cents,
  fee_cents, stripe_session_id, status
) values
  ('e4000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001',
   'e0000000-0000-4000-8000-000000000004', 'Synthetic Gear', 'product', 'gear', 3000,
   300, 'cs_affiliate_gear_000001', 'paid'),
  ('e4000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000002',
   'e0000000-0000-4000-8000-000000000004', 'Misclassified Tee', 'product', 'accessories', 3000,
   300, 'cs_affiliate_apparel_0002', 'paid'),
  ('e4000000-0000-4000-8000-000000000003', 'e5000000-0000-4000-8000-000000000003',
   'e0000000-0000-4000-8000-000000000004', 'Synthetic Gym Bag', 'product', 'accessories', 3000,
   300, 'cs_affiliate_accessory_0003', 'paid'),
  ('e4000000-0000-4000-8000-000000000004', 'e5000000-0000-4000-8000-000000000004',
   'e0000000-0000-4000-8000-000000000004', 'Synthetic Ebook', 'paid', 'ebook', 3000,
   300, 'cs_affiliate_ebook_000004', 'paid'),
  ('e4000000-0000-4000-8000-000000000005', 'e5000000-0000-4000-8000-000000000005',
   'e0000000-0000-4000-8000-000000000004', 'Mismatched Snapshot', 'paid', 'ebook', 3000,
   300, 'cs_affiliate_expected_0005', 'paid');

insert into public.armory_checkout_intents (
  id, item_id, member_id, item_title, item_kind, item_category, price_cents, fee_cents
) values (
  'e4000000-0000-4000-8000-000000000006', 'e5000000-0000-4000-8000-000000000006',
  'e0000000-0000-4000-8000-000000000004', 'Pending manual ebook', 'paid', 'ebook', 3000, 300
);
select lives_ok(
  $$update public.armory_checkout_intents
    set stripe_session_id = 'cs_first_bind_synthetic_006'
    where id = 'e4000000-0000-4000-8000-000000000006'$$,
  'the original pending intent can bind its first Stripe session'
);
select throws_ok(
  $$update public.armory_checkout_intents
    set stripe_session_id = 'cs_rebound_synthetic_006'
    where id = 'e4000000-0000-4000-8000-000000000006'$$,
  '23514', null, 'a bound Stripe session cannot be replaced'
);

select is(
  (select affiliate_product_eligibility from public.armory_checkout_intents
   where id = 'e4000000-0000-4000-8000-000000000001'),
  'excluded_gear', 'the frozen Gear category is excluded'
);
select is(
  (select affiliate_product_eligibility from public.armory_checkout_intents
   where id = 'e4000000-0000-4000-8000-000000000002'),
  'eligible', 'the manual intent keeps its original snapshot before later Printful order proof'
);
select is(
  (select affiliate_product_eligibility from public.armory_checkout_intents
   where id = 'e4000000-0000-4000-8000-000000000003'),
  'eligible', 'an explicitly classified accessory remains eligible'
);
select is(
  (select affiliate_product_eligibility from public.armory_checkout_intents
   where id = 'e4000000-0000-4000-8000-000000000004'),
  'eligible', 'an ebook remains eligible'
);

-- This manual checkout predates the provider source binding. The later private
-- order proof is tied to its exact Stripe session and is the apparel fence.
insert into private.printful_managed_items (item_id, product_id) values
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001'),
  ('e2000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000002');
insert into private.printful_apparel_products (
  product_id, item_id, classification, accessory_type, enabled, approval_version
) values
  ('e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', 'apparel', null, false, 1),
  ('e1000000-0000-4000-8000-000000000002', 'e2000000-0000-4000-8000-000000000002', 'accessory', 'gym_bag', false, 1);
insert into private.printful_catalog_variants (
  id, store_id, product_id, external_variant_id, provider_name, synced,
  configuration_fingerprint, configuration_complete, last_seen_revision
) values (
  'e3000000-0000-4000-8000-000000000001', '19050731',
  'e1000000-0000-4000-8000-000000000002', '880003', 'Synthetic accessory variant',
  true, repeat('a', 64), true, 1
);
select is(
  (select affiliate_product_eligibility from public.armory_checkout_intents
   where id = 'e4000000-0000-4000-8000-000000000002'),
  'eligible', 'later provider registration cannot rewrite the earlier intent stamp'
);

insert into private.printful_apparel_orders (
  id, product_id, item_id, variant_id, approval_version, catalog_revision,
  external_product_id, sync_variant_id, provider_external_variant_id,
  catalog_variant_id, configuration_fingerprint, design_identity_fingerprint,
  item_title, variant_label, guest_email, quoted_address, quote_address_sha256,
  status_token_sha256, status_token_expires_at, customer_price_cents,
  quote_currency, quote_subtotal_cents, quote_discount_cents, quote_shipping_cents,
  quote_tax_cents, quote_vat_cents, quote_additional_fee_cents,
  quote_fulfillment_fee_cents, quote_digitization_cents, quote_total_cents,
  quote_cost_facts_complete, quote_created_at, quote_expires_at,
  provider_external_id, stripe_session_id, classification
) values (
  'e6000000-0000-4000-8000-000000000001',
  'e1000000-0000-4000-8000-000000000002',
  'e2000000-0000-4000-8000-000000000002',
  'e3000000-0000-4000-8000-000000000001', 1, 1,
  '880002', '880003', 'synthetic-variant', '880003', repeat('a', 64), repeat('b', 64),
  'Historical apparel order', 'Blue / M', 'buyer@example.test', '{"city":"Testville"}',
  repeat('c', 64), repeat('d', 64), now() + interval '1 day', 3000, 'USD',
  3000, 0, 0, 0, 0, 0, 0, 0, 3000, true, now(), now() + interval '1 day',
  repeat('e', 32), 'cs_affiliate_printful_order_0006', 'apparel'
), (
  'e6000000-0000-4000-8000-000000000002',
  'e1000000-0000-4000-8000-000000000002',
  'e2000000-0000-4000-8000-000000000002',
  'e3000000-0000-4000-8000-000000000001', 1, 1,
  '880002', '880003', 'synthetic-variant', '880003', repeat('a', 64), repeat('b', 64),
  'Historical apparel order for manual snapshot', 'Blue / M', 'buyer@example.test', '{"city":"Testville"}',
  repeat('f', 64), repeat('1', 64), now() + interval '1 day', 3000, 'USD',
  3000, 0, 0, 0, 0, 0, 0, 0, 3000, true, now(), now() + interval '1 day',
  repeat('2', 32), 'cs_affiliate_apparel_0002', 'apparel'
);

insert into public.purchases (
  id, member_id, item_title, amount_cents, fee_cents, stripe_session_id,
  checkout_intent_id, item_category, kind
) values
  ('e7000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000004',
   'Synthetic Gear', 3000, 300, 'cs_affiliate_gear_000001',
   'e4000000-0000-4000-8000-000000000001', 'gear', 'item'),
  ('e7000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000004',
   'Misclassified Tee', 3000, 300, 'cs_affiliate_apparel_0002',
   'e4000000-0000-4000-8000-000000000002', 'accessories', 'item'),
  ('e7000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000004',
   'Synthetic Gym Bag', 3000, 300, 'cs_affiliate_accessory_0003',
   'e4000000-0000-4000-8000-000000000003', 'accessories', 'item'),
  ('e7000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-000000000004',
   'Synthetic Ebook', 3000, 300, 'cs_affiliate_ebook_000004',
   'e4000000-0000-4000-8000-000000000004', 'ebook', 'item'),
  ('e7000000-0000-4000-8000-000000000005', 'e0000000-0000-4000-8000-000000000004',
   'Mismatched Snapshot', 3000, 300, 'cs_affiliate_wrong_session_0005',
   'e4000000-0000-4000-8000-000000000005', 'ebook', 'item'),
  ('e7000000-0000-4000-8000-000000000006', 'e0000000-0000-4000-8000-000000000004',
   'Legacy physical sale', 3000, 300, 'cs_affiliate_legacy_000006', null, 'accessories', 'item'),
  ('e7000000-0000-4000-8000-000000000007', 'e0000000-0000-4000-8000-000000000004',
   'Synthetic membership', 3000, 300, 'cs_affiliate_membership_0007', null, null, 'membership'),
  ('e7000000-0000-4000-8000-000000000008', 'e0000000-0000-4000-8000-000000000004',
   'Membership with product conflict', 3000, 300, 'cs_affiliate_membership_conflict_0008', null, 'gear', 'membership'),
  ('e7000000-0000-4000-8000-000000000009', 'e0000000-0000-4000-8000-000000000004',
   'Printful order conflict', 3000, 300, 'cs_affiliate_printful_order_0006', null, null, 'membership'),
  ('e7000000-0000-4000-8000-000000000010', 'e0000000-0000-4000-8000-000000000004',
   'Membership with unrelated session', 3000, 300, 'cs_affiliate_unrelated_session_0010', null, null, 'membership');

select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000001'),
  'excluded_gear', 'the Gear purchase is ineligible');
select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000002'),
  'excluded_apparel', 'the apparel snapshot remains excluded under a wrong category');
select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000003'),
  'eligible', 'the accessory purchase remains eligible');
select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000004'),
  'eligible', 'the ebook purchase remains eligible');
select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000005'),
  'unknown', 'a mismatched Stripe session is held for review');
select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000006'),
  'unknown', 'a legacy physical purchase without a bound snapshot is held');
select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000007'),
  'eligible', 'a distinct membership purchase preserves existing eligibility');
select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000008'),
  'unknown', 'a membership purchase with a product category conflict is held');
select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000009'),
  'excluded_apparel', 'an exact private Printful order session fences apparel first');
select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000010'),
  'eligible', 'a different Stripe session does not inherit the Printful apparel exclusion');

insert into public.commissions (
  id, affiliate_id, kind, purchase_id, referred_user_id, description,
  base_cents, rate, amount_cents, available_at
) values
  ('e8000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002',
   'sale', 'e7000000-0000-4000-8000-000000000001', null, 'Gear sale', 3000, '10%', 300, now() - interval '1 day'),
  ('e8000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002',
   'signup', 'e7000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000004', 'Gear first-purchase bonus', 0, '$5 flat', 500, now() - interval '1 day'),
  ('e8000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000002',
   'sale', 'e7000000-0000-4000-8000-000000000002', null, 'Apparel sale', 3000, '10%', 300, now() - interval '1 day'),
  ('e8000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-000000000002',
   'sale', 'e7000000-0000-4000-8000-000000000003', null, 'Accessory sale', 3000, '10%', 300, now() - interval '1 day'),
  ('e8000000-0000-4000-8000-000000000005', 'e0000000-0000-4000-8000-000000000002',
   'sale', 'e7000000-0000-4000-8000-000000000004', null, 'Ebook sale', 3000, '10%', 300, now() - interval '1 day'),
  ('e8000000-0000-4000-8000-000000000006', 'e0000000-0000-4000-8000-000000000002',
   'sale', 'e7000000-0000-4000-8000-000000000005', null, 'Mismatched sale', 3000, '10%', 300, now() - interval '1 day'),
  ('e8000000-0000-4000-8000-000000000007', 'e0000000-0000-4000-8000-000000000002',
   'sale', 'e7000000-0000-4000-8000-000000000006', null, 'Legacy sale', 3000, '10%', 300, now() - interval '1 day'),
  ('e8000000-0000-4000-8000-000000000008', 'e0000000-0000-4000-8000-000000000002',
   'sale', 'e7000000-0000-4000-8000-000000000007', null, 'Membership sale', 3000, '10%', 300, now() - interval '1 day'),
  ('e8000000-0000-4000-8000-000000000009', 'e0000000-0000-4000-8000-000000000002',
   'sale', 'e7000000-0000-4000-8000-000000000008', null, 'Membership conflict', 3000, '10%', 300, now() - interval '1 day'),
  ('e8000000-0000-4000-8000-000000000010', 'e0000000-0000-4000-8000-000000000002',
   'sale', 'e7000000-0000-4000-8000-000000000009', null, 'Printful session conflict', 3000, '10%', 300, now() - interval '1 day');

select throws_ok(
  $$update public.commissions set status = 'paid'
    where id = 'e8000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'a Gear sale cannot be marked paid directly'
);
select throws_ok(
  $$update public.commissions set status = 'paid'
    where id = 'e8000000-0000-4000-8000-000000000002'$$,
  '23514', null, 'a Gear purchase signup bonus cannot be marked paid directly'
);
select throws_ok(
  $$insert into public.commissions (
      affiliate_id, kind, purchase_id, description, base_cents, rate,
      amount_cents, available_at, status
    ) values (
      'e0000000-0000-4000-8000-000000000002', 'sale',
      'e7000000-0000-4000-8000-000000000001', 'Direct paid Gear insert',
      3000, '10%', 300, now(), 'paid'
    )$$,
  '23514', null, 'a Gear commission cannot be inserted as already paid'
);
select lives_ok(
  $$update public.commissions set status = 'paid'
    where id = 'e8000000-0000-4000-8000-000000000004'$$,
  'an eligible accessory commission can pass the database payout guard'
);
select lives_ok(
  $$update public.commissions set status = 'paid'
    where id = 'e8000000-0000-4000-8000-000000000008'$$,
  'a distinct membership commission can pass the database payout guard'
);
select lives_ok(
  $$update public.commissions set status = 'paid'
    where id = 'e8000000-0000-4000-8000-000000000005'$$,
  'an eligible ebook commission can pass the database payout guard'
);
select throws_ok(
  $$update public.armory_checkout_intents set item_category = 'accessories'
    where id = 'e4000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'a Gear checkout category cannot be relabeled'
);
select is(
  (select affiliate_product_eligibility from public.armory_checkout_intents
   where id = 'e4000000-0000-4000-8000-000000000001'),
  'excluded_gear', 'a failed category relabel preserves the original Gear exclusion'
);
select throws_ok(
  $$update public.armory_checkout_intents set item_id = 'e2000000-0000-4000-8000-000000000001'
    where id = 'e4000000-0000-4000-8000-000000000004'$$,
  '23514', null, 'an eligible intent cannot be rebound to a managed apparel item'
);
select throws_ok(
  $$update public.armory_checkout_intents set affiliate_product_eligibility = 'eligible'
    where id = 'e4000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'the eligibility proof itself cannot be edited'
);
select throws_ok(
  $$update public.purchases set kind = 'membership'
    where id = 'e7000000-0000-4000-8000-000000000003'$$,
  '23514', null, 'a physical purchase cannot be relabeled as membership'
);
select throws_ok(
  $$update public.purchases set stripe_session_id = 'cs_attacker_rebound_001'
    where id = 'e7000000-0000-4000-8000-000000000003'$$,
  '23514', null, 'the purchase session binding cannot be changed'
);
select is(
  (select status::text from public.commissions
   where id = 'e8000000-0000-4000-8000-000000000005'),
  'paid', 'a paid historical commission remains paid after attempted proof changes'
);
select throws_ok(
  $$update public.commissions set status = 'pending'
    where id = 'e8000000-0000-4000-8000-000000000005'$$,
  '23514', null, 'paid affiliate history cannot be reversed'
);
select throws_ok(
  $$update public.commissions set purchase_id = 'e7000000-0000-4000-8000-000000000001'
    where id = 'e8000000-0000-4000-8000-000000000005'$$,
  '23514', null, 'paid affiliate history cannot be rebound to Gear without a status edit'
);
select throws_ok(
  $$update public.commissions set purchase_id = 'e7000000-0000-4000-8000-000000000001', status = 'paid'
    where id = 'e8000000-0000-4000-8000-000000000005'$$,
  '23514', null, 'paid affiliate history cannot be rebound to Gear with an explicit status edit'
);
select throws_ok(
  $$update public.commissions set amount_cents = amount_cents + 1
    where id = 'e8000000-0000-4000-8000-000000000005'$$,
  '23514', null, 'the paid commission financial snapshot cannot be altered'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"e0000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::integer from public.affiliate_commission_eligibility(array[
    'e8000000-0000-4000-8000-000000000001'::uuid,
    'e8000000-0000-4000-8000-000000000003'::uuid,
    'e8000000-0000-4000-8000-000000000004'::uuid
  ])),
  3, 'the affiliate can verify only their requested commission rows'
);
select is(
  (select eligibility from public.affiliate_commission_eligibility(array[
    'e8000000-0000-4000-8000-000000000004'::uuid
  ])),
  'eligible', 'the affiliate sees the accessory eligibility result'
);
select ok(
  not has_function_privilege('authenticated', 'public.affiliate_purchase_eligibility(uuid)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.affiliate_purchase_eligibility(uuid)', 'EXECUTE'),
  'purchase eligibility is available only to the service role'
);
select throws_ok(
  $$select * from public.affiliate_commission_eligibility(array[
    'e8000000-0000-4000-8000-000000000001'::uuid,
    'e8000000-0000-4000-8000-000000000001'::uuid
  ])$$,
  '22023', null, 'duplicate commission IDs make the batch incomplete'
);
select throws_ok(
  $$select * from public.affiliate_commission_eligibility(array_fill(
    'e8000000-0000-4000-8000-000000000001'::uuid, array[1001]
  ))$$,
  '22023', null, 'oversized commission batches are rejected'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e0000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(
  (select count(*)::integer from public.affiliate_commission_eligibility(array[
    'e8000000-0000-4000-8000-000000000001'::uuid
  ])),
  0, 'another affiliate cannot inspect commission eligibility'
);
reset role;

select lives_ok(
  $$delete from public.profiles where id = 'e0000000-0000-4000-8000-000000000004'$$,
  'real profile deletion may anonymize linked checkout and purchase snapshots'
);
select is(
  (select member_id from public.armory_checkout_intents
   where id = 'e4000000-0000-4000-8000-000000000001'),
  null::uuid, 'the deleted buyer is removed from the immutable intent snapshot'
);
select is(private.affiliate_purchase_eligibility('e7000000-0000-4000-8000-000000000003'),
  'eligible', 'the matching anonymized purchase and intent remain verifiable');

select * from finish();
rollback;
