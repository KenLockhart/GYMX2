-- Capture schema-v2 component storage and mixed-version compatibility.
-- Run only through the approved fresh local Docker clone harness.
begin;
set local search_path = public, extensions;
select no_plan();

select ok(has_table_privilege('service_role', 'finance.processor_components', 'select') = false
  and not has_table_privilege('service_role', 'finance.processor_components', 'insert')
  and not has_table_privilege('authenticated', 'finance.processor_components', 'select')
  and not has_table_privilege('anon', 'finance.processor_components', 'select'),
  'processor components have no direct application or service grants');
select ok((select c.relrowsecurity and c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'finance' and c.relname = 'processor_components'),
  'processor component storage enables and forces row level security');
select is((select array_agg(a.attname order by k.ordinality)::text
  from pg_constraint c
  cross join lateral unnest(c.conkey) with ordinality as k(attnum, ordinality)
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
  where c.conrelid = 'finance.processor_components'::regclass and c.contype = 'p'),
  '{source_event_id,component_id}', 'component primary key scopes every component to one source event');
select ok(not has_function_privilege('service_role', 'finance.canonical_event_v2(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'finance.canonical_event_v2(jsonb)', 'execute'),
  'schema-v2 canonicalization remains an internal helper');
select ok(exists (
  select 1 from pg_index i join pg_class c on c.oid = i.indexrelid
  where c.relname = 'finance_source_events_v2_balance_transaction_identity_uq'
    and i.indisunique
    and pg_get_expr(i.indpred, i.indrelid) like '%schema_version = 2%'
    and pg_get_expr(i.indpred, i.indrelid) like '%balance_transaction%'
), 'schema-v2 balance-transaction identity is unique without event_type');

create function pg_temp.finance_v2_test_event(
  p_record_id text,
  p_event_type text,
  p_principal bigint,
  p_fee_components jsonb,
  p_net bigint,
  p_currency text default 'USD',
  p_net_currency text default null
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  with amounts as (
    select abs(case when p_principal = 0 then p_net else p_principal end)::text as gross
  ), fees as (
    select coalesce(jsonb_agg(value order by ordinality), '[]'::jsonb) as items
    from jsonb_array_elements(p_fee_components) with ordinality as fee(value, ordinality)
  )
  select jsonb_build_object(
    'schema_version', 2,
    'event_key', 'stripe:acct_v2_test:test:balance_transaction:' || p_record_id,
    'event_type', p_event_type,
    'occurred_at', '2026-12-10T10:00:00Z',
    'source', jsonb_build_object(
      'provider', 'stripe', 'account_id', 'acct_v2_test', 'livemode', false,
      'record_kind', 'balance_transaction', 'record_id', p_record_id,
      'references', jsonb_build_object('balance_transaction_id', p_record_id)
    ),
    'transaction', jsonb_build_object(
      'currency_code', p_currency,
      'gross_amount_minor', amounts.gross,
      'processing_fee_minor', null,
      'fee_basis', 'componentized'
    ),
    'allocations', case when amounts.gross = '0' then '[]'::jsonb else jsonb_build_array(
      jsonb_build_object('allocation_type', 'other', 'amount_minor', amounts.gross)
    ) end,
    'processor_components', jsonb_build_array(jsonb_build_object(
      'component_id', 'principal:balance_transaction', 'kind', 'principal',
      'amount_minor', p_principal::text, 'currency_code', p_currency,
      'provider_balance_transaction_id', p_record_id, 'basis', 'actual'
    )) || fees.items || jsonb_build_array(jsonb_build_object(
      'component_id', 'net:balance_transaction', 'kind', 'net',
      'amount_minor', p_net::text, 'currency_code', coalesce(p_net_currency, p_currency),
      'provider_balance_transaction_id', p_record_id, 'basis', 'actual'
    ))
  )
  from amounts cross join fees;
$$;

create function pg_temp.finance_v1_test_event(p_event_key text, p_occurred_at text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'schema_version', 1,
    'event_key', p_event_key,
    'event_type', 'payment.succeeded',
    'occurred_at', p_occurred_at,
    'source', jsonb_build_object(
      'provider', 'test', 'account_id', 'acct_v1_test', 'livemode', false,
      'record_kind', 'payment', 'record_id', 'legacy-v1-replay'
    ),
    'transaction', jsonb_build_object(
      'currency_code', 'USD', 'gross_amount_minor', '100',
      'processing_fee_minor', '5', 'fee_basis', 'actual'
    ),
    'allocations', jsonb_build_array(jsonb_build_object(
      'allocation_type', 'other', 'amount_minor', '100'
    ))
  );
$$;

create function pg_temp.finance_v1_bt_test_event(p_event_key text, p_record_id text, p_event_type text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'schema_version', 1,
    'event_key', p_event_key,
    'event_type', p_event_type,
    'occurred_at', '2026-12-10T10:00:00Z',
    'source', jsonb_build_object(
      'provider', 'stripe', 'account_id', 'acct_v2_test', 'livemode', false,
      'record_kind', 'balance_transaction', 'record_id', p_record_id,
      'references', jsonb_build_object('balance_transaction_id', p_record_id)
    ),
    'transaction', jsonb_build_object(
      'currency_code', 'USD', 'gross_amount_minor', '100',
      'processing_fee_minor', null, 'fee_basis', 'unknown'
    ),
    'allocations', jsonb_build_array(jsonb_build_object(
      'allocation_type', 'other', 'amount_minor', '100'
    ))
  );
$$;

create function pg_temp.finance_v2_with_fee_allocation(p_event jsonb, p_fee_minor bigint)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_set(p_event, '{allocations}', jsonb_build_array(
    jsonb_build_object(
      'allocation_type', 'other',
      'amount_minor', ((p_event#>>'{transaction,gross_amount_minor}')::bigint - p_fee_minor)::text
    ),
    jsonb_build_object('allocation_type', 'processing_fee', 'amount_minor', p_fee_minor::text)
  ), false)
$$;

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

select set_config('test.v1_primary', public.finance_record_event(
  pg_temp.finance_v1_test_event('v1-receipt-primary', '2026-12-10T10:00:00Z'))::text, true);
select set_config('test.v1_replay', public.finance_record_event(
  pg_temp.finance_v1_test_event('v1-receipt-alias', '2026-12-10T05:00:00-05:00'))::text, true);
select set_config('test.v1_negative_fee', public.finance_record_event(jsonb_set(
  pg_temp.finance_v1_test_event('v1-receipt-negative-fee', '2026-12-10T10:01:00Z'),
  '{transaction,processing_fee_minor}', '"-5"'::jsonb, false))::text, true);

select set_config('test.v2_primary_event', pg_temp.finance_v2_test_event(
  'bt-v2-primary', 'processor.payment_received', 1000,
  jsonb_build_array(
    jsonb_build_object('component_id','fee:001:network','kind','fee','amount_minor','20','currency_code','USD','provider_balance_transaction_id','bt-v2-primary','basis','actual'),
    jsonb_build_object('component_id','fee:002:processor','kind','fee','amount_minor','10','currency_code','USD','provider_balance_transaction_id','bt-v2-primary','basis','actual')
  ), 970)::text, true);
select set_config('test.v2_primary', public.finance_record_event(
  current_setting('test.v2_primary_event')::jsonb)::text, true);
select set_config('test.v2_replay', public.finance_record_event(
  current_setting('test.v2_primary_event')::jsonb)::text, true);
select set_config('test.v2_type_conflict', public.finance_record_event(pg_temp.finance_v2_test_event(
  'bt-v2-primary', 'processor.refund_disbursed', -1000,
  jsonb_build_array(jsonb_build_object('component_id','fee:balance_transaction','kind','fee','amount_minor','30','currency_code','USD','provider_balance_transaction_id','bt-v2-primary','basis','actual')),
  -1030))::text, true);
select set_config('test.v2_after_v1_event', public.finance_record_event(
  pg_temp.finance_v1_bt_test_event('legacy-v1-first-key','bt-v1-first','legacy.cash_movement'))::text, true);
select set_config('test.v2_after_v1', public.finance_record_event(pg_temp.finance_v2_test_event(
  'bt-v1-first', 'processor.application_fee_received', 100,
  jsonb_build_array(jsonb_build_object('component_id','fee:zero','kind','fee','amount_minor','0','currency_code','USD','provider_balance_transaction_id','bt-v1-first','basis','actual')),
  100))::text, true);
select set_config('test.v1_after_v2', public.finance_record_event(
  pg_temp.finance_v1_bt_test_event('legacy-v1-after-v2','bt-v2-primary','processor.refund_disbursed'))::text, true);

select set_config('test.v2_negative_fee', public.finance_record_event(pg_temp.finance_v2_test_event(
  'bt-v2-negative-fee', 'processor.payment_received', 1000,
  jsonb_build_array(jsonb_build_object('component_id','fee:credit','kind','fee','amount_minor','-25','currency_code','USD','provider_balance_transaction_id','bt-v2-negative-fee','basis','actual')),
  1025))::text, true);
select set_config('test.v2_negative_movement', public.finance_record_event(pg_temp.finance_v2_test_event(
  'bt-v2-negative-movement', 'processor.refund_disbursed', -250,
  jsonb_build_array(jsonb_build_object('component_id','fee:refund','kind','fee','amount_minor','10','currency_code','USD','provider_balance_transaction_id','bt-v2-negative-movement','basis','actual')),
  -260))::text, true);
select set_config('test.v2_bigint_exact', public.finance_record_event(pg_temp.finance_v2_test_event(
  'bt-v2-bigint-exact', 'processor.payment_received', 9007199254740993,
  jsonb_build_array(jsonb_build_object('component_id','fee:exact','kind','fee','amount_minor','1','currency_code','USD','provider_balance_transaction_id','bt-v2-bigint-exact','basis','actual')),
  9007199254740992))::text, true);
select set_config('test.v2_multicurrency_fee', public.finance_record_event(pg_temp.finance_v2_test_event(
  'bt-v2-multicurrency', 'processor.payment_received', 1000,
  jsonb_build_array(jsonb_build_object('component_id','fee:foreign','kind','fee','amount_minor','50','currency_code','EUR','provider_balance_transaction_id','bt-v2-multicurrency','basis','actual')),
  970, 'USD', 'USD'))::text, true);
select set_config('test.v2_unknown_fee_event', pg_temp.finance_v2_test_event(
  'bt-v2-unknown-fee', 'processor.payment_received', 1000,
  jsonb_build_array(jsonb_build_object('component_id','fee:unknown','kind','fee','amount_minor',null,'currency_code','USD','provider_balance_transaction_id','bt-v2-unknown-fee','basis','unknown')),
  1000)::text, true);
select set_config('test.v2_unknown_fee', public.finance_record_event(
  current_setting('test.v2_unknown_fee_event')::jsonb)::text, true);
select set_config('test.v2_fee_only', public.finance_record_event(pg_temp.finance_v2_test_event(
  'bt-v2-fee-only', 'processor.fee_disbursed', 0,
  jsonb_build_array(jsonb_build_object('component_id','fee:balance_transaction','kind','fee','amount_minor','20','currency_code','USD','provider_balance_transaction_id','bt-v2-fee-only','basis','actual')),
  -20))::text, true);

select set_config('test.v2_zero_invoice_event', $json$
{
  "schema_version":2,
  "event_key":"stripe:acct_v2_test:test:zero_payment:in_v2_zero",
  "event_type":"processor.zero_payment",
  "occurred_at":"2026-12-10T10:00:00Z",
  "source":{"provider":"stripe","account_id":"acct_v2_test","livemode":false,
    "record_kind":"invoice","record_id":"in_v2_zero","references":{"invoice_id":"in_v2_zero"}},
  "transaction":{"invoice_id":"in_v2_zero","currency_code":"USD","gross_amount_minor":"0",
    "processing_fee_minor":null,"fee_basis":"unknown","references":{}},
  "allocations":[],"processor_components":[]
}
$json$::jsonb::text, true);
select set_config('test.v2_zero_invoice', public.finance_record_event(
  current_setting('test.v2_zero_invoice_event')::jsonb)::text, true);

select set_config('test.v2_unknown_nonnull', public.finance_record_event(pg_temp.finance_v2_test_event(
  'bt-v2-corrupt-unknown', 'processor.payment_received', 1000,
  jsonb_build_array(jsonb_build_object('component_id','fee:unknown','kind','fee','amount_minor','0','currency_code','USD','provider_balance_transaction_id','bt-v2-corrupt-unknown','basis','unknown')),
  1000))::text, true);
select set_config('test.v2_scalar_fee', public.finance_record_event(jsonb_set(
  pg_temp.finance_v2_test_event('bt-v2-corrupt-scalar', 'processor.payment_received', 1000,
    jsonb_build_array(jsonb_build_object('component_id','fee:balance_transaction','kind','fee','amount_minor','0','currency_code','USD','provider_balance_transaction_id','bt-v2-corrupt-scalar','basis','actual')),
    1000), '{transaction,processing_fee_minor}', '"0"'::jsonb, false))::text, true);
select set_config('test.v2_processing_fee_allocation_mismatch', public.finance_record_event(
  pg_temp.finance_v2_with_fee_allocation(pg_temp.finance_v2_test_event(
    'bt-v2-fee-allocation-mismatch','processor.payment_received',1000,
    jsonb_build_array(jsonb_build_object('component_id','fee:zero','kind','fee','amount_minor','0','currency_code','USD','provider_balance_transaction_id','bt-v2-fee-allocation-mismatch','basis','actual')),
    1000), 100))::text, true);
select set_config('test.v2_processing_fee_allocation_negative', public.finance_record_event(
  pg_temp.finance_v2_with_fee_allocation(pg_temp.finance_v2_test_event(
    'bt-v2-fee-allocation-negative','processor.payment_received',1000,
    jsonb_build_array(jsonb_build_object('component_id','fee:credit','kind','fee','amount_minor','-25','currency_code','USD','provider_balance_transaction_id','bt-v2-fee-allocation-negative','basis','actual')),
    1025), 25))::text, true);
select set_config('test.v2_processing_fee_allocation_fx', public.finance_record_event(
  pg_temp.finance_v2_with_fee_allocation(pg_temp.finance_v2_test_event(
    'bt-v2-fee-allocation-fx','processor.payment_received',1000,
    jsonb_build_array(jsonb_build_object('component_id','fee:foreign','kind','fee','amount_minor','50','currency_code','EUR','provider_balance_transaction_id','bt-v2-fee-allocation-fx','basis','actual')),
    970), 50))::text, true);
reset role;

select is(current_setting('test.v1_primary')::jsonb->>'status', 'recorded', 'legacy V1 event remains recordable');
select is(current_setting('test.v1_replay')::jsonb->>'status', 'duplicate', 'legacy V1 canonical replay remains idempotent across event-key aliases and equivalent timestamps');
select is(current_setting('test.v1_negative_fee')::jsonb->>'status', 'failed', 'legacy V1 scalar processing fee remains nonnegative and strict');
select ok((select se.payload_hash = extensions.digest(convert_to(
  (finance.canonical_event_v1(pg_temp.finance_v1_test_event('another-v1-key','2026-12-10T05:00:00-05:00')) - 'event_key')::text,
  'UTF8'), 'sha256')
  from finance.source_events se where se.event_key = 'v1-receipt-primary'),
  'legacy V1 payload hash still covers its exact unchanged canonical envelope');
select is((select count(*)::integer from finance.processor_components pc
  join finance.source_events se on se.id = pc.source_event_id where se.schema_version = 1),
  0, 'legacy V1 replay does not create component rows');

select is(current_setting('test.v2_primary')::jsonb->>'status', 'recorded', 'V2 movement stores as one canonical event');
select is(current_setting('test.v2_replay')::jsonb->>'status', 'duplicate', 'exact V2 replay returns the first accepted event');
select is(current_setting('test.v2_type_conflict')::jsonb->>'status', 'conflict', 'same balance transaction cannot be reclassified under another fixed V2 movement type');
select is(current_setting('test.v2_after_v1_event')::jsonb->>'status', 'recorded', 'legacy V1 balance transaction can be ingested first');
select is(current_setting('test.v2_after_v1')::jsonb->>'status', 'conflict', 'schema V1 followed by schema V2 for the same balance transaction is held');
select is(current_setting('test.v1_after_v2')::jsonb->>'status', 'conflict', 'schema V2 followed by schema V1 for the same balance transaction is held');
select is((select count(*)::integer from finance.source_events where source_record_id = 'bt-v1-first'),
  1, 'V1-first cross-schema conflict does not create a second cash event');
select is((select count(*)::integer from finance.source_events where source_record_id = 'bt-v2-primary'),
  1, 'V2-first cross-schema conflict does not create a second cash event');
select is((select count(*)::integer from finance.exceptions
  where category = 'ingestion.conflict'
    and details->>'reason_code' = 'cross_schema_balance_transaction_identity'),
  2, 'both cross-schema orders create durable needs-review conflict evidence');
select is((select count(*)::integer from finance.source_events where source_record_id = 'bt-v2-primary'),
  1, 'different V2 event type preserves one cash identity');
select is((select count(*)::integer from finance.processor_components pc
  join finance.source_events se on se.id = pc.source_event_id where se.source_record_id = 'bt-v2-primary'),
  4, 'one principal, multiple actual fee components, and one net are stored together');
select ok((select t.fee_basis = 'componentized' and t.processing_fee_minor is null
  from finance.transactions t where t.source_event_id = (current_setting('test.v2_primary')::jsonb->>'event_id')::uuid),
  'componentized V2 transaction leaves the legacy scalar fee null');
select ok((select se.payload_hash = extensions.digest(convert_to(
  (finance.canonical_event(current_setting('test.v2_primary_event')::jsonb) - 'event_key')::text,
  'UTF8'), 'sha256')
  from finance.source_events se where se.id = (current_setting('test.v2_primary')::jsonb->>'event_id')::uuid),
  'V2 payload hash includes the fully normalized component envelope');
select ok((select se.payload_hash <> extensions.digest(convert_to(
  (finance.canonical_event(pg_temp.finance_v2_test_event(
    'bt-v2-primary','processor.payment_received',1000,
    jsonb_build_array(
      jsonb_build_object('component_id','fee:001:network','kind','fee','amount_minor','21','currency_code','USD','provider_balance_transaction_id','bt-v2-primary','basis','actual'),
      jsonb_build_object('component_id','fee:002:processor','kind','fee','amount_minor','10','currency_code','USD','provider_balance_transaction_id','bt-v2-primary','basis','actual')
    ),969)) - 'event_key')::text, 'UTF8'), 'sha256')
  from finance.source_events se where se.id = (current_setting('test.v2_primary')::jsonb->>'event_id')::uuid),
  'changing a signed fee component changes the V2 payload hash');

select is(current_setting('test.v2_negative_fee')::jsonb->>'status', 'recorded', 'signed negative actual processor fee is accepted');
select is((select amount_minor::text from finance.processor_components pc
  join finance.source_events se on se.id = pc.source_event_id
  where se.source_record_id = 'bt-v2-negative-fee' and pc.kind = 'fee'),
  '-25', 'negative fee is stored as signed bigint');
select is(current_setting('test.v2_negative_movement')::jsonb->>'status', 'recorded',
  'negative principal and net are preserved for a refund movement');
select is((select amount_minor::text from finance.processor_components pc
  join finance.source_events se on se.id = pc.source_event_id
  where se.source_record_id = 'bt-v2-negative-movement' and pc.kind = 'net'),
  '-260', 'negative net remains signed in component storage');
select is(current_setting('test.v2_bigint_exact')::jsonb->>'status', 'recorded',
  'V2 signed component values retain exact bigint precision beyond JavaScript safe integers');
select is((select amount_minor::text from finance.processor_components pc
  join finance.source_events se on se.id = pc.source_event_id
  where se.source_record_id = 'bt-v2-bigint-exact' and pc.kind = 'principal'),
  '9007199254740993', 'V2 principal component stores the exact signed 64-bit decimal');
select is((select amount_minor::text from finance.processor_components pc
  join finance.source_events se on se.id = pc.source_event_id
  where se.source_record_id = 'bt-v2-negative-fee' and pc.kind = 'net'),
  '1025', 'net retains the signed provider amount');
select is(current_setting('test.v2_multicurrency_fee')::jsonb->>'status', 'recorded', 'cross-currency fee evidence is stored without FX conversion or cross-currency equation');
select is(current_setting('test.v2_unknown_fee')::jsonb->>'status', 'recorded', 'unknown fee evidence remains accepted with a null amount');
select is((select amount_minor from finance.processor_components pc
  join finance.source_events se on se.id = pc.source_event_id
  where se.source_record_id = 'bt-v2-unknown-fee' and pc.kind = 'fee'),
  null::bigint, 'unknown component is SQL NULL rather than zero');
select is(current_setting('test.v2_fee_only')::jsonb->>'status', 'recorded', 'fee-only signed movement is represented by one principal-zero event');
select is(current_setting('test.v2_zero_invoice')::jsonb->>'status', 'recorded', 'zero-paid invoice records invoice identity without fabricating a cash movement');
select ok(exists (
  select 1 from finance.source_events se
  join finance.transactions t on t.source_event_id = se.id
  where se.schema_version = 2 and se.source_provider = 'stripe'
    and se.source_account_id = 'acct_v2_test' and not se.source_livemode
    and se.source_record_kind = 'invoice' and se.source_record_id = 'in_v2_zero'
    and se.event_type = 'processor.zero_payment'
    and t.invoice_id = 'in_v2_zero' and t.gross_amount_minor = 0
    and t.fee_basis = 'unknown' and t.processing_fee_minor is null
    and not exists (select 1 from finance.processor_components pc where pc.source_event_id = se.id)
), 'zero-paid invoice persists its invoice identity and zero-fact transaction without components');
select is((select count(*)::integer from finance.allocations a
  join finance.transactions t on t.id = a.transaction_id
  join finance.source_events se on se.id = t.source_event_id where se.source_record_id = 'in_v2_zero'),
  0, 'zero-paid invoice has no allocations');
select is(current_setting('test.v2_unknown_nonnull')::jsonb->>'status', 'failed', 'unknown fee with a fabricated zero amount is rejected');
select is(current_setting('test.v2_scalar_fee')::jsonb->>'status', 'failed', 'V2 cannot smuggle a scalar fee or downgrade componentized fee semantics');
select is(current_setting('test.v2_processing_fee_allocation_mismatch')::jsonb->>'status', 'failed',
  'V2 rejects a positive processing-fee allocation that contradicts zero signed fee components');
select is(current_setting('test.v2_processing_fee_allocation_negative')::jsonb->>'status', 'failed',
  'V2 rejects a positive processing-fee allocation beside a signed negative fee component');
select is(current_setting('test.v2_processing_fee_allocation_fx')::jsonb->>'status', 'failed',
  'V2 rejects a processing-fee allocation for cross-currency component evidence');
select is((select count(*)::integer from finance.source_events where source_record_id in (
  'bt-v2-corrupt-unknown','bt-v2-corrupt-scalar','bt-v2-fee-allocation-mismatch',
  'bt-v2-fee-allocation-negative','bt-v2-fee-allocation-fx')),
  0, 'corrupt and unsupported V2 fee-allocation payloads leave no source-event rows');
select is((select count(*)::integer from finance.transactions t
  join finance.source_events se on se.id = t.source_event_id where se.source_record_id in (
    'bt-v2-corrupt-unknown','bt-v2-corrupt-scalar','bt-v2-fee-allocation-mismatch',
    'bt-v2-fee-allocation-negative','bt-v2-fee-allocation-fx')),
  0, 'rejected V2 payloads leave no transaction rows');
select is((select count(*)::integer from finance.allocations a
  join finance.transactions t on t.id = a.transaction_id
  join finance.source_events se on se.id = t.source_event_id where se.source_record_id in (
    'bt-v2-corrupt-unknown','bt-v2-corrupt-scalar','bt-v2-fee-allocation-mismatch',
    'bt-v2-fee-allocation-negative','bt-v2-fee-allocation-fx')),
  0, 'rejected V2 payloads leave no allocation rows');
select is((select count(*)::integer from finance.processor_components pc
  join finance.source_events se on se.id = pc.source_event_id where se.source_record_id in (
    'bt-v2-corrupt-unknown','bt-v2-corrupt-scalar','bt-v2-fee-allocation-mismatch',
    'bt-v2-fee-allocation-negative','bt-v2-fee-allocation-fx')),
  0, 'rejected V2 payloads leave no processor component rows');

select throws_ok($$insert into finance.source_events (
  event_key, event_type, schema_version, occurred_at, source_provider,
  source_account_id, source_livemode, source_record_kind, source_record_id, payload_hash
) values (
  'direct-v2-index-bypass', 'processor.application_fee_received', 2,
  '2026-12-10T10:00:00Z', 'stripe', 'acct_v2_test', false,
  'balance_transaction', 'bt-v2-primary', extensions.digest(convert_to('direct-index-test','UTF8'),'sha256')
)$$, '23505', null,
  'partial V2 source identity index blocks a different event_type for the same provider balance transaction');

create function pg_temp.finance_v2_reject_component_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.component_id = 'fee:force-rollback' then
    raise exception 'synthetic component insert rejection' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger finance_v2_test_component_rejection
before insert on finance.processor_components
for each row execute function pg_temp.finance_v2_reject_component_insert();
set local role service_role;
select set_config('test.v2_component_insert_failure', public.finance_record_event(pg_temp.finance_v2_test_event(
  'bt-v2-atomic-failure', 'processor.payment_received', 1000,
  jsonb_build_array(jsonb_build_object('component_id','fee:force-rollback','kind','fee','amount_minor','0','currency_code','USD','provider_balance_transaction_id','bt-v2-atomic-failure','basis','actual')),
  1000))::text, true);
reset role;
drop trigger finance_v2_test_component_rejection on finance.processor_components;
select is(current_setting('test.v2_component_insert_failure')::jsonb->>'status', 'failed', 'component insert failure is caught as a sanitized ingestion failure');
select is((select count(*)::integer from finance.source_events where source_record_id = 'bt-v2-atomic-failure'),
  0, 'failed component insert rolls back the source event');
select is((select count(*)::integer from finance.transactions t
  join finance.source_events se on se.id = t.source_event_id where se.source_record_id = 'bt-v2-atomic-failure'),
  0, 'failed component insert rolls back its transaction and allocations');
select is((select count(*)::integer from finance.processor_components pc
  join finance.source_events se on se.id = pc.source_event_id where se.source_record_id = 'bt-v2-atomic-failure'),
  0, 'failed component insert leaves no partial component rows');
select ok(exists (select 1 from finance.exceptions e
  where e.category = 'ingestion.failed' and e.event_id is null
    and e.details->>'path' = 'processor_components'),
  'sanitized component failure exception survives the protected ingestion rollback');

select throws_ok($$insert into finance.processor_components (
  source_event_id, component_id, kind, amount_minor, currency_code,
  provider_balance_transaction_id, basis
) select se.id, 'late:insert', 'fee', 1, 'USD', 'bt-v2-primary', 'actual'
  from finance.source_events se where se.source_record_id = 'bt-v2-primary'$$,
  '55000', 'Finance processor components can only be inserted during initial ingestion',
  'late component insertion is rejected after parent acceptance');
select throws_ok($$update finance.processor_components set amount_minor = 2
  where source_event_id = (select id from finance.source_events where source_record_id = 'bt-v2-primary')
    and component_id = 'fee:001:network'$$,
  '55000', 'Finance processor components are immutable', 'accepted component amounts cannot be changed');
select throws_ok($$delete from finance.processor_components
  where source_event_id = (select id from finance.source_events where source_record_id = 'bt-v2-primary')
    and component_id = 'fee:001:network'$$,
  '55000', 'Finance processor components are immutable', 'accepted component evidence cannot be deleted');
select throws_ok($$truncate table finance.processor_components$$,
  '55000', 'Finance processor components are immutable', 'accepted component evidence cannot be truncated');

insert into auth.users (id, email, raw_user_meta_data) values
  ('f2800000-0000-4000-8000-000000000001', 'finance-v2-owner@example.test', '{"display_name":"Finance V2 Test Owner"}');
select private.finance_bootstrap_first_owner(
  'f2800000-0000-4000-8000-000000000001', 'Synthetic V2 component detail test');
select set_config('request.jwt.claim.sub', 'f2800000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"f2800000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select set_config('test.v1_detail', public.finance_get_transaction(
  current_setting('test.v1_primary')::jsonb->>'transaction_id', 'Synthetic V1 compatibility read')::text, true);
select set_config('test.v2_detail', public.finance_get_transaction(
  current_setting('test.v2_primary')::jsonb->>'transaction_id', 'Synthetic V2 component read')::text, true);
reset role;
select is((select count(*)::integer from jsonb_object_keys(current_setting('test.v1_detail')::jsonb)), 4,
  'mixed-version transaction detail preserves the exact four-key V1 root');
select ok(not (current_setting('test.v1_detail')::jsonb ? 'processor_components'),
  'V1 transaction detail does not expose a V2 component projection');
select is((select count(*)::integer from jsonb_object_keys(current_setting('test.v2_detail')::jsonb)), 5,
  'V2 transaction detail adds only the conditional component root');
select is(jsonb_array_length(current_setting('test.v2_detail')::jsonb->'processor_components'), 4,
  'V2 detail returns every actual fee component');
select is((select count(*)::integer from jsonb_object_keys(current_setting('test.v2_detail')::jsonb#>'{processor_components,1}')), 6,
  'V2 component read exposes exactly the six allowlisted fields');
select is(current_setting('test.v2_detail')::jsonb#>>'{processor_components,1,amount_minor}', '20',
  'V2 detail serializes signed bigint component amounts as decimal strings');
select is(jsonb_typeof(current_setting('test.v2_detail')::jsonb#>'{processor_components,1,amount_minor}'), 'string',
  'V2 detail preserves exact JSON string money types');
select ok(exists (select 1 from finance.audit_log
  where action = 'finance.read.transaction_detail'
    and entity_id = current_setting('test.v2_primary')::jsonb->>'transaction_id'),
  'V2 component detail read retains the existing permission and audit boundary');

select * from finish();
rollback;
