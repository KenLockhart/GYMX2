begin;
set local search_path = public, extensions;
select no_plan();

-- The proposed §11 chart is configuration, never an approval or an opening balance.
select is((select count(*)::integer from finance.accounts), 57,
  'all 57 proposed chart accounts are seeded');
select is((select count(*)::integer from finance.accounts where approval_status = 'proposed'), 57,
  'all seeded accounts require explicit approval');
select is((select count(*)::integer from finance.account_history), 57,
  'each seeded account has immutable version-one history');
select is((select count(*)::integer from finance.account_mappings where approval_status = 'approved'), 0,
  'no accounting mapping is approved without CPA review');
select is((select count(*)::integer from finance.fiscal_settings), 1,
  'one configurable fiscal settings row is initialized');
select is((select fiscal_year_start_month::text || '-' || fiscal_year_start_day::text || ':' || reporting_currency
  from finance.fiscal_settings where singleton), '1-1:USD',
  'owner-approved calendar-year and USD defaults are stored without conversion rules');
select is((select count(*)::integer from finance.periods
  where period_start >= date_trunc('year', current_date::timestamp)::date
    and period_end < (date_trunc('year', current_date::timestamp) + interval '1 year')::date
    and status = 'open'), 12, 'current calendar-year periods are open and contain no opening balances');

select ok(not has_schema_privilege('anon', 'finance', 'USAGE')
  and not has_schema_privilege('authenticated', 'finance', 'USAGE')
  and not has_schema_privilege('service_role', 'finance', 'USAGE'),
  'finance schema is not exposed to anon, authenticated, or service_role');
select ok(not has_table_privilege('anon', 'finance.accounts', 'SELECT')
  and not has_table_privilege('authenticated', 'finance.accounts', 'SELECT')
  and not has_table_privilege('service_role', 'finance.accounts', 'SELECT')
  and not has_table_privilege('anon', 'finance.journal_entries', 'INSERT')
  and not has_table_privilege('authenticated', 'finance.journal_lines', 'UPDATE')
  and not has_table_privilege('service_role', 'finance.journal_lines', 'DELETE'),
  'all application roles lack direct ledger table privileges');
select ok(not has_table_privilege('authenticated', 'finance.mapping_supersessions', 'SELECT')
  and not has_table_privilege('service_role', 'finance.mapping_supersessions', 'INSERT'),
  'mapping supersession links have no direct application privileges');
select ok(not exists (
  select 1 from pg_class c
  where c.relnamespace = 'finance'::regnamespace and c.relkind = 'r'
    and (not c.relrowsecurity or not c.relforcerowsecurity)
), 'RLS and FORCE RLS protect every finance table');
select ok(has_function_privilege('authenticated',
    'public.finance_prepare_journal(date,text,text,text,uuid)', 'EXECUTE')
  and has_function_privilege('authenticated',
    'public.finance_post_journal(uuid,date,text)', 'EXECUTE')
  and has_function_privilege('authenticated',
    'public.finance_supersede_mapping(uuid,uuid,timestamptz,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.finance_post_event(uuid,date)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.finance_trial_balance(date,date,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.finance_account_ledger(uuid,date,date,integer,integer,text,text)', 'EXECUTE')
  and not has_function_privilege('anon',
    'public.finance_account_ledger(uuid,date,date,integer,integer,text,text)', 'EXECUTE')
  and not has_function_privilege('service_role',
    'public.finance_account_ledger(uuid,date,date,integer,integer,text,text)', 'EXECUTE')
  and not has_function_privilege('anon',
    'public.finance_prepare_journal(date,text,text,text,uuid)', 'EXECUTE')
  and not has_function_privilege('service_role',
    'public.finance_prepare_journal(date,text,text,text,uuid)', 'EXECUTE'),
  'human journal APIs are authenticated-only and are not executable by service_role');
select ok(not has_function_privilege('authenticated', 'finance.append_audit(text,text,text,jsonb,jsonb,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'finance.record_exception(text,uuid,jsonb)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'finance.finance_mapping_effective_to(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.finance_has_permission(text)', 'EXECUTE'),
  'internal audit, exception, and permission helpers are not client-callable');

-- Synthetic local identities. The Admin profile intentionally receives no finance role.
insert into auth.users(id, email, raw_user_meta_data) values
  ('c9000000-0000-4000-8000-000000000001', 'ledger-preparer@example.test', '{"display_name":"Ledger Preparer"}'),
  ('c9000000-0000-4000-8000-000000000002', 'ledger-controller@example.test', '{"display_name":"Ledger Controller"}'),
  ('c9000000-0000-4000-8000-000000000003', 'ledger-owner@example.test', '{"display_name":"Ledger Owner"}'),
  ('c9000000-0000-4000-8000-000000000004', 'ledger-admin-no-finance@example.test', '{"display_name":"Ledger Admin"}');
update public.profiles set role = 'admin' where id = 'c9000000-0000-4000-8000-000000000004';
insert into finance.user_roles(user_id, role_key, action, actor_id, reason) values
  ('c9000000-0000-4000-8000-000000000001', 'bookkeeper', 'grant', null, 'synthetic pgTAP preparer'),
  ('c9000000-0000-4000-8000-000000000002', 'controller', 'grant', null, 'synthetic pgTAP controller'),
  ('c9000000-0000-4000-8000-000000000003', 'owner_super_admin', 'grant', null, 'synthetic pgTAP owner');

create function pg_temp.finance_ledger_event_payload(
  p_event_key text, p_event_type text, p_occurred_at timestamptz,
  p_policy_version text, p_compensation_rule_version text, p_allocations jsonb
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'schema_version', 1,
    'event_key', p_event_key,
    'event_type', p_event_type,
    'occurred_at', p_occurred_at,
    'source', jsonb_build_object(
      'provider', 'test', 'account_id', 'acct_ledger', 'livemode', false,
      'record_kind', 'purchase', 'record_id', p_event_key
    ),
    'transaction', jsonb_build_object(
      'currency_code', 'USD',
      'gross_amount_minor', (select coalesce(sum((a.value->>'amount_minor')::numeric), 0)::text
        from jsonb_array_elements(p_allocations) as a(value)),
      'fee_basis', 'unknown', 'policy_version', p_policy_version,
      'compensation_rule_version', p_compensation_rule_version
    ),
    'allocations', p_allocations
  )
$$;

select set_config('test.ledger_period', (
  select id::text from finance.periods
  where current_date between period_start and period_end and status = 'open'
), true);
select set_config('test.ledger_cash', (select id::text from finance.accounts where account_number = '1010'), true);
select set_config('test.ledger_clearing', (select id::text from finance.accounts where account_number = '1030'), true);
select set_config('test.ledger_revenue', (select id::text from finance.accounts where account_number = '4010'), true);
select set_config('test.ledger_returns', (select id::text from finance.accounts where account_number = '4100'), true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.finance_review_account(current_setting('test.ledger_cash')::uuid, 'approve', 'CPA-approved local fixture account'),
  2, 'account approval creates a new classification-history version');
select is(public.finance_review_account(current_setting('test.ledger_clearing')::uuid, 'approve', 'CPA-approved local fixture account'),
  2, 'clearing account requires explicit approval');
select is(public.finance_review_account(current_setting('test.ledger_revenue')::uuid, 'approve', 'CPA-approved local fixture account'),
  2, 'revenue account requires explicit approval');
select is(public.finance_review_account(current_setting('test.ledger_returns')::uuid, 'approve', 'CPA-approved local fixture account'),
  2, 'contra-revenue account requires explicit approval');

select set_config('test.ledger_hierarchy_a', public.finance_create_account(
  '9901', 'Hierarchy Test A', 'asset', 'debit', null, null, 'create hierarchy fixture'
)::text, true);
select set_config('test.ledger_hierarchy_b', public.finance_create_account(
  '9902', 'Hierarchy Test B', 'asset', 'debit', current_setting('test.ledger_hierarchy_a')::uuid,
  null, 'create hierarchy fixture'
)::text, true);
select set_config('test.ledger_hierarchy_c', public.finance_create_account(
  '9903', 'Hierarchy Test C', 'asset', 'debit', current_setting('test.ledger_hierarchy_b')::uuid,
  null, 'create hierarchy fixture'
)::text, true);
select throws_ok($$select public.finance_change_account(
  current_setting('test.ledger_hierarchy_a')::uuid, '9901', 'Hierarchy Test A', 'asset', 'debit',
  current_setting('test.ledger_hierarchy_c')::uuid, null, true, 'reject hierarchy cycle'
)$$, '22023', 'Account parent would create a cycle',
  'chart hierarchy updates reject cycles');

select set_config('test.ledger_mapping', public.finance_create_mapping(
  'policy-test-v1', 'membership.paid', 'platform_revenue', 1,
  current_setting('test.ledger_clearing')::uuid, current_setting('test.ledger_revenue')::uuid,
  now() - interval '10 years', now() + interval '10 years', 'comp-test-v1',
  'Synthetic mapping fixture only; no production accounting treatment', 'prepare test mapping'
)::text, true);
reset role;
select is((select approval_status from finance.account_mappings
  where id = current_setting('test.ledger_mapping')::uuid), 'proposed',
  'mapping creation does not activate an unapproved policy');
set local role authenticated;
select is(public.finance_review_mapping(current_setting('test.ledger_mapping')::uuid, 'approve',
  'Synthetic pgTAP mapping approval'), current_setting('test.ledger_mapping')::uuid,
  'mapping approval references the selected immutable version');
select set_config('test.ledger_supersede_cutoff', (clock_timestamp() + interval '1 year')::text, true);
select set_config('test.ledger_supersede_old', public.finance_create_mapping(
  'supersession-policy-2026', 'membership.paid', 'platform_revenue', 1,
  current_setting('test.ledger_clearing')::uuid, current_setting('test.ledger_revenue')::uuid,
  clock_timestamp() - interval '10 years', null, 'comp-test-v1',
  'Synthetic open-ended mapping fixture for immutable supersession', 'create supersession v1'
)::text, true);
select public.finance_review_mapping(current_setting('test.ledger_supersede_old')::uuid,
  'approve', 'approve open-ended supersession v1');
