-- Capture new operational finance evidence in the same transaction as its source row.
-- These triggers only enqueue bounded facts. They never call a provider, create a payout,
-- recalculate commission eligibility, or infer that a source row is a second cash movement.
begin;

create function private.finance_capture_safe_id(p_value text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_value is not null
      and char_length(p_value) between 1 and 200
      and p_value ~ '^[A-Za-z0-9_.:/-]+$'
    then p_value
    else null
  end;
$$;

create function private.finance_capture_purchase_reference(p_reference text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  safe_reference text := private.finance_capture_safe_id(p_reference);
begin
  return jsonb_build_object(
    'stripe_invoice_id', case
      when safe_reference ~ '^in_[A-Za-z0-9_]{1,197}$' then safe_reference
      else null
    end,
    'stripe_checkout_session_id', case
      when safe_reference ~ '^cs_[A-Za-z0-9_]{1,197}$' then safe_reference
      else null
    end,
    'object_kind', case
      when safe_reference ~ '^in_[A-Za-z0-9_]{1,197}$' then 'invoice'
      when safe_reference ~ '^cs_[A-Za-z0-9_]{1,197}$' then 'checkout_session'
      when safe_reference is not null then 'unclassified_payment_reference'
      else null
    end,
    'decision_code', case
      when p_reference is not null and safe_reference is null then 'payment_reference_unavailable'
      when safe_reference is not null
        and safe_reference !~ '^in_[A-Za-z0-9_]{1,197}$'
        and safe_reference !~ '^cs_[A-Za-z0-9_]{1,197}$'
      then 'unclassified_payment_reference'
      else null
    end
  );
end;
$$;

create function private.finance_capture_purchase_fact(p_purchase public.purchases, p_refund_only boolean default false)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p_refund_only then
    jsonb_build_object(
      'purchase_id', p_purchase.id::text,
      'provider', 'stripe',
      'refunded_at', p_purchase.refunded_at,
      'created_at', p_purchase.created_at
    ) || private.finance_capture_purchase_reference(p_purchase.stripe_session_id)
  else
    jsonb_build_object(
      'purchase_id', p_purchase.id::text,
      'provider', 'stripe',
      'amount_cents', p_purchase.amount_cents::text,
      'platform_fee_cents', p_purchase.fee_cents::text,
      'shipping_cents', p_purchase.shipping_cents::text,
      'currency_code', case when p_purchase.currency ~ '^[A-Za-z]{3}$' then upper(p_purchase.currency) else null end,
      'refunded_at', p_purchase.refunded_at,
      'created_at', p_purchase.created_at
    ) || private.finance_capture_purchase_reference(p_purchase.stripe_session_id)
  end;
$$;

create function private.finance_capture_purchase_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform finance.enqueue_capture_source(
      'purchase', old.id::text, 'purchase_deleted', null,
      private.finance_capture_purchase_fact(old, false)
    );
    return old;
  end if;

  if tg_op = 'INSERT' then
    perform finance.enqueue_capture_source(
      'purchase', new.id::text, 'purchase_paid', null,
      private.finance_capture_purchase_fact(new, false)
    );

    -- A refund can be recorded before its checkout row arrives. Preserve both the purchase
    -- obligation and the already-observed refund marker in the same insert transaction.
    if new.refunded_at is not null then
      perform finance.enqueue_capture_source(
        'purchase', new.id::text, 'purchase_refunded', null,
        private.finance_capture_purchase_fact(new, true)
      );
    end if;
    return new;
  end if;

  if old.refunded_at is null and new.refunded_at is not null then
    perform finance.enqueue_capture_source(
      'purchase', new.id::text, 'purchase_refunded', null,
      private.finance_capture_purchase_fact(new, true)
    );
  end if;
  return new;
end;
$$;

create trigger finance_capture_purchases_source
after insert or update of refunded_at or delete on public.purchases
for each row execute function private.finance_capture_purchase_source();

create function private.finance_capture_program_payment_fact(p_payment public.program_payment_records)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  source_attempt public.program_checkout_attempts%rowtype;
begin
  select attempt.* into source_attempt
  from public.program_checkout_attempts as attempt
  where attempt.id = p_payment.attempt_id;

  return jsonb_build_object(
    'source_id', p_payment.id::text,
    'attempt_id', p_payment.attempt_id::text,
    'stripe_invoice_id', private.finance_capture_safe_id(p_payment.stripe_invoice_id),
    'stripe_payment_intent_id', private.finance_capture_safe_id(p_payment.stripe_payment_intent_id),
    'amount_cents', p_payment.amount_cents::text,
    'currency_code', upper(p_payment.currency),
    'program_id', source_attempt.program_id::text,
    'provider', 'stripe',
    'account_id', private.finance_capture_safe_id(source_attempt.merchant_account_id),
    'merchant_account_id', private.finance_capture_safe_id(source_attempt.merchant_account_id),
    'connected_account_id', private.finance_capture_safe_id(source_attempt.connected_account_id),
    'livemode', source_attempt.livemode,
    'created_at', p_payment.created_at
  );
end;
$$;

create function private.finance_capture_program_payment_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform finance.enqueue_capture_source(
      'program_payment', old.id::text, 'program_payment_deleted', null,
      private.finance_capture_program_payment_fact(old)
    );
    return old;
  end if;

  perform finance.enqueue_capture_source(
    'program_payment', new.id::text, 'program_payment_recorded', null,
    private.finance_capture_program_payment_fact(new)
  );
  return new;
end;
$$;

create trigger finance_capture_program_payment_records_source
after insert or delete on public.program_payment_records
for each row execute function private.finance_capture_program_payment_source();

-- A program risk hold is an operational observation, not evidence of a cash refund or dispute
-- movement. Use the checkout-attempt identity and only the source's verified provider bindings.
create function private.finance_capture_program_hold_fact(
  p_attempt public.program_checkout_attempts,
  p_status text default 'held'
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'attempt_id', p_attempt.id::text,
    'status', p_status,
    'decision_code', case
      when risk_event.event_type = 'charge.refunded' then 'refund_risk_hold'
      when risk_event.event_type like 'charge.dispute.%' then 'dispute_risk_hold'
      else 'provider_event_missing'
    end,
    'provider', 'stripe',
    'event_id', private.finance_capture_safe_id(risk_event.stripe_event_id),
    'event_type', case when risk_event.event_type ~ '^[a-z][a-z0-9_.-]{0,160}$' then risk_event.event_type else null end,
    'program_id', p_attempt.program_id::text,
    'stripe_session_id', private.finance_capture_safe_id(p_attempt.stripe_session_id),
    'stripe_payment_intent_id', private.finance_capture_safe_id(p_attempt.stripe_payment_intent_id),
    'stripe_invoice_id', private.finance_capture_safe_id(p_attempt.stripe_invoice_id),
    'object_id', private.finance_capture_safe_id(p_attempt.stripe_subscription_id),
    'object_kind', case when p_attempt.stripe_subscription_id is not null then 'subscription' else null end,
    'account_id', private.finance_capture_safe_id(p_attempt.merchant_account_id),
    'merchant_account_id', private.finance_capture_safe_id(p_attempt.merchant_account_id),
    'connected_account_id', private.finance_capture_safe_id(p_attempt.connected_account_id),
    'currency_code', case when p_attempt.currency ~ '^[A-Za-z]{3}$' then upper(p_attempt.currency) else null end,
    'livemode', p_attempt.livemode
  )
  from (select 1) as singleton
  left join lateral (
    select event.stripe_event_id, event.event_type
    from public.program_billing_events as event
    where event.attempt_id = p_attempt.id
      and (
        event.event_type = 'charge.refunded'
        or event.event_type like 'charge.dispute.%'
      )
    order by event.created_at desc, event.stripe_event_id desc
    limit 1
  ) as risk_event on true;
$$;

create function private.finance_capture_program_hold_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'held' then
      perform finance.enqueue_capture_source(
        'program_hold', old.id::text, 'program_hold_deleted', null,
        private.finance_capture_program_hold_fact(old, old.status)
      );
    end if;
    return old;
  end if;

  if new.status = 'held' and tg_op = 'INSERT' then
    perform finance.enqueue_capture_source(
      'program_hold', new.id::text, 'program_hold_placed', null,
      private.finance_capture_program_hold_fact(new, new.status)
    );
  elsif new.status = 'held' and old.status is distinct from 'held' then
    perform finance.enqueue_capture_source(
      'program_hold', new.id::text, 'program_hold_placed', null,
      private.finance_capture_program_hold_fact(new, new.status)
    );
  elsif old.status = 'held' and new.status is distinct from 'held' then
    perform finance.enqueue_capture_source(
      'program_hold', new.id::text, 'program_hold_released', null,
      private.finance_capture_program_hold_fact(new, new.status)
    );
  end if;
  return new;
end;
$$;

create trigger finance_capture_program_checkout_hold_source
after insert or update of status or delete on public.program_checkout_attempts
for each row execute function private.finance_capture_program_hold_source();

create function private.finance_capture_commission_fact(p_commission public.commissions)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  safe_rate text;
  safe_rate_digest text;
  safe_rate_length integer;
begin
  if p_commission.rate is not null then
    if p_commission.rate ~ '^(100(\.0{1,2})?|[0-9]{1,2}(\.[0-9]{1,2})?)%$'
      or p_commission.rate ~ '^\$(0|[1-9][0-9]{0,2}(,[0-9]{3})*)\.[0-9]{2} flat$' then
      safe_rate := p_commission.rate;
    else
      safe_rate_digest := encode(extensions.digest(convert_to(p_commission.rate, 'UTF8'), 'sha256'), 'hex');
      safe_rate_length := char_length(p_commission.rate);
    end if;
  end if;

  return jsonb_build_object(
    'commission_id', p_commission.id::text,
    'affiliate_id', p_commission.affiliate_id::text,
    'purchase_id', p_commission.purchase_id::text,
    'commission_kind', p_commission.kind::text,
    'base_cents', p_commission.base_cents::text,
    'rate_text', safe_rate,
    'rate_digest', safe_rate_digest,
    'rate_length', safe_rate_length,
    'decision_code', case when p_commission.rate is not null and safe_rate is null then 'unrecognized_commission_rate' else null end,
    'amount_cents', p_commission.amount_cents::text,
    'status', p_commission.status::text,
    'available_at', p_commission.available_at,
    'payout_id', p_commission.payout_id::text,
    'created_at', p_commission.created_at
  );
end;
$$;

create function private.finance_capture_commission_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  change_kind text;
begin
  if tg_op = 'DELETE' then
    perform finance.enqueue_capture_source(
      'commission', old.id::text, 'commission_deleted', null,
      private.finance_capture_commission_fact(old)
    );
    return old;
  end if;

  if tg_op = 'INSERT' then
    perform finance.enqueue_capture_source(
      'commission', new.id::text, 'commission_created', null,
      private.finance_capture_commission_fact(new)
    );
    return new;
  end if;

  if row(new.affiliate_id, new.purchase_id, new.kind, new.base_cents, new.rate,
      new.amount_cents, new.status, new.available_at, new.payout_id)
    is not distinct from
     row(old.affiliate_id, old.purchase_id, old.kind, old.base_cents, old.rate,
      old.amount_cents, old.status, old.available_at, old.payout_id) then
    return new;
  end if;

  change_kind := case
    when old.status is distinct from new.status and new.status = 'void' then 'commission_voided'
    when old.status is distinct from new.status and new.status = 'paid' then 'commission_paid'
    else 'commission_status_changed'
  end;
  perform finance.enqueue_capture_source(
    'commission', new.id::text, change_kind, null,
    private.finance_capture_commission_fact(new)
  );
  return new;
end;
$$;

create trigger finance_capture_commissions_source
after insert or update or delete on public.commissions
for each row execute function private.finance_capture_commission_source();

create function private.finance_capture_affiliate_payout_fact(p_payout public.affiliate_payouts)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'payout_id', p_payout.id::text,
    'affiliate_id', p_payout.affiliate_id::text,
    'amount_cents', p_payout.amount_cents::text,
    'stripe_transfer_id', private.finance_capture_safe_id(p_payout.stripe_transfer_id),
    'created_at', p_payout.created_at
  );
$$;

create function private.finance_capture_affiliate_payout_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform finance.enqueue_capture_source(
      'affiliate_payout', old.id::text, 'affiliate_payout_deleted', null,
      private.finance_capture_affiliate_payout_fact(old)
    );
    return old;
  end if;

  perform finance.enqueue_capture_source(
    'affiliate_payout', new.id::text, 'affiliate_payout_paid', null,
    private.finance_capture_affiliate_payout_fact(new)
  );
  return new;
end;
$$;

create trigger finance_capture_affiliate_payouts_source
after insert or delete on public.affiliate_payouts
for each row execute function private.finance_capture_affiliate_payout_source();

create function private.finance_capture_payout_attempt_fact(p_attempt private.affiliate_payout_attempts)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  exception_count integer;
  exception_ids_sha256 text;
begin
  select count(*)::integer,
    encode(extensions.digest(
      convert_to(coalesce(string_agg(exception_id::text, ',' order by exception_id), ''), 'UTF8'),
      'sha256'
    ), 'hex')
  into exception_count, exception_ids_sha256
  from unnest(coalesce(p_attempt.exception_commission_ids, '{}'::uuid[])) as claimed(exception_id);

  return jsonb_build_object(
    'attempt_id', p_attempt.id::text,
    'affiliate_id', p_attempt.affiliate_id::text,
    'amount_cents', p_attempt.amount_cents::text,
    'commission_count', p_attempt.commission_count,
    'status', p_attempt.status,
    'stripe_transfer_id', private.finance_capture_safe_id(p_attempt.stripe_transfer_id),
    'payout_id', p_attempt.payout_id::text,
    'exception_count', coalesce(exception_count, 0),
    'exception_digest', exception_ids_sha256,
    'created_at', p_attempt.created_at,
    'finished_at', p_attempt.finished_at
  );
end;
$$;

create function private.finance_capture_payout_attempt_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  change_kind text;
  exception_commission_id uuid;
begin
  if tg_op = 'DELETE' then
    perform finance.enqueue_capture_source(
      'affiliate_payout_attempt', old.id::text, 'payout_attempt_deleted', null,
      private.finance_capture_payout_attempt_fact(old)
    );
    return old;
  end if;

  if tg_op = 'INSERT' then
    change_kind := case new.status
      when 'paid' then 'payout_attempt_completed'
      when 'released' then 'payout_attempt_released'
      else 'payout_attempt_started'
    end;
  elsif old.status is distinct from new.status and new.status = 'paid' then
    change_kind := 'payout_attempt_completed';
  elsif old.status is distinct from new.status and new.status = 'released' then
    change_kind := 'payout_attempt_released';
  elsif old.stripe_transfer_id is distinct from new.stripe_transfer_id
    and new.stripe_transfer_id is not null then
    change_kind := 'payout_attempt_transfer_recorded';
  elsif row(new.affiliate_id, new.amount_cents, new.commission_count, new.status,
      new.stripe_transfer_id, new.payout_id, new.exception_commission_ids, new.finished_at)
    is distinct from
     row(old.affiliate_id, old.amount_cents, old.commission_count, old.status,
      old.stripe_transfer_id, old.payout_id, old.exception_commission_ids, old.finished_at) then
    change_kind := 'payout_attempt_status_changed';
  else
    return new;
  end if;

  perform finance.enqueue_capture_source(
    'affiliate_payout_attempt', new.id::text, change_kind, null,
    private.finance_capture_payout_attempt_fact(new)
  );

  -- The attempt payload carries only a count and digest. Each exceptional commission remains
  -- independently addressable and bounded, linked to its attempt with its own immutable fact.
  if (tg_op = 'INSERT' and cardinality(new.exception_commission_ids) > 0)
    or (tg_op = 'UPDATE'
      and new.exception_commission_ids is distinct from old.exception_commission_ids) then
    foreach exception_commission_id in array coalesce(new.exception_commission_ids, '{}'::uuid[]) loop
      perform finance.enqueue_capture_source(
        'affiliate_payout_claim', new.id::text || ':' || exception_commission_id::text,
        'payout_claim_exception', null,
        jsonb_build_object(
          'commission_id', exception_commission_id::text,
          'attempt_id', new.id::text,
          'status', 'exception',
          'exception_code', 'commission_not_payable_at_payout'
        )
      );
    end loop;
  end if;
  return new;
end;
$$;

create trigger finance_capture_affiliate_payout_attempts_source
after insert or update or delete on private.affiliate_payout_attempts
for each row execute function private.finance_capture_payout_attempt_source();

create function private.finance_capture_payout_claim_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform finance.enqueue_capture_source(
      'affiliate_payout_claim', old.attempt_id::text || ':' || old.commission_id::text,
      'payout_claim_removed', null,
      jsonb_build_object(
        'commission_id', old.commission_id::text,
        'attempt_id', old.attempt_id::text,
        'status', 'removed'
      )
    );
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if row(old.attempt_id, old.commission_id) is not distinct from row(new.attempt_id, new.commission_id) then
      return new;
    end if;

    perform finance.enqueue_capture_source(
      'affiliate_payout_claim', old.attempt_id::text || ':' || old.commission_id::text,
      'payout_claim_removed', null,
      jsonb_build_object(
        'commission_id', old.commission_id::text,
        'attempt_id', old.attempt_id::text,
        'status', 'removed'
      )
    );
  end if;

  perform finance.enqueue_capture_source(
    'affiliate_payout_claim', new.attempt_id::text || ':' || new.commission_id::text,
    'payout_claim_added', null,
    jsonb_build_object(
      'commission_id', new.commission_id::text,
      'attempt_id', new.attempt_id::text,
      'status', 'claimed'
    )
  );
  return new;
end;
$$;

create trigger finance_capture_affiliate_payout_claims_source
after insert or update or delete on private.affiliate_payout_claims
for each row execute function private.finance_capture_payout_claim_source();

create function private.finance_capture_apparel_order_fact(p_order private.printful_apparel_orders)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'order_id', p_order.id::text,
    'stripe_session_id', private.finance_capture_safe_id(p_order.stripe_session_id),
    'stripe_payment_intent_id', private.finance_capture_safe_id(p_order.stripe_payment_intent_id),
    'event_id', private.finance_capture_safe_id(p_order.stripe_event_id),
    'amount_cents', p_order.stripe_paid_cents::text,
    'net_amount_cents', p_order.stripe_net_revenue_cents::text,
    'provider', 'stripe',
    'livemode', p_order.stripe_livemode,
    'currency_code', case when p_order.currency ~ '^[A-Za-z]{3}$' then upper(p_order.currency) else null end,
    'status', p_order.status,
    'exception_code', case when p_order.last_safe_error_code ~ '^[a-z][a-z0-9_.-]{0,79}$' then p_order.last_safe_error_code else null end,
    'created_at', p_order.created_at,
    'updated_at', p_order.updated_at
  );
