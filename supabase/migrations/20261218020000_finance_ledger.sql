-- Finance Phase 3: proposed chart of accounts, accounting periods and double-entry ledger.
-- This migration depends on 20261218010000_finance_core.sql and deliberately grants no
-- finance roles to users. Every ledger table remains in the unexposed finance schema.
--
-- Core contract consumed here (verified against the Phase 2 migration):
--   finance.source_events(id uuid, event_type text, occurred_at timestamptz, status text)
--   finance.transactions(id uuid, transaction_id text, source_event_id uuid,
--     currency_code text, gross_amount_minor bigint, compensation_rule_version text,
--     policy_version text)
--   finance.allocations(id uuid, transaction_id uuid, allocation_type text,
--     amount_minor bigint > 0)
--   private.finance_has_permission(text) returns boolean
--   finance.append_audit(text,text,text,jsonb,jsonb,text) returns uuid
--   finance.record_exception(text,uuid,jsonb) returns uuid
--
-- Stable public RPC contract for typed wrappers and the local test harness:
--   finance_create_account(text,text,text,text,uuid,text,text) -> uuid
--   finance_change_account(uuid,text,text,text,text,uuid,text,boolean,text) -> integer
--   finance_review_account(uuid,text,text) -> integer
--   finance_create_mapping(text,text,text,integer,uuid,uuid,timestamptz,timestamptz,text,text,text) -> uuid
--   finance_review_mapping(uuid,text,text) -> uuid
--   finance_supersede_mapping(uuid,uuid,timestamptz,text) -> uuid
--   finance_create_period(date,date,text) -> uuid
--   finance_set_period_status(uuid,text,text) -> uuid
--   finance_set_fiscal_settings(integer,integer,text,text) -> void
--   finance_prepare_journal(date,text,text,text,uuid) -> uuid
--   finance_add_journal_line(uuid,uuid,text,bigint,bigint,text,text) -> uuid
--   finance_remove_journal_line(uuid,uuid,text) -> void
--   finance_revise_journal(uuid,text) -> integer
--   finance_submit_journal(uuid,text) -> jsonb
--   finance_review_journal(uuid,text,text) -> jsonb
--   finance_post_journal(uuid,date,text) -> jsonb
--   finance_reverse_entry(uuid,date,text) -> uuid
--   finance_post_event(p_event_id uuid,p_posting_date date) -> jsonb
--   finance_trial_balance(p_from_date date,p_through_date date,p_reason text) -> jsonb
--   finance_account_ledger(p_account_id uuid,p_from_date date,p_through_date date,
--     p_limit integer,p_offset integer,p_reason text,p_report_revision text default null) -> jsonb
-- All mutation RPCs require a nonblank reason. The read RPCs take an access reason and
-- write a sensitive-read audit event. `finance_post_event` never runs during ingestion.
-- Its policy version comes from the captured transaction; mapping effective ranges are
-- evaluated against source_events.occurred_at. Allocations are positive partitions;
-- refunds use a distinct event_type mapping, and discounts are not allocation rows.
-- Approved mapping supersessions are immutable links; finance_mapping_effective_to(uuid)
-- supplies the logical exclusive end used by mapping selection and overlap checks.
--
-- Lock order for mutating ledger paths: period row, source event (if any), mapping match-key
-- advisory locks sorted by key, mapping rows sorted by id, account rows sorted by id, journal
-- header, journal lines. Mapping approval and supersession take the same key before any row.
-- This serializes line edits/posting, mapping approval/event posting, period close/posting and
-- account deactivation/posting without reversing the common row-lock order.
--
-- Exception durability limit: expected failures are caught in a nested subtransaction,
-- ledger writes roll back, then finance.record_exception is called outside that block.
-- The caller must commit the returned failure JSON. An outer rollback, connection failure
-- or deferred commit-time constraint rejection cannot be logged durably by that failed
-- transaction and must be handled by its caller/retry process.

begin;

create schema if not exists finance;
revoke all on schema finance from public, anon, authenticated, service_role;

create sequence finance.journal_entry_number_seq as bigint start with 1 increment by 1 no cycle;

create table finance.accounts (
  id uuid primary key default gen_random_uuid(),
  account_number text not null unique check (account_number ~ '^[0-9]{4}$'),
  name text not null check (char_length(btrim(name)) between 1 and 160),
  account_type text not null check (account_type in (
    'asset', 'liability', 'equity', 'revenue', 'contra_revenue',
    'cost_of_revenue', 'operating_expense', 'other_income', 'other_expense'
  )),
  normal_balance text not null check (normal_balance in ('debit', 'credit')),
  parent_account_id uuid references finance.accounts(id) on delete restrict,
  reporting_category text check (reporting_category is null or char_length(reporting_category) <= 100),
  is_active boolean not null default true,
  approval_status text not null default 'proposed'
    check (approval_status in ('proposed', 'approved', 'rejected')),
  account_version integer not null default 1 check (account_version > 0),
  approved_by uuid,
  approved_at timestamptz,
  updated_by uuid,
  updated_reason text not null default 'CPA-proposed seed; approval required'
    check (char_length(btrim(updated_reason)) between 1 and 500),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((approval_status = 'approved') = (approved_by is not null and approved_at is not null))
);
create index finance_accounts_parent_idx on finance.accounts(parent_account_id);
create index finance_accounts_active_approval_idx on finance.accounts(is_active, approval_status, account_number);

-- Immutable classification snapshots make historical account reclassification visible.
-- Journal lines also copy account_version and the complete account classification.
create table finance.account_history (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references finance.accounts(id) on delete restrict,
  account_version integer not null check (account_version > 0),
  account_number text not null,
  name text not null,
  account_type text not null,
  normal_balance text not null,
  parent_account_id uuid,
  reporting_category text,
  is_active boolean not null,
  approval_status text not null,
  approved_by uuid,
  approved_at timestamptz,
  changed_by uuid,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  changed_at timestamptz not null default clock_timestamp(),
  unique(account_id, account_version)
);
create index finance_account_history_account_idx
  on finance.account_history(account_id, account_version desc);

create table finance.fiscal_settings (
  singleton boolean primary key default true check (singleton),
  fiscal_year_start_month smallint not null default 1 check (fiscal_year_start_month between 1 and 12),
  fiscal_year_start_day smallint not null default 1 check (fiscal_year_start_day between 1 and 31),
  reporting_currency text not null default 'USD' check (reporting_currency ~ '^[A-Z]{3}$'),
  updated_by uuid,
  updated_at timestamptz not null default clock_timestamp(),
  reason text not null default 'Owner-approved calendar-year/USD foundation'
    check (char_length(btrim(reason)) between 1 and 500)
);
insert into finance.fiscal_settings(singleton) values (true);

create table finance.periods (
  id uuid primary key default gen_random_uuid(),
  period_start date not null,
  period_end date not null,
  period_name text not null check (char_length(btrim(period_name)) between 1 and 100),
  status text not null default 'open'
    check (status in ('open', 'closing', 'awaiting_approval', 'closed', 'reopened')),
  closed_by uuid,
  closed_at timestamptz,
  reopened_by uuid,
  reopened_at timestamptz,
  status_reason text not null check (char_length(btrim(status_reason)) between 1 and 500),
  created_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (period_end >= period_start),
  -- Reopened periods retain the prior close provenance; reopened_by/at record the later transition.
  check (status <> 'closed' or (closed_by is not null and closed_at is not null)),
  unique(period_start, period_end)
);
create index finance_periods_range_idx on finance.periods(period_start, period_end, status);

-- Current-year calendar months are open by default. This creates no accounting balances.
insert into finance.periods(period_start, period_end, period_name, status, status_reason)
select d::date, (d + interval '1 month - 1 day')::date,
  to_char(d, 'YYYY-MM'), 'open', 'Owner-approved calendar-year foundation; no close controls asserted'
from generate_series(
  date_trunc('year', current_date::timestamp),
  date_trunc('year', current_date::timestamp) + interval '11 months',
  interval '1 month'
) as months(d);

create table finance.account_mappings (
  id uuid primary key default gen_random_uuid(),
  policy_version text not null check (char_length(btrim(policy_version)) between 1 and 100),
  event_type text not null check (event_type ~ '^[a-z][a-z0-9_.:-]{0,99}$'),
  allocation_type text not null check (allocation_type in (
    'platform_revenue', 'professional_compensation', 'affiliate_compensation',
    'vendor_compensation', 'tax', 'processing_fee', 'shipping', 'rounding', 'other'
  )),
  mapping_version integer not null check (mapping_version > 0),
  debit_account_id uuid not null references finance.accounts(id) on delete restrict,
  credit_account_id uuid not null references finance.accounts(id) on delete restrict,
  effective_from timestamptz not null,
  effective_to timestamptz,
  compensation_rule_version text,
  rule_basis text not null check (char_length(btrim(rule_basis)) between 1 and 1000),
  approval_status text not null default 'proposed'
    check (approval_status in ('proposed', 'approved', 'rejected')),
  created_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  approved_by uuid,
  approved_at timestamptz,
  decision_reason text,
  unique(policy_version, event_type, allocation_type, mapping_version),
  check (effective_to is null or effective_to > effective_from),
  check (debit_account_id <> credit_account_id),
  check ((approval_status = 'approved') = (approved_by is not null and approved_at is not null)),
  check (decision_reason is null or char_length(btrim(decision_reason)) between 1 and 500)
);
create index finance_mappings_match_idx on finance.account_mappings
  (policy_version, event_type, allocation_type, approval_status, effective_from, effective_to);

create table finance.mapping_supersessions (
  id uuid primary key default gen_random_uuid(),
  replaced_mapping_id uuid not null unique references finance.account_mappings(id) on delete restrict,
  replacement_mapping_id uuid not null unique references finance.account_mappings(id) on delete restrict,
  effective_at timestamptz not null,
  approved_by uuid not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  created_at timestamptz not null default clock_timestamp(),
  check (replaced_mapping_id <> replacement_mapping_id)
);
create index finance_mapping_supersession_cutoff_idx
  on finance.mapping_supersessions(replaced_mapping_id, effective_at);

create table finance.journal_entries (
  id uuid primary key default gen_random_uuid(),
  entry_number bigint not null unique default nextval('finance.journal_entry_number_seq'::regclass),
  entry_type text not null check (entry_type in (
    'manual', 'automatic', 'adjusting', 'reversing', 'accrual', 'deferral',
    'opening', 'closing', 'correction'
  )),
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'approved', 'rejected', 'posted')),
  transaction_date date not null,
  posting_date date,
  period_id uuid references finance.periods(id) on delete restrict,
  description text not null check (char_length(btrim(description)) between 1 and 500),
  source_event_id uuid references finance.source_events(id) on delete restrict,
  source_transaction_uuid uuid references finance.transactions(id) on delete restrict,
  source_transaction_id text,
  policy_version text,
  compensation_rule_version text,
  correction_of_entry_id uuid references finance.journal_entries(id) on delete restrict,
  reversal_of_entry_id uuid references finance.journal_entries(id) on delete restrict,
  revision integer not null default 1 check (revision > 0),
  submitted_revision integer,
  approved_revision integer,
  created_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  submitted_by uuid,
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_reason text,
  approval_method text check (approval_method in ('independent_user', 'approved_mappings')),
  posted_by uuid,
  posted_at timestamptz,
  mutation_reason text not null check (char_length(btrim(mutation_reason)) between 1 and 500),
  unique(reversal_of_entry_id),
  check ((status = 'posted') = (posting_date is not null and period_id is not null and posted_by is not null and posted_at is not null)),
  check ((status in ('approved', 'posted')) = (approved_revision is not null)),
  check (approved_revision is null or approved_revision = revision),
  check ((status in ('approved', 'posted')) = (approval_method is not null)),
  check (entry_type <> 'automatic' or source_event_id is not null),
  check (entry_type <> 'reversing' or reversal_of_entry_id is not null),
  check (entry_type <> 'correction' or correction_of_entry_id is not null),
  check (entry_type <> 'manual' or (source_event_id is null and reversal_of_entry_id is null)),
  check (source_transaction_id is null or char_length(source_transaction_id) <= 100)
);
create unique index finance_one_automatic_entry_per_event_idx
  on finance.journal_entries(source_event_id)
  where entry_type = 'automatic';
create index finance_journal_status_date_idx on finance.journal_entries(status, transaction_date, entry_number);
create index finance_journal_posted_idx on finance.journal_entries(posting_date, entry_number)
  where status = 'posted';
create index finance_journal_correction_idx on finance.journal_entries(correction_of_entry_id)
  where correction_of_entry_id is not null;