select set_config('test.ledger_supersede_new', public.finance_create_mapping(
  'supersession-policy-2026', 'membership.paid', 'platform_revenue', 2,
  current_setting('test.ledger_clearing')::uuid, current_setting('test.ledger_revenue')::uuid,
  current_setting('test.ledger_supersede_cutoff')::timestamptz, null, 'comp-test-v1',
  'Synthetic replacement mapping fixture', 'create supersession v2'
)::text, true);
select set_config('test.ledger_supersession_id', public.finance_supersede_mapping(
  current_setting('test.ledger_supersede_old')::uuid,
  current_setting('test.ledger_supersede_new')::uuid,
  current_setting('test.ledger_supersede_cutoff')::timestamptz,
  'approve and supersede open-ended mapping'
)::text, true);
reset role;
select is(finance.finance_mapping_effective_to(current_setting('test.ledger_supersede_old')::uuid),
  current_setting('test.ledger_supersede_cutoff')::timestamptz,
  'supersession relationship closes the old logical interval at the exact cutoff');
select is(finance.finance_mapping_effective_to(current_setting('test.ledger_supersede_new')::uuid),
  null::timestamptz, 'replacement keeps its open-ended effective interval');
select is((select effective_to from finance.account_mappings
  where id = current_setting('test.ledger_supersede_old')::uuid), null::timestamptz,
  'supersession leaves the approved old mapping row unchanged');
select is((select approval_status from finance.account_mappings
  where id = current_setting('test.ledger_supersede_new')::uuid), 'approved',
  'replacement becomes approved atomically with supersession');
select is((select m.mapping_version from finance.account_mappings m
  where m.policy_version = 'supersession-policy-2026' and m.approval_status = 'approved'
    and m.effective_from <= current_setting('test.ledger_supersede_cutoff')::timestamptz - interval '1 microsecond'
    and (finance.finance_mapping_effective_to(m.id) is null
      or current_setting('test.ledger_supersede_cutoff')::timestamptz - interval '1 microsecond'
        < finance.finance_mapping_effective_to(m.id))), 1,
  'the old version is selected immediately before its exclusive cutoff');
select is((select m.mapping_version from finance.account_mappings m
  where m.policy_version = 'supersession-policy-2026' and m.approval_status = 'approved'
    and m.effective_from <= current_setting('test.ledger_supersede_cutoff')::timestamptz
    and (finance.finance_mapping_effective_to(m.id) is null
      or current_setting('test.ledger_supersede_cutoff')::timestamptz
        < finance.finance_mapping_effective_to(m.id))), 2,
  'the replacement is selected at the cutoff');
select throws_ok($$update finance.account_mappings
  set effective_to = current_setting('test.ledger_supersede_cutoff')::timestamptz
  where id = current_setting('test.ledger_supersede_old')::uuid$$,
  '55000', 'Mapping versions are immutable; create a new version',
  'a superseded approved mapping remains immutable');
select throws_ok($$update finance.mapping_supersessions set reason = 'rewritten'
  where id = current_setting('test.ledger_supersession_id')::uuid$$,
  '55000', 'Mapping supersession relationships are immutable',
  'supersession cutoff and approver relationship cannot be edited');
select throws_ok($$delete from finance.mapping_supersessions
  where id = current_setting('test.ledger_supersession_id')::uuid$$,
  '55000', 'Mapping supersession relationships are immutable',
  'supersession relationship cannot be deleted');
select throws_ok($$truncate finance.mapping_supersessions$$, '55000',
  'Mapping supersessions cannot be truncated', 'supersession links are protected from truncation');
select is((select approval_status from finance.account_mappings
  where id = current_setting('test.ledger_mapping')::uuid), 'approved',
  'mapping approval is explicitly recorded');
set local role authenticated;
select set_config('test.ledger_supersede_overlap', public.finance_create_mapping(
  'supersession-policy-2026', 'membership.paid', 'platform_revenue', 3,
  current_setting('test.ledger_clearing')::uuid, current_setting('test.ledger_revenue')::uuid,
  current_setting('test.ledger_supersede_cutoff')::timestamptz, null, 'comp-test-v1',
  'Synthetic overlapping replacement without a supersession link', 'create overlap alternative'
)::text, true);
select throws_ok($$select public.finance_review_mapping(
  current_setting('test.ledger_supersede_overlap')::uuid, 'approve', 'must not overlap replacement'
)$$, '23505', 'Approved mapping effective ranges cannot overlap',
  'overlapping mapping cannot be approved without a supersession relationship');
select set_config('test.ledger_overlapping_mapping', public.finance_create_mapping(
  'policy-test-v1', 'membership.paid', 'platform_revenue', 2,
  current_setting('test.ledger_clearing')::uuid, current_setting('test.ledger_revenue')::uuid,
  now() - interval '10 years', now() + interval '10 years', 'comp-test-v1',
  'Synthetic overlapping mapping fixture', 'prepare overlap test'
)::text, true);
select throws_ok($$select public.finance_review_mapping(
  current_setting('test.ledger_overlapping_mapping')::uuid, 'approve', 'overlap must be rejected'
)$$, '23505', 'Approved mapping effective ranges cannot overlap',
  'mapping approval rejects overlapping effective intervals');
select set_config('test.ledger_comp_rule_mapping', public.finance_create_mapping(
  'policy-test-v1', 'membership.paid', 'platform_revenue', 3,
  current_setting('test.ledger_clearing')::uuid, current_setting('test.ledger_revenue')::uuid,
  now() - interval '10 years', now() + interval '10 years', 'comp-test-v2',
  'Synthetic alternate captured compensation-rule version', 'propose independent compensation mapping'
)::text, true);
select is(public.finance_review_mapping(current_setting('test.ledger_comp_rule_mapping')::uuid,
  'approve', 'approve distinct compensation-rule window'), current_setting('test.ledger_comp_rule_mapping')::uuid,
  'overlapping effective dates are allowed for a distinct compensation-rule version');
reset role;
select throws_ok($$update finance.account_mappings set rule_basis = 'rewritten'
  where id = current_setting('test.ledger_mapping')::uuid$$,
  '55000', 'Mapping versions are immutable; create a new version',
  'approved mapping versions cannot be edited in place');

-- Capture events through the service ingestion RPC, then explicitly post using approved mappings.
select set_config('test.ledger_auto_after_time',
  (current_setting('test.ledger_supersede_cutoff')::timestamptz + interval '2 hours')::text, true);
select set_config('test.ledger_auto_future_date',
  (((current_setting('test.ledger_auto_after_time')::timestamptz at time zone 'UTC')::date)::text), true);
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select set_config('test.ledger_auto_before_transaction', public.finance_record_event(
  pg_temp.finance_ledger_event_payload('ledger-auto-before-cutoff', 'membership.paid',
    (current_date::timestamp + interval '12 hours') at time zone 'UTC',
    'supersession-policy-2026', 'comp-test-v1',
    jsonb_build_array(jsonb_build_object('allocation_type','platform_revenue','amount_minor','100')))
)::text, true);
select set_config('test.ledger_auto_comp_transaction', public.finance_record_event(
  pg_temp.finance_ledger_event_payload('ledger-auto-comp-version', 'membership.paid',
    (current_date::timestamp + interval '13 hours') at time zone 'UTC',
    'policy-test-v1', 'comp-test-v2',
    jsonb_build_array(jsonb_build_object('allocation_type','platform_revenue','amount_minor','100')))
)::text, true);
select set_config('test.ledger_auto_after_transaction', public.finance_record_event(
  pg_temp.finance_ledger_event_payload('ledger-auto-after-cutoff', 'membership.paid',
    current_setting('test.ledger_auto_after_time')::timestamptz,
    'supersession-policy-2026', 'comp-test-v1',
    jsonb_build_array(jsonb_build_object('allocation_type','platform_revenue','amount_minor','100')))
)::text, true);
reset role;
select set_config('test.ledger_auto_before_event',
  (select id::text from finance.source_events where event_key = 'ledger-auto-before-cutoff'), true);
select set_config('test.ledger_auto_comp_event',
  (select id::text from finance.source_events where event_key = 'ledger-auto-comp-version'), true);
select set_config('test.ledger_auto_after_event',
  (select id::text from finance.source_events where event_key = 'ledger-auto-after-cutoff'), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select finance_create_period(current_setting('test.ledger_auto_future_date')::date,
  current_setting('test.ledger_auto_future_date')::date, 'future mapping-selection fixture period');
select set_config('test.ledger_auto_before_result', public.finance_post_event(
  current_setting('test.ledger_auto_before_event')::uuid, current_date
)::text, true);
select is((current_setting('test.ledger_auto_before_result')::jsonb->>'ok')::boolean, true,
  'event before the supersession cutoff posts');
select set_config('test.ledger_auto_comp_result', public.finance_post_event(
  current_setting('test.ledger_auto_comp_event')::uuid, current_date
)::text, true);
select is((current_setting('test.ledger_auto_comp_result')::jsonb->>'ok')::boolean, true,
  'event selects the mapping matching its captured compensation-rule version');
select set_config('test.ledger_auto_after_result', public.finance_post_event(
  current_setting('test.ledger_auto_after_event')::uuid,
  current_setting('test.ledger_auto_future_date')::date
)::text, true);
select is((current_setting('test.ledger_auto_after_result')::jsonb->>'ok')::boolean, true,
  'event after the supersession cutoff posts from the replacement mapping');
select set_config('test.ledger_auto_before_replay', public.finance_post_event(
  current_setting('test.ledger_auto_before_event')::uuid, current_date
)::text, true);
select is((current_setting('test.ledger_auto_before_replay')::jsonb->>'replayed')::boolean, true,
  'retrying a posted source event is idempotent');
reset role;
select is((select status from finance.source_events
  where id = current_setting('test.ledger_auto_before_event')::uuid), 'posted',
  'source status changes only after its automatic journal posts');
select is((select l.mapping_id from finance.journal_lines l
  join finance.journal_entries j on j.id = l.entry_id
  where j.id = (current_setting('test.ledger_auto_before_result')::jsonb->>'entry_id')::uuid
    and l.line_number = 1), current_setting('test.ledger_supersede_old')::uuid,
  'pre-cutoff event pins the old approved mapping version');
select is((select l.mapping_id from finance.journal_lines l
  join finance.journal_entries j on j.id = l.entry_id
  where j.id = (current_setting('test.ledger_auto_comp_result')::jsonb->>'entry_id')::uuid
    and l.line_number = 1), current_setting('test.ledger_comp_rule_mapping')::uuid,
  'overlapping compensation-rule mappings remain independently selectable');
select is((select l.mapping_id from finance.journal_lines l
  join finance.journal_entries j on j.id = l.entry_id
  where j.id = (current_setting('test.ledger_auto_after_result')::jsonb->>'entry_id')::uuid
    and l.line_number = 1), current_setting('test.ledger_supersede_new')::uuid,
  'post-cutoff event pins the replacement approved mapping version');
select is((select count(*)::integer from finance.journal_entries
  where entry_type = 'automatic' and source_event_id = current_setting('test.ledger_auto_before_event')::uuid),
  1, 'automatic posting retries do not create duplicate journal entries');

-- Posted-only reports keep exact amount strings, separate currencies, and balances stable across pages.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.ledger_cad_report_entry', public.finance_prepare_journal(
  current_date, 'manual', 'CAD trial-balance fixture', 'prepare separate currency report fixture', null
)::text, true);
select public.finance_add_journal_line(current_setting('test.ledger_cad_report_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'CAD', 300, 0, 'CAD debit fixture', 'separate currency');
select public.finance_add_journal_line(current_setting('test.ledger_cad_report_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'CAD', 0, 300, 'CAD credit fixture', 'separate currency');
select is((public.finance_submit_journal(current_setting('test.ledger_cad_report_entry')::uuid,
  'submit CAD report fixture')->>'ok')::boolean, true,
  'balanced CAD report fixture can be submitted');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_cad_report_entry')::uuid,
  'approve', 'independent CAD report fixture approval')->>'status'), 'approved',
  'CAD report fixture receives independent approval');
select is((public.finance_post_journal(current_setting('test.ledger_cad_report_entry')::uuid,
  current_date, 'post separate currency report fixture')->>'ok')::boolean, true,
  'approved CAD report fixture posts');
reset role;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check deferred;

-- Opening-only currency and a >200-row ledger exercise full-range totals and stable pagination.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.ledger_cad_opening_entry', public.finance_prepare_journal(
  current_date - 1, 'manual', 'CAD opening ledger fixture', 'prepare opening-only ledger currency', null
)::text, true);
select public.finance_add_journal_line(current_setting('test.ledger_cad_opening_entry')::uuid,
  current_setting('test.ledger_clearing')::uuid, 'CAD', 300, 0, 'CAD opening debit', 'opening-only currency');