$$;

create function private.finance_capture_apparel_order_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  capture_paid boolean;
  capture_update boolean;
  change_kind text;
begin
  if tg_op = 'DELETE' then
    if old.stripe_payment_intent_id is not null
      or old.stripe_paid_cents is not null
      or old.status in ('paid_waiting_net', 'paid_waiting_address_quote', 'queued', 'leased',
        'create_unknown', 'draft_created', 'quote_pending', 'confirm_unknown', 'confirmed',
        'partial', 'fulfilled', 'definitive_unfulfilled', 'refund_pending', 'refunded',
        'test_mode_blocked', 'late_paid_blocked', 'resolution_hold') then
      perform finance.enqueue_capture_source(
        'apparel_order', old.id::text, 'apparel_order_deleted', null,
        private.finance_capture_apparel_order_fact(old)
      );
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.stripe_payment_intent_id is null and new.stripe_paid_cents is null
      and new.status not in ('paid_waiting_net', 'paid_waiting_address_quote', 'queued', 'leased',
        'create_unknown', 'draft_created', 'quote_pending', 'confirm_unknown', 'confirmed',
        'partial', 'fulfilled', 'definitive_unfulfilled', 'refund_pending', 'refunded',
        'test_mode_blocked', 'late_paid_blocked', 'resolution_hold') then
      return new;
    end if;
    change_kind := case
      when new.stripe_paid_cents is not null or new.status in ('paid_waiting_net', 'paid_waiting_address_quote')
        then 'apparel_order_paid'
      else 'apparel_order_status_changed'
    end;
  else
    capture_paid :=
      (old.stripe_payment_intent_id is distinct from new.stripe_payment_intent_id and new.stripe_payment_intent_id is not null)
      or (old.stripe_paid_cents is distinct from new.stripe_paid_cents and new.stripe_paid_cents is not null)
      or (old.stripe_event_id is distinct from new.stripe_event_id and new.stripe_event_id is not null)
      or (old.stripe_livemode is distinct from new.stripe_livemode and new.stripe_livemode is not null)
      or (old.stripe_net_revenue_cents is distinct from new.stripe_net_revenue_cents and new.stripe_net_revenue_cents is not null);
    capture_update :=
      (old.stripe_net_revenue_cents is distinct from new.stripe_net_revenue_cents)
      or (old.status is distinct from new.status and new.status in (
        'paid_waiting_net', 'paid_waiting_address_quote', 'refund_pending', 'refunded',
        'test_mode_blocked', 'late_paid_blocked', 'resolution_hold'
      ))
      or (old.last_safe_error_code is distinct from new.last_safe_error_code and new.last_safe_error_code is not null);
    if not capture_paid and not capture_update then return new; end if;
    change_kind := case when capture_paid then 'apparel_order_paid' else 'apparel_order_status_changed' end;
  end if;

  perform finance.enqueue_capture_source(
    'apparel_order', new.id::text, change_kind, null,
    private.finance_capture_apparel_order_fact(new)
  );
  return new;
