-- Backwards-compatible V2 processor components. This migration precedes the
-- capture core migration so the component store and ingestion API exist first.
-- Schema 1 canonicalization remains a verbatim helper copied from the merged
-- foundation migration; schema 2 adds signed components to the canonical hash.
begin;

create table finance.processor_components (
  source_event_id uuid not null references finance.source_events(id) on delete restrict,
  component_id text not null check (component_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  kind text not null check (kind in ('principal','fee','net')),
  amount_minor bigint,
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  provider_balance_transaction_id text check (
    provider_balance_transaction_id is null
    or provider_balance_transaction_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'
  ),
  basis text not null check (basis in ('actual','unknown')),
  created_at timestamptz not null default clock_timestamp(),
  primary key (source_event_id, component_id),
  check ((basis = 'actual' and amount_minor is not null and provider_balance_transaction_id is not null)
    or (basis = 'unknown' and amount_minor is null))
);

create unique index finance_source_events_v2_balance_transaction_identity_uq
  on finance.source_events (
    source_provider, source_account_id, source_livemode, source_record_kind, source_record_id
  )
  where schema_version = 2 and source_record_kind = 'balance_transaction';

alter table finance.processor_components enable row level security;
alter table finance.processor_components force row level security;
revoke all on finance.processor_components from public, anon, authenticated, service_role;

create function finance.guard_processor_component_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_parent_status text;
begin
  if tg_op = 'INSERT' then
    select se.status into v_parent_status
    from finance.source_events as se
    where se.id = new.source_event_id
    for update;
    if not found or v_parent_status <> 'received' then
      raise exception 'Finance processor components can only be inserted during initial ingestion'
        using errcode = '55000';
    end if;
    return new;
  end if;
  raise exception 'Finance processor components are immutable' using errcode = '55000';
end;
$$;

create trigger processor_components_insert_guard
before insert on finance.processor_components
for each row execute function finance.guard_processor_component_write();
create trigger processor_components_immutable
before update or delete on finance.processor_components
for each row execute function finance.guard_processor_component_write();
create trigger processor_components_no_truncate
before truncate on finance.processor_components
for each statement execute function finance.guard_processor_component_write();

alter table finance.transactions drop constraint if exists transactions_fee_basis_check;
alter table finance.transactions drop constraint if exists transactions_check;
alter table finance.transactions
  add constraint transactions_fee_basis_check
  check (fee_basis in ('actual','estimated','unknown','componentized'));
alter table finance.transactions
  add constraint transactions_fee_basis_amount_check
  check (
    (fee_basis = 'unknown' and processing_fee_minor is null)
    or (fee_basis in ('actual','estimated') and processing_fee_minor is not null)
    or (fee_basis = 'componentized' and processing_fee_minor is null)
  );

create function finance.canonical_event_v1(p_event jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_source jsonb;
  v_transaction jsonb;
  v_allocations jsonb;
  v_item jsonb;
  v_allocation jsonb;
  v_source_refs jsonb;
  v_transaction_refs jsonb;
  v_event_key text;
  v_key text;
  v_text text;
  v_time timestamptz;
  v_gross bigint;
  v_fee bigint;
  v_fee_basis text;
  v_sum numeric := 0;
  v_fee_allocated numeric := 0;
  v_amount bigint;
  v_idx integer := 0;
  v_count integer;
  v_allowed_transaction_keys text[] := array[
    'original_order_id', 'invoice_id', 'payment_processor_transaction_id',
    'customer_account_id', 'seller_account_id', 'professional_account_id',
    'affiliate_account_id', 'vendor_account_id', 'product_or_service_id',
    'membership_subscription_id', 'currency_code', 'gross_amount_minor',
    'discount_amount_minor', 'promotional_adjustment_minor', 'tax_amount_minor',
    'shipping_amount_minor', 'processing_fee_minor', 'fee_basis',
    'compensation_rule_version', 'policy_version', 'refund_amount_minor',
    'chargeback_amount_minor', 'payment_confirmed_at', 'references'
  ];
begin
  if p_event is null or jsonb_typeof(p_event) is distinct from 'object' or pg_column_size(p_event) > 32768
    or p_event - array['schema_version','event_key','event_type','occurred_at','source','transaction','allocations']
      <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'event';
  end if;
  if jsonb_typeof(p_event->'schema_version') is distinct from 'number'
    or p_event->>'schema_version' !~ '^[0-9]{1,3}$'
    or (p_event->>'schema_version')::integer <> 1 then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'schema_version';
  end if;

  v_text := p_event->>'event_key';
  if jsonb_typeof(p_event->'event_key') is distinct from 'string'
    or v_text !~ '^[A-Za-z0-9_.:/-]{1,200}$' then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'event_key';
  end if;
  v_event_key := v_text;

  v_text := p_event->>'event_type';
  if jsonb_typeof(p_event->'event_type') is distinct from 'string'
    or v_text !~ '^[a-z][a-z0-9_.:-]{0,99}$' then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'event_type';
  end if;

  v_text := p_event->>'occurred_at';
  if jsonb_typeof(p_event->'occurred_at') is distinct from 'string'
    or v_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'occurred_at';
  end if;
  begin
    v_time := v_text::timestamptz;
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'occurred_at';
  end;

  v_source := p_event->'source';
  if jsonb_typeof(v_source) is distinct from 'object'
    or v_source - array['provider','account_id','livemode','record_kind','record_id','references'] <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'source';
  end if;
  if jsonb_typeof(v_source->'provider') is distinct from 'string'
    or v_source->>'provider' !~ '^[a-z][a-z0-9_.-]{0,49}$'
    or jsonb_typeof(v_source->'account_id') is distinct from 'string'
    or v_source->>'account_id' !~ '^[A-Za-z0-9_.:/-]{1,200}$'
    or jsonb_typeof(v_source->'livemode') is distinct from 'boolean'
    or jsonb_typeof(v_source->'record_kind') is distinct from 'string'
    or v_source->>'record_kind' !~ '^[a-z][a-z0-9_.-]{0,79}$'
    or jsonb_typeof(v_source->'record_id') is distinct from 'string'
    or v_source->>'record_id' !~ '^[A-Za-z0-9_.:/-]{1,200}$' then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'source';
  end if;
  v_source_refs := finance.safe_reference_map(v_source->'references', array[
    'charge_id','payment_intent_id','invoice_id','refund_id','dispute_id',
    'settlement_id','balance_transaction_id'
  ], 'source.references');

  v_transaction := p_event->'transaction';
  if jsonb_typeof(v_transaction) is distinct from 'object'
    or v_transaction - v_allowed_transaction_keys <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'transaction';
  end if;
  foreach v_key in array array[
    'original_order_id','invoice_id','payment_processor_transaction_id',
    'customer_account_id','seller_account_id','professional_account_id',
    'affiliate_account_id','vendor_account_id','product_or_service_id',
    'membership_subscription_id','compensation_rule_version','policy_version'
  ] loop
    if v_transaction->v_key is not null and jsonb_typeof(v_transaction->v_key) <> 'null' then
      v_text := v_transaction->>v_key;
      if jsonb_typeof(v_transaction->v_key) is distinct from 'string'
        or v_text !~ '^[A-Za-z0-9_.:/-]{1,200}$' then
        raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'transaction.' || v_key;
      end if;
    end if;
  end loop;
  if jsonb_typeof(v_transaction->'currency_code') is distinct from 'string'
    or v_transaction->>'currency_code' !~ '^[A-Z]{3}$' then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'transaction.currency_code';
  end if;
  v_gross := finance.jsonb_minor(v_transaction, 'gross_amount_minor', true, 'transaction.gross_amount_minor');
  if v_gross < 0 then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'transaction.gross_amount_minor';
  end if;
  foreach v_key in array array[
    'discount_amount_minor','promotional_adjustment_minor','tax_amount_minor',
    'shipping_amount_minor','processing_fee_minor','refund_amount_minor','chargeback_amount_minor'
  ] loop
    v_amount := finance.jsonb_minor(v_transaction, v_key, false, 'transaction.' || v_key);
    if v_amount < 0 then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'transaction.' || v_key;
    end if;
  end loop;
  v_fee := finance.jsonb_minor(v_transaction, 'processing_fee_minor', false, 'transaction.processing_fee_minor');
  v_fee_basis := v_transaction->>'fee_basis';
  if jsonb_typeof(v_transaction->'fee_basis') is distinct from 'string'
    or v_fee_basis not in ('actual','estimated','unknown')
    or (v_fee_basis = 'unknown' and v_fee is not null)
    or (v_fee_basis in ('actual','estimated') and v_fee is null) then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'transaction.fee_basis';
  end if;

  if v_transaction->'payment_confirmed_at' is not null
    and jsonb_typeof(v_transaction->'payment_confirmed_at') <> 'null' then
    v_text := v_transaction->>'payment_confirmed_at';
    if jsonb_typeof(v_transaction->'payment_confirmed_at') is distinct from 'string'
      or v_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'transaction.payment_confirmed_at';
    end if;
    begin
      v_time := v_text::timestamptz;
    exception when others then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'transaction.payment_confirmed_at';
    end;
  end if;
  v_transaction_refs := finance.safe_reference_map(v_transaction->'references', array[
    'settlement_reference','bank_deposit_reference','payout_references',
    'general_ledger_references','supporting_document_references',
    'financial_exception_references','refund_reference','chargeback_reference'
  ], 'transaction.references');

  if jsonb_typeof(p_event->'allocations') is distinct from 'array'
    or jsonb_array_length(p_event->'allocations') > 100 then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'allocations';
  end if;
  v_allocations := '[]'::jsonb;
  for v_item in select value from jsonb_array_elements(p_event->'allocations') as item(value) loop
    v_idx := v_idx + 1;
    if jsonb_typeof(v_item) <> 'object'
      or v_item - array['allocation_type','amount_minor','source_reference'] <> '{}'::jsonb
      or jsonb_typeof(v_item->'allocation_type') is distinct from 'string'
      or v_item->>'allocation_type' not in (
        'platform_revenue','professional_compensation','affiliate_compensation',
        'vendor_compensation','tax','processing_fee','shipping','rounding','other'
      ) then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'allocations';
    end if;
    v_amount := finance.jsonb_minor(v_item, 'amount_minor', true, 'allocations.amount_minor');
    if v_amount <= 0 then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'allocations.amount_minor';
    end if;
    v_text := v_item->>'source_reference';
    if v_item->'source_reference' is not null and jsonb_typeof(v_item->'source_reference') <> 'null'
      and (jsonb_typeof(v_item->'source_reference') is distinct from 'string'
        or v_text !~ '^[A-Za-z0-9_.:/-]{1,200}$') then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'allocations.source_reference';
    end if;
    v_allocation := jsonb_build_object(
      'allocation_type', v_item->>'allocation_type',
      'amount_minor', v_amount::text,
      'source_reference', case when v_text is null then null else to_jsonb(v_text) end
    );
    v_allocations := v_allocations || jsonb_build_array(v_allocation);
    v_sum := v_sum + v_amount;
    if v_item->>'allocation_type' = 'processing_fee' then
      v_fee_allocated := v_fee_allocated + v_amount;
    end if;
  end loop;
  if v_sum <> v_gross or (v_gross > 0 and jsonb_array_length(v_allocations) = 0) then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'allocations';
  end if;
  if v_fee_allocated > 0 and (v_fee is null or v_fee_basis = 'unknown' or v_fee_allocated <> v_fee) then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'allocations.processing_fee';
  end if;
  select coalesce(jsonb_agg(value order by value->>'allocation_type', (value->>'amount_minor')::bigint,
    coalesce(value->>'source_reference','')), '[]'::jsonb)
    into v_allocations
  from jsonb_array_elements(v_allocations) as allocation(value);

  return jsonb_build_object(
    'schema_version', 1,
    'event_key', v_event_key,
    'event_type', p_event->>'event_type',
    'occurred_at', to_char((p_event->>'occurred_at')::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'source', jsonb_build_object(
      'provider', v_source->>'provider', 'account_id', v_source->>'account_id',
      'livemode', (v_source->>'livemode')::boolean, 'record_kind', v_source->>'record_kind',
      'record_id', v_source->>'record_id', 'references', v_source_refs
    ),
    'transaction', jsonb_build_object(
      'original_order_id', v_transaction->'original_order_id',
      'invoice_id', v_transaction->'invoice_id',
      'payment_processor_transaction_id', v_transaction->'payment_processor_transaction_id',
      'customer_account_id', v_transaction->'customer_account_id',
      'seller_account_id', v_transaction->'seller_account_id',
      'professional_account_id', v_transaction->'professional_account_id',
      'affiliate_account_id', v_transaction->'affiliate_account_id',
      'vendor_account_id', v_transaction->'vendor_account_id',
      'product_or_service_id', v_transaction->'product_or_service_id',
      'membership_subscription_id', v_transaction->'membership_subscription_id',
      'currency_code', v_transaction->>'currency_code',
      'gross_amount_minor', v_gross::text,
      'discount_amount_minor', finance.jsonb_minor(v_transaction, 'discount_amount_minor', false, 'transaction.discount_amount_minor')::text,
      'promotional_adjustment_minor', finance.jsonb_minor(v_transaction, 'promotional_adjustment_minor', false, 'transaction.promotional_adjustment_minor')::text,
      'tax_amount_minor', finance.jsonb_minor(v_transaction, 'tax_amount_minor', false, 'transaction.tax_amount_minor')::text,
      'shipping_amount_minor', finance.jsonb_minor(v_transaction, 'shipping_amount_minor', false, 'transaction.shipping_amount_minor')::text,
      'processing_fee_minor', v_fee::text, 'fee_basis', v_fee_basis,
      'compensation_rule_version', v_transaction->'compensation_rule_version',
      'policy_version', v_transaction->'policy_version',
      'refund_amount_minor', finance.jsonb_minor(v_transaction, 'refund_amount_minor', false, 'transaction.refund_amount_minor')::text,
      'chargeback_amount_minor', finance.jsonb_minor(v_transaction, 'chargeback_amount_minor', false, 'transaction.chargeback_amount_minor')::text,
      'payment_confirmed_at', case when v_transaction->'payment_confirmed_at' is null or jsonb_typeof(v_transaction->'payment_confirmed_at') = 'null'
        then null else to_jsonb(to_char((v_transaction->>'payment_confirmed_at')::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) end,
      'references', v_transaction_refs
    ),
    'allocations', v_allocations
  );
end;
$$;

create function finance.canonical_event_v2(p_event jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_legacy_event jsonb;
  v_base jsonb;
  v_components jsonb := '[]'::jsonb;
  v_component jsonb;
  v_normalized jsonb;
  v_source jsonb;
  v_transaction jsonb;
  v_component_id text;
  v_kind text;
  v_basis text;
  v_amount bigint;
  v_currency text;
  v_balance_transaction_id text;
  v_event_type text;
  v_fee_basis text;
  v_component_count integer;
  v_fee_count integer;
  v_distinct_ids integer;
  v_principal_count integer;
  v_net_count integer;
  v_principal bigint;
  v_fee_total numeric;
  v_fee_actual_count integer;
  v_fee_unknown_count integer;
  v_net bigint;
  v_principal_currency text;
  v_net_currency text;
  v_principal_basis text;
  v_net_basis text;
  v_gross bigint;
  v_expected_event_key text;
  v_mode_segment text;
begin
  if p_event is null or jsonb_typeof(p_event) is distinct from 'object'
    or pg_column_size(p_event) > 32768
    or p_event - array[
      'schema_version','event_key','event_type','occurred_at','source','transaction',
      'allocations','processor_components'
    ] <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'event';
  end if;
  if jsonb_typeof(p_event->'schema_version') is distinct from 'number'
    or p_event->>'schema_version' !~ '^[0-9]{1,3}$'
    or (p_event->>'schema_version')::integer <> 2 then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'schema_version';
  end if;
  if jsonb_typeof(p_event->'processor_components') is distinct from 'array'
    or jsonb_array_length(p_event->'processor_components') > 100 then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components';
  end if;
  if jsonb_typeof(p_event->'transaction') is distinct from 'object'
    or jsonb_typeof(p_event->'transaction'->'fee_basis') is distinct from 'string'
    or p_event->'transaction'->>'fee_basis' not in ('componentized','unknown')
    or not (p_event->'transaction' ? 'processing_fee_minor')
    or jsonb_typeof(p_event->'transaction'->'processing_fee_minor') is distinct from 'null' then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'transaction.fee_basis';
  end if;
  v_fee_basis := p_event->'transaction'->>'fee_basis';

  -- Reuse the exact V1 normalizer for every shared envelope field. V2 changes
  -- only schema_version, fee_basis=componentized, and the top-level components.
  v_legacy_event := p_event - 'processor_components';
  v_legacy_event := jsonb_set(v_legacy_event, '{schema_version}', '1'::jsonb, false);
  if v_fee_basis = 'componentized' then
    -- Fees are signed component evidence in V2; C's serializer intentionally
    -- keeps all gross allocations unclassified instead of turning fee facts
    -- into positive allocation recipients.
    if jsonb_typeof(p_event->'allocations') = 'array' then
      if exists (
        select 1 from jsonb_array_elements(p_event->'allocations') as allocation(value)
        where allocation.value->>'allocation_type' = 'processing_fee'
      ) then
        raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'allocations.processing_fee';
      end if;
    end if;
  end if;
  v_legacy_event := jsonb_set(v_legacy_event, '{transaction,fee_basis}', '"unknown"'::jsonb, false);
  v_base := finance.canonical_event_v1(v_legacy_event);
  v_source := v_base->'source';
  v_transaction := v_base->'transaction';
  v_event_type := v_base->>'event_type';
  if (v_source->>'livemode')::boolean then
    v_mode_segment := 'live';
  else
    v_mode_segment := 'test';
  end if;

  if v_fee_basis = 'unknown' then
    -- A zero-paid invoice is the only V2 noncomponentized fact. It records the
    -- invoice's own identity, never an invented charge or balance movement.
    if jsonb_array_length(p_event->'processor_components') <> 0
      or v_source->>'provider' <> 'stripe'
      or v_source->>'record_kind' <> 'invoice'
      or v_source->>'record_id' is distinct from v_transaction->>'invoice_id'
      or v_event_type <> 'processor.zero_payment'
      or p_event->>'event_key' is distinct from
        'stripe:' || (v_source->>'account_id') || ':' ||
        v_mode_segment ||
        ':zero_payment:' || (v_source->>'record_id')
      or v_transaction->>'gross_amount_minor' <> '0'
      or jsonb_array_length(v_base->'allocations') <> 0
      or v_transaction->>'payment_processor_transaction_id' is not null
      or (v_source->'references') - array['invoice_id'] <> '{}'::jsonb
      or v_source->'references'->>'invoice_id' is distinct from v_source->>'record_id'
      or v_transaction->'references' <> '{}'::jsonb then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components.zero_fact';
    end if;
    return v_base || jsonb_build_object(
      'schema_version', 2,
      'processor_components', '[]'::jsonb
    );
  end if;

  if jsonb_array_length(p_event->'processor_components') < 3
    or jsonb_array_length(p_event->'processor_components') > 100
    or v_source->>'provider' <> 'stripe'
    or v_source->>'record_kind' <> 'balance_transaction'
    or v_source->'references'->>'balance_transaction_id' is distinct from v_source->>'record_id'
    or v_event_type not in (
      'processor.payment_received', 'processor.refund_disbursed',
      'processor.dispute_withdrawal', 'processor.dispute_reinstatement',
      'processor.transfer_sent', 'processor.transfer_reversed',
      'processor.application_fee_received', 'processor.application_fee_refunded',
      'processor.bank_payout', 'processor.bank_payout_return',
      'processor.fee_disbursed', 'processor.fee_refunded'
    ) then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components';
  end if;
  v_expected_event_key := 'stripe:' || (v_source->>'account_id') || ':' ||
    v_mode_segment ||
    ':balance_transaction:' || (v_source->>'record_id');
  if p_event->>'event_key' is distinct from v_expected_event_key then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'event_key';
  end if;

  for v_component in
    select value from jsonb_array_elements(p_event->'processor_components') as component(value)
  loop
    if jsonb_typeof(v_component) is distinct from 'object'
      or v_component - array[
        'component_id','kind','amount_minor','currency_code',
        'provider_balance_transaction_id','basis'
      ] <> '{}'::jsonb
      or not (v_component ?& array[
        'component_id','kind','amount_minor','currency_code',
        'provider_balance_transaction_id','basis'
      ]) then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components';
    end if;

    v_component_id := v_component->>'component_id';
    v_kind := v_component->>'kind';
    v_basis := v_component->>'basis';
    v_currency := v_component->>'currency_code';
    if jsonb_typeof(v_component->'component_id') is distinct from 'string'
      or v_component_id !~ '^[A-Za-z0-9_.:/-]{1,200}$'
      or jsonb_typeof(v_component->'kind') is distinct from 'string'
      or v_kind not in ('principal','fee','net')
      or jsonb_typeof(v_component->'basis') is distinct from 'string'
      or v_basis not in ('actual','unknown')
      or jsonb_typeof(v_component->'currency_code') is distinct from 'string'
      or v_currency !~ '^[A-Z]{3}$' then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components';
    end if;

    v_amount := finance.jsonb_minor(
      v_component, 'amount_minor', v_basis = 'actual', 'processor_components.amount_minor'
    );
    if (v_basis = 'unknown' and jsonb_typeof(v_component->'amount_minor') is distinct from 'null')
      or (v_basis = 'actual' and v_amount is null) then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components.amount_minor';
    end if;

    if jsonb_typeof(v_component->'provider_balance_transaction_id') = 'null' then
      v_balance_transaction_id := null;
    elsif jsonb_typeof(v_component->'provider_balance_transaction_id') = 'string'
      and v_component->>'provider_balance_transaction_id' ~ '^[A-Za-z0-9_.:/-]{1,200}$' then
      v_balance_transaction_id := v_component->>'provider_balance_transaction_id';
    else
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components.provider_balance_transaction_id';
    end if;
    if (v_basis = 'actual' and v_balance_transaction_id is null)
      or (v_balance_transaction_id is not null and v_balance_transaction_id is distinct from v_source->>'record_id') then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components.provider_balance_transaction_id';
    end if;

    v_normalized := jsonb_build_object(
      'component_id', v_component_id,
      'kind', v_kind,
      'amount_minor', case when v_basis = 'unknown' then 'null'::jsonb else to_jsonb(v_amount::text) end,
      'currency_code', v_currency,
      'provider_balance_transaction_id', case
        when v_balance_transaction_id is null then 'null'::jsonb
        else to_jsonb(v_balance_transaction_id)
      end,
      'basis', v_basis
    );
    v_components := v_components || jsonb_build_array(v_normalized);
  end loop;

  select
    count(*)::integer,
    count(distinct value->>'component_id')::integer,
    (count(*) filter (where value->>'kind' = 'principal'))::integer,
    (count(*) filter (where value->>'kind' = 'fee'))::integer,
    (count(*) filter (where value->>'kind' = 'net'))::integer
  into v_component_count, v_distinct_ids, v_principal_count, v_fee_count, v_net_count
  from jsonb_array_elements(v_components) as component(value);
  if v_component_count < 3 or v_component_count > 100 or v_distinct_ids <> v_component_count
    or v_principal_count <> 1 or v_fee_count < 1 or v_net_count <> 1 then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components';
  end if;

  select (value->>'amount_minor')::bigint, value->>'currency_code', value->>'basis'
    into v_principal, v_principal_currency, v_principal_basis
  from jsonb_array_elements(v_components) as component(value) where value->>'kind' = 'principal';
  select count(*)::integer,
    (count(*) filter (where value->>'basis' = 'actual'))::integer,
    (count(*) filter (where value->>'basis' = 'unknown'))::integer,
    coalesce(sum((value->>'amount_minor')::bigint) filter (where value->>'basis' = 'actual'), 0)
    into v_fee_count, v_fee_actual_count, v_fee_unknown_count,
      v_fee_total
  from jsonb_array_elements(v_components) as component(value) where value->>'kind' = 'fee';
  if (v_fee_actual_count > 0 and v_fee_unknown_count > 0)
    or (v_fee_actual_count = 0 and v_fee_unknown_count = 0) then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components.fee_basis';
  end if;
  select (value->>'amount_minor')::bigint, value->>'currency_code', value->>'basis'
    into v_net, v_net_currency, v_net_basis
  from jsonb_array_elements(v_components) as component(value) where value->>'kind' = 'net';

  if v_principal_basis <> 'actual' or v_net_basis <> 'actual' then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components.principal_net';
  end if;
  select (v_transaction->>'gross_amount_minor')::bigint into v_gross;

  if v_principal = 0 then
    if v_net = 0
      or v_fee_actual_count <> v_fee_count
      or (v_event_type = 'processor.fee_disbursed' and not (v_fee_total > 0 and v_net < 0))
      or (v_event_type = 'processor.fee_refunded' and not (v_fee_total < 0 and v_net > 0))
      or v_event_type not in ('processor.fee_disbursed','processor.fee_refunded')
      or v_transaction->>'currency_code' is distinct from v_net_currency
      or v_principal_currency is distinct from v_net_currency
      or v_gross::numeric <> abs(v_net::numeric) then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components.fee_movement';
    end if;
  else
    if v_transaction->>'currency_code' is distinct from v_principal_currency
      or v_net_currency is distinct from v_principal_currency
      or v_gross::numeric <> abs(v_principal::numeric) then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components.principal_gross';
    end if;
    if (v_event_type in (
          'processor.payment_received','processor.dispute_reinstatement',
          'processor.transfer_reversed','processor.application_fee_received',
          'processor.bank_payout_return'
        ) and v_principal <= 0)
      or (v_event_type in (
          'processor.refund_disbursed','processor.dispute_withdrawal',
          'processor.transfer_sent','processor.application_fee_refunded',
          'processor.bank_payout'
        ) and v_principal >= 0)
      or v_event_type in ('processor.fee_disbursed','processor.fee_refunded') then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components.movement_direction';
    end if;
  end if;

  -- Never convert or compare components in different currencies.
  if v_fee_actual_count = v_fee_count
    and v_principal_currency = v_net_currency
    and not exists (
      select 1 from jsonb_array_elements(v_components) as component(value)
      where value->>'kind' = 'fee' and value->>'currency_code' <> v_principal_currency
    )
    and v_principal::numeric - v_fee_total <> v_net::numeric then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'processor_components.principal_fee_net';
  end if;

  select coalesce(jsonb_agg(value order by
      case value->>'kind' when 'principal' then 1 when 'fee' then 2 else 3 end,
      value->>'component_id'), '[]'::jsonb)
    into v_components
  from jsonb_array_elements(v_components) as component(value);

  v_base := jsonb_set(v_base, '{transaction,processing_fee_minor}', 'null'::jsonb, false);
  v_base := jsonb_set(v_base, '{transaction,fee_basis}', '"componentized"'::jsonb, false);
  return v_base || jsonb_build_object(
    'schema_version', 2,
    'processor_components', v_components
  );
end;
$$;

create or replace function finance.canonical_event(p_event jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_schema_version integer;
begin
  if p_event is null or jsonb_typeof(p_event) is distinct from 'object'
    or jsonb_typeof(p_event->'schema_version') is distinct from 'number'
    or p_event->>'schema_version' !~ '^[0-9]{1,3}$' then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'schema_version';
  end if;
  v_schema_version := (p_event->>'schema_version')::integer;
  if v_schema_version = 1 then
    return finance.canonical_event_v1(p_event);
  elsif v_schema_version = 2 then
    return finance.canonical_event_v2(p_event);
  end if;
  raise exception using errcode = '22023', message = 'Invalid finance event', detail = 'schema_version';
end;
$$;

comment on function finance.canonical_event(jsonb) is
  'Strictly canonicalizes V1 and V2 finance event envelopes; V1 delegates to its unchanged foundation normalizer and V2 includes the complete signed processor component set in canonical payload hashing.';

create or replace function public.finance_record_event(p_event jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_event jsonb;
  v_source jsonb;
  v_transaction jsonb;
  v_references jsonb;
  v_source_identity jsonb;
  v_event_key text;
  v_source_identity_hash bytea;
  v_payload_hash bytea;
  v_delivery finance.event_delivery_keys%rowtype;
  v_existing_event_id uuid;
  v_existing_payload_hash bytea;
  v_has_delivery_key boolean;
  v_event_id uuid;
  v_transaction_row_id uuid;
  v_transaction_id text;
  v_exception_id uuid;
  v_failure_event_id uuid;
  v_failure_transaction_id text;
  v_gross_amount bigint;
  v_allocation_total numeric;
  v_stage text := 'event';
  v_sqlstate text;
  v_detail text;
  v_safe_path text;
  v_reason_code text;
  v_failure_details jsonb;
begin
  -- SECURITY DEFINER changes current_user; authorization must use the JWT role.
  if auth.role() is distinct from 'service_role' then
    raise exception 'Finance event ingestion requires service_role'
      using errcode = '42501';
  end if;

  -- This block is an atomic subtransaction: any failed ingestion writes are
  -- rolled back before its sanitized exception is persisted below.
  begin
    v_stage := 'event';
    v_event := finance.canonical_event(p_event);
    v_event_key := v_event->>'event_key';
    v_source := v_event->'source';
    v_transaction := v_event->'transaction';
    v_references := v_transaction->'references';

    -- The economic identity excludes amounts, timestamps, references, and delivery
    -- keys. It matches the source_events unique constraint exactly.
    v_source_identity := jsonb_build_object(
      'provider', v_source->>'provider',
      'account_id', v_source->>'account_id',
      'livemode', (v_source->>'livemode')::boolean,
      'record_kind', v_source->>'record_kind',
      'record_id', v_source->>'record_id',
      'event_type', v_event->>'event_type'
    );
    v_source_identity_hash := extensions.digest(
      convert_to(v_source_identity::text, 'UTF8'),
      'sha256'
    );

    -- canonical_event has normalized timestamps, references, and allocations;
    -- jsonb text serialization is deterministic. Only event_key is excluded.
    v_payload_hash := extensions.digest(
      convert_to((v_event - 'event_key')::text, 'UTF8'),
      'sha256'
    );

    -- A single transaction-scoped lock makes key and natural-identity checks
    -- serializable within this RPC, including crossed key/identity retries.
    v_stage := 'identity';
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('finance.event_ingestion.v1', 0)
    );

    -- Preserve old V1-to-V1 identity semantics, but never let a legacy
    -- balance-transaction row and a schema-v2 row become two cash movements.
    -- This lookup shares the foundation's ingestion lock and runs before either
    -- source-event insertion path, so both version orders are fenced.
    if v_source->>'record_kind' = 'balance_transaction' then
      select se.id into v_existing_event_id
      from finance.source_events as se
      where se.source_provider = v_source->>'provider'
        and se.source_account_id = v_source->>'account_id'
        and se.source_livemode = (v_source->>'livemode')::boolean
        and se.source_record_kind = 'balance_transaction'
        and se.source_record_id = v_source->>'record_id'
        and se.schema_version <> (v_event->>'schema_version')::smallint
      order by se.received_at, se.id
      limit 1;

      if found then
        v_event_id := v_existing_event_id;
        v_transaction_id := null;
        select t.transaction_id into v_transaction_id
        from finance.transactions as t
        where t.source_event_id = v_existing_event_id;
        v_exception_id := finance.record_exception(
          'ingestion.conflict',
          v_existing_event_id,
          jsonb_build_object(
            'code', '23505',
            'sqlstate', '23505',
            'path', 'source.balance_transaction',
            'source_identity_hash', encode(v_source_identity_hash, 'hex'),
            'transaction_id', v_transaction_id,
            'reason_code', 'cross_schema_balance_transaction_identity'
          )
        );

        select exists (
          select 1 from finance.event_delivery_keys as d where d.event_key = v_event_key
        ) into v_has_delivery_key;
        if not v_has_delivery_key then
          insert into finance.event_delivery_keys (
            event_key, event_id, payload_hash, source_identity_hash, outcome, exception_id
          ) values (
            v_event_key, v_existing_event_id, v_payload_hash, v_source_identity_hash, 'conflict', v_exception_id
          );
        end if;

        perform finance.append_audit(
          'source_event.cross_schema_conflicted',
          'source_event',
          v_existing_event_id::text,
          '{}'::jsonb,
          jsonb_build_object(
            'outcome', 'conflict',
            'reason_code', 'cross_schema_balance_transaction_identity',
            'source_identity_hash', encode(v_source_identity_hash, 'hex'),
            'transaction_id', v_transaction_id
          ),
          null
        );
        return jsonb_build_object(
          'status', 'conflict',
          'event_id', v_existing_event_id,
          'transaction_id', v_transaction_id,
          'exception_id', v_exception_id
        );
      end if;
    end if;

    select d.*
      into v_delivery
    from finance.event_delivery_keys as d
    where d.event_key = v_event_key;

    if found then
      v_event_id := v_delivery.event_id;
      v_transaction_id := null;
      select t.transaction_id
        into v_transaction_id
      from finance.transactions as t
      where t.source_event_id = v_event_id;

      if v_delivery.payload_hash is distinct from v_payload_hash
        or v_delivery.source_identity_hash is distinct from v_source_identity_hash then
        v_reason_code := case
          when v_delivery.source_identity_hash is distinct from v_source_identity_hash
            then 'event_key_reused'
          else 'event_key_payload_mismatch'
        end;
        v_stage := 'exception';
        v_exception_id := finance.record_exception(
          'ingestion.conflict',
          v_event_id,
          jsonb_build_object(
            'code', '23505',
            'sqlstate', '23505',
            'path', 'event_key',
            'source_identity_hash', encode(v_source_identity_hash, 'hex'),
            'transaction_id', v_transaction_id,
            'reason_code', v_reason_code
          )
        );
        return jsonb_build_object(
          'status', 'conflict',
          'event_id', v_event_id,
          'transaction_id', v_transaction_id,
          'exception_id', v_exception_id
        );
      end if;

      if v_delivery.outcome = 'conflict' then
        v_exception_id := v_delivery.exception_id;
        if v_exception_id is null then
          v_stage := 'exception';
          v_exception_id := finance.record_exception(
            'ingestion.conflict',
            v_event_id,
            jsonb_build_object(
              'code', '23505',
              'sqlstate', '23505',
              'path', 'event_key',
              'source_identity_hash', encode(v_source_identity_hash, 'hex'),
              'transaction_id', v_transaction_id,
              'reason_code', 'previous_delivery_conflict'
            )
          );
        end if;
        return jsonb_build_object(
          'status', 'conflict',
          'event_id', v_event_id,
          'transaction_id', v_transaction_id,
          'exception_id', v_exception_id
        );
      end if;

      return jsonb_build_object(
        'status', 'duplicate',
        'event_id', v_event_id,
        'transaction_id', v_transaction_id,
        'exception_id', null
      );
    end if;

    v_stage := 'source_event';
    select se.id, se.payload_hash
      into v_existing_event_id, v_existing_payload_hash
    from finance.source_events as se
    where se.source_provider = v_source->>'provider'
      and se.source_account_id = v_source->>'account_id'
      and se.source_livemode = (v_source->>'livemode')::boolean
      and se.source_record_kind = v_source->>'record_kind'
      and se.source_record_id = v_source->>'record_id'
      and se.event_type = v_event->>'event_type';

    if found then
      v_event_id := v_existing_event_id;
      v_transaction_id := null;
      select t.transaction_id
        into v_transaction_id
      from finance.transactions as t
      where t.source_event_id = v_event_id;

      if v_existing_payload_hash is not distinct from v_payload_hash then
        v_stage := 'delivery_key';
        insert into finance.event_delivery_keys (
          event_key, event_id, payload_hash, source_identity_hash, outcome
        ) values (
          v_event_key, v_event_id, v_payload_hash, v_source_identity_hash, 'duplicate'
        );

        v_stage := 'audit';
        perform finance.append_audit(
          'source_event.delivery_key_bound',
          'source_event',
          v_event_id::text,
          '{}'::jsonb,
          jsonb_build_object(
            'outcome', 'duplicate',
            'payload_hash', encode(v_payload_hash, 'hex'),
            'source_identity_hash', encode(v_source_identity_hash, 'hex'),
            'transaction_id', v_transaction_id
          ),
          null
        );
        return jsonb_build_object(
          'status', 'duplicate',
          'event_id', v_event_id,
          'transaction_id', v_transaction_id,
          'exception_id', null
        );
      end if;

      v_stage := 'exception';
      v_exception_id := finance.record_exception(
        'ingestion.conflict',
        v_event_id,
        jsonb_build_object(
          'code', '23505',
          'sqlstate', '23505',
          'path', 'event',
          'source_identity_hash', encode(v_source_identity_hash, 'hex'),
          'transaction_id', v_transaction_id,
          'reason_code', 'source_identity_payload_mismatch'
        )
      );

      -- Bind an unused delivery key to the existing economic event so this
      -- conflicting receipt cannot later be reused for a different transaction.
      v_stage := 'delivery_key';
      insert into finance.event_delivery_keys (
        event_key, event_id, payload_hash, source_identity_hash, outcome, exception_id
      ) values (
        v_event_key, v_event_id, v_payload_hash, v_source_identity_hash, 'conflict', v_exception_id
      );

      v_stage := 'audit';
      perform finance.append_audit(
        'source_event.delivery_key_conflicted',
        'source_event',
        v_event_id::text,
        '{}'::jsonb,
        jsonb_build_object(
          'outcome', 'conflict',
          'reason_code', 'source_identity_payload_mismatch',
          'source_identity_hash', encode(v_source_identity_hash, 'hex'),
          'transaction_id', v_transaction_id
        ),
        null
      );
      return jsonb_build_object(
        'status', 'conflict',
        'event_id', v_event_id,
        'transaction_id', v_transaction_id,
        'exception_id', v_exception_id
      );
    end if;

    v_stage := 'source_event';
    insert into finance.source_events (
      event_key,
      event_type,
      schema_version,
      occurred_at,
      source_provider,
      source_account_id,
      source_livemode,
      source_record_kind,
      source_record_id,
      source_references,
      payload_hash
    ) values (
      v_event_key,
      v_event->>'event_type',
      (v_event->>'schema_version')::smallint,
      (v_event->>'occurred_at')::timestamptz,
      v_source->>'provider',
      v_source->>'account_id',
      (v_source->>'livemode')::boolean,
      v_source->>'record_kind',
      v_source->>'record_id',
      v_source->'references',
      v_payload_hash
    )
    returning id into v_event_id;

    v_stage := 'transaction';
    insert into finance.transactions (
      source_event_id,
      original_order_id,
      invoice_id,
      payment_processor_transaction_id,
      customer_account_id,
      seller_account_id,
      professional_account_id,
      affiliate_account_id,
      vendor_account_id,
      product_or_service_id,
      membership_subscription_id,
      occurred_at,
      payment_confirmed_at,
      currency_code,
      gross_amount_minor,
      discount_amount_minor,
      promotional_adjustment_minor,
      tax_amount_minor,
      shipping_amount_minor,
      processing_fee_minor,
      fee_basis,
      compensation_rule_version,
      policy_version,
      refund_amount_minor,
      chargeback_amount_minor,
      settlement_reference,
      bank_deposit_reference,
      payout_references,
      general_ledger_references,
      supporting_document_references,
      financial_exception_references,
      additional_references
    ) values (
      v_event_id,
      v_transaction->>'original_order_id',
      v_transaction->>'invoice_id',
      v_transaction->>'payment_processor_transaction_id',
      v_transaction->>'customer_account_id',
      v_transaction->>'seller_account_id',
      v_transaction->>'professional_account_id',
      v_transaction->>'affiliate_account_id',
      v_transaction->>'vendor_account_id',
      v_transaction->>'product_or_service_id',
      v_transaction->>'membership_subscription_id',
      (v_event->>'occurred_at')::timestamptz,
      nullif(v_transaction->>'payment_confirmed_at', '')::timestamptz,
      v_transaction->>'currency_code',
      (v_transaction->>'gross_amount_minor')::bigint,
      (v_transaction->>'discount_amount_minor')::bigint,
      (v_transaction->>'promotional_adjustment_minor')::bigint,
      (v_transaction->>'tax_amount_minor')::bigint,
      (v_transaction->>'shipping_amount_minor')::bigint,
      (v_transaction->>'processing_fee_minor')::bigint,
      v_transaction->>'fee_basis',
      v_transaction->>'compensation_rule_version',
      v_transaction->>'policy_version',
      (v_transaction->>'refund_amount_minor')::bigint,
      (v_transaction->>'chargeback_amount_minor')::bigint,
      case when jsonb_typeof(v_references->'settlement_reference') = 'string'
        then v_references->>'settlement_reference' else null end,
      case when jsonb_typeof(v_references->'bank_deposit_reference') = 'string'
        then v_references->>'bank_deposit_reference' else null end,
      finance.reference_array(v_references, 'payout_references'),
      finance.reference_array(v_references, 'general_ledger_references'),
      finance.reference_array(v_references, 'supporting_document_references'),
      finance.reference_array(v_references, 'financial_exception_references'),
      coalesce(v_references, '{}'::jsonb)
    )
    returning id, transaction_id into v_transaction_row_id, v_transaction_id;

    v_stage := 'allocations';
    insert into finance.allocations (
      transaction_id,
      allocation_type,
      amount_minor,
      source_reference
    )
    select
      v_transaction_row_id,
      allocation.value->>'allocation_type',
      (allocation.value->>'amount_minor')::bigint,
      allocation.value->>'source_reference'
    from jsonb_array_elements(v_event->'allocations') as allocation(value);

    -- Check the complete partition before returning; the deferred constraint
    -- trigger remains a second check at outer transaction commit.
    if v_event->>'schema_version' = '2' then
      v_stage := 'processor_components';
      insert into finance.processor_components (
        source_event_id, component_id, kind, amount_minor, currency_code,
        provider_balance_transaction_id, basis
      )
      select
        v_event_id,
        component.value->>'component_id',
        component.value->>'kind',
        case when jsonb_typeof(component.value->'amount_minor') = 'null'
          then null else (component.value->>'amount_minor')::bigint end,
        component.value->>'currency_code',
        component.value->>'provider_balance_transaction_id',
        component.value->>'basis'
      from jsonb_array_elements(v_event->'processor_components') as component(value);
    end if;

    v_stage := 'balance_check';
    select
      t.gross_amount_minor,
      coalesce(sum(a.amount_minor), 0)
      into v_gross_amount, v_allocation_total
    from finance.transactions as t
    left join finance.allocations as a on a.transaction_id = t.id
    where t.id = v_transaction_row_id
    group by t.gross_amount_minor;

    if not found or v_allocation_total <> v_gross_amount::numeric then
      raise exception 'Finance allocations do not balance'
        using errcode = '23514', detail = 'allocations';
    end if;

    v_stage := 'delivery_key';
    insert into finance.event_delivery_keys (
      event_key, event_id, payload_hash, source_identity_hash, outcome
    ) values (
      v_event_key, v_event_id, v_payload_hash, v_source_identity_hash, 'recorded'
    );

    -- An ingested event is allocated, never automatically mapped or posted.
    v_stage := 'source_event_status';
    update finance.source_events
    set status = 'allocated'
    where id = v_event_id;
    if not found then
      raise exception 'Finance source event disappeared during ingestion'
        using errcode = '55000', detail = 'source_event';
    end if;

    v_stage := 'audit';
    perform finance.append_audit(
      'source_event.recorded',
      'source_event',
      v_event_id::text,
      '{}'::jsonb,
      jsonb_build_object(
        'event_type', v_event->>'event_type',
        'payload_hash', encode(v_payload_hash, 'hex'),
        'source_identity_hash', encode(v_source_identity_hash, 'hex'),
        'transaction_id', v_transaction_id,
        'allocation_count', jsonb_array_length(v_event->'allocations')
      ),
      null
    );

    return jsonb_build_object(
      'status', 'recorded',
      'event_id', v_event_id,
      'transaction_id', v_transaction_id,
      'exception_id', null
    );
  exception
    when others then
      get stacked diagnostics
        v_sqlstate = returned_sqlstate,
        v_detail = pg_exception_detail;

      v_safe_path := v_stage;
      if v_detail is not null and v_detail ~ '^[a-z0-9_.\[\]]{1,100}$' then
        v_safe_path := v_detail;
      end if;

      -- The subtransaction has rolled back. Reuse an event/transaction ID only
      -- when that target was already durable before this attempt.
      v_failure_event_id := null;
      v_failure_transaction_id := null;
      if v_event_id is not null and exists (
        select 1 from finance.source_events as se where se.id = v_event_id
      ) then
        v_failure_event_id := v_event_id;
        select t.transaction_id
          into v_failure_transaction_id
        from finance.transactions as t
        where t.source_event_id = v_failure_event_id;
      end if;

      v_failure_details := jsonb_build_object(
        'code', v_sqlstate,
        'sqlstate', v_sqlstate,
        'path', v_safe_path,
        'reason_code', 'event_ingestion_failed'
      );
      if v_source_identity_hash is not null then
        v_failure_details := v_failure_details || jsonb_build_object(
          'source_identity_hash', encode(v_source_identity_hash, 'hex')
        );
      end if;
      if v_failure_transaction_id is not null then
        v_failure_details := v_failure_details || jsonb_build_object(
          'transaction_id', v_failure_transaction_id
        );
      end if;

      -- Never include SQLERRM, raw payload, or unbounded diagnostics.
      v_exception_id := finance.record_exception(
        'ingestion.failed',
        v_failure_event_id,
        v_failure_details
      );
      return jsonb_build_object(
        'status', 'failed',
        'event_id', v_failure_event_id,
        'transaction_id', v_failure_transaction_id,
        'exception_id', v_exception_id
      );
  end;
end;
$function$;

comment on function public.finance_record_event(jsonb) is
  'Validates and atomically records V1 or V2 finance source events, transactions, allocations, V2 processor components, delivery-key binding, and audit metadata. Duplicate and conflicting receipts are idempotently classified; events remain allocated and are not automatically posted.';
revoke all privileges on function public.finance_record_event(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_record_event(jsonb) to service_role;

create or replace function public.finance_get_transaction(p_transaction_id text, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_processor_components jsonb;
  v_reason text;
begin
  if not (private.finance_has_permission('transactions.read')
    or private.finance_has_permission('ledger.read')) then
    raise exception 'Finance transaction read permission required' using errcode = '42501';
  end if;
  if p_transaction_id is null or p_transaction_id !~ '^GX-[0-9]{12,19}$' then
    raise exception 'Invalid GYMX2 transaction identifier' using errcode = '22023';
  end if;
  v_reason := finance.validate_role_reason(p_reason);

  select jsonb_build_object(
    'transaction', jsonb_build_object(
      'transaction_id', t.transaction_id,
      'transaction_number', t.transaction_number::text,
      'source_event_id', t.source_event_id,
      'original_order_id', t.original_order_id,
      'invoice_id', t.invoice_id,
      'payment_processor_transaction_id', t.payment_processor_transaction_id,
      'customer_account_id', t.customer_account_id,
      'seller_account_id', t.seller_account_id,
      'professional_account_id', t.professional_account_id,
      'affiliate_account_id', t.affiliate_account_id,
      'vendor_account_id', t.vendor_account_id,
      'product_or_service_id', t.product_or_service_id,
      'membership_subscription_id', t.membership_subscription_id,
      'occurred_at', to_char(t.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'payment_confirmed_at', case when t.payment_confirmed_at is null then null
        else to_char(t.payment_confirmed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end,
      'currency_code', t.currency_code,
      'gross_amount_minor', t.gross_amount_minor::text,
      'discount_amount_minor', t.discount_amount_minor::text,
      'promotional_adjustment_minor', t.promotional_adjustment_minor::text,
      'tax_amount_minor', t.tax_amount_minor::text,
      'shipping_amount_minor', t.shipping_amount_minor::text,
      'processing_fee_minor', t.processing_fee_minor::text,
      'fee_basis', t.fee_basis,
      'refund_amount_minor', t.refund_amount_minor::text,
      'chargeback_amount_minor', t.chargeback_amount_minor::text,
      'compensation_rule_version', t.compensation_rule_version,
      'policy_version', t.policy_version,
      'settlement_reference', t.settlement_reference,
      'bank_deposit_reference', t.bank_deposit_reference,
      'payout_references', to_jsonb(t.payout_references),
      'general_ledger_references', to_jsonb(t.general_ledger_references),
      'supporting_document_references', to_jsonb(t.supporting_document_references),
      'financial_exception_references', to_jsonb(t.financial_exception_references),
      'additional_references', t.additional_references,
      'reconciliation_status', t.reconciliation_status
    ),
    'source_event', jsonb_build_object(
      'event_id', se.id,
      'event_key', se.event_key,
      'event_type', se.event_type,
      'schema_version', se.schema_version,
      'occurred_at', to_char(se.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'received_at', to_char(se.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'source_provider', se.source_provider,
      'source_account_id', se.source_account_id,
      'source_livemode', se.source_livemode,
      'source_record_kind', se.source_record_kind,
      'source_record_id', se.source_record_id,
      'source_references', se.source_references,
      'payload_hash', encode(se.payload_hash, 'hex'),
      'status', se.status
    ),
    'allocations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'allocation_id', a.id,
        'allocation_type', a.allocation_type,
        'amount_minor', a.amount_minor::text,
        'source_reference', a.source_reference
      ) order by a.id)
      from finance.allocations a where a.transaction_id = t.id
    ), '[]'::jsonb),
    'exceptions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'exception_id', e.id,
        'category', e.category,
        'details', e.details,
        'created_at', to_char(e.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      ) order by e.created_at, e.id)
      from finance.exceptions e where e.event_id = se.id
    ), '[]'::jsonb)
  ) into v_result
  from finance.transactions t
  join finance.source_events se on se.id = t.source_event_id
  where t.transaction_id = p_transaction_id;
  if v_result is null then
    raise exception 'Finance transaction not found' using errcode = '22023';
  end if;
  if v_result#>>'{source_event,schema_version}' = '2' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'component_id', pc.component_id,
      'kind', pc.kind,
      'amount_minor', case when pc.amount_minor is null then null else pc.amount_minor::text end,
      'currency_code', pc.currency_code,
      'provider_balance_transaction_id', pc.provider_balance_transaction_id,
      'basis', pc.basis
    ) order by case pc.kind when 'principal' then 1 when 'fee' then 2 else 3 end, pc.component_id), '[]'::jsonb)
      into v_processor_components
    from finance.processor_components as pc
    where pc.source_event_id = (v_result#>>'{source_event,event_id}')::uuid;
    v_result := v_result || jsonb_build_object('processor_components', v_processor_components);
  end if;

  perform finance.append_audit(
    'finance.read.transaction_detail', 'transaction', p_transaction_id, '{}'::jsonb,
    jsonb_build_object('rpc', 'finance_get_transaction'), v_reason
  );
  return v_result;
end;
$$;
comment on function public.finance_get_transaction(text,text) is
  'Returns safe transaction, source-event, exclusive allocation, linked exception, and schema-2 processor component detail. V1 root shape is unchanged; every monetary/sequence value is a decimal string or JSON null. Requires transactions.read or ledger.read and audits each successful access with the supplied reason.';

comment on table finance.processor_components is
  'Immutable signed provider principal, processor fee, and net facts keyed to one source event. Components never create additional cash events.';
comment on function finance.guard_processor_component_write() is
  'Allows component insertion only while the parent source event is first received; rejects subsequent insert, update, delete, and truncate operations.';

revoke all on table finance.processor_components from public, anon, authenticated, service_role;
revoke all on function finance.canonical_event_v1(jsonb),
  finance.canonical_event_v2(jsonb), finance.guard_processor_component_write()
from public, anon, authenticated, service_role;

commit;