select public.finance_add_journal_line(current_setting('test.ledger_cad_opening_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'CAD', 0, 300, 'CAD opening credit', 'opening-only currency');
select is((public.finance_submit_journal(current_setting('test.ledger_cad_opening_entry')::uuid,
  'submit CAD opening fixture')->>'ok')::boolean, true,
  'opening-only CAD ledger fixture can be submitted');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_cad_opening_entry')::uuid,
  'approve', 'independent CAD opening approval')->>'status'), 'approved',
  'opening-only CAD fixture receives independent approval');
select is((public.finance_post_journal(current_setting('test.ledger_cad_opening_entry')::uuid,
  current_date - 1, 'post CAD opening fixture')->>'ok')::boolean, true,
  'approved CAD opening fixture posts before the report range');
reset role;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check deferred;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
do $bulk_capture$
declare i integer;
begin
  for i in 1..201 loop
    perform public.finance_record_event(pg_temp.finance_ledger_event_payload(
      'ledger-pagination-bulk-' || lpad(i::text, 3, '0'), 'membership.paid', clock_timestamp(),
      'supersession-policy-2026', 'comp-test-v1',
      jsonb_build_array(jsonb_build_object('allocation_type', 'platform_revenue', 'amount_minor', '1'))
    ));
  end loop;
end
$bulk_capture$;
reset role;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
do $bulk_post$
declare v_event record; v_result jsonb;
begin
  for v_event in
    select se.id from finance.source_events se
    where se.event_key like 'ledger-pagination-bulk-%' order by se.event_key
  loop
    v_result := public.finance_post_event(v_event.id, current_date);
    if coalesce((v_result->>'ok')::boolean, false) is not true then
      raise exception 'Synthetic pagination event failed: %', v_result::text;
    end if;
  end loop;
end
$bulk_post$;
reset role;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check deferred;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 1, 'missing continuation token'
)$$, '22023', 'A report revision is required for continued account-ledger pages',
  'continued account-ledger pages require a revision token');
select throws_ok($$select public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 1, 'malformed continuation token', 'bad-token'
)$$, '22023', 'Invalid account-ledger report revision',
  'malformed account-ledger revision tokens are rejected');
select set_config('test.ledger_trial_balance', public.finance_trial_balance(
  current_date, current_setting('test.ledger_auto_future_date')::date,
  'read synthetic posted-only trial balance'
)::text, true);
select set_config('test.ledger_account_page_0', public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 0, 'read ledger page zero'
)::text, true);
select set_config('test.ledger_account_page_1', public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 1, 'read ledger page one',
  current_setting('test.ledger_account_page_0')::jsonb->>'report_revision'
)::text, true);
select set_config('test.ledger_account_page_2', public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 2, 'read ledger page two',
  current_setting('test.ledger_account_page_1')::jsonb->>'report_revision'
)::text, true);
reset role;
select is(current_setting('test.ledger_trial_balance')::jsonb->>'report_status', 'preliminary',
  'trial balance labels its current foundation status');
select is((select count(*)::integer from jsonb_array_elements(
  current_setting('test.ledger_trial_balance')::jsonb->'currency_totals')),
  2, 'trial balance reports CAD and USD separately');
select ok((select bool_and(value->>'beginning_balance_minor' = '0'
      and value->>'period_debits_minor' = value->>'period_credits_minor'
      and jsonb_typeof(value->'ending_balance_minor') = 'string')
  from jsonb_array_elements(current_setting('test.ledger_trial_balance')::jsonb->'currency_totals')),
  'trial balance returns balanced exact decimal-string totals per currency');
select is((select value->>'period_debits_minor'
  from jsonb_array_elements(current_setting('test.ledger_trial_balance')::jsonb->'currency_totals') as t(value)
  where value->>'currency' = 'CAD'), '300', 'CAD trial balance remains separate from USD activity');
select is((select value->>'period_debits_minor'
  from jsonb_array_elements(current_setting('test.ledger_trial_balance')::jsonb->'currency_totals') as t(value)
  where value->>'currency' = 'USD'),
  (select sum(l.debit_minor::numeric)::text from finance.journal_entries e
    join finance.journal_lines l on l.entry_id = e.id
    where e.status = 'posted' and e.posting_date between current_date
      and current_setting('test.ledger_auto_future_date')::date and l.currency = 'USD'),
  'USD trial balance preserves the exact aggregate posted amount');
select is(current_setting('test.ledger_account_page_0')::jsonb->>'total_rows', '204',
  'account ledger reports more than 200 rows before pagination');
select ok(current_setting('test.ledger_account_page_0')::jsonb->>'report_revision' ~ '^[0-9a-f]{64}$'
  and current_setting('test.ledger_account_page_1')::jsonb->>'report_revision'
    = current_setting('test.ledger_account_page_0')::jsonb->>'report_revision'
  and current_setting('test.ledger_account_page_2')::jsonb->>'report_revision'
    = current_setting('test.ledger_account_page_0')::jsonb->>'report_revision',
  'continued account-ledger pages preserve the report revision token');
select throws_ok($$select public.finance_account_ledger(
  current_setting('test.ledger_cash')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 1, 'reject cross-account token',
  current_setting('test.ledger_account_page_0')::jsonb->>'report_revision'
)$$, '40001', 'Ledger changed; restart report from first page',
  'account-ledger token cannot be reused for a different account');
select throws_ok($$select public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date + 1,
  current_setting('test.ledger_auto_future_date')::date, 1, 1, 'reject cross-range token',
  current_setting('test.ledger_account_page_0')::jsonb->>'report_revision'
)$$, '40001', 'Ledger changed; restart report from first page',
  'account-ledger token cannot be reused for a different date range');
select is(current_setting('test.ledger_account_page_0')::jsonb#>>'{rows,0,running_balance_minor}', '100',
  'first ledger page running balance starts from full ordered history');
select is(current_setting('test.ledger_account_page_1')::jsonb#>>'{rows,0,running_balance_minor}', '200',
  'second ledger page running balance includes prior page activity');
select is(current_setting('test.ledger_account_page_2')::jsonb#>>'{rows,0,running_balance_minor}', '201',
  'third ledger page running balance includes all prior rows');
select ok(jsonb_typeof(current_setting('test.ledger_account_page_2')::jsonb#>'{rows,0,debit_minor}') = 'string'
  and current_setting('test.ledger_account_page_2')::jsonb#>>'{rows,0,mapping_id}' is not null,
  'account ledger returns exact amount strings and mapping provenance');
select is((select value->>'beginning_minor'
  from jsonb_array_elements(current_setting('test.ledger_account_page_0')::jsonb->'currency_totals') as t(value)
  where value->>'currency' = 'CAD'), '300',
  'account-ledger full-range totals include an opening-only CAD currency');
select is((select value->>'ending_minor'
  from jsonb_array_elements(current_setting('test.ledger_account_page_0')::jsonb->'currency_totals') as t(value)
  where value->>'currency' = 'CAD'), '300',
  'opening-only currency ends at its exact beginning balance');
select is((select value->>'debits_minor'
  from jsonb_array_elements(current_setting('test.ledger_account_page_0')::jsonb->'currency_totals') as t(value)
  where value->>'currency' = 'USD'), '501',
  'full-range USD activity sums every row independently of page size');
select ok((select bool_and(jsonb_typeof(value->'beginning_minor') = 'string'
      and jsonb_typeof(value->'debits_minor') = 'string'
      and jsonb_typeof(value->'credits_minor') = 'string'
      and jsonb_typeof(value->'ending_minor') = 'string')
  from jsonb_array_elements(current_setting('test.ledger_account_page_0')::jsonb->'currency_totals')),
  'account-ledger currency totals serialize every amount as an exact string');

-- Future mapping supersession changes report metadata and must invalidate the page token without a post.
select set_config('test.ledger_mapping_metadata_cutoff',
  (current_setting('test.ledger_auto_after_time')::timestamptz + interval '4 hours')::text, true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.ledger_mapping_metadata_replacement', public.finance_create_mapping(
  'supersession-policy-2026', 'membership.paid', 'platform_revenue', 4,
  current_setting('test.ledger_clearing')::uuid, current_setting('test.ledger_revenue')::uuid,
  current_setting('test.ledger_mapping_metadata_cutoff')::timestamptz, null, 'comp-test-v1',
  'Synthetic future metadata-only supersession for report revision coverage',
  'create report metadata replacement'
)::text, true);
select public.finance_supersede_mapping(
  current_setting('test.ledger_supersede_new')::uuid,
  current_setting('test.ledger_mapping_metadata_replacement')::uuid,
  current_setting('test.ledger_mapping_metadata_cutoff')::timestamptz,
  'supersede after existing posted event history'
);
select throws_ok($$select public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 1,
  'reject page after mapping metadata changed',
  current_setting('test.ledger_account_page_0')::jsonb->>'report_revision'
)$$, '40001', 'Ledger changed; restart report from first page',
  'future mapping supersession invalidates a page token even without a new post');
