-- Apparel and gear purchases do not earn affiliate commissions. Eligibility is
-- derived from the immutable checkout snapshot and exact private Printful order
-- binding, never from a mutable Armory catalog row or a product title.

alter table public.armory_checkout_intents
  add column affiliate_product_eligibility text not null default 'unknown'
    check (affiliate_product_eligibility in (
      'eligible', 'excluded_gear', 'excluded_apparel', 'unknown'
    ));

-- Existing intent category snapshots remain authoritative. A Printful order
-- carries its purchase-time classification and is matched only by Stripe session.
update public.armory_checkout_intents as intent
set affiliate_product_eligibility = case
  when intent.item_category = 'gear' then 'excluded_gear'
  when exists (
    select 1
    from private.printful_apparel_orders as order_row
    where order_row.stripe_session_id = intent.stripe_session_id
      and order_row.classification = 'apparel'
  ) then 'excluded_apparel'
  when exists (
    select 1
    from private.printful_managed_items as managed
    where managed.item_id = intent.item_id
  ) then 'unknown'
  else 'eligible'
end;

create function private.stamp_armory_checkout_affiliate_eligibility()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- Freeze the complete checkout proof. The only supported session change is
    -- the original pending intent's first Stripe session bind. Account deletion
    -- may anonymize member_id through its real profile FK action.
    if (to_jsonb(new) - array[
          'member_id', 'status', 'stripe_session_id', 'stripe_payment_intent_id',
          'updated_at', 'guest_confirmation_sent_at', 'guest_confirmation_claimed_at'
        ]) is distinct from
       (to_jsonb(old) - array[
          'member_id', 'status', 'stripe_session_id', 'stripe_payment_intent_id',
          'updated_at', 'guest_confirmation_sent_at', 'guest_confirmation_claimed_at'
        ]) then
      raise exception 'Armory checkout proof is immutable' using errcode = '23514';
    end if;
    if new.member_id is distinct from old.member_id
      and not (
        old.member_id is not null and new.member_id is null
        and pg_trigger_depth() > 1
        and not exists (select 1 from public.profiles where id = old.member_id)
      )
    then
      raise exception 'Armory checkout buyer identity is immutable' using errcode = '23514';
    end if;
    if new.stripe_session_id is distinct from old.stripe_session_id
      and not (
        old.stripe_session_id is null
        and new.stripe_session_id ~ '^cs_[A-Za-z0-9_]{8,240}$'
        and old.status = 'pending'
        and new.status = 'pending'
      )
    then
      raise exception 'Armory checkout session cannot be rebound' using errcode = '23514';
    end if;
    if new.stripe_payment_intent_id is distinct from old.stripe_payment_intent_id
      and not (
        old.stripe_payment_intent_id is null
        and new.stripe_payment_intent_id ~ '^pi_[A-Za-z0-9_]{8,240}$'
        and old.stripe_session_id is not null
        and old.status = 'pending'
        and new.status = 'paid'
      )
    then
      raise exception 'Armory checkout payment proof cannot be rebound' using errcode = '23514';
    end if;
    if new.status is distinct from old.status
      and not (old.status = 'pending' and new.status in ('paid', 'failed'))
    then
      raise exception 'Armory checkout status cannot be reopened' using errcode = '23514';
    end if;

    -- A recorded exclusion can never be undone by editing a listing or snapshot.
    if old.affiliate_product_eligibility in ('excluded_gear', 'excluded_apparel') then
      new.affiliate_product_eligibility := old.affiliate_product_eligibility;
    elsif new.item_category = 'gear' then
      new.affiliate_product_eligibility := 'excluded_gear';
    else
      new.affiliate_product_eligibility := old.affiliate_product_eligibility;
    end if;
    return new;
  end if;

  if new.item_category = 'gear' then
    new.affiliate_product_eligibility := 'excluded_gear';
  elsif exists (
    select 1
    from private.printful_managed_items as managed
    join private.printful_apparel_products as approved
      on approved.product_id = managed.product_id
      and approved.item_id = managed.item_id
    where managed.item_id = new.item_id
      and approved.classification = 'apparel'
  ) then
    new.affiliate_product_eligibility := 'excluded_apparel';
  else
    new.affiliate_product_eligibility := 'eligible';
  end if;
  return new;
end;
$$;
revoke all on function private.stamp_armory_checkout_affiliate_eligibility()
  from public, anon, authenticated, service_role;

