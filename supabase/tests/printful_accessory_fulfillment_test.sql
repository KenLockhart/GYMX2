begin;
select plan(42);

insert into private.printful_apparel_sales_state (
  singleton, mode, sales_enabled, fulfillment_enabled, refund_policy
) values (true, 'legacy_manual', false, false, null)
on conflict (singleton) do update set
  mode = excluded.mode,
  sales_enabled = excluded.sales_enabled,
  fulfillment_enabled = excluded.fulfillment_enabled,
  refund_policy = excluded.refund_policy;

select is(
  (select sales_enabled::text || ':' || fulfillment_enabled::text
   from private.printful_apparel_sales_state where singleton),
  'false:false',
  'accessory release leaves both purchase gates paused'
);
select ok(
  not has_function_privilege('anon', 'public.set_printful_accessory_product_approval(uuid,uuid,text,boolean,boolean)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.get_printful_accessory_admin_approvals()', 'EXECUTE')
  and has_function_privilege('service_role', 'public.get_printful_accessory_admin_approvals()', 'EXECUTE'),
  'accessory approval controls remain private to the server'
);
insert into auth.users (
  id, aud, role, email, email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data
) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated',
   'accessory-admin@example.test', now(), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"display_name":"Synthetic Accessory Admin"}'::jsonb),
  ('44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated',
   'accessory-member@example.test', now(), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"display_name":"Synthetic Member"}'::jsonb);
insert into public.profiles (id, role, display_name) values
  ('11111111-1111-4111-8111-111111111111', 'admin', 'Synthetic Accessory Admin'),
  ('44444444-4444-4444-8444-444444444444', 'member', 'Synthetic Member')
on conflict (id) do update set role = excluded.role, display_name = excluded.display_name;

select throws_ok(
  $$select public.set_printful_accessory_product_approval(
    '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111111', 'unknown', true, true)$$,
  '22023', 'Unsupported gear type', 'unknown gear type is rejected'
);
select throws_ok(
  $$select public.set_printful_accessory_product_approval(
    '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111111', 'hydration_bottle', true, null)$$,
  'P0001', 'Gear classification attestation is required', 'null attestation fails closed'
);
select throws_ok(
  $$select public.set_printful_accessory_product_approval(
    '22222222-2222-4222-8222-222222222201', '44444444-4444-4444-8444-444444444444', 'hydration_bottle', true, true)$$,
  '42501', 'Admin required', 'member cannot approve accessories'
);
select throws_ok(
  $$select public.set_printful_accessory_product_approval(
    '99999999-9999-4999-8999-999999999999', '11111111-1111-4111-8111-111111111111', 'stickers', true, true)$$,
  'P0001', 'Product not staged', 'ordinary Armory merchandise cannot enter the Printful approval path'
);

insert into private.printful_catalog_sync_state (
  singleton, revision, last_product_count, last_page_count,
  last_read_started_at, last_read_completed_at, last_observed_at
) values (
  true, 1, 5, 1, now() - interval '1 minute', now(), now()
)
on conflict (singleton) do update set
  revision = excluded.revision,
  last_product_count = excluded.last_product_count,
  last_page_count = excluded.last_page_count,
  last_read_started_at = excluded.last_read_started_at,
  last_read_completed_at = excluded.last_read_completed_at,
  last_observed_at = excluded.last_observed_at;
create temporary table accessory_qa_refs (
  product_index integer primary key,
  product_id uuid not null,
  accessory_type text not null,
  provider_name text not null,
  item_id uuid,
  expected_variant_count integer not null,
  expected_price_cents integer
) on commit drop;
insert into accessory_qa_refs (product_index, product_id, accessory_type, provider_name, expected_variant_count) values
  (1, '22222222-2222-4222-8222-222222222201', 'hydration_bottle', 'Synthetic Hydration Bottle', 2),
  (2, '22222222-2222-4222-8222-222222222202', 'drawstring_bag', 'Synthetic Drawstring Bag', 1),
  (3, '22222222-2222-4222-8222-222222222203', 'gym_bag', 'Synthetic Gym Bag', 1),
  (4, '22222222-2222-4222-8222-222222222204', 'yoga_mat', 'Synthetic Yoga Mat', 1),
  (5, '22222222-2222-4222-8222-222222222205', 'stickers', 'Synthetic Crest Stickers', 4);
insert into private.printful_catalog_products (
  id, store_id, external_product_id, provider_name, ignored,
  observed_variant_count, synced_variant_count, last_seen_revision
)
select product_id, '19050731', (492660000 + product_index)::text, provider_name, false,
  expected_variant_count, expected_variant_count, 1