select set_config('test.ledger_account_page_0_after_mapping', public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 0, 'restart after mapping metadata change'
)::text, true);
select ok(current_setting('test.ledger_account_page_0_after_mapping')::jsonb->>'report_revision'
    <> current_setting('test.ledger_account_page_0')::jsonb->>'report_revision',
  'fresh first-page token changes when relevant mapping metadata changes');
select set_config('test.ledger_account_page_1_after_mapping', public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 1,
  'continue after mapping metadata refresh',
  current_setting('test.ledger_account_page_0_after_mapping')::jsonb->>'report_revision'
)::text, true);
select is(current_setting('test.ledger_account_page_1_after_mapping')::jsonb->>'report_revision',
  current_setting('test.ledger_account_page_0_after_mapping')::jsonb->>'report_revision',
  'refreshed token continues across pages without any intervening post');
select set_config('test.ledger_mapping_metadata_page', public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 203,
  'read the line with updated mapping metadata',
  current_setting('test.ledger_account_page_0_after_mapping')::jsonb->>'report_revision'
)::text, true);
select is((current_setting('test.ledger_mapping_metadata_page')::jsonb#>>'{rows,0,mapping_effective_to}')::timestamptz,
  current_setting('test.ledger_mapping_metadata_cutoff')::timestamptz,
  'account-ledger page reports the newly superseded effective end');
reset role;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select public.finance_record_event(pg_temp.finance_ledger_event_payload(
  'ledger-pagination-backdated-post', 'membership.paid', clock_timestamp(),
  'supersession-policy-2026', 'comp-test-v1',
  jsonb_build_array(jsonb_build_object('allocation_type', 'platform_revenue', 'amount_minor', '1'))
));
reset role;
select set_config('test.ledger_backdated_event',
  (select id::text from finance.source_events where event_key = 'ledger-pagination-backdated-post'), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_post_event(current_setting('test.ledger_backdated_event')::uuid, current_date)
  ->>'ok')::boolean, true, 'a new posted row is added after the first report page');
select throws_ok($$select public.finance_account_ledger(
  current_setting('test.ledger_clearing')::uuid, current_date,
  current_setting('test.ledger_auto_future_date')::date, 1, 1,
  'continue after a new backdated post',
  current_setting('test.ledger_account_page_0_after_mapping')::jsonb->>'report_revision'
)$$, '40001', 'Ledger changed; restart report from first page',
  'a backdated post invalidates the previous page revision before returning rows');
reset role;

-- Partial allocation coverage fails atomically, leaves the event awaiting mapping, and records a durable exception.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.ledger_coverage_mapping', public.finance_create_mapping(
  'coverage-policy-test', 'membership.paid', 'platform_revenue', 1,
  current_setting('test.ledger_clearing')::uuid, current_setting('test.ledger_revenue')::uuid,
  now() - interval '10 years', null, 'coverage-comp-v1',
  'Synthetic mapping for an incomplete allocation-coverage fixture', 'create coverage mapping'
)::text, true);
select public.finance_review_mapping(current_setting('test.ledger_coverage_mapping')::uuid,
  'approve', 'approve only platform allocation mapping');
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select public.finance_record_event(pg_temp.finance_ledger_event_payload(
  'ledger-allocation-coverage-gap', 'membership.paid',
  (current_date::timestamp + interval '10 hours') at time zone 'UTC',
  'coverage-policy-test', 'coverage-comp-v1',
  jsonb_build_array(
    jsonb_build_object('allocation_type','platform_revenue','amount_minor','70'),
    jsonb_build_object('allocation_type','tax','amount_minor','30')
  )
));
reset role;
select set_config('test.ledger_coverage_event',
  (select id::text from finance.source_events where event_key = 'ledger-allocation-coverage-gap'), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.ledger_coverage_failure', public.finance_post_event(
  current_setting('test.ledger_coverage_event')::uuid, current_date
)::text, true);
select is(current_setting('test.ledger_coverage_failure')::jsonb->>'code', 'mapping_missing',
  'an allocation without an approved effective mapping blocks the whole event');
reset role;
select is((select status from finance.source_events
  where id = current_setting('test.ledger_coverage_event')::uuid), 'awaiting_mapping',
  'incomplete mapping coverage leaves the source event awaiting review');
select is((select count(*)::integer from finance.journal_entries
  where source_event_id = current_setting('test.ledger_coverage_event')::uuid and entry_type = 'automatic'),
  0, 'mapping failure rolls back every automatic journal write');
select ok(exists(select 1 from finance.exceptions e
  where e.id = (current_setting('test.ledger_coverage_failure')::jsonb->>'exception_id')::uuid
    and e.event_id = current_setting('test.ledger_coverage_event')::uuid
    and e.details->>'reason_code' = 'mapping_missing'),
  'mapping failure exception is persisted with its source event reference');

-- A retroactive cutoff is rejected when it would change an already posted event's applicable mapping.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.ledger_retro_time',
  ((current_date::timestamp + interval '11 hours 30 minutes') at time zone 'UTC')::text, true);
select set_config('test.ledger_retro_old', public.finance_create_mapping(
  'retro-policy-test', 'membership.paid', 'platform_revenue', 1,
  current_setting('test.ledger_clearing')::uuid, current_setting('test.ledger_revenue')::uuid,
  now() - interval '10 years', null, 'retro-comp-v1',
  'Synthetic open-ended mapping for cutoff protection test', 'create retro v1'
)::text, true);
select public.finance_review_mapping(current_setting('test.ledger_retro_old')::uuid,
  'approve', 'approve retro cutoff v1');
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select public.finance_record_event(pg_temp.finance_ledger_event_payload(
  'ledger-retro-cutoff-posted-event', 'membership.paid',
  current_setting('test.ledger_retro_time')::timestamptz,
  'retro-policy-test', 'retro-comp-v1',
  jsonb_build_array(jsonb_build_object('allocation_type','platform_revenue','amount_minor','100'))
));
reset role;
select set_config('test.ledger_retro_event',
  (select id::text from finance.source_events where event_key = 'ledger-retro-cutoff-posted-event'), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.ledger_retro_post', public.finance_post_event(
  current_setting('test.ledger_retro_event')::uuid, current_date
)::text, true);
select is((current_setting('test.ledger_retro_post')::jsonb->>'ok')::boolean, true,
  'retroactive-cutoff fixture first posts under its original approved mapping');
select set_config('test.ledger_retro_cutoff',
  (current_setting('test.ledger_retro_time')::timestamptz - interval '1 minute')::text, true);
select set_config('test.ledger_retro_new', public.finance_create_mapping(
  'retro-policy-test', 'membership.paid', 'platform_revenue', 2,
  current_setting('test.ledger_clearing')::uuid, current_setting('test.ledger_revenue')::uuid,
  current_setting('test.ledger_retro_cutoff')::timestamptz, null, 'retro-comp-v1',
  'Synthetic proposed replacement for retroactive cutoff rejection', 'create retro v2'
)::text, true);
select throws_ok($$select public.finance_supersede_mapping(
  current_setting('test.ledger_retro_old')::uuid, current_setting('test.ledger_retro_new')::uuid,
  current_setting('test.ledger_retro_cutoff')::timestamptz, 'attempt retroactive cutoff'
)$$, '23514', 'Cutoff would change the mapping applicable to posted event history',
  'supersession cannot reclassify an already posted source event');
reset role;
select is((select approval_status from finance.account_mappings
  where id = current_setting('test.ledger_retro_new')::uuid), 'proposed',
  'rejected retroactive supersession leaves the replacement mapping unapproved');
select is((select count(*)::integer from finance.mapping_supersessions
  where replaced_mapping_id = current_setting('test.ledger_retro_old')::uuid),
  0, 'rejected retroactive cutoff writes no supersession relationship');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.finance_create_account('8888','Unauthorized test','asset','debit',null,null,'no permission')$$,
  '42501', 'Finance permission required: coa.manage',
  'bookkeepers cannot configure the chart of accounts');
select throws_ok($$select public.finance_prepare_journal(current_date,'automatic','No','reason',null)$$,
  '22023', 'Invalid human journal entry type or transaction date',
  'human preparation API cannot select the automatic entry type');
select throws_ok($$select public.finance_prepare_journal(current_date,'manual','No reason','   ',null)$$,
  '22023', 'A reason between 1 and 500 characters is required',
  'journal mutations require a nonblank reason');

