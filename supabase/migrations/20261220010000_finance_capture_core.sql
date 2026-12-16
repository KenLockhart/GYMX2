begin;

-- PR 2 forward-only capture core. Capture stays inert until an operator explicitly
-- pins the platform scope and cutover boundary through the postgres-only function.

create table finance.capture_configuration (
  singleton boolean primary key default true check (singleton),
  active boolean not null default false,
  processing_enabled boolean not null default false,
  provider text,
  account_id text,
  livemode boolean,
  forward_after timestamptz,
  deployment_revision text,
  changed_at timestamptz not null default clock_timestamp(),
  check (not processing_enabled or active),
  check (not active or (
    provider is not null and provider ~ '^[a-z][a-z0-9_.-]{0,49}$'
    and account_id is not null and account_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'
    and livemode is not null and forward_after is not null
    and deployment_revision is not null and deployment_revision ~ '^[A-Za-z0-9_.:/-]{1,120}$'
  ))
);
insert into finance.capture_configuration(singleton, active, processing_enabled)
values (true, false, false);

create table finance.capture_sources (
  id uuid primary key default gen_random_uuid(),
  source_kind text not null check (source_kind in (
    'purchase','program_payment','program_hold','commission','affiliate_payout',
    'affiliate_payout_attempt','affiliate_payout_claim','apparel_order','webhook_event'
  )),
  source_reference text not null check (source_reference ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  change_kind text not null check (change_kind in (
    'purchase_paid','purchase_refunded','purchase_deleted',
    'program_payment_recorded','program_payment_deleted',
    'program_hold_placed','program_hold_released','program_hold_deleted',
    'commission_created','commission_status_changed','commission_paid','commission_voided','commission_deleted',
    'affiliate_payout_paid','affiliate_payout_deleted',
    'payout_attempt_started','payout_attempt_completed','payout_attempt_released',
    'payout_attempt_transfer_recorded','payout_attempt_status_changed','payout_attempt_deleted',
    'payout_claim_added','payout_claim_removed','payout_claim_exception',
    'apparel_order_paid','apparel_order_status_changed','apparel_order_deleted',
    'webhook_received'
  )),
  occurred_at timestamptz,
  observed_at timestamptz not null default clock_timestamp(),
  adapter_version text not null default 'capture-core-v1'
    check (adapter_version ~ '^[A-Za-z0-9_.-]{1,80}$'),
  facts jsonb not null check (
    jsonb_typeof(facts) = 'object' and pg_column_size(facts) <= 32768
  ),
  facts_digest bytea not null check (octet_length(facts_digest) = 32),
  money_fingerprint bytea check (money_fingerprint is null or octet_length(money_fingerprint) = 32),
  source_key_digest bytea not null unique check (octet_length(source_key_digest) = 32),
  created_at timestamptz not null default clock_timestamp()
);
create index finance_capture_sources_identity_idx
  on finance.capture_sources(source_kind, source_reference, observed_at desc, id desc);
create index finance_capture_sources_occurred_idx
  on finance.capture_sources(occurred_at desc, id desc) where occurred_at is not null;

create table finance.capture_jobs (
  id uuid primary key default gen_random_uuid(),
  capture_source_id uuid not null references finance.capture_sources(id) on delete restrict,
  kind text not null check (kind in (
    'purchase','program_payment','program_hold','commission','affiliate_payout',
    'affiliate_payout_attempt','affiliate_payout_claim','apparel_order','webhook_event','future_watch'
  )),
  followup_id uuid,
  blocking boolean not null default true,
  status text not null default 'pending'
    check (status in ('pending','leased','retryable','complete','attention','failed')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null default clock_timestamp(),
  lease_token uuid,
  lease_generation integer not null default 0 check (lease_generation >= 0),
  lease_expires_at timestamptz,
  capture_outcome text check (capture_outcome in (
    'ingested','zero_fact','no_movement','needs_evidence','unsupported','conflict','needs_review','retryable_failure'
  )),
  event_id uuid references finance.source_events(id) on delete restrict,
  transaction_id text,
  safe_code text check (safe_code is null or safe_code ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  attention_cursor bigint generated always as identity unique,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((status = 'leased') = (lease_token is not null and lease_expires_at is not null)),
  check ((followup_id is null and blocking) or (followup_id is not null and not blocking))
);
create unique index finance_capture_jobs_source_once_idx
  on finance.capture_jobs(capture_source_id) where followup_id is null;
create unique index finance_capture_jobs_followup_once_idx
  on finance.capture_jobs(followup_id) where followup_id is not null;
create index finance_capture_jobs_claim_idx
  on finance.capture_jobs(status, next_attempt_at, attention_cursor);

create table finance.capture_required_domain_stages (
  source_kind text not null check (source_kind in ('purchase')),
  source_reference text not null check (source_reference ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  stage text not null check (stage in ('commission.create','commission.void','refund.record')),
  first_capture_source_id uuid not null references finance.capture_sources(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  primary key (source_kind, source_reference, stage)
);

create table finance.webhook_receipts (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider ~ '^[a-z][a-z0-9_.-]{0,49}$'),
  book_account_id text not null check (book_account_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  delivery_account_id text check (delivery_account_id is null or delivery_account_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  livemode boolean not null,
  event_id text not null check (event_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  event_type text not null check (event_type ~ '^[a-z][a-z0-9_.-]{0,160}$'),
  event_created_at timestamptz not null,
  object_id text not null check (object_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  object_kind text not null check (object_kind ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  application_fee_id text check (application_fee_id is null or
    (event_type='application_fee.refund.updated' and object_kind='application_fee_refund'
      and application_fee_id ~ '^fee_[A-Za-z0-9]{1,120}$')),
  body_digest bytea not null check (octet_length(body_digest) = 32),
  capture_source_id uuid not null references finance.capture_sources(id) on delete restrict,
  job_id uuid not null references finance.capture_jobs(id) on delete restrict,
  status text not null default 'pending'
    check (status in ('pending','processing','complete','attention','conflict','historical')),
  domain_outcome text not null default 'pending'
    check (domain_outcome in ('pending','completed','no_op','retryable_failure','needs_review')),
  finance_outcome text not null default 'pending'
    check (finance_outcome in (
      'pending','ingested','zero_fact','no_movement','needs_evidence','unsupported','conflict','needs_review','retryable_failure'
    )),
  lease_token uuid,
  lease_generation integer not null default 0 check (lease_generation >= 0),
  lease_expires_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null default clock_timestamp(),
  safe_code text check (safe_code is null or safe_code ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  first_received_at timestamptz not null default clock_timestamp(),
  last_received_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  unique (provider, book_account_id, livemode, event_id),
  check ((status = 'processing') = (lease_token is not null and lease_expires_at is not null))
);
create index finance_webhook_receipts_attention_idx
  on finance.webhook_receipts(status, first_received_at desc, id desc);

create table finance.webhook_attempts (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references finance.webhook_receipts(id) on delete restrict,
  body_digest bytea not null check (octet_length(body_digest) = 32),
  status text not null check (status in (
    'claimed','duplicate','busy','conflict','inactive','historical','paused','stale','failed'
  )),
  safe_code text check (safe_code is null or safe_code ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  received_at timestamptz not null default clock_timestamp()
);
create index finance_webhook_attempts_receipt_idx
  on finance.webhook_attempts(receipt_id, received_at desc, id desc);

create table finance.economic_operations (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider ~ '^[a-z][a-z0-9_.-]{0,49}$'),
  account_id text not null check (account_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  livemode boolean not null,
  record_kind text not null check (record_kind in (
    'invoice','payment_intent','charge','refund','dispute','transfer','payout',
    'application_fee','application_fee_refund','balance_transaction','source_row'
  )),
  record_id text not null check (record_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  event_type text not null check (event_type ~ '^[a-z][a-z0-9_.:-]{0,99}$'),
  monetary_fingerprint bytea not null check (octet_length(monetary_fingerprint)=32),
  event_id uuid not null references finance.source_events(id) on delete restrict,
  transaction_id text not null check (transaction_id ~ '^GX-[0-9]{12,19}$'),
  facts jsonb not null check (jsonb_typeof(facts) = 'object' and pg_column_size(facts) <= 32768),
  facts_digest bytea not null check (octet_length(facts_digest) = 32),
  created_at timestamptz not null default clock_timestamp(),
  unique (provider, account_id, livemode, record_kind, record_id)
);

create table finance.cash_movement_registry (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider ~ '^[a-z][a-z0-9_.-]{0,49}$'),
  account_id text not null check (account_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  livemode boolean not null,
  balance_transaction_id text not null check (balance_transaction_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  event_type text not null check (event_type in (
    'processor.payment_received','processor.refund_disbursed','processor.dispute_withdrawal',
    'processor.dispute_reinstatement','processor.transfer_sent','processor.transfer_reversed',
    'processor.bank_payout','processor.bank_payout_return','processor.fee_disbursed',
    'processor.fee_refunded','processor.application_fee_received','processor.application_fee_refunded'
  )),
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  principal_minor bigint not null,
  occurred_at timestamptz not null,
  core_fingerprint bytea not null check (octet_length(core_fingerprint) = 32),
  event_id uuid not null unique references finance.source_events(id) on delete restrict,
  transaction_id text not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (provider, account_id, livemode, balance_transaction_id)
);
create index finance_cash_movement_registry_event_idx
  on finance.cash_movement_registry(event_id);

create table finance.capture_operation_links (
  id uuid primary key default gen_random_uuid(),
  capture_source_id uuid references finance.capture_sources(id) on delete restrict,
  receipt_id uuid references finance.webhook_receipts(id) on delete restrict,
  operation_id uuid references finance.economic_operations(id) on delete restrict,
  event_id uuid references finance.source_events(id) on delete restrict,
  link_kind text not null check (link_kind in ('provider_alias','contextual_reference','source_binding')),
  provider text not null check (provider ~ '^[a-z][a-z0-9_.-]{0,49}$'),
  account_id text not null check (account_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  livemode boolean not null,
  left_kind text not null check (left_kind ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  left_id text not null check (left_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  right_kind text not null check (right_kind ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  right_id text not null check (right_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  identity_equivalent boolean not null default false,
  application_fee_context jsonb check (
    application_fee_context is null or (
      jsonb_typeof(application_fee_context) = 'object' and pg_column_size(application_fee_context) <= 8192
    )
  ),
  facts_digest bytea not null check (octet_length(facts_digest) = 32),
  created_at timestamptz not null default clock_timestamp(),
  check (num_nonnulls(capture_source_id, receipt_id, operation_id, event_id) >= 1)
);
create unique index finance_capture_operation_links_idempotency_idx
  on finance.capture_operation_links(provider, account_id, livemode, left_kind, left_id,
    right_kind, right_id, link_kind);
create index finance_capture_operation_links_event_idx
  on finance.capture_operation_links(event_id, created_at desc);

create table finance.capture_observations (
  id uuid primary key default gen_random_uuid(),
  capture_source_id uuid references finance.capture_sources(id) on delete restrict,
  job_id uuid references finance.capture_jobs(id) on delete restrict,
  receipt_id uuid references finance.webhook_receipts(id) on delete restrict,
  event_id uuid references finance.source_events(id) on delete restrict,
  observation_id text not null check (observation_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  kind text not null check (kind in (
    'invoice_payment','invoice_discount','invoice_tax','invoice_shipping','payment_lifecycle',
    'refund_lifecycle','dispute_lifecycle','payout_lifecycle','transfer_lifecycle',
    'historical_movement','processor_component','source_money_conflict','provider_evidence'
  )),
  provider text check (provider is null or provider ~ '^[a-z][a-z0-9_.-]{0,49}$'),
  account_id text check (account_id is null or account_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  livemode boolean,
  operation_kind text check (operation_kind is null or operation_kind ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  operation_id text check (operation_id is null or operation_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  provider_object_kind text check (provider_object_kind is null or provider_object_kind ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  provider_object_id text check (provider_object_id is null or provider_object_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  movement_record_id text check (movement_record_id is null or movement_record_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  occurred_at timestamptz,
  status text check (status is null or status ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  amount_minor bigint,
  currency_code text check (currency_code is null or currency_code ~ '^[A-Z]{3}$'),
  facts jsonb not null default '{}'::jsonb check (
    jsonb_typeof(facts) = 'object' and pg_column_size(facts) <= 32768
  ),
  facts_digest bytea not null check (octet_length(facts_digest) = 32),
  safe_code text check (safe_code is null or safe_code ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  observed_at timestamptz not null default clock_timestamp(),
  unique (observation_id, facts_digest)
);
create index finance_capture_observations_event_idx
  on finance.capture_observations(event_id, observed_at desc);
create index finance_capture_observations_source_idx
  on finance.capture_observations(capture_source_id, observed_at desc);

create table finance.capture_stage_results (
  id uuid primary key default gen_random_uuid(),
  target_kind text not null check (target_kind in ('job','receipt','domain_source')),
  target_id uuid not null,
  source_kind text,
  source_reference text,
  stage text not null check (stage ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  outcome text not null check (outcome in (
    'pending','completed','no_op','recorded','ineligible','retryable_failure','needs_review',
    'ingested','zero_fact','no_movement','needs_evidence','unsupported','conflict'
  )),
  safe_code text check (safe_code is null or safe_code ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  evidence jsonb not null default '{}'::jsonb check (
    jsonb_typeof(evidence) = 'object' and pg_column_size(evidence) <= 8192
  ),
  evidence_digest bytea not null check (octet_length(evidence_digest) = 32),
  created_at timestamptz not null default clock_timestamp(),
  check ((target_kind = 'domain_source') = (source_kind is not null and source_reference is not null))
);
create index finance_capture_stage_results_target_idx
  on finance.capture_stage_results(target_kind, target_id, stage, created_at desc, id desc);
create index finance_capture_stage_results_domain_idx
  on finance.capture_stage_results(source_kind, source_reference, stage, created_at desc)
  where target_kind = 'domain_source';
create unique index finance_capture_stage_results_domain_once_idx
  on finance.capture_stage_results(target_id,stage,outcome,evidence_digest)
  where target_kind = 'domain_source';
create unique index finance_capture_stage_results_receipt_once_idx
  on finance.capture_stage_results(target_id,stage,outcome,evidence_digest)
  where target_kind = 'receipt';

create table finance.capture_stage_exceptions (
  id uuid primary key default gen_random_uuid(),
  stage_result_id uuid not null references finance.capture_stage_results(id) on delete restrict,
  exception_id uuid not null references finance.exceptions(id) on delete restrict,
  chunk_no integer not null default 1 check (chunk_no > 0),
  created_at timestamptz not null default clock_timestamp(),
  unique (stage_result_id, exception_id)
);

create table finance.capture_attention_items (
  attention_cursor bigint generated always as identity primary key,
  capture_source_id uuid references finance.capture_sources(id) on delete restrict,
  job_id uuid references finance.capture_jobs(id) on delete restrict,
  receipt_id uuid references finance.webhook_receipts(id) on delete restrict,
  operation_id uuid references finance.economic_operations(id) on delete restrict,
  event_id uuid references finance.source_events(id) on delete restrict,
  source_kind text,
  source_reference text,
  status text not null check (status in (
    'historical','conflict','needs_evidence','unsupported','needs_review','retryable_failure','failed'
  )),
  safe_code text not null check (safe_code ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  exception_id uuid references finance.exceptions(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp()
);
create index finance_capture_attention_page_idx
  on finance.capture_attention_items(attention_cursor desc);

create table finance.capture_followups (
  id uuid primary key default gen_random_uuid(),
  parent_job_id uuid not null references finance.capture_jobs(id) on delete restrict,
  parent_receipt_id uuid references finance.webhook_receipts(id) on delete restrict,
  capture_source_id uuid not null references finance.capture_sources(id) on delete restrict,
  followup_id text not null check (followup_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  kind text not null check (kind in ('refund_movement_watch','dispute_movement_watch')),
  provider text not null check (provider ~ '^[a-z][a-z0-9_.-]{0,49}$'),
  account_id text not null check (account_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  livemode boolean not null,
  operation_kind text not null check (operation_kind in ('refund','dispute')),
  operation_id text not null check (operation_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  status text not null default 'pending' check (status in ('pending','leased','complete','attention')),
  terminal boolean not null default false,
  collection_complete boolean not null default false,
  next_attempt_at timestamptz not null,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  lease_token uuid,
  lease_generation integer not null default 0 check (lease_generation >= 0),
  lease_expires_at timestamptz,
  safe_code text not null check (safe_code ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  proof jsonb not null check (jsonb_typeof(proof) = 'object' and pg_column_size(proof) <= 8192),
  proof_digest bytea not null check (octet_length(proof_digest) = 32),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (provider, account_id, livemode, operation_kind, operation_id, kind),
  check ((status = 'leased') = (lease_token is not null and lease_expires_at is not null)),
  check (status <> 'complete' or (terminal and collection_complete))
);
create index finance_capture_followups_due_idx
  on finance.capture_followups(status, next_attempt_at, id);

-- New finance tables have no direct application policies or table grants.
alter table finance.capture_configuration enable row level security;
alter table finance.capture_configuration force row level security;
alter table finance.capture_sources enable row level security;
alter table finance.capture_sources force row level security;
alter table finance.capture_jobs enable row level security;
alter table finance.capture_jobs force row level security;
alter table finance.capture_required_domain_stages enable row level security;
alter table finance.capture_required_domain_stages force row level security;
alter table finance.webhook_receipts enable row level security;
alter table finance.webhook_receipts force row level security;
alter table finance.webhook_attempts enable row level security;
alter table finance.webhook_attempts force row level security;
alter table finance.economic_operations enable row level security;
alter table finance.economic_operations force row level security;
alter table finance.cash_movement_registry enable row level security;
alter table finance.cash_movement_registry force row level security;
alter table finance.capture_operation_links enable row level security;
alter table finance.capture_operation_links force row level security;
alter table finance.capture_observations enable row level security;
alter table finance.capture_observations force row level security;
alter table finance.capture_stage_results enable row level security;
alter table finance.capture_stage_results force row level security;
alter table finance.capture_stage_exceptions enable row level security;
alter table finance.capture_stage_exceptions force row level security;
alter table finance.capture_attention_items enable row level security;
alter table finance.capture_attention_items force row level security;
alter table finance.capture_followups enable row level security;
alter table finance.capture_followups force row level security;

revoke all privileges on table
  finance.capture_configuration,
  finance.capture_sources,
  finance.capture_jobs,
  finance.capture_required_domain_stages,
  finance.webhook_receipts,
  finance.webhook_attempts,
  finance.economic_operations,
  finance.cash_movement_registry,
  finance.capture_operation_links,
  finance.capture_observations,
  finance.capture_stage_results,
  finance.capture_stage_exceptions,
  finance.capture_attention_items,
  finance.capture_followups
from public, anon, authenticated, service_role;

create function finance.capture_reject_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Finance capture evidence is append-only' using errcode = '55000';
end;
$$;

create trigger capture_sources_append_only before update or delete on finance.capture_sources
for each row execute function finance.capture_reject_mutation();
create trigger capture_required_domain_stages_append_only before update or delete on finance.capture_required_domain_stages
for each row execute function finance.capture_reject_mutation();
create trigger webhook_attempts_append_only before update or delete on finance.webhook_attempts
for each row execute function finance.capture_reject_mutation();
create trigger economic_operations_append_only before update or delete on finance.economic_operations
for each row execute function finance.capture_reject_mutation();
create trigger capture_operation_links_append_only before update or delete on finance.capture_operation_links
for each row execute function finance.capture_reject_mutation();
create trigger capture_observations_append_only before update or delete on finance.capture_observations
for each row execute function finance.capture_reject_mutation();
create trigger capture_stage_results_append_only before update or delete on finance.capture_stage_results
for each row execute function finance.capture_reject_mutation();
create trigger capture_stage_exceptions_append_only before update or delete on finance.capture_stage_exceptions
for each row execute function finance.capture_reject_mutation();
create trigger capture_attention_items_append_only before update or delete on finance.capture_attention_items
for each row execute function finance.capture_reject_mutation();
create trigger cash_movement_registry_append_only before update or delete on finance.cash_movement_registry
for each row execute function finance.capture_reject_mutation();

create function finance.capture_reject_truncate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Finance capture evidence cannot be truncated' using errcode = '55000';
end;
$$;

create trigger capture_sources_no_truncate before truncate on finance.capture_sources
for each statement execute function finance.capture_reject_truncate();
create trigger capture_attempts_no_truncate before truncate on finance.webhook_attempts
for each statement execute function finance.capture_reject_truncate();
create trigger capture_operations_no_truncate before truncate on finance.economic_operations
for each statement execute function finance.capture_reject_truncate();
create trigger capture_cash_registry_no_truncate before truncate on finance.cash_movement_registry
for each statement execute function finance.capture_reject_truncate();
create trigger capture_links_no_truncate before truncate on finance.capture_operation_links
for each statement execute function finance.capture_reject_truncate();
create trigger capture_observations_no_truncate before truncate on finance.capture_observations
for each statement execute function finance.capture_reject_truncate();
create trigger capture_stage_results_no_truncate before truncate on finance.capture_stage_results
for each statement execute function finance.capture_reject_truncate();

create function finance.capture_validate_source_facts(p_facts jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_value jsonb;
  v_text text;
  v_integer bigint;
  v_allowed constant text[] := array[
    'account_id','affiliate_id','amount_cents','apparel_order_id','application_fee_id','attempt_id','available_at',
    'base_cents','book_account_id','commission_count','commission_id','commission_kind','connected_account_id',
    'created_at','currency_code','decision_code','delivery_account_id','event_created_at','event_id','event_type','exception_code','provider',
    'exception_count','exception_digest','finished_at','idempotency_key','livemode',
    'last_safe_error_code','member_id','merchant_account_id','net_amount_cents','object_id',
    'object_kind','order_id','paid_at','payment_reference','platform_fee_cents','payout_id',
    'program_id','purchase_id','rate_digest','rate_length','rate_text','refund_marker_at',
    'refunded_at','replayable','shipping_cents','source_digest','source_id','status',
    'stripe_balance_transaction_id','stripe_charge_id','stripe_checkout_session_id',
    'stripe_event_id','stripe_invoice_id','stripe_payment_intent_id','stripe_refund_id',
    'stripe_session_id','stripe_transfer_id','transfer_group','updated_at'
  ];
  v_amount_keys constant text[] := array[
    'amount_cents','base_cents','net_amount_cents','platform_fee_cents','shipping_cents'
  ];
  v_count_keys constant text[] := array['commission_count','exception_count'];
  v_time_keys constant text[] := array[
    'available_at','created_at','event_created_at','finished_at','paid_at','refund_marker_at','refunded_at','updated_at'
  ];
  v_id_keys constant text[] := array[
    'account_id','affiliate_id','apparel_order_id','application_fee_id','attempt_id','book_account_id','commission_id',
    'connected_account_id','delivery_account_id','event_id','idempotency_key','member_id','merchant_account_id',
    'object_id','order_id','payment_reference','payout_id','program_id','provider','purchase_id',
    'source_id','stripe_balance_transaction_id','stripe_charge_id','stripe_checkout_session_id',
    'stripe_event_id','stripe_invoice_id','stripe_payment_intent_id','stripe_refund_id',
    'stripe_session_id','stripe_transfer_id','transfer_group'
  ];
begin
  if p_facts is null or jsonb_typeof(p_facts) is distinct from 'object'
    or pg_column_size(p_facts) > 32768
    or (case when jsonb_typeof(p_facts)='object'
      then (select count(*) from jsonb_object_keys(p_facts)) else 101 end) > 100 then
    return false;
  end if;
  for v_key, v_value in select key, value from jsonb_each(p_facts) loop
    if not (v_key = any(v_allowed)) then
      return false;
    end if;
    if jsonb_typeof(v_value) in ('object','array') then
      return false;
    end if;
    if jsonb_typeof(v_value) = 'null' then
      continue;
    end if;
    v_text := v_value #>> '{}';
    if v_key = any(v_amount_keys) then
      if jsonb_typeof(v_value) is distinct from 'string'
        or v_text !~ '^(0|-?[1-9][0-9]{0,18})$' then return false; end if;
      begin v_integer := v_text::bigint; exception when others then return false; end;
    elsif v_key = any(v_count_keys) then
      if jsonb_typeof(v_value) is distinct from 'number'
        or v_text !~ '^(0|[1-9][0-9]{0,8})$' then return false; end if;
    elsif v_key = 'livemode' or v_key = 'replayable' then
      if jsonb_typeof(v_value) is distinct from 'boolean' then return false; end if;
    elsif v_key = 'provider' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_text is distinct from 'stripe' then return false; end if;
    elsif v_key = 'application_fee_id' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_text !~ '^fee_[A-Za-z0-9]{1,120}$' then return false; end if;
    elsif v_key = 'currency_code' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_text !~ '^[A-Z]{3}$' then return false; end if;
    elsif v_key = 'rate_text' then
      if jsonb_typeof(v_value) is distinct from 'string'
        or not (
          v_text ~ '^(100(\.0{1,2})?|[0-9]{1,2}(\.[0-9]{1,2})?)%$'
          or v_text ~ '^\$(0|[1-9][0-9]{0,2}(,[0-9]{3})*)\.[0-9]{2} flat$'
        ) then return false; end if;
    elsif v_key in ('rate_digest','exception_digest','source_digest') then
      if jsonb_typeof(v_value) is distinct from 'string' or v_text !~ '^[a-f0-9]{64}$' then return false; end if;
    elsif v_key = 'rate_length' then
      if jsonb_typeof(v_value) is distinct from 'number' or v_text !~ '^(0|[1-9][0-9]{0,3})$'
        or v_text::integer > 4096 then return false; end if;
    elsif v_key = any(v_time_keys) then
      if jsonb_typeof(v_value) is distinct from 'string'
        or v_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then return false; end if;
      begin perform v_text::timestamptz; exception when others then return false; end;
    elsif v_key = any(v_id_keys) then
      if jsonb_typeof(v_value) is distinct from 'string' or v_text !~ '^[A-Za-z0-9_.:/-]{1,200}$' then return false; end if;
    elsif v_key = 'commission_kind' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_text not in ('sale','signup') then return false; end if;
    elsif v_key in ('status','decision_code','exception_code','last_safe_error_code',
        'event_type','object_kind','change_kind') then
      if jsonb_typeof(v_value) is distinct from 'string' or v_text !~ '^[A-Za-z0-9_.:-]{1,120}$' then return false; end if;
    elsif jsonb_typeof(v_value) is distinct from 'string' or char_length(v_text) > 200 then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

create function finance.capture_source_money_conflict(p_kind text, p_old jsonb, p_new jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_keys text[];
  v_old jsonb;
  v_new jsonb;
begin
  v_keys := case p_kind
    when 'purchase' then array['amount_cents','currency_code','platform_fee_cents','shipping_cents']
    when 'program_payment' then array['amount_cents','currency_code']
    when 'commission' then array['amount_cents','base_cents','currency_code']
    when 'affiliate_payout' then array['amount_cents','currency_code']
    when 'affiliate_payout_attempt' then array['amount_cents','currency_code']
    when 'apparel_order' then array['amount_cents','currency_code']
    else array[]::text[]
  end;
  foreach v_key in array v_keys loop
    v_old := p_old->v_key;
    v_new := p_new->v_key;
    -- Unknown-to-known enrichment is evidence, not a conflict. Only two
    -- different known immutable money facts create a conflict observation.
    if v_old is not null and jsonb_typeof(v_old) <> 'null'
      and v_new is not null and jsonb_typeof(v_new) <> 'null'
      and v_old is distinct from v_new then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

create function finance.capture_source_money_fingerprint(p_kind text, p_facts jsonb)
returns bytea
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_keys text[];
  v_core jsonb;
begin
  v_keys := case p_kind
    when 'purchase' then array['amount_cents','currency_code','platform_fee_cents','shipping_cents']
    when 'program_payment' then array['amount_cents','currency_code']
    when 'commission' then array['amount_cents','base_cents','currency_code']
    when 'affiliate_payout' then array['amount_cents','currency_code']
    when 'affiliate_payout_attempt' then array['amount_cents','currency_code']
    when 'apparel_order' then array['amount_cents','currency_code']
    else array[]::text[]
  end;
  select coalesce(jsonb_object_agg(key, p_facts->key order by key), '{}'::jsonb)
    into v_core from unnest(v_keys) as keys(key)
    where p_facts ? key and jsonb_typeof(p_facts->key) <> 'null';
  if v_core = '{}'::jsonb then return null; end if;
  return extensions.digest(convert_to(v_core::text, 'UTF8'), 'sha256');
end;
$$;

create function finance.guard_capture_configuration()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Finance capture configuration cannot be deleted' using errcode = '55000';
  end if;
  if session_user is distinct from 'postgres' or auth.role() is not null then
    raise exception 'Finance capture configuration is operator-only' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.active and (
    not new.active
    or row(new.provider,new.account_id,new.livemode,new.forward_after)
      is distinct from row(old.provider,old.account_id,old.livemode,old.forward_after)
  ) then
    raise exception 'Finance capture scope and cutover are immutable after activation' using errcode = '55000';
  end if;
  if new.active and not new.processing_enabled and not old.active then
    raise exception 'Initial capture activation must enable processing' using errcode = '22023';
  end if;
  new.changed_at := clock_timestamp();
  return new;
end;
$$;
create trigger finance_capture_configuration_guard
before update or delete on finance.capture_configuration
for each row execute function finance.guard_capture_configuration();

create function finance.guard_capture_job_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if row(new.id,new.capture_source_id,new.kind,new.followup_id,new.blocking,new.attention_cursor,new.created_at)
      is distinct from row(old.id,old.capture_source_id,old.kind,old.followup_id,old.blocking,old.attention_cursor,old.created_at)
    or new.lease_generation < old.lease_generation
    or (old.status = 'complete' and new.status <> 'complete') then
    raise exception 'Finance capture job identity or completed state is immutable' using errcode = '55000';
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
create trigger finance_capture_job_guard before update or delete on finance.capture_jobs
for each row execute function finance.guard_capture_job_update();

create function finance.guard_webhook_receipt_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or row(new.id,new.provider,new.book_account_id,new.delivery_account_id,new.livemode,
      new.event_id,new.event_type,new.event_created_at,new.object_id,new.object_kind,new.application_fee_id,new.body_digest,
      new.capture_source_id,new.job_id,new.first_received_at)
      is distinct from row(old.id,old.provider,old.book_account_id,old.delivery_account_id,old.livemode,
      old.event_id,old.event_type,old.event_created_at,old.object_id,old.object_kind,old.application_fee_id,old.body_digest,
      old.capture_source_id,old.job_id,old.first_received_at)
    or new.lease_generation < old.lease_generation
    or (old.status = 'complete' and new.status <> 'complete') then
    raise exception 'Finance webhook receipt identity or completion is immutable' using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger finance_webhook_receipt_guard before update or delete on finance.webhook_receipts
for each row execute function finance.guard_webhook_receipt_update();

create function finance.guard_capture_followup_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or row(new.id,new.parent_job_id,new.parent_receipt_id,new.capture_source_id,
      new.followup_id,new.kind,new.provider,new.account_id,new.livemode,new.operation_kind,new.operation_id,new.created_at)
      is distinct from row(old.id,old.parent_job_id,old.parent_receipt_id,old.capture_source_id,
      old.followup_id,old.kind,old.provider,old.account_id,old.livemode,old.operation_kind,old.operation_id,old.created_at)
    or new.lease_generation < old.lease_generation
    or (old.status = 'complete' and new.status <> 'complete') then
    raise exception 'Finance followup identity or completed state is immutable' using errcode = '55000';
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
create trigger finance_capture_followup_guard before update or delete on finance.capture_followups
for each row execute function finance.guard_capture_followup_update();

create function finance.finance_capture_operator_set(
  p_active boolean,
  p_processing_enabled boolean,
  p_provider text,
  p_account_id text,
  p_livemode boolean,
  p_forward_after timestamptz,
  p_deployment_revision text,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_old finance.capture_configuration%rowtype;
  v_new finance.capture_configuration%rowtype;
begin
  if session_user is distinct from 'postgres' or auth.role() is not null then
    raise exception 'Finance capture control requires a postgres operator session' using errcode = '42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 8 and 500
    or p_reason !~ '^[A-Za-z0-9_.:/ -]+$' then
    raise exception 'A bounded operator approval or incident reference is required' using errcode = '22023';
  end if;
  if p_active is null or p_processing_enabled is null or p_processing_enabled and not p_active
    or (p_active and (p_provider is distinct from 'stripe'
      or p_account_id is null or p_account_id !~ '^[A-Za-z0-9_.:/-]{1,200}$'
      or p_livemode is null or p_forward_after is null
      or p_deployment_revision is null or p_deployment_revision !~ '^[A-Za-z0-9_.:/-]{1,120}$')) then
    raise exception 'Invalid finance capture configuration' using errcode = '22023';
  end if;
  select * into v_old from finance.capture_configuration where singleton for update;
  if v_old.active and (not p_active or row(p_provider,p_account_id,p_livemode,p_forward_after)
      is distinct from row(v_old.provider,v_old.account_id,v_old.livemode,v_old.forward_after)) then
    raise exception 'Finance capture scope and cutover cannot be retargeted after activation' using errcode = '55000';
  end if;
  if not v_old.active and p_active and not p_processing_enabled then
    raise exception 'First activation must enable processing' using errcode = '22023';
  end if;
  update finance.capture_configuration set
    active = p_active,
    processing_enabled = p_processing_enabled,
    provider = case when v_old.active then v_old.provider else p_provider end,
    account_id = case when v_old.active then v_old.account_id else p_account_id end,
    livemode = case when v_old.active then v_old.livemode else p_livemode end,
    forward_after = case when v_old.active then v_old.forward_after else p_forward_after end,
    deployment_revision = p_deployment_revision
  where singleton returning * into v_new;
  perform finance.append_audit(
    'capture.configuration.changed','capture_configuration','singleton',
    jsonb_build_object('active',v_old.active,'processing_enabled',v_old.processing_enabled,
      'provider',v_old.provider,'account_id',v_old.account_id,'livemode',v_old.livemode,
      'forward_after',v_old.forward_after,'deployment_revision',v_old.deployment_revision),
    jsonb_build_object('active',v_new.active,'processing_enabled',v_new.processing_enabled,
      'provider',v_new.provider,'account_id',v_new.account_id,'livemode',v_new.livemode,
      'forward_after',v_new.forward_after,'deployment_revision',v_new.deployment_revision),
    btrim(p_reason)
  );
  return jsonb_build_object('active',v_new.active,'processing_enabled',v_new.processing_enabled,
    'provider',v_new.provider,'account_id',v_new.account_id,'livemode',v_new.livemode,
    'forward_after',v_new.forward_after,'deployment_revision',v_new.deployment_revision);
end;
$$;

create function finance.enqueue_capture_source(
  p_source_kind text,
  p_source_id text,
  p_change_kind text,
  p_occurred_at timestamptz,
  p_facts jsonb
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_active boolean;
  v_source_id uuid;
  v_job_id uuid;
  v_facts_digest bytea;
  v_money_fingerprint bytea;
  v_source_key_digest bytea;
  v_previous_facts jsonb;
  v_conflict boolean := false;
  v_observation_digest bytea;
begin
  select active into v_active from finance.capture_configuration where singleton;
  if not coalesce(v_active,false) then return null; end if;
  if p_source_kind is null or p_change_kind is null
    or p_source_kind not in ('purchase','program_payment','program_hold','commission','affiliate_payout',
      'affiliate_payout_attempt','affiliate_payout_claim','apparel_order','webhook_event')
    or p_source_id is null or p_source_id !~ '^[A-Za-z0-9_.:/-]{1,200}$'
    or p_change_kind not in (
      'purchase_paid','purchase_refunded','purchase_deleted','program_payment_recorded','program_payment_deleted',
      'program_hold_placed','program_hold_released','program_hold_deleted','commission_created',
      'commission_status_changed','commission_paid','commission_voided','commission_deleted',
      'affiliate_payout_paid','affiliate_payout_deleted','payout_attempt_started','payout_attempt_completed',
      'payout_attempt_released','payout_attempt_transfer_recorded','payout_attempt_status_changed',
      'payout_attempt_deleted','payout_claim_added','payout_claim_removed','payout_claim_exception',
      'apparel_order_paid','apparel_order_status_changed','apparel_order_deleted','webhook_received'
    ) or not finance.capture_validate_source_facts(p_facts) then
    raise exception 'Invalid allowlisted finance capture source candidate' using errcode = '22023';
  end if;
  v_facts_digest := extensions.digest(convert_to(p_facts::text,'UTF8'),'sha256');
  v_money_fingerprint := finance.capture_source_money_fingerprint(p_source_kind,p_facts);
  v_source_key_digest := extensions.digest(convert_to(jsonb_build_object(
    'source_kind',p_source_kind,'source_reference',p_source_id,'change_kind',p_change_kind,
    'occurred_epoch',case when p_occurred_at is null then null else (extract(epoch from p_occurred_at)::numeric(20,6))::text end,
    'facts_digest',encode(v_facts_digest,'hex')
  )::text,'UTF8'),'sha256');

  insert into finance.capture_sources(source_kind,source_reference,change_kind,occurred_at,
      facts,facts_digest,money_fingerprint,source_key_digest)
  values (p_source_kind,p_source_id,p_change_kind,p_occurred_at,p_facts,v_facts_digest,
      v_money_fingerprint,v_source_key_digest)
  on conflict (source_key_digest) do nothing
  returning id into v_source_id;
  if v_source_id is null then
    select id into v_source_id from finance.capture_sources where source_key_digest = v_source_key_digest;
    return v_source_id;
  end if;

  for v_previous_facts in
    select facts from finance.capture_sources
    where id <> v_source_id and source_kind = p_source_kind and source_reference = p_source_id
  loop
    if finance.capture_source_money_conflict(p_source_kind,v_previous_facts,p_facts) then
      v_conflict := true;
      exit;
    end if;
  end loop;

  insert into finance.capture_jobs(capture_source_id,kind,status,safe_code)
  values (v_source_id,p_source_kind,case when v_conflict then 'attention' else 'pending' end,
      case when v_conflict then 'source_money_conflict' else null end)
  on conflict (capture_source_id) where followup_id is null do update
    set capture_source_id = excluded.capture_source_id
  returning id into v_job_id;

  if p_source_kind = 'purchase' and p_change_kind = 'purchase_paid' then
    insert into finance.capture_required_domain_stages(source_kind,source_reference,stage,first_capture_source_id)
    values ('purchase',p_source_id,'commission.create',v_source_id) on conflict do nothing;
  elsif p_source_kind = 'purchase' and p_change_kind = 'purchase_refunded' then
    insert into finance.capture_required_domain_stages(source_kind,source_reference,stage,first_capture_source_id)
    values ('purchase',p_source_id,'refund.record',v_source_id),
      ('purchase',p_source_id,'commission.void',v_source_id) on conflict do nothing;
  end if;

  if v_conflict then
    v_observation_digest := extensions.digest(convert_to(jsonb_build_object(
      'source_kind',p_source_kind,'source_reference',p_source_id,'new_digest',encode(v_facts_digest,'hex')
    )::text,'UTF8'),'sha256');
    insert into finance.capture_observations(
      capture_source_id,job_id,observation_id,kind,facts,facts_digest,safe_code
    ) values (
      v_source_id,v_job_id,'source-conflict-'||encode(v_observation_digest,'hex'),
      'source_money_conflict',jsonb_build_object('source_kind',p_source_kind,
        'source_reference',p_source_id,'facts_digest',encode(v_facts_digest,'hex')),
      v_observation_digest,'source_money_conflict'
    ) on conflict (observation_id,facts_digest) do nothing;
    insert into finance.capture_attention_items(
      capture_source_id,job_id,source_kind,source_reference,status,safe_code
    ) values (v_source_id,v_job_id,p_source_kind,p_source_id,'conflict','source_money_conflict');
  end if;

  perform finance.append_audit(
    'capture.source.enqueued','capture_source',v_source_id::text,'{}'::jsonb,
    jsonb_build_object('source_kind',p_source_kind,'change_kind',p_change_kind,
      'facts_digest',encode(v_facts_digest,'hex'),'facts_bytes',octet_length(convert_to(p_facts::text,'UTF8')),
      'occurred_at_known',p_occurred_at is not null,'money_conflict',v_conflict),
    null
  );
  return v_source_id;
end;
$$;

create function finance.capture_require_service_role()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Finance capture requires service_role' using errcode = '42501';
  end if;
end;
$$;

create function public.finance_capture_get_configuration()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v finance.capture_configuration%rowtype;
begin
  perform finance.capture_require_service_role();
  select * into strict v from finance.capture_configuration where singleton;
  return jsonb_build_object(
    'active',v.active,'processing_enabled',v.processing_enabled,'provider',v.provider,
    'account_id',v.account_id,'livemode',v.livemode,'forward_after',v.forward_after,
    'deployment_revision',v.deployment_revision
  );
end;
$$;

create function public.finance_capture_note_domain_result(
  p_source_kind text,
  p_source_id text,
  p_stage text,
  p_outcome text,
  p_safe_code text,
  p_evidence jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_active boolean;
  v_source finance.capture_sources%rowtype;
  v_job finance.capture_jobs%rowtype;
  v_stage_id uuid;
  v_new_stage boolean := false;
  v_exception_id uuid;
  v_evidence jsonb := coalesce(p_evidence,'{}'::jsonb);
  v_code_allowed boolean := false;
  v_key text;
  v_value jsonb;
  v_text text;
  v_digest bytea;
begin
  perform finance.capture_require_service_role();
  if p_source_kind is distinct from 'purchase' or p_source_id is null
    or p_source_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    or p_stage not in ('commission.create','commission.void','refund.record')
    or p_outcome not in ('recorded','ineligible','no_op','retryable_failure','needs_review')
    or p_safe_code is null or p_safe_code !~ '^[a-z][a-z0-9_.-]{0,79}$'
    or jsonb_typeof(v_evidence) is distinct from 'object' or pg_column_size(v_evidence) > 8192
    or (case when jsonb_typeof(v_evidence)='object'
      then (select count(*) from jsonb_object_keys(v_evidence)) else 6 end) > 5 then
    raise exception 'Invalid bounded finance domain result' using errcode = '22023';
  end if;

  v_code_allowed := case p_stage
    when 'commission.create' then
      (p_outcome = 'recorded' and p_safe_code = 'affiliate_commissions_recorded')
      or (p_outcome = 'ineligible' and p_safe_code = 'affiliate_purchase_ineligible')
      or (p_outcome = 'needs_review' and p_safe_code in (
        'affiliate_rule_provenance_gap','affiliate_eligibility_unresolved','affiliate_commission_rpc_unresolved'))
      or (p_outcome = 'no_op' and p_safe_code in (
        'affiliate_no_member_identity','affiliate_superseded_by_refund','affiliate_no_referral',
        'affiliate_signup_already_recorded','affiliate_commission_already_void','affiliate_no_commission_amount'))
    when 'commission.void' then
      (p_outcome = 'recorded' and p_safe_code = 'affiliate_commissions_voided')
      or (p_outcome = 'no_op' and p_safe_code = 'no_pending_commissions')
      or (p_outcome = 'retryable_failure' and p_safe_code = 'commission_void_retryable')
      or (p_outcome = 'needs_review' and p_safe_code = 'commission_void_refund_evidence_missing')
    when 'refund.record' then
      (p_outcome = 'recorded' and p_safe_code = 'refund_recorded')
      or (p_outcome = 'no_op' and p_safe_code = 'refund_already_recorded')
      or (p_outcome = 'retryable_failure' and p_safe_code = 'refund_update_retryable')
    else false end;
  if not v_code_allowed then
    raise exception 'Finance domain stage/outcome is not allowed' using errcode = '22023';
  end if;

  for v_key,v_value in select key,value from jsonb_each(v_evidence) loop
    if v_key not in ('related_source_id','provider_operation_id','rule_version','decision_code','replayable')
      or jsonb_typeof(v_value) in ('object','array') then
      raise exception 'Invalid finance domain evidence field' using errcode = '22023';
    end if;
    if jsonb_typeof(v_value) = 'null' then continue; end if;
    v_text := v_value #>> '{}';
    if v_key in ('related_source_id','provider_operation_id') then
      if jsonb_typeof(v_value) is distinct from 'string' or v_text !~ '^[A-Za-z0-9_.:/-]{1,200}$' then
        raise exception 'Invalid finance domain evidence ID' using errcode = '22023';
      end if;
    elsif v_key = 'rule_version' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_text !~ '^[A-Za-z0-9_.:/-]{1,120}$' then
        raise exception 'Invalid finance domain rule version' using errcode = '22023';
      end if;
    elsif v_key = 'decision_code' then
      if jsonb_typeof(v_value) is distinct from 'string'
        or v_text not in ('eligible','ineligible','missing_historical_inputs','not_applicable') then
        raise exception 'Invalid finance domain decision code' using errcode = '22023';
      end if;
    elsif v_key = 'replayable' and jsonb_typeof(v_value) is distinct from 'boolean' then
      raise exception 'Invalid finance domain replayability' using errcode = '22023';
    end if;
  end loop;
  if p_safe_code = 'affiliate_no_commission_amount'
    and (v_evidence->>'decision_code' is distinct from 'not_applicable'
      or v_evidence->'replayable' is distinct from 'false'::jsonb) then
    raise exception 'No-commission outcome requires nonreplayable not-applicable evidence' using errcode = '22023';
  end if;
  if p_safe_code = 'affiliate_no_referral'
    and v_evidence->>'decision_code' is distinct from 'not_applicable' then
    raise exception 'No-referral outcome requires not-applicable evidence' using errcode = '22023';
  end if;

  select active into v_active from finance.capture_configuration where singleton;
  if not coalesce(v_active,false) then return jsonb_build_object('status','inactive'); end if;
  select * into v_source from finance.capture_sources
    where source_kind = 'purchase' and source_reference = p_source_id
    order by observed_at desc,id desc limit 1;
  if not found or not exists (select 1 from finance.capture_required_domain_stages r
    where r.source_kind = 'purchase' and r.source_reference = p_source_id and r.stage = p_stage) then
    v_exception_id := finance.record_exception('capture.domain.needs_review',null,
      jsonb_build_object('code','22023','sqlstate','22023','path','stage','reason_code','domain_source_missing'));
    insert into finance.capture_attention_items(capture_source_id,source_kind,source_reference,status,safe_code,exception_id)
    values (v_source.id,'purchase',p_source_id,'needs_review','domain_source_missing',v_exception_id);
    return jsonb_build_object('status','failed','exception_id',v_exception_id,'safe_code','domain_source_missing');
  end if;
  select * into v_job from finance.capture_jobs
    where capture_source_id = v_source.id and followup_id is null limit 1;

  v_digest := extensions.digest(convert_to(v_evidence::text,'UTF8'),'sha256');
  insert into finance.capture_stage_results(
    target_kind,target_id,source_kind,source_reference,stage,outcome,safe_code,evidence,evidence_digest
  ) values (
    'domain_source',v_source.id,'purchase',p_source_id,p_stage,p_outcome,p_safe_code,v_evidence,v_digest
  ) on conflict do nothing returning id into v_stage_id;
  v_new_stage := v_stage_id is not null;
  if v_stage_id is null then
    select id into v_stage_id from finance.capture_stage_results
      where target_kind='domain_source' and target_id=v_source.id and stage=p_stage
        and outcome=p_outcome and evidence_digest=v_digest order by created_at desc,id desc limit 1;
  end if;
  if v_new_stage and p_outcome in ('needs_review','retryable_failure') then
    v_exception_id := finance.record_exception('capture.domain.'||p_outcome,null,
      jsonb_build_object('code',case when p_outcome='retryable_failure' then '40001' else '22023' end,
        'sqlstate',case when p_outcome='retryable_failure' then '40001' else '22023' end,
        'path','stage','reason_code',p_safe_code));
    insert into finance.capture_stage_exceptions(stage_result_id,exception_id)
      values (v_stage_id,v_exception_id) on conflict do nothing;
    insert into finance.capture_attention_items(
      capture_source_id,job_id,source_kind,source_reference,status,safe_code,exception_id
    ) values (
      v_source.id,v_job.id,'purchase',p_source_id,
      case when p_outcome='retryable_failure' then 'retryable_failure' else 'needs_review' end,
      p_safe_code,v_exception_id
    );
  end if;
  perform finance.append_audit('capture.domain.result','capture_source',v_source.id::text,'{}'::jsonb,
    jsonb_build_object('stage',p_stage,'outcome',p_outcome,'safe_code',p_safe_code,
      'evidence_digest',encode(v_digest,'hex'),'evidence_bytes',pg_column_size(v_evidence)),null);
  return jsonb_build_object('status','recorded','outcome',p_outcome);
end;
$$;

create function public.finance_capture_begin_webhook(p_event jsonb,p_digest text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cfg finance.capture_configuration%rowtype;
  v_receipt finance.webhook_receipts%rowtype;
  v_job finance.capture_jobs%rowtype;
  v_source_id uuid;
  v_receipt_id uuid;
  v_token uuid;
  v_generation integer;
  v_event_id text;
  v_event_type text;
  v_event_created timestamptz;
  v_delivery_account text;
  v_object_id text;
  v_object_kind text;
  v_application_fee_id text;
  v_livemode boolean;
  v_is_app_fee boolean := false;
  v_status text;
  v_safe_code text;
  v_exception_id uuid;
  v_source_reference text;
  v_facts jsonb;
begin
  perform finance.capture_require_service_role();
  if p_event is null or jsonb_typeof(p_event) is distinct from 'object'
    or p_event - array['id','type','created','account_id','livemode','object_id','object_kind','application_fee_id'] <> '{}'::jsonb
    or not (p_event ? 'application_fee_id')
    or jsonb_typeof(p_event->'id') is distinct from 'string'
    or p_event->>'id' !~ '^evt_[A-Za-z0-9]{1,120}$'
    or jsonb_typeof(p_event->'type') is distinct from 'string'
    or p_event->>'type' !~ '^[a-z][a-z0-9_.]{1,120}$'
    or jsonb_typeof(p_event->'created') is distinct from 'number'
    or p_event->>'created' !~ '^(0|[1-9][0-9]{0,15})$'
    or (p_event->>'created')::numeric > 4102444800
    or jsonb_typeof(p_event->'livemode') is distinct from 'boolean'
    or (p_event ? 'account_id' and jsonb_typeof(p_event->'account_id') not in ('string','null'))
    or (p_event ? 'object_id' and jsonb_typeof(p_event->'object_id') not in ('string','null'))
    or (p_event ? 'object_kind' and jsonb_typeof(p_event->'object_kind') not in ('string','null'))
    or jsonb_typeof(p_event->'application_fee_id') not in ('string','null')
    or (p_event->>'application_fee_id' is not null and p_event->>'application_fee_id' !~ '^fee_[A-Za-z0-9]{1,120}$')
    or (p_event->>'type'='application_fee.refund.updated' and
      (p_event->>'object_kind' is distinct from 'application_fee_refund' or p_event->>'application_fee_id' is null))
    or (p_event->>'type'<>'application_fee.refund.updated' and p_event->>'application_fee_id' is not null)
    or p_digest is null or p_digest !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid signed finance webhook descriptor' using errcode = '22023';
  end if;
  v_event_id := p_event->>'id';
  v_event_type := p_event->>'type';
  v_event_created := to_timestamp((p_event->>'created')::double precision);
  v_delivery_account := nullif(p_event->>'account_id','');
  v_object_id := nullif(p_event->>'object_id','');
  v_object_kind := nullif(p_event->>'object_kind','');
  v_application_fee_id := nullif(p_event->>'application_fee_id','');
  v_livemode := (p_event->>'livemode')::boolean;

  select * into strict v_cfg from finance.capture_configuration where singleton for share;
  if not v_cfg.active then
    insert into finance.webhook_attempts(receipt_id,body_digest,status,safe_code)
    select r.id,decode(p_digest,'hex'),'inactive','capture_inactive'
      from finance.webhook_receipts r where r.provider='stripe' and r.event_id=v_event_id
        and r.book_account_id=coalesce(v_cfg.account_id,'unconfigured') and r.livemode=v_livemode;
    return jsonb_build_object('status','inactive','receipt_id',null,'job_id',null,
      'lease_token',null,'lease_generation',null,'domain_outcome','pending','finance_outcome','pending');
  end if;
  if v_livemode is distinct from v_cfg.livemode then
    raise exception 'Signed finance webhook mode does not match configured scope' using errcode = '42501';
  end if;
  v_is_app_fee := (v_event_type='application_fee.created' and v_object_kind='application_fee')
    or (v_event_type='application_fee.refunded' and v_object_kind='application_fee')
    or (v_event_type='application_fee.refund.updated' and v_object_kind='application_fee_refund');
  if v_is_app_fee and v_event_type in ('application_fee.created','application_fee.refunded')
    and v_object_id !~ '^fee_[A-Za-z0-9]{1,120}$' then
    raise exception 'Signed application fee object ID is invalid' using errcode = '22023';
  end if;
  if v_delivery_account is not null and v_delivery_account is distinct from v_cfg.account_id and not v_is_app_fee then
    raise exception 'Foreign webhook delivery account is outside the pinned capture scope' using errcode = '42501';
  end if;
  if v_object_id is null or v_object_id !~ '^[A-Za-z0-9_.:/-]{1,200}$'
    or v_object_kind is null or v_object_kind !~ '^[a-z][a-z0-9_.-]{0,79}$' then
    raise exception 'Signed finance webhook object descriptor is incomplete' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'finance.capture.receipt:'||v_cfg.provider||':'||v_cfg.account_id||':'||v_livemode::text||':'||v_event_id,0));
  select * into v_receipt from finance.webhook_receipts r
    where r.provider=v_cfg.provider and r.book_account_id=v_cfg.account_id
      and r.livemode=v_livemode and r.event_id=v_event_id for update;

  if found then
    select * into strict v_job from finance.capture_jobs where id=v_receipt.job_id for update;
    if v_receipt.body_digest is distinct from decode(p_digest,'hex')
      or row(v_receipt.event_type,v_receipt.event_created_at,v_receipt.delivery_account_id,
        v_receipt.object_id,v_receipt.object_kind,v_receipt.application_fee_id)
        is distinct from row(v_event_type,v_event_created,v_delivery_account,v_object_id,v_object_kind,v_application_fee_id) then
      v_exception_id := finance.record_exception('capture.webhook.conflict',null,
        jsonb_build_object('code','23505','sqlstate','23505','path','event_id','reason_code','webhook_descriptor_conflict'));
      insert into finance.webhook_attempts(receipt_id,body_digest,status,safe_code)
        values(v_receipt.id,decode(p_digest,'hex'),'conflict','webhook_descriptor_conflict');
      insert into finance.capture_attention_items(capture_source_id,job_id,receipt_id,source_kind,
        source_reference,status,safe_code,exception_id)
      select v_receipt.capture_source_id,v_receipt.job_id,v_receipt.id,'webhook_event',s.source_reference,
        'conflict','webhook_descriptor_conflict',v_exception_id
        from finance.capture_sources s where s.id=v_receipt.capture_source_id;
      if v_receipt.status<>'complete' then
        update finance.webhook_receipts set status='conflict',safe_code='webhook_descriptor_conflict',
          lease_token=null,lease_expires_at=null where id=v_receipt.id;
        update finance.capture_jobs set status='attention',safe_code='webhook_descriptor_conflict',
          lease_token=null,lease_expires_at=null
          where id=v_job.id and status<>'complete';
      end if;
      return jsonb_build_object('status','conflict','receipt_id',v_receipt.id,'job_id',v_job.id,
        'lease_token',null,'lease_generation',null,'domain_outcome',v_receipt.domain_outcome,
        'finance_outcome',v_receipt.finance_outcome);
    end if;
    update finance.webhook_receipts set last_received_at=clock_timestamp() where id=v_receipt.id;
    if v_receipt.status='complete' then
      insert into finance.webhook_attempts(receipt_id,body_digest,status)
        values(v_receipt.id,decode(p_digest,'hex'),'duplicate');
      return jsonb_build_object('status','duplicate','receipt_id',v_receipt.id,'job_id',v_job.id,
        'lease_token',null,'lease_generation',null,'domain_outcome',v_receipt.domain_outcome,
        'finance_outcome',v_receipt.finance_outcome);
    end if;
    if v_receipt.status in ('attention','conflict','historical') or v_job.status in ('attention','failed') then
      insert into finance.webhook_attempts(receipt_id,body_digest,status,safe_code)
        values(v_receipt.id,decode(p_digest,'hex'),'conflict',coalesce(v_receipt.safe_code,v_job.safe_code,'capture_attention'));
      return jsonb_build_object('status','conflict','receipt_id',v_receipt.id,'job_id',v_job.id,
        'lease_token',null,'lease_generation',null,'domain_outcome',v_receipt.domain_outcome,
        'finance_outcome',coalesce(v_receipt.finance_outcome,v_job.capture_outcome,'pending'));
    end if;
    if (v_receipt.status='processing' and v_receipt.lease_expires_at>clock_timestamp())
      or (v_job.status='leased' and v_job.lease_expires_at>clock_timestamp()) then
      insert into finance.webhook_attempts(receipt_id,body_digest,status,safe_code)
        values(v_receipt.id,decode(p_digest,'hex'),'busy','capture_lease_busy');
      return jsonb_build_object('status','busy','receipt_id',v_receipt.id,'job_id',v_job.id,
        'lease_token',null,'lease_generation',null,'domain_outcome',v_receipt.domain_outcome,
        'finance_outcome',coalesce(v_receipt.finance_outcome,v_job.capture_outcome,'pending'));
    end if;
    v_token := gen_random_uuid();
    v_generation := greatest(v_receipt.lease_generation,v_job.lease_generation)+1;
    if v_cfg.processing_enabled and v_job.status <> 'complete' then
      update finance.capture_jobs set status='leased',attempt_count=attempt_count+1,
        lease_token=v_token,lease_generation=v_generation,lease_expires_at=clock_timestamp()+interval '2 minutes'
        where id=v_job.id;
    end if;
    update finance.webhook_receipts set status='processing',lease_token=v_token,
      lease_generation=v_generation,lease_expires_at=clock_timestamp()+interval '2 minutes',
      attempt_count=attempt_count+1,
      finance_outcome=case when finance_outcome='pending' then coalesce(v_job.capture_outcome,'pending') else finance_outcome end
      where id=v_receipt.id;
    insert into finance.webhook_attempts(receipt_id,body_digest,status,safe_code)
      values(v_receipt.id,decode(p_digest,'hex'),case when v_cfg.processing_enabled then 'claimed' else 'paused' end,
        case when v_cfg.processing_enabled then null else 'processing_paused' end);
    return jsonb_build_object('status',case when v_cfg.processing_enabled then 'claimed' else 'paused' end,
      'receipt_id',v_receipt.id,'job_id',v_job.id,'lease_token',v_token,'lease_generation',v_generation,
      'domain_outcome',v_receipt.domain_outcome,'finance_outcome',case when v_receipt.finance_outcome='pending'
        then coalesce(v_job.capture_outcome,'pending') else v_receipt.finance_outcome end);
  end if;

  v_source_reference := v_cfg.provider||':'||v_cfg.account_id||':'||case when v_livemode then 'live' else 'test' end||':'||v_event_id;
  v_facts := jsonb_build_object('provider',v_cfg.provider,'account_id',v_cfg.account_id,
    'delivery_account_id',v_delivery_account,'livemode',v_livemode,'event_id',v_event_id,
    'event_type',v_event_type,'event_created_at',to_char(v_event_created at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'object_id',v_object_id,'object_kind',v_object_kind,'application_fee_id',v_application_fee_id,
    'source_id',v_source_reference);
  v_source_id := finance.enqueue_capture_source('webhook_event',v_source_reference,'webhook_received',null,v_facts);
  if v_source_id is null then
    return jsonb_build_object('status','inactive','receipt_id',null,'job_id',null,
      'lease_token',null,'lease_generation',null,'domain_outcome','pending','finance_outcome','pending');
  end if;
  select * into strict v_job from finance.capture_jobs where capture_source_id=v_source_id and followup_id is null for update;
  v_receipt_id := gen_random_uuid();
  v_token := gen_random_uuid();
  v_generation := v_job.lease_generation+1;
  insert into finance.webhook_receipts(id,provider,book_account_id,delivery_account_id,livemode,event_id,
    event_type,event_created_at,object_id,object_kind,application_fee_id,body_digest,capture_source_id,job_id,status,
    lease_token,lease_generation,lease_expires_at,attempt_count)
  values(v_receipt_id,v_cfg.provider,v_cfg.account_id,v_delivery_account,v_livemode,v_event_id,
    v_event_type,v_event_created,v_object_id,v_object_kind,v_application_fee_id,decode(p_digest,'hex'),v_source_id,v_job.id,
    'processing',v_token,v_generation,clock_timestamp()+interval '2 minutes',1);
  if v_cfg.processing_enabled then
    update finance.capture_jobs set status='leased',attempt_count=attempt_count+1,lease_token=v_token,
      lease_generation=v_generation,lease_expires_at=clock_timestamp()+interval '2 minutes'
      where id=v_job.id;
  end if;
  insert into finance.webhook_attempts(receipt_id,body_digest,status,safe_code)
    values(v_receipt_id,decode(p_digest,'hex'),case when v_cfg.processing_enabled then 'claimed' else 'paused' end,
      case when v_cfg.processing_enabled then null else 'processing_paused' end);
  return jsonb_build_object('status',case when v_cfg.processing_enabled then 'claimed' else 'paused' end,
    'receipt_id',v_receipt_id,'job_id',v_job.id,'lease_token',v_token,'lease_generation',v_generation,
    'domain_outcome','pending','finance_outcome','pending');
end;
$$;

create function public.finance_capture_claim_jobs(p_limit integer default 25)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_candidate finance.capture_jobs%rowtype;
  v_job finance.capture_jobs%rowtype;
  v_source finance.capture_sources%rowtype;
  v_receipt finance.webhook_receipts%rowtype;
  v_followup finance.capture_followups%rowtype;
  v_receipt_id uuid;
  v_cfg finance.capture_configuration%rowtype;
  v_job_id uuid;
  v_token uuid;
  v_generation integer;
  v_claimed integer := 0;
  v_items jsonb := '[]'::jsonb;
  v_facts jsonb;
begin
  perform finance.capture_require_service_role();
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Finance capture page limit must be between 1 and 100' using errcode = '22023';
  end if;
  -- Serialize capture claim/lease/materialize operations before taking any
  -- job, receipt, followup, child-job, or cash-registry row/advisory lock.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finance.event_ingestion.v1',0));
  select * into strict v_cfg from finance.capture_configuration where singleton;
  if not v_cfg.active or not v_cfg.processing_enabled then return '[]'::jsonb; end if;
  for v_candidate in
    select j.* from finance.capture_jobs j
    where (j.status in ('pending','retryable') or (j.status='leased' and j.lease_expires_at<=clock_timestamp()))
      and j.next_attempt_at<=clock_timestamp()
      and (j.followup_id is null or j.blocking=false)
    order by j.next_attempt_at,j.attention_cursor
    limit least(400,p_limit*4)
  loop
    exit when v_claimed>=p_limit;
    v_job_id := v_candidate.id;
    v_receipt_id := null;
    select r.id into v_receipt_id from finance.webhook_receipts r where r.job_id=v_job_id;
    if found then
      -- For webhook jobs, lock the receipt first, matching begin/renew/fail/
      -- materialize/finish. Do not steal an active POST's dispatch checkpoint.
      select * into v_receipt from finance.webhook_receipts where id=v_receipt_id for update skip locked;
      if not found or v_receipt.status not in ('pending','processing')
        or (v_receipt.status='processing' and v_receipt.lease_expires_at>clock_timestamp())
        or v_receipt.next_attempt_at>clock_timestamp() then
        continue;
      end if;
    else
      v_receipt := null;
    end if;
    select * into v_job from finance.capture_jobs where id=v_job_id for update skip locked;
    if not found or not (v_job.status in ('pending','retryable')
        or (v_job.status='leased' and v_job.lease_expires_at<=clock_timestamp()))
      or v_job.next_attempt_at>clock_timestamp() then
      continue;
    end if;
    if v_job.followup_id is not null then
      select * into v_followup from finance.capture_followups where id=v_job.followup_id for update;
      if not found or v_followup.status='complete' then continue; end if;
    end if;
    v_token := gen_random_uuid();
    v_generation := case when v_receipt.id is null then v_job.lease_generation+1
      else greatest(v_job.lease_generation,v_receipt.lease_generation)+1 end;
    update finance.capture_jobs set status='leased',attempt_count=attempt_count+1,
      lease_token=v_token,lease_generation=v_generation,lease_expires_at=clock_timestamp()+interval '2 minutes'
      where id=v_job.id returning * into v_job;
    if v_receipt.id is not null then
      update finance.webhook_receipts set status='processing',attempt_count=attempt_count+1,
        lease_token=v_token,lease_generation=v_generation,lease_expires_at=clock_timestamp()+interval '2 minutes',
        finance_outcome=case when finance_outcome='pending' then coalesce(v_job.capture_outcome,'pending') else finance_outcome end
        where id=v_receipt.id returning * into v_receipt;
      insert into finance.webhook_attempts(receipt_id,body_digest,status,safe_code)
        values(v_receipt.id,v_receipt.body_digest,'claimed',null);
    end if;
    select * into strict v_source from finance.capture_sources where id=v_job.capture_source_id;
    if v_job.followup_id is not null then
      update finance.capture_followups set status='leased',attempt_count=attempt_count+1,
        lease_token=v_token,lease_generation=v_generation,lease_expires_at=clock_timestamp()+interval '2 minutes'
        where id=v_followup.id;
      v_facts := jsonb_build_object(
        'followup_id',v_followup.followup_id,'kind',v_followup.kind,'provider',v_followup.provider,
        'account_id',v_followup.account_id,'livemode',v_followup.livemode,
        'operation_kind',v_followup.operation_kind,'operation_id',v_followup.operation_id,
        'next_attempt_at',v_followup.next_attempt_at,'terminal',v_followup.terminal,
        'collection_complete',v_followup.collection_complete,'safe_code',v_followup.safe_code,
        'proof',v_followup.proof
      );
    else
      if v_receipt.id is null then select * into v_receipt from finance.webhook_receipts where job_id=v_job.id; end if;
      v_facts := jsonb_build_object(
        'source_kind',v_source.source_kind,'source_id',v_source.source_reference,
        'change_kind',v_source.change_kind,'occurred_at',v_source.occurred_at,
        'observed_at',v_source.observed_at,'adapter_version',v_source.adapter_version,
        'facts',v_source.facts,'required_domain_stages',coalesce((
          select jsonb_agg(r.stage order by r.stage) from finance.capture_required_domain_stages r
          where r.source_kind=v_source.source_kind and r.source_reference=v_source.source_reference
        ),'[]'::jsonb),'domain_stage_outcomes',coalesce((
          select jsonb_agg(jsonb_build_object('stage',r.stage,'outcome',latest.outcome,'safe_code',latest.safe_code)
            order by r.stage)
          from finance.capture_required_domain_stages r
          left join lateral (
            select sr.outcome,sr.safe_code from finance.capture_stage_results sr
            where sr.target_kind='domain_source' and sr.source_kind=r.source_kind
              and sr.source_reference=r.source_reference and sr.stage=r.stage
            order by sr.created_at desc,sr.id desc limit 1
          ) latest on true
          where r.source_kind=v_source.source_kind and r.source_reference=v_source.source_reference
        ),'[]'::jsonb),'money_conflict',exists(
          select 1 from finance.capture_observations o where o.capture_source_id=v_source.id
            and o.kind='source_money_conflict'
        ),'event',case when v_receipt.id is null then null else jsonb_build_object(
          'id',v_receipt.event_id,'type',v_receipt.event_type,
          'created',extract(epoch from v_receipt.event_created_at)::bigint,
          'account_id',v_receipt.delivery_account_id,'livemode',v_receipt.livemode,
          'object_id',v_receipt.object_id,'object_kind',v_receipt.object_kind,
          'application_fee_id',v_receipt.application_fee_id
        ) end,'receipt',case when v_receipt.id is null then null else jsonb_build_object(
          'receipt_id',v_receipt.id,'domain_outcome',v_receipt.domain_outcome,
          'finance_outcome',v_receipt.finance_outcome
        ) end
      );
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'job_id',v_job.id,'source_id',v_source.id,'receipt_id',v_receipt.id,'kind',v_job.kind,
      'lease_token',v_token,'lease_generation',v_generation,
      'facts',v_facts
    ));
    v_claimed := v_claimed+1;
  end loop;

  return v_items;
end;
$$;

create function public.finance_capture_claim_receipt_completions(p_limit integer default 25)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cfg finance.capture_configuration%rowtype;
  v_receipt finance.webhook_receipts%rowtype;
  v_job finance.capture_jobs%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_token uuid;
  v_generation integer;
begin
  perform finance.capture_require_service_role();
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Finance receipt completion page limit must be between 1 and 100' using errcode = '22023';
  end if;
  select * into strict v_cfg from finance.capture_configuration where singleton;
  if not v_cfg.active or not v_cfg.processing_enabled then return v_items; end if;

  for v_receipt in
    select r.*
    from finance.webhook_receipts r
    join finance.capture_jobs j on j.id=r.job_id
    where r.provider=v_cfg.provider and r.book_account_id=v_cfg.account_id
      and r.livemode=v_cfg.livemode
      and (r.status='pending' or (r.status='processing' and r.lease_expires_at<=clock_timestamp()))
      and r.next_attempt_at<=clock_timestamp()
      and r.domain_outcome in ('completed','no_op')
      and j.status='complete' and j.capture_outcome in ('ingested','zero_fact','no_movement')
      and exists(select 1 from finance.capture_stage_results d
        where d.target_kind='receipt' and d.target_id=r.id
          and d.stage='webhook.domain_dispatch' and d.outcome=r.domain_outcome)
      and exists(select 1 from finance.capture_stage_results c
        where c.target_kind='job' and c.target_id=j.id
          and c.stage='cash.materialize' and c.outcome=j.capture_outcome)
    order by r.next_attempt_at,r.first_received_at,r.id
    for update of r skip locked
    limit p_limit
  loop
    select * into strict v_job from finance.capture_jobs where id=v_receipt.job_id for share;
    v_token := gen_random_uuid();
    v_generation := v_receipt.lease_generation+1;
    update finance.webhook_receipts set status='processing',lease_token=v_token,
      lease_generation=v_generation,lease_expires_at=clock_timestamp()+interval '2 minutes',
      attempt_count=attempt_count+1,finance_outcome=v_job.capture_outcome,
      safe_code='webhook_receipt_completion_claimed'
      where id=v_receipt.id;
    insert into finance.webhook_attempts(receipt_id,body_digest,status,safe_code)
      values(v_receipt.id,v_receipt.body_digest,'claimed','webhook_receipt_completion_claimed');
    perform finance.append_audit('capture.webhook.completion_claimed','webhook_receipt',
      v_receipt.id::text,'{}'::jsonb,jsonb_build_object('job_id',v_job.id,
        'domain_outcome',v_receipt.domain_outcome,'finance_outcome',v_job.capture_outcome,
        'lease_generation',v_generation),null);
    v_items := v_items||jsonb_build_array(jsonb_build_object(
      'receipt_id',v_receipt.id,'job_id',v_job.id,'lease_token',v_token,
      'lease_generation',v_generation,'domain_outcome',v_receipt.domain_outcome,
      'finance_outcome',v_job.capture_outcome
    ));
  end loop;
  return v_items;
end;
$$;

create function public.finance_capture_renew(
  p_job_id uuid,p_lease_token uuid,p_lease_generation integer
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cfg finance.capture_configuration%rowtype;
  v_job finance.capture_jobs%rowtype;
  v_receipt finance.webhook_receipts%rowtype;
  v_followup finance.capture_followups%rowtype;
  v_receipt_id uuid;
  v_count integer;
begin
  perform finance.capture_require_service_role();
  if p_job_id is null or p_lease_token is null or p_lease_generation is null or p_lease_generation<1 then
    raise exception 'Invalid finance capture lease' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finance.event_ingestion.v1',0));
  select * into strict v_cfg from finance.capture_configuration where singleton;
  if not v_cfg.active or not v_cfg.processing_enabled then return false; end if;
  select id into v_receipt_id from finance.webhook_receipts where job_id=p_job_id;
  if found then
    select * into v_receipt from finance.webhook_receipts where id=v_receipt_id for update;
    if not found then return false; end if;
  end if;
  select * into v_job from finance.capture_jobs where id=p_job_id for update;
  if not found then return false; end if;
  if v_receipt_id is not null and v_receipt.job_id is distinct from v_job.id then return false; end if;
  if v_job.status='leased' and v_job.lease_token=p_lease_token
    and v_job.lease_generation=p_lease_generation and v_job.lease_expires_at>clock_timestamp()
    and v_cfg.processing_enabled then
    if v_receipt_id is not null and (v_receipt.status<>'processing'
      or v_receipt.lease_token is distinct from p_lease_token
      or v_receipt.lease_generation is distinct from p_lease_generation
      or v_receipt.lease_expires_at<=clock_timestamp()) then return false; end if;
    if v_job.followup_id is not null then
      select * into v_followup from finance.capture_followups where id=v_job.followup_id for update;
      if not found or v_followup.status<>'leased' or v_followup.lease_token is distinct from p_lease_token
        or v_followup.lease_generation is distinct from p_lease_generation
        or v_followup.lease_expires_at<=clock_timestamp() then return false; end if;
      update finance.capture_followups set lease_expires_at=clock_timestamp()+interval '2 minutes'
        where id=v_followup.id;
    end if;
    update finance.capture_jobs set lease_expires_at=clock_timestamp()+interval '2 minutes'
      where id=v_job.id;
    if v_receipt_id is not null then
      update finance.webhook_receipts set lease_expires_at=clock_timestamp()+interval '2 minutes'
        where id=v_receipt.id;
    end if;
    return true;
  end if;
  if v_job.status='complete' and v_receipt_id is not null
    and v_receipt.status='processing' and v_receipt.lease_token=p_lease_token
    and v_receipt.lease_generation=p_lease_generation and v_receipt.lease_expires_at>clock_timestamp() then
    update finance.webhook_receipts set lease_expires_at=clock_timestamp()+interval '2 minutes'
      where id=v_receipt.id;
    get diagnostics v_count = row_count;
    return v_count=1;
  end if;
  return false;
end;
$$;

create function public.finance_capture_fail(
  p_target_id uuid,
  p_target_kind text,
  p_lease_token uuid,
  p_lease_generation integer,
  p_safe_code text,
  p_retryable boolean
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_job finance.capture_jobs%rowtype;
  v_receipt finance.webhook_receipts%rowtype;
  v_source finance.capture_sources%rowtype;
  v_receipt_id uuid;
  v_count integer;
  v_status text;
  v_exception_id uuid;
begin
  perform finance.capture_require_service_role();
  if p_target_id is null or p_target_kind not in ('job','receipt')
    or p_lease_token is null or p_lease_generation is null or p_lease_generation<1
    or p_safe_code is null or p_safe_code !~ '^[a-z][a-z0-9_.-]{0,79}$'
    or p_retryable is null then
    raise exception 'Invalid finance capture failure report' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finance.event_ingestion.v1',0));
  if p_target_kind='job' then
    select id into v_receipt_id from finance.webhook_receipts where job_id=p_target_id;
    if found then
      select * into v_receipt from finance.webhook_receipts where id=v_receipt_id for update;
      if not found then return false; end if;
    end if;
    select * into v_job from finance.capture_jobs where id=p_target_id for update;
    if not found or v_job.status<>'leased' or v_job.lease_token is distinct from p_lease_token
      or v_job.lease_generation is distinct from p_lease_generation
      or v_job.lease_expires_at<=clock_timestamp() then return false; end if;
    if v_receipt_id is not null and (v_receipt.job_id is distinct from v_job.id
      or v_receipt.status<>'processing' or v_receipt.lease_token is distinct from p_lease_token
      or v_receipt.lease_generation is distinct from p_lease_generation
      or v_receipt.lease_expires_at<=clock_timestamp()) then return false; end if;
    v_status := case when p_retryable then 'retryable' else 'failed' end;
    update finance.capture_jobs set status=v_status,safe_code=p_safe_code,
      next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,5*(2^least(attempt_count,9))::integer)),
      lease_token=null,lease_expires_at=null where id=v_job.id;
    if v_receipt_id is not null then
      update finance.webhook_receipts set status=case when p_retryable then 'pending' else 'attention' end,
        domain_outcome=case when domain_outcome in ('completed','no_op') then domain_outcome
          when p_retryable then 'retryable_failure' else 'needs_review' end,
        safe_code=p_safe_code,
        next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,5*(2^least(v_job.attempt_count,9))::integer)),
        lease_token=null,lease_expires_at=null where id=v_receipt.id;
      insert into finance.webhook_attempts(receipt_id,body_digest,status,safe_code)
        values(v_receipt.id,v_receipt.body_digest,case when p_retryable then 'stale' else 'failed' end,p_safe_code);
    end if;
    select * into strict v_source from finance.capture_sources where id=v_job.capture_source_id;
    if v_job.followup_id is not null then
      update finance.capture_followups set status=case when p_retryable then 'pending' else 'attention' end,
        safe_code=p_safe_code,next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,5*(2^least(v_job.attempt_count,9))::integer)),
        lease_token=null,lease_expires_at=null where id=v_job.followup_id and status='leased'
          and lease_token=p_lease_token and lease_generation=p_lease_generation;
    end if;
    if not p_retryable then
      v_exception_id := finance.record_exception('capture.job.failed',null,
        jsonb_build_object('code','40001','sqlstate','40001','path','job','reason_code',p_safe_code));
    end if;
    insert into finance.capture_attention_items(capture_source_id,job_id,receipt_id,source_kind,
      source_reference,status,safe_code,exception_id)
    values(v_source.id,v_job.id,v_receipt_id,
      v_source.source_kind,v_source.source_reference,case when p_retryable then 'retryable_failure' else 'failed' end,
      p_safe_code,v_exception_id);
    return true;
  end if;

  select * into v_receipt from finance.webhook_receipts where id=p_target_id for update;
  if not found or v_receipt.status<>'processing' or v_receipt.lease_token is distinct from p_lease_token
    or v_receipt.lease_generation is distinct from p_lease_generation
    or v_receipt.lease_expires_at<=clock_timestamp() then return false; end if;
  select * into v_job from finance.capture_jobs where id=v_receipt.job_id for update;
  if not found or (v_job.status='leased' and
      (v_job.lease_token is distinct from p_lease_token or v_job.lease_generation is distinct from p_lease_generation)) then
    return false;
  end if;
  v_status := case when p_retryable then 'pending' else 'attention' end;
  update finance.webhook_receipts set status=v_status,safe_code=p_safe_code,
    domain_outcome=case when domain_outcome in ('completed','no_op') then domain_outcome
      when p_retryable then 'retryable_failure' else 'needs_review' end,
    finance_outcome=case when finance_outcome in ('ingested','zero_fact','no_movement') then finance_outcome
      when p_retryable then 'retryable_failure' else 'needs_review' end,
    next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,5*(2^least(v_receipt.attempt_count,9))::integer)),
    lease_token=null,lease_expires_at=null where id=v_receipt.id;
  if v_job.status='leased' and v_job.lease_token=p_lease_token and v_job.lease_generation=p_lease_generation then
    update finance.capture_jobs set status=case when p_retryable then 'retryable' else 'failed' end,
      safe_code=p_safe_code,
      next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,5*(2^least(attempt_count,9))::integer)),
      lease_token=null,lease_expires_at=null where id=v_job.id;
  end if;
  insert into finance.webhook_attempts(receipt_id,body_digest,status,safe_code)
    values(v_receipt.id,v_receipt.body_digest,case when p_retryable then 'stale' else 'failed' end,p_safe_code);
  if not p_retryable then
    v_exception_id := finance.record_exception('capture.receipt.failed',null,
      jsonb_build_object('code','40001','sqlstate','40001','path','receipt','reason_code',p_safe_code));
    insert into finance.capture_attention_items(capture_source_id,job_id,receipt_id,source_kind,
      source_reference,status,safe_code,exception_id)
    select v_receipt.capture_source_id,v_receipt.job_id,v_receipt.id,s.source_kind,s.source_reference,
      'failed',p_safe_code,v_exception_id from finance.capture_sources s where s.id=v_receipt.capture_source_id;
  end if;
  return true;
end;
$$;

create function finance.capture_validate_proof(p_proof jsonb,p_max_items integer default 100)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_value jsonb;
  v_text text;
  v_item jsonb;
  v_allowed constant text[] := array[
    'account_id','amount_minor','application_fee_id','balance_transaction_id','charge_id',
    'collection_complete','collection_count','collection_kind','connected_account_id','connected_charge_id','currency_code','dispute_id',
    'event_count','followup_count','link_count','observation_count',
    'event_id','invoice_id','managed_payer_account_id','movement_ids','movement_ids_digest',
    'movement_ids_truncated','observed_at','originating_transaction_id','provider_object_id',
    'provider_object_kind','provider_status','refund_id','source_candidate','source_created_at_present',
    'status','stripe_checkout_session_id','stripe_invoice_id','stripe_payment_intent_id','stripe_transfer_id',
    'transfer_id','verified','verification_code'
  ];
begin
  if p_proof is null or jsonb_typeof(p_proof) is distinct from 'object'
    or pg_column_size(p_proof)>8192 or (case when jsonb_typeof(p_proof)='object'
      then (select count(*) from jsonb_object_keys(p_proof)) else 33 end)>32 then return false; end if;
  for v_key,v_value in select key,value from jsonb_each(p_proof) loop
    if not (v_key=any(v_allowed)) then return false; end if;
    if v_key='movement_ids' then
      if jsonb_typeof(v_value) is distinct from 'array' or jsonb_array_length(v_value)>p_max_items then return false; end if;
      for v_item in select value from jsonb_array_elements(v_value) as x(value) loop
        if jsonb_typeof(v_item) is distinct from 'string' or v_item#>>'{}' !~ '^[A-Za-z0-9_.:/-]{1,200}$' then return false; end if;
      end loop;
    elsif jsonb_typeof(v_value) in ('object','array') then return false;
    elsif jsonb_typeof(v_value)='null' then continue;
    elsif v_key='amount_minor' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^(0|-?[1-9][0-9]{0,18})$' then return false; end if;
      begin perform (v_value#>>'{}')::bigint; exception when others then return false; end;
    elsif v_key in ('collection_count','event_count','followup_count','link_count','observation_count') then
      if jsonb_typeof(v_value) is distinct from 'number' or v_value#>>'{}' !~ '^(0|[1-9][0-9]{0,8})$' then return false; end if;
    elsif v_key in ('collection_complete','verified','movement_ids_truncated') then
      if jsonb_typeof(v_value) is distinct from 'boolean' then return false; end if;
    elsif v_key in ('source_candidate','source_created_at_present') then
      if jsonb_typeof(v_value) is distinct from 'boolean' then return false; end if;
    elsif v_key in ('movement_ids_digest') then
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^[a-f0-9]{64}$' then return false; end if;
    elsif v_key='application_fee_id' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^fee_[A-Za-z0-9]{1,120}$' then return false; end if;
    elsif v_key='connected_account_id' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^acct_[A-Za-z0-9]{1,120}$' then return false; end if;
    elsif v_key='stripe_invoice_id' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^in_[A-Za-z0-9]{1,120}$' then return false; end if;
    elsif v_key='stripe_checkout_session_id' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^cs_[A-Za-z0-9_]{1,120}$' then return false; end if;
    elsif v_key='stripe_payment_intent_id' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^pi_[A-Za-z0-9_]{1,120}$' then return false; end if;
    elsif v_key='stripe_transfer_id' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^tr_[A-Za-z0-9]{1,120}$' then return false; end if;
    elsif v_key='managed_payer_account_id' then
      if jsonb_typeof(v_value) is distinct from 'string'
        or v_value#>>'{}' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' then return false; end if;
    elsif v_key='currency_code' then
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^[A-Z]{3}$' then return false; end if;
    elsif v_key='observed_at' then
      if jsonb_typeof(v_value) is distinct from 'string'
        or v_value#>>'{}' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then return false; end if;
      begin perform (v_value#>>'{}')::timestamptz; exception when others then return false; end;
    elsif v_key in ('provider_status','status','collection_kind','provider_object_kind','verification_code') then
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^[a-z][a-z0-9_.-]{0,79}$' then return false; end if;
    else
      if jsonb_typeof(v_value) is distinct from 'string' or v_value#>>'{}' !~ '^[A-Za-z0-9_.:/-]{1,200}$' then return false; end if;
    end if;
  end loop;
  return true;
end;
$$;

create function finance.capture_validate_result_proof(
  p_proof jsonb,p_events integer,p_observations integer,p_links integer,p_followups integer
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_proof) is distinct from 'object'
    or p_proof - array['event_count','observation_count','link_count','followup_count','collection_complete'] <> '{}'::jsonb
    or not (p_proof ?& array['event_count','observation_count','link_count','followup_count','collection_complete'])
    or jsonb_typeof(p_proof->'collection_complete') is distinct from 'boolean'
    or not finance.capture_validate_proof(p_proof,100) then return false; end if;
  if p_proof->>'event_count' !~ '^(0|[1-9][0-9]{0,8})$'
    or p_proof->>'observation_count' !~ '^(0|[1-9][0-9]{0,8})$'
    or p_proof->>'link_count' !~ '^(0|[1-9][0-9]{0,8})$'
    or p_proof->>'followup_count' !~ '^(0|[1-9][0-9]{0,8})$' then return false; end if;
  return (p_proof->>'event_count')::integer=p_events
    and (p_proof->>'observation_count')::integer=p_observations
    and (p_proof->>'link_count')::integer=p_links
    and (p_proof->>'followup_count')::integer=p_followups;
end;
$$;

create function finance.capture_validate_observation_proof(p_proof jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
    if p_proof is null or jsonb_typeof(p_proof) is distinct from 'object' then return false; end if;
    return p_proof - array['account_id','amount_minor','application_fee_id','balance_transaction_id','charge_id',
      'collection_count','collection_kind','connected_account_id','connected_charge_id','currency_code','dispute_id','event_id',
      'invoice_id','managed_payer_account_id','movement_ids','movement_ids_digest','movement_ids_truncated',
      'observed_at','originating_transaction_id','provider_object_id','provider_object_kind','provider_status',
      'refund_id','source_candidate','source_created_at_present','status','stripe_checkout_session_id',
      'stripe_invoice_id','stripe_payment_intent_id','stripe_transfer_id','transfer_id','verified','verification_code'] = '{}'::jsonb
    and finance.capture_validate_proof(p_proof,100);
end;
$$;

create function finance.capture_validate_followup_proof(p_proof jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_count integer;
  v_ids text[];
begin
  if p_proof is null or jsonb_typeof(p_proof) is distinct from 'object'
    or not (p_proof ?& array['provider_object_kind','provider_object_id','observed_at','provider_status',
      'collection_kind','collection_count','movement_ids','movement_ids_digest','movement_ids_truncated'])
    or p_proof - array['provider_object_kind','provider_object_id','observed_at','provider_status',
      'collection_kind','collection_count','movement_ids','movement_ids_digest','movement_ids_truncated'] <> '{}'::jsonb
    or not finance.capture_validate_proof(p_proof,20)
    or jsonb_typeof(p_proof->'provider_status') is distinct from 'string'
    or jsonb_typeof(p_proof->'provider_object_kind') is distinct from 'string'
    or jsonb_typeof(p_proof->'provider_object_id') is distinct from 'string'
    or jsonb_typeof(p_proof->'observed_at') is distinct from 'string'
    or jsonb_typeof(p_proof->'collection_kind') is distinct from 'string'
    or jsonb_typeof(p_proof->'collection_count') is distinct from 'number'
    or jsonb_typeof(p_proof->'movement_ids') is distinct from 'array'
    or jsonb_typeof(p_proof->'movement_ids_digest') is distinct from 'string'
    or jsonb_typeof(p_proof->'movement_ids_truncated') is distinct from 'boolean' then return false; end if;
  v_count := (p_proof->>'collection_count')::integer;
  select coalesce(array_agg(value#>>'{}' order by ordinality),'{}'::text[])
    into v_ids from jsonb_array_elements(p_proof->'movement_ids') with ordinality as ids(value,ordinality);
  if v_count<cardinality(v_ids)
    or (p_proof->>'movement_ids_truncated')::boolean is distinct from (v_count>cardinality(v_ids))
    or v_ids is distinct from coalesce((select array_agg(distinct ids.id order by ids.id)
        from unnest(v_ids) as ids(id)),'{}'::text[]) then
    return false;
  end if;
  if not (p_proof->>'movement_ids_truncated')::boolean
    and encode(extensions.digest(convert_to(array_to_string(v_ids,E'\n'),'UTF8'),'sha256'),'hex')
      is distinct from p_proof->>'movement_ids_digest' then return false; end if;
  return true;
end;
$$;

create function finance.capture_valid_timestamp(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare v_text text;
begin
  if p_value is null or jsonb_typeof(p_value)='null' then return true; end if;
  if jsonb_typeof(p_value) is distinct from 'string' then return false; end if;
  v_text := p_value#>>'{}';
  if v_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then return false; end if;
  begin perform v_text::timestamptz; exception when others then return false; end;
  return true;
end;
$$;

create function public.finance_capture_materialize(
  p_job_id uuid,p_lease_token uuid,p_lease_generation integer,p_result jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cfg finance.capture_configuration%rowtype;
  v_job finance.capture_jobs%rowtype;
  v_source finance.capture_sources%rowtype;
  v_receipt finance.webhook_receipts%rowtype;
  v_followup finance.capture_followups%rowtype;
  v_child_job finance.capture_jobs%rowtype;
  v_receipt_id uuid;
  v_followup_id uuid;
  v_followup_complete boolean := false;
  v_operation_id uuid;
  v_event_id uuid;
  v_observation_id uuid;
  v_stage_id uuid;
  v_exception_id uuid;
  v_exception_ids jsonb := '[]'::jsonb;
  v_event_ids jsonb := '[]'::jsonb;
  v_transaction_ids jsonb := '[]'::jsonb;
  v_event_results jsonb := '[]'::jsonb;
  v_result jsonb;
  v_record jsonb;
  v_item jsonb;
  v_event_input jsonb;
  v_event jsonb;
  v_event_source jsonb;
  v_transaction jsonb;
  v_references jsonb;
  v_components jsonb;
  v_component jsonb;
  v_link jsonb;
  v_context jsonb;
  v_observation jsonb;
  v_proof jsonb;
  v_core jsonb;
  v_facts jsonb;
  v_digest bytea;
  v_core_fingerprint bytea;
  v_existing finance.cash_movement_registry%rowtype;
  v_previous_component_amount bigint;
  v_previous_component_currency text;
  v_previous_component_basis text;
  v_previous_component_reference text;
  v_event_key text;
  v_event_type text;
  v_record_kind text;
  v_record_id text;
  v_currency text;
  v_minor_text text;
  v_net_text text;
  v_principal bigint;
  v_net bigint;
  v_gross bigint;
  v_amount bigint;
  v_schema integer;
  v_occurred timestamptz;
  v_next_attempt timestamptz;
  v_status text;
  v_outcome text;
  v_safe_code text;
  v_error_state text;
  v_error_detail text;
  v_error_message text;
  v_identity text;
  v_link_kind text;
  v_left_kind text;
  v_left_id text;
  v_right_kind text;
  v_right_id text;
  v_operation_kind text;
  v_operation_reference text;
  v_operation_facts jsonb;
  v_operation_digest bytea;
  v_previous_event_type text;
  v_previous_monetary_fingerprint bytea;
  v_cash_count integer := 0;
  v_zero_count integer := 0;
  v_fee_context_count integer := 0;
  v_event_count integer;
  v_has_fee_context boolean := false;
  v_no_movement_supported boolean := false;
begin
  perform finance.capture_require_service_role();
  if p_job_id is null or p_lease_token is null or p_lease_generation is null or p_lease_generation<1 then
    raise exception 'Invalid finance capture lease' using errcode = '22023';
  end if;
  -- Match finance_record_event's mutex before taking any row locks; this also
  -- gives webhook and future-watch followup/child-job writes one lock order.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finance.event_ingestion.v1',0));
  select * into strict v_cfg from finance.capture_configuration where singleton;
  -- Resolve the immutable binding without a row lock, then always lock a
  -- webhook receipt before its job. Begin/finish use the same order.
  select id into v_receipt_id from finance.webhook_receipts where job_id=p_job_id;
  if found then
    select * into v_receipt from finance.webhook_receipts where id=v_receipt_id for update;
    if not found then
      return jsonb_build_object('status','stale','outcome',null,'event_ids','[]'::jsonb,
        'transaction_ids','[]'::jsonb,'exception_ids','[]'::jsonb,'exception_count',0,
        'exception_digest',null,'event_results','[]'::jsonb,'safe_code','stale_capture_fence');
    end if;
  else
    v_receipt := null;
  end if;
  select * into v_job from finance.capture_jobs where id=p_job_id for update;
  if not found or v_job.status<>'leased' or v_job.lease_token is distinct from p_lease_token
    or v_job.lease_generation is distinct from p_lease_generation
    or v_job.lease_expires_at<=clock_timestamp() then
    return jsonb_build_object('status','stale','outcome',null,'event_ids','[]'::jsonb,
      'transaction_ids','[]'::jsonb,'exception_ids','[]'::jsonb,'exception_count',0,
      'exception_digest',null,'event_results','[]'::jsonb,'safe_code','stale_capture_fence');
  end if;
  if v_receipt_id is not null and v_receipt.job_id is distinct from v_job.id then
    return jsonb_build_object('status','stale','outcome',null,'event_ids','[]'::jsonb,
      'transaction_ids','[]'::jsonb,'exception_ids','[]'::jsonb,'exception_count',0,
      'exception_digest',null,'event_results','[]'::jsonb,'safe_code','stale_capture_fence');
  end if;
  if not v_cfg.active or not v_cfg.processing_enabled then
    return jsonb_build_object('status','paused','outcome',null,'event_ids','[]'::jsonb,
      'transaction_ids','[]'::jsonb,'exception_ids','[]'::jsonb,'exception_count',0,
      'exception_digest',null,'event_results','[]'::jsonb,'safe_code','processing_paused');
  end if;
  select * into strict v_source from finance.capture_sources where id=v_job.capture_source_id;
  if v_job.followup_id is not null then
    select * into strict v_followup from finance.capture_followups where id=v_job.followup_id for update;
    if v_followup.status<>'leased' or v_followup.lease_token is distinct from p_lease_token
      or v_followup.lease_generation is distinct from p_lease_generation
      or v_followup.lease_expires_at<=clock_timestamp() then
      return jsonb_build_object('status','stale','outcome',null,'event_ids','[]'::jsonb,
        'transaction_ids','[]'::jsonb,'exception_ids','[]'::jsonb,'exception_count',0,
        'exception_digest',null,'event_results','[]'::jsonb,'safe_code','stale_capture_fence');
    end if;
  end if;
  v_error_state := null;
  begin
  if p_result is null or jsonb_typeof(p_result) is distinct from 'object'
    or p_result - array['outcome','events','observations','links','followups','safe_code','proof'] <> '{}'::jsonb
    or not (p_result ?& array['outcome','events','observations','links','followups','safe_code','proof'])
    or p_result->>'outcome' not in ('ingested','zero_fact','no_movement','needs_evidence','unsupported','conflict','needs_review','retryable_failure')
    or jsonb_typeof(p_result->'events') is distinct from 'array'
    or jsonb_array_length(p_result->'events')>100
    or jsonb_typeof(p_result->'observations') is distinct from 'array'
    or jsonb_array_length(p_result->'observations')>500
    or jsonb_typeof(p_result->'links') is distinct from 'array'
    or jsonb_array_length(p_result->'links')>500
    or jsonb_typeof(p_result->'followups') is distinct from 'array'
    or jsonb_array_length(p_result->'followups')>500
    or pg_column_size(p_result)>1048576
    or (p_result->'safe_code' is not null and jsonb_typeof(p_result->'safe_code')<>'null'
      and (jsonb_typeof(p_result->'safe_code')<>'string' or p_result->>'safe_code' !~ '^[a-z][a-z0-9_.-]{0,79}$'))
    or not finance.capture_validate_result_proof(p_result->'proof',
      jsonb_array_length(p_result->'events'),jsonb_array_length(p_result->'observations'),
      jsonb_array_length(p_result->'links'),jsonb_array_length(p_result->'followups')) then
    raise exception 'Invalid bounded finance capture result' using errcode = '22023';
  end if;
  v_outcome := p_result->>'outcome';
  v_safe_code := nullif(p_result->>'safe_code','');
  v_event_count := jsonb_array_length(p_result->'events');
  if (p_result->'proof'->>'collection_complete')::boolean is false
    and v_outcome not in ('needs_evidence','retryable_failure','needs_review') then
    raise exception 'Incomplete provider collection cannot produce a completed capture outcome' using errcode = '22023';
  end if;
  if (v_outcome='no_movement' and v_event_count<>0)
    or (v_outcome='zero_fact' and v_event_count<>1)
    or (v_outcome='ingested' and v_event_count=0) then
    raise exception 'Finance capture result outcome does not match its event set' using errcode = '22023';
  end if;

  -- The shared ingestion mutex was acquired before receipt/job/followup locks.
  -- Keep it through all canonical cash registry locks and child-job writes.
    -- Validate and atomically ingest each immutable canonical event. Stable BT locks
    -- serialize different callbacks before the foundation identity is consulted.
    for v_event_input in
      select value from jsonb_array_elements(p_result->'events') as items(value)
      order by value#>>'{source,record_id}',value->>'event_key'
    loop
      v_event := finance.canonical_event(v_event_input);
      v_schema := (v_event->>'schema_version')::integer;
      v_event_key := v_event->>'event_key';
      v_event_type := v_event->>'event_type';
      v_event_source := v_event->'source';
      v_transaction := v_event->'transaction';
      v_record_kind := v_event_source->>'record_kind';
      v_record_id := v_event_source->>'record_id';
      v_currency := v_transaction->>'currency_code';
      v_occurred := (v_event->>'occurred_at')::timestamptz;

      if v_event_source->>'provider' is distinct from v_cfg.provider
        or v_event_source->>'account_id' is distinct from v_cfg.account_id
        or (v_event_source->>'livemode')::boolean is distinct from v_cfg.livemode then
        raise exception using errcode='42501',message='Capture event is outside the pinned book scope';
      end if;
      if v_event_type='processor.zero_payment' then
        v_zero_count := v_zero_count+1;
        if v_schema<>2 or v_record_kind<>'invoice'
          or v_event_key is distinct from ('stripe:'||v_cfg.account_id||':'||case when v_cfg.livemode then 'live' else 'test' end||':zero_payment:'||v_record_id)
          or coalesce(v_event_source#>>'{references,invoice_id}','') is distinct from v_record_id
          or (v_transaction->>'gross_amount_minor')::bigint<>0
          or jsonb_array_length(v_event->'allocations')<>0
          or jsonb_array_length(coalesce(v_event->'processor_components','[]'::jsonb))<>0 then
          raise exception using errcode='22023',message='Invalid finance zero fact';
        end if;
        if v_occurred<v_cfg.forward_after then
          v_facts := jsonb_build_object('kind','historical_zero_fact','provider',v_cfg.provider,
            'account_id',v_cfg.account_id,'livemode',v_cfg.livemode,'object_kind','invoice',
            'object_id',v_record_id,'occurred_at',to_char(v_occurred at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
          v_digest := extensions.digest(convert_to(v_facts::text,'UTF8'),'sha256');
          insert into finance.capture_observations(capture_source_id,job_id,receipt_id,observation_id,
            kind,provider,account_id,livemode,operation_kind,operation_id,provider_object_kind,
            provider_object_id,occurred_at,status,facts,facts_digest,safe_code)
          values(v_source.id,v_job.id,v_receipt.id,'historical-zero:'||encode(v_digest,'hex'),
            'provider_evidence',v_cfg.provider,v_cfg.account_id,v_cfg.livemode,'invoice',v_record_id,
            'invoice',v_record_id,v_occurred,'pre_cutover',v_facts,v_digest,'pre_cutover_zero_fact')
          on conflict(observation_id,facts_digest) do nothing;
          v_outcome := 'needs_review';
          v_safe_code := 'pre_cutover_zero_fact';
          continue;
        end if;
        v_record := public.finance_record_event(v_event);
        if v_record->>'status' not in ('recorded','duplicate') or v_record->>'event_id' is null
          or v_record->>'transaction_id' is null then
          raise exception using errcode='23505',message='Finance zero fact ingestion returned a durable failure';
        end if;
        v_event_id := (v_record->>'event_id')::uuid;
        v_event_ids := v_event_ids||jsonb_build_array(v_event_id);
        v_transaction_ids := v_transaction_ids||jsonb_build_array((v_record->>'transaction_id'));
        v_event_results := v_event_results||jsonb_build_array(jsonb_build_object(
          'event_key',v_event_key,'status',v_record->>'status','event_id',v_event_id,
          'transaction_id',v_record->>'transaction_id','exception_id',null));
        v_operation_facts := jsonb_build_object('event_type',v_event_type,'currency_code',v_currency,'gross_amount_minor','0','occurred_at',v_occurred);
        v_operation_digest := extensions.digest(convert_to(v_operation_facts::text,'UTF8'),'sha256');
        insert into finance.economic_operations(provider,account_id,livemode,record_kind,record_id,event_type,
          monetary_fingerprint,event_id,transaction_id,facts,facts_digest)
          values(v_cfg.provider,v_cfg.account_id,v_cfg.livemode,v_record_kind,v_record_id,v_event_type,
            v_operation_digest,v_event_id,v_record->>'transaction_id',v_operation_facts,v_operation_digest)
          on conflict(provider,account_id,livemode,record_kind,record_id) do nothing returning id into v_operation_id;
        if v_operation_id is null then
          select id,facts_digest,event_type,monetary_fingerprint into v_operation_id,v_digest,v_previous_event_type,v_previous_monetary_fingerprint from finance.economic_operations
            where provider=v_cfg.provider and account_id=v_cfg.account_id and livemode=v_cfg.livemode
              and record_kind=v_record_kind and record_id=v_record_id;
          if v_digest is distinct from v_operation_digest or v_previous_event_type is distinct from v_event_type
            or v_previous_monetary_fingerprint is distinct from v_operation_digest then
            raise exception using errcode='23505',message='Economic operation facts conflict';
          end if;
        end if;
        continue;
      end if;

      if v_record_kind<>'balance_transaction'
        or coalesce(v_event_source#>>'{references,balance_transaction_id}','') is distinct from v_record_id
        or v_event_key is distinct from ('stripe:'||v_cfg.account_id||':'||case when v_cfg.livemode then 'live' else 'test' end||':balance_transaction:'||v_record_id)
        or v_event_type not in ('processor.payment_received','processor.refund_disbursed',
          'processor.dispute_withdrawal','processor.dispute_reinstatement','processor.transfer_sent',
          'processor.transfer_reversed','processor.bank_payout','processor.bank_payout_return',
          'processor.fee_disbursed','processor.fee_refunded','processor.application_fee_received',
          'processor.application_fee_refunded') then
        raise exception using errcode='22023',message='Cash movement must use the fixed balance transaction identity';
      end if;
      if v_occurred<v_cfg.forward_after then
        raise exception using errcode='23505',message='Pre-cutover provider movement cannot be ingested';
      end if;
      v_gross := (v_transaction->>'gross_amount_minor')::bigint;
      if v_schema=2 then
        v_components := v_event->'processor_components';
        select value->>'amount_minor' into v_minor_text from jsonb_array_elements(v_components) as c(value)
          where value->>'kind'='principal' limit 1;
        select value->>'amount_minor' into v_net_text from jsonb_array_elements(v_components) as c(value)
          where value->>'kind'='net' limit 1;
        if v_minor_text is null or v_minor_text !~ '^(0|-?[1-9][0-9]{0,18})$'
          or v_net_text is null or v_net_text !~ '^(0|-?[1-9][0-9]{0,18})$' then
          raise exception using errcode='22023',message='V2 movement lacks signed principal and net components';
        end if;
        v_principal := v_minor_text::bigint;
        v_net := v_net_text::bigint;
      else
        v_principal := case when v_event_type in ('processor.payment_received','processor.dispute_reinstatement',
          'processor.transfer_reversed','processor.bank_payout_return','processor.application_fee_received') then v_gross
          else -v_gross end;
        v_net := null;
        if v_event_type in ('processor.fee_disbursed','processor.fee_refunded') then v_principal := 0; end if;
      end if;
      v_core := jsonb_build_object('event_type',v_event_type,'currency_code',v_currency,
        'principal_minor',v_principal::text,'net_minor',case when v_net is null then null else v_net::text end,
        'occurred_at',to_char(v_occurred at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
      v_core_fingerprint := extensions.digest(convert_to(v_core::text,'UTF8'),'sha256');
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'finance.cash-movement:'||v_cfg.provider||':'||v_cfg.account_id||':'||v_cfg.livemode::text||':'||v_record_id,0));

      select * into v_existing from finance.cash_movement_registry r
        where r.provider=v_cfg.provider and r.account_id=v_cfg.account_id and r.livemode=v_cfg.livemode
          and r.balance_transaction_id=v_record_id for update;
      if found then
        if v_existing.core_fingerprint is distinct from v_core_fingerprint
          or v_existing.event_type is distinct from v_event_type
          or v_existing.currency_code is distinct from v_currency
          or v_existing.principal_minor is distinct from v_principal
          or v_existing.occurred_at is distinct from v_occurred then
          raise exception using errcode='23505',message='Canonical cash movement monetary facts conflict';
        end if;
        v_event_id := v_existing.event_id;
        select t.transaction_id into strict v_status from finance.transactions t where t.source_event_id=v_event_id;
        v_transaction_ids := v_transaction_ids||jsonb_build_array(v_status);
        v_event_ids := v_event_ids||jsonb_build_array(v_event_id);
        v_event_results := v_event_results||jsonb_build_array(jsonb_build_object(
          'event_key',v_event_key,'status','duplicate','event_id',v_event_id,
          'transaction_id',v_status,'exception_id',null));
      else
        if exists(select 1 from finance.source_events se where se.source_provider=v_cfg.provider
          and se.source_account_id=v_cfg.account_id and se.source_livemode=v_cfg.livemode
          and se.source_record_kind='balance_transaction' and se.source_record_id=v_record_id) then
          raise exception using errcode='23505',message='Legacy cash identity exists without a capture registry payload';
        end if;
        v_record := public.finance_record_event(v_event);
        if v_record->>'status' not in ('recorded','duplicate') or v_record->>'event_id' is null
          or v_record->>'transaction_id' is null then
          v_error_state := case when v_record->>'status'='conflict' then '23505' else 'P0001' end;
          v_safe_code := case when v_record->>'status'='conflict' then 'finance_record_event_conflict' else 'finance_record_event_failed' end;
          raise exception using errcode=v_error_state,message='Finance event ingestion returned a durable failure';
        end if;
        v_event_id := (v_record->>'event_id')::uuid;
        v_status := v_record->>'transaction_id';
        insert into finance.cash_movement_registry(provider,account_id,livemode,balance_transaction_id,
          event_type,currency_code,principal_minor,occurred_at,core_fingerprint,event_id,transaction_id)
        values(v_cfg.provider,v_cfg.account_id,v_cfg.livemode,v_record_id,v_event_type,v_currency,
          v_principal,v_occurred,v_core_fingerprint,v_event_id,v_status);
        v_event_ids := v_event_ids||jsonb_build_array(v_event_id);
        v_transaction_ids := v_transaction_ids||jsonb_build_array(v_status);
        v_event_results := v_event_results||jsonb_build_array(jsonb_build_object(
          'event_key',v_event_key,'status',v_record->>'status','event_id',v_event_id,
          'transaction_id',v_status,'exception_id',null));
      end if;
      v_cash_count := v_cash_count+1;

      v_operation_facts := jsonb_build_object('event_type',v_event_type,'currency_code',v_currency,'money_core',v_core);
      v_operation_digest := extensions.digest(convert_to(v_operation_facts::text,'UTF8'),'sha256');
      v_operation_id := null;
      insert into finance.economic_operations(provider,account_id,livemode,record_kind,record_id,event_type,
        monetary_fingerprint,event_id,transaction_id,facts,facts_digest)
      values(v_cfg.provider,v_cfg.account_id,v_cfg.livemode,v_record_kind,v_record_id,v_event_type,
        v_core_fingerprint,v_event_id,v_status,v_operation_facts,v_operation_digest)
        on conflict(provider,account_id,livemode,record_kind,record_id) do nothing returning id into v_operation_id;
      if v_operation_id is null then
        select id,facts_digest,event_type,monetary_fingerprint into v_operation_id,v_digest,v_previous_event_type,v_previous_monetary_fingerprint from finance.economic_operations
          where provider=v_cfg.provider and account_id=v_cfg.account_id and livemode=v_cfg.livemode
            and record_kind=v_record_kind and record_id=v_record_id;
        if v_digest is distinct from v_operation_digest or v_previous_event_type is distinct from v_event_type
          or v_previous_monetary_fingerprint is distinct from v_core_fingerprint then
          raise exception using errcode='23505',message='Economic operation facts conflict';
        end if;
      end if;
      insert into finance.capture_operation_links(capture_source_id,receipt_id,operation_id,event_id,
        link_kind,provider,account_id,livemode,left_kind,left_id,right_kind,right_id,identity_equivalent,
        facts_digest)
      values(v_source.id,v_receipt.id,v_operation_id,v_event_id,'source_binding',v_cfg.provider,v_cfg.account_id,
        v_cfg.livemode,v_source.source_kind,v_source.source_reference,'balance_transaction',v_record_id,false,v_core_fingerprint)
      on conflict do nothing;

      if v_schema=2 then
        for v_component in select value from jsonb_array_elements(v_components) as c(value) loop
          if v_existing.id is not null then
            select pc.basis,pc.amount_minor,pc.currency_code,pc.provider_balance_transaction_id
              into v_previous_component_basis,v_previous_component_amount,v_previous_component_currency,
                v_previous_component_reference
              from finance.processor_components pc where pc.source_event_id=v_existing.event_id
                and pc.component_id=v_component->>'component_id';
            if found and v_previous_component_basis='actual' and v_component->>'basis'='actual'
              and (v_previous_component_amount is distinct from (v_component->>'amount_minor')::bigint
                or v_previous_component_currency is distinct from v_component->>'currency_code'
                or v_previous_component_reference is distinct from v_component->>'provider_balance_transaction_id') then
              raise exception using errcode='23505',message='Processor component monetary facts conflict';
            end if;
            select o.facts->>'basis',
              case when o.facts->'amount_minor'='null'::jsonb then null else (o.facts->>'amount_minor')::bigint end,
              o.facts->>'currency_code',o.facts->>'provider_balance_transaction_id'
              into v_previous_component_basis,v_previous_component_amount,v_previous_component_currency,
                v_previous_component_reference
              from finance.capture_observations o where o.event_id=v_existing.event_id
                and o.kind='processor_component' and o.facts->>'component_id'=v_component->>'component_id'
                and o.facts->>'basis'='actual'
              order by o.observed_at desc,o.id desc limit 1;
            if found and v_component->>'basis'='actual'
              and (v_previous_component_amount is distinct from (v_component->>'amount_minor')::bigint
                or v_previous_component_currency is distinct from v_component->>'currency_code'
                or v_previous_component_reference is distinct from v_component->>'provider_balance_transaction_id') then
              raise exception using errcode='23505',message='Previously observed processor fee facts conflict';
            end if;
          end if;
          v_facts := jsonb_build_object('component_id',v_component->>'component_id',
            'component_kind',v_component->>'kind','basis',v_component->>'basis',
            'amount_minor',v_component->'amount_minor','currency_code',v_component->>'currency_code',
            'provider_balance_transaction_id',v_component->'provider_balance_transaction_id');
          v_digest := extensions.digest(convert_to(v_facts::text,'UTF8'),'sha256');
          insert into finance.capture_observations(capture_source_id,job_id,receipt_id,event_id,
            observation_id,kind,provider,account_id,livemode,provider_object_kind,provider_object_id,
            occurred_at,status,amount_minor,currency_code,facts,facts_digest,safe_code)
          values(v_source.id,v_job.id,v_receipt.id,v_event_id,
            'component:'||v_cfg.account_id||':'||v_record_id||':'||(v_component->>'component_id'),
            'processor_component',v_cfg.provider,v_cfg.account_id,v_cfg.livemode,'balance_transaction',v_record_id,
            v_occurred,v_component->>'basis',case when v_component->'amount_minor'='null'::jsonb then null else (v_component->>'amount_minor')::bigint end,
            v_component->>'currency_code',v_facts,v_digest,'processor_component_evidence')
          on conflict(observation_id,facts_digest) do nothing;
        end loop;
      end if;
    end loop;

    for v_link in select value from jsonb_array_elements(p_result->'links') as items(value) loop
      if jsonb_typeof(v_link) is distinct from 'object'
        or v_link - array['kind','provider','account_id','livemode','left_kind','left_id','right_kind','right_id',
          'identity_equivalent','application_fee_context'] <> '{}'::jsonb
        or not (v_link ?& array['kind','provider','account_id','livemode','left_kind','left_id',
          'right_kind','right_id','identity_equivalent'])
        or v_link->>'kind' not in ('provider_alias','contextual_reference','source_binding')
        or v_link->>'provider' is distinct from v_cfg.provider
        or v_link->>'account_id' is distinct from v_cfg.account_id
        or jsonb_typeof(v_link->'livemode') is distinct from 'boolean'
        or (v_link->>'livemode')::boolean is distinct from v_cfg.livemode
        or v_link->>'left_kind' !~ '^[a-z][a-z0-9_.-]{0,79}$'
        or v_link->>'right_kind' !~ '^[a-z][a-z0-9_.-]{0,79}$'
        or coalesce(v_link->>'left_id','') !~ '^[A-Za-z0-9_.:/-]{1,200}$'
        or coalesce(v_link->>'right_id','') !~ '^[A-Za-z0-9_.:/-]{1,200}$'
        or jsonb_typeof(v_link->'identity_equivalent') is distinct from 'boolean'
        or (v_link->>'identity_equivalent')::boolean is distinct from (v_link->>'kind'='provider_alias') then
        raise exception using errcode='22023',message='Invalid finance operation link evidence';
      end if;
      v_context := v_link->'application_fee_context';
      if v_context is not null and jsonb_typeof(v_context)<>'null' then
        if v_link->>'kind' not in ('source_binding','contextual_reference')
          or jsonb_typeof(v_context) is distinct from 'object'
          or v_context - array['book_account_id','delivery_account_id','application_fee_id','connected_account_id',
            'originating_transaction_id','connected_charge_id','managed_payer_account_id'] <> '{}'::jsonb
          or not (v_context ?& array['book_account_id','delivery_account_id','application_fee_id','connected_account_id',
            'originating_transaction_id','connected_charge_id','managed_payer_account_id'])
          or v_link->>'right_kind'<>'balance_transaction'
          or v_link->>'left_kind' not in ('application_fee','application_fee_refund')
          or v_context->>'book_account_id' is distinct from v_cfg.account_id
          or jsonb_typeof(v_context->'delivery_account_id') not in ('string','null')
          or v_context->>'delivery_account_id' is distinct from v_receipt.delivery_account_id
          or coalesce(v_context->>'application_fee_id','') !~ '^fee_[A-Za-z0-9]{1,120}$'
          or coalesce(v_context->>'connected_account_id','') !~ '^acct_[A-Za-z0-9]{1,120}$'
          or coalesce(v_context->>'originating_transaction_id','') !~ '^[A-Za-z0-9_.:/-]{1,200}$'
          or jsonb_typeof(v_context->'connected_charge_id') not in ('string','null')
          or (v_context->>'connected_charge_id' is not null and v_context->>'connected_charge_id' !~ '^[A-Za-z0-9_.:/-]{1,200}$')
          or coalesce(v_context->>'managed_payer_account_id','') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
          or not exists(select 1 from public.payout_accounts pa
            where pa.coach_id::text=v_context->>'managed_payer_account_id'
              and pa.stripe_account_id=v_context->>'connected_account_id') then
          raise exception using errcode='42501',message='Application fee binding context is invalid';
        end if;
        if v_receipt.id is not null and v_receipt.event_type in
            ('application_fee.created','application_fee.refunded','application_fee.refund.updated')
          and ((v_receipt.event_type in ('application_fee.created','application_fee.refunded')
                and (v_receipt.object_kind<>'application_fee'
                  or v_context->>'application_fee_id' is distinct from v_receipt.object_id))
            or (v_receipt.event_type='application_fee.refund.updated'
                and (v_receipt.object_kind<>'application_fee_refund'
                  or v_context->>'application_fee_id' is distinct from v_receipt.application_fee_id))) then
          raise exception using errcode='42501',message='Application fee does not match its signed parent descriptor';
        end if;
        if v_receipt.delivery_account_id is not null
          and v_receipt.delivery_account_id is distinct from v_cfg.account_id
          and (v_receipt.event_type not in
              ('application_fee.created','application_fee.refunded','application_fee.refund.updated')
            or v_context->>'connected_account_id' is distinct from v_receipt.delivery_account_id) then
          raise exception using errcode='42501',message='Foreign delivery account does not match the verified application fee payer';
        end if;
        v_has_fee_context := true;
        v_fee_context_count := v_fee_context_count+1;
      elsif v_link ? 'application_fee_context' then
        raise exception using errcode='22023',message='Application fee context cannot be JSON null';
      end if;
      v_facts := v_link;
      if jsonb_typeof(v_context)='object' then
        -- Delivery scope is immutable on its signed receipt. It is not part of
        -- the provider alias's stable economic identity, because the same
        -- verified fee can be discovered from a platform callback and a
        -- connected-account callback in either order.
        v_facts := jsonb_set(v_link,'{application_fee_context}',v_context-'delivery_account_id');
      end if;
      v_digest := extensions.digest(convert_to(v_facts::text,'UTF8'),'sha256');
      select l.facts_digest into v_operation_digest from finance.capture_operation_links l
        where l.provider=v_cfg.provider and l.account_id=v_cfg.account_id and l.livemode=v_cfg.livemode
          and l.left_kind=v_link->>'left_kind' and l.left_id=v_link->>'left_id'
          and l.right_kind=v_link->>'right_kind' and l.right_id=v_link->>'right_id'
          and l.link_kind=v_link->>'kind';
      if found and v_operation_digest is distinct from v_digest then
        raise exception using errcode='23505',message='Provider alias or context link facts conflict';
      end if;
      insert into finance.capture_operation_links(capture_source_id,receipt_id,link_kind,provider,account_id,
        livemode,left_kind,left_id,right_kind,right_id,identity_equivalent,application_fee_context,facts_digest)
      values(v_source.id,v_receipt.id,v_link->>'kind',v_cfg.provider,v_cfg.account_id,v_cfg.livemode,
        v_link->>'left_kind',v_link->>'left_id',v_link->>'right_kind',v_link->>'right_id',
        (v_link->>'identity_equivalent')::boolean,case when v_context is null or jsonb_typeof(v_context)='null' then null else v_context end,v_digest)
      on conflict do nothing;
    end loop;

    for v_item in select e.value from jsonb_array_elements(p_result->'events') as e(value)
      where e.value->>'event_type' in ('processor.application_fee_received','processor.application_fee_refunded')
    loop
      v_event_type := v_item->>'event_type';
      v_record_id := v_item#>>'{source,record_id}';
      if not exists(
        select 1 from jsonb_array_elements(p_result->'links') as l(value)
        where l.value->>'right_kind'='balance_transaction' and l.value->>'right_id'=v_record_id
          and jsonb_typeof(l.value->'application_fee_context')='object'
          and ((v_event_type='processor.application_fee_received'
              and l.value->>'left_kind'='application_fee'
              and l.value->>'left_id'=l.value#>>'{application_fee_context,application_fee_id}')
            or (v_event_type='processor.application_fee_refunded'
              and l.value->>'left_kind'='application_fee_refund'
              and exists(select 1 from jsonb_array_elements(p_result->'observations') as o(value)
                where o.value->>'object_kind'='application_fee_refund'
                  and o.value->>'object_id'=l.value->>'left_id'
                  and o.value#>>'{proof,application_fee_id}'=l.value#>>'{application_fee_context,application_fee_id}')))
      ) then
        raise exception using errcode='42501',message='Application fee movement is missing its bound verified context link';
      end if;
    end loop;

    for v_observation in select value from jsonb_array_elements(p_result->'observations') as items(value) loop
      if jsonb_typeof(v_observation) is distinct from 'object'
        or v_observation - array['kind','provider','account_id','livemode','object_kind','object_id',
          'occurred_at','status','amount_minor','currency_code','proof'] <> '{}'::jsonb
        or not (v_observation ?& array['kind','provider','account_id','livemode','object_kind','object_id',
          'occurred_at','status','amount_minor','currency_code','proof'])
        or v_observation->>'kind' not in ('invoice_payment','invoice_discount','invoice_tax','invoice_shipping',
          'payment_lifecycle','refund_lifecycle','dispute_lifecycle','payout_lifecycle','transfer_lifecycle',
          'historical_movement','provider_evidence')
        or v_observation->>'provider' is distinct from v_cfg.provider
        or jsonb_typeof(v_observation->'account_id') not in ('string','null')
        or (v_observation->>'account_id' is not null and v_observation->>'account_id' is distinct from v_cfg.account_id)
        or jsonb_typeof(v_observation->'livemode') is distinct from 'boolean'
        or (v_observation->>'livemode')::boolean is distinct from v_cfg.livemode
        or coalesce(v_observation->>'object_kind','') !~ '^[a-z][a-z0-9_.-]{0,79}$'
        or coalesce(v_observation->>'object_id','') !~ '^[A-Za-z0-9_.:/-]{1,200}$'
        or not finance.capture_valid_timestamp(v_observation->'occurred_at')
        or jsonb_typeof(v_observation->'status') not in ('string','null')
        or (v_observation->>'status' is not null and v_observation->>'status' !~ '^[a-z][a-z0-9_.-]{0,79}$')
        or jsonb_typeof(v_observation->'amount_minor') not in ('string','null')
        or (v_observation->>'amount_minor' is not null and v_observation->>'amount_minor' !~ '^(0|-?[1-9][0-9]{0,18})$')
        or jsonb_typeof(v_observation->'currency_code') not in ('string','null')
        or (v_observation->>'currency_code' is not null and v_observation->>'currency_code' !~ '^[A-Z]{3}$')
        or not finance.capture_validate_observation_proof(v_observation->'proof') then
        raise exception using errcode='22023',message='Invalid bounded provider observation';
      end if;
      v_occurred := case when v_observation->'occurred_at' is null or jsonb_typeof(v_observation->'occurred_at')='null'
        then null else (v_observation->>'occurred_at')::timestamptz end;
      if v_observation->>'kind'='historical_movement'
        and (v_observation->>'object_kind'<>'balance_transaction' or v_occurred is null or v_occurred>=v_cfg.forward_after) then
        raise exception using errcode='22023',message='Historical movement observation is not pre-cutover evidence';
      end if;
      if v_observation->>'kind'<>'historical_movement' and v_observation->>'object_kind'='balance_transaction'
        and v_occurred is not null and v_occurred>=v_cfg.forward_after
        and v_outcome='no_movement'
        and not exists(select 1 from finance.cash_movement_registry r where r.provider=v_cfg.provider
          and r.account_id=v_cfg.account_id and r.livemode=v_cfg.livemode
          and r.balance_transaction_id=v_observation->>'object_id') then
        raise exception using errcode='23505',message='Post-cutover provider movement was omitted from cash events';
      end if;
      v_proof := v_observation->'proof';
      v_facts := v_observation;
      v_digest := extensions.digest(convert_to(v_facts::text,'UTF8'),'sha256');
      v_identity := 'observation:'||encode(extensions.digest(convert_to(
        v_cfg.provider||'|'||v_cfg.account_id||'|'||v_cfg.livemode::text||'|'||(v_observation->>'kind')||'|'||
        (v_observation->>'object_kind')||'|'||(v_observation->>'object_id'),'UTF8'),'sha256'),'hex');
      v_event_id := null;
      if v_observation->>'object_kind'='balance_transaction' then
        select r.event_id into v_event_id from finance.cash_movement_registry r
          where r.provider=v_cfg.provider and r.account_id=v_cfg.account_id and r.livemode=v_cfg.livemode
            and r.balance_transaction_id=v_observation->>'object_id';
      end if;
      insert into finance.capture_observations(capture_source_id,job_id,receipt_id,event_id,observation_id,
        kind,provider,account_id,livemode,operation_kind,operation_id,provider_object_kind,provider_object_id,
        movement_record_id,occurred_at,status,amount_minor,currency_code,facts,facts_digest,safe_code)
      values(v_source.id,v_job.id,v_receipt.id,v_event_id,v_identity,v_observation->>'kind',v_cfg.provider,
        v_cfg.account_id,v_cfg.livemode,case v_observation->>'kind'
          when 'payment_lifecycle' then 'payment_intent' when 'refund_lifecycle' then 'refund'
          when 'dispute_lifecycle' then 'dispute' when 'payout_lifecycle' then 'payout'
          when 'transfer_lifecycle' then 'transfer' else null end,
        case when v_observation->>'kind' in ('payment_lifecycle','refund_lifecycle','dispute_lifecycle','payout_lifecycle','transfer_lifecycle')
          then v_observation->>'object_id' else null end,
        v_observation->>'object_kind',v_observation->>'object_id',
        case when v_observation->>'object_kind'='balance_transaction' then v_observation->>'object_id' else null end,
        v_occurred,v_observation->>'status',case when v_observation->'amount_minor'='null'::jsonb then null else (v_observation->>'amount_minor')::bigint end,
        v_observation->>'currency_code',v_facts,v_digest,
        case when v_observation->>'kind'='historical_movement' then 'pre_cutover_movement' else null end)
      on conflict(observation_id,facts_digest) do nothing;
    end loop;

    for v_item in select value from jsonb_array_elements(p_result->'followups') as items(value) loop
      if jsonb_typeof(v_item) is distinct from 'object'
        or v_item - array['followup_id','kind','provider','account_id','livemode','operation_kind','operation_id',
          'next_attempt_at','terminal','collection_complete','safe_code','proof'] <> '{}'::jsonb
        or not (v_item ?& array['followup_id','kind','provider','account_id','livemode','operation_kind',
          'operation_id','next_attempt_at','terminal','collection_complete','safe_code','proof'])
        or coalesce(v_item->>'followup_id','') !~ '^[A-Za-z0-9_.:/-]{1,200}$'
        or v_item->>'kind' not in ('refund_movement_watch','dispute_movement_watch')
        or v_item->>'provider' is distinct from v_cfg.provider
        or v_item->>'account_id' is distinct from v_cfg.account_id
        or jsonb_typeof(v_item->'livemode') is distinct from 'boolean'
        or (v_item->>'livemode')::boolean is distinct from v_cfg.livemode
        or v_item->>'operation_kind' not in ('refund','dispute')
        or (v_item->>'operation_kind'='refund' and v_item->>'kind'<>'refund_movement_watch')
        or (v_item->>'operation_kind'='dispute' and v_item->>'kind'<>'dispute_movement_watch')
        or coalesce(v_item->>'operation_id','') !~ '^[A-Za-z0-9_.:/-]{1,200}$'
        or not finance.capture_valid_timestamp(v_item->'next_attempt_at')
        or (v_item->>'next_attempt_at')::timestamptz<=clock_timestamp()
        or jsonb_typeof(v_item->'terminal') is distinct from 'boolean'
        or jsonb_typeof(v_item->'collection_complete') is distinct from 'boolean'
        or (v_item->>'terminal')::boolean and not (v_item->>'collection_complete')::boolean
        or coalesce(v_item->>'safe_code','') not in ('refund_pending_future_movement','dispute_future_movement')
        or not finance.capture_validate_followup_proof(v_item->'proof')
        or v_item#>>'{proof,provider_object_kind}' is distinct from v_item->>'operation_kind'
        or v_item#>>'{proof,provider_object_id}' is distinct from v_item->>'operation_id'
        or v_item#>>'{proof,collection_kind}' is distinct from (case v_item->>'operation_kind'
          when 'refund' then 'refund_balance_transaction' else 'dispute_balance_transactions' end)
        or v_item#>>'{proof,provider_status}' is null then
        raise exception using errcode='22023',message='Invalid durable finance future watch';
      end if;
      if v_outcome='no_movement' and not (v_item->>'collection_complete')::boolean then
        raise exception using errcode='22023',message='Incomplete provider collection cannot be acknowledged as no movement';
      end if;
      v_next_attempt := (v_item->>'next_attempt_at')::timestamptz;
      v_proof := v_item->'proof';
      v_digest := extensions.digest(convert_to(v_proof::text,'UTF8'),'sha256');
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'finance.capture.followup:'||v_cfg.provider||':'||v_cfg.account_id||':'||v_cfg.livemode::text||':'||
          (v_item->>'operation_kind')||':'||(v_item->>'operation_id')||':'||(v_item->>'kind'),0));
      select * into v_followup from finance.capture_followups f
        where f.provider=v_cfg.provider and f.account_id=v_cfg.account_id and f.livemode=v_cfg.livemode
          and f.operation_kind=v_item->>'operation_kind' and f.operation_id=v_item->>'operation_id'
          and f.kind=v_item->>'kind' for update;
      if found then
        if v_followup.followup_id is distinct from v_item->>'followup_id' then
          raise exception using errcode='23505',message='Future watch stable identity conflict';
        end if;
        v_followup_id := v_followup.id;
        v_followup_complete := v_followup.status='complete';
        if v_followup.status<>'complete' then
          update finance.capture_followups set terminal=(v_item->>'terminal')::boolean,
            collection_complete=(v_item->>'collection_complete')::boolean,next_attempt_at=v_next_attempt,
            attempt_count=attempt_count+case when v_job.followup_id=v_followup.id then 1 else 0 end,
            status=case when (v_item->>'terminal')::boolean and (v_item->>'collection_complete')::boolean then 'complete'
              when status='leased' and lease_expires_at>clock_timestamp() then 'leased' else 'pending' end,
            lease_token=case when not ((v_item->>'terminal')::boolean and (v_item->>'collection_complete')::boolean)
                and status='leased' and lease_expires_at>clock_timestamp() then lease_token else null end,
            lease_expires_at=case when not ((v_item->>'terminal')::boolean and (v_item->>'collection_complete')::boolean)
                and status='leased' and lease_expires_at>clock_timestamp() then lease_expires_at else null end,
            safe_code=v_item->>'safe_code',proof=v_proof,proof_digest=v_digest
          where id=v_followup.id;
          v_followup_complete := (v_item->>'terminal')::boolean and (v_item->>'collection_complete')::boolean;
        end if;
      else
        insert into finance.capture_followups(parent_job_id,parent_receipt_id,capture_source_id,followup_id,
          kind,provider,account_id,livemode,operation_kind,operation_id,status,terminal,collection_complete,
          next_attempt_at,safe_code,proof,proof_digest)
        values(v_job.id,v_receipt.id,v_source.id,v_item->>'followup_id',v_item->>'kind',v_cfg.provider,
          v_cfg.account_id,v_cfg.livemode,v_item->>'operation_kind',v_item->>'operation_id',
          case when (v_item->>'terminal')::boolean and (v_item->>'collection_complete')::boolean then 'complete' else 'pending' end,
          (v_item->>'terminal')::boolean,(v_item->>'collection_complete')::boolean,v_next_attempt,
          v_item->>'safe_code',v_proof,v_digest)
        returning id into v_followup_id;
        v_followup_complete := (v_item->>'terminal')::boolean and (v_item->>'collection_complete')::boolean;
      end if;
      select * into v_child_job from finance.capture_jobs where followup_id=v_followup_id for update;
      if found then
        if v_child_job.status='complete' and not v_followup_complete then
          raise exception using errcode='23505',message='Completed future watch job cannot be reopened';
        elsif v_child_job.status<>'complete' then
          update finance.capture_jobs set
            status=case when v_followup_complete then 'complete'
              when status='leased' and lease_expires_at>clock_timestamp() then 'leased' else 'pending' end,
            next_attempt_at=v_next_attempt,
            capture_outcome=case when v_followup_complete then 'no_movement' else null end,
            safe_code=case when v_followup_complete then v_item->>'safe_code' else null end,
            lease_token=case when not v_followup_complete and status='leased'
                and lease_expires_at>clock_timestamp() then lease_token else null end,
            lease_expires_at=case when not v_followup_complete and status='leased'
                and lease_expires_at>clock_timestamp() then lease_expires_at else null end
          where id=v_child_job.id;
        end if;
      else
        insert into finance.capture_jobs(capture_source_id,kind,followup_id,blocking,status,next_attempt_at,
          capture_outcome,safe_code)
        values(v_source.id,'future_watch',v_followup_id,false,
          case when v_followup_complete then 'complete' else 'pending' end,v_next_attempt,
          case when v_followup_complete then 'no_movement' else null end,
          case when v_followup_complete then v_item->>'safe_code' else null end);
      end if;
    end loop;

    if v_outcome='zero_fact' and (v_zero_count<>1 or v_cash_count<>0)
      or v_outcome='ingested' and v_cash_count=0 then
      raise exception using errcode='22023',message='Finance capture outcome did not persist its required movement class';
    end if;
    if exists(select 1 from jsonb_array_elements(p_result->'links') as l(value)
      where jsonb_typeof(l.value->'application_fee_context')='object'
        and not exists(select 1 from jsonb_array_elements(p_result->'events') as e(value)
          where e.value->>'event_type' in ('processor.application_fee_received','processor.application_fee_refunded')
            and e.value#>>'{source,record_id}'=l.value->>'right_id'
            and ((e.value->>'event_type'='processor.application_fee_received'
                and l.value->>'left_kind'='application_fee'
                and l.value->>'left_id'=l.value#>>'{application_fee_context,application_fee_id}')
              or (e.value->>'event_type'='processor.application_fee_refunded'
                and l.value->>'left_kind'='application_fee_refund'
                and exists(select 1 from jsonb_array_elements(p_result->'observations') as o(value)
                  where o.value->>'object_kind'='application_fee_refund'
                    and o.value->>'object_id'=l.value->>'left_id'
                    and o.value#>>'{proof,application_fee_id}'=l.value#>>'{application_fee_context,application_fee_id}'))))
        and not exists(select 1 from jsonb_array_elements(p_result->'observations') as o(value)
          where o.value->>'kind'='historical_movement'
            and o.value->>'object_kind'='balance_transaction' and o.value->>'object_id'=l.value->>'right_id'
            and o.value#>>'{proof,provider_object_kind}'=l.value->>'left_kind'
            and o.value#>>'{proof,provider_object_id}'=l.value->>'left_id')
    ) then
      raise exception using errcode='22023',message='Application fee context is not bound to an actual or historical movement';
    end if;
    if v_job.followup_id is not null and not exists(
      select 1 from finance.capture_followups f, jsonb_array_elements(p_result->'followups') as item(value)
      where f.id=v_job.followup_id and item.value->>'followup_id'=f.followup_id) then
      raise exception using errcode='22023',message='Future watch result omitted its stable followup identity';
    end if;
    if v_outcome='no_movement' then
      if p_result#>>'{proof,collection_complete}' is distinct from 'true' then
        raise exception using errcode='22023',message='Incomplete provider evidence cannot acknowledge no movement';
      end if;

      with current_observations as (
        select o.*,item.value as submitted
        from jsonb_array_elements(p_result->'observations') as item(value)
        join finance.capture_observations o on o.job_id=v_job.id and o.facts=item.value
      ), source_candidates as (
        select o.id from current_observations o
        where v_source.source_kind in ('commission','affiliate_payout_claim')
          and o.kind='provider_evidence' and o.provider=v_cfg.provider
          and o.account_id=v_cfg.account_id and o.livemode=v_cfg.livemode
          and o.provider_object_kind='source_candidate'
          and o.provider_object_id=v_source.source_reference
          and o.status is not distinct from (v_source.facts->>'status')
          and o.amount_minor::text is not distinct from (v_source.facts->>'amount_cents')
          and o.currency_code is not distinct from (v_source.facts->>'currency_code')
          and o.occurred_at is not distinct from nullif(v_source.facts->>'created_at','')::timestamptz
          and (o.facts->'proof') ?& array['source_candidate','source_created_at_present','stripe_invoice_id',
            'stripe_checkout_session_id','stripe_payment_intent_id','stripe_transfer_id']
          and ((o.facts->'proof') - array['source_candidate','source_created_at_present','stripe_invoice_id',
            'stripe_checkout_session_id','stripe_payment_intent_id','stripe_transfer_id'])='{}'::jsonb
          and o.facts#>>'{proof,source_candidate}'='true'
          and o.facts#>>'{proof,source_created_at_present}'=(o.occurred_at is not null)::text
          and o.facts#>>'{proof,stripe_invoice_id}' is not distinct from (v_source.facts->>'stripe_invoice_id')
          and o.facts#>>'{proof,stripe_checkout_session_id}' is not distinct from (v_source.facts->>'stripe_checkout_session_id')
          and o.facts#>>'{proof,stripe_payment_intent_id}' is not distinct from (v_source.facts->>'stripe_payment_intent_id')
          and o.facts#>>'{proof,stripe_transfer_id}' is not distinct from (v_source.facts->>'stripe_transfer_id')
      ), subscription_candidates as (
        select o.id from current_observations o
        where v_receipt.id is not null
          and v_receipt.object_kind='subscription'
          and v_receipt.event_type in ('customer.subscription.created','customer.subscription.updated',
            'customer.subscription.paused','customer.subscription.resumed','customer.subscription.deleted')
          and o.kind='provider_evidence' and o.provider=v_cfg.provider
          and o.account_id=v_cfg.account_id and o.livemode=v_cfg.livemode
          and o.provider_object_kind='subscription' and o.provider_object_id=v_receipt.object_id
          and o.status in ('incomplete','incomplete_expired','trialing','active','past_due','canceled','unpaid','paused')
          and (o.facts->'proof') ?& array['event_id','invoice_id','verified']
          and ((o.facts->'proof') - array['event_id','invoice_id','verified'])='{}'::jsonb
          and o.facts#>>'{proof,event_id}'=v_receipt.event_id
          and o.facts#>'{proof,invoice_id}'='null'::jsonb
          and o.facts#>>'{proof,verified}'='true'
      ), lifecycle as (
        select o.* from current_observations o
        where o.kind in ('payment_lifecycle','refund_lifecycle','dispute_lifecycle','payout_lifecycle','transfer_lifecycle')
      ), valid_lifecycle as (
        select o.id from lifecycle o
        where o.provider=v_cfg.provider and o.account_id=v_cfg.account_id and o.livemode=v_cfg.livemode
          and o.provider_object_id is not null and o.status is not null
          and o.facts#>>'{proof,provider_object_id}'=o.provider_object_id
          and o.facts#>>'{proof,provider_status}'=o.status
          and o.facts#>>'{proof,observed_at}' is not null
          and o.facts#>>'{proof,collection_count}'='0'
          and o.facts#>'{proof,movement_ids}'='[]'::jsonb
          and o.facts#>>'{proof,movement_ids_truncated}'='false'
          and o.facts#>>'{proof,movement_ids_digest}'='e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
          and ((o.kind='refund_lifecycle' and o.provider_object_kind='refund'
              and o.operation_kind='refund' and o.operation_id=o.provider_object_id
              and o.facts#>>'{proof,provider_object_kind}'='refund'
              and o.facts#>>'{proof,collection_kind}'='refund_balance_transaction'
              and o.status in ('pending','requires_action','failed','canceled'))
            or (o.kind='dispute_lifecycle' and o.provider_object_kind='dispute'
              and o.operation_kind='dispute' and o.operation_id=o.provider_object_id
              and o.facts#>>'{proof,provider_object_kind}'='dispute'
              and o.facts#>>'{proof,collection_kind}'='dispute_balance_transactions'
              and o.status in ('needs_response','under_review','warning_needs_response','warning_under_review',
                'won','lost','prevented','warning_closed')))
      ), missing_watch as (
        select o.id from lifecycle o
        where ((o.kind='refund_lifecycle' and o.status in ('pending','requires_action'))
            or (o.kind='dispute_lifecycle' and o.status not in ('won','lost','prevented','warning_closed')))
          and not exists(select 1 from finance.capture_followups f
            join finance.capture_jobs child on child.followup_id=f.id
            where f.provider=o.provider
              and f.account_id=o.account_id and f.livemode=o.livemode
              and f.operation_kind=o.operation_kind and f.operation_id=o.operation_id
              and f.kind=(case o.operation_kind when 'refund' then 'refund_movement_watch' else 'dispute_movement_watch' end)
              and not child.blocking and f.status in ('pending','leased') and not f.terminal
              and f.collection_complete and f.proof=o.facts->'proof'
              and child.status in ('pending','retryable','leased') and not child.blocking)
      )
      select (v_source.source_kind in ('commission','affiliate_payout_claim')
          and (select count(*) from current_observations)=1
          and (select count(*) from source_candidates)=1)
        or ((select count(*) from valid_lifecycle)>0
          and not exists(select 1 from lifecycle l where not exists(
            select 1 from valid_lifecycle v where v.id=l.id))
          and not exists(select 1 from missing_watch))
        or (v_receipt.id is not null
          and (select count(*) from current_observations)=1
          and (select count(*) from subscription_candidates)=1)
      into v_no_movement_supported;

      if not coalesce(v_no_movement_supported,false) then
        raise exception using errcode='22023',message='No-movement outcome lacks typed, bound provider or source-candidate evidence';
      end if;
    end if;

    v_facts := jsonb_build_object('outcome',v_outcome,'proof_digest',encode(
      extensions.digest(convert_to(coalesce(p_result->'proof','{}'::jsonb)::text,'UTF8'),'sha256'),'hex'),
      'event_count',v_event_count,'cash_movement_count',v_cash_count,
      'observation_count',jsonb_array_length(p_result->'observations'),
      'link_count',jsonb_array_length(p_result->'links'),'followup_count',jsonb_array_length(p_result->'followups'));
    v_digest := extensions.digest(convert_to(v_facts::text,'UTF8'),'sha256');
    insert into finance.capture_stage_results(target_kind,target_id,stage,outcome,safe_code,evidence,evidence_digest)
      values('job',v_job.id,'cash.materialize',v_outcome,v_safe_code,v_facts,v_digest)
      returning id into v_stage_id;
    if v_outcome in ('needs_evidence','unsupported','conflict','needs_review','retryable_failure') then
      v_exception_id := finance.record_exception('capture.materialization.'||v_outcome,null,
        jsonb_build_object('code',case when v_outcome='retryable_failure' then '40001' else '22023' end,
          'sqlstate',case when v_outcome='retryable_failure' then '40001' else '22023' end,
          'path','materialize','reason_code',coalesce(v_safe_code,'capture_'||v_outcome)));
      insert into finance.capture_stage_exceptions(stage_result_id,exception_id) values(v_stage_id,v_exception_id);
      v_exception_ids := jsonb_build_array(v_exception_id);
      insert into finance.capture_attention_items(capture_source_id,job_id,receipt_id,source_kind,
        source_reference,status,safe_code,exception_id)
      values(v_source.id,v_job.id,v_receipt.id,v_source.source_kind,v_source.source_reference,
        v_outcome,coalesce(v_safe_code,'capture_'||v_outcome),v_exception_id);
    end if;
    v_status := case when v_outcome='retryable_failure' then 'retryable'
      when v_outcome in ('needs_evidence','unsupported','conflict','needs_review') then 'attention'
      else 'complete' end;
    if v_job.followup_id is not null and exists(select 1 from finance.capture_followups f
      where f.id=v_job.followup_id and f.status<>'complete') then v_status := 'retryable'; end if;
    update finance.capture_jobs set status=v_status,capture_outcome=v_outcome,safe_code=v_safe_code,
      next_attempt_at=case when v_status='retryable' then coalesce((select f.next_attempt_at
        from finance.capture_followups f where f.id=v_job.followup_id),clock_timestamp()+interval '1 minute') else next_attempt_at end,
      lease_token=null,lease_expires_at=null where id=v_job.id;
    if v_job.followup_id is not null then
      update finance.capture_followups set status=case when v_status='retryable' then 'pending'
          when v_status='attention' then 'attention' else status end,
        lease_token=null,lease_expires_at=null
        where id=v_job.followup_id and status='leased' and lease_token=p_lease_token
          and lease_generation=p_lease_generation and v_status in ('retryable','attention');
    end if;
    perform finance.append_audit('capture.job.materialized','capture_job',v_job.id::text,'{}'::jsonb,
      jsonb_build_object('outcome',v_outcome,'event_count',v_event_count,'cash_movement_count',v_cash_count,
        'exception_count',jsonb_array_length(v_exception_ids)),null);
  exception when others then
    get stacked diagnostics v_error_state = returned_sqlstate,
      v_error_message = message_text,v_error_detail = pg_exception_detail;
  end;

  if v_error_state is not null then
    v_safe_code := case when v_error_state='23505' then 'capture_monetary_conflict'
      when v_error_state in ('40001','40P01','55P03') then 'capture_materialization_retryable'
      else 'capture_materialization_failed' end;
    v_outcome := case when v_error_state='23505' then 'conflict'
      when v_error_state in ('40001','40P01','55P03') then 'retryable_failure' else 'needs_review' end;
    v_status := case when v_outcome='conflict' then 'conflict'
      when v_outcome='retryable_failure' then 'retryable_failure' else 'failed' end;
    v_exception_id := finance.record_exception('capture.materialization.failure',null,
      jsonb_build_object('code',v_error_state,'sqlstate',v_error_state,'path','materialize','reason_code',v_safe_code));
    v_digest := extensions.digest(convert_to(jsonb_build_object('outcome',v_outcome,
      'sqlstate',v_error_state,'safe_code',v_safe_code)::text,'UTF8'),'sha256');
    insert into finance.capture_stage_results(target_kind,target_id,stage,outcome,safe_code,evidence,evidence_digest)
      values('job',v_job.id,'cash.materialize',v_outcome,v_safe_code,
        jsonb_build_object('sqlstate',v_error_state,'error_digest',encode(extensions.digest(
          convert_to(coalesce(v_error_message,'')||':'||coalesce(v_error_detail,''),'UTF8'),'sha256'),'hex')),
        v_digest);
    update finance.capture_jobs set status=case when v_outcome='retryable_failure' then 'retryable' else 'attention' end,
      capture_outcome=v_outcome,safe_code=v_safe_code,next_attempt_at=clock_timestamp()+interval '1 minute',
      lease_token=null,lease_expires_at=null where id=v_job.id;
    if v_job.followup_id is not null then
      update finance.capture_followups set status=case when v_outcome='retryable_failure' then 'pending' else 'attention' end,
        safe_code=v_safe_code,next_attempt_at=clock_timestamp()+interval '1 minute',
        lease_token=null,lease_expires_at=null where id=v_job.followup_id
          and lease_token=p_lease_token and lease_generation=p_lease_generation;
    end if;
    insert into finance.capture_attention_items(capture_source_id,job_id,receipt_id,source_kind,
      source_reference,status,safe_code,exception_id)
    values(v_source.id,v_job.id,v_receipt.id,v_source.source_kind,v_source.source_reference,
      case when v_outcome='conflict' then 'conflict' when v_outcome='retryable_failure' then 'retryable_failure' else 'needs_review' end,
      v_safe_code,v_exception_id);
    v_event_ids := '[]'::jsonb;
    v_transaction_ids := '[]'::jsonb;
    v_event_results := '[]'::jsonb;
    v_exception_ids := jsonb_build_array(v_exception_id);
  end if;

  return jsonb_build_object('status',case when v_error_state is null then v_outcome else v_status end,
    'outcome',v_outcome,'event_ids',v_event_ids,'transaction_ids',v_transaction_ids,
    'exception_ids',v_exception_ids,'exception_count',jsonb_array_length(v_exception_ids),
    'exception_digest',case when jsonb_array_length(v_exception_ids)=0 then null else encode(
      extensions.digest(convert_to(v_exception_ids::text,'UTF8'),'sha256'),'hex') end,
    'event_results',v_event_results,'safe_code',v_safe_code);
end;
$$;

create function finance.capture_receipt_purchase_bindings(p_receipt_id uuid)
returns table(source_reference text, capture_source_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with receipt as (
    select r.id,r.provider,r.book_account_id,r.livemode,r.object_id
    from finance.webhook_receipts r where r.id=p_receipt_id
  ), purchase_facts as (
    select s.id,s.source_reference,s.observed_at,
      s.facts->>'stripe_invoice_id' as invoice_id,
      s.facts->>'stripe_checkout_session_id' as checkout_session_id,
      s.facts->>'stripe_payment_intent_id' as payment_intent_id
    from finance.capture_sources s
    where s.source_kind='purchase' and s.facts->>'purchase_id'=s.source_reference
  ), matched as (
    select p.source_reference,p.id as capture_source_id,p.observed_at
    from purchase_facts p cross join receipt r
    where r.object_id=p.invoice_id or r.object_id=p.checkout_session_id or r.object_id=p.payment_intent_id
      or exists (
        select 1 from finance.capture_operation_links l
        where l.receipt_id=r.id and l.provider=r.provider and l.account_id=r.book_account_id
          and l.livemode=r.livemode and (
            (l.left_kind='invoice' and l.left_id=p.invoice_id)
            or (l.right_kind='invoice' and l.right_id=p.invoice_id)
            or (l.left_kind='checkout_session' and l.left_id=p.checkout_session_id)
            or (l.right_kind='checkout_session' and l.right_id=p.checkout_session_id)
            or (l.left_kind='payment_intent' and l.left_id=p.payment_intent_id)
            or (l.right_kind='payment_intent' and l.right_id=p.payment_intent_id)
          )
      )
      or exists (
        select 1 from finance.capture_operation_links l
        join finance.source_events se on se.id=l.event_id
        left join finance.transactions t on t.source_event_id=se.id
        where l.receipt_id=r.id and l.event_id is not null
          and l.provider=r.provider and l.account_id=r.book_account_id and l.livemode=r.livemode
          and se.source_provider=r.provider and se.source_account_id=r.book_account_id
          and se.source_livemode=r.livemode
          and (se.source_references->>'invoice_id'=p.invoice_id or t.invoice_id=p.invoice_id
            or se.source_references->>'payment_intent_id'=p.payment_intent_id)
      )
      or exists (
        select 1 from finance.capture_operation_links receipt_link
        join finance.capture_operation_links purchase_link
          on purchase_link.event_id=receipt_link.event_id
        where receipt_link.receipt_id=r.id and receipt_link.event_id is not null
          and receipt_link.provider=r.provider and receipt_link.account_id=r.book_account_id
          and receipt_link.livemode=r.livemode
          and purchase_link.provider=r.provider and purchase_link.account_id=r.book_account_id
          and purchase_link.livemode=r.livemode and purchase_link.link_kind='source_binding'
          and purchase_link.left_kind='purchase' and purchase_link.left_id=p.source_reference
      )
  )
  select distinct on (m.source_reference) m.source_reference,m.capture_source_id
  from matched m
  order by m.source_reference,m.observed_at desc,m.capture_source_id desc
$$;

create function finance.capture_bind_webhook_purchase_sources(p_receipt_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_receipt finance.webhook_receipts%rowtype;
  v_count integer;
begin
  select * into strict v_receipt from finance.webhook_receipts where id=p_receipt_id;
  select count(*) into v_count from finance.capture_receipt_purchase_bindings(p_receipt_id);
  if v_count>1 then return v_count; end if;
  insert into finance.capture_operation_links(capture_source_id,receipt_id,link_kind,provider,
    account_id,livemode,left_kind,left_id,right_kind,right_id,identity_equivalent,facts_digest)
  select v_receipt.capture_source_id,v_receipt.id,'source_binding',v_receipt.provider,
    v_receipt.book_account_id,v_receipt.livemode,'webhook_event',v_receipt.event_id,
    'purchase',b.source_reference,false,
    extensions.digest(convert_to(jsonb_build_object('receipt_id',v_receipt.id,
      'event_id',v_receipt.event_id,'purchase_id',b.source_reference,
      'binding_contract','verified_purchase_provider_reference_v1')::text,'UTF8'),'sha256')
  from finance.capture_receipt_purchase_bindings(p_receipt_id) b
  on conflict do nothing;
  return v_count;
end;
$$;

create function public.finance_capture_finish_webhook(
  p_receipt_id uuid,
  p_lease_token uuid,
  p_lease_generation integer,
  p_domain_outcome text,
  p_finance_outcome text,
  p_safe_code text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_receipt finance.webhook_receipts%rowtype;
  v_job finance.capture_jobs%rowtype;
  v_source finance.capture_sources%rowtype;
  v_exception_id uuid;
  v_exception_ids jsonb := '[]'::jsonb;
  v_stage_id uuid;
  v_evidence jsonb;
  v_evidence_digest bytea;
  v_blocked_count integer := 0;
  v_terminal_blocked_count integer := 0;
  v_purchase_binding_count integer := 0;
  v_blocked_digest bytea;
  v_domain_blocked boolean := false;
  v_success_finance boolean := false;
  v_status text;
  v_facts jsonb;
begin
  perform finance.capture_require_service_role();
  if p_receipt_id is null or p_lease_token is null or p_lease_generation is null or p_lease_generation<1
    or p_domain_outcome not in ('completed','no_op','retryable_failure','needs_review')
    or p_finance_outcome not in ('pending','ingested','zero_fact','no_movement','needs_evidence',
      'unsupported','conflict','needs_review','retryable_failure')
    or (p_safe_code is not null and p_safe_code !~ '^[a-z][a-z0-9_.-]{0,79}$') then
    raise exception 'Invalid finance webhook finish request' using errcode = '22023';
  end if;
  select * into v_receipt from finance.webhook_receipts where id=p_receipt_id for update;
  if not found or v_receipt.status<>'processing' or v_receipt.lease_token is distinct from p_lease_token
    or v_receipt.lease_generation is distinct from p_lease_generation
    or v_receipt.lease_expires_at<=clock_timestamp() then
    return jsonb_build_object('status','stale','receipt_id',p_receipt_id,
      'job_id',case when v_receipt.id is null then null else v_receipt.job_id end,
      'domain_outcome',case when v_receipt.id is null then 'pending' else v_receipt.domain_outcome end,
      'finance_outcome',case when v_receipt.id is null then 'pending' else v_receipt.finance_outcome end,
      'exception_ids','[]'::jsonb);
  end if;
  select * into strict v_job from finance.capture_jobs where id=v_receipt.job_id for update;
  select * into strict v_source from finance.capture_sources where id=v_receipt.capture_source_id;

  if p_finance_outcome='pending' then
    if v_receipt.domain_outcome is distinct from p_domain_outcome
      and v_receipt.domain_outcome not in ('pending','retryable_failure') then
      v_exception_id := finance.record_exception('capture.webhook.checkpoint_conflict',null,
        jsonb_build_object('code','23505','sqlstate','23505','path','domain_outcome','reason_code','webhook_checkpoint_conflict'));
      insert into finance.capture_attention_items(capture_source_id,job_id,receipt_id,source_kind,
        source_reference,status,safe_code,exception_id)
      values(v_source.id,v_job.id,v_receipt.id,v_source.source_kind,v_source.source_reference,
        'needs_review','webhook_checkpoint_conflict',v_exception_id);
      update finance.webhook_receipts set status='attention',domain_outcome='needs_review',
        safe_code='webhook_checkpoint_conflict',lease_token=null,lease_expires_at=null where id=v_receipt.id;
      return jsonb_build_object('status','incomplete','receipt_id',v_receipt.id,'job_id',v_job.id,
        'domain_outcome','needs_review','finance_outcome',v_receipt.finance_outcome,
        'exception_ids',jsonb_build_array(v_exception_id));
    end if;
    v_evidence := jsonb_build_object('domain_outcome',p_domain_outcome,'safe_code',p_safe_code);
    v_evidence_digest := extensions.digest(convert_to(v_evidence::text,'UTF8'),'sha256');
    insert into finance.capture_stage_results(target_kind,target_id,stage,outcome,safe_code,evidence,evidence_digest)
      values('receipt',v_receipt.id,'webhook.domain_dispatch',p_domain_outcome,p_safe_code,v_evidence,v_evidence_digest)
      on conflict do nothing;
    update finance.webhook_receipts set domain_outcome=p_domain_outcome,safe_code=p_safe_code,
      status=case when p_domain_outcome='needs_review' then 'attention'
        when p_domain_outcome='retryable_failure' then 'pending' else 'processing' end,
      lease_token=case when p_domain_outcome in ('completed','no_op') then lease_token else null end,
      lease_expires_at=case when p_domain_outcome in ('completed','no_op') then lease_expires_at else null end
      where id=v_receipt.id;
    if p_domain_outcome in ('retryable_failure','needs_review') then
      select coalesce(jsonb_agg(distinct x.exception_id),'[]'::jsonb) into v_exception_ids
        from finance.capture_stage_results s join finance.capture_stage_exceptions x on x.stage_result_id=s.id
        where s.target_kind='domain_source' and s.source_kind='purchase'
          and s.outcome in ('retryable_failure','needs_review')
          and exists(select 1 from finance.capture_operation_links l where l.receipt_id=v_receipt.id
            and l.link_kind='source_binding' and ((l.left_kind='purchase' and l.left_id=s.source_reference)
              or (l.right_kind='purchase' and l.right_id=s.source_reference)));
      return jsonb_build_object('status','incomplete','receipt_id',v_receipt.id,'job_id',v_job.id,
        'domain_outcome',p_domain_outcome,'finance_outcome',v_receipt.finance_outcome,
        'exception_ids',v_exception_ids);
    end if;
    perform finance.append_audit('capture.webhook.checkpoint','webhook_receipt',v_receipt.id::text,'{}'::jsonb,
      jsonb_build_object('domain_outcome',p_domain_outcome,'finance_outcome','pending','job_id',v_job.id),null);
    return jsonb_build_object('status','incomplete','receipt_id',v_receipt.id,'job_id',v_job.id,
      'domain_outcome',p_domain_outcome,'finance_outcome',v_receipt.finance_outcome,'exception_ids','[]'::jsonb);
  end if;

  v_success_finance := p_finance_outcome in ('ingested','zero_fact','no_movement');
  if not v_success_finance then
    select coalesce(jsonb_agg(distinct x.exception_id),'[]'::jsonb) into v_exception_ids
      from finance.capture_stage_results s join finance.capture_stage_exceptions x on x.stage_result_id=s.id
      where s.target_kind='job' and s.target_id=v_job.id and s.stage='cash.materialize';
    if jsonb_array_length(v_exception_ids)=0 then
      v_exception_id := finance.record_exception('capture.webhook.finance_incomplete',null,
        jsonb_build_object('code','22023','sqlstate','22023','path','finance_outcome','reason_code',coalesce(p_safe_code,'finance_outcome_incomplete')));
      v_exception_ids := jsonb_build_array(v_exception_id);
    end if;
    if p_domain_outcome in ('completed','no_op') then
      v_evidence := jsonb_build_object('domain_outcome',p_domain_outcome,'safe_code',p_safe_code);
      v_evidence_digest := extensions.digest(convert_to(v_evidence::text,'UTF8'),'sha256');
      insert into finance.capture_stage_results(target_kind,target_id,stage,outcome,safe_code,evidence,evidence_digest)
        values('receipt',v_receipt.id,'webhook.domain_dispatch',p_domain_outcome,p_safe_code,v_evidence,v_evidence_digest)
        on conflict do nothing;
    end if;
    update finance.webhook_receipts set domain_outcome=p_domain_outcome,finance_outcome=p_finance_outcome,
      safe_code=p_safe_code,status=case when p_finance_outcome='retryable_failure' then 'pending' else 'attention' end,
      lease_token=null,lease_expires_at=null where id=v_receipt.id;
    perform finance.append_audit('capture.webhook.incomplete','webhook_receipt',v_receipt.id::text,'{}'::jsonb,
      jsonb_build_object('domain_outcome',p_domain_outcome,'finance_outcome',p_finance_outcome,
        'safe_code',coalesce(p_safe_code,'finance_outcome_incomplete'),'exception_count',jsonb_array_length(v_exception_ids)),null);
    return jsonb_build_object('status','incomplete','receipt_id',v_receipt.id,'job_id',v_job.id,
      'domain_outcome',p_domain_outcome,'finance_outcome',p_finance_outcome,'exception_ids',v_exception_ids);
  end if;

  if v_receipt.domain_outcome not in ('completed','no_op')
    or v_receipt.domain_outcome is distinct from p_domain_outcome
    or not exists(select 1 from finance.capture_stage_results s where s.target_kind='receipt'
      and s.target_id=v_receipt.id and s.stage='webhook.domain_dispatch'
      and s.outcome=p_domain_outcome) then
    return jsonb_build_object('status','incomplete','receipt_id',v_receipt.id,'job_id',v_job.id,
      'domain_outcome',v_receipt.domain_outcome,'finance_outcome',v_receipt.finance_outcome,
      'exception_ids','[]'::jsonb);
  end if;
  if v_job.status<>'complete' or v_job.capture_outcome is distinct from p_finance_outcome
    or not exists(select 1 from finance.capture_stage_results s where s.target_kind='job'
      and s.target_id=v_job.id and s.stage='cash.materialize' and s.outcome=p_finance_outcome) then
    return jsonb_build_object('status','incomplete','receipt_id',v_receipt.id,'job_id',v_job.id,
      'domain_outcome',v_receipt.domain_outcome,'finance_outcome',coalesce(v_job.capture_outcome,v_receipt.finance_outcome),
      'exception_ids','[]'::jsonb);
  end if;

  v_purchase_binding_count := finance.capture_bind_webhook_purchase_sources(v_receipt.id);
  if v_purchase_binding_count>1 then
    v_exception_id := finance.record_exception('capture.webhook.purchase_binding_ambiguous',null,
      jsonb_build_object('code','23505','sqlstate','23505','path','purchase_binding',
        'reason_code','webhook_purchase_binding_ambiguous'));
    insert into finance.capture_attention_items(capture_source_id,job_id,receipt_id,source_kind,
      source_reference,status,safe_code,exception_id)
    values(v_source.id,v_job.id,v_receipt.id,v_source.source_kind,v_source.source_reference,
      'needs_review','webhook_purchase_binding_ambiguous',v_exception_id);
    update finance.webhook_receipts set status='attention',finance_outcome=p_finance_outcome,
      safe_code='webhook_purchase_binding_ambiguous',lease_token=null,lease_expires_at=null
      where id=v_receipt.id;
    perform finance.append_audit('capture.webhook.purchase_binding_ambiguous','webhook_receipt',
      v_receipt.id::text,'{}'::jsonb,jsonb_build_object('purchase_candidate_count',v_purchase_binding_count),null);
    return jsonb_build_object('status','incomplete','receipt_id',v_receipt.id,'job_id',v_job.id,
      'domain_outcome',v_receipt.domain_outcome,'finance_outcome',p_finance_outcome,
      'exception_ids',jsonb_build_array(v_exception_id));
  end if;

  select count(*) filter (where coalesce(latest.outcome,'pending') not in ('recorded','ineligible','no_op')),
    count(*) filter (where coalesce(latest.outcome,'pending') not in ('recorded','ineligible','no_op','pending','retryable_failure'))
    into v_blocked_count,v_terminal_blocked_count
  from finance.capture_required_domain_stages r
  left join lateral (
    select s.outcome from finance.capture_stage_results s
    where s.target_kind='domain_source' and s.source_kind=r.source_kind
      and s.source_reference=r.source_reference and s.stage=r.stage
    order by s.created_at desc,s.id desc limit 1
  ) latest on true
  where exists(select 1 from finance.capture_operation_links l where l.receipt_id=v_receipt.id
    and l.link_kind='source_binding' and l.left_kind='webhook_event'
    and l.left_id=v_receipt.event_id and l.right_kind='purchase' and l.right_id=r.source_reference);
  if v_blocked_count>0 then
    select extensions.digest(convert_to(coalesce(jsonb_agg(jsonb_build_object('source_kind',r.source_kind,
      'source_reference',r.source_reference,'stage',r.stage,'outcome',latest.outcome) order by r.source_reference,r.stage)::text,'[]'),'UTF8'),'sha256')
      into v_blocked_digest
    from finance.capture_required_domain_stages r
    left join lateral (
      select s.outcome from finance.capture_stage_results s where s.target_kind='domain_source'
        and s.source_kind=r.source_kind and s.source_reference=r.source_reference and s.stage=r.stage
      order by s.created_at desc,s.id desc limit 1
    ) latest on true
    where exists(select 1 from finance.capture_operation_links l where l.receipt_id=v_receipt.id
      and l.link_kind='source_binding' and l.left_kind='webhook_event'
        and l.left_id=v_receipt.event_id and l.right_kind='purchase' and l.right_id=r.source_reference)
      and coalesce(latest.outcome,'pending') not in ('recorded','ineligible','no_op');
    select coalesce(jsonb_agg(distinct x.exception_id) filter (where x.exception_id is not null),'[]'::jsonb)
      into v_exception_ids
      from finance.capture_required_domain_stages r
      left join lateral (
        select s.id,s.outcome from finance.capture_stage_results s where s.target_kind='domain_source'
          and s.source_kind=r.source_kind and s.source_reference=r.source_reference and s.stage=r.stage
        order by s.created_at desc,s.id desc limit 1
      ) latest on true
      left join finance.capture_stage_exceptions x on x.stage_result_id=latest.id
      where exists(select 1 from finance.capture_operation_links l where l.receipt_id=v_receipt.id
        and l.link_kind='source_binding' and l.left_kind='webhook_event'
          and l.left_id=v_receipt.event_id and l.right_kind='purchase' and l.right_id=r.source_reference)
        and coalesce(latest.outcome,'pending') not in ('recorded','ineligible','no_op');
    if v_terminal_blocked_count>0 and jsonb_array_length(v_exception_ids)=0 then
      v_exception_id := finance.record_exception('capture.domain.required_unresolved',null,
        jsonb_build_object('code','22023','sqlstate','22023','path','stage','reason_code','required_domain_stage_unresolved'));
      v_exception_ids := jsonb_build_array(v_exception_id);
    end if;
    v_evidence := jsonb_build_object('required_stage_count',v_blocked_count,
      'terminal_stage_count',v_terminal_blocked_count,
      'required_stage_digest',encode(v_blocked_digest,'hex'));
    v_evidence_digest := extensions.digest(convert_to(v_evidence::text,'UTF8'),'sha256');
    insert into finance.capture_stage_results(target_kind,target_id,stage,outcome,safe_code,evidence,evidence_digest)
      values('receipt',v_receipt.id,
        case when v_terminal_blocked_count>0 then 'webhook.required_domain_blocked' else 'webhook.required_domain_pending' end,
        case when v_terminal_blocked_count>0 then 'needs_review' else 'retryable_failure' end,
        case when v_terminal_blocked_count>0 then 'required_domain_stage_unresolved' else 'required_domain_stage_pending' end,
        v_evidence,v_evidence_digest) on conflict do nothing
      returning id into v_stage_id;
    if v_stage_id is null then
      select id into v_stage_id from finance.capture_stage_results where target_kind='receipt'
        and target_id=v_receipt.id
        and stage=(case when v_terminal_blocked_count>0 then 'webhook.required_domain_blocked' else 'webhook.required_domain_pending' end)
        and outcome=(case when v_terminal_blocked_count>0 then 'needs_review' else 'retryable_failure' end)
        and evidence_digest=v_evidence_digest limit 1;
    end if;
    if jsonb_array_length(v_exception_ids)>0 then
      insert into finance.capture_stage_exceptions(stage_result_id,exception_id)
        select v_stage_id,(value#>>'{}')::uuid from jsonb_array_elements(v_exception_ids) as e(value)
        on conflict do nothing;
    end if;
    if v_terminal_blocked_count>0 then
      insert into finance.capture_attention_items(capture_source_id,job_id,receipt_id,source_kind,
        source_reference,status,safe_code,exception_id)
      values(v_source.id,v_job.id,v_receipt.id,v_source.source_kind,v_source.source_reference,
        'needs_review','required_domain_stage_unresolved',(v_exception_ids->>0)::uuid);
      update finance.webhook_receipts set finance_outcome=p_finance_outcome,status='attention',
        safe_code='required_domain_stage_unresolved',lease_token=null,lease_expires_at=null
        where id=v_receipt.id;
    else
      update finance.webhook_receipts set domain_outcome=p_domain_outcome,finance_outcome=p_finance_outcome,
        status='pending',safe_code='required_domain_stage_pending',
        next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,5*(2^least(attempt_count,9))::integer)),
        lease_token=null,lease_expires_at=null where id=v_receipt.id;
      perform finance.append_audit('capture.webhook.required_domain_pending','webhook_receipt',
        v_receipt.id::text,'{}'::jsonb,jsonb_build_object('required_stage_count',v_blocked_count,
          'required_stage_digest',encode(v_blocked_digest,'hex'),'finance_outcome',p_finance_outcome),null);
    end if;
    return jsonb_build_object('status','incomplete','receipt_id',v_receipt.id,'job_id',v_job.id,
      'domain_outcome',v_receipt.domain_outcome,'finance_outcome',p_finance_outcome,
      'exception_ids',v_exception_ids);
  end if;

  if p_finance_outcome='no_movement' and exists(
    select 1 from finance.capture_observations o where o.job_id=v_job.id
      and ((o.kind='refund_lifecycle' and o.status in ('pending','requires_action'))
        or (o.kind='dispute_lifecycle' and o.status not in ('won','lost','prevented','warning_closed')))
      and not exists(select 1 from finance.capture_followups f where f.provider=o.provider
        and f.account_id=o.account_id and f.livemode=o.livemode and f.operation_id=o.operation_id
        and f.kind=(case o.operation_kind when 'refund' then 'refund_movement_watch' else 'dispute_movement_watch' end))
  ) then
    v_exception_id := finance.record_exception('capture.webhook.future_watch_missing',null,
      jsonb_build_object('code','22023','sqlstate','22023','path','followup',
        'reason_code','future_movement_watch_missing'));
    insert into finance.capture_attention_items(capture_source_id,job_id,receipt_id,source_kind,
      source_reference,status,safe_code,exception_id)
    values(v_source.id,v_job.id,v_receipt.id,v_source.source_kind,v_source.source_reference,
      'needs_review','future_movement_watch_missing',v_exception_id);
    update finance.webhook_receipts set status='attention',finance_outcome=p_finance_outcome,
      safe_code='future_movement_watch_missing',lease_token=null,lease_expires_at=null
      where id=v_receipt.id;
    return jsonb_build_object('status','incomplete','receipt_id',v_receipt.id,'job_id',v_job.id,
      'domain_outcome',v_receipt.domain_outcome,'finance_outcome',v_receipt.finance_outcome,
      'exception_ids',jsonb_build_array(v_exception_id));
  end if;

  update finance.webhook_receipts set status='complete',domain_outcome=p_domain_outcome,
    finance_outcome=p_finance_outcome,safe_code=p_safe_code,completed_at=clock_timestamp(),
    lease_token=null,lease_expires_at=null where id=v_receipt.id;
  perform finance.append_audit('capture.webhook.completed','webhook_receipt',v_receipt.id::text,'{}'::jsonb,
    jsonb_build_object('domain_outcome',p_domain_outcome,'finance_outcome',p_finance_outcome,
      'job_id',v_job.id,'exception_count',0),null);
  return jsonb_build_object('status','complete','receipt_id',v_receipt.id,'job_id',v_job.id,
    'domain_outcome',p_domain_outcome,'finance_outcome',p_finance_outcome,'exception_ids','[]'::jsonb);
end;
$$;


-- DATA-ONLY FRAGMENT for integration in 20261220010000_finance_capture_core.sql.
-- Do not execute this file directly. It assumes the V2/core tables and finance
-- permission/audit helpers already exist. No direct table access is granted.
--
-- Capture detail exposes every linked canonical event in deterministic order,
-- bounded to 25 payloads with a decimal-string total count and truncation flag.

create or replace function public.finance_get_capture_detail(
  p_capture_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text;
  v_source finance.capture_sources%rowtype;
  v_job finance.capture_jobs%rowtype;
  v_receipt finance.webhook_receipts%rowtype;
  v_operation finance.economic_operations%rowtype;
  v_event finance.source_events%rowtype;
  v_transaction finance.transactions%rowtype;
  v_required_stage text;
  v_stage_outcome text;
  v_job_ids uuid[] := array[]::uuid[];
  v_receipt_ids uuid[] := array[]::uuid[];
  v_operation_ids uuid[] := array[]::uuid[];
  v_event_ids uuid[] := array[]::uuid[];
  v_event_input jsonb;
  v_canonical_event jsonb;
  v_event_count bigint := 0;
  v_accepted_events jsonb := '[]'::jsonb;
  v_link_count bigint := 0;
  v_observation_count bigint := 0;
  v_stage_count bigint := 0;
  v_exception_count bigint := 0;
  v_attempt_count bigint := 0;
  v_links jsonb := '[]'::jsonb;
  v_observations jsonb := '[]'::jsonb;
  v_stages jsonb := '[]'::jsonb;
  v_exceptions jsonb := '[]'::jsonb;
  v_attempts jsonb := '[]'::jsonb;
  v_result jsonb;
begin
  if auth.uid() is null
    or not (
      coalesce(private.finance_has_permission('transactions.read'), false)
      or coalesce(private.finance_has_permission('ledger.read'), false)
    ) then
    raise exception 'Finance capture detail read permission required' using errcode = '42501';
  end if;
  v_reason := finance.finance_required_reason(p_reason);
  if p_capture_id is null then
    raise exception 'A capture source identifier is required' using errcode = '22023';
  end if;

  select s.* into v_source
  from finance.capture_sources as s
  where s.id = p_capture_id;
  if not found then
    perform finance.append_audit(
      'finance.read.capture_detail', 'capture_source', p_capture_id::text,
      '{}'::jsonb, jsonb_build_object('rpc','finance_get_capture_detail','status','not_found'), v_reason
    );
    return jsonb_build_object('status','not_found');
  end if;

  select coalesce(array_agg(j.id order by j.id), array[]::uuid[])
    into v_job_ids
  from finance.capture_jobs as j
  where j.capture_source_id = v_source.id;

  select coalesce(array_agg(r.id order by r.id), array[]::uuid[])
    into v_receipt_ids
  from finance.webhook_receipts as r
  where r.capture_source_id = v_source.id
     or r.job_id = any(v_job_ids);

  select j.* into v_job
  from finance.capture_jobs as j
  where j.capture_source_id = v_source.id and j.followup_id is null
  order by j.created_at, j.id
  limit 1;

  select r.* into v_receipt
  from finance.webhook_receipts as r
  where (v_job.id is not null and r.job_id = v_job.id)
     or (v_job.id is null and r.capture_source_id = v_source.id)
  order by r.first_received_at desc, r.id desc
  limit 1;

  select coalesce(array_agg(distinct l.operation_id order by l.operation_id), array[]::uuid[])
    into v_operation_ids
  from finance.capture_operation_links as l
  where (l.capture_source_id = v_source.id or l.receipt_id = any(v_receipt_ids))
    and l.operation_id is not null;

  if cardinality(v_operation_ids) = 1 then
    select o.* into v_operation
    from finance.economic_operations as o
    where o.id = v_operation_ids[1];
  end if;

  select coalesce(array_agg(distinct q.event_id order by q.event_id), array[]::uuid[])
    into v_event_ids
  from (
    select j.event_id
    from finance.capture_jobs as j
    where j.id = any(v_job_ids) and j.event_id is not null
    union all
    select l.event_id
    from finance.capture_operation_links as l
    where (l.capture_source_id = v_source.id
      or l.receipt_id = any(v_receipt_ids)
      or l.operation_id = any(v_operation_ids))
      and l.event_id is not null
    union all
    select o.event_id
    from finance.capture_observations as o
    where (o.capture_source_id = v_source.id
      or o.job_id = any(v_job_ids)
      or o.receipt_id = any(v_receipt_ids))
      and o.event_id is not null
    union all
    select eo.event_id
    from finance.economic_operations as eo
    where eo.id = any(v_operation_ids)
  ) as q;

  select count(*) into v_event_count
  from finance.source_events as se
  where se.id = any(v_event_ids);

  for v_event in
    select se.*
    from finance.source_events as se
    where se.id = any(v_event_ids)
    order by se.occurred_at, se.id
    limit 25
  loop
    select t.* into strict v_transaction
    from finance.transactions as t
    where t.source_event_id = v_event.id;

    v_event_input := jsonb_build_object(
      'schema_version', v_event.schema_version,
      'event_key', v_event.event_key,
      'event_type', v_event.event_type,
      'occurred_at', to_char(v_event.occurred_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'source', jsonb_build_object(
        'provider',v_event.source_provider,
        'account_id',v_event.source_account_id,
        'livemode',v_event.source_livemode,
        'record_kind',v_event.source_record_kind,
        'record_id',v_event.source_record_id,
        'references',v_event.source_references
      ),
      'transaction', jsonb_build_object(
        'original_order_id',v_transaction.original_order_id,
        'invoice_id',v_transaction.invoice_id,
        'payment_processor_transaction_id',v_transaction.payment_processor_transaction_id,
        'customer_account_id',v_transaction.customer_account_id,
        'seller_account_id',v_transaction.seller_account_id,
        'professional_account_id',v_transaction.professional_account_id,
        'affiliate_account_id',v_transaction.affiliate_account_id,
        'vendor_account_id',v_transaction.vendor_account_id,
        'product_or_service_id',v_transaction.product_or_service_id,
        'membership_subscription_id',v_transaction.membership_subscription_id,
        'currency_code',v_transaction.currency_code,
        'gross_amount_minor',v_transaction.gross_amount_minor::text,
        'discount_amount_minor',case when v_transaction.discount_amount_minor is null then null else v_transaction.discount_amount_minor::text end,
        'promotional_adjustment_minor',case when v_transaction.promotional_adjustment_minor is null then null else v_transaction.promotional_adjustment_minor::text end,
        'tax_amount_minor',case when v_transaction.tax_amount_minor is null then null else v_transaction.tax_amount_minor::text end,
        'shipping_amount_minor',case when v_transaction.shipping_amount_minor is null then null else v_transaction.shipping_amount_minor::text end,
        'processing_fee_minor',case when v_transaction.processing_fee_minor is null then null else v_transaction.processing_fee_minor::text end,
        'fee_basis',v_transaction.fee_basis,
        'compensation_rule_version',v_transaction.compensation_rule_version,
        'policy_version',v_transaction.policy_version,
        'refund_amount_minor',case when v_transaction.refund_amount_minor is null then null else v_transaction.refund_amount_minor::text end,
        'chargeback_amount_minor',case when v_transaction.chargeback_amount_minor is null then null else v_transaction.chargeback_amount_minor::text end,
        'payment_confirmed_at',case when v_transaction.payment_confirmed_at is null then null
          else to_char(v_transaction.payment_confirmed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end,
        'references',v_transaction.additional_references
      ),
      'allocations',coalesce((
        select jsonb_agg(jsonb_build_object(
          'allocation_type',a.allocation_type,
          'amount_minor',a.amount_minor::text,
          'source_reference',a.source_reference
        ) order by a.allocation_type,a.amount_minor,coalesce(a.source_reference,''))
        from finance.allocations as a
        where a.transaction_id = v_transaction.id
      ),'[]'::jsonb)
    );

    if v_event.schema_version = 2 then
      v_event_input := v_event_input || jsonb_build_object(
        'processor_components',coalesce((
          select jsonb_agg(jsonb_build_object(
            'component_id',pc.component_id,
            'kind',pc.kind,
            'amount_minor',case when pc.amount_minor is null then null else pc.amount_minor::text end,
            'currency_code',pc.currency_code,
            'provider_balance_transaction_id',pc.provider_balance_transaction_id,
            'basis',pc.basis
          ) order by case pc.kind when 'principal' then 1 when 'fee' then 2 else 3 end,pc.component_id)
          from finance.processor_components as pc
          where pc.source_event_id = v_event.id
        ),'[]'::jsonb)
      );
    end if;

    v_canonical_event := finance.canonical_event(v_event_input);
    if extensions.digest(convert_to((v_canonical_event - 'event_key')::text,'UTF8'),'sha256')
        is distinct from v_event.payload_hash then
      raise exception 'Stored finance event failed canonical payload integrity verification'
        using errcode = '55000';
    end if;
    v_accepted_events := v_accepted_events || jsonb_build_array(v_canonical_event);
  end loop;

  select count(*) into v_link_count
  from finance.capture_operation_links as l
  where l.capture_source_id = v_source.id
     or l.receipt_id = any(v_receipt_ids)
     or l.operation_id = any(v_operation_ids)
     or l.event_id = any(v_event_ids);

  select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]'::jsonb)
    into v_links
  from (
    select jsonb_build_object(
      'link_id',l.id,'kind',l.link_kind,'provider',l.provider,'account_id',l.account_id,
      'livemode',l.livemode,'left_kind',l.left_kind,'left_id',l.left_id,
      'right_kind',l.right_kind,'right_id',l.right_id,
      'identity_equivalent',l.identity_equivalent,
      'created_at',to_char(l.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) as item,l.created_at,l.id
    from finance.capture_operation_links as l
    where l.capture_source_id = v_source.id
       or l.receipt_id = any(v_receipt_ids)
       or l.operation_id = any(v_operation_ids)
       or l.event_id = any(v_event_ids)
    order by l.created_at desc,l.id desc
    limit 25
  ) as q;

  select count(*) into v_observation_count
  from finance.capture_observations as o
  where o.capture_source_id = v_source.id
     or o.job_id = any(v_job_ids)
     or o.receipt_id = any(v_receipt_ids)
     or o.event_id = any(v_event_ids);

  select coalesce(jsonb_agg(q.item order by q.observed_at desc,q.id desc),'[]'::jsonb)
    into v_observations
  from (
    select jsonb_build_object(
      'observation_id',o.observation_id,'kind',o.kind,'provider',o.provider,
      'account_id',o.account_id,'livemode',o.livemode,
      'object_kind',o.provider_object_kind,'object_id',o.provider_object_id,
      'occurred_at',case when o.occurred_at is null then null else
        to_char(o.occurred_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end,
      'status',o.status,
      'amount_minor',case when o.amount_minor is null then null else o.amount_minor::text end,
      'currency_code',o.currency_code,
      'proof',case when jsonb_typeof(o.facts->'proof') = 'object' then o.facts->'proof' else null end
    ) as item,o.observed_at,o.id
    from finance.capture_observations as o
    where o.capture_source_id = v_source.id
       or o.job_id = any(v_job_ids)
       or o.receipt_id = any(v_receipt_ids)
       or o.event_id = any(v_event_ids)
    order by o.observed_at desc,o.id desc
    limit 25
  ) as q;

  select count(*) into v_stage_count
  from finance.capture_stage_results as sr
  where (sr.target_kind = 'job' and sr.target_id = any(v_job_ids))
     or (sr.target_kind = 'receipt' and sr.target_id = any(v_receipt_ids))
     or (sr.target_kind = 'domain_source' and sr.target_id = v_source.id
       and sr.source_kind = v_source.source_kind and sr.source_reference = v_source.source_reference);

  select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]'::jsonb)
    into v_stages
  from (
    select jsonb_build_object(
      'stage_id',sr.id,'target_kind',sr.target_kind,'target_id',sr.target_id,
      'stage',sr.stage,'outcome',sr.outcome,'safe_code',sr.safe_code,
      'evidence',sr.evidence,
      'created_at',to_char(sr.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) as item,sr.created_at,sr.id
    from finance.capture_stage_results as sr
    where (sr.target_kind = 'job' and sr.target_id = any(v_job_ids))
       or (sr.target_kind = 'receipt' and sr.target_id = any(v_receipt_ids))
       or (sr.target_kind = 'domain_source' and sr.target_id = v_source.id
         and sr.source_kind = v_source.source_kind and sr.source_reference = v_source.source_reference)
    order by sr.created_at desc,sr.id desc
    limit 25
  ) as q;

  select count(*) into v_exception_count
  from finance.exceptions as e
  where e.event_id = any(v_event_ids)
     or e.id in (
       select ai.exception_id from finance.capture_attention_items as ai
       where ai.capture_source_id = v_source.id or ai.job_id = any(v_job_ids)
          or ai.receipt_id = any(v_receipt_ids) or ai.operation_id = any(v_operation_ids)
          or ai.event_id = any(v_event_ids)
     )
     or e.id in (
       select cse.exception_id
       from finance.capture_stage_exceptions as cse
       join finance.capture_stage_results as sr on sr.id = cse.stage_result_id
       where (sr.target_kind = 'job' and sr.target_id = any(v_job_ids))
          or (sr.target_kind = 'receipt' and sr.target_id = any(v_receipt_ids))
          or (sr.target_kind = 'domain_source' and sr.target_id = v_source.id
            and sr.source_kind = v_source.source_kind and sr.source_reference = v_source.source_reference)
     );

  select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]'::jsonb)
    into v_exceptions
  from (
    select jsonb_build_object(
      'exception_id',e.id,'category',e.category,
      'safe_code',case when e.details->>'reason_code' ~ '^[a-z][a-z0-9_.-]{0,79}$'
        then e.details->>'reason_code' else null end,
      'created_at',to_char(e.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) as item,e.created_at,e.id
    from finance.exceptions as e
    where e.event_id = any(v_event_ids)
       or e.id in (
         select ai.exception_id from finance.capture_attention_items as ai
         where ai.capture_source_id = v_source.id or ai.job_id = any(v_job_ids)
            or ai.receipt_id = any(v_receipt_ids) or ai.operation_id = any(v_operation_ids)
            or ai.event_id = any(v_event_ids)
       )
       or e.id in (
         select cse.exception_id
         from finance.capture_stage_exceptions as cse
         join finance.capture_stage_results as sr on sr.id = cse.stage_result_id
         where (sr.target_kind = 'job' and sr.target_id = any(v_job_ids))
            or (sr.target_kind = 'receipt' and sr.target_id = any(v_receipt_ids))
            or (sr.target_kind = 'domain_source' and sr.target_id = v_source.id
              and sr.source_kind = v_source.source_kind and sr.source_reference = v_source.source_reference)
       )
    order by e.created_at desc,e.id desc
    limit 25
  ) as q;

  select count(*) into v_attempt_count
  from finance.webhook_attempts as a
  where a.receipt_id = any(v_receipt_ids);

  select coalesce(jsonb_agg(q.item order by q.received_at desc,q.id desc),'[]'::jsonb)
    into v_attempts
  from (
    select jsonb_build_object(
      'attempt_id',a.id,'body_digest',encode(a.body_digest,'hex'),
      'received_at',to_char(a.received_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'status',a.status,'safe_code',a.safe_code
    ) as item,a.received_at,a.id
    from finance.webhook_attempts as a
    where a.receipt_id = any(v_receipt_ids)
    order by a.received_at desc,a.id desc
    limit 25
  ) as q;

  select case when count(*) = 1 then (array_agg(r.stage order by r.stage))[1] else null end
    into v_required_stage
  from finance.capture_required_domain_stages as r
  where r.first_capture_source_id = v_source.id;

  if v_required_stage is not null then
    select sr.outcome into v_stage_outcome
    from finance.capture_stage_results as sr
    where sr.target_kind = 'domain_source' and sr.target_id = v_source.id
      and sr.source_kind = v_source.source_kind and sr.source_reference = v_source.source_reference
      and sr.stage = v_required_stage
    order by sr.created_at desc,sr.id desc
    limit 1;
  end if;

  v_result := jsonb_build_object(
    'capture_id',v_source.id,
    'source',jsonb_build_object(
      'source_id',v_source.id,'source_kind',v_source.source_kind,
      'source_reference',v_source.source_reference,'change_kind',v_source.change_kind,
      'occurred_at',case when v_source.occurred_at is null then null
        else to_char(v_source.occurred_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end,
      'observed_at',to_char(v_source.observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'facts_digest',encode(v_source.facts_digest,'hex'),
      'adapter_version',v_source.adapter_version,'facts',v_source.facts
    ),
    'job',case when v_job.id is null then null else jsonb_build_object(
      'job_id',v_job.id,'kind',v_job.kind,'status',v_job.status,
      'attempt_count',v_job.attempt_count,'required_stage',v_required_stage,
      'stage_outcome',v_stage_outcome,'capture_outcome',v_job.capture_outcome,
      'next_attempt_at',to_char(v_job.next_attempt_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'lease_generation',v_job.lease_generation,
      'lease_expires_at',case when v_job.lease_expires_at is null then null
        else to_char(v_job.lease_expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end,
      'safe_code',v_job.safe_code
    ) end,
    'receipt',case when v_receipt.id is null then null else jsonb_build_object(
      'receipt_id',v_receipt.id,'provider',v_receipt.provider,
      'event_id',v_receipt.event_id,'event_type',v_receipt.event_type,
      'book_account_id',v_receipt.book_account_id,'delivery_account_id',v_receipt.delivery_account_id,
      'livemode',v_receipt.livemode,
      'event_created_at',to_char(v_receipt.event_created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'body_digest',encode(v_receipt.body_digest,'hex'),
      'first_received_at',to_char(v_receipt.first_received_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'last_received_at',to_char(v_receipt.last_received_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'status',v_receipt.status,'domain_outcome',v_receipt.domain_outcome,
      'finance_outcome',v_receipt.finance_outcome,'safe_code',v_receipt.safe_code,
      'job_id',v_receipt.job_id
    ) end,
    'operation',case when v_operation.id is null then null else jsonb_build_object(
      'operation_id',v_operation.id,'provider',v_operation.provider,
      'account_id',v_operation.account_id,'livemode',v_operation.livemode,
      'record_kind',v_operation.record_kind,'record_id',v_operation.record_id,
      'event_type',v_operation.event_type,
      'monetary_fingerprint',encode(v_operation.monetary_fingerprint,'hex'),
      'event_id',v_operation.event_id,'transaction_id',v_operation.transaction_id
    ) end,
    'accepted_events',v_accepted_events,
    'accepted_event_count',v_event_count::text,
    'accepted_events_truncated',v_event_count > jsonb_array_length(v_accepted_events),
    'links',v_links,'link_count',v_link_count,'links_truncated',v_link_count > jsonb_array_length(v_links),
    'observations',v_observations,'observation_count',v_observation_count,
    'observations_truncated',v_observation_count > jsonb_array_length(v_observations),
    'stages',v_stages,'stage_count',v_stage_count,'stages_truncated',v_stage_count > jsonb_array_length(v_stages),
    'exceptions',v_exceptions,'exception_count',v_exception_count,
    'exceptions_truncated',v_exception_count > jsonb_array_length(v_exceptions),
    'attempts',v_attempts,'attempt_count',v_attempt_count,
    'attempts_truncated',v_attempt_count > jsonb_array_length(v_attempts)
  );

  perform finance.append_audit(
    'finance.read.capture_detail','capture_source',v_source.id::text,'{}'::jsonb,
    jsonb_build_object('rpc','finance_get_capture_detail','event_count',v_event_count,
      'link_count',v_link_count,'observation_count',v_observation_count),
    v_reason
  );
  return v_result;
end;
$$;

comment on function public.finance_get_capture_detail(uuid,text) is
  'Returns bounded, sanitized capture-source detail through an audited signed-in finance read. Canonical accepted events are reconstructed from immutable ledger rows and verified against the stored payload hash.';

create or replace function public.finance_list_capture_attention(
  p_before bigint,
  p_limit integer,
  p_reason text
)
returns table (
  attention_cursor bigint,
  capture_id uuid,
  source_kind text,
  source_reference text,
  job_id uuid,
  receipt_id uuid,
  operation_id uuid,
  event_id uuid,
  event_type text,
  schema_version smallint,
  status text,
  safe_code text,
  exception_id uuid,
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text;
begin
  perform finance.finance_actor_for_permission('exceptions.read');
  v_reason := finance.finance_required_reason(p_reason);
  if p_before is not null and p_before < 0 then
    raise exception 'Capture attention cursor must be non-negative' using errcode = '22023';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Capture attention limit must be between 1 and 100' using errcode = '22023';
  end if;

  perform finance.append_audit(
    'finance.read.capture_attention','capture_attention_page',
    coalesce(p_before::text,'first_page'),'{}'::jsonb,
    jsonb_build_object('rpc','finance_list_capture_attention','before',p_before::text,'limit',p_limit),
    v_reason
  );

  return query
  select
    ai.attention_cursor,
    s.id as capture_id,
    coalesce(ai.source_kind,s.source_kind) as source_kind,
    coalesce(ai.source_reference,s.source_reference) as source_reference,
    coalesce(ai.job_id,base_job.id) as job_id,
    coalesce(ai.receipt_id,source_receipt.receipt_id) as receipt_id,
    coalesce(ai.operation_id,source_operation.operation_id) as operation_id,
    coalesce(ai.event_id,eo.event_id,source_event.event_id) as event_id,
    se.event_type,
    se.schema_version,
    ai.status,
    ai.safe_code,
    ai.exception_id,
    ai.created_at
  from finance.capture_attention_items as ai
  left join finance.capture_jobs as attention_job on attention_job.id = ai.job_id
  left join finance.webhook_receipts as attention_receipt on attention_receipt.id = ai.receipt_id
  join finance.capture_sources as s
    on s.id = coalesce(ai.capture_source_id,attention_job.capture_source_id,attention_receipt.capture_source_id)
  left join lateral (
    select j.id
    from finance.capture_jobs as j
    where j.capture_source_id = s.id and j.followup_id is null
    order by j.created_at,j.id
    limit 1
  ) as base_job on true
  left join lateral (
    select (array_agg(distinct r.id))[1] as receipt_id
    from finance.webhook_receipts as r
    where r.capture_source_id = s.id
    having count(distinct r.id) = 1
  ) as source_receipt on true
  left join lateral (
    select (array_agg(distinct l.operation_id))[1] as operation_id
    from finance.capture_operation_links as l
    where l.capture_source_id = s.id and l.operation_id is not null
    having count(distinct l.operation_id) = 1
  ) as source_operation on true
  left join finance.economic_operations as eo
    on eo.id = coalesce(ai.operation_id,source_operation.operation_id)
  left join lateral (
    select (array_agg(distinct l.event_id))[1] as event_id
    from finance.capture_operation_links as l
    where l.capture_source_id = s.id and l.event_id is not null
    having count(distinct l.event_id) = 1
  ) as source_event on true
  left join finance.source_events as se
    on se.id = coalesce(ai.event_id,eo.event_id,source_event.event_id)
  where (p_before is null or ai.attention_cursor < p_before)
  order by ai.attention_cursor desc
  limit p_limit;
end;
$$;

comment on function public.finance_list_capture_attention(bigint,integer,text) is
  'Returns a bounded keyset page of capture attention rows using the existing exceptions.read permission and a required audited reason.';

revoke all on function public.finance_get_capture_detail(uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.finance_get_capture_detail(uuid,text) to authenticated;

revoke all on function public.finance_list_capture_attention(bigint,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function public.finance_list_capture_attention(bigint,integer,text) to authenticated;
-- Identity sequences derived from the two GENERATED ALWAYS AS IDENTITY columns.
revoke all privileges on sequence
  finance.capture_jobs_attention_cursor_seq,
  finance.capture_attention_items_attention_cursor_seq
from public, anon, authenticated, service_role;

-- Internal validators, trigger handlers, enqueue/binding helpers, and the
-- postgres-session-only operator setter. No application/service execution.
revoke all privileges on function finance.capture_reject_mutation()
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_reject_truncate()
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_validate_source_facts(jsonb)
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_source_money_conflict(text,jsonb,jsonb)
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_source_money_fingerprint(text,jsonb)
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.guard_capture_configuration()
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.guard_capture_job_update()
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.guard_webhook_receipt_update()
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.guard_capture_followup_update()
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.finance_capture_operator_set(
  boolean,boolean,text,text,boolean,timestamp with time zone,text,text
) from public, anon, authenticated, service_role;
revoke all privileges on function finance.enqueue_capture_source(
  text,text,text,timestamp with time zone,jsonb
) from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_require_service_role()
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_validate_proof(jsonb,integer)
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_validate_result_proof(jsonb,integer,integer,integer,integer)
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_validate_observation_proof(jsonb)
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_validate_followup_proof(jsonb)
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_valid_timestamp(jsonb)
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_receipt_purchase_bindings(uuid)
  from public, anon, authenticated, service_role;
revoke all privileges on function finance.capture_bind_webhook_purchase_sources(uuid)
  from public, anon, authenticated, service_role;

-- Exact nine service RPCs: revoke every direct grant, then grant only service_role.
revoke all privileges on function public.finance_capture_get_configuration()
  from public, anon, authenticated, service_role;
grant execute on function public.finance_capture_get_configuration() to service_role;

revoke all privileges on function public.finance_capture_begin_webhook(jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_capture_begin_webhook(jsonb,text) to service_role;

revoke all privileges on function public.finance_capture_note_domain_result(text,text,text,text,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_capture_note_domain_result(text,text,text,text,text,jsonb) to service_role;

revoke all privileges on function public.finance_capture_claim_jobs(integer)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_capture_claim_jobs(integer) to service_role;

revoke all privileges on function public.finance_capture_claim_receipt_completions(integer)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_capture_claim_receipt_completions(integer) to service_role;

revoke all privileges on function public.finance_capture_renew(uuid,uuid,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_capture_renew(uuid,uuid,integer) to service_role;

revoke all privileges on function public.finance_capture_materialize(uuid,uuid,integer,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_capture_materialize(uuid,uuid,integer,jsonb) to service_role;

revoke all privileges on function public.finance_capture_finish_webhook(uuid,uuid,integer,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_capture_finish_webhook(uuid,uuid,integer,text,text,text) to service_role;

revoke all privileges on function public.finance_capture_fail(uuid,text,uuid,integer,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_capture_fail(uuid,text,uuid,integer,text,boolean) to service_role;
commit;
