begin;
select no_plan();

-- Synthetic local SQL fixture. It does not contact Printful or create an order.
insert into auth.users (id, email, raw_user_meta_data) values
  ('d1000000-0000-4000-8000-000000000011', 'range-admin@example.test', '{"display_name":"Range admin"}');
update public.profiles set role = 'admin'
where id = 'd1000000-0000-4000-8000-000000000011';

insert into private.printful_catalog_sync_state (singleton) values (true)
on conflict (singleton) do nothing;
update private.printful_catalog_sync_state
set revision = 1, last_product_count = 1, last_page_count = 1,
    last_read_started_at = now() - interval '3 minutes',
    last_read_completed_at = now() - interval '2 minutes',
    last_observed_at = now() - interval '2 minutes'
where singleton;
insert into private.printful_apparel_sales_state (singleton) values (true)
on conflict (singleton) do nothing;

create temporary table printful_range_test_context (
  product_id uuid primary key,
  active_variant_id uuid not null,
  unavailable_variant_id uuid not null,
  revision bigint not null,
  item_id uuid
);
insert into printful_range_test_context (
  product_id, active_variant_id, unavailable_variant_id, revision
) values (
  'd7000000-0000-4000-8000-000000000007',
  'd8000000-0000-4000-8000-000000000001',
  'd8000000-0000-4000-8000-000000000002',
  1
);

insert into private.printful_catalog_products (
  id, store_id, external_product_id, provider_name, ignored,
  observed_variant_count, synced_variant_count, last_seen_revision
) values (
  (select product_id from printful_range_test_context), '19050731', '7002',
  'Synthetic Range Tee', false, 2, 2, 1
);
insert into private.printful_catalog_variants (
  id, store_id, product_id, external_variant_id, provider_external_id, catalog_variant_id,
  provider_name, color, size, synced, ignored, availability_status, available,
  configuration_fingerprint, configuration_complete, placement_types, option_names,
  production_cost_min_cents, production_cost_max_cents, production_cost_currency,
  production_cost_source, production_cost_raw_price, production_cost_observed_at,
  production_cost_configuration_fingerprint, production_cost_evidence_sha256,
  production_cost_reviewed_by, last_seen_revision
)
select
  variant.id, '19050731', context.product_id, variant.external_variant_id,
  variant.provider_external_id, variant.catalog_variant_id, variant.provider_name,
  variant.color, variant.size, true, false, variant.availability_status, variant.available,
  variant.configuration_fingerprint, true, array['front']::text[], array['technique']::text[],
  variant.cost_min, variant.cost_max, 'USD', 'admin-reviewed-printful-ui', variant.raw_price,
  now() - interval '2 minutes', variant.configuration_fingerprint, variant.evidence_sha,
  'd1000000-0000-4000-8000-000000000011', context.revision
from printful_range_test_context context
cross join (values
  ('d8000000-0000-4000-8000-000000000001'::uuid, '8101', 'synthetic-black', '9101',
   'Black / M', 'Black', 'M', 'active', true, 1300, 1300, '$13.00', repeat('a',64), repeat('c',64)),
  ('d8000000-0000-4000-8000-000000000002'::uuid, '8102', 'synthetic-gray-xs', '9102',
   'Gray / XS', 'Gray', 'XS', 'temporary_out_of_stock', false, 1200, 1700,
   '$12.00 - $17.00', repeat('b',64), repeat('d',64))
) as variant(
  id, external_variant_id, provider_external_id, catalog_variant_id, provider_name,
  color, size, availability_status, available, cost_min, cost_max, raw_price,
  configuration_fingerprint, evidence_sha
);

select is(
  (select (entry.value ->> 'canImport')::boolean
   from jsonb_array_elements(public.get_printful_catalog_admin_snapshot() -> 'products') as entry(value)
   where entry.value ->> 'localProductId' = (select product_id::text from printful_range_test_context)),
  true,
  'admin snapshot permits one fresh out-of-stock range when every active variant is scalar-priced'
);
select is(
  private.printful_catalog_product_display_import_ready(
    (select product_id from printful_range_test_context), 1
  ),
  true,
  'the shared import predicate accepts the explicitly unavailable range'
);

-- An active range is blocked by both the UI predicate and the import RPC, with no reservation.
update private.printful_catalog_variants
set production_cost_max_cents = 1350,
    production_cost_raw_price = '$13.00 - $13.50'
where id = (select active_variant_id from printful_range_test_context);
select is(
  (select (entry.value ->> 'canImport')::boolean
   from jsonb_array_elements(public.get_printful_catalog_admin_snapshot() -> 'products') as entry(value)
   where entry.value ->> 'localProductId' = (select product_id::text from printful_range_test_context)),
  false,
  'admin snapshot blocks an active variant with a ranged cost'
);
select throws_ok(
  $$select public.import_printful_armory_preview(
      (select product_id from printful_range_test_context), 'd1000000-0000-4000-8000-000000000011')$$,
  'P0001', null,
  'import RPC blocks an active ranged cost'
);
select ok(
  not exists (select 1 from private.printful_managed_items
    where product_id = (select product_id from printful_range_test_context))
  and not exists (select 1 from private.printful_armory_drafts
    where item_id in (select item_id from printful_range_test_context)),
  'failed import creates no tombstone or draft'
);
update private.printful_catalog_variants
set production_cost_max_cents = 1300,
    production_cost_raw_price = '$13.00'