select set_config('test.ledger_manual_entry', public.finance_prepare_journal(
  current_date, 'manual', 'Manual double-entry fixture', 'prepare manual test entry', null
)::text, true);
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.finance_add_journal_line(
  current_setting('test.ledger_manual_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 100, 0, 'other user line', 'attempt'
)$$, '42501', 'Only the journal preparer may edit its draft',
  'a second preparer cannot edit another user’s draft');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.ledger_original_debit_line', public.finance_add_journal_line(
  current_setting('test.ledger_manual_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 100, 0, 'Cash received', 'add debit line'
)::text, true);
select set_config('test.ledger_original_credit_line', public.finance_add_journal_line(
  current_setting('test.ledger_manual_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'USD', 0, 100, 'Revenue credited', 'add credit line'
)::text, true);
select throws_ok($$select public.finance_add_journal_line(
  current_setting('test.ledger_manual_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 1, 1, 'both sides', 'invalid line'
)$$, '22023', 'A line must contain exactly one positive bigint debit or credit in an ISO currency code',
  'each line must have exactly one positive side');
reset role;
select is((select count(*)::integer from finance.journal_lines
  where entry_id = current_setting('test.ledger_manual_entry')::uuid), 2,
  'line RPC stores two individually exclusive journal lines');
select is((select account_name_snapshot || ':' || account_version::text
  from finance.journal_lines where id = current_setting('test.ledger_original_debit_line')::uuid),
  'Operating bank account:2', 'journal line pins the approved account name and version');
set local role authenticated;
select is((public.finance_submit_journal(current_setting('test.ledger_manual_entry')::uuid,
  'submit balanced manual entry')->>'ok')::boolean, true,
  'balanced manual entry can be submitted');
reset role;
select is((select submitted_revision from finance.journal_entries
  where id = current_setting('test.ledger_manual_entry')::uuid),
  (select revision from finance.journal_entries where id = current_setting('test.ledger_manual_entry')::uuid),
  'submission records the exact draft revision');
set local role authenticated;
select throws_ok($$select public.finance_review_journal(
  current_setting('test.ledger_manual_entry')::uuid, 'approve', 'self approval'
)$$, '42501', 'Finance permission required: journal.approve',
  'bookkeeper role does not have journal approval permission');

-- An Owner has approval permission, but cannot approve their own prepared entry.
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000003","role":"authenticated"}';
select set_config('test.ledger_owner_entry', public.finance_prepare_journal(
  current_date, 'manual', 'Owner self-approval fixture', 'prepare owner entry', null
)::text, true);
select public.finance_add_journal_line(current_setting('test.ledger_owner_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 25, 0, 'Owner debit', 'add owner debit');
select public.finance_add_journal_line(current_setting('test.ledger_owner_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'USD', 0, 25, 'Owner credit', 'add owner credit');
select is((public.finance_submit_journal(current_setting('test.ledger_owner_entry')::uuid,
  'submit owner entry')->>'ok')::boolean, true, 'Owner can submit a prepared entry');
select throws_ok($$select public.finance_review_journal(
  current_setting('test.ledger_owner_entry')::uuid, 'approve', 'Owner self approval'
)$$, '42501', 'A journal preparer cannot approve the same entry',
  'Owner cannot self-approve despite holding both permissions');

-- Independent controller approval, posting, append-only controls and two-currency precision.
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_manual_entry')::uuid,
  'approve', 'independent controller review')->>'status'), 'approved',
  'a different authorized user approves the exact submitted revision');
select throws_ok($$select public.finance_add_journal_line(
  current_setting('test.ledger_manual_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 1, 0, 'approved edit', 'try edit'
)$$, '55000', 'Revise a rejected entry before editing lines',
  'approved journal lines cannot be edited');
select set_config('test.ledger_manual_post', public.finance_post_journal(
  current_setting('test.ledger_manual_entry')::uuid, current_date, 'post approved manual entry'
)::text, true);
select is((current_setting('test.ledger_manual_post')::jsonb->>'ok')::boolean, true,
  'approved manual entry posts within an open period');
reset role;
select is((select status from finance.journal_entries
  where id = current_setting('test.ledger_manual_entry')::uuid), 'posted',
  'posted header is committed as posted');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.ledger_large_entry', public.finance_prepare_journal(
  current_date, 'adjusting', 'Multi-currency bigint fixture', 'prepare precision entry', null
)::text, true);
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.finance_add_journal_line(current_setting('test.ledger_large_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 9223372036854775807::bigint, 0, 'large debit one', 'line');
select public.finance_add_journal_line(current_setting('test.ledger_large_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 9223372036854775807::bigint, 0, 'large debit two', 'line');
select public.finance_add_journal_line(current_setting('test.ledger_large_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'USD', 0, 9223372036854775807::bigint, 'large credit one', 'line');
select public.finance_add_journal_line(current_setting('test.ledger_large_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'USD', 0, 9223372036854775807::bigint, 'large credit two', 'line');
select public.finance_add_journal_line(current_setting('test.ledger_large_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'CAD', 300, 0, 'CAD debit', 'line');
select public.finance_add_journal_line(current_setting('test.ledger_large_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'CAD', 0, 300, 'CAD credit', 'line');
select is((public.finance_submit_journal(current_setting('test.ledger_large_entry')::uuid,
  'submit large balanced entry')->>'ok')::boolean, true,
  'large bigint totals are summed as exact numeric per currency');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_large_entry')::uuid,
  'approve', 'approve large entry')->>'status'), 'approved', 'large entry receives independent approval');
select is((public.finance_post_journal(current_setting('test.ledger_large_entry')::uuid,
  current_date, 'post large entry')->>'ok')::boolean, true,
  'multi-currency entry posts without netting USD and CAD');
reset role;
select is((select sum(debit_minor::numeric)::text from finance.journal_lines
  where entry_id = current_setting('test.ledger_large_entry')::uuid and currency = 'USD'),
  '18446744073709551614', 'debit SUM exceeds bigint range without overflow');
select is((select sum(credit_minor::numeric)::text from finance.journal_lines
  where entry_id = current_setting('test.ledger_large_entry')::uuid and currency = 'USD'),
  '18446744073709551614', 'credit SUM remains exact beyond bigint range');
select is((select count(distinct currency)::integer from finance.journal_lines
  where entry_id = current_setting('test.ledger_large_entry')::uuid), 2,
  'journal stores and validates separate currency balances');
select ok(exists(select 1 from finance.audit_log a
  where a.entity_type = 'journal_entry'
    and a.entity_id = current_setting('test.ledger_large_entry')
    and a.action = 'journal_line.added'
    and a.new_values->>'debit_minor' = '9223372036854775807'
    and jsonb_typeof(a.new_values->'debit_minor') = 'string'),
  'audit serializes bigint journal amounts as exact JSON strings');

-- A cross-currency net that balances only if USD and CAD are incorrectly combined is rejected.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.ledger_cross_currency_entry', public.finance_prepare_journal(
  current_date, 'manual', 'Cross-currency imbalance fixture', 'prepare currency test', null
)::text, true);
select public.finance_add_journal_line(current_setting('test.ledger_cross_currency_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 100, 0, 'USD debit', 'line');
select set_config('test.ledger_cross_currency_credit', public.finance_add_journal_line(
  current_setting('test.ledger_cross_currency_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'CAD', 0, 100, 'CAD credit', 'line'
)::text, true);
select set_config('test.ledger_cross_currency_failure', public.finance_submit_journal(
  current_setting('test.ledger_cross_currency_entry')::uuid, 'submit unbalanced entry'
)::text, true);
reset role;
select is((current_setting('test.ledger_cross_currency_failure')::jsonb->>'code'),
  'entry_unbalanced_by_currency', 'unbalanced currency-specific manual entry is rejected with a semantic result code');
select ok(exists(select 1 from finance.exceptions e
  where e.id = (current_setting('test.ledger_cross_currency_failure')::jsonb->>'exception_id')::uuid
    and e.event_id is null
    and e.details->>'reason_code' = 'entry_unbalanced_by_currency'
    and e.details->>'entry_id' = current_setting('test.ledger_cross_currency_entry')),
  'manual validation exception is durable and linked by strict journal UUID');
select ok(exists(select 1 from finance.audit_log a
  where a.entity_type = 'journal_entry'
    and a.entity_id = current_setting('test.ledger_cross_currency_entry')
    and a.action = 'journal.submit_failed'
    and a.new_values->>'exception_id' = current_setting('test.ledger_cross_currency_failure')::jsonb->>'exception_id'),
  'failed-submit audit retains the durable exception identifier');
select is((select status from finance.journal_entries
  where id = current_setting('test.ledger_cross_currency_entry')::uuid), 'draft',
  'expected validation failure leaves the entry editable as a draft');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.finance_remove_journal_line(current_setting('test.ledger_cross_currency_entry')::uuid,
  current_setting('test.ledger_cross_currency_credit')::uuid, 'replace wrong currency line');
reset role;
select ok(exists(select 1 from finance.audit_log a
  where a.entity_type = 'journal_entry'
    and a.entity_id = current_setting('test.ledger_cross_currency_entry')
    and a.action = 'journal_line.removed'
    and a.old_values->>'debit_minor' = '0'
    and a.old_values->>'credit_minor' = '100'
    and jsonb_typeof(a.old_values->'debit_minor') = 'string'
    and jsonb_typeof(a.old_values->'credit_minor') = 'string'),
  'removed-line audit preserves integer minor units as exact strings');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.finance_add_journal_line(current_setting('test.ledger_cross_currency_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'USD', 0, 100, 'USD credit', 'correct line');
select is((public.finance_submit_journal(current_setting('test.ledger_cross_currency_entry')::uuid,
  'submit corrected entry')->>'ok')::boolean, true,
  'draft can be corrected after a durable validation exception');

-- A submitted revision invalidates its earlier submission; approved entries cannot be revised.
select set_config('test.ledger_revision_entry', public.finance_prepare_journal(
  current_date, 'manual', 'Revision fixture', 'prepare revision test', null
)::text, true);
select public.finance_add_journal_line(current_setting('test.ledger_revision_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 40, 0, 'revision debit', 'line');
select public.finance_add_journal_line(current_setting('test.ledger_revision_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'USD', 0, 40, 'revision credit', 'line');
select public.finance_submit_journal(current_setting('test.ledger_revision_entry')::uuid, 'submit revision');
select is(public.finance_revise_journal(current_setting('test.ledger_revision_entry')::uuid,
  'withdraw and revise submission'), 4, 'preparer revision advances draft revision');
reset role;
select ok((select status = 'draft' and submitted_revision is null and approved_revision is null
  from finance.journal_entries where id = current_setting('test.ledger_revision_entry')::uuid),
  'revising a submitted draft clears its submission and approval references');
set local role authenticated;
select public.finance_submit_journal(current_setting('test.ledger_revision_entry')::uuid, 'resubmit revised draft');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_revision_entry')::uuid,
  'approve', 'approve revised submission')->>'status'), 'approved',
  'revised draft needs a fresh independent approval');
select is((public.finance_post_journal(current_setting('test.ledger_revision_entry')::uuid,
  current_date, 'post revised entry')->>'ok')::boolean, true,
  'revised approved journal posts');

-- Period close/reopen serializes with posting and requires explicit permission and reason.
select is((public.finance_review_journal(current_setting('test.ledger_cross_currency_entry')::uuid,
  'approve', 'approve corrected cross-currency entry')->>'status'), 'approved',
  'corrected entry is independently approved before close-period posting validation');
select public.finance_set_period_status(current_setting('test.ledger_period')::uuid, 'closing', 'begin local close test');
select public.finance_set_period_status(current_setting('test.ledger_period')::uuid, 'awaiting_approval', 'prepare local close test');
select public.finance_set_period_status(current_setting('test.ledger_period')::uuid, 'closed', 'close local test period');
select set_config('test.ledger_closed_post', public.finance_post_journal(
  current_setting('test.ledger_cross_currency_entry')::uuid, current_date, 'try closed posting'
)::text, true);
reset role;
select is(current_setting('test.ledger_closed_post')::jsonb->>'code', 'period_locked',
  'closed period returns a durable posting exception');
select is((select status from finance.journal_entries
  where id = current_setting('test.ledger_cross_currency_entry')::uuid), 'approved',
  'closed-period failure does not partially post the journal');
select ok(exists(select 1 from finance.exceptions e
  where e.id = (current_setting('test.ledger_closed_post')::jsonb->>'exception_id')::uuid
    and e.details->>'entry_id' = current_setting('test.ledger_cross_currency_entry')),
  'closed-period exception is visible and references its journal within this test transaction');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.finance_set_period_status(
  current_setting('test.ledger_period')::uuid, 'reopened', 'bookkeeper cannot reopen'
)$$, '42501', 'Finance permission required: period.reopen',
  'reopening a period requires its distinct permission');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select public.finance_set_period_status(current_setting('test.ledger_period')::uuid, 'reopened', 'reopen with documented reason');
select is((public.finance_post_journal(current_setting('test.ledger_cross_currency_entry')::uuid,
  current_date, 'post after authorized reopen')->>'ok')::boolean, true,
  'authorized reopened period accepts an approved entry');

-- Reversal is a new linked draft. The posted original is never rewritten.
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.ledger_reversal_entry', public.finance_reverse_entry(
  current_setting('test.ledger_manual_entry')::uuid, current_date, 'prepare exact reversal'
)::text, true);
reset role;
select is((select entry_type || ':' || status from finance.journal_entries
  where id = current_setting('test.ledger_reversal_entry')::uuid), 'reversing:draft',
  'reversal API creates a reversing draft');
select is((select reversal_of_entry_id::text from finance.journal_entries
  where id = current_setting('test.ledger_reversal_entry')::uuid), current_setting('test.ledger_manual_entry'),
  'reversal link is stored on the new entry');
select is((select reversal_of_entry_id from finance.journal_entries
  where id = current_setting('test.ledger_manual_entry')::uuid), null::uuid,
  'posted original receives no backlink mutation');
set local role authenticated;
select is(public.finance_reverse_entry(current_setting('test.ledger_manual_entry')::uuid,
  current_date, 'idempotent retry'), current_setting('test.ledger_reversal_entry')::uuid,
  'duplicate reversal request returns the existing linked draft');
reset role;
select set_config('test.ledger_reversal_line_1', (select id::text from finance.journal_lines
  where entry_id = current_setting('test.ledger_reversal_entry')::uuid and line_number = 1), true);
select set_config('test.ledger_reversal_line_2', (select id::text from finance.journal_lines
  where entry_id = current_setting('test.ledger_reversal_entry')::uuid and line_number = 2), true);
select ok(exists(select 1 from finance.journal_lines original
  join finance.journal_lines reversal on reversal.entry_id = current_setting('test.ledger_reversal_entry')::uuid
    and reversal.line_number = original.line_number
  where original.entry_id = current_setting('test.ledger_manual_entry')::uuid
    and reversal.debit_minor = original.credit_minor
    and reversal.credit_minor = original.debit_minor),
  'reversal lines use exact opposite integer amounts');
set local role authenticated;
select public.finance_remove_journal_line(current_setting('test.ledger_reversal_entry')::uuid,
  current_setting('test.ledger_reversal_line_1')::uuid, 'tamper full reversal line one');
select public.finance_remove_journal_line(current_setting('test.ledger_reversal_entry')::uuid,
  current_setting('test.ledger_reversal_line_2')::uuid, 'tamper full reversal line two');
select set_config('test.ledger_partial_reversal_debit', public.finance_add_journal_line(
  current_setting('test.ledger_reversal_entry')::uuid, current_setting('test.ledger_revenue')::uuid,
  'USD', 50, 0, 'partial reversal debit', 'tamper amount'
)::text, true);
select set_config('test.ledger_partial_reversal_credit', public.finance_add_journal_line(
  current_setting('test.ledger_reversal_entry')::uuid, current_setting('test.ledger_cash')::uuid,
  'USD', 0, 50, 'partial reversal credit', 'tamper amount'
)::text, true);
select set_config('test.ledger_partial_reversal_failure', public.finance_submit_journal(
  current_setting('test.ledger_reversal_entry')::uuid, 'attempt partial reversal'
)::text, true);
select is(current_setting('test.ledger_partial_reversal_failure')::jsonb->>'code', 'reversal_not_full',
  'a balanced partial reversal is rejected by database validation');
select public.finance_remove_journal_line(current_setting('test.ledger_reversal_entry')::uuid,
  current_setting('test.ledger_partial_reversal_debit')::uuid, 'restore full reversal debit');
select public.finance_remove_journal_line(current_setting('test.ledger_reversal_entry')::uuid,
  current_setting('test.ledger_partial_reversal_credit')::uuid, 'restore full reversal credit');
select public.finance_add_journal_line(current_setting('test.ledger_reversal_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 0, 100, 'reversal cash credit', 'restore full amount');
select public.finance_add_journal_line(current_setting('test.ledger_reversal_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'USD', 100, 0, 'reversal revenue debit', 'restore full amount');
select is((public.finance_submit_journal(current_setting('test.ledger_reversal_entry')::uuid,
  'submit reversal draft')->>'ok')::boolean, true, 'reversal requires normal submission');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_reversal_entry')::uuid,
  'approve', 'independent reversal approval')->>'status'), 'approved',
  'reversal receives independent approval');
select is((public.finance_post_journal(current_setting('test.ledger_reversal_entry')::uuid,
  current_date, 'post reversal')->>'ok')::boolean, true,
  'approved reversal posts without changing the original');
reset role;
select is((select status from finance.journal_entries
  where id = current_setting('test.ledger_manual_entry')::uuid), 'posted',
  'original remains posted after reversal');
select ok((select status = 'posted' and reversal_of_entry_id = current_setting('test.ledger_manual_entry')::uuid
  from finance.journal_entries where id = current_setting('test.ledger_reversal_entry')::uuid),
  'new reversing entry remains permanently linked to the original');

-- A correction is also a separate submitted/approved entry and links to its posted source.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.ledger_correction_entry', public.finance_prepare_journal(
  current_date, 'correction', 'Correction fixture', 'prepare linked correction',
  current_setting('test.ledger_manual_entry')::uuid
)::text, true);
reset role;
select is((select correction_of_entry_id::text from finance.journal_entries
  where id = current_setting('test.ledger_correction_entry')::uuid), current_setting('test.ledger_manual_entry'),
  'correction links from the new entry to its posted original');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.finance_add_journal_line(current_setting('test.ledger_correction_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 5, 0, 'correction debit', 'line');
select public.finance_add_journal_line(current_setting('test.ledger_correction_entry')::uuid,
  current_setting('test.ledger_returns')::uuid, 'USD', 0, 5, 'correction credit', 'line');
select public.finance_submit_journal(current_setting('test.ledger_correction_entry')::uuid, 'submit correction');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_correction_entry')::uuid,
  'approve', 'independent correction approval')->>'status'), 'approved',
  'correction follows independent review separately from original');
select is((public.finance_post_journal(current_setting('test.ledger_correction_entry')::uuid,
  current_date, 'post correction')->>'ok')::boolean, true, 'approved correction posts as a new entry');

-- Direct SQL attempts cannot change, delete, or truncate posted history.
reset role;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;
select throws_ok($$update finance.journal_entries set description = 'rewritten'
  where id = current_setting('test.ledger_manual_entry')::uuid$$,
  '55000', 'Posted journal entries are immutable', 'posted header update is blocked by a database trigger');
select throws_ok($$delete from finance.journal_entries
  where id = current_setting('test.ledger_manual_entry')::uuid$$,
  '55000', 'Journal history is retained; entries cannot be deleted', 'posted header deletion is blocked');
select throws_ok($$update finance.journal_lines set debit_minor = debit_minor + 1
  where id = current_setting('test.ledger_original_debit_line')::uuid$$,
  '55000', 'Posted journal lines are immutable', 'posted line update is blocked by a database trigger');
select throws_ok($$delete from finance.journal_lines
  where id = current_setting('test.ledger_original_credit_line')::uuid$$,
  '55000', 'Posted journal lines are immutable', 'posted line deletion is blocked');
select throws_ok($$truncate finance.journal_lines$$, '55000',
  'Journal lines cannot be truncated', 'journal lines cannot be truncated');
select throws_ok($$truncate finance.journal_entries$$, null, null,
  'referential and trigger guards prevent journal header truncation');

-- Force the deferred database backstop against a privileged, deliberately unbalanced post.
select throws_ok($test$
do $body$
declare v_id uuid := gen_random_uuid(); v_cash finance.accounts%rowtype; v_rev finance.accounts%rowtype;
begin
  select * into v_cash from finance.accounts where id = current_setting('test.ledger_cash')::uuid;
  select * into v_rev from finance.accounts where id = current_setting('test.ledger_revenue')::uuid;
  insert into finance.journal_entries(id, entry_type, transaction_date, description, created_by, mutation_reason)
    values (v_id, 'manual', current_date, 'direct unbalanced constraint fixture',
      'c9000000-0000-4000-8000-000000000001', 'deferred trigger test');
  insert into finance.journal_lines(entry_id, line_number, account_id, account_version,
    account_number_snapshot, account_name_snapshot, account_type_snapshot, normal_balance_snapshot,
    currency, debit_minor, credit_minor)
  values
    (v_id, 1, v_cash.id, v_cash.account_version, v_cash.account_number, v_cash.name,
      v_cash.account_type, v_cash.normal_balance, 'USD', 100, 0),
    (v_id, 2, v_rev.id, v_rev.account_version, v_rev.account_number, v_rev.name,
      v_rev.account_type, v_rev.normal_balance, 'USD', 0, 90);
  update finance.journal_entries set status = 'submitted', submitted_by = created_by,
    submitted_at = clock_timestamp(), submitted_revision = revision where id = v_id;
  update finance.journal_entries set status = 'approved', approved_revision = revision,
    approval_method = 'independent_user', reviewed_by = 'c9000000-0000-4000-8000-000000000002',
    reviewed_at = clock_timestamp(), review_reason = 'synthetic privileged test' where id = v_id;
  update finance.journal_entries set status = 'posted', posting_date = current_date,
    period_id = current_setting('test.ledger_period')::uuid,
    posted_by = 'c9000000-0000-4000-8000-000000000002', posted_at = clock_timestamp()
  where id = v_id;
  set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;
end
$body$;
$test$, '23514', null, 'deferred database constraint rejects an unbalanced privileged journal post');

-- Exercise deferred posted-entry checks at the API commit boundary before changing account classification.
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check deferred;

-- An account edit invalidates approval snapshots; the preparer can withdraw and rebuild the unposted draft.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.ledger_stale_entry', public.finance_prepare_journal(
  current_date, 'manual', 'Stale account approval fixture', 'prepare before account edit', null
)::text, true);
select set_config('test.ledger_stale_debit_line', public.finance_add_journal_line(
  current_setting('test.ledger_stale_entry')::uuid, current_setting('test.ledger_cash')::uuid,
  'USD', 75, 0, 'stale debit snapshot', 'add stale debit'
)::text, true);
select public.finance_add_journal_line(current_setting('test.ledger_stale_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'USD', 0, 75, 'stale credit snapshot', 'add stale credit');
select is((public.finance_submit_journal(current_setting('test.ledger_stale_entry')::uuid,
  'submit before account edit')->>'ok')::boolean, true, 'stale-account fixture can be submitted before reclassification');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_stale_entry')::uuid,
  'approve', 'approve before account edit')->>'status'), 'approved',
  'stale-account fixture receives independent approval before account edit');
select is(public.finance_change_account(current_setting('test.ledger_cash')::uuid,
  '1010', 'Operating bank account renamed', 'asset', 'debit', null, null, true,
  'rename account while approved journal is pending'), 3,
  'account change advances its immutable classification version');
select set_config('test.ledger_stale_post_before_reapproval', public.finance_post_journal(
  current_setting('test.ledger_stale_entry')::uuid, current_date, 'try post after account change'
)::text, true);
select is(current_setting('test.ledger_stale_post_before_reapproval')::jsonb->>'code',
  'account_not_current_approved_active', 'account reclassification blocks a stale approved journal');
select is(public.finance_review_account(current_setting('test.ledger_cash')::uuid,
  'approve', 'approve renamed account'), 4, 'changed account requires a new approval version');
select set_config('test.ledger_stale_post_after_reapproval', public.finance_post_journal(
  current_setting('test.ledger_stale_entry')::uuid, current_date, 'retry stale account snapshot'
)::text, true);
select is(current_setting('test.ledger_stale_post_after_reapproval')::jsonb->>'code',
  'account_not_current_approved_active', 'account reapproval does not silently refresh old journal snapshots');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.finance_revise_journal(current_setting('test.ledger_stale_entry')::uuid,
  'withdraw approval invalidated by account change'), 4,
  'creator can withdraw an unposted approved journal into a new draft revision');
select set_config('test.ledger_current_debit_line', current_setting('test.ledger_stale_debit_line'), true);
reset role;
select is((select account_name_snapshot || ':' || account_version::text
  from finance.journal_lines where id = current_setting('test.ledger_current_debit_line')::uuid),
  'Operating bank account renamed:4',
  'revision refreshes the existing line snapshot without replacing its line');
set local role authenticated;
select is((public.finance_submit_journal(current_setting('test.ledger_stale_entry')::uuid,
  'resubmit current account snapshots')->>'ok')::boolean, true,
  'rebuilt journal draft can be resubmitted');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_stale_entry')::uuid,
  'approve', 'independent approval after rebuild')->>'status'), 'approved',
  'rebuilt journal requires fresh independent approval');
select is((public.finance_post_journal(current_setting('test.ledger_stale_entry')::uuid,
  current_date, 'post rebuilt account snapshot')->>'ok')::boolean, true,
  'rebuilt and independently approved journal posts successfully');
reset role;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;
select ok(exists(select 1 from finance.audit_log a
  where a.action = 'account.changed' and a.entity_type = 'account'
    and a.entity_id = current_setting('test.ledger_cash')
    and a.old_values->>'account_version' = '2' and a.new_values->>'account_version' = '3'),
  'account change audit preserves distinct before and after versions');
select ok(exists(select 1 from finance.audit_log a
  where a.action = 'account.approve' and a.entity_type = 'account'
    and a.entity_id = current_setting('test.ledger_cash')
    and a.old_values->>'account_version' = '3' and a.new_values->>'account_version' = '4'),
  'account reapproval audit preserves distinct before and after versions');
select ok(exists(select 1 from finance.audit_log a
  where a.action = 'journal.revised' and a.entity_id = current_setting('test.ledger_stale_entry')
    and a.old_values->>'status' = 'approved' and a.old_values->>'approved_revision' = '3'
    and a.new_values->>'invalidated_approval_revision' = '3'),
  'revision audit retains the invalidated approval provenance');
select ok(exists(select 1 from finance.account_history h
  where h.account_id = current_setting('test.ledger_cash')::uuid and h.account_version = 2
    and h.name = 'Operating bank account' and h.approval_status = 'approved')
  and exists(select 1 from finance.account_history h
  where h.account_id = current_setting('test.ledger_cash')::uuid and h.account_version = 3
    and h.name = 'Operating bank account renamed' and h.approval_status = 'proposed')
  and exists(select 1 from finance.account_history h
  where h.account_id = current_setting('test.ledger_cash')::uuid and h.account_version = 4
    and h.name = 'Operating bank account renamed' and h.approval_status = 'approved'),
  'account history preserves pre-edit, proposed, and reapproved classifications');
select is((select account_name_snapshot || ':' || account_version::text
  from finance.journal_lines where id = current_setting('test.ledger_original_debit_line')::uuid),
  'Operating bank account:2', 'posted journal snapshot is not reclassified by later account edits');
select is((select account_name_snapshot || ':' || account_version::text
  from finance.journal_lines where id = current_setting('test.ledger_current_debit_line')::uuid),
  'Operating bank account renamed:4', 'posted revision retains the approved account snapshot');

-- A full automatic reversal keeps its immutable source references while refreshing account snapshots.
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select public.finance_record_event(pg_temp.finance_ledger_event_payload(
  'ledger-auto-reversal-200-lines', 'membership.paid',
  (current_date::timestamp + interval '14 hours') at time zone 'UTC',
  'policy-test-v1', 'comp-test-v1',
  (select jsonb_agg(jsonb_build_object(
    'allocation_type', 'platform_revenue', 'amount_minor', '1',
    'source_reference', 'reversal-bulk-' || lpad(i::text, 3, '0')
  ) order by i) from generate_series(1, 100) as g(i))
));
reset role;
select set_config('test.ledger_bulk_reversal_event',
  (select id::text from finance.source_events where event_key = 'ledger-auto-reversal-200-lines'), true);
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check deferred;
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.ledger_bulk_reversal_result', public.finance_post_event(
  current_setting('test.ledger_bulk_reversal_event')::uuid, current_date
)::text, true);
select is((current_setting('test.ledger_bulk_reversal_result')::jsonb->>'ok')::boolean, true,
  '100-allocation source posts as a 200-line automatic journal');
reset role;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check deferred;
select set_config('test.ledger_auto_reversal_original',
  (current_setting('test.ledger_bulk_reversal_result')::jsonb->>'entry_id'), true);
select set_config('test.ledger_auto_reversal_original_debit', (
  select l.id::text from finance.journal_lines l
  where l.entry_id = current_setting('test.ledger_auto_reversal_original')::uuid
    and l.debit_minor > 0 order by l.line_number limit 1
), true);
select set_config('test.ledger_auto_reversal_original_credit', (
  select l.id::text from finance.journal_lines l
  where l.entry_id = current_setting('test.ledger_auto_reversal_original')::uuid
    and l.credit_minor > 0 order by l.line_number limit 1
), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.finance_revise_journal(
  current_setting('test.ledger_auto_reversal_original')::uuid, 'attempt to revise automatic source'
)$$, '55000', 'Automatic journal entries cannot be revised through the human journal API',
  'automatic original entries cannot be revised through the human API');
select set_config('test.ledger_auto_reversal_entry', public.finance_reverse_entry(
  current_setting('test.ledger_auto_reversal_original')::uuid, current_date,
  'create reversal before account reclassification'
)::text, true);
reset role;
select is((select entry_type || ':' || status from finance.journal_entries
  where id = current_setting('test.ledger_auto_reversal_entry')::uuid), 'reversing:draft',
  'automatic source can create a full linked reversal draft');
select is((select count(*)::integer from finance.journal_lines
  where entry_id = current_setting('test.ledger_auto_reversal_original')::uuid), 200,
  'automatic reversal fixture has all 200 source-derived original lines');
select ok((select count(*) = 200 from finance.journal_lines
    where entry_id = current_setting('test.ledger_auto_reversal_entry')::uuid)
  and not exists (
    select 1 from finance.journal_lines r
    join finance.journal_lines o on o.entry_id = current_setting('test.ledger_auto_reversal_original')::uuid
      and o.line_number = r.line_number
    where r.entry_id = current_setting('test.ledger_auto_reversal_entry')::uuid
      and row(r.account_id, r.currency, r.debit_minor, r.credit_minor, r.line_number,
          r.allocation_id, r.allocation_type, r.mapping_id)
        is distinct from
          row(o.account_id, o.currency, o.credit_minor, o.debit_minor, o.line_number,
              o.allocation_id, o.allocation_type, o.mapping_id)
  ), 'all reversal lines preserve account IDs, opposite amounts, and allocation/mapping references');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.finance_change_account(current_setting('test.ledger_clearing')::uuid,
  '1030', 'Clearing account reclassified for reversal recovery', 'asset', 'debit', null, null, true,
  'reclassify mapped account after reversal draft'), 3,
  'account reclassification advances the mapped account version');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.finance_revise_journal(
  current_setting('test.ledger_auto_reversal_entry')::uuid, 'retry before CPA account approval'
)$$, '23514', 'Reversing journal line accounts must be approved and active before refreshing snapshots',
  'snapshot refresh waits until the account is approved and active');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.finance_review_account(current_setting('test.ledger_clearing')::uuid,
  'approve', 'approve reclassified clearing account'), 4,
  'CPA approval activates the new clearing account version');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.finance_revise_journal(current_setting('test.ledger_auto_reversal_entry')::uuid,
  'refresh reversal draft account snapshots'), 2,
  'creator revises the reversal draft after account approval');