create trigger armory_checkout_intents_affiliate_eligibility
before insert or update on public.armory_checkout_intents
for each row execute function private.stamp_armory_checkout_affiliate_eligibility();

create function private.guard_purchase_affiliate_proof()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Keep the purchase's kind, frozen category, intent/session binding, buyer,
  -- seller, variant, and commission basis stable after payment. Mutable refund
  -- and fulfillment fields are outside this proof.
  if (to_jsonb(new) - array[
        'item_id', 'member_id', 'seller_id', 'refunded_at', 'fulfillment_status',
        'tracking_number', 'shipped_at', 'shipping_name', 'shipping_address'
      ]) is distinct from
     (to_jsonb(old) - array[
        'item_id', 'member_id', 'seller_id', 'refunded_at', 'fulfillment_status',
        'tracking_number', 'shipped_at', 'shipping_name', 'shipping_address'
      ]) then
    raise exception 'Purchase affiliate proof is immutable' using errcode = '23514';
  end if;

  if new.item_id is distinct from old.item_id
    and not (
      old.item_id is not null and new.item_id is null
      and pg_trigger_depth() > 1
      and not exists (select 1 from public.armory_items where id = old.item_id)
    )
  then
    raise exception 'Purchase item identity is immutable' using errcode = '23514';
  end if;
  if new.member_id is distinct from old.member_id
    and not (
      old.member_id is not null and new.member_id is null
      and pg_trigger_depth() > 1
      and not exists (select 1 from public.profiles where id = old.member_id)
    )
  then
    raise exception 'Purchase buyer identity is immutable' using errcode = '23514';
  end if;
  if new.seller_id is distinct from old.seller_id
    and not (
      old.seller_id is not null and new.seller_id is null
      and pg_trigger_depth() > 1
      and not exists (select 1 from public.profiles where id = old.seller_id)
    )
  then
    raise exception 'Purchase seller identity is immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_purchase_affiliate_proof()
  from public, anon, authenticated, service_role;

create trigger purchases_guard_affiliate_proof_update
before update on public.purchases
for each row execute function private.guard_purchase_affiliate_proof();