where id = (select active_variant_id from printful_range_test_context);

-- A known out-of-stock status must pair with false availability. Unknown, missing,
-- null, or contradictory statuses are not treated as safe substitutes.
update private.printful_catalog_variants
set availability_status = 'unknown_status'
where id = (select unavailable_variant_id from printful_range_test_context);
select is(private.printful_catalog_product_display_import_ready(
  (select product_id from printful_range_test_context), 1), false,
  'unknown unavailable status is denied');
update private.printful_catalog_variants
set availability_status = 'missing'
where id = (select unavailable_variant_id from printful_range_test_context);
select is(private.printful_catalog_product_display_import_ready(
  (select product_id from printful_range_test_context), 1), false,
  'locally missing status is denied');
update private.printful_catalog_variants
set availability_status = null
where id = (select unavailable_variant_id from printful_range_test_context);
select is(private.printful_catalog_product_display_import_ready(
  (select product_id from printful_range_test_context), 1), false,
  'null availability status is denied');
update private.printful_catalog_variants
set availability_status = 'active'
where id = (select unavailable_variant_id from printful_range_test_context);
select is(private.printful_catalog_product_display_import_ready(
  (select product_id from printful_range_test_context), 1), false,
  'active status with false availability is denied');
update private.printful_catalog_variants
set availability_status = 'temporary_out_of_stock', available = true
where id = (select unavailable_variant_id from printful_range_test_context);
select is(private.printful_catalog_product_display_import_ready(
  (select product_id from printful_range_test_context), 1), false,
  'out-of-stock status with true availability is denied');
update private.printful_catalog_variants
set availability_status = 'temporary_out_of_stock', available = false
where id = (select unavailable_variant_id from printful_range_test_context);

update private.printful_catalog_variants
set production_cost_observed_at = now() - interval '25 hours'
where id = (select unavailable_variant_id from printful_range_test_context);
select is(private.printful_catalog_product_display_import_ready(
  (select product_id from printful_range_test_context), 1), false,
  'stale unavailable range evidence is denied');
update private.printful_catalog_variants
set production_cost_observed_at = now() - interval '2 minutes'
where id = (select unavailable_variant_id from printful_range_test_context);

update private.printful_catalog_variants
set production_cost_min_cents = null,
    production_cost_max_cents = null,
    production_cost_currency = null,
    production_cost_source = null,
    production_cost_raw_price = null,
    production_cost_observed_at = null,
    production_cost_configuration_fingerprint = null,
    production_cost_evidence_sha256 = null,
    production_cost_reviewed_by = null
where id = (select unavailable_variant_id from printful_range_test_context);
select is(private.printful_catalog_product_display_import_ready(
  (select product_id from printful_range_test_context), 1), false,
  'missing unavailable cost evidence is denied');
update private.printful_catalog_variants
set production_cost_min_cents = 1200,
    production_cost_max_cents = 1700,
    production_cost_currency = 'USD',
    production_cost_source = 'admin-reviewed-printful-ui',
    production_cost_raw_price = '$12.00 - $17.00',
    production_cost_observed_at = now() - interval '2 minutes',
    production_cost_configuration_fingerprint = configuration_fingerprint,
    production_cost_evidence_sha256 = repeat('d',64),
    production_cost_reviewed_by = 'd1000000-0000-4000-8000-000000000011'
where id = (select unavailable_variant_id from printful_range_test_context);

update private.printful_catalog_variants
set ignored = true
where id = (select unavailable_variant_id from printful_range_test_context);
select is(private.printful_catalog_product_display_import_ready(
  (select product_id from printful_range_test_context), 1), false,
  'ignored unavailable variant is denied');
update private.printful_catalog_variants
set ignored = false, configuration_complete = false
where id = (select unavailable_variant_id from printful_range_test_context);
select is(private.printful_catalog_product_display_import_ready(
  (select product_id from printful_range_test_context), 1), false,
  'incomplete unavailable configuration is denied');
update private.printful_catalog_variants
set configuration_complete = true
where id = (select unavailable_variant_id from printful_range_test_context);

update private.printful_catalog_variants
set available = false, availability_status = 'temporary_out_of_stock'
where id = (select active_variant_id from printful_range_test_context);
select is(private.printful_catalog_product_display_import_ready(
  (select product_id from printful_range_test_context), 1), false,
  'product with no active scalar-priced variant is denied');
update private.printful_catalog_variants
set available = true, availability_status = 'active'
where id = (select active_variant_id from printful_range_test_context);

