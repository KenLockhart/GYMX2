-- Finance Phase 2: private, permission-checked source ledger foundation.
--
-- Public RPC contract for the later flow adapters and ledger worker:
--   public.finance_record_event(p_event jsonb) returns jsonb with exactly
--   {status,event_id,transaction_id,exception_id}; status is recorded,
--   duplicate, failed, or conflict. transaction_id is the permanent GX-number.
--   The only accepted envelope is schema_version (integer 1), event_key,
--   event_type, occurred_at (ISO-8601 string with explicit UTC offset), source,
--   transaction, and allocations. source has exactly provider, account_id,
--   livemode, record_kind, record_id, and optional references. transaction may
--   contain original_order_id, invoice_id, payment_processor_transaction_id,
--   customer_account_id, seller_account_id, professional_account_id,
--   affiliate_account_id, vendor_account_id, product_or_service_id,
--   membership_subscription_id, currency_code, gross_amount_minor,
--   discount_amount_minor, promotional_adjustment_minor, tax_amount_minor,
--   shipping_amount_minor, processing_fee_minor, fee_basis,
--   compensation_rule_version, policy_version, refund_amount_minor,
--   chargeback_amount_minor, payment_confirmed_at, and references. allocations
--   is an array of allocation_type, amount_minor, and optional source_reference.
--   source.references permits charge_id, payment_intent_id, invoice_id, refund_id,
--   dispute_id, settlement_id, and balance_transaction_id. transaction.references
--   permits settlement_reference, bank_deposit_reference, payout_references,
--   general_ledger_references, supporting_document_references,
--   financial_exception_references, refund_reference, and chargeback_reference.
--   Reference values are safe opaque IDs (or bounded string arrays for the four
--   plural reference fields), never arbitrary provider payloads or credentials.
--   Every money amount crosses JSON as a canonical base-10 decimal STRING (never
--   a JSON number) to preserve the full signed-64-bit range in JavaScript; output
--   money/sequence values are decimal strings too. Unknown keys are rejected.
--
-- event_key is a transport idempotency key, not the economic identity. The
-- canonical identity is provider + account_id + livemode + record_kind +
-- record_id + event_type. Adapters must provide the canonical source record ID;
-- this migration does not infer aliases between invoices, payment intents, or
-- other provider objects. A refund uses its own stable refund record ID/type.
-- Canonical content hashing covers all normalized domain fields, source refs,
-- and allocations; only event_key is excluded. received_at is generated here.
-- Every observed event_key is recorded in finance.event_delivery_keys (key,
-- event, hashes, outcome; no payload). Same identity/content under another key
-- returns the original IDs and binds that key. Reusing a bound key with another
-- identity/content returns conflict, even after an earlier alias duplicate.
-- Conflicts preserve the original event/transaction.
--
-- Amount convention: gross_amount_minor is the nonnegative amount charged after
-- discounts, including tax and shipping. Refund/reversal direction is expressed
-- by event_type and later CPA-approved mapping, not negative allocations.
-- Allocations are positive, mutually exclusive partitions whose sum equals gross;
-- no allocation rows are allowed for a zero-gross event. Discount, tax, shipping,
-- and processing fee fields are descriptive dimensions, never extra summands.
-- There is no automatic classification, discount allocation, or balancing plug.
-- A fee is an allocation only when actually split from this same cash amount.
-- fee_basis=unknown requires a NULL fee amount, never zero. Estimated/actual fees
-- require a known nonnegative amount. Discounts, taxes, and shipping may be NULL
-- when unknown. All authoritative money uses bigint minor units.
--
-- Shared helpers for Phase 3:
--   finance.append_audit(action text, entity_type text, entity_id text,
--     old_values jsonb, new_values jsonb, reason text) returns uuid. Actor and
--     JWT role come from auth.uid()/auth.role(); the audit-chain head row lock
--     serializes sequence allocation and hash chaining. Inputs are bounded safe
--     metadata, never the raw event payload. The hash chain is tamper-evident,
--     not immune to a database superuser changing the database.
--   finance.record_exception(category text, event_id uuid, details jsonb)
--     returns uuid. It persists only allowlisted safe diagnostic keys.
--   private.finance_has_permission(permission_key text) returns boolean and
--     only honors an authenticated auth.uid() with a current finance role grant;
--     service_role, anon, null-user, and application-admin status grant nothing.
--
-- Event rejection is caught inside an inner PL/pgSQL subtransaction; that work
-- rolls back, then a sanitized exception is inserted and returned outside it.
-- The exception is durable only if the caller commits this outer transaction.
-- An outer rollback, lost connection, or network failure cannot be recorded by
-- the failed transaction itself; a separate retry/monitor must handle that case.
-- No source event is posted by this migration. A later ledger RPC may move an
-- allocated event to awaiting_mapping or posted after approved mappings exist.
--
-- Manual owner bootstrap is intentionally separate. This migration creates no
-- user-role grants. See supabase/ops/bootstrap-finance-owner.sql.

begin;

create schema finance;
revoke all on schema finance from public, anon, authenticated, service_role;

create sequence finance.transaction_number_seq start with 1 increment by 1 no cycle;

create table finance.permissions (
  permission_key text primary key check (permission_key ~ '^[a-z][a-z0-9_.]{1,79}$'),
  description text not null check (char_length(description) between 1 and 300)
);

create table finance.roles (
  role_key text primary key check (role_key ~ '^[a-z][a-z0-9_]{1,79}$'),
  display_name text not null unique check (char_length(display_name) between 1 and 100),
  description text not null check (char_length(description) between 1 and 500),
  is_active boolean not null default true,
  created_at timestamptz not null default clock_timestamp()
);

-- Current role-to-permission configuration. Changes are made only by the
-- audited finance_admin_set_role_permission RPC; the audit log retains history.
create table finance.role_permissions (
  role_key text not null references finance.roles(role_key) on delete restrict,
  permission_key text not null references finance.permissions(permission_key) on delete restrict,
  is_allowed boolean not null,
  changed_by uuid,
  reason text,
  changed_at timestamptz not null default clock_timestamp(),
  primary key (role_key, permission_key),
  check (reason is null or char_length(reason) <= 500)
);

-- Every row is a permanent grant/revoke event. user_id and actor_id deliberately
-- have no auth.users/profiles FK so deletion of an account cannot erase history.
create table finance.user_roles (
  id uuid primary key default gen_random_uuid(),
  event_no bigint generated always as identity unique,
  user_id uuid not null,
  role_key text not null references finance.roles(role_key) on delete restrict,
  action text not null check (action in ('grant', 'revoke')),
  actor_id uuid,
  reason text not null check (char_length(reason) between 1 and 500),
  created_at timestamptz not null default clock_timestamp()
);
create index user_roles_user_role_event_idx
  on finance.user_roles (user_id, role_key, event_no desc);

create view finance.active_user_roles as
select latest.user_id, latest.role_key, latest.actor_id, latest.event_no, latest.created_at
from (
  select distinct on (ur.user_id, ur.role_key)
    ur.user_id, ur.role_key, ur.actor_id, ur.action, ur.event_no, ur.created_at
  from finance.user_roles ur
  order by ur.user_id, ur.role_key, ur.event_no desc
) latest
join finance.roles r on r.role_key = latest.role_key and r.is_active
join public.profiles p on p.id = latest.user_id
where latest.action = 'grant';