create function private.affiliate_purchase_eligibility(target_purchase_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  purchase_row public.purchases%rowtype;
  intent_row public.armory_checkout_intents%rowtype;
begin
  select purchase.* into purchase_row
  from public.purchases as purchase
  where purchase.id = target_purchase_id;
  if not found then return 'unknown'; end if;

  -- The Printful order snapshot wins over a conflicting generic purchase kind
  -- or category. Stripe session is the exact binding key.
  if exists (
    select 1
    from private.printful_apparel_orders as order_row
    where order_row.stripe_session_id = purchase_row.stripe_session_id
      and order_row.classification = 'apparel'
  ) then
    return 'excluded_apparel';
  end if;
  if purchase_row.refunded_at is not null then return 'unknown'; end if;

  -- Membership invoices are eligible only as distinct membership purchases.
  if purchase_row.kind = 'membership' then
    if not exists (
      select 1
      from private.printful_apparel_orders as order_row
      where order_row.stripe_session_id = purchase_row.stripe_session_id
    )
      and purchase_row.item_id is null
      and purchase_row.checkout_intent_id is null
      and purchase_row.item_category is null
      and purchase_row.printful_sku is null
      and purchase_row.printful_sync_variant_id is null
      and purchase_row.size is null
      and purchase_row.shipping_cents = 0
    then
      return 'eligible';
    end if;
    return 'unknown';
  end if;

  if purchase_row.kind <> 'item' or purchase_row.checkout_intent_id is null then
    return 'unknown';
  end if;

  select intent.* into intent_row
  from public.armory_checkout_intents as intent
  where intent.id = purchase_row.checkout_intent_id
    and intent.status = 'paid'
    and intent.stripe_session_id = purchase_row.stripe_session_id
    and intent.item_category is not distinct from purchase_row.item_category
    and intent.member_id is not distinct from purchase_row.member_id
    and intent.seller_id is not distinct from purchase_row.seller_id
    and (purchase_row.item_id is null or purchase_row.item_id = intent.item_id);
  if not found then return 'unknown'; end if;

  -- The frozen category still denies Gear if a current listing changes later.
  -- The exact Printful order classification was checked above.
  if intent_row.item_category = 'gear'
    or intent_row.affiliate_product_eligibility = 'excluded_gear'
  then
    return 'excluded_gear';
  end if;
  if intent_row.affiliate_product_eligibility in ('eligible', 'excluded_apparel') then
    return intent_row.affiliate_product_eligibility;
  end if;
  return 'unknown';
end;
$$;
revoke all on function private.affiliate_purchase_eligibility(uuid)
  from public, anon, authenticated, service_role;

create function public.affiliate_purchase_eligibility(target_purchase_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  return private.affiliate_purchase_eligibility(target_purchase_id);
end;
$$;
revoke all on function public.affiliate_purchase_eligibility(uuid)
  from public, anon, authenticated;
grant execute on function public.affiliate_purchase_eligibility(uuid) to service_role;

create function public.affiliate_commission_eligibility(target_commission_ids uuid[])
returns table (commission_id uuid, status text, eligibility text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  target_count integer := coalesce(cardinality(target_commission_ids), 0);
begin
  if target_count > 1000 then
    raise exception 'Affiliate eligibility batch is too large' using errcode = '22023';
  end if;
  if target_count <> (
    select count(distinct request.requested_id)::integer
    from unnest(coalesce(target_commission_ids, '{}'::uuid[])) as request(requested_id)
  ) then
    raise exception 'Affiliate eligibility batch contains duplicate IDs' using errcode = '22023';
  end if;
  if auth.uid() is null and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  return query
  select commission.id,
    commission.status::text,
    case
      when commission.status in ('paid', 'void') then 'eligible'
      else private.affiliate_purchase_eligibility(commission.purchase_id)
    end
  from public.commissions as commission
  where commission.id = any(coalesce(target_commission_ids, '{}'::uuid[]))
    and (
      commission.affiliate_id = auth.uid()
      or (select private.is_admin())
      or coalesce(auth.role(), '') = 'service_role'
    );
end;
$$;
revoke all on function public.affiliate_commission_eligibility(uuid[])
  from public, anon;
grant execute on function public.affiliate_commission_eligibility(uuid[])
  to authenticated, service_role;

create function private.guard_affiliate_commission_payout()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'paid'
      and private.affiliate_purchase_eligibility(new.purchase_id) is distinct from 'eligible'
    then
      raise exception 'This commission is not eligible for payout' using errcode = '23514';
    end if;
  else
    if (to_jsonb(new) - array['status', 'purchase_id', 'referred_user_id', 'payout_id'])
         is distinct from
       (to_jsonb(old) - array['status', 'purchase_id', 'referred_user_id', 'payout_id']) then
      raise exception 'Affiliate commission financial history is immutable' using errcode = '23514';
    end if;
    if new.purchase_id is distinct from old.purchase_id
      and not (
        old.purchase_id is not null and new.purchase_id is null
        and pg_trigger_depth() > 1
        and not exists (select 1 from public.purchases where id = old.purchase_id)
      )
    then
      raise exception 'Affiliate commission purchase binding is immutable' using errcode = '23514';
    end if;
    if new.referred_user_id is distinct from old.referred_user_id
      and not (
        old.referred_user_id is not null and new.referred_user_id is null
        and pg_trigger_depth() > 1
        and not exists (select 1 from public.profiles where id = old.referred_user_id)
      )
    then
      raise exception 'Affiliate commission referral identity is immutable' using errcode = '23514';
    end if;
    if new.payout_id is distinct from old.payout_id
      and not (
        old.payout_id is not null and new.payout_id is null
        and pg_trigger_depth() > 1
        and not exists (select 1 from public.affiliate_payouts where id = old.payout_id)
      )
      and not (
        old.status = 'pending' and new.status = 'paid'
        and old.payout_id is null and new.payout_id is not null
      )
    then
      raise exception 'Affiliate commission payout binding is immutable' using errcode = '23514';
    end if;
    if new.status is distinct from old.status
      and not (
        old.status = 'pending' and new.status in ('paid', 'void')
      )
    then
      raise exception 'Paid affiliate history cannot be changed' using errcode = '23514';
    end if;
    if new.status = 'paid' and old.status <> 'paid'
      and private.affiliate_purchase_eligibility(new.purchase_id) is distinct from 'eligible'
    then
      raise exception 'This commission is not eligible for payout' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_affiliate_commission_payout()
  from public, anon, authenticated, service_role;

create trigger commissions_guard_affiliate_payout_insert
before insert on public.commissions
for each row execute function private.guard_affiliate_commission_payout();

create trigger commissions_guard_affiliate_payout_update
before update on public.commissions
for each row execute function private.guard_affiliate_commission_payout();
