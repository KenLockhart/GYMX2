-- Core PR2 finance-capture configuration, storage, and service-boundary tests.
-- Run only on the approved fresh local Docker clone after the complete eligible stack is ready.
begin;
set local search_path = public, extensions;
select no_plan();

-- These literal result DTOs are captured from readCaptureEvidence with offline
-- Stripe fixtures. capture-evidence.test.ts parses and compares these exact
-- JSON values so the SQL gate is exercised with the provider reader's real wire.
-- C_WIRE_FIXTURE:zero_invoice
select set_config('test.core_wire_zero_invoice', $c_wire${"outcome":"zero_fact","events":[{"schema_version":2,"event_key":"stripe:acct_finance_capture_test:test:zero_payment:in_zero","event_type":"processor.zero_payment","occurred_at":"2026-12-16T07:43:20.000Z","source":{"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false,"record_kind":"invoice","record_id":"in_zero","references":{"invoice_id":"in_zero"}},"transaction":{"currency_code":"USD","invoice_id":"in_zero","gross_amount_minor":"0","discount_amount_minor":"250","tax_amount_minor":"0","processing_fee_minor":null,"fee_basis":"unknown","references":{}},"allocations":[],"processor_components":[]}],"observations":[{"kind":"provider_evidence","object_kind":"source_candidate","object_id":"purchase_zero","occurred_at":null,"status":null,"amount_minor":null,"currency_code":null,"proof":{"source_candidate":true,"stripe_invoice_id":"in_zero","stripe_checkout_session_id":null,"stripe_payment_intent_id":null,"stripe_transfer_id":null,"source_created_at_present":false},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"invoice_discount","object_kind":"invoice","object_id":"in_zero","occurred_at":"2026-12-16T07:43:20.000Z","status":"reported","amount_minor":"250","currency_code":"USD","proof":{"invoice_id":"in_zero","collection_count":1,"collection_kind":"invoice_discount"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"invoice_tax","object_kind":"invoice","object_id":"in_zero","occurred_at":"2026-12-16T07:43:20.000Z","status":"reported","amount_minor":"0","currency_code":"USD","proof":{"invoice_id":"in_zero","collection_count":1,"collection_kind":"invoice_tax"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"provider_evidence","object_kind":"invoice","object_id":"in_zero","occurred_at":"2026-12-16T07:43:20.000Z","status":"paid","amount_minor":"0","currency_code":"USD","proof":{"invoice_id":"in_zero"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"provider_evidence","object_kind":"invoice_payment_collection","object_id":"in_zero","occurred_at":null,"status":"complete","amount_minor":null,"currency_code":null,"proof":{"collection_count":0,"collection_kind":"invoice_payment_collection"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"links":[{"kind":"source_binding","left_kind":"purchase","left_id":"purchase_zero","right_kind":"invoice","right_id":"in_zero","identity_equivalent":false,"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"followups":[],"safe_code":"zero_paid_invoice_verified","proof":{"event_count":1,"observation_count":5,"link_count":1,"followup_count":0,"collection_complete":true}}$c_wire$, true);
-- C_WIRE_FIXTURE:historical_zero_invoice
select set_config('test.core_wire_historical_zero_invoice', $c_wire${"outcome":"needs_review","events":[],"observations":[{"kind":"provider_evidence","object_kind":"source_candidate","object_id":"purchase_pre_zero","occurred_at":null,"status":null,"amount_minor":null,"currency_code":null,"proof":{"source_candidate":true,"stripe_invoice_id":"in_prezero","stripe_checkout_session_id":null,"stripe_payment_intent_id":null,"stripe_transfer_id":null,"source_created_at_present":false},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"invoice_discount","object_kind":"invoice","object_id":"in_prezero","occurred_at":"2026-11-30T23:59:59.000Z","status":"reported","amount_minor":"0","currency_code":"USD","proof":{"invoice_id":"in_prezero","collection_count":0,"collection_kind":"invoice_discount"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"invoice_tax","object_kind":"invoice","object_id":"in_prezero","occurred_at":"2026-11-30T23:59:59.000Z","status":"reported","amount_minor":"0","currency_code":"USD","proof":{"invoice_id":"in_prezero","collection_count":0,"collection_kind":"invoice_tax"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"provider_evidence","object_kind":"invoice","object_id":"in_prezero","occurred_at":"2026-11-30T23:59:59.000Z","status":"paid","amount_minor":"0","currency_code":"USD","proof":{"invoice_id":"in_prezero"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"provider_evidence","object_kind":"invoice_payment_collection","object_id":"in_prezero","occurred_at":null,"status":"complete","amount_minor":null,"currency_code":null,"proof":{"collection_count":0,"collection_kind":"invoice_payment_collection"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"provider_evidence","object_kind":"historical_zero_paid_invoice","object_id":"in_prezero","occurred_at":"2026-11-30T23:59:59.000Z","status":"pre_cutover","amount_minor":"0","currency_code":"USD","proof":{"invoice_id":"in_prezero"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"links":[{"kind":"source_binding","left_kind":"purchase","left_id":"purchase_pre_zero","right_kind":"invoice","right_id":"in_prezero","identity_equivalent":false,"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"followups":[],"safe_code":null,"proof":{"event_count":0,"observation_count":6,"link_count":1,"followup_count":0,"collection_complete":true}}$c_wire$, true);
-- C_WIRE_FIXTURE:subscription_no_invoice
select set_config('test.core_wire_subscription_no_invoice', $c_wire${"outcome":"no_movement","events":[],"observations":[{"kind":"provider_evidence","object_kind":"subscription","object_id":"sub_without_invoice","occurred_at":"2026-12-16T05:46:40.000Z","status":"active","amount_minor":null,"currency_code":null,"proof":{"event_id":"evt_customersubscriptioncreated1","invoice_id":null,"verified":true},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"links":[{"kind":"contextual_reference","left_kind":"webhook_event","left_id":"evt_customersubscriptioncreated1","right_kind":"subscription","right_id":"sub_without_invoice","identity_equivalent":false,"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"followups":[],"safe_code":"subscription_without_latest_invoice","proof":{"event_count":0,"observation_count":1,"link_count":1,"followup_count":0,"collection_complete":true}}$c_wire$, true);
-- C_WIRE_FIXTURE:refund_no_movement
select set_config('test.core_wire_refund_no_movement', $c_wire${"outcome":"no_movement","events":[],"observations":[{"kind":"refund_lifecycle","object_kind":"refund","object_id":"re_watch","occurred_at":"2026-12-16T08:00:00.000Z","status":"pending","amount_minor":"450","currency_code":"USD","proof":{"provider_object_kind":"refund","provider_object_id":"re_watch","provider_status":"pending","observed_at":"2099-12-15T12:00:00.000Z","collection_kind":"refund_balance_transaction","collection_count":0,"movement_ids":[],"movement_ids_digest":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","movement_ids_truncated":false},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"provider_evidence","object_kind":"refund_collection","object_id":"ch_watch","occurred_at":null,"status":"complete","amount_minor":null,"currency_code":null,"proof":{"collection_count":1,"collection_kind":"refund_collection"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"links":[{"kind":"contextual_reference","left_kind":"refund","left_id":"re_watch","right_kind":"charge","right_id":"ch_watch","identity_equivalent":false,"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"contextual_reference","left_kind":"webhook_event","left_id":"evt_refundcreated1","right_kind":"refund","right_id":"re_watch","identity_equivalent":false,"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"followups":[{"followup_id":"watch_4e65c6ccafa7935d8379972ea29de14bce760f04","kind":"refund_movement_watch","provider":"stripe","account_id":"acct_finance_capture_test","livemode":false,"operation_kind":"refund","operation_id":"re_watch","next_attempt_at":"2099-12-15T12:15:00.000Z","terminal":false,"collection_complete":true,"safe_code":"refund_pending_future_movement","proof":{"provider_object_kind":"refund","provider_object_id":"re_watch","provider_status":"pending","observed_at":"2099-12-15T12:00:00.000Z","collection_kind":"refund_balance_transaction","collection_count":0,"movement_ids":[],"movement_ids_digest":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","movement_ids_truncated":false}}],"safe_code":null,"proof":{"event_count":0,"observation_count":2,"link_count":2,"followup_count":1,"collection_complete":true}}$c_wire$, true);
-- C_WIRE_FIXTURE:refund_watch_movement
select set_config('test.core_wire_refund_watch_movement', $c_wire${"outcome":"ingested","events":[{"schema_version":2,"event_key":"stripe:acct_finance_capture_test:test:balance_transaction:txn_late_refund","event_type":"processor.refund_disbursed","occurred_at":"2026-12-16T08:00:00.000Z","source":{"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false,"record_kind":"balance_transaction","record_id":"txn_late_refund","references":{"balance_transaction_id":"txn_late_refund"}},"transaction":{"currency_code":"USD","gross_amount_minor":"450","processing_fee_minor":null,"fee_basis":"componentized","references":{}},"allocations":[{"allocation_type":"other","amount_minor":"450","source_reference":null}],"processor_components":[{"component_id":"principal:balance_transaction","kind":"principal","amount_minor":"-450","currency_code":"USD","provider_balance_transaction_id":"txn_late_refund","basis":"actual"},{"component_id":"fee:balance_transaction","kind":"fee","amount_minor":"0","currency_code":"USD","provider_balance_transaction_id":"txn_late_refund","basis":"actual"},{"component_id":"net:balance_transaction","kind":"net","amount_minor":"-450","currency_code":"USD","provider_balance_transaction_id":"txn_late_refund","basis":"actual"}]}],"observations":[{"kind":"refund_lifecycle","object_kind":"refund","object_id":"re_watch","occurred_at":"2026-12-16T08:00:00.000Z","status":"succeeded","amount_minor":"450","currency_code":"USD","proof":{"provider_object_kind":"refund","provider_object_id":"re_watch","provider_status":"succeeded","observed_at":"2099-12-15T12:00:00.000Z","collection_kind":"refund_balance_transaction","collection_count":1,"movement_ids":["txn_late_refund"],"movement_ids_digest":"bcb06c9fa14c0f83bc507defcfff57daedca1fd47b038342b05efa169c9906f9","movement_ids_truncated":false},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"provider_evidence","object_kind":"balance_transaction","object_id":"txn_late_refund","occurred_at":"2026-12-16T08:00:00.000Z","status":"available","amount_minor":"-450","currency_code":"USD","proof":{"provider_status":"refund","provider_object_kind":"refund","provider_object_id":"re_watch"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"provider_evidence","object_kind":"refund_collection","object_id":"ch_watch","occurred_at":null,"status":"complete","amount_minor":null,"currency_code":null,"proof":{"collection_count":1,"collection_kind":"refund_collection"},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"links":[{"kind":"contextual_reference","left_kind":"refund","left_id":"re_watch","right_kind":"charge","right_id":"ch_watch","identity_equivalent":false,"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false},{"kind":"contextual_reference","left_kind":"refund","left_id":"re_watch","right_kind":"balance_transaction","right_id":"txn_late_refund","identity_equivalent":false,"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"followups":[{"followup_id":"watch_4e65c6ccafa7935d8379972ea29de14bce760f04","kind":"refund_movement_watch","provider":"stripe","account_id":"acct_finance_capture_test","livemode":false,"operation_kind":"refund","operation_id":"re_watch","next_attempt_at":"2099-12-15T12:15:00.000Z","terminal":true,"collection_complete":true,"safe_code":"refund_pending_future_movement","proof":{"provider_object_kind":"refund","provider_object_id":"re_watch","provider_status":"succeeded","observed_at":"2099-12-15T12:00:00.000Z","collection_kind":"refund_balance_transaction","collection_count":1,"movement_ids":["txn_late_refund"],"movement_ids_digest":"bcb06c9fa14c0f83bc507defcfff57daedca1fd47b038342b05efa169c9906f9","movement_ids_truncated":false}}],"safe_code":null,"proof":{"event_count":1,"observation_count":3,"link_count":2,"followup_count":1,"collection_complete":true}}$c_wire$, true);
-- C_WIRE_FIXTURE:commission_no_movement
select set_config('test.core_wire_commission_no_movement', $c_wire${"outcome":"no_movement","events":[],"observations":[{"kind":"provider_evidence","object_kind":"source_candidate","object_id":"commission_source","occurred_at":"2026-12-14T12:00:00.000Z","status":"pending","amount_minor":"1250","currency_code":"USD","proof":{"source_candidate":true,"stripe_invoice_id":"in_commission","stripe_checkout_session_id":null,"stripe_payment_intent_id":null,"stripe_transfer_id":null,"source_created_at_present":true},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"links":[],"followups":[],"safe_code":"noncash_source_lifecycle_observed","proof":{"event_count":0,"observation_count":1,"link_count":0,"followup_count":0,"collection_complete":true}}$c_wire$, true);
-- C_WIRE_FIXTURE:commission_microseconds
select set_config('test.core_wire_commission_microseconds', $c_wire${"outcome":"no_movement","events":[],"observations":[{"kind":"provider_evidence","object_kind":"source_candidate","object_id":"commission_microseconds","occurred_at":"2026-12-14T12:00:00.123456Z","status":"pending","amount_minor":"1250","currency_code":"USD","proof":{"source_candidate":true,"stripe_invoice_id":null,"stripe_checkout_session_id":null,"stripe_payment_intent_id":null,"stripe_transfer_id":null,"source_created_at_present":true},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"links":[],"followups":[],"safe_code":"noncash_source_lifecycle_observed","proof":{"event_count":0,"observation_count":1,"link_count":0,"followup_count":0,"collection_complete":true}}$c_wire$, true);
-- C_WIRE_FIXTURE:claim_no_movement
select set_config('test.core_wire_claim_no_movement', $c_wire${"outcome":"no_movement","events":[],"observations":[{"kind":"provider_evidence","object_kind":"source_candidate","object_id":"attempt_core_claim:commission_core_claim","occurred_at":null,"status":"claimed","amount_minor":null,"currency_code":null,"proof":{"source_candidate":true,"stripe_invoice_id":null,"stripe_checkout_session_id":null,"stripe_payment_intent_id":null,"stripe_transfer_id":null,"source_created_at_present":false},"provider":"stripe","account_id":"acct_finance_capture_test","livemode":false}],"links":[],"followups":[],"safe_code":"noncash_source_lifecycle_observed","proof":{"event_count":0,"observation_count":1,"link_count":0,"followup_count":0,"collection_complete":true}}$c_wire$, true);

-- These fixtures mirror serializeCaptureEventV2/readCaptureEvidence's exact accepted
-- envelope and evidence DTOs. They exercise the database boundary without a Stripe client.
create function pg_temp.capture_v2_movement(
  p_record_id text,
  p_event_type text,
  p_principal_minor text,
  p_fee_component_id text,
  p_fee_minor text,
  p_net_minor text,
  p_occurred_at text,
  p_currency_code text default 'USD',
  p_fee_currency_code text default null
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  with amounts as (
    select abs(case when p_principal_minor::numeric = 0
      then p_net_minor::numeric else p_principal_minor::numeric end)::text as gross
  )
  select jsonb_build_object(
    'schema_version', 2,
    'event_key', 'stripe:acct_finance_capture_test:test:balance_transaction:' || p_record_id,
    'event_type', p_event_type,
    'occurred_at', p_occurred_at,
    'source', jsonb_build_object(
      'provider', 'stripe', 'account_id', 'acct_finance_capture_test', 'livemode', false,
      'record_kind', 'balance_transaction', 'record_id', p_record_id,
      'references', jsonb_build_object('balance_transaction_id', p_record_id)
    ),
    'transaction', jsonb_build_object(
      'currency_code', p_currency_code, 'gross_amount_minor', amounts.gross,
      'processing_fee_minor', null, 'fee_basis', 'componentized'
    ),
    'allocations', jsonb_build_array(jsonb_build_object(
      'allocation_type', 'other', 'amount_minor', amounts.gross
    )),
    'processor_components', jsonb_build_array(
      jsonb_build_object('component_id', 'principal:balance_transaction', 'kind', 'principal',
        'amount_minor', p_principal_minor, 'currency_code', p_currency_code,
        'provider_balance_transaction_id', p_record_id, 'basis', 'actual'),
      jsonb_build_object('component_id', p_fee_component_id, 'kind', 'fee',
        'amount_minor', p_fee_minor, 'currency_code', coalesce(p_fee_currency_code,p_currency_code),
        'provider_balance_transaction_id', p_record_id,
        'basis', case when p_fee_minor is null then 'unknown' else 'actual' end),
      jsonb_build_object('component_id', 'net:balance_transaction', 'kind', 'net',
        'amount_minor', p_net_minor, 'currency_code', p_currency_code,
        'provider_balance_transaction_id', p_record_id, 'basis', 'actual')
    )
  )
  from amounts;
$$;

create function pg_temp.capture_movement_observation(
  p_record_id text,
  p_movement_type text,
  p_amount_minor text,
  p_currency_code text,
  p_related_kind text,
  p_related_id text,
  p_occurred_at text,
  p_status text default 'available'
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'kind', 'provider_evidence', 'provider', 'stripe',
    'account_id', 'acct_finance_capture_test', 'livemode', false,
    'object_kind', 'balance_transaction', 'object_id', p_record_id,
    'occurred_at', p_occurred_at, 'status', p_status,
    'amount_minor', p_amount_minor, 'currency_code', p_currency_code,
    'proof', jsonb_build_object(
      'provider_status', p_movement_type,
      'provider_object_kind', p_related_kind,
      'provider_object_id', p_related_id
    )
  );
$$;

create function pg_temp.capture_result(
  p_outcome text,
  p_events jsonb default '[]'::jsonb,
  p_observations jsonb default '[]'::jsonb,
  p_links jsonb default '[]'::jsonb,
  p_followups jsonb default '[]'::jsonb,
  p_collection_complete boolean default true,
  p_safe_code text default null
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'outcome', p_outcome,
    'events', p_events,
    'observations', p_observations,
    'links', p_links,
    'followups', p_followups,
    'safe_code', p_safe_code,
    'proof', jsonb_build_object(
      'event_count', jsonb_array_length(p_events),
      'observation_count', jsonb_array_length(p_observations),
      'link_count', jsonb_array_length(p_links),
      'followup_count', jsonb_array_length(p_followups),
      'collection_complete', p_collection_complete
    )
  );
$$;

create function pg_temp.capture_claim_for_source(p_batch jsonb, p_source_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select item
  from jsonb_array_elements(p_batch) as items(item)
  where item->>'source_id'=p_source_id::text
  limit 1;
$$;

create function pg_temp.capture_begin_webhook(
  p_event_id text,
  p_event_type text,
  p_object_id text,
  p_object_kind text,
  p_delivery_account_id text default 'acct_finance_capture_test',
  p_application_fee_id text default null
)
returns jsonb
language sql
volatile
set search_path = ''
as $$
  select public.finance_capture_begin_webhook(
    jsonb_build_object('id',p_event_id,'type',p_event_type,'created',1797000000,
      'account_id',p_delivery_account_id,'livemode',false,
      'object_id',p_object_id,'object_kind',p_object_kind,'application_fee_id',p_application_fee_id),
    encode(extensions.digest(convert_to(p_event_id,'UTF8'),'sha256'),'hex')
  );
$$;

create function pg_temp.capture_operation_link(
  p_kind text,
  p_left_kind text,
  p_left_id text,
  p_right_kind text,
  p_right_id text,
  p_identity_equivalent boolean
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'kind',p_kind,'provider','stripe','account_id','acct_finance_capture_test','livemode',false,
    'left_kind',p_left_kind,'left_id',p_left_id,'right_kind',p_right_kind,'right_id',p_right_id,
    'identity_equivalent',p_identity_equivalent
  );
$$;

create function pg_temp.capture_application_fee_context(
  p_fee_id text,
  p_delivery_account_id text,
  p_connected_account_id text default 'acct_capture_connected',
  p_origin_charge_id text default 'ch_capture_platform_origin',
  p_connected_charge_id text default 'ch_capture_connected_charge',
  p_managed_payer_id text default 'fcf00000-0000-4000-8000-000000000003'
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'book_account_id','acct_finance_capture_test',
    'delivery_account_id',p_delivery_account_id,
    'application_fee_id',p_fee_id,
    'connected_account_id',p_connected_account_id,
    'originating_transaction_id',p_origin_charge_id,
    'connected_charge_id',p_connected_charge_id,
    'managed_payer_account_id',p_managed_payer_id
  );
$$;

create function pg_temp.capture_application_fee_link(
  p_fee_object_kind text,
  p_fee_object_id text,
  p_balance_transaction_id text,
  p_context jsonb
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select pg_temp.capture_operation_link('source_binding',p_fee_object_kind,p_fee_object_id,
    'balance_transaction',p_balance_transaction_id,false)
    || jsonb_build_object('application_fee_context',p_context);
$$;

create function pg_temp.capture_application_fee_refund_observation(
  p_refund_id text,
  p_fee_id text,
  p_balance_transaction_id text,
  p_amount_minor text,
  p_occurred_at text
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'kind','provider_evidence','provider','stripe','account_id','acct_finance_capture_test',
    'livemode',false,'object_kind','application_fee_refund','object_id',p_refund_id,
    'occurred_at',p_occurred_at,'status',null,'amount_minor',p_amount_minor,
    'currency_code','USD','proof',jsonb_build_object(
      'application_fee_id',p_fee_id,'balance_transaction_id',p_balance_transaction_id
    )
  );
$$;

create function pg_temp.capture_materialize_webhook(
  p_event_id text,
  p_event_type text,
  p_object_id text,
  p_object_kind text,
  p_result jsonb,
  p_delivery_account_id text default 'acct_finance_capture_test',
  p_application_fee_id text default null
)
returns jsonb
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_begin jsonb;
  v_materialized jsonb;
begin
  v_begin := pg_temp.capture_begin_webhook(p_event_id,p_event_type,p_object_id,p_object_kind,
    p_delivery_account_id,p_application_fee_id);
  if v_begin->>'status' is distinct from 'claimed' then
    return jsonb_build_object('begin',v_begin,'materialize',null);
  end if;
  v_materialized := public.finance_capture_materialize(
    (v_begin->>'job_id')::uuid,(v_begin->>'lease_token')::uuid,
    (v_begin->>'lease_generation')::integer,p_result
  );
  return jsonb_build_object('begin',v_begin,'materialize',v_materialized);
end;
$$;

select is((select active from finance.capture_configuration where singleton), false,
  'capture configuration is seeded inactive');
select is((select processing_enabled from finance.capture_configuration where singleton), false,
  'processing is independently seeded paused');
  select ok((select count(*) = 15 and bool_and(c.relrowsecurity and c.relforcerowsecurity)
  from unnest(array[
    'capture_configuration','capture_sources','capture_jobs','capture_required_domain_stages',
    'webhook_receipts','webhook_attempts','economic_operations','cash_movement_registry',
    'capture_operation_links','capture_observations','capture_stage_results','capture_stage_exceptions',
    'capture_attention_items','capture_followups','processor_components'
  ]) as expected(name)
  join pg_class c on c.oid = to_regclass('finance.' || expected.name)),
  'every private capture relation enables and forces RLS');
select ok(not exists (
  select 1 from unnest(array[
    'capture_configuration','capture_sources','capture_jobs','capture_required_domain_stages',
    'webhook_receipts','webhook_attempts','economic_operations','cash_movement_registry',
    'capture_operation_links','capture_observations','capture_stage_results','capture_stage_exceptions',
    'capture_attention_items','capture_followups','processor_components'
  ]) as expected(name)
  where has_table_privilege('anon', 'finance.' || expected.name, 'select')
    or has_table_privilege('authenticated', 'finance.' || expected.name, 'select')
    or has_table_privilege('service_role', 'finance.' || expected.name, 'select')
    or has_table_privilege('service_role', 'finance.' || expected.name, 'insert')
    or has_table_privilege('service_role', 'finance.' || expected.name, 'update')
    or has_table_privilege('service_role', 'finance.' || expected.name, 'delete')
), 'capture tables expose no direct application or service-role access');

select ok(not has_function_privilege('anon',
    'finance.finance_capture_operator_set(boolean,boolean,text,text,boolean,timestamp with time zone,text,text)', 'execute')
  and not has_function_privilege('authenticated',
    'finance.finance_capture_operator_set(boolean,boolean,text,text,boolean,timestamp with time zone,text,text)', 'execute')
  and not has_function_privilege('service_role',
    'finance.finance_capture_operator_set(boolean,boolean,text,text,boolean,timestamp with time zone,text,text)', 'execute'),
  'operator activation is unavailable to application roles');
select ok(not has_function_privilege('anon',
    'finance.enqueue_capture_source(text,text,text,timestamp with time zone,jsonb)', 'execute')
  and not has_function_privilege('authenticated',
    'finance.enqueue_capture_source(text,text,text,timestamp with time zone,jsonb)', 'execute')
  and not has_function_privilege('service_role',
    'finance.enqueue_capture_source(text,text,text,timestamp with time zone,jsonb)', 'execute'),
  'source enqueue helper remains trigger-only');
select ok(has_function_privilege('service_role', 'public.finance_capture_get_configuration()', 'execute')
  and not has_function_privilege('anon', 'public.finance_capture_get_configuration()', 'execute')
  and not has_function_privilege('authenticated', 'public.finance_capture_get_configuration()', 'execute'),
  'configuration DTO is available only through its service RPC');
select ok(has_function_privilege('service_role',
    'public.finance_capture_claim_receipt_completions(integer)', 'execute')
  and not has_function_privilege('anon',
    'public.finance_capture_claim_receipt_completions(integer)', 'execute')
  and not has_function_privilege('authenticated',
    'public.finance_capture_claim_receipt_completions(integer)', 'execute'),
  'receipt completion recovery claim is service-role-only');

select ok(not exists (
  select 1 from (values
    ('capture_sources'),('capture_required_domain_stages'),('webhook_attempts'),
    ('economic_operations'),('cash_movement_registry'),('capture_operation_links'),
    ('capture_observations'),('capture_stage_results'),('capture_stage_exceptions'),
    ('capture_attention_items')
  ) as evidence(table_name)
  where not exists (
    select 1 from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_namespace n on n.oid=c.relnamespace join pg_proc p on p.oid=t.tgfoid
    where n.nspname='finance' and c.relname=evidence.table_name and not t.tgisinternal
      and p.proname='capture_reject_mutation'
  )
), 'every append-only evidence table has a mutation rejection trigger');

select throws_ok($$select finance.finance_capture_operator_set(
    true, false, 'stripe', 'acct_core_test', false,
    '2026-12-01T00:00:00Z'::timestamptz, 'capture-core-test', 'test first activation pause')$$,
  '22023', 'First activation must enable processing',
  'initial activation cannot silently start capture without processing');
select throws_ok($$select finance.finance_capture_operator_set(
    false, true, null, null, null, null, null, 'invalid active flags')$$,
  '22023', 'Invalid finance capture configuration',
  'processing cannot be enabled before capture activation');
select ok((select not active and not processing_enabled
  from finance.capture_configuration where singleton),
  'invalid activation attempts leave the inert seed unchanged');

select finance.finance_capture_operator_set(
  true, true, 'stripe', 'acct_finance_capture_test', false,
  '2026-12-01T00:00:00Z'::timestamptz, 'capture-core-test', 'Synthetic local test activation'
);
select is((select active and processing_enabled from finance.capture_configuration where singleton), true,
  'explicit operator activation enables capture and processing together');
select throws_ok($$select finance.finance_capture_operator_set(
    false, false, 'stripe', 'acct_finance_capture_test', false,
    '2026-12-01T00:00:00Z'::timestamptz, 'capture-core-test', 'test forbidden shutdown')$$,
  '55000', 'Finance capture scope and cutover cannot be retargeted after activation',
  'turning capture off after activation is rejected');
select throws_ok($$select finance.finance_capture_operator_set(
    true, true, 'stripe', 'acct_finance_capture_other', false,
    '2026-12-01T00:00:00Z'::timestamptz, 'capture-core-test', 'test forbidden retarget')$$,
  '55000', 'Finance capture scope and cutover cannot be retargeted after activation',
  'provider account and mode scope cannot be retargeted after activation');

select finance.finance_capture_operator_set(
  true, false, 'stripe', 'acct_finance_capture_test', false,
  '2026-12-01T00:00:00Z'::timestamptz, 'capture-core-test', 'Synthetic local processing pause'
);
select is((select active and not processing_enabled from finance.capture_configuration where singleton), true,
  'operator pause retains active source capture while disabling processing');
select is((select count(*) from finance.audit_log where entity_type='capture_configuration'
  and action='capture.configuration.changed'), 2::bigint,
  'activation and processing pause are both audited');

select set_config('test.core_source_id', finance.enqueue_capture_source(
  'purchase', 'core-purchase-fixture-001', 'purchase_paid', null,
  '{"purchase_id":"core-purchase-fixture-001","provider":"stripe","amount_cents":"1250","currency_code":"USD"}'::jsonb
)::text, true);
select set_config('test.core_zero_source_id', finance.enqueue_capture_source(
  'purchase', 'purchase_zero', 'purchase_paid', null,
  '{"purchase_id":"purchase_zero","stripe_invoice_id":"in_zero"}'::jsonb
)::text, true);
select set_config('test.core_pre_zero_source_id', finance.enqueue_capture_source(
  'purchase', 'purchase_pre_zero', 'purchase_paid', null,
  '{"purchase_id":"purchase_pre_zero","stripe_invoice_id":"in_prezero"}'::jsonb
)::text, true);
select set_config('test.core_commission_source_id', finance.enqueue_capture_source(
  'commission', 'commission_source', 'commission_created', '2026-12-14T12:00:00.000Z'::timestamptz,
  '{"amount_cents":"1250","currency_code":"USD","status":"pending","created_at":"2026-12-14T12:00:00.000Z","stripe_invoice_id":"in_commission"}'::jsonb
)::text, true);
select set_config('test.core_commission_microseconds_source_id', finance.enqueue_capture_source(
  'commission', 'commission_microseconds', 'commission_created',
  '2026-12-14T12:00:00.123456Z'::timestamptz,
  '{"commission_id":"commission_microseconds","amount_cents":"1250","currency_code":"USD","status":"pending","created_at":"2026-12-14T12:00:00.123456Z"}'::jsonb
)::text, true);
select set_config('test.core_claim_source_id', finance.enqueue_capture_source(
  'affiliate_payout_claim', 'attempt_core_claim:commission_core_claim', 'payout_claim_added', null,
  '{"attempt_id":"attempt_core_claim","commission_id":"commission_core_claim","status":"claimed"}'::jsonb
)::text, true);
select ok((select occurred_at is null and observed_at is not null
    and facts->>'amount_cents'='1250' and jsonb_typeof(facts->'amount_cents')='string'
  from finance.capture_sources where id=current_setting('test.core_source_id')::uuid),
  'unknown economic occurrence time stays null and minor units remain strings');
select is((select status from finance.capture_jobs
  where capture_source_id=current_setting('test.core_source_id')::uuid and followup_id is null),
  'pending', 'paused processing retains a durable pending source job');
select throws_ok($$select finance.enqueue_capture_source(
    'purchase','core-private-fixture-001','purchase_paid',null,
    '{"email":"buyer.private@example.test"}'::jsonb)$$,
  '22023', 'Invalid allowlisted finance capture source candidate',
  'source privacy allowlist rejects profile email/freeform fields');
select ok(not exists (select 1 from finance.capture_sources
  where facts::text like '%buyer.private@example.test%'),
  'rejected private input never persists in source facts');
select throws_ok($$update finance.capture_sources set facts='{}'::jsonb
  where id=current_setting('test.core_source_id')::uuid$$,
  '55000', 'Finance capture evidence is append-only', 'source snapshots reject UPDATE');
select throws_ok($$delete from finance.capture_sources
  where id=current_setting('test.core_source_id')::uuid$$,
  '55000', 'Finance capture evidence is append-only', 'source snapshots reject DELETE');

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

select set_config('test.core_config_dto', public.finance_capture_get_configuration()::text, true);
select ok((current_setting('test.core_config_dto')::jsonb->>'active')::boolean
    and not (current_setting('test.core_config_dto')::jsonb->>'processing_enabled')::boolean,
  'read DTO exposes the active-but-paused containment state');
select is((select count(*) from jsonb_object_keys(current_setting('test.core_config_dto')::jsonb)), 7::bigint,
  'configuration read DTO is a bounded seven-field operator scope');
select is(public.finance_capture_claim_jobs(10), '[]'::jsonb,
  'paused processor claims no source jobs');

select set_config('test.core_paused_webhook', public.finance_capture_begin_webhook(
  '{"id":"evt_capturecorepaused001","type":"charge.refunded","created":1797000000,"account_id":"acct_finance_capture_test","livemode":false,"object_id":"re_capture_core_paused_001","object_kind":"refund","application_fee_id":null}'::jsonb,
  repeat('a',64)
)::text, true);
select is(current_setting('test.core_paused_webhook')::jsonb->>'status', 'paused',
  'signed webhook evidence is durably accepted as paused without a job claim');
select ok((current_setting('test.core_paused_webhook')::jsonb->>'receipt_id') is not null
    and (current_setting('test.core_paused_webhook')::jsonb->>'job_id') is not null,
  'paused webhook returns persisted receipt and job identities');
reset role;
select is((select count(*) from finance.webhook_receipts
  where id=(current_setting('test.core_paused_webhook')::jsonb->>'receipt_id')::uuid),
  1::bigint, 'paused webhook receipt is stored');
select is((select count(*) from finance.webhook_attempts
  where receipt_id=(current_setting('test.core_paused_webhook')::jsonb->>'receipt_id')::uuid
    and status='paused' and safe_code='processing_paused'),
  1::bigint, 'paused webhook attempt records the pause safely');
select is((select status from finance.capture_jobs
  where id=(current_setting('test.core_paused_webhook')::jsonb->>'job_id')::uuid),
  'pending', 'paused webhook job remains durable and unleased');

select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '{}', true);
select finance.finance_capture_operator_set(
  true, true, 'stripe', 'acct_finance_capture_test', false,
  '2026-12-01T00:00:00Z'::timestamptz, 'capture-core-test', 'Synthetic local processing resume'
);
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

select set_config('test.core_claim_batch', public.finance_capture_claim_jobs(25)::text, true);
select set_config('test.core_claimed_job_id', (
  select item->>'job_id' from jsonb_array_elements(current_setting('test.core_claim_batch')::jsonb) item
  where item->>'source_id'=current_setting('test.core_source_id') limit 1
), true);
select set_config('test.core_lease_token', (
  select item->>'lease_token' from jsonb_array_elements(current_setting('test.core_claim_batch')::jsonb) item
  where item->>'source_id'=current_setting('test.core_source_id') limit 1
), true);
select set_config('test.core_lease_generation', (
  select item->>'lease_generation' from jsonb_array_elements(current_setting('test.core_claim_batch')::jsonb) item
  where item->>'source_id'=current_setting('test.core_source_id') limit 1
), true);
select set_config('test.core_zero_claim', pg_temp.capture_claim_for_source(
  current_setting('test.core_claim_batch')::jsonb,current_setting('test.core_zero_source_id')::uuid)::text, true);
select set_config('test.core_pre_zero_claim', pg_temp.capture_claim_for_source(
  current_setting('test.core_claim_batch')::jsonb,current_setting('test.core_pre_zero_source_id')::uuid)::text, true);
select set_config('test.core_commission_claim', pg_temp.capture_claim_for_source(
  current_setting('test.core_claim_batch')::jsonb,current_setting('test.core_commission_source_id')::uuid)::text, true);
select set_config('test.core_commission_microseconds_claim', pg_temp.capture_claim_for_source(
  current_setting('test.core_claim_batch')::jsonb,current_setting('test.core_commission_microseconds_source_id')::uuid)::text, true);
select set_config('test.core_claim_membership_claim', pg_temp.capture_claim_for_source(
  current_setting('test.core_claim_batch')::jsonb,current_setting('test.core_claim_source_id')::uuid)::text, true);
select is((select count(*) from jsonb_array_elements(current_setting('test.core_claim_batch')::jsonb) item
  where item->>'source_id'=current_setting('test.core_source_id')), 1::bigint,
  'enabled processor claims the durable source exactly once');
select set_config('test.core_wire_commission_materialize', public.finance_capture_materialize(
  (current_setting('test.core_commission_claim')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_commission_claim')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_commission_claim')::jsonb->>'lease_generation')::integer,
  current_setting('test.core_wire_commission_no_movement')::jsonb
)::text, true);
select is(current_setting('test.core_wire_commission_materialize')::jsonb->>'outcome','no_movement',
  'actual C commission source-candidate evidence proves noncash no_movement');
select set_config('test.core_wire_commission_microseconds_materialize', public.finance_capture_materialize(
  (current_setting('test.core_commission_microseconds_claim')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_commission_microseconds_claim')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_commission_microseconds_claim')::jsonb->>'lease_generation')::integer,
  current_setting('test.core_wire_commission_microseconds')::jsonb
)::text, true);
select is(current_setting('test.core_wire_commission_microseconds_materialize')::jsonb->>'outcome','no_movement',
  'actual C commission source evidence accepts the exact microsecond timestamp');
select set_config('test.core_wire_claim_materialize', public.finance_capture_materialize(
  (current_setting('test.core_claim_membership_claim')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_claim_membership_claim')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_claim_membership_claim')::jsonb->>'lease_generation')::integer,
  current_setting('test.core_wire_claim_no_movement')::jsonb
)::text, true);
select is(current_setting('test.core_wire_claim_materialize')::jsonb->>'outcome','no_movement',
  'actual C payout-claim source-candidate evidence proves noncash no_movement');
select set_config('test.core_wire_zero_materialize', public.finance_capture_materialize(
  (current_setting('test.core_zero_claim')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_zero_claim')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_zero_claim')::jsonb->>'lease_generation')::integer,
  current_setting('test.core_wire_zero_invoice')::jsonb
)::text, true);
select is(current_setting('test.core_wire_zero_materialize')::jsonb->>'outcome','zero_fact',
  'actual C paid invoice evidence materializes an invoice-scoped zero_fact');
reset role;
select is((select facts->>'created_at' from finance.capture_sources
  where id=current_setting('test.core_commission_microseconds_source_id')::uuid),
  '2026-12-14T12:00:00.123456Z',
  'commission source facts retain the provider creation timestamp at microsecond precision');
select is((select to_char(occurred_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  from finance.capture_observations
  where job_id=(current_setting('test.core_commission_microseconds_claim')::jsonb->>'job_id')::uuid
    and kind='provider_evidence' and provider_object_kind='source_candidate'
    and provider_object_id='commission_microseconds'),
  '2026-12-14T12:00:00.123456Z',
  'C source-candidate occurrence evidence preserves exact PostgreSQL microseconds');
select is((select facts#>>'{proof,source_created_at_present}' from finance.capture_observations
  where job_id=(current_setting('test.core_commission_microseconds_claim')::jsonb->>'job_id')::uuid
    and kind='provider_evidence' and provider_object_kind='source_candidate'
    and provider_object_id='commission_microseconds'),
  'true','C source-candidate evidence confirms the persisted source creation timestamp');
select is((select count(*) from finance.source_events where source_record_id='in_zero' and schema_version=2),
  1::bigint, 'actual C zero invoice result persists one canonical V2 source event');
select is((select invoice_id from finance.transactions where invoice_id='in_zero' limit 1),
  'in_zero', 'actual C zero invoice result persists its flat transaction invoice identity');
select is((select count(*) from finance.capture_observations
  where job_id=(current_setting('test.core_zero_claim')::jsonb->>'job_id')::uuid
    and kind='invoice_discount' and amount_minor=250), 1::bigint,
  'actual C zero invoice result preserves discount evidence');
select is((select count(*) from finance.capture_observations
  where job_id=(current_setting('test.core_zero_claim')::jsonb->>'job_id')::uuid
    and kind='invoice_tax' and amount_minor=0), 1::bigint,
  'actual C zero invoice result preserves tax evidence');
set local role service_role;
select set_config('test.core_wire_historical_zero_materialize', public.finance_capture_materialize(
  (current_setting('test.core_pre_zero_claim')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_pre_zero_claim')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_pre_zero_claim')::jsonb->>'lease_generation')::integer,
  current_setting('test.core_wire_historical_zero_invoice')::jsonb
)::text, true);
select is(current_setting('test.core_wire_historical_zero_materialize')::jsonb->>'outcome','needs_review',
  'actual C pre-cutover paid invoice remains historical review evidence, not a zero_fact');
reset role;
select is((select count(*) from finance.source_events where source_record_id='in_prezero'),
  0::bigint, 'actual C pre-cutover invoice result creates no canonical source event');
select is((select count(*) from finance.capture_observations
  where job_id=(current_setting('test.core_pre_zero_claim')::jsonb->>'job_id')::uuid
    and kind='provider_evidence' and provider_object_kind='historical_zero_paid_invoice'
    and provider_object_id='in_prezero' and status='pre_cutover'),
  1::bigint, 'actual C pre-cutover invoice result persists historical occurrence evidence');
set local role service_role;
select ok(not public.finance_capture_renew(current_setting('test.core_claimed_job_id')::uuid,
  gen_random_uuid(), current_setting('test.core_lease_generation')::integer),
  'a wrong lease token cannot renew a capture job');
select ok(not public.finance_capture_renew(current_setting('test.core_claimed_job_id')::uuid,
  current_setting('test.core_lease_token')::uuid,
  current_setting('test.core_lease_generation')::integer + 1),
  'a wrong lease generation cannot renew a capture job');
select ok(public.finance_capture_renew(current_setting('test.core_claimed_job_id')::uuid,
  current_setting('test.core_lease_token')::uuid,
  current_setting('test.core_lease_generation')::integer),
  'the current lease token and generation can renew');
select ok(not public.finance_capture_fail(current_setting('test.core_claimed_job_id')::uuid,
  'job', gen_random_uuid(), current_setting('test.core_lease_generation')::integer,
  'test_retryable_failure', true), 'a wrong lease token cannot fail or reschedule a job');

reset role;
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '{}', true);
update finance.capture_jobs set lease_expires_at=clock_timestamp()-interval '1 second'
where id=current_setting('test.core_claimed_job_id')::uuid;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select ok(not public.finance_capture_renew(current_setting('test.core_claimed_job_id')::uuid,
  current_setting('test.core_lease_token')::uuid,
  current_setting('test.core_lease_generation')::integer),
  'an expired lease cannot be renewed');
select set_config('test.core_reclaimed', public.finance_capture_claim_jobs(25)::text, true);
select set_config('test.core_reclaimed_token', (
  select item->>'lease_token' from jsonb_array_elements(current_setting('test.core_reclaimed')::jsonb) item
  where item->>'source_id'=current_setting('test.core_source_id') limit 1
), true);
select set_config('test.core_reclaimed_generation', (
  select item->>'lease_generation' from jsonb_array_elements(current_setting('test.core_reclaimed')::jsonb) item
  where item->>'source_id'=current_setting('test.core_source_id') limit 1
), true);
select ok(current_setting('test.core_reclaimed_token')::uuid is distinct from current_setting('test.core_lease_token')::uuid
  and current_setting('test.core_reclaimed_generation')::integer > current_setting('test.core_lease_generation')::integer,
  'expired lease reclaim rotates token and increases its fence generation');
select ok(not public.finance_capture_fail(current_setting('test.core_claimed_job_id')::uuid,
  'job', current_setting('test.core_lease_token')::uuid,
  current_setting('test.core_lease_generation')::integer, 'stale_worker_failure', true),
  'a stale worker cannot mutate a reclaimed job');

select set_config('test.core_atomic_begin', pg_temp.capture_begin_webhook(
  'evt_capturecoreatomic001','charge.succeeded','ch_core_atomic','charge')::text, true);
select set_config('test.core_atomic_domain', public.finance_capture_finish_webhook(
  (current_setting('test.core_atomic_begin')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_atomic_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_atomic_begin')::jsonb->>'lease_generation')::integer,
  'completed','pending','legacy_dispatch_completed')::text, true);
select set_config('test.core_atomic_materialize', public.finance_capture_materialize(
  (current_setting('test.core_atomic_begin')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_atomic_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_atomic_begin')::jsonb->>'lease_generation')::integer,
  pg_temp.capture_result('ingested', jsonb_build_array(
    pg_temp.capture_v2_movement('txn_core_atomic_first','processor.payment_received',
      '1000','fee:balance_transaction','20','980','2026-12-10T10:00:00.000Z'),
    pg_temp.capture_v2_movement('txn_core_atomic_rejected','processor.not_supported',
      '1000','fee:balance_transaction','20','980','2026-12-10T10:00:01.000Z')
  ))
)::text, true);
select is(current_setting('test.core_atomic_materialize')::jsonb->>'outcome', 'needs_review',
  'a malformed later event commits a durable materialization failure');
select is(current_setting('test.core_atomic_materialize')::jsonb->>'status', 'failed',
  'the failed multi-event batch reports a bounded failure status');
reset role;
select is((select count(*) from finance.cash_movement_registry
  where balance_transaction_id in ('txn_core_atomic_first','txn_core_atomic_rejected')),
  0::bigint, 'a late event failure rolls back earlier canonical cash writes in the same batch');
select is((select count(*) from finance.source_events
  where source_record_id in ('txn_core_atomic_first','txn_core_atomic_rejected')),
  0::bigint, 'the rolled-back batch leaves no partial immutable source event');
select ok((select j.status='attention' and j.capture_outcome='needs_review'
  from finance.capture_jobs j
  where j.id=(current_setting('test.core_atomic_begin')::jsonb->>'job_id')::uuid),
  'the expected failure and attention state commit outside the rolled-back inner batch');
select is((select count(*) from finance.capture_stage_results s
  where s.target_kind='job' and s.target_id=(current_setting('test.core_atomic_begin')::jsonb->>'job_id')::uuid
    and s.stage='cash.materialize' and s.outcome='needs_review'),
  1::bigint, 'materialization failure leaves exactly one durable outcome stage');

set local role service_role;
select set_config('test.core_false_no_movement_begin', pg_temp.capture_begin_webhook(
  'evt_capturecorenoproof001','payment_intent.succeeded','pi_core_noproof','payment_intent')::text, true);
select set_config('test.core_false_no_movement', public.finance_capture_materialize(
  (current_setting('test.core_false_no_movement_begin')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_false_no_movement_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_false_no_movement_begin')::jsonb->>'lease_generation')::integer,
  pg_temp.capture_result('no_movement')
)::text, true);
select is(current_setting('test.core_false_no_movement')::jsonb->>'outcome', 'needs_review',
  'an empty payment no_movement claim is held without bound lifecycle proof');
reset role;
select is((select count(*) from finance.cash_movement_registry
  where balance_transaction_id='pi_core_noproof'),
  0::bigint, 'an unsupported payment acknowledgement never creates a synthetic zero movement');

set local role service_role;
select set_config('test.core_refund_begin', pg_temp.capture_begin_webhook(
  'evt_refundcreated1','refund.created','re_watch','refund')::text, true);
select set_config('test.core_refund_domain_checkpoint', public.finance_capture_finish_webhook(
  (current_setting('test.core_refund_begin')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_refund_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_refund_begin')::jsonb->>'lease_generation')::integer,
  'no_op','pending','refund_domain_dispatch_noop')::text,true);
select is(current_setting('test.core_refund_domain_checkpoint')::jsonb->>'status','incomplete',
  'pending refund dispatch records a no_op checkpoint before cash evidence is materialized');
select set_config('test.core_refund_materialize', public.finance_capture_materialize(
  (current_setting('test.core_refund_begin')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_refund_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_refund_begin')::jsonb->>'lease_generation')::integer,
  current_setting('test.core_wire_refund_no_movement')::jsonb
)::text, true);
select is(current_setting('test.core_refund_materialize')::jsonb->>'outcome','no_movement',
  'actual C pending-refund lifecycle evidence permits no_movement');
select set_config('test.core_refund_finish_result', public.finance_capture_finish_webhook(
  (current_setting('test.core_refund_begin')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_refund_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_refund_begin')::jsonb->>'lease_generation')::integer,
  'no_op','no_movement','refund_pending_future_movement')::text,true);
select is(current_setting('test.core_refund_finish_result')::jsonb->>'status','complete',
  'pending refund parent receipt can acknowledge after its durable watch commits');
reset role;
select is((select count(*) from finance.capture_followups
  where provider='stripe' and account_id='acct_finance_capture_test' and operation_id='re_watch'
    and kind='refund_movement_watch' and status='pending' and terminal=false and collection_complete=true),
  1::bigint, 'pending refund creates one durable nonterminal watch');
select is((select count(*) from finance.capture_jobs j join finance.capture_followups f on f.id=j.followup_id
  where f.operation_id='re_watch' and j.kind='future_watch' and j.blocking=false and j.status='pending'),
  1::bigint, 'pending refund watch has exactly one due nonblocking child job');
update finance.capture_followups set next_attempt_at=clock_timestamp()-interval '1 second'
where operation_kind='refund' and operation_id='re_watch' and kind='refund_movement_watch';
update finance.capture_jobs j set next_attempt_at=clock_timestamp()-interval '1 second'
from finance.capture_followups f where f.id=j.followup_id and f.operation_kind='refund'
  and f.operation_id='re_watch' and f.kind='refund_movement_watch';

set local role service_role;
select set_config('test.core_refund_watch_claim_batch', public.finance_capture_claim_jobs(25)::text, true);
select set_config('test.core_refund_watch_claim', (
  select item::text from jsonb_array_elements(current_setting('test.core_refund_watch_claim_batch')::jsonb) item
  where item->>'kind'='future_watch' and item#>>'{facts,operation_id}'='re_watch' limit 1
), true);
select is(current_setting('test.core_refund_watch_claim')::jsonb#>>'{facts,kind}', 'refund_movement_watch',
  'due refund watch is claimed as its own bounded child job');
select set_config('test.core_refund_watch_materialize', public.finance_capture_materialize(
  (current_setting('test.core_refund_watch_claim')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_refund_watch_claim')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_refund_watch_claim')::jsonb->>'lease_generation')::integer,
  current_setting('test.core_wire_refund_watch_movement')::jsonb
)::text, true);
select is(current_setting('test.core_refund_watch_materialize')::jsonb->>'outcome','ingested',
  'actual C future-watch result captures the later succeeded refund movement');
select is(jsonb_array_length(current_setting('test.core_refund_watch_materialize')::jsonb->'event_ids'),1,
  'the late refund watch emits exactly its one actual movement');
select set_config('test.core_refund_watch_reclaim', public.finance_capture_claim_jobs(25)::text, true);
select is((select count(*) from jsonb_array_elements(current_setting('test.core_refund_watch_reclaim')::jsonb) item
  where item->>'kind'='future_watch' and item#>>'{facts,operation_id}'='re_watch'),
  0::bigint, 'terminal completed refund watch is not claimed again');
reset role;
select is((select count(*) from finance.cash_movement_registry where balance_transaction_id='txn_late_refund'),
  1::bigint, 'later refund evidence owns one canonical balance-transaction registry row');
select is((select count(*) from finance.source_events where source_record_id='txn_late_refund' and schema_version=2),
  1::bigint, 'later refund evidence persists exactly one canonical V2 movement');
select ok((select f.status='complete' and f.terminal and f.collection_complete
    and f.proof#>>'{movement_ids,0}'='txn_late_refund'
  from finance.capture_followups f where f.operation_id='re_watch' and f.kind='refund_movement_watch'),
  'refund watch completes only after the movement result is committed');
select ok((select j.status='complete' and j.capture_outcome='ingested' and not j.blocking
  from finance.capture_jobs j join finance.capture_followups f on f.id=j.followup_id
  where f.operation_id='re_watch' and j.kind='future_watch'),
  'completed child job records the actual movement outcome without blocking its parent');

set local role service_role;
select set_config('test.core_subscription_begin', pg_temp.capture_begin_webhook(
  'evt_customersubscriptioncreated1','customer.subscription.created',
  'sub_without_invoice','subscription')::text, true);
select set_config('test.core_subscription_domain_checkpoint', public.finance_capture_finish_webhook(
  (current_setting('test.core_subscription_begin')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_subscription_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_subscription_begin')::jsonb->>'lease_generation')::integer,
  'no_op','pending','subscription_without_latest_invoice')->>'status',true);
select is(current_setting('test.core_subscription_domain_checkpoint'),'incomplete',
  'verified no-invoice subscription records its no_op checkpoint before finance materialization');
select set_config('test.core_subscription_materialize', public.finance_capture_materialize(
  (current_setting('test.core_subscription_begin')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_subscription_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_subscription_begin')::jsonb->>'lease_generation')::integer,
  current_setting('test.core_wire_subscription_no_invoice')::jsonb
)::text, true);
select is(current_setting('test.core_subscription_materialize')::jsonb->>'outcome','no_movement',
  'actual C subscription lifecycle with verified null latest_invoice supports no_movement');
select is((public.finance_capture_finish_webhook(
  (current_setting('test.core_subscription_begin')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_subscription_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_subscription_begin')::jsonb->>'lease_generation')::integer,
  'no_op','no_movement','subscription_without_latest_invoice')->>'status'),'complete',
  'verified no-invoice subscription lifecycle completes its receipt');
reset role;

-- A crash after committed materialization must be recoverable from the durable
-- receipt checkpoint without repeating domain dispatch or cash ingestion.
set local role service_role;
select set_config('test.core_receipt_recovery_begin', pg_temp.capture_begin_webhook(
  'evt_receiptcompletion001','charge.succeeded','ch_core_receipt_recovery','charge')::text, true);
select set_config('test.core_receipt_recovery_checkpoint', public.finance_capture_finish_webhook(
  (current_setting('test.core_receipt_recovery_begin')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_receipt_recovery_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_receipt_recovery_begin')::jsonb->>'lease_generation')::integer,
  'completed','pending','legacy_domain_completed')::text, true);
select is(current_setting('test.core_receipt_recovery_checkpoint')::jsonb->>'status','incomplete',
  'domain checkpoint persists without acknowledging before finance capture');
select set_config('test.core_receipt_recovery_materialize', public.finance_capture_materialize(
  (current_setting('test.core_receipt_recovery_begin')::jsonb->>'job_id')::uuid,
  (current_setting('test.core_receipt_recovery_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_receipt_recovery_begin')::jsonb->>'lease_generation')::integer,
  pg_temp.capture_result('ingested', jsonb_build_array(
    pg_temp.capture_v2_movement('txn_core_receipt_recovery','processor.payment_received',
      '1000','fee:balance_transaction','20','980','2026-12-10T12:00:00.000Z')
  ))
)::text, true);
select is(current_setting('test.core_receipt_recovery_materialize')::jsonb->>'outcome','ingested',
  'cash movement commits before receipt completion recovery');
select is(public.finance_capture_claim_receipt_completions(25),'[]'::jsonb,
  'receipt completion claim excludes the original unexpired receipt lease');
reset role;
update finance.webhook_receipts set lease_expires_at=clock_timestamp()-interval '1 second'
where id=(current_setting('test.core_receipt_recovery_begin')::jsonb->>'receipt_id')::uuid;
set local role service_role;
select set_config('test.core_receipt_recovery_claims',
  public.finance_capture_claim_receipt_completions(25)::text,true);
select is(jsonb_array_length(current_setting('test.core_receipt_recovery_claims')::jsonb),1,
  'cron can independently claim the expired committed receipt');
select set_config('test.core_receipt_recovery_claim',
  (current_setting('test.core_receipt_recovery_claims')::jsonb->0)::text,true);
select is((select array_agg(key order by key)
  from jsonb_object_keys(current_setting('test.core_receipt_recovery_claim')::jsonb) as keys(key)),
  array['domain_outcome','finance_outcome','job_id','lease_generation','lease_token','receipt_id']::text[],
  'receipt completion claim exposes exactly its six pinned fields');
select is(current_setting('test.core_receipt_recovery_claim')::jsonb->>'finance_outcome','ingested',
  'receipt completion outcome is read from the committed cash job');
select ok(current_setting('test.core_receipt_recovery_claim')::jsonb->>'lease_token'
    is distinct from current_setting('test.core_receipt_recovery_begin')::jsonb->>'lease_token'
  and (current_setting('test.core_receipt_recovery_claim')::jsonb->>'lease_generation')::integer
    > (current_setting('test.core_receipt_recovery_begin')::jsonb->>'lease_generation')::integer,
  'receipt recovery rotates an independent receipt fence');
select is((public.finance_capture_finish_webhook(
  (current_setting('test.core_receipt_recovery_begin')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_receipt_recovery_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_receipt_recovery_begin')::jsonb->>'lease_generation')::integer,
  'completed','ingested','stale_receipt_finish')->>'status'),'stale',
  'old receipt fence cannot finish after recovery reclaims it');
select set_config('test.core_receipt_recovery_finish', public.finance_capture_finish_webhook(
  (current_setting('test.core_receipt_recovery_claim')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_receipt_recovery_claim')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_receipt_recovery_claim')::jsonb->>'lease_generation')::integer,
  current_setting('test.core_receipt_recovery_claim')::jsonb->>'domain_outcome',
  current_setting('test.core_receipt_recovery_claim')::jsonb->>'finance_outcome',
  'receipt_recovery_completed')::text,true);
select is(current_setting('test.core_receipt_recovery_finish')::jsonb->>'status','complete',
  'receipt-only recovery fence completes the previously committed receipt');
select is(public.finance_capture_claim_receipt_completions(25),'[]'::jsonb,
  'completed receipt is terminal and is not claimed again');
reset role;
select is((select count(*) from finance.cash_movement_registry
  where balance_transaction_id='txn_core_receipt_recovery'),1::bigint,
  'receipt recovery does not duplicate the committed movement');
select is((select count(*) from finance.capture_stage_results
  where target_kind='job' and target_id=(current_setting('test.core_receipt_recovery_begin')::jsonb->>'job_id')::uuid
    and stage='cash.materialize' and outcome='ingested'),1::bigint,
  'receipt recovery leaves the cash materialization stage immutable and singular');
select is((select count(*) from finance.capture_stage_results
  where target_kind='receipt' and target_id=(current_setting('test.core_receipt_recovery_begin')::jsonb->>'receipt_id')::uuid
    and stage='webhook.domain_dispatch' and outcome='completed'),1::bigint,
  'receipt recovery does not replay or duplicate the committed domain checkpoint');
select is((select status from finance.webhook_receipts
  where id=(current_setting('test.core_receipt_recovery_begin')::jsonb->>'receipt_id')::uuid),
  'complete','recovered receipt reaches terminal completion');

-- A retryable domain dispatch may be retried by a later verified POST. Once a
-- successful domain checkpoint commits, a subsequent failure report must keep
-- that checkpoint so a duplicate POST skips the legacy domain handler.
set local role service_role;
select set_config('test.core_domain_retry_begin', pg_temp.capture_begin_webhook(
  'evt_domainretry001','charge.succeeded','ch_core_domain_retry','charge')::text,true);
select set_config('test.core_domain_retry_first', public.finance_capture_finish_webhook(
  (current_setting('test.core_domain_retry_begin')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_domain_retry_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_domain_retry_begin')::jsonb->>'lease_generation')::integer,
  'retryable_failure','pending','legacy_handler_retryable')::text,true);
select is(current_setting('test.core_domain_retry_first')::jsonb->>'status','incomplete',
  'retryable legacy domain result remains unacknowledged');
reset role;
select is((select domain_outcome from finance.webhook_receipts
  where id=(current_setting('test.core_domain_retry_begin')::jsonb->>'receipt_id')::uuid),
  'retryable_failure','retryable dispatch checkpoint remains explicit for a later live retry');
update finance.capture_jobs set lease_expires_at=clock_timestamp()-interval '1 second'
where id=(current_setting('test.core_domain_retry_begin')::jsonb->>'job_id')::uuid;
set local role service_role;
select set_config('test.core_domain_retry_reclaimed', pg_temp.capture_begin_webhook(
  'evt_domainretry001','charge.succeeded','ch_core_domain_retry','charge')::text,true);
select is(current_setting('test.core_domain_retry_reclaimed')::jsonb->>'domain_outcome','retryable_failure',
  'a reclaimed verified POST receives the persisted retryable dispatch outcome');
select set_config('test.core_domain_retry_success', public.finance_capture_finish_webhook(
  (current_setting('test.core_domain_retry_reclaimed')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_domain_retry_reclaimed')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_domain_retry_reclaimed')::jsonb->>'lease_generation')::integer,
  'completed','pending','legacy_handler_completed')::text,true);
select is(current_setting('test.core_domain_retry_success')::jsonb->>'status','incomplete',
  'successful domain retry commits a checkpoint without a premature success ack');
select ok(public.finance_capture_fail(
  (current_setting('test.core_domain_retry_reclaimed')::jsonb->>'receipt_id')::uuid,
  'receipt',
  (current_setting('test.core_domain_retry_reclaimed')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_domain_retry_reclaimed')::jsonb->>'lease_generation')::integer,
  'finance_retry_after_domain_checkpoint',true),
  'retryable finance failure is durably recorded against the current receipt fence');
reset role;
select is((select domain_outcome from finance.webhook_receipts
  where id=(current_setting('test.core_domain_retry_begin')::jsonb->>'receipt_id')::uuid),
  'completed','receipt failure reporting preserves the committed completed domain outcome');
select is((select count(*) from finance.capture_stage_results
  where target_kind='receipt' and target_id=(current_setting('test.core_domain_retry_begin')::jsonb->>'receipt_id')::uuid
    and stage='webhook.domain_dispatch' and outcome in ('retryable_failure','completed')),
  2::bigint,'failed then successful live dispatch checkpoints remain separately append-only');
set local role service_role;
select set_config('test.core_domain_retry_duplicate', pg_temp.capture_begin_webhook(
  'evt_domainretry001','charge.succeeded','ch_core_domain_retry','charge')::text,true);
select is(current_setting('test.core_domain_retry_duplicate')::jsonb->>'domain_outcome','completed',
  'subsequent duplicate receives the successful checkpoint and can skip domain dispatch');

-- The same failure report must preserve a successful no-op checkpoint too.
select set_config('test.core_domain_noop_begin', pg_temp.capture_begin_webhook(
  'evt_domainnoop001','customer.subscription.updated','sub_core_domain_noop','subscription')::text,true);
select set_config('test.core_domain_noop_checkpoint', public.finance_capture_finish_webhook(
  (current_setting('test.core_domain_noop_begin')::jsonb->>'receipt_id')::uuid,
  (current_setting('test.core_domain_noop_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_domain_noop_begin')::jsonb->>'lease_generation')::integer,
  'no_op','pending','subscription_no_domain_write')::text,true);
select is(current_setting('test.core_domain_noop_checkpoint')::jsonb->>'status','incomplete',
  'successful no-op dispatch checkpoints before finance completion');
select ok(public.finance_capture_fail(
  (current_setting('test.core_domain_noop_begin')::jsonb->>'receipt_id')::uuid,
  'receipt',
  (current_setting('test.core_domain_noop_begin')::jsonb->>'lease_token')::uuid,
  (current_setting('test.core_domain_noop_begin')::jsonb->>'lease_generation')::integer,
  'finance_retry_after_noop_checkpoint',true),
  'retryable finance failure after no-op checkpoint is recorded');
reset role;
select is((select domain_outcome from finance.webhook_receipts
  where id=(current_setting('test.core_domain_noop_begin')::jsonb->>'receipt_id')::uuid),
  'no_op','receipt failure reporting preserves the committed no_op domain outcome');
set local role service_role;
select set_config('test.core_domain_noop_duplicate', pg_temp.capture_begin_webhook(
  'evt_domainnoop001','customer.subscription.updated','sub_core_domain_noop','subscription')::text,true);
select is(current_setting('test.core_domain_noop_duplicate')::jsonb->>'domain_outcome','no_op',
  'subsequent duplicate receives the successful no_op checkpoint');
reset role;

-- Pre/post cutover zero-invoice cases above use exact readCaptureEvidence fixtures.

select * from finish();
rollback;