reset role;
select is((select account_name_snapshot || ':' || account_version::text
  from finance.journal_lines
  where entry_id = current_setting('test.ledger_auto_reversal_entry')::uuid
    and account_id = current_setting('test.ledger_clearing')::uuid
  order by line_number limit 1),
  'Clearing account reclassified for reversal recovery:4',
  'reversal revision refreshes only the changed account snapshot');
select is((select count(*)::integer from finance.audit_log a
  where a.action = 'journal.revision_line_snapshot'
    and a.entity_id = current_setting('test.ledger_auto_reversal_entry')),
  200, 'revision keeps complete account before/after evidence in a separate row for every line');
select ok(not exists(select 1 from finance.audit_log a
  where a.action = 'journal.revision_line_snapshot'
    and a.entity_id = current_setting('test.ledger_auto_reversal_entry')
    and (octet_length(a.old_values::text) >= 8192 or octet_length(a.new_values::text) >= 8192)),
  'each per-line audit payload stays below the audit size limit');
select is((select count(*)::integer from finance.audit_log a
  where a.action = 'journal.revision_line_snapshot'
    and a.entity_id = current_setting('test.ledger_auto_reversal_entry')
    and a.old_values->>'account_id' = current_setting('test.ledger_clearing')
    and a.old_values->'account_snapshot'->>'account_version' = '2'
    and a.new_values->'account_snapshot'->>'account_version' = '4'
    and a.new_values->>'snapshot_action' = 'refreshed'),
  100, 'audit preserves all 100 old and refreshed clearing-account snapshots');
