-- Permit bounded UI cost ranges only for variants currently reported
-- temporary_out_of_stock. Active variants still need an exact scalar cost.
-- This remains a display-only import; apparel sale approval is unchanged.

create or replace function private.printful_catalog_variant_display_import_ready(
  target_variant_id uuid,
  target_revision bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.printful_catalog_variants variant
    where variant.id = target_variant_id
      and variant.store_id = '19050731'
      and variant.last_seen_revision = target_revision
      and variant.synced
      and variant.ignored is false
      and variant.provider_external_id is not null
      and variant.catalog_variant_id is not null
      and variant.configuration_complete
      and cardinality(variant.placement_types) > 0
      and variant.production_cost_min_cents is not null
      and variant.production_cost_max_cents is not null
      and variant.production_cost_min_cents <= variant.production_cost_max_cents
      and variant.production_cost_currency = 'USD'
      and variant.production_cost_source = 'admin-reviewed-printful-ui'
      and variant.production_cost_observed_at >= now() - interval '24 hours'
      and variant.production_cost_observed_at <= now()
      and variant.production_cost_configuration_fingerprint = variant.configuration_fingerprint
      and variant.production_cost_evidence_sha256 is not null
      and variant.production_cost_reviewed_by is not null
      and (
        (variant.available is true
          and variant.availability_status = 'active'
          and variant.production_cost_min_cents = variant.production_cost_max_cents)
        or
        (variant.available is false
          and variant.availability_status = 'temporary_out_of_stock')
      )
  )
$$;
revoke all on function private.printful_catalog_variant_display_import_ready(uuid, bigint)
  from public, anon, authenticated, service_role;

create or replace function private.printful_catalog_product_display_import_ready(
  target_product_id uuid,
  target_revision bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.printful_catalog_products product
    where product.id = target_product_id
      and product.store_id = '19050731'
      and product.last_seen_revision = target_revision
      and product.ignored is false
      and product.observed_variant_count between 1 and 20
      and product.synced_variant_count = product.observed_variant_count
      and (
        select count(*)
        from private.printful_catalog_variants variant
        where variant.product_id = product.id
          and variant.last_seen_revision = target_revision
      ) = product.observed_variant_count
      and (
        select count(*)
        from private.printful_catalog_variants variant
        where variant.product_id = product.id
          and variant.last_seen_revision = target_revision
          and private.printful_catalog_variant_display_import_ready(variant.id, target_revision)
      ) = product.observed_variant_count
      and exists (
        select 1
        from private.printful_catalog_variants variant
        where variant.product_id = product.id
          and variant.last_seen_revision = target_revision
          and variant.available is true
          and variant.availability_status = 'active'
          and variant.production_cost_min_cents = variant.production_cost_max_cents
          and private.printful_catalog_variant_display_import_ready(variant.id, target_revision)
      )
  )
$$;
revoke all on function private.printful_catalog_product_display_import_ready(uuid, bigint)
  from public, anon, authenticated, service_role;

-- Keep the latest audience-aware snapshot wrapper and make its UI cost
-- eligibility use the same predicate as the import RPC.
create or replace function public.get_printful_catalog_admin_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  snapshot_value jsonb;
  current_revision bigint;
begin
  snapshot_value := private.get_printful_catalog_admin_snapshot_unfiltered();
  if snapshot_value is null then return null; end if;
  select revision into current_revision
  from private.printful_catalog_sync_state
  where singleton;
  return jsonb_set(
    snapshot_value,
    '{products}',
    coalesce((
      select jsonb_agg(
        product.value || jsonb_build_object(
          'canImport', private.printful_catalog_product_display_import_ready(
            catalog_product.id, current_revision
          ),
          'importedRequiredMembershipTier', coalesce(draft.required_membership_tier, 'everyone')
        ) order by product.ordinality
      )
      from jsonb_array_elements(coalesce(snapshot_value -> 'products', '[]'::jsonb))
        with ordinality as product(value, ordinality)
      left join private.printful_catalog_products catalog_product
        on catalog_product.id::text = product.value ->> 'localProductId'
      left join private.printful_managed_items managed
        on managed.product_id = catalog_product.id
      left join private.printful_armory_drafts draft
        on draft.item_id = managed.item_id
    ), '[]'::jsonb), true
  );