select is(
  (select (entry.value ->> 'canImport')::boolean
   from jsonb_array_elements(public.get_printful_catalog_admin_snapshot() -> 'products') as entry(value)
   where entry.value ->> 'localProductId' = (select product_id::text from printful_range_test_context)),
  true,
  'admin snapshot returns to eligible after valid exact active cost evidence is restored'
);
update printful_range_test_context
set item_id = public.import_printful_armory_preview(
  product_id, 'd1000000-0000-4000-8000-000000000011'
);
select is(
  (select price_cents from private.printful_armory_drafts
   where item_id = (select item_id from printful_range_test_context)),
  3700,
  'seed price uses the highest cost upper bound plus twenty dollars'
);
select is(
  (select shipping_cents from private.printful_armory_drafts
   where item_id = (select item_id from printful_range_test_context)),
  0,
  'display-only import retains free customer shipping'
);
select is(
  public.import_printful_armory_preview(
    (select product_id from printful_range_test_context), 'd1000000-0000-4000-8000-000000000011'
  ),
  (select item_id from printful_range_test_context),
  'repeat import is idempotent and reuses the reserved item ID'
);
select is(
  (select count(*)::integer from private.printful_managed_items
   where product_id = (select product_id from printful_range_test_context)),
  1,
  'repeat import creates no duplicate product link'
);
select ok(
  (select id = (select active_variant_id from printful_range_test_context)
   from private.printful_catalog_variants where external_variant_id = '8101')
  and (select id = (select unavailable_variant_id from printful_range_test_context)
   from private.printful_catalog_variants where external_variant_id = '8102'),
  'catalog variant UUIDs remain stable across eligibility checks and import'
);
select ok(
  not exists (select 1 from public.armory_items
    where id = (select item_id from printful_range_test_context))
  and (select image_path is null and published_at is null
       from private.printful_armory_drafts where item_id = (select item_id from printful_range_test_context)),
  'accepted import remains a private purchase-blocked draft'
);

select is(public.update_printful_armory_preview(
  (select item_id from printful_range_test_context), 'd1000000-0000-4000-8000-000000000011',
  'Synthetic Range Tee', 'Synthetic preview only',
  'd1000000-0000-4000-8000-000000000011/range-tee.webp',
  3700, 0, true, 'everyone'
), true, 'admin can explicitly curate the private range-priced draft');
select is(public.publish_printful_armory_preview(
  (select item_id from printful_range_test_context), 'd1000000-0000-4000-8000-000000000011'
), (select item_id from printful_range_test_context),
  'fresh unavailable range does not block explicit display-only publication');
select ok((select kind = 'preview' and category = 'gear' and shipping_cents = 0
    and sizes = array['Black / M','Gray / XS']::text[]
    and printful_sku is null and printful_sync_variant_id is null and printful_variant_mappings = '[]'::jsonb
   from public.armory_items where id = (select item_id from printful_range_test_context)),
  'publication contains display labels only and keeps provider identity private');
select is(public.create_armory_checkout_intent(
  'd2000000-0000-4000-8000-000000000011',
  (select item_id from printful_range_test_context), null, 'buyer@example.test', 'en', 'Black / M',
  3700, (select updated_at from public.armory_items where id = (select item_id from printful_range_test_context)),
  3700, 0, 'Synthetic Range Tee', 'preview', 'gear', null, null
), false, 'central Armory checkout remains blocked for the published managed preview');

select is(public.set_printful_apparel_product_approval(
  (select product_id from printful_range_test_context), 'd1000000-0000-4000-8000-000000000011', true, true
), 1::bigint, 'existing Apparel approval admits only the active scalar-priced variant');
select ok(exists (select 1 from private.printful_apparel_approved_variants
    where product_id = (select product_id from printful_range_test_context)
      and variant_id = (select active_variant_id from printful_range_test_context))
  and not exists (select 1 from private.printful_apparel_approved_variants
    where product_id = (select product_id from printful_range_test_context)
      and variant_id = (select unavailable_variant_id from printful_range_test_context)),
  'unavailable range variant is not in the Apparel sale manifest');

-- A later restock changes availability but does not turn a ranged cost into sale approval.
update private.printful_catalog_variants
set available = true, availability_status = 'active'
where id = (select unavailable_variant_id from printful_range_test_context);
select is(public.set_printful_apparel_product_approval(
  (select product_id from printful_range_test_context), 'd1000000-0000-4000-8000-000000000011', true, true
), 2::bigint, 'restock can refresh the existing approval without approving the ranged variant');
select ok(not exists (select 1 from private.printful_apparel_approved_variants
    where product_id = (select product_id from printful_range_test_context)
      and variant_id = (select unavailable_variant_id from printful_range_test_context))
  and coalesce(public.get_printful_apparel_checkout_context(
    (select product_id from printful_range_test_context),
    (select unavailable_variant_id from printful_range_test_context)
  ) #>> '{variant,approvedForSale}', 'false') = 'false',
  'restocked ranged variant remains excluded from checkout context until exact scalar approval');

select * from finish();
rollback;