create table finance.audit_chain_head (
  singleton boolean primary key default true check (singleton),
  next_entry_no bigint not null check (next_entry_no > 0),
  last_hash bytea not null check (octet_length(last_hash) = 32)
);
insert into finance.audit_chain_head (singleton, next_entry_no, last_hash)
values (true, 1, decode(repeat('00', 32), 'hex'));

create table finance.audit_log (
  id uuid primary key default gen_random_uuid(),
  entry_no bigint not null unique check (entry_no > 0),
  actor_id uuid,
  actor_role text,
  actor_finance_roles text[] not null default '{}',
  action text not null check (char_length(action) between 1 and 100),
  entity_type text not null check (char_length(entity_type) between 1 and 100),
  entity_id text not null check (char_length(entity_id) between 1 and 300),
  old_values jsonb not null default '{}'::jsonb check (jsonb_typeof(old_values) = 'object'),
  new_values jsonb not null default '{}'::jsonb check (jsonb_typeof(new_values) = 'object'),
  reason text check (reason is null or char_length(reason) <= 500),
  recorded_at timestamptz not null,
  prev_hash bytea not null check (octet_length(prev_hash) = 32),
  row_hash bytea not null check (octet_length(row_hash) = 32)
);
create index finance_audit_entity_idx on finance.audit_log (entity_type, entity_id, entry_no desc);

