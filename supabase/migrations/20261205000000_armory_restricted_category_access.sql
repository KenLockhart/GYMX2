-- Peptides, Doctor Network, and Partners are available only to Premium members,
-- coaches (including nutritionists, who use the coach role), and admins.
create function private.can_access_armory_category(target_member_id uuid, target_category text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  target_role text;
begin
  if target_category is null or target_category not in (
    'ebook', 'gear', 'accessories', 'program', 'supplements',
    'peptides', 'doctor_network', 'partners', 'other_products', 'other'
  ) then
    return false;
  end if;

  if target_category not in ('peptides', 'doctor_network', 'partners') then
    return true;
  end if;

  if target_member_id is null
    or (auth.role() is distinct from 'authenticated' and auth.role() is distinct from 'service_role')
  then
    return false;
  end if;
  if auth.role() = 'authenticated'
    and target_member_id is distinct from (select auth.uid())
    and not (select private.is_admin())
  then
    return false;
  end if;

  select profile.role::text into target_role
  from public.profiles as profile
  where profile.id = target_member_id;
  if not found then return false; end if;

  if target_role in ('coach', 'admin') then return true; end if;
  return target_role = 'member'
    and private.has_platform_tier(target_member_id, 'premium');
end;
$$;
revoke all on function private.can_access_armory_category(uuid, text) from public;
grant execute on function private.can_access_armory_category(uuid, text)
  to anon, authenticated, service_role;

create function private.can_access_armory_item_audience(
  target_member_id uuid,
  target_category text,
  target_required_membership_tier text
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  target_role text;
begin
  if target_required_membership_tier is null
    or target_required_membership_tier not in ('everyone', 'premium')
    or (auth.role() = 'anon' and target_member_id is not null)
    or (
      auth.role() = 'authenticated'
      and target_member_id is distinct from (select auth.uid())
      and not (select private.is_admin())
    )
    or not private.can_access_armory_category(target_member_id, target_category)
  then
    return false;
  end if;

  if target_required_membership_tier = 'everyone' then return true; end if;
  if target_member_id is null then return false; end if;

  select profile.role::text into target_role
  from public.profiles as profile
  where profile.id = target_member_id;
  if not found then return false; end if;

  if target_role = 'coach'
    and target_category in ('peptides', 'doctor_network', 'partners')
  then
    return true;
  end if;
  return private.has_platform_tier(target_member_id, 'premium');
end;
$$;
revoke all on function private.can_access_armory_item_audience(uuid, text, text) from public;
grant execute on function private.can_access_armory_item_audience(uuid, text, text)
  to anon, authenticated, service_role;

drop policy "People with a platform plan can see eligible Armory items" on public.armory_items;
create policy "People with a platform plan can see eligible Armory items"
on public.armory_items for select to authenticated
using (
  (
    (select private.can_access_armory_category((select auth.uid()), category))
    and (
      coach_id = (select auth.uid())
      or (
        ((select private.is_admin()) or visible_to_all or exists (
          select 1 from public.coach_members cm
          where cm.coach_id = armory_items.coach_id
            and cm.member_id = (select auth.uid())
        ))
        and (
          not (select private.has_role((select auth.uid()), 'member'))
          or (select private.has_platform_tier((select auth.uid()), 'regular'))
        )
        and private.can_access_armory_item_audience(
          (select auth.uid()), category, required_membership_tier
        )
        and (
          category <> 'other'
          or (select private.is_admin())
        )
      )
    )
  )
  -- A prior, unrefunded paid download remains accessible after a platform plan ends.
  or (
    kind = 'paid'
    and exists (
      select 1 from public.purchases p
      where p.item_id = armory_items.id
        and p.member_id = (select auth.uid())
        and p.refunded_at is null
    )
  )
);

-- Keep the public projection narrow while excluding restricted categories from anonymous and
-- Basic-member catalog, search, and product URL lookups.
create or replace view public.public_armory_catalog
with (security_barrier = true)
as
select
  item.id,
  item.coach_id,
  case
    when seller.role::text = 'admin' then 'GYMX2'
    when public_profile.coach_id is not null then seller.display_name
    else 'Coach'
  end as seller_label,
  item.kind,
  item.category,
  item.title,
  item.description,
  item.price_cents,
  item.buy_url,
  item.sizes,
  item.shipping_cents,
  item.image_path,
  item.made_to_order,
  item.delivery_min_weeks,
  item.delivery_max_weeks,
  item.created_at,
  item.required_membership_tier
from public.armory_items as item
join public.profiles as seller on seller.id = item.coach_id
left join public.coach_profiles_public as public_profile on public_profile.coach_id = item.coach_id
where item.visible_to_all
  and item.category <> 'other'
  and private.can_access_armory_item_audience(
    (select auth.uid()), item.category, item.required_membership_tier
  )
  and item.kind in ('link', 'paid', 'product', 'preview')
  and (
    item.kind in ('link', 'preview')
    or (item.price_cents is not null and item.price_cents >= 100)
  );
revoke all on public.public_armory_catalog from public, anon, authenticated;
grant select on public.public_armory_catalog to anon, authenticated;

-- Checkout intents are created by a service-only function, so repeat the category gate here in
-- addition to the application check and authenticated row-level policy.
create or replace function public.create_armory_checkout_intent(
  target_intent_id uuid,
  target_item_id uuid,
  target_member_id uuid,
  target_guest_email text,
  target_locale text,
  target_size text,
  target_fee_cents integer,
  target_item_updated_at timestamptz,
  target_item_price_cents integer,
  target_item_shipping_cents integer,
  target_item_title text,
  target_item_kind text,
  target_item_category text,
  target_file_path text,
  target_file_name text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  locked_item public.armory_items%rowtype;
  buyer_role text;
  expected_shipping integer;
  expected_fee integer;
  selected_printful_sku text;
  selected_sync_variant_id text;
begin
  if target_intent_id is null or target_item_id is null
    or target_locale is null or target_locale not in ('en', 'es')
    or target_item_updated_at is null
  then
    return false;
  end if;

  select item.* into locked_item
  from public.armory_items as item
  where item.id = target_item_id
  for update;
  if not found then return false; end if;

  expected_shipping := case when locked_item.kind = 'product' then locked_item.shipping_cents else 0 end;
  if locked_item.updated_at is distinct from target_item_updated_at
    or locked_item.price_cents is distinct from target_item_price_cents
    or expected_shipping is distinct from target_item_shipping_cents
    or locked_item.title is distinct from target_item_title
    or locked_item.kind is distinct from target_item_kind
    or locked_item.category is distinct from target_item_category
    or locked_item.file_path is distinct from target_file_path
    or locked_item.file_name is distinct from target_file_name
    or locked_item.kind not in ('paid', 'product')
    or locked_item.price_cents is null
    or locked_item.price_cents < 100
    or locked_item.category not in ('ebook', 'gear', 'accessories', 'program', 'supplements', 'doctor_network', 'other')
    or target_fee_cents is null
  then
    return false;
  end if;

  if target_member_id is null then
    if not private.can_access_armory_item_audience(
      null, locked_item.category, locked_item.required_membership_tier
    )
      or not locked_item.visible_to_all
      or locked_item.required_membership_tier <> 'everyone'
      or locked_item.category not in ('ebook', 'gear', 'accessories', 'program')
      or nullif(lower(btrim(coalesce(target_guest_email, ''))), '') is null
      or char_length(btrim(target_guest_email)) not between 3 and 320
      or position('@' in btrim(target_guest_email)) < 2
      or position('.' in split_part(btrim(target_guest_email), '@', 2)) < 2
    then
      return false;
    end if;
  else
    if target_guest_email is not null then return false; end if;
    select profile.role into buyer_role
    from public.profiles as profile
    where profile.id = target_member_id;
    if not found or locked_item.coach_id = target_member_id then return false; end if;
    if not private.can_access_armory_item_audience(
      target_member_id, locked_item.category, locked_item.required_membership_tier
    ) then return false; end if;
    if locked_item.category = 'other' and buyer_role <> 'admin' then return false; end if;
    if not locked_item.visible_to_all
      and buyer_role <> 'admin'
      and not exists (
        select 1
        from public.coach_members as link
        where link.coach_id = locked_item.coach_id
          and link.member_id = target_member_id
      )
    then
      return false;
    end if;
  end if;

  if cardinality(locked_item.sizes) = 0 then
    if target_size is not null then return false; end if;
  elsif target_size is null or not (target_size = any(locked_item.sizes)) then
    return false;
  end if;

  if locked_item.kind = 'product' then
    if cardinality(locked_item.sizes) = 0 then
      selected_printful_sku := locked_item.printful_sku;
      selected_sync_variant_id := locked_item.printful_sync_variant_id;
    elsif locked_item.printful_variant_mappings <> '[]'::jsonb then
      select mapping.value ->> 'sku', nullif(mapping.value ->> 'sync_variant_id', '')
      into selected_printful_sku, selected_sync_variant_id
      from jsonb_array_elements(locked_item.printful_variant_mappings) as mapping(value)
      where mapping.value ->> 'option' = target_size
      limit 1;
      if selected_printful_sku is null then return false; end if;
    end if;
  end if;

  select case
    when seller.role = 'admin' then locked_item.price_cents + expected_shipping
    else round(locked_item.price_cents::numeric * 0.10)::integer
  end into expected_fee
  from public.profiles as seller
  where seller.id = locked_item.coach_id;
  if not found or target_fee_cents is distinct from expected_fee then return false; end if;

  insert into public.armory_checkout_intents (
    id, item_id, member_id, guest_email, seller_id, item_title, item_kind, item_category,
    locale, price_cents, shipping_cents, fee_cents, currency, size, buyer_was_guest,
    file_path, file_name, printful_sku, printful_sync_variant_id
  ) values (
    target_intent_id, locked_item.id, target_member_id,
    case when target_member_id is null then lower(btrim(target_guest_email)) else null end,
    locked_item.coach_id, locked_item.title, locked_item.kind, locked_item.category,
    target_locale, locked_item.price_cents, expected_shipping, expected_fee, 'usd', target_size,
    target_member_id is null,
    case when locked_item.kind = 'paid' then locked_item.file_path else null end,
    case when locked_item.kind = 'paid' then locked_item.file_name else null end,
    selected_printful_sku, selected_sync_variant_id
  );
  return true;
end;
$$;
revoke all on function public.create_armory_checkout_intent(
  uuid, uuid, uuid, text, text, text, integer, timestamptz, integer, integer, text, text,
  text, text, text
) from public, anon, authenticated;
grant execute on function public.create_armory_checkout_intent(
  uuid, uuid, uuid, text, text, text, integer, timestamptz, integer, integer, text, text,
  text, text, text
) to service_role;