from accessory_qa_refs;

create function pg_temp.seed_accessory_variant(
  target_variant_id uuid, target_product_id uuid, target_external_variant_id text,
  target_provider_name text, target_color text, target_size text,
  target_available boolean, target_status text, target_cost_min integer, target_cost_max integer,
  target_fingerprint text, target_placements text[], target_options text[]
) returns void language sql as $$
  insert into private.printful_catalog_variants (
    id, store_id, product_id, external_variant_id, provider_external_id, catalog_variant_id,
    provider_name, color, size, synced, ignored, availability_status, available,
    configuration_fingerprint, configuration_complete, placement_types, option_names,
    production_cost_min_cents, production_cost_max_cents, production_cost_currency,
    production_cost_source, production_cost_raw_price, production_cost_observed_at,
    production_cost_configuration_fingerprint, production_cost_evidence_sha256,
    production_cost_reviewed_by, last_seen_revision
  ) values (
    target_variant_id, '19050731', target_product_id, target_external_variant_id,
    'synthetic-sync-' || target_external_variant_id, ('78500' || right(target_external_variant_id, 4)),
    target_provider_name, target_color, target_size, true, false, target_status, target_available,
    target_fingerprint, true, target_placements, target_options,
    target_cost_min, target_cost_max, 'USD', 'admin-reviewed-printful-ui', '$18.00', now() - interval '1 minute',
    target_fingerprint, repeat('c', 64), '11111111-1111-4111-8111-111111111111', 1
  )
$$;

select pg_temp.seed_accessory_variant(
  '33333333-3333-4333-8333-333333333301', '22222222-2222-4222-8222-222222222201', '5635891001',
  'Charcoal / 25 oz', 'Charcoal', '25 oz', true, 'active', 1200, 1200, repeat('a', 64), array['default'], array['license_type']);
select pg_temp.seed_accessory_variant(
  '33333333-3333-4333-8333-333333333302', '22222222-2222-4222-8222-222222222201', '5635891002',
  'Black / 25 oz', 'Black', '25 oz', true, 'active', 1300, 1300, repeat('b', 64), array['default'], array['license_type']);
select pg_temp.seed_accessory_variant(
  '33333333-3333-4333-8333-333333333303', '22222222-2222-4222-8222-222222222202', '5635891003',
  'White / 15″ × 17″', 'White', '15″ × 17″', true, 'active', 1100, 1100, repeat('d', 64), array['default'], array['license_type','stitch_color']);
select pg_temp.seed_accessory_variant(
  '33333333-3333-4333-8333-333333333304', '22222222-2222-4222-8222-222222222203', '5635891004',
  'White / One size', 'White', 'One size', true, 'active', 1800, 1800, repeat('e', 64),
  array['back','bottom','default','pocket','side_left','side_right'], array['license_type','stitch_color']);
select pg_temp.seed_accessory_variant(
  '33333333-3333-4333-8333-333333333305', '22222222-2222-4222-8222-222222222204', '5635891005',
  'White / 24″ × 68″', 'White', '24″ × 68″', true, 'active', 1500, 1500, repeat('f', 64), array['default'], array['license_type']);
select pg_temp.seed_accessory_variant(
  '33333333-3333-4333-8333-333333333306', '22222222-2222-4222-8222-222222222205', '5635891006',
  'White / 3″ × 3″', 'White', '3″ × 3″', true, 'active', 500, 500, repeat('1', 64), array['default'], array['custom_border_color','license_type']);
select pg_temp.seed_accessory_variant(
  '33333333-3333-4333-8333-333333333307', '22222222-2222-4222-8222-222222222205', '5635891007',
  'White / 4″ × 4″', 'White', '4″ × 4″', true, 'active', 700, 700, repeat('2', 64), array['default'], array['custom_border_color','license_type']);
select pg_temp.seed_accessory_variant(
  '33333333-3333-4333-8333-333333333308', '22222222-2222-4222-8222-222222222205', '5635891008',
  'White / 5.5″ × 5.5″', 'White', '5.5″ × 5.5″', true, 'active', 900, 900, repeat('3', 64), array['default'], array['custom_border_color','license_type']);
select pg_temp.seed_accessory_variant(
  '33333333-3333-4333-8333-333333333309', '22222222-2222-4222-8222-222222222205', '5635891009',
  'White / 6″ × 6″', 'White', '6″ × 6″', false, 'temporary_out_of_stock', 1200, 1400, repeat('4', 64), array['default'], array['custom_border_color','license_type']);

