-- Extend explicitly approved Printful commerce with a small, typed accessory allowlist.
-- This migration does not change customer prices, shipping, audiences, or sales gates.

alter table private.printful_apparel_products
  add column accessory_type text;
alter table private.printful_apparel_products
  drop constraint if exists printful_apparel_products_classification_check;
alter table private.printful_apparel_products
  drop constraint if exists printful_apparel_products_check;
alter table private.printful_apparel_products
  add constraint printful_apparel_products_classification_check
    check (classification in ('unclassified', 'apparel', 'accessory')),
  add constraint printful_apparel_products_accessory_type_check
    check (
      (classification = 'accessory' and accessory_type is not null and accessory_type in (
        'hydration_bottle', 'drawstring_bag', 'gym_bag', 'yoga_mat', 'stickers'
      ))
      or (classification <> 'accessory' and accessory_type is null)
    ),
  add constraint printful_apparel_products_enabled_check
    check ((enabled and classification in ('apparel', 'accessory') and approved_by is not null and approved_at is not null)
      or not enabled);

alter table private.printful_apparel_orders
  add column classification text not null default 'apparel',
  add column accessory_type text,
  add constraint printful_apparel_orders_sale_classification_check
    check (
      (classification = 'apparel' and accessory_type is null)
      or (classification = 'accessory' and accessory_type is not null and accessory_type in (
        'hydration_bottle', 'drawstring_bag', 'gym_bag', 'yoga_mat', 'stickers'
      ))
    );