create table finance.source_events (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique check (event_key ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  event_type text not null check (event_type ~ '^[a-z][a-z0-9_.:-]{0,99}$'),
  schema_version smallint not null check (schema_version > 0),
  occurred_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  source_provider text not null check (source_provider ~ '^[a-z][a-z0-9_.-]{0,49}$'),
  source_account_id text not null check (source_account_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  source_livemode boolean not null,
  source_record_kind text not null check (source_record_kind ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  source_record_id text not null check (source_record_id ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  source_references jsonb not null default '{}'::jsonb
    check (jsonb_typeof(source_references) = 'object' and pg_column_size(source_references) <= 8192),
  payload_hash bytea not null check (octet_length(payload_hash) = 32),
  status text not null default 'received'
    check (status in ('received', 'allocated', 'awaiting_mapping', 'posted', 'failed')),
  status_changed_at timestamptz not null default clock_timestamp(),
  unique (source_provider, source_account_id, source_livemode,
    source_record_kind, source_record_id, event_type)
);
create index finance_source_events_received_idx
  on finance.source_events (received_at desc, id desc);

-- One durable binding per transport idempotency key. Alias receipt keys used for
-- an already-known economic event are retained, preventing later reuse of that
-- key for another transaction. Only hashes and outcome are stored, never payload.
create table finance.event_delivery_keys (
  event_key text primary key check (event_key ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  event_id uuid not null references finance.source_events(id) on delete restrict,
  payload_hash bytea not null check (octet_length(payload_hash) = 32),
  source_identity_hash bytea not null check (octet_length(source_identity_hash) = 32),
  outcome text not null check (outcome in ('recorded', 'duplicate', 'conflict')),
  exception_id uuid,
  received_at timestamptz not null default clock_timestamp()
);
create index finance_event_delivery_event_idx on finance.event_delivery_keys (event_id, received_at desc);

create table finance.transactions (
  id uuid primary key default gen_random_uuid(),
  transaction_number bigint not null unique default nextval('finance.transaction_number_seq'::regclass)
    check (transaction_number > 0),
  transaction_id text generated always as (
    'GX-' || lpad(transaction_number::text, greatest(12, char_length(transaction_number::text)), '0')
  ) stored unique,
  source_event_id uuid not null unique references finance.source_events(id) on delete restrict,
  original_order_id text,
  invoice_id text,
  payment_processor_transaction_id text,
  customer_account_id text,
  seller_account_id text,
  professional_account_id text,
  affiliate_account_id text,
  vendor_account_id text,
  product_or_service_id text,
  membership_subscription_id text,
  occurred_at timestamptz not null,
  payment_confirmed_at timestamptz,
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  -- Positive charged amount after discounts; tax and shipping are included.
  gross_amount_minor bigint not null check (gross_amount_minor >= 0),
  discount_amount_minor bigint check (discount_amount_minor is null or discount_amount_minor >= 0),
  promotional_adjustment_minor bigint
    check (promotional_adjustment_minor is null or promotional_adjustment_minor >= 0),
  tax_amount_minor bigint check (tax_amount_minor is null or tax_amount_minor >= 0),
  shipping_amount_minor bigint check (shipping_amount_minor is null or shipping_amount_minor >= 0),
  processing_fee_minor bigint check (processing_fee_minor is null or processing_fee_minor >= 0),
  fee_basis text not null check (fee_basis in ('actual', 'estimated', 'unknown')),
  compensation_rule_version text,
  policy_version text,
  refund_amount_minor bigint check (refund_amount_minor is null or refund_amount_minor >= 0),
  chargeback_amount_minor bigint check (chargeback_amount_minor is null or chargeback_amount_minor >= 0),
  settlement_reference text,
  bank_deposit_reference text,
  payout_references text[] not null default '{}',
  general_ledger_references text[] not null default '{}',
  supporting_document_references text[] not null default '{}',
  financial_exception_references text[] not null default '{}',
  additional_references jsonb not null default '{}'::jsonb
    check (jsonb_typeof(additional_references) = 'object' and pg_column_size(additional_references) <= 8192),
  reconciliation_status text not null default 'unreconciled'
    check (reconciliation_status in ('unreconciled', 'matched', 'partial', 'exception')),
  created_at timestamptz not null default clock_timestamp(),
  check (
    (fee_basis = 'unknown' and processing_fee_minor is null)
    or (fee_basis in ('actual', 'estimated') and processing_fee_minor is not null)
  )
);
alter sequence finance.transaction_number_seq owned by finance.transactions.transaction_number;
create index finance_transactions_occurred_idx on finance.transactions (occurred_at desc, transaction_number desc);
create index finance_transactions_order_idx on finance.transactions (original_order_id) where original_order_id is not null;
create index finance_transactions_processor_idx on finance.transactions (payment_processor_transaction_id)
  where payment_processor_transaction_id is not null;

create table finance.allocations (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references finance.transactions(id) on delete restrict,
  allocation_type text not null check (allocation_type in (
    'platform_revenue', 'professional_compensation', 'affiliate_compensation',
    'vendor_compensation', 'tax', 'processing_fee', 'shipping', 'rounding', 'other'
  )),
  -- Exclusive positive partition; refunds are represented by event_type/mapping.
  amount_minor bigint not null check (amount_minor > 0),
  source_reference text check (source_reference is null or source_reference ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  created_at timestamptz not null default clock_timestamp()
);
create index finance_allocations_transaction_idx on finance.allocations (transaction_id, id);

create table finance.exceptions (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  event_id uuid references finance.source_events(id) on delete restrict,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 4096),
  created_at timestamptz not null default clock_timestamp()
);
create index finance_exceptions_created_idx on finance.exceptions (created_at desc, id desc);
create index finance_exceptions_event_idx on finance.exceptions (event_id, created_at desc)
  where event_id is not null;

-- Private helpers and data are not reachable through table grants. RLS is an
-- additional boundary; there are intentionally no application-facing policies.
alter table finance.permissions enable row level security;
alter table finance.permissions force row level security;
alter table finance.roles enable row level security;
alter table finance.roles force row level security;
alter table finance.role_permissions enable row level security;
alter table finance.role_permissions force row level security;
alter table finance.user_roles enable row level security;
alter table finance.user_roles force row level security;
alter table finance.audit_chain_head enable row level security;
alter table finance.audit_chain_head force row level security;
alter table finance.audit_log enable row level security;
alter table finance.audit_log force row level security;
alter table finance.source_events enable row level security;
alter table finance.source_events force row level security;
alter table finance.event_delivery_keys enable row level security;
alter table finance.event_delivery_keys force row level security;
alter table finance.transactions enable row level security;
alter table finance.transactions force row level security;
alter table finance.allocations enable row level security;
alter table finance.allocations force row level security;
alter table finance.exceptions enable row level security;
alter table finance.exceptions force row level security;

revoke all on all tables in schema finance from public, anon, authenticated, service_role;
revoke all on all sequences in schema finance from public, anon, authenticated, service_role;

alter default privileges for role postgres in schema finance
  revoke all on tables from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema finance
  revoke all on sequences from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema finance
  revoke execute on functions from public, anon, authenticated, service_role;

insert into finance.permissions (permission_key, description) values
  ('ledger.read', 'Read authoritative finance transactions and allocations.'),
  ('transactions.read', 'Read finance transaction detail.'),
  ('journal.prepare', 'Prepare journal entries.'),
  ('journal.approve', 'Approve journal entries subject to separation of duties.'),
  ('journal.post', 'Post approved journal entries.'),
  ('coa.manage', 'Manage the configurable chart of accounts.'),
  ('mapping.approve', 'Approve accounting mapping versions.'),
  ('period.configure', 'Configure fiscal year and reporting currency.'),
  ('period.close', 'Close accounting periods.'),
  ('period.reopen', 'Reopen accounting periods with documented authorization.'),
  ('events.read', 'Read received source events.'),
  ('audit.read', 'Read the tamper-evident finance audit trail.'),
  ('roles.manage', 'Manage finance role assignments and permission configuration.'),
  ('exceptions.read', 'Read durable finance exceptions.'),
  ('exceptions.manage', 'Investigate finance exceptions.'),
  ('export', 'Export permitted finance records.');

insert into finance.roles (role_key, display_name, description) values
  ('owner_super_admin', 'Owner / Super Admin', 'Executive financial oversight, authorized approvals, policy oversight, and finance role administration.'),
  ('financial_administrator', 'Financial Administrator', 'Financial operations, transaction oversight, and financial exception management.'),
  ('controller', 'Controller', 'Accounting oversight, journal review, reconciliation, statements, and period closing.'),
  ('bookkeeper', 'Bookkeeper', 'Financial data entry, expense recording, journal preparation, and reconciliation preparation.'),
  ('accounts_payable_specialist', 'Accounts Payable Specialist', 'Vendor bills, liabilities, payment preparation, and payable reconciliation.'),
  ('accounts_receivable_specialist', 'Accounts Receivable Specialist', 'Customer invoices, outstanding balances, collections, and receivable reconciliation.'),
  ('payout_specialist', 'Payout Specialist', 'Professional, affiliate, and vendor payout preparation and reconciliation.'),
  ('cpa_accountant', 'CPA / Accountant', 'General ledger, financial statement, accounting policy, and tax reporting review.'),
  ('auditor', 'Auditor', 'Read-only financial, audit trail, evidence, and reconciliation review.');

-- These are configurable role permissions, not user grants. Admin status in the
-- application has no relationship to this matrix. No row is inserted into
-- finance.user_roles by this migration.
insert into finance.role_permissions (role_key, permission_key, is_allowed) values
  ('owner_super_admin', 'ledger.read', true),
  ('owner_super_admin', 'transactions.read', true),
  ('owner_super_admin', 'journal.prepare', true),
  ('owner_super_admin', 'journal.approve', true),
  ('owner_super_admin', 'journal.post', true),
  ('owner_super_admin', 'coa.manage', true),
  ('owner_super_admin', 'mapping.approve', true),
  ('owner_super_admin', 'period.configure', true),
  ('owner_super_admin', 'period.close', true),
  ('owner_super_admin', 'period.reopen', true),
  ('owner_super_admin', 'events.read', true),
  ('owner_super_admin', 'audit.read', true),
  ('owner_super_admin', 'roles.manage', true),
  ('owner_super_admin', 'exceptions.read', true),
  ('owner_super_admin', 'exceptions.manage', true),
  ('owner_super_admin', 'export', true),
  ('financial_administrator', 'ledger.read', true),
  ('financial_administrator', 'transactions.read', true),
  ('financial_administrator', 'events.read', true),
  ('financial_administrator', 'exceptions.read', true),
  ('financial_administrator', 'exceptions.manage', true),
  ('financial_administrator', 'audit.read', true),
  ('financial_administrator', 'export', true),
  ('controller', 'ledger.read', true),
  ('controller', 'transactions.read', true),
  ('controller', 'journal.prepare', true),
  ('controller', 'journal.approve', true),
  ('controller', 'journal.post', true),
  ('controller', 'coa.manage', true),
  ('controller', 'mapping.approve', true),
  ('controller', 'period.configure', true),
  ('controller', 'period.close', true),
  ('controller', 'period.reopen', true),
  ('controller', 'events.read', true),
  ('controller', 'audit.read', true),
  ('controller', 'exceptions.read', true),
  ('controller', 'exceptions.manage', true),
  ('controller', 'export', true),
  ('bookkeeper', 'ledger.read', true),
  ('bookkeeper', 'transactions.read', true),
  ('bookkeeper', 'journal.prepare', true),
  ('bookkeeper', 'events.read', true),
  ('bookkeeper', 'exceptions.read', true),
  ('accounts_payable_specialist', 'transactions.read', true),
  ('accounts_payable_specialist', 'exceptions.read', true),
  ('accounts_payable_specialist', 'events.read', true),
  ('accounts_receivable_specialist', 'transactions.read', true),
  ('accounts_receivable_specialist', 'exceptions.read', true),
  ('accounts_receivable_specialist', 'events.read', true),
  ('payout_specialist', 'ledger.read', true),
  ('payout_specialist', 'transactions.read', true),
  ('payout_specialist', 'events.read', true),
  ('cpa_accountant', 'ledger.read', true),
  ('cpa_accountant', 'transactions.read', true),
  ('cpa_accountant', 'journal.prepare', true),
  ('cpa_accountant', 'journal.approve', true),
  ('cpa_accountant', 'coa.manage', true),
  ('cpa_accountant', 'mapping.approve', true),
  ('cpa_accountant', 'period.configure', true),
  ('cpa_accountant', 'period.close', true),
  ('cpa_accountant', 'events.read', true),
  ('cpa_accountant', 'audit.read', true),
  ('cpa_accountant', 'exceptions.read', true),
  ('cpa_accountant', 'export', true),
  ('auditor', 'ledger.read', true),
  ('auditor', 'transactions.read', true),
  ('auditor', 'events.read', true),
  ('auditor', 'audit.read', true),
  ('auditor', 'exceptions.read', true),
  ('auditor', 'export', true);

create function finance.reject_immutable_row()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Finance history is append-only' using errcode = '55000';
end;
$$;

create function finance.guard_source_event_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Finance source events cannot be deleted' using errcode = '55000';
  end if;
  if (to_jsonb(new) - 'status' - 'status_changed_at') is distinct from
     (to_jsonb(old) - 'status' - 'status_changed_at') then
    raise exception 'Finance source event data is immutable' using errcode = '55000';
  end if;
  if new.status = old.status then
    return new;
  end if;
  if not (
    (old.status = 'received' and new.status in ('allocated', 'failed'))
    or (old.status = 'allocated' and new.status in ('awaiting_mapping', 'posted', 'failed'))
    or (old.status = 'awaiting_mapping' and new.status in ('posted', 'failed'))
  ) then
    raise exception 'Invalid finance event status transition' using errcode = '23514';
  end if;
  new.status_changed_at := clock_timestamp();
  return new;
end;
$$;

create function finance.jsonb_minor(
  p_object jsonb,
  p_key text,
  p_required boolean,
  p_path text
)
returns bigint
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_value jsonb;
  v_text text;
begin
  v_value := p_object -> p_key;
  if v_value is null or jsonb_typeof(v_value) = 'null' then
    if p_required then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = p_path;
    end if;
    return null;
  end if;
  -- Require decimal strings at the JSON boundary: JavaScript numbers cannot
  -- represent all signed bigint minor-unit values exactly.
  if jsonb_typeof(v_value) is distinct from 'string' then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = p_path;
  end if;
  v_text := v_value #>> '{}';
  if v_text !~ '^(0|-?[1-9][0-9]{0,18})$' then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = p_path;
  end if;
  return v_text::bigint;
exception
  when numeric_value_out_of_range then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = p_path;
end;
$$;

create function finance.safe_reference_map(p_value jsonb, p_allowed_keys text[], p_path text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_result jsonb := '{}'::jsonb;
  v_key text;
  v_value jsonb;
  v_item text;
  v_sorted jsonb;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return '{}'::jsonb;
  end if;
  if jsonb_typeof(p_value) <> 'object' or pg_column_size(p_value) > 8192
    or (select count(*) from jsonb_object_keys(p_value)) > 16 then
    raise exception using errcode = '22023', message = 'Invalid finance event', detail = p_path;
  end if;
  for v_key, v_value in select key, value from jsonb_each(p_value) loop
    if not (v_key = any(p_allowed_keys)) then
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = p_path;
    end if;
    if jsonb_typeof(v_value) = 'string' then
      v_item := v_value #>> '{}';
      if char_length(v_item) > 200 or v_item !~ '^[A-Za-z0-9_.:/-]{1,200}$' then
        raise exception using errcode = '22023', message = 'Invalid finance event', detail = p_path;
      end if;
      v_result := v_result || jsonb_build_object(v_key, v_value);
    elsif jsonb_typeof(v_value) = 'array' then
      if jsonb_array_length(v_value) > 20 then
        raise exception using errcode = '22023', message = 'Invalid finance event', detail = p_path;
      end if;
      if exists (
        select 1 from jsonb_array_elements(v_value) as item(value)
        where jsonb_typeof(item.value) <> 'string'
          or char_length(item.value #>> '{}') > 200
          or item.value #>> '{}' !~ '^[A-Za-z0-9_.:/-]{1,200}$'
      ) then
        raise exception using errcode = '22023', message = 'Invalid finance event', detail = p_path;
      end if;
      select coalesce(jsonb_agg(to_jsonb(ref) order by ref), '[]'::jsonb)
        into v_sorted
      from (
        select distinct value #>> '{}' as ref
        from jsonb_array_elements(v_value) as item(value)
      ) refs;
      v_result := v_result || jsonb_build_object(v_key, v_sorted);
    else
      raise exception using errcode = '22023', message = 'Invalid finance event', detail = p_path;
    end if;
  end loop;
  return v_result;
end;
$$;

create function finance.canonical_event(p_event jsonb)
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

comment on function finance.canonical_event(jsonb) is
  'Validates and normalizes the allowlisted event DTO. source.references keys: charge_id, payment_intent_id, invoice_id, refund_id, dispute_id, settlement_id, balance_transaction_id. transaction.references keys: settlement_reference, bank_deposit_reference, payout_references, general_ledger_references, supporting_document_references, financial_exception_references, refund_reference, chargeback_reference. Plural refs are bounded arrays of opaque IDs. Monetary amounts are decimal strings parsed exactly as bigint minor units. Timestamp strings require explicit offsets and are canonicalized to UTC. No raw payload is persisted.';

create function finance.check_allocation_balance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transaction_id uuid;
  v_gross bigint;
  v_total numeric;
begin
  if tg_table_name = 'transactions' then
    v_transaction_id := new.id;
  elsif tg_op = 'DELETE' then
    v_transaction_id := old.transaction_id;
  else
    v_transaction_id := new.transaction_id;
  end if;
  select t.gross_amount_minor into v_gross
  from finance.transactions t where t.id = v_transaction_id;
  if not found then
    return null;
  end if;
  select coalesce(sum(a.amount_minor), 0) into v_total
  from finance.allocations a where a.transaction_id = v_transaction_id;
  if v_total <> v_gross then
    raise exception 'Finance allocations must equal transaction gross amount' using errcode = '23514';
  end if;
  return null;
end;
$$;

create function finance.append_audit(
  action text,
  entity_type text,
  entity_id text,
  old_values jsonb,
  new_values jsonb,
  reason text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid := gen_random_uuid();
  v_actor_id uuid := auth.uid();
  v_actor_role text := coalesce(auth.role(), session_user);
  v_actor_finance_roles text[] := array[]::text[];
  v_entry_no bigint;
  v_previous_hash bytea;
  v_recorded_at timestamptz := clock_timestamp();
  v_hash bytea;
  v_old jsonb := coalesce(old_values, '{}'::jsonb);
  v_new jsonb := coalesce(new_values, '{}'::jsonb);
begin
  if action is null or char_length(action) not between 1 and 100
    or entity_type is null or char_length(entity_type) not between 1 and 100
    or entity_id is null or char_length(entity_id) not between 1 and 300
    or (reason is not null and char_length(reason) > 500)
    or jsonb_typeof(v_old) is distinct from 'object'
    or jsonb_typeof(v_new) is distinct from 'object'
    or pg_column_size(v_old) > 8192 or pg_column_size(v_new) > 8192 then
    raise exception 'Invalid bounded finance audit entry' using errcode = '22023';
  end if;

  if v_actor_id is not null then
    select coalesce(array_agg(aur.role_key order by aur.role_key), array[]::text[])
      into v_actor_finance_roles
    from finance.active_user_roles aur where aur.user_id = v_actor_id;
  end if;

  -- Locking this single row serializes entry numbers and hash-chain append order.
  select head.next_entry_no, head.last_hash
    into v_entry_no, v_previous_hash
  from finance.audit_chain_head head
  where head.singleton
  for update;
  if not found then
    raise exception 'Finance audit chain head is missing' using errcode = '55000';
  end if;

  v_hash := extensions.digest(
    convert_to(jsonb_build_object(
      'id', v_id,
      'entry_no', v_entry_no,
      'actor_id', v_actor_id,
      'actor_role', v_actor_role,
      'actor_finance_roles', to_jsonb(v_actor_finance_roles),
      'action', action,
      'entity_type', entity_type,
      'entity_id', entity_id,
      'old_values', v_old,
      'new_values', v_new,
      'reason', reason,
      'recorded_at_epoch_microseconds', (extract(epoch from v_recorded_at) * 1000000)::bigint,
      'prev_hash', encode(v_previous_hash, 'hex')
    )::text, 'UTF8'),
    'sha256'
  );

  insert into finance.audit_log (
    id, entry_no, actor_id, actor_role, actor_finance_roles, action, entity_type,
    entity_id, old_values, new_values, reason, recorded_at, prev_hash, row_hash
  ) values (
    v_id, v_entry_no, v_actor_id, v_actor_role, v_actor_finance_roles, action, entity_type,
    entity_id, v_old, v_new, reason, v_recorded_at, v_previous_hash, v_hash
  );
  update finance.audit_chain_head
  set next_entry_no = v_entry_no + 1, last_hash = v_hash
  where singleton;
  return v_id;
end;
$$;
comment on function finance.append_audit(text,text,text,jsonb,jsonb,text) is
  'Appends bounded safe audit metadata to a serialized SHA-256 hash chain. The actor is auth.uid(); actor_role is the JWT role or privileged SQL session identity, never a caller parameter.';

create function finance.record_exception(category text, event_id uuid, details jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid := gen_random_uuid();
  v_key text;
  v_value jsonb;
  v_text text;
  v_safe jsonb := '{}'::jsonb;
begin
  if category is null or category !~ '^[a-z][a-z0-9_.-]{0,79}$'
    or jsonb_typeof(coalesce(details, '{}'::jsonb)) is distinct from 'object'
    or pg_column_size(coalesce(details, '{}'::jsonb)) > 16384 then
    raise exception 'Invalid finance exception' using errcode = '22023';
  end if;
  if event_id is not null and not exists (
    select 1 from finance.source_events se where se.id = event_id
  ) then
    raise exception 'Finance exception event does not exist' using errcode = '22023';
  end if;

  -- Whitelist diagnostic metadata; never persist caller payload, free-form text,
  -- email, payment credentials, or unknown keys in an exception.
  for v_key, v_value in select key, value from jsonb_each(coalesce(details, '{}'::jsonb)) loop
    if v_key in ('code', 'sqlstate', 'entry_id', 'path', 'source_identity_hash', 'transaction_id',
      'allocation_type', 'mapping_key', 'reason_code')
      and jsonb_typeof(v_value) = 'string' then
      v_text := v_value #>> '{}';
      if v_key in ('code', 'sqlstate') and v_text ~ '^[0-9A-Z]{5}$' then
        v_safe := v_safe || jsonb_build_object(v_key, v_value);
      elsif v_key = 'entry_id' and v_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        v_safe := v_safe || jsonb_build_object(v_key, lower(v_text));
      elsif v_key = 'path' and v_text ~ '^[a-z0-9_.\[\]]{1,100}$' then
        v_safe := v_safe || jsonb_build_object(v_key, v_value);
      elsif v_key = 'source_identity_hash' and v_text ~ '^[a-f0-9]{64}$' then
        v_safe := v_safe || jsonb_build_object(v_key, v_value);
      elsif v_key = 'transaction_id' and v_text ~ '^GX-[0-9]{12,19}$' then
        v_safe := v_safe || jsonb_build_object(v_key, v_value);
      elsif v_key = 'allocation_type' and v_text in (
        'platform_revenue','professional_compensation','affiliate_compensation',
        'vendor_compensation','tax','processing_fee','shipping','rounding','other'
      ) then
        v_safe := v_safe || jsonb_build_object(v_key, v_value);
      elsif v_key in ('mapping_key','reason_code') and v_text ~ '^[A-Za-z0-9_.:/-]{1,100}$' then
        v_safe := v_safe || jsonb_build_object(v_key, v_value);
      end if;
    elsif v_key in ('expected_minor','actual_minor')
      and jsonb_typeof(v_value) = 'string'
      and v_value #>> '{}' ~ '^(0|-?[1-9][0-9]{0,18})$' then
      v_safe := v_safe || jsonb_build_object(v_key, v_value);
    end if;
  end loop;

  insert into finance.exceptions (id, category, event_id, details)
  values (v_id, category, event_id, v_safe);
  perform finance.append_audit(
    'exception.recorded', 'exception', v_id::text, '{}'::jsonb,
    jsonb_build_object('category', category, 'event_id', event_id, 'details', v_safe), null
  );
  return v_id;
end;
$$;
comment on function finance.record_exception(text,uuid,jsonb) is
  'Persists a minimal finance exception after filtering details to a bounded diagnostic allowlist; raw event payloads are never stored.';

create function private.finance_has_permission(permission_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.role() is distinct from 'authenticated' then false
    when auth.uid() is null then false
    else exists (
      select 1
      from finance.active_user_roles aur
      join finance.role_permissions rp on rp.role_key = aur.role_key and rp.is_allowed
      where aur.user_id = auth.uid()
        and rp.permission_key = $1
    )
  end;
$$;
comment on function private.finance_has_permission(text) is
  'Returns true only for an authenticated JWT user with an active finance role and the requested permission. Service-role JWTs and application-admin status confer no finance permission.';

create function finance.validate_role_reason(p_reason text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'A reason of 1 to 500 characters is required' using errcode = '22023';
  end if;
  return btrim(p_reason);
end;
$$;

create function finance.reference_array(p_references jsonb, p_key text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case jsonb_typeof(p_references->p_key)
    when 'string' then array[p_references->>p_key]
    when 'array' then array(select jsonb_array_elements_text(p_references->p_key))
    else array[]::text[]
  end;
$$;

create function finance.guard_user_role_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if session_user = 'postgres' then
    return new;
  end if;
  if auth.role() is distinct from 'authenticated' or auth.uid() is null
    or new.actor_id is distinct from auth.uid() then
    raise exception 'Finance role history actor must be the authenticated caller' using errcode = '42501';
  end if;
  return new;
end;
$$;

create function finance.guard_role_permission_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is null then
    raise exception 'Finance permission changes require an authenticated caller' using errcode = '42501';
  end if;
  new.changed_by := auth.uid();
  new.changed_at := clock_timestamp();
  return new;
end;
$$;

create function finance.audit_user_role_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform finance.append_audit(
    'role.' || new.action, 'user_role', new.id::text, '{}'::jsonb,
    jsonb_build_object('user_id', new.user_id, 'role_key', new.role_key,
      'action', new.action, 'actor_id', new.actor_id, 'reason', new.reason),
    new.reason
  );
  return new;
end;
$$;

create function finance.audit_role_permission_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform finance.append_audit(
      'role_permission.configured', 'role_permission', new.role_key || ':' || new.permission_key,
      '{}'::jsonb,
      jsonb_build_object('role_key', new.role_key, 'permission_key', new.permission_key,
        'is_allowed', new.is_allowed, 'changed_by', new.changed_by),
      new.reason
    );
  else
    perform finance.append_audit(
      'role_permission.changed', 'role_permission', new.role_key || ':' || new.permission_key,
      jsonb_build_object('role_key', old.role_key, 'permission_key', old.permission_key,
        'is_allowed', old.is_allowed),
      jsonb_build_object('role_key', new.role_key, 'permission_key', new.permission_key,
        'is_allowed', new.is_allowed, 'changed_by', new.changed_by),
      new.reason
    );
  end if;
  return new;
end;
$$;

create function finance.audit_source_event_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform finance.append_audit(
    'source_event.status_changed', 'source_event', new.id::text,
    jsonb_build_object('status', old.status),
    jsonb_build_object('status', new.status), null
  );
  return new;
end;
$$;

create trigger user_roles_actor_guard
before insert on finance.user_roles
for each row execute function finance.guard_user_role_insert();
create trigger user_roles_immutable
before update or delete on finance.user_roles
for each row execute function finance.reject_immutable_row();
create trigger user_roles_audit_insert
after insert on finance.user_roles
for each row execute function finance.audit_user_role_event();

create trigger role_permissions_actor_guard
before insert or update on finance.role_permissions
for each row execute function finance.guard_role_permission_write();
create trigger role_permissions_no_delete
before delete on finance.role_permissions
for each row execute function finance.reject_immutable_row();
create trigger role_permissions_audit_change
after insert or update on finance.role_permissions
for each row execute function finance.audit_role_permission_change();

create trigger source_events_status_guard
before update or delete on finance.source_events
for each row execute function finance.guard_source_event_update();
create trigger source_events_status_audit
after update of status on finance.source_events
for each row when (old.status is distinct from new.status)
execute function finance.audit_source_event_status();

create trigger event_delivery_keys_immutable
before update or delete on finance.event_delivery_keys
for each row execute function finance.reject_immutable_row();
create trigger transactions_immutable
before update or delete on finance.transactions
for each row execute function finance.reject_immutable_row();
create trigger allocations_immutable
before update or delete on finance.allocations
for each row execute function finance.reject_immutable_row();
create trigger exceptions_immutable
before update or delete on finance.exceptions
for each row execute function finance.reject_immutable_row();
create trigger audit_log_immutable
before update or delete on finance.audit_log
for each row execute function finance.reject_immutable_row();

create constraint trigger transactions_allocation_balance
after insert on finance.transactions
deferrable initially deferred
for each row execute function finance.check_allocation_balance();
create constraint trigger allocations_balance
after insert on finance.allocations
deferrable initially deferred
for each row execute function finance.check_allocation_balance();

create function public.finance_admin_grant_role(p_user_id uuid, p_role_key text, p_reason text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_reason text;
  v_last finance.user_roles%rowtype;
  v_id uuid;
begin
  if auth.role() is distinct from 'authenticated' or v_actor is null then
    raise exception 'Authenticated finance user required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.role-administration', 0));
  if not private.finance_has_permission('roles.manage') then
    raise exception 'Finance role administration permission required' using errcode = '42501';
  end if;
  if p_user_id is null or p_role_key is null or v_actor = p_user_id then
    raise exception 'Cannot grant a finance role to the acting user' using errcode = '42501';
  end if;
  perform finance.validate_role_reason(p_reason);
  if not exists (select 1 from finance.roles r where r.role_key = p_role_key and r.is_active) then
    raise exception 'Unknown or inactive finance role' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'Finance role target profile does not exist' using errcode = '22023';
  end if;
  select ur.* into v_last from finance.user_roles ur
  where ur.user_id = p_user_id and ur.role_key = p_role_key
  order by ur.event_no desc limit 1;
  if found and v_last.action = 'grant' then
    return v_last.id;
  end if;
  insert into finance.user_roles (user_id, role_key, action, actor_id, reason)
  values (p_user_id, p_role_key, 'grant', v_actor, btrim(p_reason))
  returning id into v_id;
  return v_id;
end;
$$;
comment on function public.finance_admin_grant_role(uuid,text,text) is
  'Grants a configured finance role to another existing profile; actor is auth.uid(), the change is immutable and audited, and self-grant is rejected.';

create function public.finance_admin_revoke_role(p_user_id uuid, p_role_key text, p_reason text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_last finance.user_roles%rowtype;
  v_active_owners bigint;
  v_id uuid;
begin
  if auth.role() is distinct from 'authenticated' or v_actor is null then
    raise exception 'Authenticated finance user required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.role-administration', 0));
  if not private.finance_has_permission('roles.manage') then
    raise exception 'Finance role administration permission required' using errcode = '42501';
  end if;
  if p_user_id is null or p_role_key is null or v_actor = p_user_id then
    raise exception 'Cannot revoke a finance role from the acting user' using errcode = '42501';
  end if;
  perform finance.validate_role_reason(p_reason);
  if not exists (select 1 from finance.roles r where r.role_key = p_role_key) then
    raise exception 'Unknown finance role' using errcode = '22023';
  end if;
  select ur.* into v_last from finance.user_roles ur
  where ur.user_id = p_user_id and ur.role_key = p_role_key
  order by ur.event_no desc limit 1;
  if not found then
    raise exception 'Finance role is not assigned' using errcode = '22023';
  end if;
  if v_last.action = 'revoke' then
    return v_last.id;
  end if;
  if p_role_key = 'owner_super_admin' then
    select count(*) into v_active_owners from finance.active_user_roles aur
    where aur.role_key = 'owner_super_admin';
    if v_active_owners <= 1 then
      raise exception 'The last active finance owner cannot be revoked' using errcode = '23514';
    end if;
  end if;
  insert into finance.user_roles (user_id, role_key, action, actor_id, reason)
  values (p_user_id, p_role_key, 'revoke', v_actor, btrim(p_reason))
  returning id into v_id;
  return v_id;
end;
$$;
comment on function public.finance_admin_revoke_role(uuid,text,text) is
  'Appends a finance role revocation event; actor is auth.uid(), self-revocation and removal of the last active owner are rejected.';

create function public.finance_admin_set_role_permission(
  p_role_key text,
  p_permission_key text,
  p_is_allowed boolean,
  p_reason text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_current boolean;
begin
  if auth.role() is distinct from 'authenticated' or v_actor is null then
    raise exception 'Authenticated finance user required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.role-administration', 0));
  if not private.finance_has_permission('roles.manage') then
    raise exception 'Finance role administration permission required' using errcode = '42501';
  end if;
  perform finance.validate_role_reason(p_reason);
  if p_role_key is null or not exists (
    select 1 from finance.roles r where r.role_key = p_role_key and r.is_active
  ) or p_permission_key is null or not exists (
    select 1 from finance.permissions p where p.permission_key = p_permission_key
  ) then
    raise exception 'Unknown finance role or permission' using errcode = '22023';
  end if;
  if exists (
    select 1 from finance.active_user_roles aur
    where aur.user_id = v_actor and aur.role_key = p_role_key
  ) then
    raise exception 'Cannot change permissions for a role currently held by the acting user' using errcode = '42501';
  end if;
  if p_role_key = 'owner_super_admin' and p_permission_key = 'roles.manage' and not p_is_allowed then
    raise exception 'Owner role must retain roles.manage' using errcode = '23514';
  end if;
  select rp.is_allowed into v_current from finance.role_permissions rp
  where rp.role_key = p_role_key and rp.permission_key = p_permission_key;
  if found and v_current = p_is_allowed then
    return false;
  elsif not found and not p_is_allowed then
    return false;
  end if;
  insert into finance.role_permissions (role_key, permission_key, is_allowed, changed_by, reason)
  values (p_role_key, p_permission_key, p_is_allowed, v_actor, btrim(p_reason))
  on conflict (role_key, permission_key) do update
    set is_allowed = excluded.is_allowed, changed_by = excluded.changed_by,
        reason = excluded.reason, changed_at = clock_timestamp();
  return true;
end;
$$;
comment on function public.finance_admin_set_role_permission(text,text,boolean,text) is
  'Changes one role permission with an audited reason; actors cannot modify a role they currently hold, preventing self-elevation.';

create function private.finance_bootstrap_first_owner(p_target_user_id uuid, p_reason text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_reason text;
begin
  if session_user is distinct from 'postgres' then
    raise exception 'Owner bootstrap requires the privileged local SQL operator' using errcode = '42501';
  end if;
  if p_target_user_id is null or p_reason is null
    or char_length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'A target user UUID and 1 to 500 character reason are required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.role-administration', 0));
  if not exists (select 1 from public.profiles p where p.id = p_target_user_id) then
    raise exception 'Owner bootstrap target profile does not exist' using errcode = '22023';
  end if;
  if exists (select 1 from finance.active_user_roles aur where aur.role_key = 'owner_super_admin') then
    raise exception 'A finance owner is already active' using errcode = '23514';
  end if;
  insert into finance.user_roles (user_id, role_key, action, actor_id, reason)
  values (p_target_user_id, 'owner_super_admin', 'grant', null, btrim(p_reason))
  returning id into v_id;
  return v_id;
end;
$$;
comment on function private.finance_bootstrap_first_owner(uuid,text) is
  'Privileged operator-only, first-owner bootstrap. Requires a postgres SQL session, a real profile, and no active Owner; the grant is immutable and trigger-audited.';

create function public.finance_list_transactions(p_before_transaction_number bigint default null, p_limit integer default 50)
returns table (
  transaction_id text,
  transaction_number text,
  source_event_id uuid,
  event_type text,
  occurred_at timestamptz,
  payment_confirmed_at timestamptz,
  currency_code text,
  gross_amount_minor text,
  discount_amount_minor text,
  promotional_adjustment_minor text,
  tax_amount_minor text,
  shipping_amount_minor text,
  processing_fee_minor text,
  fee_basis text,
  original_order_id text,
  invoice_id text,
  payment_processor_transaction_id text,
  customer_account_id text,
  seller_account_id text,
  professional_account_id text,
  affiliate_account_id text,
  vendor_account_id text,
  product_or_service_id text,
  membership_subscription_id text,
  settlement_reference text,
  bank_deposit_reference text,
  payout_references text[],
  general_ledger_references text[],
  supporting_document_references text[],
  financial_exception_references text[],
  reconciliation_status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row_count bigint;
begin
  if not (private.finance_has_permission('transactions.read')
    or private.finance_has_permission('ledger.read')) then
    raise exception 'Finance ledger read permission required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Finance page limit must be between 1 and 100' using errcode = '22023';
  end if;
  return query
  select t.transaction_id, t.transaction_number::text, t.source_event_id, se.event_type,
    t.occurred_at, t.payment_confirmed_at, t.currency_code, t.gross_amount_minor::text,
    t.discount_amount_minor::text, t.promotional_adjustment_minor::text,
    t.tax_amount_minor::text, t.shipping_amount_minor::text, t.processing_fee_minor::text,
    t.fee_basis, t.original_order_id, t.invoice_id, t.payment_processor_transaction_id,
    t.customer_account_id, t.seller_account_id, t.professional_account_id,
    t.affiliate_account_id, t.vendor_account_id, t.product_or_service_id,
    t.membership_subscription_id, t.settlement_reference, t.bank_deposit_reference,
    t.payout_references, t.general_ledger_references, t.supporting_document_references,
    t.financial_exception_references, t.reconciliation_status
  from finance.transactions t
  join finance.source_events se on se.id = t.source_event_id
  where p_before_transaction_number is null or t.transaction_number < p_before_transaction_number
  order by t.transaction_number desc
  limit p_limit;
  get diagnostics v_row_count = row_count;
  perform finance.append_audit(
    'finance.read', 'transaction_register', 'transaction_list', '{}'::jsonb,
    jsonb_build_object('rpc', 'finance_list_transactions',
      'before_transaction_number', p_before_transaction_number::text,
      'limit', p_limit, 'rows_returned', v_row_count::text), null
  );
end;
$$;
comment on function public.finance_list_transactions(bigint,integer) is
  'Permission-gated keyset-paginated transaction register. Requires transactions.read or ledger.read; access is audited, and monetary/sequence values are decimal strings for exact JavaScript round-trips.';

create function public.finance_list_events(
  p_before_received_at timestamptz default null,
  p_before_event_id uuid default null,
  p_limit integer default 50
)
returns table (
  event_id uuid,
  event_key text,
  event_type text,
  schema_version smallint,
  occurred_at timestamptz,
  received_at timestamptz,
  source_provider text,
  source_account_id text,
  source_livemode boolean,
  source_record_kind text,
  source_record_id text,
  source_references jsonb,
  payload_hash text,
  status text,
  transaction_id text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row_count bigint;
begin
  if not private.finance_has_permission('events.read') then
    raise exception 'Finance event read permission required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100
    or ((p_before_received_at is null) <> (p_before_event_id is null)) then
    raise exception 'Invalid finance event page cursor or limit' using errcode = '22023';
  end if;
  return query
  select se.id, se.event_key, se.event_type, se.schema_version, se.occurred_at, se.received_at,
    se.source_provider, se.source_account_id, se.source_livemode, se.source_record_kind,
    se.source_record_id, se.source_references, encode(se.payload_hash, 'hex'), se.status, t.transaction_id
  from finance.source_events se
  left join finance.transactions t on t.source_event_id = se.id
  where p_before_received_at is null
    or (se.received_at, se.id) < (p_before_received_at, p_before_event_id)
  order by se.received_at desc, se.id desc
  limit p_limit;
  get diagnostics v_row_count = row_count;
  perform finance.append_audit(
    'finance.read', 'source_event_register', 'event_list', '{}'::jsonb,
    jsonb_build_object('rpc', 'finance_list_events',
      'before_received_at_epoch_microseconds', case when p_before_received_at is null then null
        else (extract(epoch from p_before_received_at) * 1000000)::bigint::text end,
      'limit', p_limit, 'rows_returned', v_row_count::text), null
  );
end;
$$;
comment on function public.finance_list_events(timestamptz,uuid,integer) is
  'Permission-gated bounded keyset page of immutable source-event metadata and processing status.';

create function public.finance_list_exceptions(
  p_before_created_at timestamptz default null,
  p_before_exception_id uuid default null,
  p_limit integer default 50
)
returns table (
  exception_id uuid,
  category text,
  event_id uuid,
  details jsonb,
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row_count bigint;
begin
  if not private.finance_has_permission('exceptions.read') then
    raise exception 'Finance exception read permission required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100
    or ((p_before_created_at is null) <> (p_before_exception_id is null)) then
    raise exception 'Invalid finance exception page cursor or limit' using errcode = '22023';
  end if;
  return query
  select e.id, e.category, e.event_id, e.details, e.created_at
  from finance.exceptions e
  where p_before_created_at is null or (e.created_at, e.id) < (p_before_created_at, p_before_exception_id)
  order by e.created_at desc, e.id desc
  limit p_limit;
  get diagnostics v_row_count = row_count;
  perform finance.append_audit(
    'finance.read', 'exception_register', 'exception_list', '{}'::jsonb,
    jsonb_build_object('rpc', 'finance_list_exceptions',
      'before_created_at_epoch_microseconds', case when p_before_created_at is null then null
        else (extract(epoch from p_before_created_at) * 1000000)::bigint::text end,
      'limit', p_limit, 'rows_returned', v_row_count::text), null
  );
end;
$$;
comment on function public.finance_list_exceptions(timestamptz,uuid,integer) is
  'Permission-gated bounded keyset page of durable sanitized finance exceptions.';

create function public.finance_list_audit(p_before_entry_no bigint default null, p_limit integer default 50)
returns table (
  entry_no text,
  actor_id uuid,
  actor_role text,
  actor_finance_roles text[],
  action text,
  entity_type text,
  entity_id text,
  old_values jsonb,
  new_values jsonb,
  reason text,
  recorded_at timestamptz,
  prev_hash text,
  row_hash text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row_count bigint;
begin
  if not private.finance_has_permission('audit.read') then
    raise exception 'Finance audit read permission required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Finance page limit must be between 1 and 100' using errcode = '22023';
  end if;
  return query
  select a.entry_no::text, a.actor_id, a.actor_role, a.actor_finance_roles,
    a.action, a.entity_type, a.entity_id, a.old_values, a.new_values, a.reason,
    a.recorded_at, encode(a.prev_hash, 'hex'), encode(a.row_hash, 'hex')
  from finance.audit_log a
  where p_before_entry_no is null or a.entry_no < p_before_entry_no
  order by a.entry_no desc
  limit p_limit;
  get diagnostics v_row_count = row_count;
  perform finance.append_audit(
    'finance.read', 'audit_register', 'audit_list', '{}'::jsonb,
    jsonb_build_object('rpc', 'finance_list_audit',
      'before_entry_no', p_before_entry_no::text,
      'limit', p_limit, 'rows_returned', v_row_count::text), null
  );
end;
$$;
comment on function public.finance_list_audit(bigint,integer) is
  'Permission-gated bounded audit-chain page. Large entry numbers are returned as decimal strings; access is audited after the selected page is formed.';

create function public.finance_get_transaction(p_transaction_id text, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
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
  perform finance.append_audit(
    'finance.read.transaction_detail', 'transaction', p_transaction_id, '{}'::jsonb,
    jsonb_build_object('rpc', 'finance_get_transaction'), v_reason
  );
  return v_result;
end;
$$;
comment on function public.finance_get_transaction(text,text) is
  'Returns safe transaction, source-event, exclusive allocation, and linked exception detail. Every monetary/sequence value is a decimal string. Requires transactions.read or ledger.read and audits each successful access with the supplied reason.';

-- Finance event ingestion RPC fragment. Insert into the finance core migration
-- after finance.canonical_event, finance.append_audit, and finance.record_exception.
create function public.finance_record_event(p_event jsonb)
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
  'Validates and atomically records one canonical finance source event, its permanent transaction, positive allocations, delivery-key binding, and audit metadata. Duplicate and conflicting webhook receipts are idempotently classified; events remain allocated and are not automatically posted.';

revoke all privileges on function public.finance_record_event(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_record_event(jsonb) to service_role;

alter table finance.event_delivery_keys
  add constraint event_delivery_keys_exception_fk
  foreign key (exception_id) references finance.exceptions(id) on delete restrict;

comment on schema finance is
  'Private finance storage. No application or service role schema/table access; use the explicitly granted public SECURITY DEFINER RPCs.';
comment on function finance.jsonb_minor(jsonb,text,boolean,text) is
  'Parses a canonical base-10 JSON string into bigint minor units; rejects JSON numbers to prevent JavaScript precision loss.';
comment on function finance.safe_reference_map(jsonb,text[],text) is
  'Validates a bounded allowlisted reference map containing only safe identifiers, not arbitrary payload data.';
comment on function finance.check_allocation_balance() is
  'Deferred commit-time check that a transaction has exclusive positive allocations summing exactly to gross, including zero gross with no rows.';

-- No direct table/view/sequence/function access from application roles. RLS is
-- enabled on every finance base table above; the only data path is the audited
-- and permission-checked RPC surface below.
revoke all on all tables in schema finance from public, anon, authenticated, service_role;
revoke all on all sequences in schema finance from public, anon, authenticated, service_role;
revoke all on all functions in schema finance from public, anon, authenticated, service_role;
revoke all on function private.finance_has_permission(text),
  private.finance_bootstrap_first_owner(uuid,text)
from public, anon, authenticated, service_role;

revoke all on function public.finance_admin_grant_role(uuid,text,text),
  public.finance_admin_revoke_role(uuid,text,text),
  public.finance_admin_set_role_permission(text,text,boolean,text),
  public.finance_list_transactions(bigint,integer),
  public.finance_list_events(timestamptz,uuid,integer),
  public.finance_list_exceptions(timestamptz,uuid,integer),
  public.finance_list_audit(bigint,integer),
  public.finance_get_transaction(text,text)
from public, anon, authenticated, service_role;
grant execute on function public.finance_admin_grant_role(uuid,text,text),
  public.finance_admin_revoke_role(uuid,text,text),
  public.finance_admin_set_role_permission(text,text,boolean,text),
  public.finance_list_transactions(bigint,integer),
  public.finance_list_events(timestamptz,uuid,integer),
  public.finance_list_exceptions(timestamptz,uuid,integer),
  public.finance_list_audit(bigint,integer),
  public.finance_get_transaction(text,text)
to authenticated;

commit;