do $$
declare
  row accessory_qa_refs%rowtype;
  new_item uuid;
  current_price integer;
begin
  for row in select * from accessory_qa_refs order by product_index loop
    new_item := public.import_printful_armory_preview(row.product_id, '11111111-1111-4111-8111-111111111111');
    select price_cents into current_price from private.printful_armory_drafts where item_id = new_item;
    if not public.update_printful_armory_preview(
      new_item, '11111111-1111-4111-8111-111111111111', row.provider_name,
      'Synthetic accessory fixture ' || row.product_index,
      '11111111-1111-4111-8111-111111111111/accessory-' || row.product_index || '.webp',
      current_price, 0, true, 'everyone'
    ) then raise exception 'Synthetic preview curation failed'; end if;
    perform public.publish_printful_armory_preview(new_item, '11111111-1111-4111-8111-111111111111');
    if row.product_index = 5 then
      update private.printful_catalog_variants set
        production_cost_min_cents = 1000, production_cost_max_cents = 1200
      where id = '33333333-3333-4333-8333-333333333308';
    end if;
    perform public.set_printful_accessory_product_approval(
      row.product_id, '11111111-1111-4111-8111-111111111111', row.accessory_type, true, true
    );
    update accessory_qa_refs set item_id = new_item, expected_price_cents = current_price
      where product_id = row.product_id;
  end loop;
end $$;

select is((select count(*)::integer from private.printful_apparel_products where classification = 'accessory' and enabled), 5,
  'all five products require an explicit accessory approval');
select is((select array_agg(accessory_type order by accessory_type)
  from public.get_printful_accessory_admin_approvals()),
  array['drawstring_bag','gym_bag','hydration_bottle','stickers','yoga_mat']::text[],
  'the admin snapshot returns only the five supported accessory types');
select is((select count(*)::integer from private.printful_apparel_approved_variants), 7,
  'approval captures only active scalar variants, including both exact bottle colors');
select ok(not exists (select 1 from private.printful_apparel_approved_variants where variant_id in (
  '33333333-3333-4333-8333-333333333308', '33333333-3333-4333-8333-333333333309'
)), 'active range and temporarily unavailable range variants stay outside the manifest');
select is((select count(*)::integer from public.get_printful_accessory_admin_approvals()), 5,
  'admin read returns the five explicitly classified products');
select is((select price_cents from private.printful_armory_drafts where item_id =
  (select item_id from accessory_qa_refs where product_index = 3)),
  (select expected_price_cents from accessory_qa_refs where product_index = 3),
  'approval preserves the curated product price');
select is((select shipping_cents from private.printful_armory_drafts where item_id =
  (select item_id from accessory_qa_refs where product_index = 3)), 0,
  'approval preserves the curated free shipping value');
select is((select count(*)::integer from public.list_printful_apparel_catalog()), 0,
  'the public catalog stays empty while both global purchase gates are paused');
select is((select count(*)::integer from public.list_printful_armory_sale_links()), 0,
  'Armory sale links stay empty while the global purchase gates are paused');