end;
$$;
revoke all on function public.get_printful_catalog_admin_snapshot() from public, anon, authenticated;
grant execute on function public.get_printful_catalog_admin_snapshot() to service_role;

create or replace function public.import_printful_armory_preview(
  target_product_local_id uuid,
  target_admin_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_revision bigint;
  product private.printful_catalog_products%rowtype;
  reserved_item uuid;
  labels text[];
  variants_total integer;
  base_price integer;
begin
  if not exists (select 1 from public.profiles where id = target_admin_id and role = 'admin') then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select revision into current_revision from private.printful_catalog_sync_state where singleton for share;
  select * into product
  from private.printful_catalog_products
  where id = target_product_local_id and store_id = '19050731'
  for update;
  if not found or product.last_seen_revision <> current_revision then
    raise exception 'Refresh this Printful catalog item before import' using errcode = 'P0001';
  end if;
  select managed.item_id into reserved_item
  from private.printful_managed_items managed
  where managed.product_id = product.id
  for update;
  if reserved_item is not null then
    if exists (select 1 from private.printful_armory_drafts draft where draft.item_id = reserved_item) then
      return reserved_item;
    end if;
  end if;
  if not private.printful_catalog_product_display_import_ready(product.id, current_revision) then
    raise exception 'This Printful product is not eligible for display-only import' using errcode = 'P0001';
  end if;

  select count(*), max(variant.production_cost_max_cents)
  into variants_total, base_price
  from private.printful_catalog_variants variant
  where variant.product_id = product.id
    and variant.last_seen_revision = current_revision;
  if variants_total <> product.observed_variant_count or base_price is null then
    raise exception 'Fresh bounded USD Printful UI prices are required for every current variant' using errcode = 'P0001';
  end if;
  if base_price > 9998000 then
    raise exception 'Printful cost plus the fixed markup exceeds the Armory price limit' using errcode = '22003';
  end if;

  select array_agg(label order by label) into labels from (
    select coalesce(
      nullif(concat_ws(' / ', nullif(variant.color, ''), nullif(variant.size, '')), ''),
      nullif(variant.provider_name, '')
    ) as label
    from private.printful_catalog_variants variant
    where variant.product_id = product.id
      and variant.last_seen_revision = current_revision
      and variant.synced
      and variant.ignored is false
      and variant.catalog_variant_id is not null
      and variant.configuration_complete
  ) choices;
  if labels is null or cardinality(labels) <> variants_total
    or (select count(distinct lower(label)) from unnest(labels) as entries(label)) <> variants_total
    or exists (select 1 from unnest(labels) as entries(label) where label is null or char_length(label) > 200)
  then
    raise exception 'Printful variants need distinct display labels before import' using errcode = 'P0001';
  end if;

  if reserved_item is null then
    loop
      reserved_item := gen_random_uuid();
      exit when not exists (select 1 from public.armory_items item where item.id = reserved_item)
        and not exists (select 1 from private.printful_managed_items managed where managed.item_id = reserved_item);
    end loop;
    insert into private.printful_managed_items (item_id, product_id)
    values (reserved_item, product.id);
  end if;
  insert into private.printful_armory_drafts (
    item_id, owner_id, title, description, image_path, price_cents, shipping_cents, sizes
  ) values (
    reserved_item, target_admin_id, left(product.provider_name, 120), '', null,
    base_price + 2000, 0, labels
  );
  return reserved_item;
end;
$$;
revoke all on function public.import_printful_armory_preview(uuid, uuid) from public, anon, authenticated;
grant execute on function public.import_printful_armory_preview(uuid, uuid) to service_role;

-- Preserve the current membership-aware publication function; unavailable range
-- variants still need complete fresh identity/configuration/cost evidence, but
-- only active variants require an exact scalar cost. No sale approval is added.
create or replace function public.publish_printful_armory_preview(target_item_id uuid, target_admin_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft private.printful_armory_drafts%rowtype;
  product private.printful_catalog_products%rowtype;
  existing_item uuid;
  current_revision bigint;
  current_variants integer;
  labels text[];
begin
  if not exists (select 1 from public.profiles where id = target_admin_id and role = 'admin') then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select * into draft from private.printful_armory_drafts where item_id = target_item_id for update;
  if not found or draft.curation_approved_at is null or draft.curation_approved_by is null
    or draft.image_path is null or char_length(btrim(draft.title)) = 0
    or char_length(btrim(draft.description)) = 0
    or draft.price_cents not between 100 and 10000000
  then
    raise exception 'Save approved copy, image and price before publishing this preview' using errcode = 'P0001';
  end if;
  select item.id into existing_item
  from public.armory_items item
  where item.id = target_item_id
  for update;
  if existing_item is not null then return existing_item; end if;

  select revision into current_revision
  from private.printful_catalog_sync_state
  where singleton for share;
  select catalog_product.* into product
  from private.printful_catalog_products catalog_product
  join private.printful_managed_items managed on managed.product_id = catalog_product.id
  where managed.item_id = target_item_id and catalog_product.store_id = '19050731'
  for update of catalog_product;
  if not found or product.last_seen_revision <> current_revision
    or not private.printful_catalog_product_display_import_ready(product.id, current_revision)
  then
    raise exception 'Refresh and re-review this Printful draft before publication' using errcode = 'P0001';
  end if;

  select count(*) into current_variants
  from private.printful_catalog_variants variant
  where variant.product_id = product.id
    and variant.last_seen_revision = current_revision;
  if current_variants <> product.observed_variant_count then
    raise exception 'Refresh this draft because the current variant set is incomplete' using errcode = 'P0001';
  end if;
  select array_agg(label order by label) into labels from (
    select coalesce(
      nullif(concat_ws(' / ', nullif(variant.color, ''), nullif(variant.size, '')), ''),
      nullif(variant.provider_name, '')
    ) as label
    from private.printful_catalog_variants variant
    where variant.product_id = product.id
      and variant.last_seen_revision = current_revision
      and variant.synced
      and variant.ignored is false
      and variant.catalog_variant_id is not null
      and variant.configuration_complete
  ) current_labels;
  if labels is null or cardinality(labels) <> current_variants
    or (select count(distinct lower(label)) from unnest(labels) as entries(label)) <> current_variants
    or exists (select 1 from unnest(labels) as entries(label) where label is null or char_length(label) > 200)
  then
    raise exception 'Refresh this draft because current variant labels are not unique' using errcode = 'P0001';
  end if;

  update private.printful_armory_drafts
  set published_at = now(), sizes = labels, updated_at = now()
  where item_id = target_item_id;
  insert into private.printful_armory_write_permits (item_id, transaction_id)
  values (target_item_id, txid_current());
  insert into public.armory_items (
    id, coach_id, kind, category, title, description, price_cents, buy_url, file_path, file_name,
    image_path, visible_to_all, sizes, shipping_cents, made_to_order,
    delivery_min_weeks, delivery_max_weeks, printful_sku, printful_sync_variant_id,
    printful_variant_mappings, required_membership_tier
  ) values (
    draft.item_id, draft.owner_id, 'preview', 'gear', draft.title, draft.description, draft.price_cents,
    null, null, null, draft.image_path, draft.visible_to_all, labels, draft.shipping_cents, false,
    null, null, null, null, '[]'::jsonb, draft.required_membership_tier
  ) returning id into existing_item;
  return existing_item;
end;
$$;
revoke all on function public.publish_printful_armory_preview(uuid, uuid) from public, anon, authenticated;
grant execute on function public.publish_printful_armory_preview(uuid, uuid) to service_role;