select ok(exists(select 1 from finance.audit_log a
  where a.action = 'journal.revised'
    and a.entity_id = current_setting('test.ledger_auto_reversal_entry')
    and a.new_values->>'account_snapshot_line_count' = '200'
    and a.new_values->>'account_snapshots_refreshed_count' = '200'
    and a.new_values->>'account_snapshots_changed_count' = '100'
    and a.new_values->>'account_snapshots_preserved_unavailable_count' = '0'
    and a.new_values->>'account_snapshots_before_sha256' ~ '^[0-9a-f]{64}$'
    and a.new_values->>'account_snapshots_after_sha256' ~ '^[0-9a-f]{64}$'),
  'revision summary stores bounded counts and digests for complete snapshots');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((public.finance_submit_journal(current_setting('test.ledger_auto_reversal_entry')::uuid,
  'submit refreshed automatic reversal')->>'ok')::boolean, true,
  'refreshed automatic reversal draft can be submitted');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_auto_reversal_entry')::uuid,
  'approve', 'independent approval for refreshed reversal')->>'status'), 'approved',
  'refreshed reversal receives independent approval');
select is((public.finance_post_journal(current_setting('test.ledger_auto_reversal_entry')::uuid,
  current_date, 'post refreshed full reversal')->>'ok')::boolean, true,
  'refreshed full reversal posts after independent approval');