select ok(
  has_function_privilege('anon', 'public.list_printful_armory_sale_links()', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.list_printful_armory_sale_links()', 'EXECUTE')
  and has_function_privilege('service_role', 'public.list_printful_armory_sale_links()', 'EXECUTE')
  and not exists (
    select 1 from pg_proc procedure
    join pg_namespace schema on schema.oid = procedure.pronamespace
    cross join lateral aclexplode(procedure.proacl) acl
    where schema.nspname = 'public' and procedure.proname = 'list_printful_armory_sale_links'
      and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ),
  'sale link RPC is callable only by the intended client and service roles'
);

update private.printful_catalog_variants set production_cost_observed_at = now() + interval '1 hour'
where id = '33333333-3333-4333-8333-333333333301';
select is(public.set_printful_accessory_product_approval(
  '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111111', 'hydration_bottle', true, true), 2::bigint,
  'reapproval rebuilds when one variant has future-dated evidence');
select ok(not exists (select 1 from private.printful_apparel_approved_variants
  where variant_id = '33333333-3333-4333-8333-333333333301'),
  'future-dated scalar evidence is not approved');
update private.printful_catalog_variants set production_cost_observed_at = now() - interval '1 minute'
where id = '33333333-3333-4333-8333-333333333301';
select is(public.set_printful_accessory_product_approval(
  '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111111', 'hydration_bottle', true, true), 3::bigint,
  'fresh evidence permits a new explicit approval');
select ok(exists (select 1 from private.printful_apparel_approved_variants
  where variant_id = '33333333-3333-4333-8333-333333333301'),
  'new approval restores the exact variant by its stable local ID');

-- A fresh re-review may reapprove a restocked exact variant; refresh alone does not add it.
update private.printful_catalog_variants set
  available = true, availability_status = 'active',
  production_cost_min_cents = 1400, production_cost_max_cents = 1400,
  production_cost_observed_at = now(), production_cost_evidence_sha256 = repeat('5', 64),
  production_cost_configuration_fingerprint = configuration_fingerprint,
  production_cost_reviewed_by = '11111111-1111-4111-8111-111111111111'
where id = '33333333-3333-4333-8333-333333333309';
select ok(not exists (select 1 from private.printful_apparel_approved_variants
  where variant_id = '33333333-3333-4333-8333-333333333309'),
  'restocked range variant does not enter the frozen manifest by itself');
select is(public.set_printful_accessory_product_approval(
  '22222222-2222-4222-8222-222222222205', '11111111-1111-4111-8111-111111111111', 'stickers', true, true), 2::bigint,
  'fresh explicit approval rebuilds the manifest after restock');
select is((select count(*)::integer from private.printful_apparel_approved_variants), 8,
  'the newly approved exact sticker variant appears once');
select is((select count(distinct sync_variant_id)::integer from private.printful_apparel_approved_variants), 8,
  'the rebuilt manifest retains unique stable Printful Sync Variant IDs');

update private.printful_armory_drafts set required_membership_tier = 'premium'
where item_id = (select item_id from accessory_qa_refs where product_index = 2);
select is(public.get_printful_apparel_checkout_context(
  '22222222-2222-4222-8222-222222222202', '33333333-3333-4333-8333-333333333303'), null::jsonb,
  'Premium-only product is blocked from guest context');
update private.printful_armory_drafts set required_membership_tier = 'everyone'
where item_id = (select item_id from accessory_qa_refs where product_index = 2);

-- Only the isolated synthetic transaction opens the gates to exercise the existing checkout handoff.
update private.printful_apparel_sales_state set
  mode = 'printful_apparel_only', sales_enabled = true, fulfillment_enabled = true,
  refund_policy = 'admin_review'
where singleton;
select is((select count(*)::integer from public.list_printful_apparel_catalog()), 5,
  'catalog publishes approved accessories only after the local test explicitly opens both gates');
select is((select count(*)::integer from public.list_printful_armory_sale_links()), 5,
  'all five approved public previews have a storefront link after gates open');
select is((select count(*)::integer from public.list_printful_armory_sale_links() links
  join private.printful_managed_items managed
    on managed.item_id = links.item_id and managed.product_id = links.product_id
  join public.list_printful_apparel_catalog() catalog on catalog.product_id = links.product_id
  join accessory_qa_refs fixture on fixture.item_id = links.item_id), 5,
  'each storefront link uses its exact local item/product UUID mapping and a current catalog row');
select ok(not exists (
  select 1 from public.list_printful_armory_sale_links() links
  join public.public_armory_catalog item on item.id = links.item_id
  where item.kind <> 'preview' or item.required_membership_tier <> 'everyone'
), 'the RPC exposes only Everyone-visible preview items');
update private.printful_armory_drafts set required_membership_tier = 'premium'
where item_id = (select item_id from accessory_qa_refs where product_index = 2);
select is((select count(*)::integer from public.list_printful_armory_sale_links()), 4,
  'Premium-only previews disappear from the sale-link projection');
update private.printful_armory_drafts set required_membership_tier = 'everyone'
where item_id = (select item_id from accessory_qa_refs where product_index = 2);
select is((select jsonb_array_length(variants) from public.list_printful_apparel_catalog()
  where product_id = '22222222-2222-4222-8222-222222222201'), 2,
  'same-size bottle colors remain separately mapped sale variants');
select is(public.get_printful_apparel_checkout_context(
  '22222222-2222-4222-8222-222222222201', '33333333-3333-4333-8333-333333333302') -> 'approval' ->> 'accessoryType',
  'hydration_bottle', 'trusted checkout context includes the constrained accessory type');

create function pg_temp.accessory_test_address(target_email text) returns jsonb
language sql immutable as $$
  select jsonb_build_object('name','Synthetic Buyer','address1','1 Test Way','address2','',
    'city','Testville','stateCode','NY','countryCode','US','zip','10001')
$$;
create function pg_temp.accessory_test_quote(target_variant_id uuid, target_email text) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'currency','USD','source','printful-order-estimate','complete',true,
    'variantId',variant.id::text,'configurationFingerprint',variant.configuration_fingerprint,
    'designIdentityFingerprint',repeat('f',64),'catalogRevision',sync.revision::text,
    'approvalVersion',approval.approval_version,'addressSha256',repeat('c',64),
    'address',pg_temp.accessory_test_address(target_email) || jsonb_build_object('phone',null,'email',target_email),
    'createdAt',now()-interval '1 minute','expiresAt',now()+interval '30 minutes',
    'subtotalCents',1800,'discountCents',0,'shippingCents',500,'taxCents',0,'vatCents',0,
    'additionalFeeCents',0,'fulfillmentFeeCents',0,'digitizationCents',0,'totalCents',2300
  )
  from private.printful_catalog_variants variant
  join private.printful_catalog_sync_state sync on sync.singleton
  join private.printful_apparel_products approval on approval.product_id = variant.product_id
  where variant.id = target_variant_id
