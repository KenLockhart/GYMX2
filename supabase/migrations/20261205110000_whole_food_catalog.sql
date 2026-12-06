-- Forward USDA whole-food catalog foundation, rebased after current Nutrition workspace/signup.
-- Keep nutrition_foods as the single food identity table. Existing owner-owned foods and recipe
-- snapshots stay intact; shared catalog rows are read only through narrow SECURITY DEFINER RPCs.
-- This migration deliberately replaces the unreleased one-argument Phase 1A import contract with
-- pinned artifact provenance, release ordering, and a separate revision-checked private-copy RPC.

alter table public.nutrition_foods
  alter column owner_id drop not null,
  add column catalog_source text not null default 'nutritionist',
  add column catalog_status text not null default 'private',
  add column created_by uuid references public.profiles (id) on delete set null,
  add column fdc_id bigint,
  add column usda_data_type text,
  add column category text not null default 'other',
  add column subcategory text,
  add column allergens text[] not null default array['unknown']::text[],
  add column allergen_review_status text not null default 'unknown',
  add column is_single_ingredient_confirmed boolean not null default false,
  add column nutrients_per_100g jsonb not null default
    '{"energy_kcal":null,"protein_g":null,"carbohydrate_g":null,"fiber_g":null,"sugar_g":null,"fat_g":null,"saturated_fat_g":null,"sodium_mg":null}'::jsonb,
  add column full_nutrients jsonb not null default '{}'::jsonb,
  add column portions_grams jsonb not null default '[]'::jsonb,
  add column catalog_revision integer not null default 1,
  -- A trusted whole-food write sets this to the revision whose catalog facts it reconciled.
  -- Raw legacy edits cannot write this column and therefore invalidate catalog eligibility.
  add column catalog_facts_revision integer not null default 0,
  add column submitted_revision integer,
  add column catalog_source_food_id uuid,
  add column catalog_source_revision integer,
  add column test_author_content boolean not null default false,
  add column usda_import_payload jsonb,
  add column usda_import_hash text,
  add column usda_import_provenance jsonb,
  add column usda_candidate_payload jsonb,
  add column usda_candidate_hash text,
  add column usda_candidate_provenance jsonb,
  add column usda_candidate_revision integer,
  add column usda_candidate_counter integer not null default 0,
  -- A Nutritionist's private copy records its exact approved source snapshot. These fields
  -- are distinct from the ownerless publication projection lineage above.
  add column copied_from_food_id uuid,
  add column copied_from_revision integer;

-- Historical rows remain private and are deliberately unconfirmed. No label-volume-to-gram
-- density is inferred. Recipe snapshots continue to use the old fields unchanged.
update public.nutrition_foods
set catalog_source = 'nutritionist',
    catalog_status = 'private',
    created_by = owner_id,
    category = 'other',
    subcategory = null,
    allergens = array['unknown']::text[],
    allergen_review_status = 'unknown',
    is_single_ingredient_confirmed = false,
    nutrients_per_100g =
      '{"energy_kcal":null,"protein_g":null,"carbohydrate_g":null,"fiber_g":null,"sugar_g":null,"fat_g":null,"saturated_fat_g":null,"sodium_mg":null}'::jsonb,
    full_nutrients = '{}'::jsonb,
    portions_grams = '[]'::jsonb,
    catalog_revision = 1,
    submitted_revision = null,
    test_author_content = exists (
      select 1 from private.nutrition_test_authoring_grants g
      where g.user_id = nutrition_foods.owner_id and g.status = 'active'
    ) or exists (
      select 1 from private.nutrition_test_authoring_events e
      where e.target_user_id = nutrition_foods.owner_id and e.action = 'granted'
    );