create or replace function public.set_printful_apparel_product_approval(
  target_product_id uuid,
  target_admin_id uuid,
  target_enabled boolean,
  target_apparel_attestation boolean
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  role_name text;
  product private.printful_catalog_products%rowtype;
  managed_item_id uuid;
  draft private.printful_armory_drafts%rowtype;
  new_version bigint;
  current_revision bigint;
  approved_variant_count integer;
begin
  select profile.role into role_name from public.profiles profile where profile.id = target_admin_id;
  if role_name is distinct from 'admin' then raise exception 'Admin required' using errcode = '42501'; end if;
  select catalog.* into product from private.printful_catalog_products catalog
    where catalog.id = target_product_id and catalog.store_id = '19050731' for update;
  if not found then raise exception 'Product not staged' using errcode = 'P0001'; end if;
  if exists (select 1 from private.printful_apparel_products approval
      where approval.product_id = product.id and approval.classification = 'accessory') then
    raise exception 'Use the separate Gear & accessories approval' using errcode = 'P0001';
  end if;
  select managed.item_id into managed_item_id from private.printful_managed_items managed
    where managed.product_id = product.id;
  if managed_item_id is null then raise exception 'Private preview is required' using errcode = 'P0001'; end if;
  select private_draft.* into draft from private.printful_armory_drafts private_draft
    where private_draft.item_id = managed_item_id for update;
  if target_enabled and (
    target_apparel_attestation is not true or draft.item_id is null or draft.published_at is null or
    draft.curation_approved_at is null or not draft.visible_to_all or draft.image_path is null
  ) then raise exception 'Published public Apparel preview is required' using errcode = 'P0001'; end if;
  insert into private.printful_apparel_products (
    product_id, item_id, classification, accessory_type, enabled, approval_version, approved_by, approved_at
  ) values (
    product.id, managed_item_id, case when target_enabled then 'apparel' else 'unclassified' end,
    null, target_enabled, 1, case when target_enabled then target_admin_id else null end,
    case when target_enabled then now() else null end
  ) on conflict (product_id) do update set
    item_id = excluded.item_id,
    classification = excluded.classification,
    accessory_type = null,
    enabled = excluded.enabled,
    approval_version = private.printful_apparel_products.approval_version + 1,
    approved_by = excluded.approved_by,
    approved_at = excluded.approved_at,
    updated_at = now()
  returning approval_version into new_version;
  delete from private.printful_apparel_approved_variants where product_id = product.id;
  if target_enabled then
    select revision into current_revision
      from private.printful_catalog_sync_state where singleton for share;
    insert into private.printful_apparel_approved_variants (
      product_id, variant_id, approval_version, store_id, external_product_id,
      sync_variant_id, provider_external_variant_id, catalog_variant_id,
      configuration_fingerprint, production_cost_cents, production_cost_observed_at,
      production_cost_evidence_sha256
    )
    select product.id, variant.id, new_version, variant.store_id, product.external_product_id,
      variant.external_variant_id, variant.provider_external_id, variant.catalog_variant_id,
      variant.configuration_fingerprint, variant.production_cost_min_cents,
      variant.production_cost_observed_at, variant.production_cost_evidence_sha256
    from private.printful_catalog_variants variant
    where variant.product_id = product.id and variant.store_id = '19050731'
      and variant.last_seen_revision = current_revision
      and variant.synced and variant.ignored is false and variant.available
      and variant.availability_status = 'active' and variant.configuration_complete
      and variant.catalog_variant_id is not null and variant.provider_external_id is not null
      and variant.production_cost_min_cents is not null
      and variant.production_cost_min_cents = variant.production_cost_max_cents
      and variant.production_cost_currency = 'USD'
      and variant.production_cost_source = 'admin-reviewed-printful-ui'
      and variant.production_cost_observed_at > now() - interval '24 hours'
      and variant.production_cost_observed_at <= now()
      and variant.production_cost_configuration_fingerprint = variant.configuration_fingerprint
      and variant.production_cost_evidence_sha256 is not null;
    get diagnostics approved_variant_count = row_count;
    if approved_variant_count = 0 then
      raise exception 'A current scalar Printful cost review is required' using errcode = 'P0001';
    end if;
  end if;
  return new_version;
end;
$$;
revoke all on function public.set_printful_apparel_product_approval(uuid, uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.set_printful_apparel_product_approval(uuid, uuid, boolean, boolean) to service_role;

create or replace function public.set_printful_accessory_product_approval(
  target_product_id uuid,
  target_admin_id uuid,
  target_accessory_type text,
  target_enabled boolean,
  target_accessory_attestation boolean
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  role_name text;
  product private.printful_catalog_products%rowtype;
  managed_item_id uuid;
  draft private.printful_armory_drafts%rowtype;
  prior_approval private.printful_apparel_products%rowtype;
  new_version bigint;
  current_revision bigint;
  approved_variant_count integer;
  observed_variant_count integer;
begin
  select profile.role into role_name from public.profiles profile where profile.id = target_admin_id;
  if role_name is distinct from 'admin' then raise exception 'Admin required' using errcode = '42501'; end if;
  if target_accessory_type is null or target_accessory_type not in (
    'hydration_bottle', 'drawstring_bag', 'gym_bag', 'yoga_mat', 'stickers'
  ) then raise exception 'Unsupported gear type' using errcode = '22023'; end if;
  if target_enabled is null then raise exception 'Explicit approval choice is required' using errcode = '22023'; end if;
  if target_enabled and target_accessory_attestation is not true then
    raise exception 'Gear classification attestation is required' using errcode = 'P0001';
  end if;
  select catalog.* into product from private.printful_catalog_products catalog
    where catalog.id = target_product_id and catalog.store_id = '19050731' for update;
  if not found then raise exception 'Product not staged' using errcode = 'P0001'; end if;
  select * into prior_approval from private.printful_apparel_products approval
    where approval.product_id = product.id for update;
  if found and prior_approval.classification = 'apparel' then
    raise exception 'Disable Apparel approval before changing product classification' using errcode = 'P0001';
  end if;
  if target_enabled then
    select revision into current_revision
      from private.printful_catalog_sync_state where singleton for share;
    if product.last_seen_revision <> current_revision or product.ignored is distinct from false or
      product.observed_variant_count not between 1 and 20 or
      product.synced_variant_count <> product.observed_variant_count then
      raise exception 'A complete current Printful product read is required' using errcode = 'P0001';
    end if;
    select count(*) into observed_variant_count from private.printful_catalog_variants variant
      where variant.product_id = product.id and variant.last_seen_revision = current_revision;
    if observed_variant_count <> product.observed_variant_count then
      raise exception 'The Printful variant set is incomplete' using errcode = 'P0001';
    end if;
  end if;
  select managed.item_id into managed_item_id from private.printful_managed_items managed
    where managed.product_id = product.id;
  if managed_item_id is null then raise exception 'Private preview is required' using errcode = 'P0001'; end if;
  select private_draft.* into draft from private.printful_armory_drafts private_draft
    where private_draft.item_id = managed_item_id for update;
  if target_enabled and (
    draft.item_id is null or draft.published_at is null or draft.curation_approved_at is null or
    not draft.visible_to_all or draft.image_path is null
  ) then raise exception 'Published public Gear preview is required' using errcode = 'P0001'; end if;
  insert into private.printful_apparel_products (
    product_id, item_id, classification, accessory_type, enabled, approval_version, approved_by, approved_at
  ) values (
    product.id, managed_item_id, case when target_enabled then 'accessory' else 'unclassified' end,
    case when target_enabled then target_accessory_type else null end,
    target_enabled, 1, case when target_enabled then target_admin_id else null end,
    case when target_enabled then now() else null end
  ) on conflict (product_id) do update set
    item_id = excluded.item_id,
    classification = excluded.classification,
    accessory_type = excluded.accessory_type,
    enabled = excluded.enabled,
    approval_version = private.printful_apparel_products.approval_version + 1,
    approved_by = excluded.approved_by,
    approved_at = excluded.approved_at,
    updated_at = now()
  returning approval_version into new_version;
  delete from private.printful_apparel_approved_variants where product_id = product.id;
  if target_enabled then
    insert into private.printful_apparel_approved_variants (
      product_id, variant_id, approval_version, store_id, external_product_id,
      sync_variant_id, provider_external_variant_id, catalog_variant_id,
      configuration_fingerprint, production_cost_cents, production_cost_observed_at,
      production_cost_evidence_sha256
    )
    select product.id, variant.id, new_version, variant.store_id, product.external_product_id,
      variant.external_variant_id, variant.provider_external_id, variant.catalog_variant_id,
      variant.configuration_fingerprint, variant.production_cost_min_cents,
      variant.production_cost_observed_at, variant.production_cost_evidence_sha256
    from private.printful_catalog_variants variant
    where variant.product_id = product.id and variant.store_id = '19050731'
      and variant.last_seen_revision = current_revision
      and variant.synced and variant.ignored is false and variant.available
      and variant.availability_status = 'active' and variant.configuration_complete
      and variant.catalog_variant_id is not null and variant.provider_external_id is not null
      and variant.production_cost_min_cents is not null
      and variant.production_cost_min_cents = variant.production_cost_max_cents
      and variant.production_cost_currency = 'USD'
      and variant.production_cost_source = 'admin-reviewed-printful-ui'
      and variant.production_cost_observed_at > now() - interval '24 hours'
      and variant.production_cost_observed_at <= now()
      and variant.production_cost_configuration_fingerprint = variant.configuration_fingerprint
      and variant.production_cost_evidence_sha256 is not null
      and variant.production_cost_reviewed_by is not null;
    get diagnostics approved_variant_count = row_count;
    if approved_variant_count = 0 then
      raise exception 'A current scalar Printful cost review is required' using errcode = 'P0001';
    end if;
  end if;
  return new_version;
end;
$$;
revoke all on function public.set_printful_accessory_product_approval(uuid, uuid, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.set_printful_accessory_product_approval(uuid, uuid, text, boolean, boolean) to service_role;

create or replace function public.get_printful_accessory_admin_approvals()
returns table (product_id uuid, accessory_type text, enabled boolean, approval_version bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select approval.product_id, approval.accessory_type, approval.enabled, approval.approval_version
  from private.printful_apparel_products approval
  where approval.classification = 'accessory'
$$;
revoke all on function public.get_printful_accessory_admin_approvals() from public, anon, authenticated;
grant execute on function public.get_printful_accessory_admin_approvals() to service_role;


-- The public audience wrapper continues to filter this fresh approved catalog projection.
create or replace function private.list_printful_apparel_catalog_unfiltered()
returns table (
  product_id uuid,
  title text,
  description text,
  image_path text,
  price_cents integer,
  shipping_cents integer,
  variants jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select product.id, draft.title, draft.description, draft.image_path, draft.price_cents, 0,
    jsonb_agg(jsonb_build_object(
      'id', variant.id,
      'name', coalesce(nullif(concat_ws(' · ', nullif(variant.color, ''), nullif(variant.size, '')), ''), variant.provider_name),
      'color', variant.color,
      'size', variant.size,
      'available', true
    ) order by variant.color nulls first, variant.size nulls first, variant.id)
  from private.printful_apparel_sales_state state
  join private.printful_apparel_products approved on approved.enabled and ((approved.classification = 'apparel' and approved.accessory_type is null) or (approved.classification = 'accessory' and approved.accessory_type in ('hydration_bottle', 'drawstring_bag', 'gym_bag', 'yoga_mat', 'stickers')))
  join private.printful_catalog_products product on product.id = approved.product_id and product.store_id = '19050731'
  join private.printful_managed_items managed on managed.product_id = product.id and managed.item_id = approved.item_id
  join private.printful_armory_drafts draft on draft.item_id = managed.item_id
  join private.printful_catalog_sync_state sync on sync.singleton
  join private.printful_catalog_variants variant on variant.product_id = product.id
  join private.printful_apparel_approved_variants approved_variant
    on approved_variant.product_id = product.id and approved_variant.variant_id = variant.id
    and approved_variant.approval_version = approved.approval_version
    and approved_variant.store_id = variant.store_id
    and approved_variant.external_product_id = product.external_product_id
    and approved_variant.sync_variant_id = variant.external_variant_id
    and approved_variant.provider_external_variant_id = variant.provider_external_id
    and approved_variant.catalog_variant_id = variant.catalog_variant_id
    and approved_variant.configuration_fingerprint = variant.configuration_fingerprint
    and approved_variant.production_cost_cents = variant.production_cost_min_cents
    and approved_variant.production_cost_observed_at = variant.production_cost_observed_at
    and approved_variant.production_cost_evidence_sha256 = variant.production_cost_evidence_sha256
    and variant.store_id = '19050731' and variant.last_seen_revision = sync.revision
    and variant.synced and variant.ignored is false and variant.available
    and variant.availability_status = 'active' and variant.configuration_complete
    and variant.catalog_variant_id is not null
    and variant.production_cost_min_cents = variant.production_cost_max_cents
    and variant.production_cost_currency = 'USD'
    and variant.production_cost_source = 'admin-reviewed-printful-ui'
    and variant.production_cost_configuration_fingerprint = variant.configuration_fingerprint
  where state.singleton and state.mode = 'printful_apparel_only'
    and state.sales_enabled and state.fulfillment_enabled
    and product.ignored is false and draft.published_at is not null
    and draft.curation_approved_at is not null and draft.visible_to_all and draft.image_path is not null
  group by product.id, draft.title, draft.description, draft.image_path, draft.price_cents
$$;
revoke all on function private.list_printful_apparel_catalog_unfiltered() from public, anon, authenticated, service_role;

-- Keep the public guest wrapper and add the accessory subtype to its trusted context.
create or replace function private.get_printful_apparel_checkout_context_unfiltered(target_product_id uuid, target_variant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  sales private.printful_apparel_sales_state%rowtype;
  sync private.printful_catalog_sync_state%rowtype;
  product private.printful_catalog_products%rowtype;
  approved private.printful_apparel_products%rowtype;
  managed private.printful_managed_items%rowtype;
  draft private.printful_armory_drafts%rowtype;
  variant private.printful_catalog_variants%rowtype;
begin
  select * into sales from private.printful_apparel_sales_state where singleton;
  select * into sync from private.printful_catalog_sync_state where singleton;
  select * into product from private.printful_catalog_products
    where id = target_product_id and store_id = '19050731';
  if not found then return null; end if;
  select * into approved from private.printful_apparel_products where product_id = product.id;
  if not found then return null; end if;
  select * into managed from private.printful_managed_items
    where product_id = product.id and item_id = approved.item_id;
  if not found then return null; end if;
  select * into draft from private.printful_armory_drafts where item_id = managed.item_id;
  if not found then return null; end if;
  select * into variant from private.printful_catalog_variants
    where id = target_variant_id and product_id = product.id and store_id = '19050731';
  if not found then return null; end if;
  return jsonb_build_object(
    'state', jsonb_build_object('mode', sales.mode, 'salesEnabled', sales.sales_enabled,
      'fulfillmentEnabled', sales.fulfillment_enabled, 'refundPolicy', sales.refund_policy),
    'revision', sync.revision,
    'product', jsonb_build_object('id', product.id, 'storeId', product.store_id,
      'externalProductId', product.external_product_id, 'ignored', product.ignored,
      'lastSeenRevision', product.last_seen_revision),
    'approval', jsonb_build_object('productId', approved.product_id, 'itemId', approved.item_id,
      'classification', approved.classification, 'accessoryType', approved.accessory_type, 'enabled', approved.enabled,
      'approvalVersion', approved.approval_version),
    'variant', jsonb_build_object('id', variant.id, 'productId', variant.product_id,
      'storeId', variant.store_id, 'syncVariantId', variant.external_variant_id,
      'providerExternalId', variant.provider_external_id, 'catalogVariantId', variant.catalog_variant_id,
      'providerName', variant.provider_name, 'color', variant.color, 'size', variant.size,
      'synced', variant.synced, 'ignored', variant.ignored, 'availabilityStatus', variant.availability_status,
      'available', variant.available, 'configurationFingerprint', variant.configuration_fingerprint,
      'configurationComplete', variant.configuration_complete,
      'approvedForSale', exists (
        select 1 from private.printful_apparel_approved_variants approved_variant
        where approved_variant.product_id = product.id and approved_variant.variant_id = variant.id
          and approved_variant.approval_version = approved.approval_version
          and approved_variant.store_id = variant.store_id
          and approved_variant.external_product_id = product.external_product_id
          and approved_variant.sync_variant_id = variant.external_variant_id
          and approved_variant.provider_external_variant_id = variant.provider_external_id
          and approved_variant.catalog_variant_id = variant.catalog_variant_id
          and approved_variant.configuration_fingerprint = variant.configuration_fingerprint
          and approved_variant.production_cost_cents = variant.production_cost_min_cents
          and approved_variant.production_cost_observed_at = variant.production_cost_observed_at
          and approved_variant.production_cost_evidence_sha256 = variant.production_cost_evidence_sha256
      ),
      'productionCostMinCents', variant.production_cost_min_cents,
      'productionCostMaxCents', variant.production_cost_max_cents,
      'productionCostCurrency', variant.production_cost_currency,
      'productionCostSource', variant.production_cost_source,
      'productionCostObservedAt', variant.production_cost_observed_at,
      'productionCostConfigurationFingerprint', variant.production_cost_configuration_fingerprint,
      'lastSeenRevision', variant.last_seen_revision),
    'draft', jsonb_build_object('title', draft.title, 'description', draft.description,
      'imagePath', draft.image_path, 'priceCents', draft.price_cents, 'shippingCents', draft.shipping_cents,
      'visibleToAll', draft.visible_to_all, 'curationApprovedAt', draft.curation_approved_at,
      'publishedAt', draft.published_at)
  );
end;
$$;
revoke all on function private.get_printful_apparel_checkout_context_unfiltered(uuid, uuid) from public, anon, authenticated, service_role;

-- Exact checkout intent validation accepts only the explicit accessory allowlist.
create or replace function private.create_printful_apparel_checkout_intent_unfiltered(
  target_order_id uuid,
  target_product_id uuid,
  target_variant_id uuid,
  target_catalog_revision bigint,
  target_approval_version bigint,
  target_email text,
  target_address jsonb,
  target_address_sha256 text,
  target_status_token_sha256 text,
  target_status_token_expires_at timestamptz,
  target_quote jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  state private.printful_apparel_sales_state%rowtype;
  existing_order private.printful_apparel_orders%rowtype;
  product private.printful_catalog_products%rowtype;
  approved private.printful_apparel_products%rowtype;
  managed private.printful_managed_items%rowtype;
  draft private.printful_armory_drafts%rowtype;
  variant private.printful_catalog_variants%rowtype;
  current_revision bigint;
  email text := lower(btrim(coalesce(target_email, '')));
  address jsonb;
  quote_currency text;
  subtotal_cents integer;
  discount_cents integer;
  shipping_cents integer;
  tax_cents integer;
  vat_cents integer;
  additional_fee_cents integer;
  fulfillment_fee_cents integer;
  digitization_cents integer;
  total_cents integer;
  created_at timestamptz;
  expires_at timestamptz;
begin
  if target_order_id is null or target_product_id is null or target_variant_id is null
    or target_catalog_revision is null or target_approval_version is null
    or target_address_sha256 is null or target_address_sha256 !~ '^[0-9a-f]{64}$'
    or target_status_token_sha256 is null or target_status_token_sha256 !~ '^[0-9a-f]{64}$'
    or target_status_token_expires_at <= now()
  then raise exception 'Invalid apparel checkout request' using errcode = '22023'; end if;
  if email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or char_length(email) > 320 then
    raise exception 'Invalid guest email' using errcode = '22023';
  end if;
  if target_address is null or jsonb_typeof(target_address) is distinct from 'object'
    or not (target_address ?& array['name','address1','city','stateCode','countryCode','zip'])
    or upper(btrim(coalesce(target_address ->> 'countryCode', ''))) <> 'US'
    or char_length(btrim(coalesce(target_address ->> 'name', ''))) not between 1 and 200
    or char_length(btrim(coalesce(target_address ->> 'address1', ''))) not between 1 and 200
    or char_length(btrim(coalesce(target_address ->> 'city', ''))) not between 1 and 100
    or upper(btrim(coalesce(target_address ->> 'stateCode', ''))) !~ '^[A-Z]{2}$'
    or upper(btrim(coalesce(target_address ->> 'zip', ''))) !~ '^[A-Z0-9 -]{3,20}$'
  then raise exception 'A supported US shipping address is required' using errcode = '22023'; end if;
  address := jsonb_build_object(
    'name', btrim(target_address ->> 'name'), 'address1', btrim(target_address ->> 'address1'),
    'address2', btrim(coalesce(target_address ->> 'address2', '')), 'city', btrim(target_address ->> 'city'),
    'stateCode', upper(btrim(target_address ->> 'stateCode')), 'countryCode', 'US',
    'zip', upper(btrim(target_address ->> 'zip')),
    'phone', nullif(btrim(coalesce(target_address ->> 'phone', '')), ''), 'email', email
  );

  -- Repeated guest submits recover the same stable Stripe request even if the listing
  -- changed after the first attempt or Stripe created a session before its response was lost.
  select * into existing_order from private.printful_apparel_orders where id = target_order_id for update;
  if found then
    if existing_order.product_id = target_product_id and existing_order.variant_id = target_variant_id
      and existing_order.guest_email = email
      and existing_order.quote_address_sha256 = target_address_sha256
      and existing_order.status_token_sha256 = target_status_token_sha256
      and existing_order.status in ('quoted', 'checkout_open', 'checkout_expired') then
      return target_order_id;
    end if;
    raise exception 'Checkout request identity changed' using errcode = '23505';
  end if;

  select * into state from private.printful_apparel_sales_state where singleton for update;
  if state.mode <> 'printful_apparel_only' or not state.sales_enabled or not state.fulfillment_enabled
    or state.refund_policy is null then raise exception 'Printful apparel checkout is disabled' using errcode = 'P0001'; end if;
  select revision into current_revision from private.printful_catalog_sync_state where singleton for share;
  if current_revision is distinct from target_catalog_revision then raise exception 'Catalog revision changed' using errcode = '40001'; end if;
  select * into product from private.printful_catalog_products where id = target_product_id and store_id = '19050731' for share;
  if not found or product.ignored is distinct from false or product.last_seen_revision <> current_revision then
    raise exception 'Product is not currently available' using errcode = 'P0001';
  end if;
  select * into approved from private.printful_apparel_products where product_id = product.id for share;
  if not found or not approved.enabled or not ((approved.classification = 'apparel' and approved.accessory_type is null) or (approved.classification = 'accessory' and approved.accessory_type in ('hydration_bottle', 'drawstring_bag', 'gym_bag', 'yoga_mat', 'stickers')))
    or approved.approval_version <> target_approval_version then raise exception 'Product approval changed' using errcode = '40001'; end if;
  select * into managed from private.printful_managed_items where product_id = product.id;
  select * into draft from private.printful_armory_drafts where item_id = managed.item_id for share;
  if not found or draft.published_at is null or draft.curation_approved_at is null
    or not draft.visible_to_all or draft.image_path is null then raise exception 'Published product copy is unavailable' using errcode = 'P0001'; end if;
  select * into variant from private.printful_catalog_variants
    where id = target_variant_id and product_id = product.id and store_id = '19050731' for share;
  if not found or variant.last_seen_revision <> current_revision or not variant.synced
    or variant.ignored is distinct from false or not variant.available or variant.availability_status <> 'active'
    or not variant.configuration_complete or variant.catalog_variant_id is null
    or variant.provider_external_id is null
    or variant.production_cost_min_cents is null or variant.production_cost_min_cents <> variant.production_cost_max_cents
    or variant.production_cost_currency <> 'USD' or variant.production_cost_source <> 'admin-reviewed-printful-ui'
    or variant.production_cost_configuration_fingerprint is distinct from variant.configuration_fingerprint
  then raise exception 'Selected product variant is not sale-ready' using errcode = 'P0001'; end if;

  if not exists (
    select 1 from private.printful_apparel_approved_variants approved_variant
    where approved_variant.product_id = product.id and approved_variant.variant_id = variant.id
      and approved_variant.approval_version = approved.approval_version
      and approved_variant.store_id = variant.store_id
      and approved_variant.external_product_id = product.external_product_id
      and approved_variant.sync_variant_id = variant.external_variant_id
      and approved_variant.provider_external_variant_id = variant.provider_external_id
      and approved_variant.catalog_variant_id = variant.catalog_variant_id
      and approved_variant.configuration_fingerprint = variant.configuration_fingerprint
      and approved_variant.production_cost_cents = variant.production_cost_min_cents
      and approved_variant.production_cost_observed_at = variant.production_cost_observed_at
      and approved_variant.production_cost_evidence_sha256 = variant.production_cost_evidence_sha256
  ) then raise exception 'Selected variant is outside the approved product manifest' using errcode = '40001'; end if;

  if target_quote is null or jsonb_typeof(target_quote) is distinct from 'object'
    or not (target_quote ?& array[
      'currency','source','complete','variantId','configurationFingerprint','designIdentityFingerprint',
      'catalogRevision','approvalVersion','addressSha256','address','createdAt','expiresAt',
      'subtotalCents','discountCents','shippingCents','taxCents','vatCents',
      'additionalFeeCents','fulfillmentFeeCents','digitizationCents','totalCents'
    ])
    or jsonb_typeof(target_quote -> 'complete') is distinct from 'boolean'
    or jsonb_typeof(target_quote -> 'currency') is distinct from 'string'
    or jsonb_typeof(target_quote -> 'source') is distinct from 'string'
    or jsonb_typeof(target_quote -> 'variantId') is distinct from 'string'
    or jsonb_typeof(target_quote -> 'configurationFingerprint') is distinct from 'string'
    or jsonb_typeof(target_quote -> 'designIdentityFingerprint') is distinct from 'string'
    or jsonb_typeof(target_quote -> 'catalogRevision') is distinct from 'string'
    or jsonb_typeof(target_quote -> 'approvalVersion') is distinct from 'number'
    or jsonb_typeof(target_quote -> 'addressSha256') is distinct from 'string'
    or target_quote ->> 'currency' is distinct from 'USD'
    or target_quote ->> 'source' is distinct from 'printful-order-estimate'
    or target_quote ->> 'complete' is distinct from 'true'
    or jsonb_typeof(target_quote -> 'address') is distinct from 'object'
    or jsonb_typeof(target_quote -> 'createdAt') is distinct from 'string'
    or jsonb_typeof(target_quote -> 'expiresAt') is distinct from 'string'
    or jsonb_typeof(target_quote -> 'subtotalCents') is distinct from 'number'
    or jsonb_typeof(target_quote -> 'discountCents') is distinct from 'number'
    or jsonb_typeof(target_quote -> 'shippingCents') is distinct from 'number'
    or jsonb_typeof(target_quote -> 'taxCents') is distinct from 'number'
    or jsonb_typeof(target_quote -> 'vatCents') is distinct from 'number'
    or jsonb_typeof(target_quote -> 'additionalFeeCents') is distinct from 'number'
    or jsonb_typeof(target_quote -> 'fulfillmentFeeCents') is distinct from 'number'
    or jsonb_typeof(target_quote -> 'digitizationCents') is distinct from 'number'
    or jsonb_typeof(target_quote -> 'totalCents') is distinct from 'number'
  then raise exception 'Complete USD quote required' using errcode = 'P0001'; end if;
  if coalesce(target_quote ->> 'variantId', '') <> target_variant_id::text
    or coalesce(target_quote ->> 'configurationFingerprint', '') <> variant.configuration_fingerprint
    or coalesce(target_quote ->> 'designIdentityFingerprint', '') !~ '^[0-9a-f]{64}$'
    or coalesce(target_quote ->> 'catalogRevision', '') <> current_revision::text
    or coalesce(target_quote ->> 'approvalVersion', '') <> approved.approval_version::text
    or coalesce(target_quote ->> 'addressSha256', '') <> target_address_sha256 then
    raise exception 'Quote binding changed' using errcode = '40001';
  end if;
  if (target_quote ->> 'address')::jsonb is distinct from address then
    raise exception 'Quote address does not match checkout' using errcode = '40001';
  end if;
  if target_quote is null or jsonb_typeof(target_quote) <> 'object'
    or (target_quote ->> 'createdAt') is null or (target_quote ->> 'expiresAt') is null then
    raise exception 'Quote timestamps are required' using errcode = '22023';
  end if;
  created_at := (target_quote ->> 'createdAt')::timestamptz;
  expires_at := (target_quote ->> 'expiresAt')::timestamptz;
  if created_at > now() or created_at < now() - interval '10 minutes' or expires_at <= now()
    or expires_at > created_at + interval '45 minutes' then raise exception 'Quote expired' using errcode = 'P0001'; end if;

  quote_currency := target_quote ->> 'currency';
  if (target_quote ->> 'subtotalCents') is null or (target_quote ->> 'subtotalCents') !~ '^(0|[1-9][0-9]{0,8})$'
    or (target_quote ->> 'discountCents') is null or (target_quote ->> 'discountCents') !~ '^(0|[1-9][0-9]{0,8})$'
    or (target_quote ->> 'shippingCents') is null or (target_quote ->> 'shippingCents') !~ '^(0|[1-9][0-9]{0,8})$'
    or (target_quote ->> 'taxCents') is null or (target_quote ->> 'taxCents') !~ '^(0|[1-9][0-9]{0,8})$'
    or (target_quote ->> 'vatCents') is null or (target_quote ->> 'vatCents') !~ '^(0|[1-9][0-9]{0,8})$'
    or (target_quote ->> 'additionalFeeCents') is null or (target_quote ->> 'additionalFeeCents') !~ '^(0|[1-9][0-9]{0,8})$'
    or (target_quote ->> 'fulfillmentFeeCents') is null or (target_quote ->> 'fulfillmentFeeCents') !~ '^(0|[1-9][0-9]{0,8})$'
    or (target_quote ->> 'digitizationCents') is null or (target_quote ->> 'digitizationCents') !~ '^(0|[1-9][0-9]{0,8})$'
    or (target_quote ->> 'totalCents') is null or (target_quote ->> 'totalCents') !~ '^[1-9][0-9]{0,8}$'
  then raise exception 'Malformed quote cost facts' using errcode = '22023'; end if;
  subtotal_cents := (target_quote ->> 'subtotalCents')::integer;
  discount_cents := (target_quote ->> 'discountCents')::integer;
  shipping_cents := (target_quote ->> 'shippingCents')::integer;
  tax_cents := (target_quote ->> 'taxCents')::integer;
  vat_cents := (target_quote ->> 'vatCents')::integer;
  additional_fee_cents := (target_quote ->> 'additionalFeeCents')::integer;
  fulfillment_fee_cents := (target_quote ->> 'fulfillmentFeeCents')::integer;
  digitization_cents := (target_quote ->> 'digitizationCents')::integer;
  total_cents := (target_quote ->> 'totalCents')::integer;
  insert into private.printful_apparel_orders (
    id, product_id, item_id, variant_id, approval_version, classification, accessory_type, catalog_revision,
    external_product_id, sync_variant_id, provider_external_variant_id, catalog_variant_id, configuration_fingerprint, design_identity_fingerprint,
    item_title, variant_label, variant_color, variant_size, guest_email, quoted_address,
    quote_address_sha256, status_token_sha256, status_token_expires_at,
    customer_price_cents, quote_currency, quote_subtotal_cents, quote_discount_cents,
    quote_shipping_cents, quote_tax_cents, quote_vat_cents, quote_additional_fee_cents,
    quote_fulfillment_fee_cents, quote_digitization_cents, quote_total_cents,
    quote_cost_facts_complete, quote_created_at, quote_expires_at, provider_external_id
  ) values (
    target_order_id, product.id, managed.item_id, variant.id, approved.approval_version,
    approved.classification, approved.accessory_type, current_revision,
    product.external_product_id, variant.external_variant_id, variant.provider_external_id, variant.catalog_variant_id, variant.configuration_fingerprint,
    target_quote ->> 'designIdentityFingerprint',
    draft.title, variant.provider_name, variant.color, variant.size, email, address,
    target_address_sha256, target_status_token_sha256, target_status_token_expires_at,
    draft.price_cents, quote_currency, subtotal_cents, discount_cents, shipping_cents,
    tax_cents, vat_cents, additional_fee_cents, fulfillment_fee_cents, digitization_cents,
    total_cents, true, created_at, expires_at, replace(target_order_id::text, '-', '')
  );
  insert into private.printful_apparel_fulfillment_outbox (order_id, status)
  values (target_order_id, 'awaiting_payment');
  return target_order_id;
end;
$$;
revoke all on function private.create_printful_apparel_checkout_intent_unfiltered(uuid, uuid, uuid, bigint, bigint, text, jsonb, text, text, timestamptz, jsonb) from public, anon, authenticated, service_role;

-- The worker receives current class and subtype alongside its claimed exact variant.
create or replace function public.get_printful_apparel_fulfillment_context(
  target_order_id uuid,
  target_worker_id uuid,
  target_lease_generation bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  order_row private.printful_apparel_orders%rowtype;
  job private.printful_apparel_fulfillment_outbox%rowtype;
  product private.printful_catalog_products%rowtype;
  variant private.printful_catalog_variants%rowtype;
  approval private.printful_apparel_products%rowtype;
  sales private.printful_apparel_sales_state%rowtype;
begin
  select * into job from private.printful_apparel_fulfillment_outbox
    where order_id = target_order_id for share;
  if not found or job.lease_owner is distinct from target_worker_id
    or job.lease_generation is distinct from target_lease_generation or job.lease_expires_at <= now() then return null; end if;
  select * into order_row from private.printful_apparel_orders where id = target_order_id for share;
  if not found then return null; end if;
  select * into product from private.printful_catalog_products where id = order_row.product_id for share;
  select * into variant from private.printful_catalog_variants where id = order_row.variant_id for share;
  select * into approval from private.printful_apparel_products where product_id = order_row.product_id for share;
  select * into sales from private.printful_apparel_sales_state where singleton for share;
  if not found then return null; end if;
  return jsonb_build_object(
    'order', jsonb_build_object(
      'id', order_row.id, 'status', order_row.status, 'storeId', order_row.store_id,
      'productId', order_row.product_id, 'itemId', order_row.item_id, 'variantId', order_row.variant_id,
      'approvalVersion', order_row.approval_version, 'catalogRevision', order_row.catalog_revision,
      'externalProductId', order_row.external_product_id, 'syncVariantId', order_row.sync_variant_id,
      'catalogVariantId', order_row.catalog_variant_id,
      'providerExternalVariantId', order_row.provider_external_variant_id,
      'configurationFingerprint', order_row.configuration_fingerprint,
      'designIdentityFingerprint', order_row.design_identity_fingerprint,
      'providerExternalId', order_row.provider_external_id, 'providerOrderId', order_row.provider_order_id,
      'stripePaymentIntentId', order_row.stripe_payment_intent_id, 'stripePaidCents', order_row.stripe_paid_cents,
      'stripeNetRevenueCents', order_row.stripe_net_revenue_cents, 'stripeLivemode', order_row.stripe_livemode,
      'quoteTotalCents', order_row.quote_total_cents, 'finalQuoteTotalCents', order_row.final_quote_total_cents,
      'address', coalesce(order_row.final_stripe_address, order_row.quoted_address),
      'customerPriceCents', order_row.customer_price_cents
    ),
    'approval', jsonb_build_object(
      'enabled', approval.enabled, 'classification', approval.classification, 'accessoryType', approval.accessory_type,
      'version', approval.approval_version
    ),
    'catalog', jsonb_build_object(
      'storeId', product.store_id, 'externalProductId', product.external_product_id,
      'revision', product.last_seen_revision, 'ignored', product.ignored,
      'variantId', variant.id, 'syncVariantId', variant.external_variant_id,
      'externalVariantId', variant.provider_external_id, 'catalogVariantId', variant.catalog_variant_id,
      'synced', variant.synced, 'ignoredVariant', variant.ignored,
      'availabilityStatus', variant.availability_status,
      'configurationFingerprint', variant.configuration_fingerprint,
      'configurationComplete', variant.configuration_complete
    ),
    'sales', jsonb_build_object('mode', sales.mode, 'fulfillmentEnabled', sales.fulfillment_enabled)
  );
end;
$$;
revoke all on function public.get_printful_apparel_fulfillment_context(uuid, uuid, bigint) from public, anon, authenticated;



-- Recreate the claim row with the trusted approval type; callers fail closed on old/missing fields.
DROP FUNCTION IF EXISTS public.claim_printful_apparel_fulfillment_jobs(uuid, integer);
create or replace function public.claim_printful_apparel_fulfillment_jobs(target_worker_id uuid, target_lease_seconds integer)
returns table (
  order_id uuid,
  lease_generation bigint,
  lease_expires_at timestamptz,
  status text,
  provider_external_id text,
  provider_order_id text,
  sync_variant_id text,
  external_product_id text,
  provider_external_variant_id text,
  catalog_variant_id text,
  variant_id uuid,
  configuration_fingerprint text,
  design_identity_fingerprint text,
  item_title text,
  variant_label text,
  quantity integer,
  guest_email text,
  address jsonb,
  customer_price_cents integer,
  stripe_net_revenue_cents integer,
  quote_total_cents integer,
  final_quote_total_cents integer,
  stripe_payment_intent_id text,
  stripe_session_id text,
  stripe_paid_cents integer,
  stripe_livemode boolean,
  final_stripe_address jsonb,
  quote_expires_at timestamptz,
  approval_version bigint,
  catalog_revision bigint,
  stripe_event_id text,
  final_stripe_address_verified boolean,
  classification text,
  accessory_type text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  candidate uuid;
begin
  if target_worker_id is null or target_lease_seconds not between 30 and 300 then
    raise exception 'Invalid fulfillment lease' using errcode = '22023';
  end if;
  if not exists (select 1 from private.printful_apparel_sales_state state
      where state.singleton and state.mode = 'printful_apparel_only' and state.fulfillment_enabled) then
    return;
  end if;
  select job.order_id into candidate
  from private.printful_apparel_fulfillment_outbox job
  join private.printful_apparel_orders order_row on order_row.id = job.order_id
  where job.status in ('awaiting_net', 'awaiting_address_quote', 'queued', 'create_unknown', 'draft_created', 'quote_pending', 'confirm_unknown', 'confirmed', 'partial')
    and job.next_attempt_at <= now()
    and (job.lease_expires_at is null or job.lease_expires_at <= now())
    and order_row.status in ('paid_waiting_net', 'paid_waiting_address_quote', 'queued', 'create_unknown', 'draft_created', 'quote_pending', 'confirm_unknown', 'confirmed', 'partial')
  order by job.next_attempt_at, job.order_id
  for update of job skip locked limit 1;
  if candidate is null then return; end if;
  update private.printful_apparel_fulfillment_outbox job set
    lease_owner = target_worker_id, lease_generation = job.lease_generation + 1,
    lease_expires_at = now() + make_interval(secs => target_lease_seconds),
    attempts = least(job.attempts + 1, 1000), updated_at = now()
  where job.order_id = candidate;
  return query select order_row.id, job.lease_generation, job.lease_expires_at, order_row.status,
    order_row.provider_external_id, order_row.provider_order_id, order_row.sync_variant_id,
    order_row.external_product_id, order_row.provider_external_variant_id,
    order_row.catalog_variant_id, order_row.variant_id, order_row.configuration_fingerprint,
    order_row.design_identity_fingerprint,
    order_row.item_title, order_row.variant_label, order_row.quantity::integer, order_row.guest_email,
    coalesce(order_row.final_stripe_address, order_row.quoted_address), order_row.customer_price_cents,
    order_row.stripe_net_revenue_cents, order_row.quote_total_cents, order_row.final_quote_total_cents,
    order_row.stripe_payment_intent_id, order_row.stripe_session_id, order_row.stripe_paid_cents,
    order_row.stripe_livemode, order_row.final_stripe_address, order_row.quote_expires_at,
    order_row.approval_version, order_row.catalog_revision, order_row.stripe_event_id,
    order_row.final_stripe_address is not null, order_row.classification, order_row.accessory_type
  from private.printful_apparel_orders order_row
  join private.printful_apparel_fulfillment_outbox job on job.order_id = order_row.id
  where order_row.id = candidate;
end;
$$;
revoke all on function public.claim_printful_apparel_fulfillment_jobs(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_printful_apparel_fulfillment_jobs(uuid, integer) to service_role;

-- Recheck the sale approval when binding the session, after the external session call.
create or replace function public.bind_printful_apparel_checkout_session(target_order_id uuid, target_session_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_order private.printful_apparel_orders%rowtype;
  current_approval private.printful_apparel_products%rowtype;
  current_state private.printful_apparel_sales_state%rowtype;
begin
  if target_session_id !~ '^cs_[A-Za-z0-9_]{8,240}$' then return false; end if;
  select * into current_order from private.printful_apparel_orders where id = target_order_id for update;
  if not found then return false; end if;
  select * into current_state from private.printful_apparel_sales_state where singleton for share;
  if not found or current_state.mode <> 'printful_apparel_only' or not current_state.sales_enabled or
    not current_state.fulfillment_enabled then return false; end if;
  select * into current_approval from private.printful_apparel_products
    where product_id = current_order.product_id for share;
  if not found or not current_approval.enabled or current_approval.approval_version <> current_order.approval_version or
    not ((current_approval.classification = 'apparel' and current_approval.accessory_type is null) or
      (current_approval.classification = 'accessory' and current_approval.accessory_type in (
        'hydration_bottle', 'drawstring_bag', 'gym_bag', 'yoga_mat', 'stickers'
      ))) then return false; end if;
  if current_order.stripe_session_id is not null then return current_order.stripe_session_id = target_session_id; end if;
  if current_order.status <> 'quoted' then return false; end if;
  update private.printful_apparel_orders set stripe_session_id = target_session_id, status = 'checkout_open', updated_at = now()
    where id = target_order_id and stripe_session_id is null;
  update private.printful_apparel_fulfillment_outbox set status = 'awaiting_payment', updated_at = now()
    where order_id = target_order_id;
  return found;
end;
$$;
revoke all on function public.bind_printful_apparel_checkout_session(uuid, text) from public, anon, authenticated;
grant execute on function public.bind_printful_apparel_checkout_session(uuid, text) to service_role;