create table finance.journal_lines (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references finance.journal_entries(id) on delete restrict,
  line_number integer not null check (line_number > 0),
  account_id uuid not null references finance.accounts(id) on delete restrict,
  account_version integer not null check (account_version > 0),
  account_number_snapshot text not null,
  account_name_snapshot text not null,
  account_type_snapshot text not null,
  normal_balance_snapshot text not null check (normal_balance_snapshot in ('debit', 'credit')),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  debit_minor bigint not null default 0 check (debit_minor >= 0),
  credit_minor bigint not null default 0 check (credit_minor >= 0),
  line_description text,
  allocation_id uuid references finance.allocations(id) on delete restrict,
  allocation_type text,
  mapping_id uuid references finance.account_mappings(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  unique(entry_id, line_number),
  check ((debit_minor > 0 and credit_minor = 0) or (credit_minor > 0 and debit_minor = 0)),
  check (allocation_type is null or allocation_type in (
    'platform_revenue', 'professional_compensation', 'affiliate_compensation',
    'vendor_compensation', 'tax', 'processing_fee', 'shipping', 'rounding', 'other'
  ))
);
create index finance_journal_lines_entry_idx on finance.journal_lines(entry_id, line_number);
create index finance_journal_lines_account_currency_idx on finance.journal_lines(account_id, currency, entry_id);
create index finance_journal_lines_allocation_idx on finance.journal_lines(allocation_id)
  where allocation_id is not null;

alter sequence finance.journal_entry_number_seq owned by finance.journal_entries.entry_number;

-- No table policies are present. RLS denies direct table access even if a later grant is
-- accidentally added; SECURITY DEFINER RPCs below are the only application boundary.
alter table finance.accounts enable row level security;
alter table finance.accounts force row level security;
alter table finance.account_history enable row level security;
alter table finance.account_history force row level security;
alter table finance.fiscal_settings enable row level security;
alter table finance.fiscal_settings force row level security;
alter table finance.periods enable row level security;
alter table finance.periods force row level security;
alter table finance.account_mappings enable row level security;
alter table finance.account_mappings force row level security;
alter table finance.mapping_supersessions enable row level security;
alter table finance.mapping_supersessions force row level security;
alter table finance.journal_entries enable row level security;
alter table finance.journal_entries force row level security;
alter table finance.journal_lines enable row level security;
alter table finance.journal_lines force row level security;

revoke all on all tables in schema finance from public, anon, authenticated, service_role;
revoke all on all sequences in schema finance from public, anon, authenticated, service_role;

create function finance.finance_account_version_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.account_version := 1;
  elsif row(new.account_number, new.name, new.account_type, new.normal_balance,
      new.parent_account_id, new.reporting_category, new.is_active, new.approval_status,
      new.approved_by, new.approved_at)
    is distinct from
      row(old.account_number, old.name, old.account_type, old.normal_balance,
      old.parent_account_id, old.reporting_category, old.is_active, old.approval_status,
      old.approved_by, old.approved_at) then
    new.account_version := old.account_version + 1;
    new.updated_at := clock_timestamp();
  else
    new.account_version := old.account_version;
  end if;
  return new;
end;
$$;

create function finance.finance_account_history_after_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into finance.account_history(account_id, account_version, account_number, name,
      account_type, normal_balance, parent_account_id, reporting_category, is_active,
      approval_status, approved_by, approved_at, changed_by, reason)
    values (new.id, new.account_version, new.account_number, new.name, new.account_type,
      new.normal_balance, new.parent_account_id, new.reporting_category, new.is_active,
      new.approval_status, new.approved_by, new.approved_at, new.updated_by, new.updated_reason);
    return null;
  end if;
  if row(new.account_number, new.name, new.account_type, new.normal_balance,
      new.parent_account_id, new.reporting_category, new.is_active, new.approval_status,
      new.approved_by, new.approved_at)
    is distinct from
      row(old.account_number, old.name, old.account_type, old.normal_balance,
      old.parent_account_id, old.reporting_category, old.is_active, old.approval_status,
      old.approved_by, old.approved_at) then
    insert into finance.account_history(account_id, account_version, account_number, name,
      account_type, normal_balance, parent_account_id, reporting_category, is_active,
      approval_status, approved_by, approved_at, changed_by, reason)
    values (new.id, new.account_version, new.account_number, new.name, new.account_type,
      new.normal_balance, new.parent_account_id, new.reporting_category, new.is_active,
      new.approval_status, new.approved_by, new.approved_at, new.updated_by, new.updated_reason);
  end if;
  return null;
end;
$$;
create trigger finance_account_version_before_write
before insert or update on finance.accounts
for each row execute function finance.finance_account_version_before_write();
create trigger finance_account_history_after_write
after insert or update on finance.accounts
for each row execute function finance.finance_account_history_after_write();

create function finance.finance_guard_account_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Account history is append-only' using errcode = '55000';
end;
$$;
create trigger finance_account_history_immutable
before update or delete on finance.account_history
for each row execute function finance.finance_guard_account_history();
create trigger finance_account_history_no_truncate
before truncate on finance.account_history
for each statement execute function finance.finance_guard_account_history();

-- The seed is a proposed starting chart, never an accounting-policy approval.
with proposed_accounts(account_number, name, account_type, normal_balance) as (
  values
    ('1010','Operating bank account','asset','debit'),
    ('1020','Reserve bank account','asset','debit'),
    ('1030','Payment processor clearing','asset','debit'),
    ('1040','Accounts receivable','asset','debit'),
    ('1050','Prepaid expenses','asset','debit'),
    ('1060','Inventory','asset','debit'),
    ('1070','Equipment and fixed assets','asset','debit'),
    ('1080','Other current assets','asset','debit'),
    ('1090','Accumulated depreciation, contra-asset','asset','credit'),
    ('2010','Accounts payable','liability','credit'),
    ('2020','Coach compensation payable','liability','credit'),
    ('2030','Nutritionist compensation payable','liability','credit'),
    ('2040','Affiliate commissions payable','liability','credit'),
    ('2050','Vendor compensation payable','liability','credit'),
    ('2060','Sales tax payable','liability','credit'),
    ('2070','Deferred revenue','liability','credit'),
    ('2080','Refund liabilities','liability','credit'),
    ('2090','Credit card liabilities','liability','credit'),
    ('2100','Payroll liabilities','liability','credit'),
    ('2110','Other accrued liabilities','liability','credit'),
    ('2120','Other financial obligations','liability','credit'),
    ('3010','Owner contributions','equity','credit'),
    ('3020','Retained earnings','equity','credit'),
    ('3030','Owner distributions','equity','debit'),
    ('3040','Current-year earnings','equity','credit'),
    ('4010','Member subscription revenue','revenue','credit'),
    ('4020','Coach subscription revenue','revenue','credit'),
    ('4030','Nutritionist subscription revenue','revenue','credit'),
    ('4040','Combined professional subscription revenue','revenue','credit'),
    ('4050','Affiliate enrollment revenue','revenue','credit'),
    ('4060','Affiliate re-enrollment revenue','revenue','credit'),
    ('4070','Marketplace commission revenue','revenue','credit'),
    ('4080','Direct product revenue','revenue','credit'),
    ('4090','Other platform revenue','revenue','credit'),
    ('4100','Sales returns and allowances, contra-revenue','contra_revenue','debit'),
    ('5010','Payment processing costs','cost_of_revenue','debit'),
    ('5020','Affiliate commission expense','cost_of_revenue','debit'),
    ('5030','Product fulfillment costs','cost_of_revenue','debit'),
    ('5040','Direct service delivery costs','cost_of_revenue','debit'),
    ('5050','Product cost of goods sold','cost_of_revenue','debit'),
    ('5060','Other direct costs','cost_of_revenue','debit'),
    ('6010','Payroll','operating_expense','debit'),
    ('6020','Contractor expenses','operating_expense','debit'),
    ('6030','Advertising and marketing','operating_expense','debit'),
    ('6040','Software subscriptions','operating_expense','debit'),
    ('6050','Hosting and infrastructure','operating_expense','debit'),
    ('6060','Legal and professional services','operating_expense','debit'),
    ('6070','Insurance','operating_expense','debit'),
    ('6080','Office and administrative expenses','operating_expense','debit'),
    ('6090','Travel and business expenses','operating_expense','debit'),
    ('6100','Depreciation and amortization','operating_expense','debit'),
    ('6110','Banking fees','operating_expense','debit'),
    ('6120','Other operating expenses','operating_expense','debit'),
    ('7010','Interest income','other_income','credit'),
    ('7020','Interest expense','other_expense','debit'),
    ('7030','Other non-operating income','other_income','credit'),
    ('7040','Other non-operating expenses','other_expense','debit')
)
insert into finance.accounts(account_number, name, account_type, normal_balance,
  approval_status, updated_reason)
select account_number, name, account_type, normal_balance, 'proposed',
  'CPA-proposed chart account; approval required before posting'
from proposed_accounts
on conflict(account_number) do nothing;

create function finance.finance_actor_for_permission(p_permission text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null or not coalesce(private.finance_has_permission(p_permission), false) then
    raise exception 'Finance permission required: %', p_permission using errcode = '42501';
  end if;
  return v_actor;
end;
$$;

create function finance.finance_required_reason(p_reason text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'A reason between 1 and 500 characters is required' using errcode = '22023';
  end if;
  return btrim(p_reason);
end;
$$;

create function finance.finance_exception_result(
  p_category text, p_event_id uuid, p_details jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_exception_id uuid;
begin
  v_exception_id := finance.record_exception(p_category, p_event_id, p_details);
  return jsonb_build_object(
    'ok', false,
    'code', p_details ->> 'reason_code',
    'exception_id', v_exception_id,
    'details', p_details
  );
end;
$$;

-- Exactly one period must cover a posting date. API creation serializes the range check;
-- this second check also rejects corrupt/legacy overlapping ranges instead of picking one.
create function finance.finance_lock_period_for_date(
  p_date date, p_required boolean, p_require_postable boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_period_id uuid;
  v_status text;
begin
  select array_agg(p.id order by p.id)
    into v_ids
  from finance.periods p
  where p.period_start <= p_date and p.period_end >= p_date;

  if coalesce(cardinality(v_ids), 0) = 0 then
    if p_required then
      raise exception 'No accounting period covers the requested date'
        using errcode = 'P0001', detail = 'period_missing';
    end if;
    return null;
  end if;
  if cardinality(v_ids) <> 1 then
    raise exception 'More than one accounting period covers the requested date'
      using errcode = 'P0001', detail = 'period_ambiguous';
  end if;

  v_period_id := v_ids[1];
  perform p.id from finance.periods p where p.id = v_period_id for update;
  select p.status into v_status from finance.periods p where p.id = v_period_id;
  if p_require_postable and v_status not in ('open', 'reopened') then
    raise exception 'Accounting period is not open for posting'
      using errcode = 'P0001', detail = 'period_locked';
  end if;
  return v_period_id;
end;
$$;

create function finance.finance_lock_accounts(p_account_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  for v_id in
    select a.id
    from finance.accounts a
    where a.id = any(coalesce(p_account_ids, array[]::uuid[]))
    order by a.id
    for update
  loop
    null;
  end loop;
end;
$$;

create function finance.finance_journal_validation(p_entry_id uuid, p_require_approved boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entry finance.journal_entries%rowtype;
  v_count bigint; v_original_count bigint;
begin
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'entry_not_found');
  end if;
  if p_require_approved and (v_entry.status not in ('approved', 'posted')
      or v_entry.approved_revision is distinct from v_entry.revision) then
    return jsonb_build_object('ok', false, 'code', 'entry_not_approved');
  end if;

  select count(*) into v_count from finance.journal_lines l where l.entry_id = p_entry_id;
  if v_count < 2 then
    return jsonb_build_object('ok', false, 'code', 'entry_needs_two_lines', 'line_count', v_count);
  end if;

  if exists (
    select 1 from finance.journal_lines l
    where l.entry_id = p_entry_id
    group by l.currency
    having sum(l.debit_minor::numeric) <> sum(l.credit_minor::numeric)
  ) then
    return jsonb_build_object('ok', false, 'code', 'entry_unbalanced_by_currency');
  end if;

  if exists (
    select 1
    from finance.journal_lines l
    left join finance.accounts a on a.id = l.account_id
    left join finance.account_history h
      on h.account_id = l.account_id and h.account_version = l.account_version
    where l.entry_id = p_entry_id
      and (a.id is null or a.approval_status <> 'approved' or not a.is_active
        or a.account_version <> l.account_version
        or h.account_id is null
        or h.account_number is distinct from l.account_number_snapshot
        or h.name is distinct from l.account_name_snapshot
        or h.account_type is distinct from l.account_type_snapshot
        or h.normal_balance is distinct from l.normal_balance_snapshot)
  ) then
    return jsonb_build_object('ok', false, 'code', 'account_not_current_approved_active');
  end if;

  if v_entry.entry_type = 'reversing' then
    if not exists(select 1 from finance.journal_entries o
      where o.id = v_entry.reversal_of_entry_id and o.status = 'posted') then
      return jsonb_build_object('ok', false, 'code', 'reversal_original_not_posted');
    end if;
    select count(*) into v_original_count from finance.journal_lines o
      where o.entry_id = v_entry.reversal_of_entry_id;
    if v_count <> v_original_count or exists (
      select 1 from finance.journal_lines o
      left join finance.journal_lines r
        on r.entry_id = p_entry_id and r.line_number = o.line_number
      where o.entry_id = v_entry.reversal_of_entry_id
        and (r.id is null
          or r.account_id is distinct from o.account_id
          or r.currency is distinct from o.currency
          or r.debit_minor is distinct from o.credit_minor
          or r.credit_minor is distinct from o.debit_minor
          or r.allocation_id is distinct from o.allocation_id
          or r.allocation_type is distinct from o.allocation_type
          or r.mapping_id is distinct from o.mapping_id)
    ) then
      return jsonb_build_object('ok', false, 'code', 'reversal_not_full');
    end if;
  end if;

  return jsonb_build_object('ok', true, 'line_count', v_count);
end;
$$;

create function finance.finance_mapping_effective_to(p_mapping_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when s.effective_at is null then m.effective_to
    when m.effective_to is null then s.effective_at
    else least(m.effective_to, s.effective_at)
  end
  from finance.account_mappings m
  left join finance.mapping_supersessions s on s.replaced_mapping_id = m.id
  where m.id = p_mapping_id
$$;

create function finance.finance_mapping_supersession_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_old finance.account_mappings%rowtype; v_new finance.account_mappings%rowtype;
begin
  if tg_op = 'UPDATE' or tg_op = 'DELETE' then
    raise exception 'Mapping supersession relationships are immutable' using errcode = '55000';
  end if;
  select * into v_old from finance.account_mappings m where m.id = new.replaced_mapping_id;
  select * into v_new from finance.account_mappings m where m.id = new.replacement_mapping_id;
  if v_old.id is null or v_new.id is null
    or v_old.approval_status <> 'approved' or v_new.approval_status <> 'proposed'
    or v_old.policy_version is distinct from v_new.policy_version
    or v_old.event_type is distinct from v_new.event_type
    or v_old.allocation_type is distinct from v_new.allocation_type
    or v_old.compensation_rule_version is distinct from v_new.compensation_rule_version
    or v_new.mapping_version <= v_old.mapping_version
    or v_new.effective_from is distinct from new.effective_at
    or new.effective_at < v_old.effective_from
    or (finance.finance_mapping_effective_to(v_old.id) is not null
      and new.effective_at >= finance.finance_mapping_effective_to(v_old.id)) then
    raise exception 'Invalid mapping supersession relationship' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger finance_mapping_supersession_guard
before insert or update or delete on finance.mapping_supersessions
for each row execute function finance.finance_mapping_supersession_guard();

create function finance.finance_mapping_supersession_truncate_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Mapping supersessions cannot be truncated' using errcode = '55000';
end;
$$;
create trigger finance_mapping_supersession_no_truncate
before truncate on finance.mapping_supersessions
for each statement execute function finance.finance_mapping_supersession_truncate_guard();

create function finance.finance_mapping_immutable_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Accounting mapping versions cannot be deleted' using errcode = '55000';
  end if;
  if old.approval_status <> 'proposed'
    or new.approval_status not in ('approved', 'rejected')
    or row(new.id, new.policy_version, new.event_type, new.allocation_type, new.mapping_version,
        new.debit_account_id, new.credit_account_id, new.effective_from, new.effective_to,
        new.compensation_rule_version, new.rule_basis, new.created_by, new.created_at)
      is distinct from
      row(old.id, old.policy_version, old.event_type, old.allocation_type, old.mapping_version,
        old.debit_account_id, old.credit_account_id, old.effective_from, old.effective_to,
        old.compensation_rule_version, old.rule_basis, old.created_by, old.created_at) then
    raise exception 'Mapping versions are immutable; create a new version' using errcode = '55000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    new.policy_version || chr(31) || new.event_type || chr(31) || new.allocation_type, 0));
  if new.approval_status = 'approved' and exists (
    select 1 from finance.account_mappings m
    where m.id <> new.id
      and m.policy_version = new.policy_version
      and m.event_type = new.event_type
      and m.allocation_type = new.allocation_type
      and m.compensation_rule_version is not distinct from new.compensation_rule_version
      and m.approval_status = 'approved'
      and tstzrange(m.effective_from,
          coalesce(finance.finance_mapping_effective_to(m.id), 'infinity'::timestamptz), '[)')
        && tstzrange(new.effective_from, coalesce(new.effective_to, 'infinity'::timestamptz), '[)')
  ) then
    raise exception 'Approved mapping effective ranges cannot overlap' using errcode = '23505';
  end if;
  return new;
end;
$$;
create trigger finance_mapping_immutable
before update or delete on finance.account_mappings
for each row execute function finance.finance_mapping_immutable_guard();
create function finance.finance_mapping_truncate_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Accounting mapping versions cannot be truncated' using errcode = '55000';
end;
$$;
create trigger finance_mapping_no_truncate
before truncate on finance.account_mappings
for each statement execute function finance.finance_mapping_truncate_guard();

create function finance.finance_period_boundary_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Accounting period boundaries are immutable' using errcode = '55000';
  end if;
  if row(new.period_start, new.period_end) is distinct from row(old.period_start, old.period_end) then
    raise exception 'Accounting period boundaries are immutable' using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger finance_period_boundary_immutable
before update or delete on finance.periods
for each row execute function finance.finance_period_boundary_guard();

create function finance.finance_account_delete_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from finance.journal_lines l where l.account_id = old.id) then
    raise exception 'Accounts with journal activity cannot be deleted; deactivate instead'
      using errcode = '55000';
  end if;
  raise exception 'Chart accounts are retained; deactivate instead' using errcode = '55000';
end;
$$;
create trigger finance_account_delete_blocked
before delete on finance.accounts
for each row execute function finance.finance_account_delete_guard();

-- Account administration. New and changed accounts are proposed until explicitly reviewed.
create function public.finance_create_account(
  p_account_number text, p_name text, p_account_type text, p_normal_balance text,
  p_parent_account_id uuid, p_reporting_category text, p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid; v_reason text; v_id uuid;
begin
  v_actor := finance.finance_actor_for_permission('coa.manage');
  v_reason := finance.finance_required_reason(p_reason);
  perform pg_advisory_xact_lock(hashtextextended('finance.account-hierarchy', 0));
  if p_parent_account_id is not null then
    perform a.id from finance.accounts a where a.id = p_parent_account_id for update;
    if not found then raise exception 'Parent account not found' using errcode = '22023'; end if;
  end if;
  insert into finance.accounts(account_number, name, account_type, normal_balance,
    parent_account_id, reporting_category, approval_status, updated_by, updated_reason)
  values (p_account_number, p_name, p_account_type, p_normal_balance,
    p_parent_account_id, p_reporting_category, 'proposed', v_actor, v_reason)
  returning id into v_id;
  perform finance.append_audit('account.created', 'account', v_id::text, '{}'::jsonb,
    jsonb_build_object('account_number', p_account_number, 'name', p_name,
      'account_type', p_account_type, 'normal_balance', p_normal_balance,
      'approval_status', 'proposed'), v_reason);
  return v_id;
end;
$$;

create function public.finance_change_account(
  p_account_id uuid, p_account_number text, p_name text, p_account_type text,
  p_normal_balance text, p_parent_account_id uuid, p_reporting_category text,
  p_is_active boolean, p_reason text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_old finance.accounts%rowtype;
  v_status text; v_approved_by uuid; v_approved_at timestamptz;
  v_parent uuid; v_cycle boolean; v_new_version integer;
begin
  v_actor := finance.finance_actor_for_permission('coa.manage');
  v_reason := finance.finance_required_reason(p_reason);
  -- Serialize graph edits before any account row lock; disjoint moves can jointly form a cycle.
  perform pg_advisory_xact_lock(hashtextextended('finance.account-hierarchy', 0));
  perform finance.finance_lock_accounts(array[p_account_id, p_parent_account_id]);
  select * into v_old from finance.accounts a where a.id = p_account_id;
  if not found then raise exception 'Account not found' using errcode = '22023'; end if;
  if p_parent_account_id = p_account_id then
    raise exception 'An account cannot be its own parent' using errcode = '22023';
  end if;
  if p_parent_account_id is not null and not exists (
    select 1 from finance.accounts a where a.id = p_parent_account_id
  ) then raise exception 'Parent account not found' using errcode = '22023'; end if;

  with recursive ancestors(id, parent_account_id) as (
    select a.id, a.parent_account_id from finance.accounts a where a.id = p_parent_account_id
    union
    select a.id, a.parent_account_id from finance.accounts a
    join ancestors x on x.parent_account_id = a.id
  )
  select exists(select 1 from ancestors x where x.id = p_account_id) into v_cycle;
  if v_cycle then raise exception 'Account parent would create a cycle' using errcode = '22023'; end if;

  if row(p_account_number, p_name, p_account_type, p_normal_balance,
      p_parent_account_id, p_reporting_category)
    is distinct from
      row(v_old.account_number, v_old.name, v_old.account_type, v_old.normal_balance,
      v_old.parent_account_id, v_old.reporting_category) then
    v_status := 'proposed'; v_approved_by := null; v_approved_at := null;
  else
    v_status := v_old.approval_status;
    v_approved_by := v_old.approved_by; v_approved_at := v_old.approved_at;
  end if;
  if p_is_active and not v_old.is_active then
    v_status := 'proposed'; v_approved_by := null; v_approved_at := null;
  end if;

  update finance.accounts set account_number = p_account_number, name = p_name,
    account_type = p_account_type, normal_balance = p_normal_balance,
    parent_account_id = p_parent_account_id, reporting_category = p_reporting_category,
    is_active = p_is_active, approval_status = v_status, approved_by = v_approved_by,
    approved_at = v_approved_at, updated_by = v_actor, updated_reason = v_reason
  where id = p_account_id
  returning account_version into v_new_version;

  perform finance.append_audit('account.changed', 'account', p_account_id::text,
    to_jsonb(v_old), jsonb_build_object('account_number', p_account_number, 'name', p_name,
      'account_type', p_account_type, 'normal_balance', p_normal_balance,
      'parent_account_id', p_parent_account_id, 'reporting_category', p_reporting_category,
      'is_active', p_is_active, 'approval_status', v_status,
      'account_version', v_new_version), v_reason);
  return v_new_version;
end;
$$;

create function public.finance_review_account(p_account_id uuid, p_decision text, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid; v_reason text; v_account finance.accounts%rowtype; v_new_version integer;
begin
  v_actor := finance.finance_actor_for_permission('coa.manage');
  v_reason := finance.finance_required_reason(p_reason);
  select * into v_account from finance.accounts a where a.id = p_account_id for update;
  if not found then raise exception 'Account not found' using errcode = '22023'; end if;
  if v_account.approval_status <> 'proposed' then
    raise exception 'Only proposed accounts can be reviewed' using errcode = '55000';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;
  if p_decision = 'approve' and not v_account.is_active then
    raise exception 'Inactive accounts cannot be approved' using errcode = '23514';
  end if;
  update finance.accounts set approval_status = case p_decision when 'approve' then 'approved' else 'rejected' end,
    approved_by = case p_decision when 'approve' then v_actor else null end,
    approved_at = case p_decision when 'approve' then clock_timestamp() else null end,
    updated_by = v_actor, updated_reason = v_reason
  where id = p_account_id
  returning account_version into v_new_version;
  perform finance.append_audit('account.' || p_decision, 'account', p_account_id::text,
    to_jsonb(v_account), jsonb_build_object('decision', p_decision,
      'approval_status', case p_decision when 'approve' then 'approved' else 'rejected' end,
      'account_version', v_new_version), v_reason);
  return v_new_version;
end;
$$;

-- Mapping proposals are immutable; review is the only permitted status transition.
create function public.finance_create_mapping(
  p_policy_version text, p_event_type text, p_allocation_type text, p_mapping_version integer,
  p_debit_account_id uuid, p_credit_account_id uuid, p_effective_from timestamptz,
  p_effective_to timestamptz, p_compensation_rule_version text, p_rule_basis text, p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid; v_reason text; v_id uuid;
begin
  v_actor := finance.finance_actor_for_permission('mapping.approve');
  v_reason := finance.finance_required_reason(p_reason);
  if p_debit_account_id = p_credit_account_id then
    raise exception 'Debit and credit accounts must differ' using errcode = '22023';
  end if;
  perform finance.finance_lock_accounts(array[p_debit_account_id, p_credit_account_id]);
  if not exists(select 1 from finance.accounts a where a.id = p_debit_account_id)
     or not exists(select 1 from finance.accounts a where a.id = p_credit_account_id) then
    raise exception 'Mapping accounts must exist' using errcode = '22023';
  end if;
  insert into finance.account_mappings(policy_version, event_type, allocation_type,
    mapping_version, debit_account_id, credit_account_id, effective_from, effective_to,
    compensation_rule_version, rule_basis, approval_status, created_by, decision_reason)
  values (p_policy_version, p_event_type, p_allocation_type, p_mapping_version,
    p_debit_account_id, p_credit_account_id, p_effective_from, p_effective_to,
    p_compensation_rule_version, p_rule_basis, 'proposed', v_actor, v_reason)
  returning id into v_id;
  perform finance.append_audit('mapping.proposed', 'account_mapping', v_id::text, '{}'::jsonb,
    jsonb_build_object('policy_version', p_policy_version, 'event_type', p_event_type,
      'allocation_type', p_allocation_type, 'mapping_version', p_mapping_version,
      'debit_account_id', p_debit_account_id, 'credit_account_id', p_credit_account_id,
      'effective_from', p_effective_from, 'effective_to', p_effective_to,
      'compensation_rule_version', p_compensation_rule_version,
      'approval_status', 'proposed'), v_reason);
  return v_id;
end;
$$;

create function public.finance_review_mapping(p_mapping_id uuid, p_decision text, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid; v_reason text; v_mapping finance.account_mappings%rowtype; v_key text;
begin
  v_actor := finance.finance_actor_for_permission('mapping.approve');
  v_reason := finance.finance_required_reason(p_reason);
  select * into v_mapping from finance.account_mappings m where m.id = p_mapping_id;
  if not found then raise exception 'Mapping not found' using errcode = '22023'; end if;
  v_key := v_mapping.policy_version || chr(31) || v_mapping.event_type || chr(31) || v_mapping.allocation_type;
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));
  select * into v_mapping from finance.account_mappings m where m.id = p_mapping_id for update;
  if v_mapping.approval_status <> 'proposed' then
    raise exception 'Mapping versions are immutable after review' using errcode = '55000';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;
  perform finance.finance_lock_accounts(array[v_mapping.debit_account_id, v_mapping.credit_account_id]);
  if p_decision = 'approve' and exists (
    select 1 from finance.accounts a
    where a.id in (v_mapping.debit_account_id, v_mapping.credit_account_id)
      and (a.approval_status <> 'approved' or not a.is_active)
  ) then
    raise exception 'Mappings require approved active accounts' using errcode = '23514';
  end if;
  update finance.account_mappings set
    approval_status = case p_decision when 'approve' then 'approved' else 'rejected' end,
    approved_by = case p_decision when 'approve' then v_actor else null end,
    approved_at = case p_decision when 'approve' then clock_timestamp() else null end,
    decision_reason = v_reason
  where id = p_mapping_id;
  perform finance.append_audit('mapping.' || p_decision, 'account_mapping', p_mapping_id::text,
    to_jsonb(v_mapping), jsonb_build_object('decision', p_decision,
      'approval_status', case p_decision when 'approve' then 'approved' else 'rejected' end), v_reason);
  return p_mapping_id;
end;
$$;

create function public.finance_supersede_mapping(
  p_old_mapping_id uuid, p_new_mapping_id uuid, p_effective_at timestamptz, p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_old finance.account_mappings%rowtype;
  v_new finance.account_mappings%rowtype; v_key text; v_old_end timestamptz;
  v_supersession_id uuid;
begin
  v_actor := finance.finance_actor_for_permission('mapping.approve');
  v_reason := finance.finance_required_reason(p_reason);
  if p_effective_at is null or p_old_mapping_id = p_new_mapping_id then
    raise exception 'A distinct mapping pair and effective timestamp are required' using errcode = '22023';
  end if;

  select * into v_old from finance.account_mappings m where m.id = p_old_mapping_id;
  select * into v_new from finance.account_mappings m where m.id = p_new_mapping_id;
  if v_old.id is null or v_new.id is null then raise exception 'Mapping not found' using errcode = '22023'; end if;
  if row(v_old.policy_version, v_old.event_type, v_old.allocation_type)
      is distinct from row(v_new.policy_version, v_new.event_type, v_new.allocation_type) then
    raise exception 'Superseding mappings must share policy, event, and allocation keys' using errcode = '23514';
  end if;
  v_key := v_old.policy_version || chr(31) || v_old.event_type || chr(31) || v_old.allocation_type;
  -- Global match-key lock precedes sorted mapping locks, which precede sorted account locks.
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));
  perform m.id from finance.account_mappings m
    where m.id in (p_old_mapping_id, p_new_mapping_id) order by m.id for update;
  select * into v_old from finance.account_mappings m where m.id = p_old_mapping_id;
  select * into v_new from finance.account_mappings m where m.id = p_new_mapping_id;

  if v_old.approval_status <> 'approved' or v_new.approval_status <> 'proposed' then
    raise exception 'Supersession requires an approved old mapping and proposed replacement' using errcode = '55000';
  end if;
  if v_old.compensation_rule_version is distinct from v_new.compensation_rule_version
    or v_new.mapping_version <= v_old.mapping_version then
    raise exception 'Replacement mapping must preserve the compensation rule and increase its version' using errcode = '23514';
  end if;
  if v_new.effective_from is distinct from p_effective_at then
    raise exception 'Replacement effective_from must equal the supersession cutoff' using errcode = '23514';
  end if;
  v_old_end := finance.finance_mapping_effective_to(v_old.id);
  if p_effective_at < v_old.effective_from or (v_old_end is not null and p_effective_at >= v_old_end) then
    raise exception 'Supersession cutoff must fall inside the old mapping effective range' using errcode = '23514';
  end if;
  if exists (
    select 1 from finance.journal_lines l
    join finance.journal_entries j on j.id = l.entry_id and j.status = 'posted'
    join finance.source_events e on e.id = j.source_event_id
    where l.mapping_id = v_old.id and e.occurred_at >= p_effective_at
  ) then
    raise exception 'Cutoff would change the mapping applicable to posted event history' using errcode = '23514';
  end if;
  perform finance.finance_lock_accounts(array[
    v_old.debit_account_id, v_old.credit_account_id,
    v_new.debit_account_id, v_new.credit_account_id
  ]);
  if exists (
    select 1 from finance.accounts a
    where a.id in (v_new.debit_account_id, v_new.credit_account_id)
      and (a.approval_status <> 'approved' or not a.is_active)
  ) then
    raise exception 'Replacement mapping requires approved active accounts' using errcode = '23514';
  end if;

  insert into finance.mapping_supersessions(
    replaced_mapping_id, replacement_mapping_id, effective_at, approved_by, reason
  ) values (v_old.id, v_new.id, p_effective_at, v_actor, v_reason)
  returning id into v_supersession_id;
  update finance.account_mappings set approval_status = 'approved',
    approved_by = v_actor, approved_at = clock_timestamp(), decision_reason = v_reason
  where id = v_new.id;

  perform finance.append_audit('mapping.superseded', 'account_mapping', v_old.id::text,
    to_jsonb(v_old), jsonb_build_object('supersession_id', v_supersession_id,
      'replacement_mapping_id', v_new.id, 'effective_at', p_effective_at,
      'logical_effective_to', p_effective_at), v_reason);
  perform finance.append_audit('mapping.approved_via_supersession', 'account_mapping', v_new.id::text,
    to_jsonb(v_new), jsonb_build_object('approval_status', 'approved',
      'approved_by', v_actor, 'effective_at', p_effective_at), v_reason);
  perform finance.append_audit('mapping.supersession.created', 'mapping_supersession', v_supersession_id::text,
    '{}'::jsonb, jsonb_build_object('replaced_mapping_id', v_old.id,
      'replacement_mapping_id', v_new.id, 'effective_at', p_effective_at), v_reason);
  return v_supersession_id;
end;
$$;

-- Fiscal configuration and period ranges are explicit; closing storage is not a claim that
-- the later reconciliation/checklist workflow has been implemented.
create function public.finance_set_fiscal_settings(
  p_start_month integer, p_start_day integer, p_reporting_currency text, p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid; v_reason text; v_old jsonb;
begin
  v_actor := finance.finance_actor_for_permission('period.configure');
  v_reason := finance.finance_required_reason(p_reason);
  if p_start_month not between 1 and 12 or p_start_day not between 1 and 31
     or p_reporting_currency is null or p_reporting_currency !~ '^[A-Z]{3}$' then
    raise exception 'Invalid fiscal settings' using errcode = '22023';
  end if;
  perform make_date(2000, p_start_month, p_start_day);
  select to_jsonb(s) into v_old from finance.fiscal_settings s where s.singleton for update;
  update finance.fiscal_settings set fiscal_year_start_month = p_start_month,
    fiscal_year_start_day = p_start_day, reporting_currency = p_reporting_currency,
    updated_by = v_actor, updated_at = clock_timestamp(), reason = v_reason
  where singleton;
  perform finance.append_audit('fiscal_settings.changed', 'fiscal_settings', 'singleton',
    coalesce(v_old, '{}'::jsonb), jsonb_build_object('fiscal_year_start_month', p_start_month,
      'fiscal_year_start_day', p_start_day, 'reporting_currency', p_reporting_currency), v_reason);
end;
$$;

create function public.finance_create_period(p_start date, p_end date, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid; v_reason text; v_id uuid;
begin
  v_actor := finance.finance_actor_for_permission('period.configure');
  v_reason := finance.finance_required_reason(p_reason);
  if p_start is null or p_end is null or p_end < p_start then
    raise exception 'Invalid period range' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('finance.period-range', 0));
  if exists(select 1 from finance.periods p where p.period_start <= p_end and p.period_end >= p_start) then
    raise exception 'Accounting periods cannot overlap' using errcode = '23P01';
  end if;
  insert into finance.periods(period_start, period_end, period_name, status,
    status_reason, created_by)
  values (p_start, p_end, p_start::text || ' to ' || p_end::text, 'open', v_reason, v_actor)
  returning id into v_id;
  perform finance.append_audit('period.created', 'period', v_id::text, '{}'::jsonb,
    jsonb_build_object('period_start', p_start, 'period_end', p_end, 'status', 'open'), v_reason);
  return v_id;
end;
$$;

create function public.finance_set_period_status(p_period_id uuid, p_status text, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_old finance.periods%rowtype; v_permission text;
  v_allowed boolean := false;
begin
  v_permission := case when p_status = 'reopened' then 'period.reopen' else 'period.close' end;
  v_actor := finance.finance_actor_for_permission(v_permission);
  v_reason := finance.finance_required_reason(p_reason);
  select * into v_old from finance.periods p where p.id = p_period_id for update;
  if not found then raise exception 'Period not found' using errcode = '22023'; end if;
  v_allowed := (v_old.status = 'open' and p_status = 'closing')
    or (v_old.status = 'closing' and p_status in ('awaiting_approval', 'open'))
    or (v_old.status = 'awaiting_approval' and p_status in ('closed', 'open'))
    or (v_old.status = 'closed' and p_status = 'reopened')
    or (v_old.status = 'reopened' and p_status in ('closing', 'open'));
  if not v_allowed then raise exception 'Invalid period status transition' using errcode = '55000'; end if;
  update finance.periods set status = p_status,
    closed_by = case when p_status = 'closed' then v_actor else closed_by end,
    closed_at = case when p_status = 'closed' then clock_timestamp() else closed_at end,
    reopened_by = case when p_status = 'reopened' then v_actor else reopened_by end,
    reopened_at = case when p_status = 'reopened' then clock_timestamp() else reopened_at end,
    status_reason = v_reason, updated_at = clock_timestamp()
  where id = p_period_id;
  perform finance.append_audit('period.status_changed', 'period', p_period_id::text,
    to_jsonb(v_old), jsonb_build_object('status', p_status), v_reason);
  return p_period_id;
end;
$$;

create function finance.finance_journal_header_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare v_transition_ok boolean := false;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'Journal entries must be created as drafts' using errcode = '55000';
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    raise exception 'Journal history is retained; entries cannot be deleted' using errcode = '55000';
  end if;

  if old.status = 'posted' then
    raise exception 'Posted journal entries are immutable' using errcode = '55000';
  end if;
  if row(new.id, new.entry_number, new.entry_type, new.transaction_date, new.description,
      new.source_event_id, new.source_transaction_uuid, new.source_transaction_id,
      new.policy_version, new.compensation_rule_version, new.correction_of_entry_id,
      new.reversal_of_entry_id, new.created_by, new.created_at)
    is distinct from
      row(old.id, old.entry_number, old.entry_type, old.transaction_date, old.description,
      old.source_event_id, old.source_transaction_uuid, old.source_transaction_id,
      old.policy_version, old.compensation_rule_version, old.correction_of_entry_id,
      old.reversal_of_entry_id, old.created_by, old.created_at) then
    raise exception 'Journal identity and source references are immutable' using errcode = '55000';
  end if;

  v_transition_ok :=
       (old.status = 'draft' and new.status in ('draft', 'submitted'))
    or (old.status = 'submitted' and new.status in ('approved', 'rejected', 'draft'))
    or (old.status = 'rejected' and new.status = 'draft')
    or (old.status = 'approved' and new.status = 'posted')
    or (old.status = 'approved' and new.status = 'draft'
        and old.entry_type <> 'automatic' and new.revision = old.revision + 1
        and new.submitted_revision is null and new.submitted_by is null and new.submitted_at is null
        and new.approved_revision is null and new.approval_method is null
        and new.reviewed_by is null and new.reviewed_at is null and new.review_reason is null)
    or (old.status = 'draft' and new.status = 'approved'
        and old.entry_type = 'automatic' and new.approval_method = 'approved_mappings');
  if not v_transition_ok then
    raise exception 'Invalid journal status transition' using errcode = '55000';
  end if;
  if old.status = 'approved' and new.status not in ('posted', 'draft') then
    raise exception 'Approved journals can only post or be withdrawn to a new draft revision'
      using errcode = '55000';
  end if;
  if new.status = 'posted' and old.status <> 'approved' then
    raise exception 'Only approved entries can be posted' using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger finance_journal_header_guard
before insert or update or delete on finance.journal_entries
for each row execute function finance.finance_journal_header_guard();

create function finance.finance_journal_header_truncate_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Journal entries cannot be truncated' using errcode = '55000';
end;
$$;
create trigger finance_journal_header_no_truncate
before truncate on finance.journal_entries
for each statement execute function finance.finance_journal_header_truncate_guard();

create function finance.finance_journal_line_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_entry_id uuid; v_status text;
  v_entry_date date; v_account_id uuid;
begin
  if tg_op = 'DELETE' then
    v_entry_id := old.entry_id; v_account_id := old.account_id;
  else
    v_entry_id := new.entry_id; v_account_id := new.account_id;
  end if;
  if tg_op = 'UPDATE' and old.entry_id <> new.entry_id then
    raise exception 'Journal lines cannot be moved between entries' using errcode = '55000';
  end if;
  select e.transaction_date into v_entry_date
    from finance.journal_entries e where e.id = v_entry_id;
  if v_entry_date is null then
    raise exception 'Journal header not found' using errcode = '23503';
  end if;
  perform finance.finance_lock_period_for_date(v_entry_date, false, false);
  perform finance.finance_lock_accounts(array[v_account_id]);
  select e.status into v_status from finance.journal_entries e where e.id = v_entry_id for update;
  if v_status is null then
    raise exception 'Journal header not found' using errcode = '23503';
  end if;
  if v_status = 'posted' then
    raise exception 'Posted journal lines are immutable' using errcode = '55000';
  end if;
  if v_status <> 'draft' then
    raise exception 'Only draft journal lines may be changed' using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger finance_journal_line_guard
before insert or update or delete on finance.journal_lines
for each row execute function finance.finance_journal_line_guard();

create function finance.finance_journal_line_truncate_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Journal lines cannot be truncated' using errcode = '55000';
end;
$$;
create trigger finance_journal_line_no_truncate
before truncate on finance.journal_lines
for each statement execute function finance.finance_journal_line_truncate_guard();

-- A deferred database backstop checks final posted state, not intermediate line edits.
create function finance.finance_check_posted_entry_constraint()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry_id uuid;
  v_entry finance.journal_entries%rowtype;
  v_check jsonb;
  v_period_id uuid;
begin
  if tg_table_name = 'journal_entries' then
    if tg_op = 'DELETE' then v_entry_id := old.id; else v_entry_id := new.id; end if;
  else
    if tg_op = 'DELETE' then v_entry_id := old.entry_id; else v_entry_id := new.entry_id; end if;
  end if;
  select * into v_entry from finance.journal_entries e where e.id = v_entry_id;
  if not found or v_entry.status <> 'posted' then return null; end if;
  if v_entry.approved_revision is distinct from v_entry.revision then
    raise exception 'Posted entry revision lacks a current approval' using errcode = '23514';
  end if;
  v_check := finance.finance_journal_validation(v_entry_id, true);
  if not coalesce((v_check ->> 'ok')::boolean, false) then
    raise exception 'Posted journal failed deferred integrity check: %', v_check ->> 'code'
      using errcode = '23514';
  end if;
  v_period_id := finance.finance_lock_period_for_date(v_entry.posting_date, true, true);
  if v_period_id is distinct from v_entry.period_id then
    raise exception 'Posted journal period reference does not match its posting date' using errcode = '23514';
  end if;
  if v_entry.entry_type = 'automatic' and not exists (
    select 1 from finance.source_events e where e.id = v_entry.source_event_id and e.status = 'posted'
  ) then
    raise exception 'Automatic journal source event is not posted' using errcode = '23514';
  end if;
  return null;
end;
$$;
create constraint trigger finance_posted_entry_header_check
after insert or update on finance.journal_entries
deferrable initially deferred
for each row execute function finance.finance_check_posted_entry_constraint();
create constraint trigger finance_posted_entry_lines_check
after insert or update or delete on finance.journal_lines
deferrable initially deferred
for each row execute function finance.finance_check_posted_entry_constraint();

create function public.finance_prepare_journal(
  p_transaction_date date, p_entry_type text, p_description text, p_reason text,
  p_correction_of_entry_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_id uuid; v_original_status text;
begin
  v_actor := finance.finance_actor_for_permission('journal.prepare');
  v_reason := finance.finance_required_reason(p_reason);
  if p_transaction_date is null or p_entry_type is null or p_entry_type not in
      ('manual', 'adjusting', 'accrual', 'deferral', 'opening', 'closing', 'correction') then
    raise exception 'Invalid human journal entry type or transaction date' using errcode = '22023';
  end if;
  if (p_entry_type = 'correction') <> (p_correction_of_entry_id is not null) then
    raise exception 'Correction entries require exactly one posted original entry link' using errcode = '22023';
  end if;
  if p_correction_of_entry_id is not null then
    select e.status into v_original_status from finance.journal_entries e
      where e.id = p_correction_of_entry_id;
    if v_original_status is distinct from 'posted' then
      raise exception 'Correction target must be a posted journal entry' using errcode = '23514';
    end if;
  end if;
  insert into finance.journal_entries(entry_type, transaction_date, description,
    correction_of_entry_id, created_by, mutation_reason)
  values (p_entry_type, p_transaction_date, p_description,
    p_correction_of_entry_id, v_actor, v_reason)
  returning id into v_id;
  perform finance.append_audit('journal.prepared', 'journal_entry', v_id::text, '{}'::jsonb,
    jsonb_build_object('entry_type', p_entry_type, 'transaction_date', p_transaction_date,
      'description', p_description, 'correction_of_entry_id', p_correction_of_entry_id), v_reason);
  return v_id;
end;
$$;

create function public.finance_add_journal_line(
  p_entry_id uuid, p_account_id uuid, p_currency text, p_debit_minor bigint,
  p_credit_minor bigint, p_line_description text, p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_entry finance.journal_entries%rowtype;
  v_account finance.accounts%rowtype; v_line_id uuid; v_line_number integer;
begin
  v_actor := finance.finance_actor_for_permission('journal.prepare');
  v_reason := finance.finance_required_reason(p_reason);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id;
  if not found then raise exception 'Journal entry not found' using errcode = '22023'; end if;
  perform finance.finance_lock_period_for_date(v_entry.transaction_date, false, false);
  perform finance.finance_lock_accounts(array[p_account_id]);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id for update;
  if v_entry.status <> 'draft' then raise exception 'Revise a rejected entry before editing lines' using errcode = '55000'; end if;
  if v_entry.created_by is distinct from v_actor then
    raise exception 'Only the journal preparer may edit its draft' using errcode = '42501';
  end if;
  select * into v_account from finance.accounts a where a.id = p_account_id;
  if not found then raise exception 'Account not found' using errcode = '22023'; end if;
  if v_account.approval_status <> 'approved' or not v_account.is_active then
    raise exception 'Journal lines require an approved active account' using errcode = '23514';
  end if;
  if p_currency !~ '^[A-Z]{3}$' or p_debit_minor is null or p_credit_minor is null
     or not ((p_debit_minor > 0 and p_credit_minor = 0)
       or (p_credit_minor > 0 and p_debit_minor = 0)) then
    raise exception 'A line must contain exactly one positive bigint debit or credit in an ISO currency code'
      using errcode = '22023';
  end if;
  select coalesce(max(l.line_number), 0) + 1 into v_line_number
    from finance.journal_lines l where l.entry_id = p_entry_id;
  insert into finance.journal_lines(entry_id, line_number, account_id, account_version,
    account_number_snapshot, account_name_snapshot, account_type_snapshot,
    normal_balance_snapshot, currency, debit_minor, credit_minor, line_description)
  values (p_entry_id, v_line_number, v_account.id, v_account.account_version,
    v_account.account_number, v_account.name, v_account.account_type,
    v_account.normal_balance, p_currency, p_debit_minor, p_credit_minor, p_line_description)
  returning id into v_line_id;
  update finance.journal_entries set revision = revision + 1,
    mutation_reason = v_reason where id = p_entry_id;
  perform finance.append_audit('journal_line.added', 'journal_entry', p_entry_id::text,
    '{}'::jsonb, jsonb_build_object('line_id', v_line_id, 'account_id', p_account_id,
      'account_version', v_account.account_version, 'currency', p_currency,
      'debit_minor', p_debit_minor::text, 'credit_minor', p_credit_minor::text,
      'line_description', p_line_description), v_reason);
  return v_line_id;
end;
$$;

create function public.finance_remove_journal_line(p_entry_id uuid, p_line_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_entry finance.journal_entries%rowtype;
  v_line finance.journal_lines%rowtype;
begin
  v_actor := finance.finance_actor_for_permission('journal.prepare');
  v_reason := finance.finance_required_reason(p_reason);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id;
  select * into v_line from finance.journal_lines l where l.id = p_line_id and l.entry_id = p_entry_id;
  if v_entry.id is null or v_line.id is null then raise exception 'Journal entry or line not found' using errcode = '22023'; end if;
  perform finance.finance_lock_period_for_date(v_entry.transaction_date, false, false);
  perform finance.finance_lock_accounts(array[v_line.account_id]);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id for update;
  if v_entry.status <> 'draft' then raise exception 'Revise a rejected entry before editing lines' using errcode = '55000'; end if;
  if v_entry.created_by is distinct from v_actor then
    raise exception 'Only the journal preparer may edit its draft' using errcode = '42501';
  end if;
  delete from finance.journal_lines where id = p_line_id and entry_id = p_entry_id;
  update finance.journal_entries set revision = revision + 1,
    mutation_reason = v_reason where id = p_entry_id;
  perform finance.append_audit('journal_line.removed', 'journal_entry', p_entry_id::text,
    to_jsonb(v_line) || jsonb_build_object(
      'debit_minor', v_line.debit_minor::text, 'credit_minor', v_line.credit_minor::text
    ), '{}'::jsonb, v_reason);
end;
$$;

create function public.finance_revise_journal(p_entry_id uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_entry finance.journal_entries%rowtype; v_revision integer;
  v_account_ids uuid[];
  v_line record;
  v_snapshot_before jsonb; v_snapshot_after jsonb; v_snapshot_action text;
  v_snapshots_before_hash text; v_snapshots_after_hash text;
  v_line_count bigint := 0; v_snapshot_refresh_count bigint := 0;
  v_snapshot_changed_count bigint := 0; v_snapshot_preserved_count bigint := 0;
begin
  v_actor := finance.finance_actor_for_permission('journal.prepare');
  v_reason := finance.finance_required_reason(p_reason);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id;
  if not found then raise exception 'Journal entry not found' using errcode = '22023'; end if;
  perform finance.finance_lock_period_for_date(v_entry.transaction_date, false, false);
  select array_agg(l.account_id order by l.account_id) into v_account_ids
    from finance.journal_lines l where l.entry_id = p_entry_id;
  perform finance.finance_lock_accounts(v_account_ids);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id for update;
  if v_entry.entry_type = 'automatic' then
    raise exception 'Automatic journal entries cannot be revised through the human journal API' using errcode = '55000';
  end if;
  if v_entry.status not in ('draft', 'submitted', 'rejected', 'approved') then
    raise exception 'Only editable, submitted, rejected, or unposted approved entries may be revised' using errcode = '55000';
  end if;
  if v_entry.created_by is distinct from v_actor then
    raise exception 'Only the journal preparer may revise this entry' using errcode = '42501';
  end if;
  if exists (
    select 1 from finance.journal_lines l
    where l.entry_id = p_entry_id
      and not (l.account_id = any(coalesce(v_account_ids, array[]::uuid[])))
  ) then
    raise exception 'Journal lines changed while acquiring revision locks; retry the revision'
      using errcode = '40001';
  end if;
  if exists (
    select 1 from finance.journal_lines l
    left join finance.accounts a on a.id = l.account_id
    where l.entry_id = p_entry_id
      and (a.id is null or a.approval_status <> 'approved' or not a.is_active)
  ) and v_entry.entry_type = 'reversing' then
    raise exception 'Reversing journal line accounts must be approved and active before refreshing snapshots'
      using errcode = '23514';
  end if;
  select encode(extensions.digest(convert_to(coalesce(string_agg(
      jsonb_build_object(
        'line_id', l.id, 'account_id', l.account_id,
        'account_version', l.account_version::text,
        'account_number', l.account_number_snapshot, 'account_name', l.account_name_snapshot,
        'account_type', l.account_type_snapshot, 'normal_balance', l.normal_balance_snapshot
      )::text, E'\n' order by l.line_number), ''), 'UTF8'), 'sha256'), 'hex')
    into v_snapshots_before_hash
    from finance.journal_lines l where l.entry_id = p_entry_id;
  update finance.journal_entries set status = 'draft', revision = revision + 1,
    submitted_revision = null, submitted_by = null, submitted_at = null,
    approved_revision = null, approval_method = null, reviewed_by = null,
    reviewed_at = null, review_reason = null, mutation_reason = v_reason
  where id = p_entry_id returning revision into v_revision;
  for v_line in
    select l.id as line_id, l.line_number, l.account_id,
      l.account_version, l.account_number_snapshot, l.account_name_snapshot,
      l.account_type_snapshot, l.normal_balance_snapshot,
      a.id is not null and a.approval_status = 'approved' and a.is_active as account_available,
      a.account_version as current_account_version, a.account_number as current_account_number,
      a.name as current_account_name, a.account_type as current_account_type,
      a.normal_balance as current_normal_balance
    from finance.journal_lines l
    left join finance.accounts a on a.id = l.account_id
    where l.entry_id = p_entry_id
    order by l.line_number
  loop
    v_line_count := v_line_count + 1;
    v_snapshot_before := jsonb_build_object(
      'account_version', v_line.account_version::text,
      'account_number', v_line.account_number_snapshot,
      'account_name', v_line.account_name_snapshot,
      'account_type', v_line.account_type_snapshot,
      'normal_balance', v_line.normal_balance_snapshot
    );

    if v_line.account_available is true then
      v_snapshot_after := jsonb_build_object(
        'account_version', v_line.current_account_version::text,
        'account_number', v_line.current_account_number,
        'account_name', v_line.current_account_name,
        'account_type', v_line.current_account_type,
        'normal_balance', v_line.current_normal_balance
      );
      v_snapshot_refresh_count := v_snapshot_refresh_count + 1;
      if v_snapshot_before is distinct from v_snapshot_after then
        v_snapshot_changed_count := v_snapshot_changed_count + 1;
        v_snapshot_action := 'refreshed';
        update finance.journal_lines l set
          account_version = v_line.current_account_version,
          account_number_snapshot = v_line.current_account_number,
          account_name_snapshot = v_line.current_account_name,
          account_type_snapshot = v_line.current_account_type,
          normal_balance_snapshot = v_line.current_normal_balance
        where l.id = v_line.line_id;
      else
        v_snapshot_action := 'unchanged';
      end if;
    else
      -- Human journals except exact reversals can be withdrawn even when an account
      -- is now unavailable. Keep its original evidence for the preparer to replace.
      v_snapshot_after := v_snapshot_before;
      v_snapshot_preserved_count := v_snapshot_preserved_count + 1;
      v_snapshot_action := 'preserved_unavailable';
    end if;

    perform finance.append_audit('journal.revision_line_snapshot', 'journal_entry', p_entry_id::text,
      jsonb_build_object('line_id', v_line.line_id, 'account_id', v_line.account_id,
        'account_snapshot', v_snapshot_before),
      jsonb_build_object('line_id', v_line.line_id, 'account_id', v_line.account_id,
        'account_snapshot', v_snapshot_after, 'snapshot_action', v_snapshot_action),
      v_reason);
  end loop;
  select encode(extensions.digest(convert_to(coalesce(string_agg(
      jsonb_build_object(
        'line_id', l.id, 'account_id', l.account_id,
        'account_version', l.account_version::text,
        'account_number', l.account_number_snapshot, 'account_name', l.account_name_snapshot,
        'account_type', l.account_type_snapshot, 'normal_balance', l.normal_balance_snapshot
      )::text, E'\n' order by l.line_number), ''), 'UTF8'), 'sha256'), 'hex')
    into v_snapshots_after_hash
    from finance.journal_lines l where l.entry_id = p_entry_id;
  perform finance.append_audit('journal.revised', 'journal_entry', p_entry_id::text,
    to_jsonb(v_entry), jsonb_build_object('status', 'draft', 'revision', v_revision,
      'invalidated_approval_revision', v_entry.approved_revision,
      'invalidated_approval_method', v_entry.approval_method,
      'account_snapshot_line_count', v_line_count,
      'account_snapshots_refreshed_count', v_snapshot_refresh_count,
      'account_snapshots_changed_count', v_snapshot_changed_count,
      'account_snapshots_preserved_unavailable_count', v_snapshot_preserved_count,
      'account_snapshots_before_sha256', v_snapshots_before_hash,
      'account_snapshots_after_sha256', v_snapshots_after_hash), v_reason);
  return v_revision;
end;
$$;

create function public.finance_submit_journal(p_entry_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_entry finance.journal_entries%rowtype;
  v_account_ids uuid[]; v_check jsonb; v_result jsonb;
begin
  v_actor := finance.finance_actor_for_permission('journal.prepare');
  v_reason := finance.finance_required_reason(p_reason);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id;
  if not found then raise exception 'Journal entry not found' using errcode = '22023'; end if;
  perform finance.finance_lock_period_for_date(v_entry.transaction_date, false, false);
  select array_agg(l.account_id order by l.account_id) into v_account_ids
    from finance.journal_lines l where l.entry_id = p_entry_id;
  perform finance.finance_lock_accounts(v_account_ids);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id for update;
  if v_entry.status <> 'draft' then raise exception 'Only a draft may be submitted' using errcode = '55000'; end if;
  if v_entry.created_by is distinct from v_actor then
    raise exception 'Only the journal preparer may submit this entry' using errcode = '42501';
  end if;
  v_check := finance.finance_journal_validation(p_entry_id, false);
  if not coalesce((v_check ->> 'ok')::boolean, false) then
    v_result := finance.finance_exception_result('journal_validation_failed', v_entry.source_event_id,
      jsonb_build_object('reason_code', v_check ->> 'code', 'sqlstate', '23514', 'entry_id', p_entry_id));
    perform finance.append_audit('journal.submit_failed', 'journal_entry', p_entry_id::text,
      '{}'::jsonb, v_result, v_reason);
    return v_result;
  end if;
  update finance.journal_entries set status = 'submitted', submitted_by = v_actor,
    submitted_at = clock_timestamp(), submitted_revision = revision,
    mutation_reason = v_reason where id = p_entry_id;
  perform finance.append_audit('journal.submitted', 'journal_entry', p_entry_id::text,
    to_jsonb(v_entry), jsonb_build_object('status', 'submitted', 'revision', v_entry.revision), v_reason);
  return jsonb_build_object('ok', true, 'entry_id', p_entry_id, 'status', 'submitted', 'revision', v_entry.revision);
end;
$$;

create function public.finance_review_journal(p_entry_id uuid, p_decision text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_entry finance.journal_entries%rowtype;
  v_account_ids uuid[]; v_check jsonb; v_result jsonb; v_status text;
begin
  v_actor := finance.finance_actor_for_permission('journal.approve');
  v_reason := finance.finance_required_reason(p_reason);
  if p_decision is null or p_decision not in ('approve', 'reject') then raise exception 'Decision must be approve or reject' using errcode = '22023'; end if;
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id;
  if not found then raise exception 'Journal entry not found' using errcode = '22023'; end if;
  perform finance.finance_lock_period_for_date(v_entry.transaction_date, false, false);
  select array_agg(l.account_id order by l.account_id) into v_account_ids
    from finance.journal_lines l where l.entry_id = p_entry_id;
  perform finance.finance_lock_accounts(v_account_ids);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id for update;
  if v_entry.status <> 'submitted' then raise exception 'Only a submitted entry may be reviewed' using errcode = '55000'; end if;
  if p_decision = 'approve' and (v_entry.submitted_by = v_actor or v_entry.created_by = v_actor) then
    raise exception 'A journal preparer cannot approve the same entry' using errcode = '42501';
  end if;
  if p_decision = 'approve' then
    v_check := finance.finance_journal_validation(p_entry_id, false);
    if not coalesce((v_check ->> 'ok')::boolean, false) then
      v_result := finance.finance_exception_result('journal_validation_failed', v_entry.source_event_id,
        jsonb_build_object('reason_code', v_check ->> 'code', 'sqlstate', '23514', 'entry_id', p_entry_id));
      perform finance.append_audit('journal.approval_failed', 'journal_entry', p_entry_id::text,
        '{}'::jsonb, v_result, v_reason);
      return v_result;
    end if;
    v_status := 'approved';
  else
    v_status := 'rejected';
  end if;
  update finance.journal_entries set status = v_status,
    approved_revision = case when p_decision = 'approve' then revision else null end,
    approval_method = case when p_decision = 'approve' then 'independent_user' else null end,
    reviewed_by = v_actor, reviewed_at = clock_timestamp(), review_reason = v_reason,
    mutation_reason = v_reason where id = p_entry_id;
  perform finance.append_audit('journal.' || p_decision, 'journal_entry', p_entry_id::text,
    to_jsonb(v_entry), jsonb_build_object('status', v_status, 'reviewed_by', v_actor,
      'approved_revision', case when p_decision = 'approve' then v_entry.revision else null end), v_reason);
  return jsonb_build_object('ok', true, 'entry_id', p_entry_id, 'status', v_status,
    'reviewed_by', v_actor, 'revision', v_entry.revision);
end;
$$;

create function public.finance_post_journal(p_entry_id uuid, p_posting_date date, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_entry finance.journal_entries%rowtype;
  v_account_ids uuid[]; v_check jsonb; v_period_id uuid; v_result jsonb; v_detail text;
begin
  v_actor := finance.finance_actor_for_permission('journal.post');
  v_reason := finance.finance_required_reason(p_reason);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id;
  if not found then raise exception 'Journal entry not found' using errcode = '22023'; end if;
  if v_entry.status <> 'approved' or v_entry.approved_revision is distinct from v_entry.revision then
    v_result := finance.finance_exception_result('journal_posting_failed', null,
      jsonb_build_object('reason_code', 'entry_not_approved', 'sqlstate', '23514', 'entry_id', p_entry_id));
    perform finance.append_audit('journal.post_failed', 'journal_entry', p_entry_id::text,
      '{}'::jsonb, v_result, v_reason);
    return v_result;
  end if;
  begin
    v_period_id := finance.finance_lock_period_for_date(p_posting_date, true, true);
  exception when sqlstate 'P0001' then
    get stacked diagnostics v_detail = pg_exception_detail;
    v_result := finance.finance_exception_result('journal_posting_failed', null,
      jsonb_build_object('reason_code', coalesce(v_detail, 'period_locked'),
        'sqlstate', '23514', 'entry_id', p_entry_id));
    perform finance.append_audit('journal.post_failed', 'journal_entry', p_entry_id::text,
      '{}'::jsonb, v_result, v_reason);
    return v_result;
  end;
  select array_agg(l.account_id order by l.account_id) into v_account_ids
    from finance.journal_lines l where l.entry_id = p_entry_id;
  perform finance.finance_lock_accounts(v_account_ids);
  select * into v_entry from finance.journal_entries e where e.id = p_entry_id for update;
  if v_entry.status <> 'approved' or v_entry.approved_revision is distinct from v_entry.revision then
    v_result := finance.finance_exception_result('journal_posting_failed', null,
      jsonb_build_object('reason_code', 'approval_revision_stale', 'sqlstate', '40001', 'entry_id', p_entry_id));
    perform finance.append_audit('journal.post_failed', 'journal_entry', p_entry_id::text,
      '{}'::jsonb, v_result, v_reason);
    return v_result;
  end if;
  v_check := finance.finance_journal_validation(p_entry_id, true);
  if not coalesce((v_check ->> 'ok')::boolean, false) then
    v_result := finance.finance_exception_result('journal_posting_failed', v_entry.source_event_id,
      jsonb_build_object('reason_code', v_check ->> 'code', 'sqlstate', '23514', 'entry_id', p_entry_id));
    perform finance.append_audit('journal.post_failed', 'journal_entry', p_entry_id::text,
      '{}'::jsonb, v_result, v_reason);
    return v_result;
  end if;
  update finance.journal_entries set status = 'posted', posting_date = p_posting_date,
    period_id = v_period_id, posted_by = v_actor, posted_at = clock_timestamp(),
    mutation_reason = v_reason where id = p_entry_id;
  perform finance.append_audit('journal.posted', 'journal_entry', p_entry_id::text,
    to_jsonb(v_entry), jsonb_build_object('status', 'posted', 'posting_date', p_posting_date,
      'period_id', v_period_id, 'posted_by', v_actor), v_reason);
  return jsonb_build_object('ok', true, 'entry_id', p_entry_id, 'status', 'posted',
    'posting_date', p_posting_date, 'period_id', v_period_id);
end;
$$;

create function public.finance_reverse_entry(p_entry_id uuid, p_reversal_date date, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid; v_reason text; v_original finance.journal_entries%rowtype;
  v_existing uuid; v_account_ids uuid[]; v_reversal uuid;
begin
  v_actor := finance.finance_actor_for_permission('journal.prepare');
  v_reason := finance.finance_required_reason(p_reason);
  if p_reversal_date is null then raise exception 'Reversal transaction date is required' using errcode = '22023'; end if;
  select * into v_original from finance.journal_entries e where e.id = p_entry_id;
  if not found or v_original.status <> 'posted' then
    raise exception 'Only a posted entry can be reversed' using errcode = '23514';
  end if;
  perform finance.finance_lock_period_for_date(p_reversal_date, false, false);
  select array_agg(l.account_id order by l.account_id) into v_account_ids
    from finance.journal_lines l where l.entry_id = p_entry_id;
  perform finance.finance_lock_accounts(v_account_ids);
  select * into v_original from finance.journal_entries e where e.id = p_entry_id for update;
  if v_original.status <> 'posted' then raise exception 'Only a posted entry can be reversed' using errcode = '23514'; end if;
  select e.id into v_existing from finance.journal_entries e where e.reversal_of_entry_id = p_entry_id;
  if v_existing is not null then return v_existing; end if;

  insert into finance.journal_entries(entry_type, transaction_date, description,
    source_event_id, source_transaction_uuid, source_transaction_id, policy_version,
    compensation_rule_version, reversal_of_entry_id, created_by, mutation_reason)
  values ('reversing', p_reversal_date,
    'Reversal of journal entry ' || v_original.entry_number::text,
    v_original.source_event_id, v_original.source_transaction_uuid, v_original.source_transaction_id,
    v_original.policy_version, v_original.compensation_rule_version, p_entry_id, v_actor, v_reason)
  returning id into v_reversal;

  insert into finance.journal_lines(entry_id, line_number, account_id, account_version,
    account_number_snapshot, account_name_snapshot, account_type_snapshot,
    normal_balance_snapshot, currency, debit_minor, credit_minor, line_description,
    allocation_id, allocation_type, mapping_id)
  select v_reversal, l.line_number, l.account_id, a.account_version,
    a.account_number, a.name, a.account_type, a.normal_balance,
    l.currency, l.credit_minor, l.debit_minor,
    'Reversal of line ' || l.line_number::text, l.allocation_id, l.allocation_type, l.mapping_id
  from finance.journal_lines l
  join finance.accounts a on a.id = l.account_id
  where l.entry_id = p_entry_id order by l.line_number;

  perform finance.append_audit('journal.reversal_prepared', 'journal_entry', v_reversal::text,
    '{}'::jsonb, jsonb_build_object('reversal_of_entry_id', p_entry_id,
      'original_entry_number', v_original.entry_number, 'transaction_date', p_reversal_date), v_reason);
  return v_reversal;
end;
$$;

-- Bounded Phase 3 RPC fragment. Integrate after finance tables, helpers, guards,
-- audit/exception functions, and mapping supersession support.
-- Required mapping helper: finance.finance_mapping_effective_to(uuid), where NULL
-- means no derived end. Mapping selection below uses this helper, never raw effective_to.
-- Mapping review/supersession RPCs must take these same advisory keys before
-- locking mapping rows; their row-lock-before-key order would invert this path.
-- Returned exceptions/status updates persist only if the caller commits. Outer
-- rollback or a deferred commit-time rejection cannot be logged by this RPC.
--
-- Public signatures and wrapper parameter names:
--   public.finance_post_event(p_event_id uuid, p_posting_date date) returns jsonb
--   public.finance_trial_balance(p_from_date date, p_through_date date, p_reason text) returns jsonb
--   public.finance_account_ledger(
--     p_account_id uuid, p_from_date date, p_through_date date,
--     p_limit integer, p_offset integer, p_reason text,
--     p_report_revision text DEFAULT NULL
--   ) returns jsonb
-- Monetary values in JSON are decimal strings.

create function public.finance_post_event(p_event_id uuid, p_posting_date date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_system_reason constant text :=
    'Automated event posting from effective CPA-approved accounting mappings';
  v_occurred_at timestamptz;
  v_transaction_date date;
  v_period_lock_ids uuid[];
  v_period_id uuid;
  v_event finance.source_events%rowtype;
  v_transaction finance.transactions%rowtype;
  v_mapping finance.account_mappings%rowtype;
  v_primary_mapping finance.account_mappings%rowtype;
  v_debit_account finance.accounts%rowtype;
  v_credit_account finance.accounts%rowtype;
  v_existing_entry_id uuid;
  v_existing_status text;
  v_existing_posting_date date;
  v_existing_transaction_id text;
  v_entry_id uuid;
  v_entry_number bigint;
  v_allocation record;
  v_allocation_ids uuid[] := array[]::uuid[];
  v_mapping_ids uuid[] := array[]::uuid[];
  v_account_ids uuid[] := array[]::uuid[];
  v_allocation_count bigint;
  v_allocation_total numeric;
  v_match_count bigint;
  v_proposed_count bigint;
  v_allocation_type text;
  v_index integer;
  v_line_number integer := 0;
  v_failure_reason text;
  v_failure_sqlstate text;
  v_failure_detail text;
  v_failure_allocation_type text;
  v_should_await_mapping boolean := false;
  v_validation jsonb;
  v_result jsonb;
begin
  v_actor := finance.finance_actor_for_permission('journal.post');
  if p_event_id is null or p_posting_date is null then
    raise exception 'A source event and posting date are required' using errcode = '22023';
  end if;

  select se.occurred_at into v_occurred_at
  from finance.source_events se
  where se.id = p_event_id;
  if not found then
    raise exception 'Source event not found' using errcode = '22023';
  end if;
  v_transaction_date := (v_occurred_at at time zone 'UTC')::date;

  -- A posted replay returns without reapplying today's mappings or period state.
  select e.id, e.status, e.posting_date, t.transaction_id
    into v_existing_entry_id, v_existing_status, v_existing_posting_date,
      v_existing_transaction_id
  from finance.journal_entries e
  left join finance.transactions t on t.id = e.source_transaction_uuid
  join finance.source_events se on se.id = e.source_event_id
  where e.source_event_id = p_event_id
    and e.entry_type = 'automatic'
    and e.status = 'posted'
    and se.status = 'posted';
  if found then
    return jsonb_build_object(
      'ok', true, 'entry_id', v_existing_entry_id,
      'entry_number', (select e.entry_number::text from finance.journal_entries e where e.id = v_existing_entry_id),
      'source_event_id', p_event_id, 'transaction_id', v_existing_transaction_id,
      'status', 'posted', 'posting_date', v_existing_posting_date, 'replayed', true
    );
  end if;

  -- Prelock both relevant periods by id: posting period plus the source
  -- transaction-date period that the journal-line guard may also lock.
  select array_agg(periods.period_id order by periods.period_id)
    into v_period_lock_ids
  from (
    select p.id as period_id
    from finance.periods p
    where p.period_start <= p_posting_date and p.period_end >= p_posting_date
    union
    select p.id as period_id
    from finance.periods p
    where p.period_start <= v_transaction_date and p.period_end >= v_transaction_date
  ) periods;
  perform p.id
  from finance.periods p
  where p.id = any(coalesce(v_period_lock_ids, array[]::uuid[]))
  order by p.id
  for update;

  begin
    v_period_id := finance.finance_lock_period_for_date(p_posting_date, true, true);
    perform finance.finance_lock_period_for_date(v_transaction_date, false, false);
  exception when sqlstate 'P0001' then
    get stacked diagnostics
      v_failure_sqlstate = returned_sqlstate,
      v_failure_detail = pg_exception_detail;
    v_failure_reason := case
      when v_failure_detail in ('period_missing', 'period_ambiguous', 'period_locked')
        then v_failure_detail
      else 'posting_period_unavailable'
    end;
  end;

  if v_failure_reason is not null then
    v_result := finance.finance_exception_result(
      'event_posting_failed', p_event_id,
      jsonb_build_object('reason_code', v_failure_reason,
        'code', coalesce(v_failure_sqlstate, 'P0001'))
    );
    perform finance.append_audit(
      'journal.automatic_post_failed', 'source_event', p_event_id::text,
      '{}'::jsonb,
      jsonb_build_object('reason_code', v_failure_reason,
        'exception_id', v_result -> 'exception_id'),
      v_system_reason
    );
    return v_result;
  end if;

  -- Lock order: period(s), source event, mapping rows, account rows, header,
  -- then lines. The immutable event timestamp above is safe for period prelocks.
  select * into v_event
  from finance.source_events se
  where se.id = p_event_id
  for update;
  if not found then
    raise exception 'Source event not found' using errcode = '22023';
  end if;

  select e.id, e.status, e.posting_date, t.transaction_id
    into v_existing_entry_id, v_existing_status, v_existing_posting_date,
      v_existing_transaction_id
  from finance.journal_entries e
  left join finance.transactions t on t.id = e.source_transaction_uuid
  where e.source_event_id = p_event_id
    and e.entry_type = 'automatic';

  if found then
    if v_existing_status = 'posted' and v_event.status = 'posted' then
      return jsonb_build_object(
        'ok', true, 'entry_id', v_existing_entry_id,
        'entry_number', (select e.entry_number::text from finance.journal_entries e where e.id = v_existing_entry_id),
        'source_event_id', p_event_id, 'transaction_id', v_existing_transaction_id,
        'status', 'posted', 'posting_date', v_existing_posting_date, 'replayed', true
      );
    end if;
    v_failure_reason := case
      when v_existing_status = 'posted' then 'source_event_journal_state_mismatch'
      else 'automatic_entry_exists_unposted'
    end;
  elsif v_event.status = 'posted' then
    v_failure_reason := 'source_event_posted_without_entry';
  elsif v_event.status not in ('allocated', 'awaiting_mapping') then
    v_failure_reason := 'source_event_not_postable';
  end if;

  if v_failure_reason is not null then
    v_result := finance.finance_exception_result(
      'event_posting_failed', p_event_id,
      jsonb_build_object('reason_code', v_failure_reason, 'code', '23514')
    );
    perform finance.append_audit(
      'journal.automatic_post_failed', 'source_event', p_event_id::text,
      '{}'::jsonb,
      jsonb_build_object('reason_code', v_failure_reason,
        'exception_id', v_result -> 'exception_id'),
      v_system_reason
    );
    return v_result;
  end if;

  -- Read-only preflight occurs while the source event is locked, before mapping
  -- keys/rows or any journal write.
  begin
    select t.* into v_transaction
    from finance.transactions t
    where t.source_event_id = p_event_id;
    if not found then
      raise exception 'Source transaction is missing' using
        errcode = 'P0001', detail = 'source_transaction_missing';
    end if;
    if v_transaction.currency_code is null
      or v_transaction.currency_code !~ '^[A-Z]{3}$' then
      raise exception 'Source transaction currency is invalid' using
        errcode = 'P0001', detail = 'source_currency_invalid';
    end if;

    select count(*), coalesce(sum(a.amount_minor::numeric), 0::numeric)
      into v_allocation_count, v_allocation_total
    from finance.allocations a
    where a.transaction_id = v_transaction.id;
    select a.allocation_type into v_failure_allocation_type
    from finance.allocations a
    where a.transaction_id = v_transaction.id
    order by a.id
    limit 1;

    if v_transaction.gross_amount_minor = 0 then
      raise exception 'Zero-gross source events are held without a journal entry' using
        errcode = 'P0001', detail = 'zero_gross_event';
    end if;
    if v_allocation_count = 0 then
      raise exception 'Source transaction has no allocations' using
        errcode = 'P0001', detail = 'allocations_missing';
    end if;
    if v_allocation_total <> v_transaction.gross_amount_minor::numeric then
      raise exception 'Source allocations do not reconcile to transaction gross' using
        errcode = 'P0001', detail = 'allocation_total_mismatch';
    end if;
  exception
    when sqlstate 'P0001' then
      get stacked diagnostics
        v_failure_sqlstate = returned_sqlstate,
        v_failure_detail = pg_exception_detail;
      v_failure_reason := case
        when v_failure_detail ~ '^[a-z][a-z0-9_]{0,79}$' then v_failure_detail
        else 'posting_integrity_error'
      end;
    when others then
      get stacked diagnostics v_failure_sqlstate = returned_sqlstate;
      v_failure_reason := 'posting_integrity_error';
  end;

  if v_failure_reason is null and v_transaction.policy_version is null then
    v_failure_reason := 'mapping_missing';
    v_failure_sqlstate := 'P0001';
  end if;

  if v_failure_reason is not null then
    v_should_await_mapping := v_failure_reason in (
      'mapping_missing', 'mapping_ambiguous', 'mapping_pending_approval',
      'mapped_account_missing', 'mapped_account_not_approved_active',
      'mapping_not_approved'
    );
    if v_should_await_mapping and v_event.status = 'allocated' then
      update finance.source_events
      set status = 'awaiting_mapping'
      where id = p_event_id and status = 'allocated';
    end if;
    v_result := finance.finance_exception_result(
      'event_posting_failed', p_event_id,
      jsonb_build_object(
        'reason_code', v_failure_reason,
        'code', coalesce(v_failure_sqlstate, 'P0001'),
        'transaction_id', v_transaction.transaction_id,
        'allocation_type', v_failure_allocation_type
      )
    );
    perform finance.append_audit(
      'journal.automatic_post_failed', 'source_event', p_event_id::text,
      '{}'::jsonb,
      jsonb_build_object('reason_code', v_failure_reason,
        'exception_id', v_result -> 'exception_id'),
      v_system_reason
    );
    return v_result;
  end if;

  -- Match the mapping approval/supersession guard's advisory-key format. Lock
  -- distinct allocation keys in sorted order, before every mapping row query.
  -- These transaction locks are outside the journal savepoint and persist until
  -- the caller commits, including when expected posting work is rolled back.
  for v_allocation_type in
    select distinct a.allocation_type
    from finance.allocations a
    where a.transaction_id = v_transaction.id
    order by a.allocation_type
  loop
    perform pg_advisory_xact_lock(hashtextextended(
      v_transaction.policy_version || chr(31) || v_event.event_type
        || chr(31) || v_allocation_type,
      0
    ));
  end loop;

  -- Posting work is atomic within this savepoint. Durable expected-failure
  -- recording and awaiting_mapping transitions happen after rollback here.
  begin
    -- Supersessions shorten mapping windows through the derived helper. Lock
    -- matching rows by id before resolving or locking mapped accounts.
    perform m.id
    from finance.account_mappings m
    where m.policy_version = v_transaction.policy_version
      and m.event_type = v_event.event_type
      and m.compensation_rule_version
        is not distinct from v_transaction.compensation_rule_version
      and m.effective_from <= v_event.occurred_at
      and (
        finance.finance_mapping_effective_to(m.id) is null
        or v_event.occurred_at < finance.finance_mapping_effective_to(m.id)
      )
      and m.approval_status in ('approved', 'proposed')
      and exists (
        select 1 from finance.allocations a
        where a.transaction_id = v_transaction.id
          and a.allocation_type = m.allocation_type
      )
    order by m.id
    for update of m;

    for v_allocation in
      select a.id, a.allocation_type, a.amount_minor, a.source_reference
      from finance.allocations a
      where a.transaction_id = v_transaction.id
      order by a.id
    loop
      v_failure_allocation_type := v_allocation.allocation_type;

      select count(*) into v_match_count
      from finance.account_mappings m
      where m.policy_version = v_transaction.policy_version
        and m.event_type = v_event.event_type
        and m.allocation_type = v_allocation.allocation_type
        and m.compensation_rule_version
          is not distinct from v_transaction.compensation_rule_version
        and m.effective_from <= v_event.occurred_at
        and (
          finance.finance_mapping_effective_to(m.id) is null
          or v_event.occurred_at < finance.finance_mapping_effective_to(m.id)
        )
        and m.approval_status = 'approved';

      if v_match_count = 0 then
        select count(*) into v_proposed_count
        from finance.account_mappings m
        where m.policy_version = v_transaction.policy_version
          and m.event_type = v_event.event_type
          and m.allocation_type = v_allocation.allocation_type
          and m.compensation_rule_version
            is not distinct from v_transaction.compensation_rule_version
          and m.effective_from <= v_event.occurred_at
          and (
            finance.finance_mapping_effective_to(m.id) is null
            or v_event.occurred_at < finance.finance_mapping_effective_to(m.id)
          )
          and m.approval_status = 'proposed';
        if v_proposed_count > 0 then
          raise exception 'Only proposed mappings cover this allocation' using
            errcode = 'P0001', detail = 'mapping_pending_approval';
        end if;
        raise exception 'No approved mapping covers this allocation' using
          errcode = 'P0001', detail = 'mapping_missing';
      end if;
      if v_match_count <> 1 then
        raise exception 'More than one approved mapping covers this allocation' using
          errcode = 'P0001', detail = 'mapping_ambiguous';
      end if;

      select m.* into v_mapping
      from finance.account_mappings m
      where m.policy_version = v_transaction.policy_version
        and m.event_type = v_event.event_type
        and m.allocation_type = v_allocation.allocation_type
        and m.compensation_rule_version
          is not distinct from v_transaction.compensation_rule_version
        and m.effective_from <= v_event.occurred_at
        and (
          finance.finance_mapping_effective_to(m.id) is null
          or v_event.occurred_at < finance.finance_mapping_effective_to(m.id)
        )
        and m.approval_status = 'approved'
      order by m.id
      limit 1;

      v_allocation_ids := array_append(v_allocation_ids, v_allocation.id);
      v_mapping_ids := array_append(v_mapping_ids, v_mapping.id);
      v_account_ids := array_append(v_account_ids, v_mapping.debit_account_id);
      v_account_ids := array_append(v_account_ids, v_mapping.credit_account_id);
      if v_primary_mapping.id is null then
        v_primary_mapping := v_mapping;
      end if;
    end loop;

    perform finance.finance_lock_accounts(v_account_ids);

    for v_index in 1..cardinality(v_mapping_ids)
    loop
      select a.allocation_type into v_failure_allocation_type
      from finance.allocations a where a.id = v_allocation_ids[v_index];
      select m.* into v_mapping
      from finance.account_mappings m
      where m.id = v_mapping_ids[v_index]
        and m.approval_status = 'approved';
      if not found then
        raise exception 'Resolved mapping is no longer approved' using
          errcode = 'P0001', detail = 'mapping_not_approved';
      end if;

      select a.* into v_debit_account
      from finance.accounts a
      where a.id = v_mapping.debit_account_id;
      if not found then
        raise exception 'Mapped debit account is missing' using
          errcode = 'P0001', detail = 'mapped_account_missing';
      end if;
      if v_debit_account.approval_status <> 'approved'
        or not v_debit_account.is_active then
        raise exception 'Mapped debit account is not approved and active' using
          errcode = 'P0001', detail = 'mapped_account_not_approved_active';
      end if;
      if not exists (
        select 1 from finance.account_history h
        where h.account_id = v_debit_account.id
          and h.account_version = v_debit_account.account_version
      ) then
        raise exception 'Mapped debit account history is missing' using
          errcode = 'P0001', detail = 'account_history_missing';
      end if;

      select a.* into v_credit_account
      from finance.accounts a
      where a.id = v_mapping.credit_account_id;
      if not found then
        raise exception 'Mapped credit account is missing' using
          errcode = 'P0001', detail = 'mapped_account_missing';
      end if;
      if v_credit_account.approval_status <> 'approved'
        or not v_credit_account.is_active then
        raise exception 'Mapped credit account is not approved and active' using
          errcode = 'P0001', detail = 'mapped_account_not_approved_active';
      end if;
      if not exists (
        select 1 from finance.account_history h
        where h.account_id = v_credit_account.id
          and h.account_version = v_credit_account.account_version
      ) then
        raise exception 'Mapped credit account history is missing' using
          errcode = 'P0001', detail = 'account_history_missing';
      end if;
    end loop;

    insert into finance.journal_entries(
      entry_type, status, transaction_date, description, source_event_id,
      source_transaction_uuid, source_transaction_id, policy_version,
      compensation_rule_version, created_by, mutation_reason
    )
    values (
      'automatic', 'draft', v_transaction_date,
      'Automatic finance posting for source event ' || p_event_id::text,
      p_event_id, v_transaction.id, v_transaction.transaction_id,
      v_transaction.policy_version, v_transaction.compensation_rule_version,
      v_actor, v_system_reason
    )
    returning id, entry_number into v_entry_id, v_entry_number;

    perform e.id
    from finance.journal_entries e
    where e.id = v_entry_id
    for update;

    v_index := 0;
    for v_allocation in
      select a.id, a.allocation_type, a.amount_minor, a.source_reference
      from finance.allocations a
      where a.transaction_id = v_transaction.id
      order by a.id
    loop
      v_index := v_index + 1;
      select m.* into v_mapping
      from finance.account_mappings m
      where m.id = v_mapping_ids[v_index]
        and m.approval_status = 'approved';

      select a.* into v_debit_account
      from finance.accounts a
      where a.id = v_mapping.debit_account_id;
      select a.* into v_credit_account
      from finance.accounts a
      where a.id = v_mapping.credit_account_id;

      v_line_number := v_line_number + 1;
      insert into finance.journal_lines(
        entry_id, line_number, account_id, account_version,
        account_number_snapshot, account_name_snapshot, account_type_snapshot,
        normal_balance_snapshot, currency, debit_minor, credit_minor,
        line_description, allocation_id, allocation_type, mapping_id
      )
      values (
        v_entry_id, v_line_number, v_debit_account.id, v_debit_account.account_version,
        v_debit_account.account_number, v_debit_account.name, v_debit_account.account_type,
        v_debit_account.normal_balance, v_transaction.currency_code,
        v_allocation.amount_minor, 0,
        'Automatic debit for ' || v_allocation.allocation_type,
        v_allocation.id, v_allocation.allocation_type, v_mapping.id
      );

      v_line_number := v_line_number + 1;
      insert into finance.journal_lines(
        entry_id, line_number, account_id, account_version,
        account_number_snapshot, account_name_snapshot, account_type_snapshot,
        normal_balance_snapshot, currency, debit_minor, credit_minor,
        line_description, allocation_id, allocation_type, mapping_id
      )
      values (
        v_entry_id, v_line_number, v_credit_account.id, v_credit_account.account_version,
        v_credit_account.account_number, v_credit_account.name, v_credit_account.account_type,
        v_credit_account.normal_balance, v_transaction.currency_code,
        0, v_allocation.amount_minor,
        'Automatic credit for ' || v_allocation.allocation_type,
        v_allocation.id, v_allocation.allocation_type, v_mapping.id
      );
    end loop;

    v_validation := finance.finance_journal_validation(v_entry_id, false);
    if not coalesce((v_validation ->> 'ok')::boolean, false) then
      raise exception 'Generated automatic journal failed validation' using
        errcode = 'P0001',
        detail = coalesce(v_validation ->> 'code', 'journal_validation_failed');
    end if;

    update finance.journal_entries
    set status = 'approved',
        approved_revision = revision,
        approval_method = 'approved_mappings',
        reviewed_by = v_primary_mapping.approved_by,
        reviewed_at = v_primary_mapping.approved_at,
        review_reason = 'Authorized by effective approved mapping ' || v_primary_mapping.id::text || ' version '
          || v_primary_mapping.mapping_version::text,
        mutation_reason = v_system_reason
    where id = v_entry_id;

    v_validation := finance.finance_journal_validation(v_entry_id, true);
    if not coalesce((v_validation ->> 'ok')::boolean, false) then
      raise exception 'Approved automatic journal failed validation' using
        errcode = 'P0001',
        detail = coalesce(v_validation ->> 'code', 'journal_validation_failed');
    end if;

    -- Keep approved_revision and approval_method when transitioning to posted.
    update finance.journal_entries
    set status = 'posted',
        posting_date = p_posting_date,
        period_id = v_period_id,
        posted_by = v_actor,
        posted_at = clock_timestamp(),
        mutation_reason = v_system_reason
    where id = v_entry_id;

    update finance.source_events
    set status = 'posted'
    where id = p_event_id and status in ('allocated', 'awaiting_mapping');
    if not found then
      raise exception 'Source event status changed during posting' using
        errcode = 'P0001', detail = 'source_event_status_changed';
    end if;

    perform finance.append_audit(
      'journal.automatic_posted', 'journal_entry', v_entry_id::text,
      '{}'::jsonb,
      jsonb_build_object(
        'source_event_id', p_event_id,
        'entry_number', v_entry_number::text,
        'posting_date', p_posting_date,
        'period_id', v_period_id,
        'approval_method', 'approved_mappings',
        'approved_revision', (select e.approved_revision from finance.journal_entries e where e.id = v_entry_id),
        'mapping_ids', to_jsonb(v_mapping_ids),
        'posted_by', v_actor
      ),
      v_system_reason
    );
  exception
    when sqlstate 'P0001' then
      get stacked diagnostics
        v_failure_sqlstate = returned_sqlstate,
        v_failure_detail = pg_exception_detail;
      v_failure_reason := case
        when v_failure_detail ~ '^[a-z][a-z0-9_]{0,79}$' then v_failure_detail
        else 'posting_integrity_error'
      end;
    when others then
      get stacked diagnostics v_failure_sqlstate = returned_sqlstate;
      v_failure_reason := 'posting_integrity_error';
  end;

  if v_failure_reason is not null then
    v_should_await_mapping := v_failure_reason in (
      'mapping_missing',
      'mapping_ambiguous',
      'mapping_pending_approval',
      'mapped_account_missing',
      'mapped_account_not_approved_active',
      'mapping_not_approved'
    );
    if v_should_await_mapping and v_event.status = 'allocated' then
      update finance.source_events
      set status = 'awaiting_mapping'
      where id = p_event_id and status = 'allocated';
    end if;

    v_result := finance.finance_exception_result(
      'event_posting_failed', p_event_id,
      jsonb_build_object(
        'reason_code', v_failure_reason,
        'code', coalesce(v_failure_sqlstate, 'P0001'),
        'transaction_id', v_transaction.transaction_id,
        'allocation_type', v_failure_allocation_type
      )
    );
    perform finance.append_audit(
      'journal.automatic_post_failed', 'source_event', p_event_id::text,
      '{}'::jsonb,
      jsonb_build_object('reason_code', v_failure_reason,
        'exception_id', v_result -> 'exception_id'),
      v_system_reason
    );
    return v_result;
  end if;

  return jsonb_build_object(
    'ok', true, 'entry_id', v_entry_id, 'entry_number', v_entry_number::text,
    'source_event_id', p_event_id, 'transaction_id', v_transaction.transaction_id,
    'status', 'posted', 'posting_date', p_posting_date, 'period_id', v_period_id,
    'approval_method', 'approved_mappings',
    'approved_revision', (select e.approved_revision from finance.journal_entries e where e.id = v_entry_id),
    'mapping_ids', to_jsonb(v_mapping_ids), 'replayed', false
  );
end;
$$;

comment on function public.finance_post_event(uuid,date) is
  'Idempotently posts one allocated event from exact effective approved mapping versions. Requires an authenticated human with journal.post. Held failures return sanitized {ok,code,exception_id,details}; successful results include entry, source, transaction, approval and mapping references.';

revoke all on function public.finance_post_event(uuid,date) from public, anon, service_role;
grant execute on function public.finance_post_event(uuid,date) to authenticated;


create function public.finance_trial_balance(
  p_from_date date, p_through_date date, p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_reason text;
  v_accounts jsonb;
  v_currency_totals jsonb;
begin
  v_actor := finance.finance_actor_for_permission('ledger.read');
  v_reason := finance.finance_required_reason(p_reason);
  if p_from_date is null or p_through_date is null or p_through_date < p_from_date then
    raise exception 'A valid inclusive trial-balance date range is required'
      using errcode = '22023';
  end if;

  with balances as (
    select
      l.account_id,
      h.id as account_history_id,
      l.account_version,
      l.account_number_snapshot as account_number,
      l.account_name_snapshot as account_name,
      l.account_type_snapshot as account_type,
      l.normal_balance_snapshot as normal_balance,
      h.reporting_category,
      (
        h.account_number = l.account_number_snapshot
        and h.name = l.account_name_snapshot
        and h.account_type = l.account_type_snapshot
        and h.normal_balance = l.normal_balance_snapshot
      ) as classification_history_matches_snapshot,
      l.currency,
      coalesce(sum(l.debit_minor::numeric - l.credit_minor::numeric)
        filter (where e.posting_date < p_from_date), 0::numeric) as beginning_balance,
      coalesce(sum(l.debit_minor::numeric)
        filter (where e.posting_date between p_from_date and p_through_date), 0::numeric) as period_debits,
      coalesce(sum(l.credit_minor::numeric)
        filter (where e.posting_date between p_from_date and p_through_date), 0::numeric) as period_credits
    from finance.journal_lines l
    join finance.journal_entries e on e.id = l.entry_id and e.status = 'posted'
    join finance.account_history h
      on h.account_id = l.account_id and h.account_version = l.account_version
    where e.posting_date <= p_through_date
    group by
      l.account_id, h.id, l.account_version,
      l.account_number_snapshot, l.account_name_snapshot,
      l.account_type_snapshot, l.normal_balance_snapshot,
      h.reporting_category, h.account_number, h.name, h.account_type, h.normal_balance,
      l.currency
  ),
  currency_balances as (
    select
      b.currency,
      sum(b.beginning_balance) as beginning_balance,
      sum(b.period_debits) as period_debits,
      sum(b.period_credits) as period_credits,
      sum(b.beginning_balance + b.period_debits - b.period_credits) as ending_balance
    from balances b
    group by b.currency
  )
  select
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'account_id', b.account_id,
        'account_history_id', b.account_history_id,
        'account_version', b.account_version,
        'account_number', b.account_number,
        'account_name', b.account_name,
        'account_type', b.account_type,
        'normal_balance', b.normal_balance,
        'reporting_category', b.reporting_category,
        'classification_history_matches_snapshot', b.classification_history_matches_snapshot,
        'currency', b.currency,
        'beginning_balance_minor', b.beginning_balance::text,
        'period_debits_minor', b.period_debits::text,
        'period_credits_minor', b.period_credits::text,
        'ending_balance_minor', (b.beginning_balance + b.period_debits - b.period_credits)::text
      ) order by b.account_number, b.account_version, b.currency)
      from balances b
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'currency', c.currency,
        'beginning_balance_minor', c.beginning_balance::text,
        'period_debits_minor', c.period_debits::text,
        'period_credits_minor', c.period_credits::text,
        'ending_balance_minor', c.ending_balance::text
      ) order by c.currency)
      from currency_balances c
    ), '[]'::jsonb)
  into v_accounts, v_currency_totals;

  perform finance.append_audit(
    'report.trial_balance.read', 'finance_report', 'trial_balance',
    '{}'::jsonb,
    jsonb_build_object(
      'from_date', p_from_date, 'through_date', p_through_date,
      'report_status', 'preliminary', 'reconciliation_status', 'unreconciled'
    ),
    v_reason
  );

  return jsonb_build_object(
    'ok', true, 'report', 'trial_balance',
    'report_status', 'preliminary', 'reconciliation_status', 'unreconciled',
    'from_date', p_from_date, 'through_date', p_through_date,
    'accounts', v_accounts, 'currency_totals', v_currency_totals
  );
end;
$$;

comment on function public.finance_trial_balance(date,date,text) is
  'Returns posted-only trial balance with inclusive posting dates, debit-minus-credit balances, exact decimal-string amounts, separate currencies, historical account snapshots, and a same-transaction sensitive-read audit with required reason.';

revoke all on function public.finance_trial_balance(date,date,text) from public, anon, service_role;
grant execute on function public.finance_trial_balance(date,date,text) to authenticated;


create function public.finance_account_ledger(
  p_account_id uuid, p_from_date date, p_through_date date,
  p_limit integer, p_offset integer, p_reason text, p_report_revision text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_reason text;
  v_beginning_balances jsonb;
  v_currency_totals jsonb;
  v_rows jsonb;
  v_total_rows bigint;
  v_report_revision text;
begin
  v_actor := finance.finance_actor_for_permission('ledger.read');
  v_reason := finance.finance_required_reason(p_reason);
  if p_account_id is null or p_from_date is null or p_through_date is null
    or p_through_date < p_from_date or p_limit is null
    or p_limit not between 1 and 200 or p_offset is null or p_offset < 0 then
    raise exception 'Invalid account-ledger account, date range, limit, or offset'
      using errcode = '22023';
  end if;
  if p_offset > 0 and p_report_revision is null then
    raise exception 'A report revision is required for continued account-ledger pages'
      using errcode = '22023';
  end if;
  if p_report_revision is not null and p_report_revision !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid account-ledger report revision'
      using errcode = '22023';
  end if;
  if not exists (select 1 from finance.accounts a where a.id = p_account_id) then
    raise exception 'Finance account not found' using errcode = '22023';
  end if;

  with base as (
    select
      l.id as line_id, l.entry_id, l.line_number, l.account_id, l.account_version,
      l.account_number_snapshot, l.account_name_snapshot, l.account_type_snapshot,
      l.normal_balance_snapshot, l.currency, l.debit_minor, l.credit_minor,
      l.line_description, l.allocation_id, l.allocation_type, l.mapping_id,
      e.entry_number, e.entry_type, e.transaction_date, e.posting_date,
      e.description as entry_description, e.source_event_id,
      e.source_transaction_id, e.policy_version, e.compensation_rule_version
    from finance.journal_lines l
    join finance.journal_entries e on e.id = l.entry_id and e.status = 'posted'
    where l.account_id = p_account_id and e.posting_date <= p_through_date
  ),
  opening as (
    select b.currency,
      sum(b.debit_minor::numeric - b.credit_minor::numeric) as balance_minor
    from base b
    where b.posting_date < p_from_date
    group by b.currency
  ),
  currencies as (
    select b.currency, coalesce(o.balance_minor, 0::numeric) as balance_minor
    from (select distinct b.currency from base b) b
    left join opening o on o.currency = b.currency
  ),
  currency_totals as (
    select c.currency,
      c.balance_minor as beginning_minor,
      coalesce(sum(b.debit_minor::numeric)
        filter (where b.posting_date between p_from_date and p_through_date), 0::numeric) as debits_minor,
      coalesce(sum(b.credit_minor::numeric)
        filter (where b.posting_date between p_from_date and p_through_date), 0::numeric) as credits_minor
    from currencies c
    left join base b on b.currency = c.currency
    group by c.currency, c.balance_minor
  ),
  mapping_projection as (
    select distinct b.mapping_id, finance.finance_mapping_effective_to(b.mapping_id) as effective_to
    from base b where b.mapping_id is not null
  ),
  mapping_projection_state as (
    select coalesce(string_agg(
      p.mapping_id::text || '=' || coalesce(
        to_char(p.effective_to at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '~'
      ), E'\n' order by p.mapping_id), '') as mapping_effective_ends
    from mapping_projection p
  ),
  account_state as (
    select encode(extensions.digest(convert_to(jsonb_build_object(
      'account_id', p_account_id,
      'from_date', p_from_date,
      'through_date', p_through_date,
      'account_version', a.account_version,
      'posted_line_count', count(b.line_id),
      'mapping_effective_ends', m.mapping_effective_ends
    )::text, 'UTF8'), 'sha256'), 'hex') as report_revision
    from finance.accounts a
    left join base b on true
    cross join mapping_projection_state m
    where a.id = p_account_id
    group by a.account_version, m.mapping_effective_ends
  ),
  period_lines as (
    select b.*,
      c.balance_minor
        + sum(b.debit_minor::numeric - b.credit_minor::numeric)
          over (
            partition by b.currency
            order by b.posting_date, b.entry_number, b.line_number
            rows between unbounded preceding and current row
          ) as running_balance_minor
    from base b
    join currencies c on c.currency = b.currency
    where b.posting_date between p_from_date and p_through_date
  ),
  page as (
    select
      pl.*, h.id as account_history_id, h.reporting_category,
      (
        h.account_number = pl.account_number_snapshot
        and h.name = pl.account_name_snapshot
        and h.account_type = pl.account_type_snapshot
        and h.normal_balance = pl.normal_balance_snapshot
      ) as classification_history_matches_snapshot,
      m.mapping_version, m.approved_by as mapping_approved_by,
      m.approved_at as mapping_approved_at, m.policy_version as mapping_policy_version,
      m.event_type as mapping_event_type,
      m.compensation_rule_version as mapping_compensation_rule_version,
      m.effective_from as mapping_effective_from,
      case when m.id is null then null::timestamptz else finance.finance_mapping_effective_to(m.id) end as mapping_effective_to,
      a.source_reference as allocation_source_reference,
      se.event_type as source_event_type, se.source_provider, se.source_account_id,
      se.source_livemode, se.source_record_kind, se.source_record_id, se.source_references
    from period_lines pl
    join finance.account_history h
      on h.account_id = pl.account_id and h.account_version = pl.account_version
    left join finance.account_mappings m on m.id = pl.mapping_id
    left join finance.allocations a on a.id = pl.allocation_id
    left join finance.source_events se on se.id = pl.source_event_id
    order by pl.posting_date, pl.entry_number, pl.line_number
    limit p_limit offset p_offset
  ),
  page_json as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'line_id', p.line_id, 'entry_id', p.entry_id,
      'entry_number', p.entry_number::text, 'entry_type', p.entry_type,
      'transaction_date', p.transaction_date, 'posting_date', p.posting_date,
      'entry_description', p.entry_description,
      'source_event_id', p.source_event_id, 'source_event_type', p.source_event_type,
      'source_provider', p.source_provider, 'source_account_id', p.source_account_id,
      'source_livemode', p.source_livemode, 'source_record_kind', p.source_record_kind,
      'source_record_id', p.source_record_id, 'source_references', p.source_references,
      'source_transaction_id', p.source_transaction_id,
      'policy_version', p.policy_version,
      'compensation_rule_version', p.compensation_rule_version,
      'account_id', p.account_id, 'account_history_id', p.account_history_id,
      'account_version', p.account_version,
      'account_number', p.account_number_snapshot,
      'account_name', p.account_name_snapshot,
      'account_type', p.account_type_snapshot,
      'normal_balance', p.normal_balance_snapshot,
      'reporting_category', p.reporting_category,
      'classification_history_matches_snapshot', p.classification_history_matches_snapshot,
      'currency', p.currency, 'debit_minor', p.debit_minor::text,
      'credit_minor', p.credit_minor::text,
      'running_balance_minor', p.running_balance_minor::text,
      'line_number', p.line_number, 'line_description', p.line_description,
      'allocation_id', p.allocation_id, 'allocation_type', p.allocation_type,
      'allocation_source_reference', p.allocation_source_reference,
      'mapping_id', p.mapping_id, 'mapping_version', p.mapping_version,
      'mapping_policy_version', p.mapping_policy_version,
      'mapping_event_type', p.mapping_event_type,
      'mapping_compensation_rule_version', p.mapping_compensation_rule_version,
      'mapping_approved_by', p.mapping_approved_by,
      'mapping_approved_at', p.mapping_approved_at,
      'mapping_effective_from', p.mapping_effective_from,
      'mapping_effective_to', p.mapping_effective_to
    ) order by p.posting_date, p.entry_number, p.line_number), '[]'::jsonb) as rows
    from page p
  ),
  currency_totals_json as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'currency', c.currency,
      'beginning_minor', c.beginning_minor::text,
      'debits_minor', c.debits_minor::text,
      'credits_minor', c.credits_minor::text,
      'ending_minor', (c.beginning_minor + c.debits_minor - c.credits_minor)::text
    ) order by c.currency), '[]'::jsonb) as totals
    from currency_totals c
  )
  select
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'currency', c.currency, 'balance_minor', c.balance_minor::text
      ) order by c.currency)
      from currencies c
    ), '[]'::jsonb),
    (select c.totals from currency_totals_json c),
    (select p.rows from page_json p),
    (select count(*) from period_lines),
    (select s.report_revision from account_state s)
  into v_beginning_balances, v_currency_totals, v_rows, v_total_rows, v_report_revision;

  if p_report_revision is not null and p_report_revision is distinct from v_report_revision then
    raise exception 'Ledger changed; restart report from first page' using errcode = '40001';
  end if;

  perform finance.append_audit(
    'report.account_ledger.read', 'finance_account', p_account_id::text,
    '{}'::jsonb,
    jsonb_build_object(
      'from_date', p_from_date, 'through_date', p_through_date,
      'limit', p_limit, 'offset', p_offset,
      'report_revision', v_report_revision,
      'report_status', 'preliminary', 'reconciliation_status', 'unreconciled'
    ),
    v_reason
  );

  return jsonb_build_object(
    'ok', true, 'report', 'account_ledger',
    'report_status', 'preliminary', 'reconciliation_status', 'unreconciled',
    'account_id', p_account_id, 'from_date', p_from_date, 'through_date', p_through_date,
    'beginning_balances', v_beginning_balances, 'rows', v_rows,
    'currency_totals', v_currency_totals,
    'total_rows', v_total_rows::text, 'limit', p_limit, 'offset', p_offset,
    'report_revision', v_report_revision
  );
end;
$$;

comment on function public.finance_account_ledger(uuid,date,date,integer,integer,text,text) is
  'Returns a deterministic posted-only account ledger page with full-range per-currency opening/activity/ending totals and a same-statement SHA-256 report revision token bound to the account, dates, current account version, posted line count, and effective ends of relevant mappings. Continued offsets require the prior page token; relevant metadata changes invalidate it. Running balances include opening balances and all prior in-range rows before pagination; exact monetary strings, source/allocation references, mapping approval data, and historical classification links are included.';

revoke all on function public.finance_account_ledger(uuid,date,date,integer,integer,text,text)
  from public, anon, service_role;
grant execute on function public.finance_account_ledger(uuid,date,date,integer,integer,text,text)
  to authenticated;


-- Private helpers and trigger entry points are never callable by API roles. Human-facing
-- RPCs are executable only by authenticated clients and still check finance permissions.
revoke all on all functions in schema finance from public, anon, authenticated, service_role;
revoke all on function private.finance_has_permission(text)
  from public, anon, authenticated, service_role;

revoke all on function
  public.finance_create_account(text,text,text,text,uuid,text,text),
  public.finance_change_account(uuid,text,text,text,text,uuid,text,boolean,text),
  public.finance_review_account(uuid,text,text),
  public.finance_create_mapping(text,text,text,integer,uuid,uuid,timestamptz,timestamptz,text,text,text),
  public.finance_review_mapping(uuid,text,text),
  public.finance_supersede_mapping(uuid,uuid,timestamptz,text),
  public.finance_set_fiscal_settings(integer,integer,text,text),
  public.finance_create_period(date,date,text),
  public.finance_set_period_status(uuid,text,text),
  public.finance_prepare_journal(date,text,text,text,uuid),
  public.finance_add_journal_line(uuid,uuid,text,bigint,bigint,text,text),
  public.finance_remove_journal_line(uuid,uuid,text),
  public.finance_revise_journal(uuid,text),
  public.finance_submit_journal(uuid,text),
  public.finance_review_journal(uuid,text,text),
  public.finance_post_journal(uuid,date,text),
  public.finance_reverse_entry(uuid,date,text)
  from public, anon, authenticated, service_role;

grant execute on function
  public.finance_create_account(text,text,text,text,uuid,text,text),
  public.finance_change_account(uuid,text,text,text,text,uuid,text,boolean,text),
  public.finance_review_account(uuid,text,text),
  public.finance_create_mapping(text,text,text,integer,uuid,uuid,timestamptz,timestamptz,text,text,text),
  public.finance_review_mapping(uuid,text,text),
  public.finance_supersede_mapping(uuid,uuid,timestamptz,text),
  public.finance_set_fiscal_settings(integer,integer,text,text),
  public.finance_create_period(date,date,text),
  public.finance_set_period_status(uuid,text,text),
  public.finance_prepare_journal(date,text,text,text,uuid),
  public.finance_add_journal_line(uuid,uuid,text,bigint,bigint,text,text),
  public.finance_remove_journal_line(uuid,uuid,text),
  public.finance_revise_journal(uuid,text),
  public.finance_submit_journal(uuid,text),
  public.finance_review_journal(uuid,text,text),
  public.finance_post_journal(uuid,date,text),
  public.finance_reverse_entry(uuid,date,text)
  to authenticated;

commit;