create function private.valid_whole_food_nutrients(p_values jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  nutrient_key text;
  nutrient_value jsonb;
begin
  if p_values is null then return false; end if;
  if jsonb_typeof(p_values) <> 'object' then return false; end if;
  if (select count(*) from jsonb_object_keys(p_values)) <> 8 then return false; end if;
  foreach nutrient_key in array array[
    'energy_kcal', 'protein_g', 'carbohydrate_g', 'fiber_g',
    'sugar_g', 'fat_g', 'saturated_fat_g', 'sodium_mg'
  ] loop
    nutrient_value := p_values -> nutrient_key;
    if nutrient_value is null or jsonb_typeof(nutrient_value) not in ('number', 'null') then
      return false;
    end if;
    if jsonb_typeof(nutrient_value) = 'number'
       and (nutrient_value::text::numeric < 0 or nutrient_value::text::numeric > 1000000) then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

create function private.valid_whole_food_full_nutrients(p_values jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  nutrient_item jsonb;
  nutrient_key text;
  amount_value jsonb;
begin
  if p_values is null then return false; end if;
  if jsonb_typeof(p_values) <> 'object' then return false; end if;
  if (select count(*) from jsonb_object_keys(p_values)) > 500 then return false; end if;
  for nutrient_key, nutrient_item in select key, value from jsonb_each(p_values) loop
    if char_length(btrim(nutrient_key)) not between 1 and 40
       or jsonb_typeof(nutrient_item) <> 'object'
       or not (nutrient_item ? 'amount')
       or not (nutrient_item ? 'unit')
       or jsonb_typeof(nutrient_item -> 'unit') <> 'string'
       or char_length(btrim(nutrient_item ->> 'unit')) not between 1 and 24
       or (nutrient_item ? 'name' and jsonb_typeof(nutrient_item -> 'name') <> 'string') then
      return false;
    end if;
    amount_value := nutrient_item -> 'amount';
    if jsonb_typeof(amount_value) not in ('number', 'null') then return false; end if;
    if jsonb_typeof(amount_value) = 'number'
       and (amount_value::text::numeric < 0 or amount_value::text::numeric > 1000000) then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

create function private.valid_whole_food_portions(p_values jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  portion jsonb;
  grams numeric;
  label_value text;
begin
  if p_values is null then return false; end if;
  if jsonb_typeof(p_values) <> 'array' then return false; end if;
  if jsonb_array_length(p_values) > 200 then return false; end if;
  for portion in select value from jsonb_array_elements(p_values) as items(value) loop
    if jsonb_typeof(portion) <> 'object' then return false; end if;
    if (select count(*) from jsonb_object_keys(portion)) <> 2
       or not (portion ? 'label') or not (portion ? 'grams')
       or jsonb_typeof(portion -> 'label') <> 'string'
       or jsonb_typeof(portion -> 'grams') <> 'number' then
      return false;
    end if;
    label_value := btrim(portion ->> 'label');
    grams := (portion ->> 'grams')::numeric;
    if char_length(label_value) not between 1 and 80 or grams <= 0 or grams > 1000000 then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

create function private.valid_usda_import_provenance(p_value jsonb, p_data_type text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) <> 'object'
     or (select count(*) from jsonb_object_keys(p_value)) <> 5
     or not (p_value ? 'dataset') or not (p_value ? 'release')
     or not (p_value ? 'artifactSha256') or not (p_value ? 'mappingVersion')
     or not (p_value ? 'recordSha256')
     or jsonb_typeof(p_value -> 'dataset') is distinct from 'string'
     or jsonb_typeof(p_value -> 'release') is distinct from 'string'
     or jsonb_typeof(p_value -> 'artifactSha256') is distinct from 'string'
     or jsonb_typeof(p_value -> 'mappingVersion') is distinct from 'string'
     or jsonb_typeof(p_value -> 'recordSha256') is distinct from 'string' then
    return false;
  end if;
  if p_value ->> 'dataset' is distinct from p_data_type
     or p_value ->> 'mappingVersion' is distinct from 'gymx2-fdc-whole-food-v1'
     or coalesce(p_value ->> 'artifactSha256', '') !~ '^[A-Fa-f0-9]{64}$'
     or coalesce(p_value ->> 'recordSha256', '') !~ '^[A-Fa-f0-9]{64}$' then
    return false;
  end if;
  if p_data_type = 'Foundation' then
    if p_value ->> 'release' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
    perform (p_value ->> 'release')::date;
    return true;
  elsif p_data_type = 'SR Legacy' then
    if p_value ->> 'release' !~ '^[0-9]{4}-[0-9]{2}$' then return false; end if;
    perform make_date(substring(p_value ->> 'release' from 1 for 4)::integer,
      substring(p_value ->> 'release' from 6 for 2)::integer, 1);
    return true;
  end if;
  return false;
exception when others then
  return false;
end;
$$;

create function private.usda_release_order(p_provenance jsonb)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  release_value text := p_provenance ->> 'release';
  year_value integer;
  month_value integer;
  day_value integer := 0;
begin
  if release_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    year_value := substring(release_value from 1 for 4)::integer;
    month_value := substring(release_value from 6 for 2)::integer;
    day_value := substring(release_value from 9 for 2)::integer;
  elsif release_value ~ '^[0-9]{4}-[0-9]{2}$' then
    year_value := substring(release_value from 1 for 4)::integer;
    month_value := substring(release_value from 6 for 2)::integer;
  else
    return null;
  end if;
  if month_value not between 1 and 12 or day_value not between 0 and 31 then return null; end if;
  return year_value * 10000 + month_value * 100 + day_value;
exception when others then
  return null;
end;
$$;

create function private.valid_whole_food_allergens(p_allergens text[], p_review_status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_allergens is not null
    and cardinality(p_allergens) between 0 and 10
    and cardinality(p_allergens) = (select count(distinct tag) from unnest(p_allergens) as tags(tag))
    and not exists (
      select 1 from unnest(p_allergens) as tags(tag)
      where tag is null or tag not in (
        'milk', 'eggs', 'fish', 'shellfish', 'tree_nuts', 'peanuts', 'wheat', 'soy', 'sesame', 'unknown'
      )
    )
    and p_review_status in ('unknown', 'needs_review', 'reviewed')
    and case p_review_status
      when 'unknown' then p_allergens = array['unknown']::text[]
      when 'needs_review' then 'unknown' = any(p_allergens)
      when 'reviewed' then not ('unknown' = any(p_allergens))
      else false
    end;
$$;

revoke all on function private.valid_whole_food_nutrients(jsonb),
  private.valid_whole_food_full_nutrients(jsonb), private.valid_whole_food_portions(jsonb),
  private.valid_whole_food_allergens(text[], text), private.valid_usda_import_provenance(jsonb, text),
  private.usda_release_order(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.valid_whole_food_nutrients(jsonb),
  private.valid_whole_food_full_nutrients(jsonb), private.valid_whole_food_portions(jsonb),
  private.valid_whole_food_allergens(text[], text), private.valid_usda_import_provenance(jsonb, text),
  private.usda_release_order(jsonb) to authenticated, service_role;

alter table public.nutrition_foods
  add constraint nutrition_foods_catalog_source_check
    check (catalog_source in ('usda', 'admin', 'nutritionist')),
  add constraint nutrition_foods_catalog_status_check
    check (catalog_status in ('private', 'pending', 'approved', 'rejected', 'retired')),
  add constraint nutrition_foods_usda_type_check
    check (usda_data_type is null or usda_data_type in ('Foundation', 'SR Legacy')),
  add constraint nutrition_foods_fdc_id_check check (fdc_id is null or fdc_id > 0),
  add constraint nutrition_foods_category_check
    check (category in ('meat', 'poultry', 'seafood', 'produce', 'dairy_eggs', 'whole_grains',
      'legumes', 'nuts_seeds', 'spices_herbs', 'oils_fats', 'other')),
  add constraint nutrition_foods_subcategory_check
    check ((category = 'produce' and subcategory is not null and subcategory in ('vegetables', 'fruits'))
      or (category <> 'produce' and subcategory is null)),
  add constraint nutrition_foods_allergens_check
    check (private.valid_whole_food_allergens(allergens, allergen_review_status)),
  add constraint nutrition_foods_core_nutrients_check
    check (private.valid_whole_food_nutrients(nutrients_per_100g)),
  add constraint nutrition_foods_full_nutrients_check
    check (private.valid_whole_food_full_nutrients(full_nutrients)),
  add constraint nutrition_foods_portions_check
    check (private.valid_whole_food_portions(portions_grams)),
  add constraint nutrition_foods_catalog_revision_check
    check (catalog_revision > 0 and (submitted_revision is null or submitted_revision > 0)
      and catalog_facts_revision >= 0 and catalog_facts_revision <= catalog_revision
      and (catalog_source_revision is null or catalog_source_revision > 0)
      and (copied_from_revision is null or copied_from_revision > 0)
      and (usda_candidate_revision is null or usda_candidate_revision > 0)
      and usda_candidate_counter >= 0),
  add constraint nutrition_foods_catalog_source_shape_check check (
    (owner_id is not null and catalog_source = 'nutritionist'
      and catalog_status in ('private', 'pending', 'rejected')
      and fdc_id is null and usda_data_type is null
      and catalog_source_food_id is null and catalog_source_revision is null
      and ((copied_from_food_id is null and copied_from_revision is null)
        or (copied_from_food_id is not null and copied_from_revision is not null)))
    or
    (owner_id is null and catalog_source = 'usda'
      and catalog_status in ('pending', 'approved', 'rejected', 'retired')
      and fdc_id is not null and usda_data_type in ('Foundation', 'SR Legacy')
      and catalog_source_food_id is null and catalog_source_revision is null
      and copied_from_food_id is null and copied_from_revision is null)
    or
    (owner_id is null and catalog_source = 'admin'
      and catalog_status in ('approved', 'retired')
      and fdc_id is null and usda_data_type is null
      and catalog_source_food_id is null and catalog_source_revision is null
      and copied_from_food_id is null and copied_from_revision is null)
    or
    (owner_id is null and catalog_source = 'nutritionist'
      and catalog_status in ('approved', 'retired')
      and fdc_id is null and usda_data_type is null
      and catalog_source_food_id is not null and catalog_source_revision is not null
      and copied_from_food_id is null and copied_from_revision is null)
  ),
  add constraint nutrition_foods_submission_revision_check
    check (catalog_status <> 'pending' or catalog_source <> 'nutritionist'
      or submitted_revision = catalog_revision),
  add constraint nutrition_foods_usda_payload_check
    check ((catalog_source <> 'usda') or (usda_import_payload is not null and usda_import_hash is not null
      and private.valid_usda_import_provenance(usda_import_provenance, usda_data_type))),
  add constraint nutrition_foods_usda_candidate_check
    check ((usda_candidate_payload is null and usda_candidate_hash is null and usda_candidate_revision is null
      and usda_candidate_provenance is null)
      or (usda_candidate_payload is not null and usda_candidate_hash is not null
        and usda_candidate_revision is not null
        and private.valid_usda_import_provenance(usda_candidate_provenance, usda_data_type)));

create unique index nutrition_foods_fdc_id_unique
  on public.nutrition_foods (fdc_id) where fdc_id is not null;
create unique index nutrition_foods_private_usda_copy_unique
  on public.nutrition_foods (owner_id, copied_from_food_id, copied_from_revision)
  where owner_id is not null and copied_from_food_id is not null;
create unique index nutrition_foods_catalog_projection_revision_unique
  on public.nutrition_foods (catalog_source_food_id, catalog_source_revision)
  where catalog_source = 'nutritionist' and owner_id is null;
create index nutrition_foods_catalog_owner_status_idx
  on public.nutrition_foods (owner_id, catalog_status, updated_at desc);
create index nutrition_foods_catalog_search_idx
  on public.nutrition_foods using gin (to_tsvector('simple'::regconfig, name));

create table public.nutrition_food_catalog_reviews (
  id uuid primary key default gen_random_uuid(),
  source_food_id uuid not null,
  source_revision integer not null check (source_revision > 0),
  review_kind text not null check (review_kind in ('nutritionist_submission', 'usda_import', 'usda_refresh', 'admin_created')),
  decision text not null check (decision in ('pending', 'approved', 'rejected', 'stale')),
  submitted_by uuid,
  submitted_at timestamptz not null default now(),
  submitted_snapshot jsonb not null check (jsonb_typeof(submitted_snapshot) = 'object'),
  submitted_snapshot_hash text not null,
  published_food_id uuid,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text not null default '' check (char_length(review_note) <= 500),
  reviewed_allergens text[],
  reviewed_allergen_status text,
  reviewed_single_ingredient boolean,
  check (
    (decision = 'pending' and reviewed_by is null and reviewed_at is null)
    or (decision <> 'pending' and reviewed_at is not null)
  )
);
create index nutrition_food_catalog_reviews_pending_idx
  on public.nutrition_food_catalog_reviews (submitted_at, id) where decision = 'pending';
create index nutrition_food_catalog_reviews_source_idx
  on public.nutrition_food_catalog_reviews (source_food_id, source_revision desc);
create unique index nutrition_food_catalog_reviews_nutritionist_submission_unique
  on public.nutrition_food_catalog_reviews (source_food_id, source_revision)
  where review_kind = 'nutritionist_submission';
alter table public.nutrition_food_catalog_reviews enable row level security;
revoke all on public.nutrition_food_catalog_reviews from public, anon, authenticated, service_role;

create function private.whole_food_snapshot(p_food public.nutrition_foods)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'name', p_food.name,
    'category', p_food.category,
    'subcategory', p_food.subcategory,
    'allergens', p_food.allergens,
    'allergen_review_status', p_food.allergen_review_status,
    'is_single_ingredient_confirmed', p_food.is_single_ingredient_confirmed,
    'nutrients_per_100g', p_food.nutrients_per_100g,
    'full_nutrients', p_food.full_nutrients,
    'portions_grams', p_food.portions_grams,
    'basis_kind', p_food.basis_kind,
    'basis_amount', p_food.basis_amount,
    'basis_unit', p_food.basis_unit,
    'brand', p_food.brand,
    'serving_label', p_food.serving_label,
    'serving_mass_g', p_food.serving_mass_g,
    'serving_volume_ml', p_food.serving_volume_ml,
    'copied_from_food_id', p_food.copied_from_food_id,
    'copied_from_revision', p_food.copied_from_revision,
    'nutrients', p_food.nutrients,
    'allergen_statement', p_food.allergen_statement,
    'dietary_tags', p_food.dietary_tags
  );
$$;

create function private.whole_food_catalog_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  content_changed boolean;
  canonical_food_write boolean;
  raw_legacy_content_edit boolean;
  caller uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    if coalesce(auth.role(), '') = 'service_role' then
      if new.owner_id is not null or new.catalog_source <> 'usda'
         or new.catalog_status <> 'pending' or new.fdc_id is null then
        raise exception 'USDA import rows must be ownerless pending catalog records' using errcode = '42501';
      end if;
      new.catalog_facts_revision := new.catalog_revision;
      new.created_by := null;
      new.test_author_content := false;
    elsif (select private.is_admin()) then
      if new.owner_id is not null or new.catalog_source not in ('admin', 'nutritionist') then
        raise exception 'Admin catalog writes must be global catalog records' using errcode = '42501';
      end if;
      if new.catalog_source = 'nutritionist' and not exists (
        select 1 from public.nutrition_food_catalog_reviews r
        join public.nutrition_foods source on source.id = r.source_food_id
        where r.source_food_id = new.catalog_source_food_id
          and r.source_revision = new.catalog_source_revision
          and r.review_kind = 'nutritionist_submission' and r.decision = 'pending'
          and source.owner_id is not null and source.catalog_source = 'nutritionist'
          and source.catalog_status = 'pending'
          and source.catalog_revision = r.source_revision
          and source.submitted_revision = r.source_revision
      ) then
        raise exception 'Shared nutritionist foods require an exact pending review' using errcode = '42501';
      end if;
      new.created_by := coalesce(new.created_by, caller);
      new.catalog_facts_revision := new.catalog_revision;
      new.test_author_content := false;
    elsif caller is not null and new.owner_id = caller and new.catalog_source = 'nutritionist'
      and new.catalog_status in ('private', 'pending', 'rejected')
      and (select private.can_manage_private_nutrition_drafts(caller)) then
      if (new.copied_from_food_id is null) <> (new.copied_from_revision is null) then
        raise exception 'USDA copy lineage must be complete' using errcode = '22023';
      end if;
      if new.copied_from_food_id is not null and not exists (
        select 1 from public.nutrition_foods source
        where source.id = new.copied_from_food_id and source.owner_id is null
          and source.catalog_source = 'usda' and source.catalog_status = 'approved'
          and source.catalog_revision = new.copied_from_revision
          and source.catalog_facts_revision = source.catalog_revision
          and source.is_single_ingredient_confirmed
          and source.allergen_review_status = 'reviewed'
          and new.name is not distinct from source.name
          and new.brand is not distinct from source.brand
          and new.basis_kind = 'per_100g' and new.basis_amount = 100 and new.basis_unit = 'g'
          and new.serving_label = '' and new.serving_mass_g is null and new.serving_volume_ml is null
          and new.nutrients is not distinct from source.nutrients_per_100g
          and new.allergen_statement is not distinct from source.allergen_statement
          and new.dietary_tags is not distinct from source.dietary_tags
          and new.is_favorite is false
          and new.category is not distinct from source.category
          and new.subcategory is not distinct from source.subcategory
          and new.allergens is not distinct from source.allergens
          and new.allergen_review_status = 'reviewed'
          and new.is_single_ingredient_confirmed is true
          and new.nutrients_per_100g is not distinct from source.nutrients_per_100g
          and new.full_nutrients is not distinct from source.full_nutrients
          and new.portions_grams is not distinct from source.portions_grams
      ) then
        raise exception 'USDA copy must match the exact current approved source snapshot' using errcode = '42501';
      end if;
      if new.catalog_facts_revision not in (0, new.catalog_revision) then
        raise exception 'Food fact revision is server-managed' using errcode = '42501';
      end if;
      new.created_by := caller;
      new.test_author_content := case
        when new.copied_from_food_id is not null
          then (select private.has_nutrition_test_authoring_access())
        else (select private.has_nutrition_test_authoring_access())
          and not (select private.has_professional_capability(caller, 'nutrition_education'))
      end;
    elsif caller is null
      and session_user in ('postgres', 'supabase_admin')
      and coalesce(current_setting('role', true), 'none') in ('none', 'postgres', 'supabase_admin') then
      -- Trusted migration/test fixtures are allowed to seed owner-scoped legacy rows.
      if new.owner_id is null or new.catalog_source <> 'nutritionist' then
        raise exception 'Trusted fixtures may only seed owner-scoped legacy rows' using errcode = '42501';
      end if;
      new.created_by := coalesce(new.created_by, new.owner_id);
      new.test_author_content := exists (
        select 1 from private.nutrition_test_authoring_grants g
        where g.user_id = new.owner_id and g.status = 'active'
      ) or exists (
        select 1 from private.nutrition_test_authoring_events e
        where e.target_user_id = new.owner_id and e.action = 'granted'
      );
    else
      raise exception 'Nutrition food ownership or authoring capability required' using errcode = '42501';
    end if;
    new.catalog_revision := greatest(coalesce(new.catalog_revision, 1), 1);
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.created_by is not null and new.created_by is null
       and (to_jsonb(new) - 'created_by' - 'updated_at')
         is not distinct from (to_jsonb(old) - 'created_by' - 'updated_at') then
      -- ON DELETE SET NULL preserves a shared food when its creator account is deleted.
      -- The creator is provenance, not part of the immutable food content revision.
      return new;
    end if;

    content_changed := (new.name, new.brand, new.basis_kind, new.basis_amount, new.basis_unit,
      new.serving_label, new.serving_mass_g, new.serving_volume_ml, new.nutrients,
      new.allergen_statement, new.dietary_tags, new.category, new.subcategory, new.allergens,
      new.allergen_review_status, new.is_single_ingredient_confirmed, new.nutrients_per_100g,
      new.full_nutrients, new.portions_grams, new.catalog_facts_revision, new.usda_data_type,
      new.usda_import_payload, new.usda_import_hash, new.usda_import_provenance)
      is distinct from
      (old.name, old.brand, old.basis_kind, old.basis_amount, old.basis_unit,
      old.serving_label, old.serving_mass_g, old.serving_volume_ml, old.nutrients,
      old.allergen_statement, old.dietary_tags, old.category, old.subcategory, old.allergens,
      old.allergen_review_status, old.is_single_ingredient_confirmed, old.nutrients_per_100g,
      old.full_nutrients, old.portions_grams, old.catalog_facts_revision, old.usda_data_type,
      old.usda_import_payload, old.usda_import_hash, old.usda_import_provenance);

    canonical_food_write := caller is not null and old.owner_id = caller
      and old.catalog_source = 'nutritionist'
      and new.catalog_facts_revision = old.catalog_revision + 1;
    raw_legacy_content_edit := caller is not null and old.owner_id = caller
      and old.catalog_source = 'nutritionist' and content_changed and not canonical_food_write;

    if coalesce(auth.role(), '') = 'service_role' then
      if old.catalog_source <> 'usda' or new.catalog_source <> 'usda'
         or old.owner_id is not null or new.owner_id is not null then
        raise exception 'Service imports may only reconcile USDA catalog rows' using errcode = '42501';
      end if;
    elsif (select private.is_admin()) then
      null;
    elsif caller is not null and old.owner_id = caller and new.owner_id = caller
      and old.catalog_source = 'nutritionist' and new.catalog_source = 'nutritionist'
      and (select private.can_manage_private_nutrition_drafts(caller)) then
      if (new.created_by, new.fdc_id, new.usda_data_type, new.catalog_source_food_id,
          new.catalog_source_revision, new.copied_from_food_id, new.copied_from_revision,
          new.test_author_content)
         is distinct from
         (old.created_by, old.fdc_id, old.usda_data_type, old.catalog_source_food_id,
          old.catalog_source_revision, old.copied_from_food_id, old.copied_from_revision,
          old.test_author_content) then
        raise exception 'Catalog provenance and ownership are server-managed' using errcode = '42501';
      end if;
      if new.catalog_facts_revision is distinct from old.catalog_facts_revision
         and new.catalog_facts_revision <> old.catalog_revision + 1 then
        raise exception 'Food fact revision is server-managed' using errcode = '42501';
      end if;
      if not content_changed and (new.catalog_status, new.submitted_revision)
         is distinct from (old.catalog_status, old.submitted_revision)
         and not (new.catalog_status = 'pending' and new.submitted_revision = old.catalog_revision) then
        raise exception 'Catalog review status is server-managed' using errcode = '42501';
      end if;
    elsif caller is null
      and session_user in ('postgres', 'supabase_admin')
      and coalesce(current_setting('role', true), 'none') in ('none', 'postgres', 'supabase_admin') then
      null;
    else
      raise exception 'Nutrition food ownership or authoring capability required' using errcode = '42501';
    end if;

    if raw_legacy_content_edit then
      -- Legacy label facts are not guaranteed to be per-100-gram whole-food facts. Drop
      -- the catalog assertions rather than leave stale facts eligible for new plans.
      new.is_single_ingredient_confirmed := false;
      new.allergens := array['unknown']::text[];
      new.allergen_review_status := 'unknown';
      new.nutrients_per_100g := '{"energy_kcal":null,"protein_g":null,"carbohydrate_g":null,"fiber_g":null,"sugar_g":null,"fat_g":null,"saturated_fat_g":null,"sodium_mg":null}'::jsonb;
      new.full_nutrients := '{}'::jsonb;
      new.portions_grams := '[]'::jsonb;
      new.catalog_facts_revision := old.catalog_revision + 1;
    end if;

    if content_changed then
      new.catalog_revision := greatest(
        old.catalog_revision + 1,
        coalesce(new.catalog_revision, old.catalog_revision + 1)
      );
      if canonical_food_write or raw_legacy_content_edit then
        new.catalog_facts_revision := new.catalog_revision;
      end if;
      if old.catalog_source = 'nutritionist' and old.catalog_status = 'pending'
         and new.catalog_status = 'pending' then
        new.catalog_status := 'private';
        new.submitted_revision := null;
      end if;
      if old.catalog_source = 'nutritionist' and old.catalog_status = 'pending'
         and old.submitted_revision is not null then
        update public.nutrition_food_catalog_reviews
        set decision = 'stale', reviewed_at = now(),
            review_note = 'The food changed after submission; submit the new revision for review.'
        where source_food_id = old.id and source_revision = old.submitted_revision
          and review_kind = 'nutritionist_submission' and decision = 'pending';
      end if;
    else
      new.catalog_revision := old.catalog_revision;
    end if;

    if old.catalog_source = 'nutritionist' and new.catalog_source = 'nutritionist'
       and new.catalog_status = 'pending'
       and new.submitted_revision is distinct from new.catalog_revision then
      raise exception 'Pending review must match the exact current food revision' using errcode = '22023';
    end if;
    return new;
  end if;

  return new;
end;
$$;
revoke all on function private.whole_food_snapshot(public.nutrition_foods),
  private.whole_food_catalog_guard() from public, anon, authenticated, service_role;

create trigger nutrition_foods_whole_catalog_guard
before insert or update on public.nutrition_foods
for each row execute function private.whole_food_catalog_guard();

create function private.whole_food_review_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Food catalog review history is append-only' using errcode = '42501';
  end if;
  if (old.id, old.source_food_id, old.source_revision, old.review_kind, old.submitted_by,
      old.submitted_at, old.submitted_snapshot, old.submitted_snapshot_hash)
     is distinct from
     (new.id, new.source_food_id, new.source_revision, new.review_kind, new.submitted_by,
      new.submitted_at, new.submitted_snapshot, new.submitted_snapshot_hash) then
    raise exception 'Submitted food review evidence is immutable' using errcode = '42501';
  end if;
  if old.decision <> 'pending' then
    raise exception 'A completed food catalog review cannot be changed' using errcode = '42501';
  end if;
  if new.decision = 'stale' and new.reviewed_by is null then
    return new;
  end if;
  if not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if new.decision not in ('approved', 'rejected') or new.reviewed_by is distinct from (select auth.uid())
     or new.reviewed_at is null then
    raise exception 'Invalid food review outcome' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.whole_food_review_guard() from public, anon, authenticated, service_role;
create trigger nutrition_food_catalog_reviews_append_only
before update or delete on public.nutrition_food_catalog_reviews
for each row execute function private.whole_food_review_guard();

create function private.whole_food_projection_audit_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.nutrition_food_catalog_reviews r
    where r.source_food_id = new.catalog_source_food_id
      and r.source_revision = new.catalog_source_revision
      and r.review_kind = 'nutritionist_submission'
      and r.decision = 'approved'
      and r.published_food_id = new.id
      and r.reviewed_allergen_status = 'reviewed'
      and r.reviewed_single_ingredient is true
  ) then
    raise exception 'A shared nutritionist food needs an exact approved review record' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.whole_food_projection_audit_guard() from public, anon, authenticated, service_role;
create constraint trigger nutrition_food_projection_requires_approved_review
after insert on public.nutrition_foods
deferrable initially deferred
for each row
when (new.owner_id is null and new.catalog_source = 'nutritionist')
execute function private.whole_food_projection_audit_guard();

create function public.create_private_whole_food(
  p_name text,
  p_category text,
  p_subcategory text,
  p_allergens text[],
  p_allergen_review_status text,
  p_is_single_ingredient_confirmed boolean,
  p_nutrients_per_100g jsonb,
  p_full_nutrients jsonb,
  p_portions_grams jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  food_id uuid;
begin
  if caller is null or not (select private.can_manage_private_nutrition_drafts(caller)) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 120
     or p_category is null or p_category not in ('meat', 'poultry', 'seafood', 'produce', 'dairy_eggs', 'whole_grains',
       'legumes', 'nuts_seeds', 'spices_herbs', 'oils_fats', 'other')
     or (p_category = 'produce' and (p_subcategory is null or p_subcategory not in ('vegetables', 'fruits')))
     or (p_category <> 'produce' and p_subcategory is not null)
     or not private.valid_whole_food_allergens(p_allergens, p_allergen_review_status)
     or not private.valid_whole_food_nutrients(p_nutrients_per_100g)
     or not private.valid_whole_food_full_nutrients(p_full_nutrients)
     or not private.valid_whole_food_portions(p_portions_grams) then
    raise exception 'Check the food name, category, allergens, nutrients and gram portions' using errcode = '22023';
  end if;
  insert into public.nutrition_foods (
    owner_id, name, brand, basis_kind, basis_amount, basis_unit, serving_label,
    nutrients, category, subcategory, allergens, allergen_review_status,
    is_single_ingredient_confirmed, nutrients_per_100g, full_nutrients, portions_grams,
    catalog_source, catalog_status, catalog_facts_revision
  ) values (
    caller, btrim(p_name), '', 'per_100g', 100, 'g', '', p_nutrients_per_100g,
    p_category, p_subcategory, p_allergens, p_allergen_review_status,
    coalesce(p_is_single_ingredient_confirmed, false), p_nutrients_per_100g,
    p_full_nutrients, p_portions_grams, 'nutritionist', 'private', 1
  ) returning id into food_id;
  return food_id;
end;
$$;

create function public.update_private_whole_food(
  p_food_id uuid,
  p_expected_revision integer,
  p_name text,
  p_category text,
  p_subcategory text,
  p_allergens text[],
  p_allergen_review_status text,
  p_is_single_ingredient_confirmed boolean,
  p_nutrients_per_100g jsonb,
  p_full_nutrients jsonb,
  p_portions_grams jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  food_row public.nutrition_foods%rowtype;
  food_body_changed boolean;
begin
  if caller is null or not (select private.can_manage_private_nutrition_drafts(caller)) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 120
     or p_category is null or p_category not in ('meat', 'poultry', 'seafood', 'produce', 'dairy_eggs', 'whole_grains',
       'legumes', 'nuts_seeds', 'spices_herbs', 'oils_fats', 'other')
     or (p_category = 'produce' and (p_subcategory is null or p_subcategory not in ('vegetables', 'fruits')))
     or (p_category <> 'produce' and p_subcategory is not null)
     or not private.valid_whole_food_allergens(p_allergens, p_allergen_review_status)
     or not private.valid_whole_food_nutrients(p_nutrients_per_100g)
     or not private.valid_whole_food_full_nutrients(p_full_nutrients)
     or not private.valid_whole_food_portions(p_portions_grams) then
    raise exception 'Check the food name, category, allergens, nutrients and gram portions' using errcode = '22023';
  end if;
  select * into food_row from public.nutrition_foods
  where id = p_food_id and owner_id = caller and catalog_source = 'nutritionist'
    and catalog_status in ('private', 'pending', 'rejected') for update;
  if not found then raise exception 'Owned food not found' using errcode = 'P0002'; end if;
  if p_expected_revision is null or p_expected_revision <= 0
     or food_row.catalog_revision is distinct from p_expected_revision then
    raise exception 'This food changed; reload it before saving' using errcode = 'P0001';
  end if;
  food_body_changed := private.whole_food_snapshot(food_row) is distinct from jsonb_build_object(
    'name', btrim(p_name), 'category', p_category, 'subcategory', p_subcategory,
    'allergens', p_allergens, 'allergen_review_status', p_allergen_review_status,
    'is_single_ingredient_confirmed', coalesce(p_is_single_ingredient_confirmed, false),
    'nutrients_per_100g', p_nutrients_per_100g, 'full_nutrients', p_full_nutrients,
    'portions_grams', p_portions_grams, 'basis_kind', 'per_100g', 'basis_amount', 100,
    'basis_unit', 'g', 'brand', '', 'serving_label', '', 'serving_mass_g', null,
    'serving_volume_ml', null, 'nutrients', p_nutrients_per_100g,
    'allergen_statement', '', 'dietary_tags', array[]::text[]
  );
  update public.nutrition_foods set
    name = btrim(p_name), brand = '', basis_kind = 'per_100g', basis_amount = 100,
    basis_unit = 'g', serving_label = '', serving_mass_g = null, serving_volume_ml = null,
    nutrients = p_nutrients_per_100g, allergen_statement = '', dietary_tags = '{}',
    category = p_category, subcategory = p_subcategory,
    allergens = p_allergens, allergen_review_status = p_allergen_review_status,
    is_single_ingredient_confirmed = coalesce(p_is_single_ingredient_confirmed, false),
    nutrients_per_100g = p_nutrients_per_100g, full_nutrients = p_full_nutrients,
    portions_grams = p_portions_grams,
    catalog_facts_revision = case when food_body_changed then food_row.catalog_revision + 1
      else food_row.catalog_facts_revision end,
    catalog_status = case when food_body_changed then 'private' else food_row.catalog_status end,
    submitted_revision = case when food_body_changed then null else food_row.submitted_revision end
  where id = p_food_id returning * into food_row;
  return food_row.catalog_revision;
end;
$$;

create function public.submit_private_whole_food_for_review(
  p_food_id uuid,
  p_expected_revision integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  food_row public.nutrition_foods%rowtype;
  review_id uuid;
  snapshot jsonb;
begin
  if caller is null or not (select private.has_professional_capability(caller, 'nutrition_education')) then
    raise exception 'Current reviewed nutrition capability required to submit a shared food' using errcode = '42501';
  end if;
  select * into food_row from public.nutrition_foods
  where id = p_food_id and owner_id = caller and catalog_source = 'nutritionist'
    and catalog_status in ('private', 'rejected') for update;
  if not found then raise exception 'Owned private food not found' using errcode = 'P0002'; end if;
  if p_expected_revision is null or p_expected_revision <= 0
     or food_row.catalog_revision is distinct from p_expected_revision then
    raise exception 'This food changed; reload it before submitting' using errcode = 'P0001';
  end if;
  if not (select private.has_professional_capability(caller, 'nutrition_education')) then
    raise exception 'Current reviewed nutrition capability required to submit a shared food' using errcode = '42501';
  end if;
  if not (select private.can_author_private_nutrition_content()) then
    raise exception 'Current nutrition author access required' using errcode = '42501';
  end if;
  if food_row.test_author_content then
    raise exception 'Test-author food cannot be submitted for catalog approval' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.nutrition_food_catalog_reviews r
    where r.source_food_id = food_row.id and r.source_revision = food_row.catalog_revision
      and r.review_kind = 'nutritionist_submission'
  ) then
    raise exception 'Edit this food before submitting a reviewed revision again' using errcode = 'P0001';
  end if;
  if not food_row.is_single_ingredient_confirmed or food_row.brand <> ''
     or food_row.basis_kind <> 'per_100g' or food_row.basis_amount <> 100 or food_row.basis_unit <> 'g' then
    raise exception 'Confirm a single ingredient with unbranded per-100-gram facts before submission' using errcode = '22023';
  end if;
  snapshot := private.whole_food_snapshot(food_row);
  update public.nutrition_foods set catalog_status = 'pending', submitted_revision = catalog_revision
  where id = p_food_id returning * into food_row;
  insert into public.nutrition_food_catalog_reviews (
    source_food_id, source_revision, review_kind, decision, submitted_by,
    submitted_snapshot, submitted_snapshot_hash
  ) values (
    food_row.id, food_row.catalog_revision, 'nutritionist_submission', 'pending', caller,
    snapshot, md5(snapshot::text)
  ) returning id into review_id;
  return review_id;
end;
$$;

create function public.review_nutritionist_whole_food_submission(
  p_review_id uuid,
  p_approve boolean,
  p_reviewed_allergens text[],
  p_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  source_id uuid;
  review_row public.nutrition_food_catalog_reviews%rowtype;
  source_row public.nutrition_foods%rowtype;
  published_id uuid;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'Review note is too long' using errcode = '22023'; end if;
  select source_food_id into source_id from public.nutrition_food_catalog_reviews where id = p_review_id;
  if source_id is null then raise exception 'Food review not found' using errcode = 'P0002'; end if;
  select * into source_row from public.nutrition_foods where id = source_id for update;
  if not found then raise exception 'Submitted source food no longer exists' using errcode = 'P0002'; end if;
  select * into review_row from public.nutrition_food_catalog_reviews where id = p_review_id for update;
  if not found or review_row.review_kind <> 'nutritionist_submission'
     or review_row.decision <> 'pending' then
    raise exception 'This submission is no longer waiting for review' using errcode = 'P0001';
  end if;
  if not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if source_row.catalog_source <> 'nutritionist' or source_row.owner_id is null
     or source_row.catalog_status <> 'pending'
     or source_row.catalog_revision <> review_row.source_revision
     or source_row.submitted_revision <> review_row.source_revision
     or md5(private.whole_food_snapshot(source_row)::text) <> review_row.submitted_snapshot_hash then
    raise exception 'Submitted food revision is stale' using errcode = 'P0001';
  end if;
  if p_approve and (
    not source_row.is_single_ingredient_confirmed
    or source_row.brand <> ''
    or not private.valid_whole_food_allergens(p_reviewed_allergens, 'reviewed')
  ) then
    raise exception 'Approval needs a confirmed single ingredient and reviewed allergen tags' using errcode = '22023';
  end if;

  if p_approve then
    update public.nutrition_foods set catalog_status = 'retired'
    where catalog_source = 'nutritionist' and owner_id is null
      and catalog_source_food_id = source_row.id and catalog_status = 'approved';
    insert into public.nutrition_foods (
      owner_id, name, brand, basis_kind, basis_amount, basis_unit, serving_label,
      serving_mass_g, serving_volume_ml, nutrients, allergen_statement, dietary_tags, is_favorite,
      data_origin, catalog_source, catalog_status, created_by, category, subcategory,
      allergens, allergen_review_status, is_single_ingredient_confirmed,
      nutrients_per_100g, full_nutrients, portions_grams, catalog_revision,
      catalog_source_food_id, catalog_source_revision, test_author_content
    ) values (
      null, source_row.name, '', source_row.basis_kind, source_row.basis_amount, source_row.basis_unit,
      source_row.serving_label, source_row.serving_mass_g, source_row.serving_volume_ml,
      source_row.nutrients, source_row.allergen_statement, source_row.dietary_tags, false,
      'user_entered', 'nutritionist', 'approved', source_row.created_by,
      source_row.category, source_row.subcategory, p_reviewed_allergens, 'reviewed', true,
      source_row.nutrients_per_100g, source_row.full_nutrients, source_row.portions_grams,
      source_row.catalog_revision, source_row.id, source_row.catalog_revision, false
    ) returning id into published_id;
    update public.nutrition_food_catalog_reviews set
      decision = 'approved', published_food_id = published_id,
      reviewed_by = caller, reviewed_at = now(), review_note = btrim(coalesce(p_note, '')),
      reviewed_allergens = p_reviewed_allergens, reviewed_allergen_status = 'reviewed',
      reviewed_single_ingredient = true,
      submitted_snapshot = review_row.submitted_snapshot
    where id = review_row.id;
    update public.nutrition_foods set catalog_status = 'private', submitted_revision = null
    where id = source_row.id;
    return published_id;
  end if;

  update public.nutrition_food_catalog_reviews set
    decision = 'rejected', reviewed_by = caller, reviewed_at = now(),
    review_note = btrim(coalesce(p_note, '')),
    reviewed_allergens = p_reviewed_allergens, reviewed_allergen_status = 'needs_review',
    reviewed_single_ingredient = source_row.is_single_ingredient_confirmed
  where id = review_row.id;
  update public.nutrition_foods set catalog_status = 'private', submitted_revision = null
  where id = source_row.id;
  return null;
end;
$$;

create function public.create_admin_whole_food(
  p_name text,
  p_category text,
  p_subcategory text,
  p_allergens text[],
  p_nutrients_per_100g jsonb,
  p_full_nutrients jsonb,
  p_portions_grams jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  food_id uuid;
  snapshot jsonb;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 120
     or p_category is null or p_category not in ('meat', 'poultry', 'seafood', 'produce', 'dairy_eggs', 'whole_grains',
       'legumes', 'nuts_seeds', 'spices_herbs', 'oils_fats', 'other')
     or (p_category = 'produce' and (p_subcategory is null or p_subcategory not in ('vegetables', 'fruits')))
     or (p_category <> 'produce' and p_subcategory is not null)
     or not private.valid_whole_food_allergens(p_allergens, 'reviewed')
     or not private.valid_whole_food_nutrients(p_nutrients_per_100g)
     or not private.valid_whole_food_full_nutrients(p_full_nutrients)
     or not private.valid_whole_food_portions(p_portions_grams) then
    raise exception 'Check the food name, category, reviewed allergens, nutrients and gram portions' using errcode = '22023';
  end if;
  insert into public.nutrition_foods (
    owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients,
    catalog_source, catalog_status, created_by, category, subcategory, allergens,
    allergen_review_status, is_single_ingredient_confirmed,
    nutrients_per_100g, full_nutrients, portions_grams
  ) values (
    null, btrim(p_name), '', 'per_100g', 100, 'g', p_nutrients_per_100g,
    'admin', 'approved', caller, p_category, p_subcategory, p_allergens,
    'reviewed', true, p_nutrients_per_100g, p_full_nutrients, p_portions_grams
  ) returning id into food_id;
  snapshot := jsonb_build_object('food_id', food_id, 'name', btrim(p_name), 'source', 'admin');
  insert into public.nutrition_food_catalog_reviews (
    source_food_id, source_revision, review_kind, decision, submitted_by,
    submitted_snapshot, submitted_snapshot_hash, published_food_id,
    reviewed_by, reviewed_at, review_note, reviewed_allergens,
    reviewed_allergen_status, reviewed_single_ingredient
  ) values (
    food_id, 1, 'admin_created', 'approved', caller, snapshot, md5(snapshot::text),
    food_id, caller, now(), '', p_allergens, 'reviewed', true
  );
  return food_id;
end;
$$;

create function public.copy_approved_usda_food_to_private(
  p_food_id uuid,
  p_expected_revision integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  source_row public.nutrition_foods%rowtype;
  copied_id uuid;
begin
  if caller is null or not (select private.can_manage_private_nutrition_drafts(caller)) then
    raise exception 'Current nutrition drafting access required' using errcode = '42501';
  end if;
  if p_expected_revision is null or p_expected_revision <= 0 then
    raise exception 'USDA food changed; reload before copying' using errcode = 'P0001';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(caller::text || ':' || p_food_id::text, 0)
  );
  select * into source_row from public.nutrition_foods
  where id = p_food_id and owner_id is null and catalog_source = 'usda'
  for share;
  if not found then raise exception 'Approved USDA food not found' using errcode = 'P0002'; end if;
  if source_row.catalog_status <> 'approved'
     or source_row.catalog_revision is distinct from p_expected_revision
     or source_row.catalog_facts_revision is distinct from source_row.catalog_revision
     or not source_row.is_single_ingredient_confirmed
     or source_row.allergen_review_status <> 'reviewed' then
    raise exception 'USDA food changed or is no longer approved for authoring' using errcode = 'P0001';
  end if;

  select id into copied_id
  from public.nutrition_foods
  where owner_id = caller and copied_from_food_id = p_food_id
    and copied_from_revision = p_expected_revision
  for update;
  if found then return copied_id; end if;

  insert into public.nutrition_foods (
    owner_id, name, brand, basis_kind, basis_amount, basis_unit, serving_label,
    serving_mass_g, serving_volume_ml, nutrients, allergen_statement, dietary_tags,
    is_favorite, catalog_source, catalog_status, created_by, fdc_id, usda_data_type,
    category, subcategory, allergens, allergen_review_status, is_single_ingredient_confirmed,
    nutrients_per_100g, full_nutrients, portions_grams, catalog_revision,
    catalog_facts_revision, copied_from_food_id, copied_from_revision
  ) values (
    caller, source_row.name, source_row.brand, 'per_100g', 100, 'g', '',
    null, null, source_row.nutrients_per_100g, source_row.allergen_statement,
    source_row.dietary_tags, false, 'nutritionist', 'private', caller, null, null,
    source_row.category, source_row.subcategory, source_row.allergens,
    source_row.allergen_review_status, true, source_row.nutrients_per_100g,
    source_row.full_nutrients, source_row.portions_grams, 1, 1,
    source_row.id, source_row.catalog_revision
  ) returning id into copied_id;
  return copied_id;
end;
$$;

drop function if exists public.import_usda_whole_food(jsonb);
create function public.import_usda_whole_food(p_payload jsonb, p_provenance jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  food_row public.nutrition_foods%rowtype;
  incoming_hash text;
  incoming_id bigint;
  incoming_name text;
  incoming_type text;
  incoming_category text;
  incoming_subcategory text;
  incoming_nutrients jsonb;
  incoming_full jsonb;
  incoming_portions jsonb;
  incoming_order integer;
  current_order integer;
  candidate_order integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_payload) <> 'object'
     or coalesce(p_payload ->> 'dataType', '') not in ('Foundation', 'SR Legacy')
     or coalesce(p_payload ->> 'fdcId', '') !~ '^[1-9][0-9]*$' then
    raise exception 'Only Foundation Foods and SR Legacy records with valid FDC IDs are accepted' using errcode = '22023';
  end if;
  if not private.valid_usda_import_provenance(p_provenance, p_payload ->> 'dataType') then
    raise exception 'USDA artifact provenance is missing or invalid' using errcode = '22023';
  end if;
  incoming_id := (p_payload ->> 'fdcId')::bigint;
  incoming_name := btrim(coalesce(p_payload ->> 'name', ''));
  incoming_type := p_payload ->> 'dataType';
  incoming_category := p_payload ->> 'category';
  incoming_subcategory := nullif(p_payload ->> 'subcategory', '');
  incoming_nutrients := p_payload -> 'nutrientsPer100g';
  incoming_full := coalesce(p_payload -> 'fullNutrients', '{}'::jsonb);
  incoming_portions := coalesce(p_payload -> 'portionsGrams', '[]'::jsonb);
  if incoming_id > 9007199254740991
     or char_length(incoming_name) not between 1 and 120
     or incoming_category is null or incoming_category not in ('meat', 'poultry', 'seafood', 'produce', 'dairy_eggs', 'whole_grains',
       'legumes', 'nuts_seeds', 'spices_herbs', 'oils_fats', 'other')
     or (incoming_category = 'produce' and (incoming_subcategory is null or incoming_subcategory not in ('vegetables', 'fruits')))
     or (incoming_category <> 'produce' and incoming_subcategory is not null)
     or not private.valid_whole_food_nutrients(incoming_nutrients)
     or not private.valid_whole_food_full_nutrients(incoming_full)
     or not private.valid_whole_food_portions(incoming_portions) then
    raise exception 'Invalid USDA Foundation/SR Legacy row' using errcode = '22023';
  end if;
  incoming_hash := md5(p_payload::text);
  incoming_order := private.usda_release_order(p_provenance);
  if incoming_order is null then
    raise exception 'USDA release ordering metadata is invalid' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(incoming_id);
  select * into food_row from public.nutrition_foods where fdc_id = incoming_id for update;
  if not found then
    insert into public.nutrition_foods (
      owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients,
      catalog_source, catalog_status, fdc_id, usda_data_type, category, subcategory,
      allergens, allergen_review_status, is_single_ingredient_confirmed,
      nutrients_per_100g, full_nutrients, portions_grams,
      usda_import_payload, usda_import_hash, usda_import_provenance
    ) values (
      null, incoming_name, '', 'per_100g', 100, 'g', incoming_nutrients,
      'usda', 'pending', incoming_id, incoming_type, incoming_category, incoming_subcategory,
      array['unknown']::text[], 'unknown', false, incoming_nutrients, incoming_full,
      incoming_portions, p_payload, incoming_hash, p_provenance
    ) returning * into food_row;
    return food_row.id;
  end if;

  if food_row.usda_data_type is distinct from incoming_type then
    raise exception 'FDC identity conflicts with a different USDA dataset type' using errcode = 'P0001';
  end if;
  if food_row.catalog_status = 'approved' then
    if p_provenance = food_row.usda_import_provenance then
      if incoming_hash <> food_row.usda_import_hash then
        raise exception 'USDA payload conflicts with its recorded provenance' using errcode = 'P0001';
      end if;
      -- Replaying the approved source must not clear or replace a newer staged candidate.
      return food_row.id;
    end if;
    current_order := private.usda_release_order(food_row.usda_import_provenance);
    if current_order is null or incoming_order <= current_order then
      raise exception 'USDA artifact is stale or conflicts with the approved source release' using errcode = 'P0001';
    end if;
    if food_row.usda_candidate_payload is not null then
      if p_provenance = food_row.usda_candidate_provenance then
        if incoming_hash <> food_row.usda_candidate_hash then
          raise exception 'USDA payload conflicts with its recorded candidate provenance' using errcode = 'P0001';
        end if;
        return food_row.id;
      end if;
      candidate_order := private.usda_release_order(food_row.usda_candidate_provenance);
      if candidate_order is null or incoming_order <= candidate_order then
        raise exception 'USDA artifact is stale or conflicts with a newer pending candidate' using errcode = 'P0001';
      end if;
    end if;
    update public.nutrition_foods set
      usda_candidate_payload = p_payload,
      usda_candidate_hash = incoming_hash,
      usda_candidate_provenance = p_provenance,
      usda_candidate_revision = catalog_revision + usda_candidate_counter + 1,
      usda_candidate_counter = usda_candidate_counter + 1
    where id = food_row.id;
    return food_row.id;
  end if;
  if food_row.catalog_status in ('rejected', 'retired') then
    return food_row.id;
  end if;

  if p_provenance = food_row.usda_import_provenance then
    if incoming_hash <> food_row.usda_import_hash then
      raise exception 'USDA payload conflicts with its recorded provenance' using errcode = 'P0001';
    end if;
    return food_row.id;
  end if;
  current_order := private.usda_release_order(food_row.usda_import_provenance);
  if current_order is null or incoming_order <= current_order then
    raise exception 'USDA artifact is stale or conflicts with the current source release' using errcode = 'P0001';
  end if;

  if incoming_hash <> food_row.usda_import_hash or p_provenance <> food_row.usda_import_provenance then
    update public.nutrition_foods set
      name = incoming_name, brand = '', basis_kind = 'per_100g', basis_amount = 100, basis_unit = 'g',
      nutrients = incoming_nutrients, category = incoming_category, subcategory = incoming_subcategory,
      nutrients_per_100g = incoming_nutrients, full_nutrients = incoming_full, portions_grams = incoming_portions,
      usda_data_type = incoming_type, usda_import_payload = p_payload, usda_import_hash = incoming_hash,
      usda_import_provenance = p_provenance,
      catalog_facts_revision = catalog_revision + 1
    where id = food_row.id returning * into food_row;
  end if;
  return food_row.id;
end;
$$;

create function public.review_usda_whole_food(
  p_food_id uuid,
  p_expected_revision integer,
  p_approve boolean,
  p_category text,
  p_subcategory text,
  p_reviewed_allergens text[],
  p_is_single_ingredient_confirmed boolean,
  p_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  food_row public.nutrition_foods%rowtype;
  reviewed_snapshot jsonb;
  review_id uuid;
  candidate jsonb;
  candidate_hash text;
  candidate_provenance jsonb;
  candidate_revision integer;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'Review note is too long' using errcode = '22023'; end if;
  select * into food_row from public.nutrition_foods
  where id = p_food_id and owner_id is null and catalog_source = 'usda' for update;
  if not found then raise exception 'USDA catalog item not found' using errcode = 'P0002'; end if;
  if p_expected_revision is null or p_expected_revision <= 0 then
    raise exception 'USDA item changed; reload before reviewing' using errcode = 'P0001';
  end if;
  if not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_category is null or p_category not in ('meat', 'poultry', 'seafood', 'produce', 'dairy_eggs', 'whole_grains',
      'legumes', 'nuts_seeds', 'spices_herbs', 'oils_fats', 'other')
     or (p_category = 'produce' and (p_subcategory is null or p_subcategory not in ('vegetables', 'fruits')))
     or (p_category <> 'produce' and p_subcategory is not null) then
    raise exception 'Choose a supported food category' using errcode = '22023';
  end if;
  if food_row.catalog_status = 'pending' then
    if food_row.catalog_revision is distinct from p_expected_revision then
      raise exception 'USDA item changed; reload before reviewing' using errcode = 'P0001';
    end if;
    if p_approve and (
      not coalesce(p_is_single_ingredient_confirmed, false)
      or not private.valid_whole_food_allergens(p_reviewed_allergens, 'reviewed')
    ) then
      raise exception 'Approval needs single-ingredient confirmation and reviewed allergen tags' using errcode = '22023';
    end if;
    if p_approve then
      update public.nutrition_foods set catalog_status = 'approved', category = p_category,
        subcategory = p_subcategory, allergens = p_reviewed_allergens,
        allergen_review_status = 'reviewed', is_single_ingredient_confirmed = true,
        catalog_revision = catalog_revision + 1,
        catalog_facts_revision = catalog_revision + 1
      where id = p_food_id returning * into food_row;
      reviewed_snapshot := jsonb_build_object(
        'payload', food_row.usda_import_payload,
        'provenance', food_row.usda_import_provenance
      );
      insert into public.nutrition_food_catalog_reviews (
        source_food_id, source_revision, review_kind, decision, submitted_snapshot,
        submitted_snapshot_hash, published_food_id, reviewed_by, reviewed_at,
        review_note, reviewed_allergens, reviewed_allergen_status, reviewed_single_ingredient
      ) values (
        food_row.id, p_expected_revision, 'usda_import', 'approved', reviewed_snapshot,
        md5(reviewed_snapshot::text), food_row.id, caller, now(), btrim(coalesce(p_note, '')),
        p_reviewed_allergens, 'reviewed', true
      ) returning id into review_id;
      return food_row.id;
    end if;
    update public.nutrition_foods set catalog_status = 'rejected'
    where id = p_food_id returning * into food_row;
    reviewed_snapshot := jsonb_build_object(
      'payload', food_row.usda_import_payload,
      'provenance', food_row.usda_import_provenance
    );
    insert into public.nutrition_food_catalog_reviews (
      source_food_id, source_revision, review_kind, decision, submitted_snapshot,
      submitted_snapshot_hash, reviewed_by, reviewed_at, review_note,
      reviewed_allergens, reviewed_allergen_status, reviewed_single_ingredient
    ) values (
      food_row.id, p_expected_revision, 'usda_import', 'rejected', reviewed_snapshot,
      md5(reviewed_snapshot::text), caller, now(), btrim(coalesce(p_note, '')),
      p_reviewed_allergens, 'needs_review', false
    ) returning id into review_id;
    return null;
  end if;

  candidate := food_row.usda_candidate_payload;
  candidate_hash := food_row.usda_candidate_hash;
  candidate_provenance := food_row.usda_candidate_provenance;
  candidate_revision := food_row.usda_candidate_revision;
  if food_row.catalog_status <> 'approved' or candidate is null
     or candidate_revision is distinct from p_expected_revision then
    raise exception 'There is no matching USDA refresh candidate to review' using errcode = 'P0001';
  end if;
  if p_approve and (not coalesce(p_is_single_ingredient_confirmed, false)
      or not private.valid_whole_food_allergens(p_reviewed_allergens, 'reviewed')) then
    raise exception 'Approval needs reviewed allergen tags' using errcode = '22023';
  end if;
  if p_approve then
    update public.nutrition_foods set
      category = p_category,
      subcategory = p_subcategory,
      nutrients = candidate -> 'nutrientsPer100g',
      nutrients_per_100g = candidate -> 'nutrientsPer100g',
      full_nutrients = coalesce(candidate -> 'fullNutrients', '{}'::jsonb),
      portions_grams = coalesce(candidate -> 'portionsGrams', '[]'::jsonb),
      allergens = p_reviewed_allergens,
      allergen_review_status = 'reviewed',
      is_single_ingredient_confirmed = true,
      usda_import_payload = candidate,
      usda_import_hash = candidate_hash,
      usda_import_provenance = candidate_provenance,
      catalog_revision = candidate_revision,
      catalog_facts_revision = candidate_revision,
      usda_candidate_payload = null, usda_candidate_hash = null,
      usda_candidate_provenance = null, usda_candidate_revision = null
    where id = p_food_id returning * into food_row;
  else
    update public.nutrition_foods set
      usda_candidate_payload = null, usda_candidate_hash = null,
      usda_candidate_provenance = null, usda_candidate_revision = null
    where id = p_food_id;
  end if;
  reviewed_snapshot := jsonb_build_object(
    'current', private.whole_food_snapshot(food_row),
    'candidate', candidate,
    'candidate_provenance', candidate_provenance
  );
  insert into public.nutrition_food_catalog_reviews (
    source_food_id, source_revision, review_kind, decision, submitted_snapshot,
    submitted_snapshot_hash, published_food_id, reviewed_by, reviewed_at,
    review_note, reviewed_allergens, reviewed_allergen_status, reviewed_single_ingredient
  ) values (
    food_row.id, p_expected_revision, 'usda_refresh',
    case when p_approve then 'approved' else 'rejected' end,
    reviewed_snapshot, md5(reviewed_snapshot::text), case when p_approve then food_row.id else null end,
    caller, now(), btrim(coalesce(p_note, '')), p_reviewed_allergens,
    case when p_approve then 'reviewed' else 'needs_review' end,
    case when p_approve then food_row.is_single_ingredient_confirmed else false end
  ) returning id into review_id;
  return case when p_approve then food_row.id else null end;
end;
$$;

create function public.list_admin_whole_food_catalog_reviews(
  p_limit integer default 50,
  p_query text default '',
  p_category text default null,
  p_offset integer default 0
)
returns table (
  review_id uuid,
  food_id uuid,
  revision integer,
  review_kind text,
  source text,
  name text,
  category text,
  subcategory text,
  allergens text[],
  allergen_review_status text,
  nutrients_per_100g jsonb,
  full_nutrients jsonb,
  portions_grams jsonb,
  submitted_by uuid,
  submitted_at timestamptz,
  snapshot jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  query_text text := btrim(coalesce(p_query, ''));
begin
  if not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if coalesce(p_limit, 0) not between 1 and 100
     or coalesce(p_offset, -1) not between 0 and 100000
     or char_length(coalesce(p_query, '')) > 100 then
    raise exception 'Choose a valid queue page and a query up to 100 characters' using errcode = '22023';
  end if;
  if p_category is not null and p_category not in ('meat', 'poultry', 'seafood', 'produce', 'dairy_eggs',
      'whole_grains', 'legumes', 'nuts_seeds', 'spices_herbs', 'oils_fats', 'other') then
    raise exception 'Choose a supported food category' using errcode = '22023';
  end if;
  return query
  select queue_rows.review_id, queue_rows.food_id, queue_rows.revision,
    queue_rows.review_kind, queue_rows.source, queue_rows.name, queue_rows.category,
    queue_rows.subcategory, queue_rows.allergens, queue_rows.allergen_review_status,
    queue_rows.nutrients_per_100g, queue_rows.full_nutrients, queue_rows.portions_grams,
    queue_rows.submitted_by, queue_rows.submitted_at, queue_rows.snapshot
  from (
    select r.id as review_id, f.id as food_id, r.source_revision as revision,
      r.review_kind, f.catalog_source as source,
      f.name, f.category, f.subcategory, f.allergens, f.allergen_review_status,
      f.nutrients_per_100g, f.full_nutrients, f.portions_grams, r.submitted_by,
      r.submitted_at, r.submitted_snapshot as snapshot
    from public.nutrition_food_catalog_reviews r
    join public.nutrition_foods f on f.id = r.source_food_id
    where r.decision = 'pending' and r.review_kind = 'nutritionist_submission'
      and f.owner_id is not null and f.catalog_status = 'pending'
      and f.catalog_revision = r.source_revision and f.submitted_revision = r.source_revision
    union all
    select null::uuid as review_id, f.id as food_id, f.catalog_revision as revision,
      'usda_import'::text as review_kind, f.catalog_source as source,
      f.name, f.category, f.subcategory, f.allergens, f.allergen_review_status,
      f.nutrients_per_100g, f.full_nutrients, f.portions_grams, null::uuid as submitted_by,
      f.updated_at as submitted_at,
      jsonb_build_object('payload', f.usda_import_payload, 'provenance', f.usda_import_provenance) as snapshot
    from public.nutrition_foods f
    where f.owner_id is null and f.catalog_source = 'usda' and f.catalog_status = 'pending'
    union all
    select null::uuid as review_id, f.id as food_id, f.usda_candidate_revision as revision,
      'usda_refresh'::text as review_kind, f.catalog_source as source,
      f.usda_candidate_payload ->> 'name' as name, f.usda_candidate_payload ->> 'category' as category,
      nullif(f.usda_candidate_payload ->> 'subcategory', '') as subcategory, f.allergens,
      f.allergen_review_status, f.usda_candidate_payload -> 'nutrientsPer100g' as nutrients_per_100g,
      coalesce(f.usda_candidate_payload -> 'fullNutrients', '{}'::jsonb) as full_nutrients,
      coalesce(f.usda_candidate_payload -> 'portionsGrams', '[]'::jsonb) as portions_grams,
      null::uuid as submitted_by, f.updated_at as submitted_at,
      jsonb_build_object('current', f.usda_import_payload, 'current_provenance', f.usda_import_provenance,
        'candidate', f.usda_candidate_payload, 'candidate_provenance', f.usda_candidate_provenance) as snapshot
    from public.nutrition_foods f
    where f.owner_id is null and f.catalog_source = 'usda' and f.catalog_status = 'approved'
      and f.usda_candidate_payload is not null
  ) as queue_rows
  where (query_text = '' or queue_rows.name ilike '%' || query_text || '%')
    and (p_category is null or queue_rows.category = p_category)
  order by queue_rows.submitted_at, queue_rows.food_id, queue_rows.review_kind, queue_rows.review_id nulls first
  limit p_limit offset p_offset;
end;
$$;

create function public.search_whole_food_catalog(
  p_query text default '',
  p_category text default null,
  p_allergen text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  food_id uuid,
  name text,
  category text,
  subcategory text,
  allergens text[],
  allergen_review_status text,
  is_single_ingredient_confirmed boolean,
  nutrients_per_100g jsonb,
  full_nutrients jsonb,
  portions_grams jsonb,
  source text,
  status text,
  revision integer,
  facts_revision integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  query_text text := left(btrim(coalesce(p_query, '')), 100);
begin
  if caller is null or (not (select private.can_manage_private_nutrition_drafts(caller))
      and not (select private.is_admin())) then
    raise exception 'Signed-in nutrition author or admin access required' using errcode = '42501';
  end if;
  if coalesce(p_limit, 0) not between 1 and 100
     or coalesce(p_offset, -1) not between 0 and 100000 then
    raise exception 'Choose a valid food result page' using errcode = '22023';
  end if;
  if p_category is not null and p_category not in ('meat', 'poultry', 'seafood', 'produce', 'dairy_eggs',
      'whole_grains', 'legumes', 'nuts_seeds', 'spices_herbs', 'oils_fats', 'other') then
    raise exception 'Choose a supported food category' using errcode = '22023';
  end if;
  if p_allergen is not null and p_allergen not in (
    'milk', 'eggs', 'fish', 'shellfish', 'tree_nuts', 'peanuts', 'wheat', 'soy', 'sesame', 'unknown'
  ) then raise exception 'Choose a supported allergen tag' using errcode = '22023'; end if;

  return query
  select f.id, f.name, f.category, f.subcategory, f.allergens, f.allergen_review_status,
    f.is_single_ingredient_confirmed, f.nutrients_per_100g, f.full_nutrients, f.portions_grams,
    f.catalog_source, f.catalog_status, f.catalog_revision, f.catalog_facts_revision
  from public.nutrition_foods f
  where (
    (f.owner_id is null and f.catalog_status = 'approved'
      and f.is_single_ingredient_confirmed and f.allergen_review_status = 'reviewed'
      and f.catalog_facts_revision = f.catalog_revision)
    or
    (f.owner_id = caller and f.catalog_source = 'nutritionist'
      and f.catalog_status in ('private', 'pending'))
  )
  and not (f.owner_id = caller and f.catalog_status in ('private', 'pending') and exists (
    select 1 from public.nutrition_foods published
    where published.owner_id is null and published.catalog_source = 'nutritionist'
      and published.catalog_status = 'approved'
      and published.catalog_source_food_id = f.id
      and published.catalog_source_revision = f.catalog_revision
  ))
  and (p_category is null or f.category = p_category)
  and (p_allergen is null or p_allergen = any(f.allergens))
  and (query_text = '' or f.name ilike '%' || query_text || '%')
  order by f.name, f.id
  limit p_limit offset p_offset;
end;
$$;

create function private.whole_food_is_eligible_for_authoring(p_food_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and (select private.can_manage_private_nutrition_drafts((select auth.uid())))
    and exists (
      select 1 from public.nutrition_foods f
      where f.id = p_food_id and f.is_single_ingredient_confirmed
        and (
          (f.owner_id = (select auth.uid()) and f.catalog_source = 'nutritionist'
            and f.catalog_status in ('private', 'pending')
            and f.catalog_facts_revision = f.catalog_revision)
          or
          (f.owner_id is null and f.catalog_status = 'approved'
            and f.allergen_review_status = 'reviewed'
            and f.catalog_facts_revision = f.catalog_revision)
        )
    );
$$;

create function public.can_use_whole_food_in_authoring(p_food_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.whole_food_is_eligible_for_authoring(p_food_id);
$$;

revoke all on function private.whole_food_snapshot(public.nutrition_foods),
  public.copy_approved_usda_food_to_private(uuid, integer),
  public.create_private_whole_food(text, text, text, text[], text, boolean, jsonb, jsonb, jsonb),
  public.update_private_whole_food(uuid, integer, text, text, text, text[], text, boolean, jsonb, jsonb, jsonb),
  public.submit_private_whole_food_for_review(uuid, integer),
  public.review_nutritionist_whole_food_submission(uuid, boolean, text[], text),
  public.create_admin_whole_food(text, text, text, text[], jsonb, jsonb, jsonb),
  public.import_usda_whole_food(jsonb, jsonb),
  public.review_usda_whole_food(uuid, integer, boolean, text, text, text[], boolean, text),
  public.list_admin_whole_food_catalog_reviews(integer, text, text, integer),
  public.search_whole_food_catalog(text, text, text, integer, integer),
  private.whole_food_is_eligible_for_authoring(uuid),
  public.can_use_whole_food_in_authoring(uuid)
  from public, anon;
revoke all on function public.create_private_whole_food(text, text, text, text[], text, boolean, jsonb, jsonb, jsonb),
  public.copy_approved_usda_food_to_private(uuid, integer),
  public.update_private_whole_food(uuid, integer, text, text, text, text[], text, boolean, jsonb, jsonb, jsonb),
  public.submit_private_whole_food_for_review(uuid, integer),
  public.review_nutritionist_whole_food_submission(uuid, boolean, text[], text),
  public.create_admin_whole_food(text, text, text, text[], jsonb, jsonb, jsonb),
  public.import_usda_whole_food(jsonb, jsonb),
  public.review_usda_whole_food(uuid, integer, boolean, text, text, text[], boolean, text),
  public.list_admin_whole_food_catalog_reviews(integer, text, text, integer),
  public.search_whole_food_catalog(text, text, text, integer, integer),
  public.can_use_whole_food_in_authoring(uuid)
  from authenticated, service_role;
grant execute on function public.create_private_whole_food(text, text, text, text[], text, boolean, jsonb, jsonb, jsonb),
  public.copy_approved_usda_food_to_private(uuid, integer),
  public.update_private_whole_food(uuid, integer, text, text, text, text[], text, boolean, jsonb, jsonb, jsonb),
  public.submit_private_whole_food_for_review(uuid, integer),
  public.search_whole_food_catalog(text, text, text, integer, integer),
  public.can_use_whole_food_in_authoring(uuid)
  to authenticated;
grant execute on function public.review_nutritionist_whole_food_submission(uuid, boolean, text[], text),
  public.create_admin_whole_food(text, text, text, text[], jsonb, jsonb, jsonb),
  public.review_usda_whole_food(uuid, integer, boolean, text, text, text[], boolean, text),
  public.list_admin_whole_food_catalog_reviews(integer, text, text, integer)
  to authenticated;
revoke all on function public.import_usda_whole_food(jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.import_usda_whole_food(jsonb, jsonb) to service_role;