$$;
select is(public.create_printful_apparel_checkout_intent(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  '22222222-2222-4222-8222-222222222201', '33333333-3333-4333-8333-333333333302', 1,
  (select approval_version from private.printful_apparel_products where product_id = '22222222-2222-4222-8222-222222222201'),
  'buyer@example.test', pg_temp.accessory_test_address('buyer@example.test'), repeat('c',64), repeat('d',64),
  now()+interval '1 day', pg_temp.accessory_test_quote('33333333-3333-4333-8333-333333333302','buyer@example.test')),
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'::uuid,
  'exact approved bottle color creates the existing one-variant guest checkout intent');
select is((select sync_variant_id from private.printful_apparel_orders
  where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'), '5635891002',
  'checkout snapshots the exact selected Printful Sync Variant ID');
select is((select classification || ':' || accessory_type from private.printful_apparel_orders
  where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'), 'accessory:hydration_bottle',
  'order stores the exact approved accessory class and subtype');
select throws_ok($$select public.create_printful_apparel_checkout_intent(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  '22222222-2222-4222-8222-222222222205', '33333333-3333-4333-8333-333333333308', 1, 2,
  'range@example.test', pg_temp.accessory_test_address('range@example.test'), repeat('c',64), repeat('e',64),
  now()+interval '1 day', pg_temp.accessory_test_quote('33333333-3333-4333-8333-333333333308','range@example.test'))$$,
  'P0001', 'Selected product variant is not sale-ready', 'an active range remains blocked from guest checkout');
select is(public.bind_printful_apparel_checkout_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'cs_synthetic12345678'), true,
  'an accessory checkout intent binds its synthetic Stripe session while approval is current');

update private.printful_catalog_products set ignored = true
where id = '22222222-2222-4222-8222-222222222201';
select is(public.set_printful_accessory_product_approval(
  '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111111', 'hydration_bottle', false, false), 4::bigint,
  'admin can revoke approval even after a catalog item becomes ignored');
update private.printful_catalog_products set ignored = false
where id = '22222222-2222-4222-8222-222222222201';
select is(public.set_printful_accessory_product_approval(
  '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111111', 'gym_bag', true, true), 5::bigint,
  'an explicitly attested class change advances approval version again');
select ok(not public.bind_printful_apparel_checkout_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'cs_synthetic12345678'),
  'Stripe session binding refuses a stale approval after the external session step');
select throws_ok($$select public.create_printful_apparel_checkout_intent(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  '22222222-2222-4222-8222-222222222201', '33333333-3333-4333-8333-333333333302', 1, 3,
  'stale@example.test', pg_temp.accessory_test_address('stale@example.test'), repeat('c',64), repeat('f',64),
  now()+interval '1 day', pg_temp.accessory_test_quote('33333333-3333-4333-8333-333333333302','stale@example.test'))$$,
  '40001', 'Product approval changed', 'a stale approval version cannot create a new checkout intent');

update private.printful_apparel_orders set
  status = 'confirmed', stripe_session_id = 'cs_synthetic12345678',
  stripe_payment_intent_id = 'pi_synthetic12345678', stripe_paid_cents = customer_price_cents,
  stripe_livemode = true
where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
update private.printful_apparel_fulfillment_outbox set status = 'confirmed', next_attempt_at = now()
where order_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
select is((select classification || ':' || accessory_type from public.claim_printful_apparel_fulfillment_jobs(
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 120) where order_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'),
  'accessory:hydration_bottle', 'tracking claim preserves the immutable order class after current approval changes');

rollback;