end;
$$;

create trigger finance_capture_apparel_orders_source
after insert or update or delete on private.printful_apparel_orders
for each row execute function private.finance_capture_apparel_order_source();

revoke all on function private.finance_capture_safe_id(text) from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_purchase_reference(text) from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_purchase_fact(public.purchases, boolean) from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_purchase_source() from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_program_payment_fact(public.program_payment_records) from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_program_payment_source() from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_program_hold_fact(public.program_checkout_attempts, text) from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_program_hold_source() from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_commission_fact(public.commissions) from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_commission_source() from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_affiliate_payout_fact(public.affiliate_payouts) from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_affiliate_payout_source() from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_payout_attempt_fact(private.affiliate_payout_attempts) from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_payout_attempt_source() from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_payout_claim_source() from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_apparel_order_fact(private.printful_apparel_orders) from public, anon, authenticated, service_role;
revoke all on function private.finance_capture_apparel_order_source() from public, anon, authenticated, service_role;

comment on function private.finance_capture_purchase_source() is
  'Atomically captures new purchase facts and durable commission/refund domain obligations; never computes commission eligibility.';
comment on function private.finance_capture_program_hold_source() is
  'Captures an allowlisted program payment hold observation without creating a cash movement.';
comment on function private.finance_capture_payout_attempt_source() is
  'Captures payout attempt facts with bounded count/digest summaries and independently linked exception facts.';

commit;