reset role;
select is((select status from finance.journal_entries
  where id = current_setting('test.ledger_auto_reversal_original')::uuid), 'posted',
  'automatic original remains posted and unchanged after the reversal');
select ok(exists(select 1 from finance.journal_entries r
  where r.id = current_setting('test.ledger_auto_reversal_entry')::uuid
    and r.status = 'posted'
    and r.reversal_of_entry_id = current_setting('test.ledger_auto_reversal_original')::uuid)
  and (select reversal_of_entry_id is null from finance.journal_entries
    where id = current_setting('test.ledger_auto_reversal_original')::uuid)
  and (select count(*) = 200 from finance.journal_lines
    where entry_id = current_setting('test.ledger_auto_reversal_original')::uuid)
  and (select count(*) = 100 from finance.journal_lines l
    where l.entry_id = current_setting('test.ledger_auto_reversal_entry')::uuid
      and l.account_id = current_setting('test.ledger_clearing')::uuid
      and l.account_version = 4
      and l.mapping_id is not null and l.allocation_id is not null),
  'new posted reversal retains all links and refreshed snapshots without changing original header');
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;

-- An approved human adjusting entry can be withdrawn with unavailable account evidence preserved.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.ledger_adjusting_entry', public.finance_prepare_journal(
  current_date, 'adjusting', 'Adjusting account recovery fixture',
  'prepare adjusting entry before account deactivation', null
)::text, true);
select set_config('test.ledger_adjusting_return_line', public.finance_add_journal_line(
  current_setting('test.ledger_adjusting_entry')::uuid,
  current_setting('test.ledger_returns')::uuid, 'USD', 16, 0,
  'adjustment debit on returns account', 'add adjusting debit'
)::text, true);
select public.finance_add_journal_line(current_setting('test.ledger_adjusting_entry')::uuid,
  current_setting('test.ledger_revenue')::uuid, 'USD', 0, 16,
  'adjustment credit', 'add adjusting credit');
select is((public.finance_submit_journal(current_setting('test.ledger_adjusting_entry')::uuid,
  'submit adjusting account recovery fixture')->>'ok')::boolean, true,
  'adjusting fixture submits before the account becomes unavailable');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_adjusting_entry')::uuid,
  'approve', 'independent adjusting fixture approval')->>'status'), 'approved',
  'adjusting fixture receives independent approval');
select is(public.finance_change_account(current_setting('test.ledger_returns')::uuid,
  '4100', 'Returns account retired for recovery', 'contra_revenue', 'credit', null, null, false,
  'deactivate account referenced by approved adjusting entry'), 3,
  'account deactivation advances its classification version');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.ledger_adjusting_stale_post', public.finance_post_journal(
  current_setting('test.ledger_adjusting_entry')::uuid, current_date,
  'attempt stale adjusting post after account deactivation'
)::text, true);
select is(current_setting('test.ledger_adjusting_stale_post')::jsonb->>'code',
  'account_not_current_approved_active',
  'deactivation blocks posting the previously approved adjusting revision');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.finance_revise_journal(current_setting('test.ledger_adjusting_entry')::uuid,
  'withdraw adjusting revision with unavailable account'), 4,
  'creator can withdraw an approved adjusting journal while its account is unavailable');
reset role;
select is((select account_name_snapshot || ':' || account_version::text
  from finance.journal_lines where id = current_setting('test.ledger_adjusting_return_line')::uuid),
  'Sales returns and allowances, contra-revenue:2',
  'withdrawal preserves the unavailable line’s original classification');
select ok(exists(select 1 from finance.audit_log a
  where a.action = 'journal.revision_line_snapshot'
    and a.entity_id = current_setting('test.ledger_adjusting_entry')
    and a.old_values->>'line_id' = current_setting('test.ledger_adjusting_return_line')
    and a.old_values->'account_snapshot'->>'account_version' = '2'
    and a.new_values->'account_snapshot'->>'account_version' = '2'
    and a.new_values->>'snapshot_action' = 'preserved_unavailable')
  and exists(select 1 from finance.audit_log a
    where a.action = 'journal.revised'
      and a.entity_id = current_setting('test.ledger_adjusting_entry')
      and a.new_values->>'account_snapshots_preserved_unavailable_count' = '1'),
  'adjusting revision audit records preserved account evidence and its summary count');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.finance_remove_journal_line(current_setting('test.ledger_adjusting_entry')::uuid,
  current_setting('test.ledger_adjusting_return_line')::uuid,
  'remove unavailable account from adjusting draft');
select public.finance_add_journal_line(current_setting('test.ledger_adjusting_entry')::uuid,
  current_setting('test.ledger_cash')::uuid, 'USD', 16, 0,
  'replacement active account debit', 'replace unavailable account');
select is((public.finance_submit_journal(current_setting('test.ledger_adjusting_entry')::uuid,
  'resubmit rebuilt adjusting fixture')->>'ok')::boolean, true,
  'adjusting entry can be rebuilt with an active approved account');
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.finance_review_journal(current_setting('test.ledger_adjusting_entry')::uuid,
  'approve', 'independent approval after adjusting rebuild')->>'status'), 'approved',
  'rebuilt adjusting entry receives independent approval');
select is((public.finance_post_journal(current_setting('test.ledger_adjusting_entry')::uuid,
  current_date, 'post rebuilt adjusting entry')->>'ok')::boolean, true,
  'rebuilt adjusting entry posts successfully');
reset role;
select ok((select status = 'posted' from finance.journal_entries
  where id = current_setting('test.ledger_adjusting_entry')::uuid)
  and exists(select 1 from finance.journal_lines l
    where l.entry_id = current_setting('test.ledger_adjusting_entry')::uuid
      and l.account_id = current_setting('test.ledger_cash')::uuid
      and l.account_version = 4 and l.debit_minor = 16)
  and not exists(select 1 from finance.journal_lines l
    where l.entry_id = current_setting('test.ledger_adjusting_entry')::uuid
      and l.account_id = current_setting('test.ledger_returns')::uuid),
  'rebuilt adjusting entry posts only with its active-account replacement line');
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;

-- Administrative profile status alone grants nothing; service_role cannot prepare a human journal.
set local request.jwt.claims = '{"sub":"c9000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$select public.finance_prepare_journal(current_date,'manual','Admin','reason',null)$$,
  '42501', 'Finance permission required: journal.prepare',
  'application Admin role does not grant finance authority');
reset role;
set local role service_role;
select throws_ok($$select public.finance_prepare_journal(current_date,'manual','Service','reason',null)$$,
  '42501', null, 'service_role cannot prepare human journal entries');
reset role;

-- Deferred checks also validate every successful posted manual entry before this suite rolls back.
set constraints finance.finance_posted_entry_header_check, finance.finance_posted_entry_lines_check immediate;
select * from finish();
rollback;
