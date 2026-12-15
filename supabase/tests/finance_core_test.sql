-- Finance Phase 2 core (fresh synthetic Docker clone only).
begin;
set local search_path = public, extensions;
grant usage on schema extensions to authenticated, service_role;
select no_plan();

-- The migration seeds finance roles and permission policy, never user grants.
select is((select count(*)::integer from finance.roles), 9, 'all nine §28 finance roles are seeded');
select is((select count(*)::integer from finance.user_roles), 0, 'migration creates no user-role grants');
select ok(exists (select 1 from finance.role_permissions where role_key = 'owner_super_admin'
    and permission_key = 'roles.manage' and is_allowed)
  and exists (select 1 from finance.role_permissions where role_key = 'controller'
    and permission_key = 'journal.post' and is_allowed)
  and exists (select 1 from finance.role_permissions where role_key = 'bookkeeper'
    and permission_key = 'journal.prepare' and is_allowed)
  and not exists (select 1 from finance.role_permissions where role_key = 'bookkeeper'
    and permission_key = 'journal.post' and is_allowed)
  and exists (select 1 from finance.permissions where permission_key = 'period.configure'),
  'seeded permission matrix separates preparation and posting and includes period configuration');
select ok(not has_schema_privilege('anon', 'finance', 'usage')
  and not has_schema_privilege('authenticated', 'finance', 'usage')
  and not has_schema_privilege('service_role', 'finance', 'usage'),
  'anon, authenticated, and service_role cannot use the private finance schema');
select ok(not has_table_privilege('anon', 'finance.transactions', 'select')
  and not has_table_privilege('authenticated', 'finance.transactions', 'select')
  and not has_table_privilege('service_role', 'finance.transactions', 'select')
  and not has_table_privilege('service_role', 'finance.transactions', 'insert'),
  'application roles cannot directly read or mutate finance tables');
select ok(not has_sequence_privilege('service_role', 'finance.transaction_number_seq', 'usage')
  and not has_sequence_privilege('authenticated', 'finance.transaction_number_seq', 'update'),
  'application roles cannot directly use or alter the GX-number sequence');
select ok(not has_function_privilege('anon', 'public.finance_record_event(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.finance_record_event(jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.finance_record_event(jsonb)', 'execute'),
  'only service_role can execute the ingestion RPC');
select ok(has_function_privilege('authenticated', 'public.finance_admin_grant_role(uuid,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_admin_grant_role(uuid,text,text)', 'execute')
  and not has_function_privilege('service_role', 'public.finance_admin_grant_role(uuid,text,text)', 'execute'),
  'role administration RPC is callable only by authenticated users and checks finance permission internally');
select ok(not has_function_privilege('authenticated', 'finance.append_audit(text,text,text,jsonb,jsonb,text)', 'execute')
  and not has_function_privilege('authenticated', 'private.finance_has_permission(text)', 'execute')
  and not has_function_privilege('authenticated', 'private.finance_bootstrap_first_owner(uuid,text)', 'execute'),
  'internal permission, audit, and bootstrap helpers are not application-callable');
select ok(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'finance' and c.relkind in ('r','p') and not c.relrowsecurity
), 'RLS is enabled on every finance base table');

insert into auth.users (id, email, raw_user_meta_data) values
  ('f1000000-0000-4000-8000-000000000001', 'finance-owner@example.test', '{"display_name":"Finance Owner"}'),
  ('f1000000-0000-4000-8000-000000000002', 'finance-ar@example.test', '{"display_name":"Finance AR"}'),
  ('f1000000-0000-4000-8000-000000000003', 'finance-app-admin@example.test', '{"display_name":"Application Admin"}'),
  ('f1000000-0000-4000-8000-000000000004', 'finance-owner-two@example.test', '{"display_name":"Finance Owner Two"}'),
  ('f1000000-0000-4000-8000-000000000005', 'finance-deleted@example.test', '{"display_name":"Deleted Finance User"}');
update public.profiles set role = 'admin' where id = 'f1000000-0000-4000-8000-000000000003';

-- An application Admin has no finance authority without an explicit finance role.
select set_config('request.jwt.claim.sub', 'f1000000-0000-4000-8000-000000000003', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is(private.finance_has_permission('ledger.read'), false,
  'application admin status alone grants no finance permission');
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000003","role":"service_role"}', true);
select is(private.finance_has_permission('ledger.read'), false,
  'service-role JWTs are rejected by permission checks');
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select is(private.finance_has_permission('ledger.read'), false,
  'authenticated claims without auth.uid are denied');

-- Owner bootstrap helper is operator-only, atomic, and requires a real profile.
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '{}', true);
select set_config('test.bootstrap_id', private.finance_bootstrap_first_owner(
  'f1000000-0000-4000-8000-000000000001', 'Synthetic first-owner bootstrap')::text, true);
select is((select action from finance.user_roles where id = current_setting('test.bootstrap_id')::uuid),
  'grant', 'operator bootstrap writes the first Owner grant as immutable history');
select ok(exists (select 1 from finance.audit_log where entity_type = 'user_role'
  and entity_id = current_setting('test.bootstrap_id')),
  'owner bootstrap grant is written to the audit chain');
select throws_ok($$select private.finance_bootstrap_first_owner(
  'f1000000-0000-4000-8000-000000000001', 'duplicate bootstrap')$$,
  '23514', 'A finance owner is already active', 'bootstrap refuses a second initial owner');

-- Authenticated role RPCs derive the actor from auth.uid(), reject self-elevation,
-- serialize all role/permission changes, and audit every grant/revoke/config edit.
select set_config('request.jwt.claim.sub', 'f1000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(private.finance_has_permission('roles.manage'), true, 'bootstrapped Owner has seeded roles.manage permission');
select set_config('finance.actor_id', 'f1000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select is(public.finance_admin_set_role_permission('accounts_receivable_specialist', 'transactions.read', false,
  'Temporary synthetic permission test'), true, 'Owner can change another role permission with a reason');
select is(public.finance_admin_set_role_permission('accounts_receivable_specialist', 'transactions.read', true,
  'Restore synthetic permission test'), true, 'role permission can be restored');
select throws_ok($$select public.finance_admin_set_role_permission(
  'owner_super_admin', 'ledger.read', false, 'self permission change')$$,
  '42501', 'Cannot change permissions for a role currently held by the acting user',
  'an actor cannot change permissions for a role they hold');
select throws_ok($$select public.finance_admin_grant_role(
  'f1000000-0000-4000-8000-000000000001', 'auditor', 'self grant')$$,
  '42501', 'Cannot grant a finance role to the acting user', 'an actor cannot grant a finance role to themself');
select set_config('test.ar_grant', public.finance_admin_grant_role(
  'f1000000-0000-4000-8000-000000000002', 'accounts_receivable_specialist', 'Authorized synthetic AR grant')::text, true);
select set_config('test.ar_revoke', public.finance_admin_revoke_role(
  'f1000000-0000-4000-8000-000000000002', 'accounts_receivable_specialist', 'Synthetic AR role history revoke')::text, true);
select set_config('test.ar_regrant', public.finance_admin_grant_role(
  'f1000000-0000-4000-8000-000000000002', 'accounts_receivable_specialist', 'Synthetic AR role history regrant')::text, true);
select set_config('test.owner_two_grant', public.finance_admin_grant_role(
  'f1000000-0000-4000-8000-000000000004', 'owner_super_admin', 'Authorized synthetic second owner')::text, true);
select throws_ok($$select public.finance_admin_revoke_role(
  'f1000000-0000-4000-8000-000000000001', 'owner_super_admin', 'self revoke')$$,
  '42501', 'Cannot revoke a finance role from the acting user', 'an actor cannot revoke their own finance role');
select set_config('test.owner_two_revoke', public.finance_admin_revoke_role(
  'f1000000-0000-4000-8000-000000000004', 'owner_super_admin', 'Synthetic last-owner guard check')::text, true);
reset role;
select ok((select actor_id = 'f1000000-0000-4000-8000-000000000001'::uuid
  from finance.user_roles where id = current_setting('test.ar_grant')::uuid),
  'role grant actor is the JWT auth.uid despite a forged custom finance.actor_id GUC');
select set_config('request.jwt.claim.sub', 'f1000000-0000-4000-8000-000000000004', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select throws_ok($$select public.finance_admin_revoke_role(
  'f1000000-0000-4000-8000-000000000001', 'owner_super_admin', 'last owner revoke')$$,
  '42501', 'Finance role administration permission required',
  'a revoked second Owner cannot use stale auth to remove the remaining Owner');
select set_config('request.jwt.claim.sub', 'f1000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select is(public.finance_admin_set_role_permission('financial_administrator', 'roles.manage', true,
  'Synthetic last-owner protection test'), true, 'Owner can configure a delegated test role permission');
select set_config('test.finance_admin_grant', public.finance_admin_grant_role(
  'f1000000-0000-4000-8000-000000000002', 'financial_administrator', 'Synthetic delegated role grant')::text, true);
reset role;
select set_config('request.jwt.claim.sub', 'f1000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.finance_admin_revoke_role(
  'f1000000-0000-4000-8000-000000000001', 'owner_super_admin', 'attempt last-owner removal')$$,
  '23514', 'The last active finance owner cannot be revoked',
  'the last active Owner cannot be removed by a delegated role administrator');
reset role;
select set_config('request.jwt.claim.sub', 'f1000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$select public.finance_admin_revoke_role(
  'f1000000-0000-4000-8000-000000000002', 'financial_administrator', 'Restore synthetic role setup')$$,
  'test role with delegated roles.manage can be revoked by Owner');
reset role;
select ok((select count(*) = 3 from finance.user_roles
  where user_id = 'f1000000-0000-4000-8000-000000000002'
    and role_key = 'accounts_receivable_specialist'),
  'role grant history records grant, revoke, and regrant transitions');
select is((select count(*) from finance.audit_log where entity_type = 'role_permission'),
  3::bigint, 'permission changes are audited');
select ok(exists (select 1 from finance.audit_log where entity_type = 'user_role'
  and entity_id = current_setting('test.ar_grant')),
  'role grant has an append-only audit entry');

-- Preserve deleted-user role history while removing the deleted identity from
-- active permissions so a still-valid short-lived JWT cannot access finance.
select set_config('request.jwt.claim.sub', 'f1000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select set_config('test.deleted_grant', public.finance_admin_grant_role(
  'f1000000-0000-4000-8000-000000000005', 'auditor', 'Synthetic deletion-preservation grant')::text, true);
reset role;
delete from auth.users where id = 'f1000000-0000-4000-8000-000000000005';
select set_config('request.jwt.claim.sub', 'f1000000-0000-4000-8000-000000000005', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
select is(private.finance_has_permission('audit.read'), false,
  'deleted profile cannot use a still-valid stale JWT for finance');
select is((select count(*) from finance.user_roles where user_id = 'f1000000-0000-4000-8000-000000000005'),
  1::bigint, 'role grant history survives auth user and profile deletion');

-- Exercise the deferred database invariant independently of the ingestion RPC.
create function pg_temp.finance_test_allocation_balance(p_gross bigint, p_allocation bigint, p_suffix text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_event_id uuid;
  v_transaction_id text;
begin
  insert into finance.source_events (
    event_key, event_type, schema_version, occurred_at, source_provider,
    source_account_id, source_livemode, source_record_kind, source_record_id, payload_hash
  ) values (
    'constraint-' || p_suffix, 'test.balance', 1, '2026-12-10T10:00:00Z', 'test',
    'acct_test', false, 'test', p_suffix,
    extensions.digest(convert_to(p_suffix, 'UTF8'), 'sha256')
  ) returning id into v_event_id;
  insert into finance.transactions (
    source_event_id, occurred_at, currency_code, gross_amount_minor,
    fee_basis, processing_fee_minor
  ) values (
    v_event_id, '2026-12-10T10:00:00Z', 'USD', p_gross, 'unknown', null
  ) returning transaction_id into v_transaction_id;
  if p_allocation is not null then
    insert into finance.allocations (transaction_id, allocation_type, amount_minor)
    select t.id, 'platform_revenue', p_allocation
    from finance.transactions t where t.transaction_id = v_transaction_id;
  end if;
  set constraints all immediate;
  return v_transaction_id;
end;
$$;
select throws_ok($$select pg_temp.finance_test_allocation_balance(1000, null, 'missing')$$,
  '23514', 'Finance allocations must equal transaction gross amount',
  'a positive transaction without allocation fails at deferred constraint check');
select throws_ok($$select pg_temp.finance_test_allocation_balance(1000, 999, 'mismatch')$$,
  '23514', 'Finance allocations must equal transaction gross amount',
  'a nonmatching allocation total fails at deferred constraint check');
select lives_ok($$select pg_temp.finance_test_allocation_balance(1000, 1000, 'balanced')$$,
  'a positive transaction with an exact exclusive allocation passes');
select lives_ok($$select pg_temp.finance_test_allocation_balance(0, null, 'zero')$$,
  'zero-gross transaction permits no allocation rows');
set constraints all deferred;

-- Source identity, receipt aliases, UTC timestamp normalization, canonical
-- decimal-string hashing, and exact bigint preservation.
reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select set_config('test.event_primary', public.finance_record_event($json$
{
  "schema_version":1,"event_key":"receipt-key-A","event_type":"payment.succeeded",
  "occurred_at":"2026-12-10T10:00:00.000000Z",
  "source":{"provider":"test","account_id":"acct_test","livemode":false,
    "record_kind":"payment","record_id":"economic-1",
    "references":{"payment_intent_id":"pi_economic_1"}},
  "transaction":{"original_order_id":"order-1","invoice_id":"invoice-1",
    "payment_processor_transaction_id":"pi_economic_1","customer_account_id":"customer-1",
    "seller_account_id":"seller-1","currency_code":"USD",
    "gross_amount_minor":"9007199254740993","discount_amount_minor":"100",
    "tax_amount_minor":"1","shipping_amount_minor":"1",
    "processing_fee_minor":"5","fee_basis":"actual",
    "references":{"settlement_reference":"settle-1","bank_deposit_reference":"deposit-1"}},
  "allocations":[
    {"allocation_type":"platform_revenue","amount_minor":"9007199254740991"},
    {"allocation_type":"tax","amount_minor":"1"},
    {"allocation_type":"shipping","amount_minor":"1"}
  ]
}
$json$::jsonb)::text, true);
select set_config('test.event_alias', public.finance_record_event($json$
{
  "schema_version":1,"event_key":"receipt-key-A2","event_type":"payment.succeeded",
  "occurred_at":"2026-12-10T05:00:00.000000-05:00",
  "source":{"provider":"test","account_id":"acct_test","livemode":false,
    "record_kind":"payment","record_id":"economic-1",
    "references":{"payment_intent_id":"pi_economic_1"}},
  "transaction":{"original_order_id":"order-1","invoice_id":"invoice-1",
    "payment_processor_transaction_id":"pi_economic_1","customer_account_id":"customer-1",
    "seller_account_id":"seller-1","currency_code":"USD",
    "gross_amount_minor":"9007199254740993","discount_amount_minor":"100",
    "tax_amount_minor":"1","shipping_amount_minor":"1",
    "processing_fee_minor":"5","fee_basis":"actual",
    "references":{"settlement_reference":"settle-1","bank_deposit_reference":"deposit-1"}},
  "allocations":[
    {"allocation_type":"platform_revenue","amount_minor":"9007199254740991"},
    {"allocation_type":"tax","amount_minor":"1"},
    {"allocation_type":"shipping","amount_minor":"1"}
  ]
}
$json$::jsonb)::text, true);
select set_config('test.identity_content_conflict', public.finance_record_event($json$
{
  "schema_version":1,"event_key":"receipt-key-A3","event_type":"payment.succeeded",
  "occurred_at":"2026-12-10T10:00:00.000000Z",
  "source":{"provider":"test","account_id":"acct_test","livemode":false,
    "record_kind":"payment","record_id":"economic-1",
    "references":{"payment_intent_id":"pi_economic_1"}},
  "transaction":{"original_order_id":"order-1","invoice_id":"invoice-1",
    "payment_processor_transaction_id":"pi_economic_1","customer_account_id":"customer-1",
    "seller_account_id":"seller-1","currency_code":"USD",
    "gross_amount_minor":"9007199254740994","discount_amount_minor":"100",
    "tax_amount_minor":"1","shipping_amount_minor":"1",
    "processing_fee_minor":"5","fee_basis":"actual",
    "references":{"settlement_reference":"settle-1","bank_deposit_reference":"deposit-1"}},
  "allocations":[
    {"allocation_type":"platform_revenue","amount_minor":"9007199254740992"},
    {"allocation_type":"tax","amount_minor":"1"},
    {"allocation_type":"shipping","amount_minor":"1"}
  ]
}
$json$::jsonb)::text, true);
select set_config('test.key_reuse_conflict', public.finance_record_event($json$
{
  "schema_version":1,"event_key":"receipt-key-A2","event_type":"payment.succeeded",
  "occurred_at":"2026-12-10T10:00:00.000000Z",
  "source":{"provider":"test","account_id":"acct_test","livemode":false,
    "record_kind":"payment","record_id":"economic-2"},
  "transaction":{"original_order_id":"order-2","currency_code":"USD",
    "gross_amount_minor":"9007199254740993","fee_basis":"unknown"},
  "allocations":[{"allocation_type":"platform_revenue","amount_minor":"9007199254740993"}]
}
$json$::jsonb)::text, true);
select set_config('test.same_key_conflict', public.finance_record_event($json$
{
  "schema_version":1,"event_key":"receipt-key-A","event_type":"payment.succeeded",
  "occurred_at":"2026-12-10T10:00:00.000000Z",
  "source":{"provider":"test","account_id":"acct_test","livemode":false,
    "record_kind":"payment","record_id":"economic-1",
    "references":{"payment_intent_id":"pi_economic_1"}},
  "transaction":{"original_order_id":"order-1","invoice_id":"invoice-1",
    "payment_processor_transaction_id":"pi_economic_1","customer_account_id":"customer-1",
    "seller_account_id":"seller-1","currency_code":"USD",
    "gross_amount_minor":"9007199254740994","discount_amount_minor":"100",
    "tax_amount_minor":"1","shipping_amount_minor":"1",
    "processing_fee_minor":"5","fee_basis":"actual",
    "references":{"settlement_reference":"settle-1","bank_deposit_reference":"deposit-1"}},
  "allocations":[
    {"allocation_type":"platform_revenue","amount_minor":"9007199254740992"},
    {"allocation_type":"tax","amount_minor":"1"},
    {"allocation_type":"shipping","amount_minor":"1"}
  ]
}
$json$::jsonb)::text, true);

select set_config('test.event_fee_split', public.finance_record_event($json$
{
  "schema_version":1,"event_key":"receipt-fee-split","event_type":"payment.succeeded",
  "occurred_at":"2026-12-10T11:00:00Z",
  "source":{"provider":"test","account_id":"acct_test","livemode":false,
    "record_kind":"payment","record_id":"economic-fee-split"},
  "transaction":{"currency_code":"USD","gross_amount_minor":"1000",
    "discount_amount_minor":"200","tax_amount_minor":"50","shipping_amount_minor":"100",
    "processing_fee_minor":"25","fee_basis":"actual"},
  "allocations":[
    {"allocation_type":"platform_revenue","amount_minor":"825"},
    {"allocation_type":"tax","amount_minor":"50"},
    {"allocation_type":"shipping","amount_minor":"100"},
    {"allocation_type":"processing_fee","amount_minor":"25"}
  ]
}
$json$::jsonb)::text, true);
select set_config('test.event_zero', public.finance_record_event($json$
{
  "schema_version":1,"event_key":"receipt-zero","event_type":"payment.succeeded",
  "occurred_at":"2026-12-10T12:00:00Z",
  "source":{"provider":"test","account_id":"acct_test","livemode":false,
    "record_kind":"payment","record_id":"economic-zero"},
  "transaction":{"currency_code":"USD","gross_amount_minor":"0",
    "discount_amount_minor":"500","fee_basis":"unknown"},
  "allocations":[]
}
$json$::jsonb)::text, true);
select set_config('test.event_invalid', public.finance_record_event($json$
{
  "schema_version":1,"event_key":"receipt-invalid","event_type":"payment.succeeded",
  "occurred_at":"2026-12-10T13:00:00Z",
  "source":{"provider":"test","account_id":"acct_test","livemode":false,
    "record_kind":"payment","record_id":"economic-invalid"},
  "transaction":{"currency_code":"USD","gross_amount_minor":"42","fee_basis":"unknown"},
  "allocations":[{"allocation_type":"platform_revenue","amount_minor":"42"}],
  "access_token":"sk_test_SHOULD_NEVER_BE_STORED"
}
$json$::jsonb)::text, true);
select set_config('test.event_numeric_money', public.finance_record_event($json$
{
  "schema_version":1,"event_key":"receipt-numeric-money","event_type":"payment.succeeded",
  "occurred_at":"2026-12-10T13:30:00Z",
  "source":{"provider":"test","account_id":"acct_test","livemode":false,
    "record_kind":"payment","record_id":"economic-numeric-money"},
  "transaction":{"currency_code":"USD","gross_amount_minor":42,"fee_basis":"unknown"},
  "allocations":[{"allocation_type":"platform_revenue","amount_minor":"42"}]
}
$json$::jsonb)::text, true);
reset role;

select is(current_setting('test.event_primary')::jsonb->>'status', 'recorded', 'valid event is recorded');
select is(current_setting('test.event_alias')::jsonb->>'status', 'duplicate',
  'same source identity/content under another receipt key is idempotent');
select is(current_setting('test.event_primary')::jsonb->>'transaction_id',
  current_setting('test.event_alias')::jsonb->>'transaction_id',
  'duplicate alias returns the original permanent GX-number');
select is(current_setting('test.identity_content_conflict')::jsonb->>'status', 'conflict',
  'same source identity with changed canonical contents under a new key returns conflict');
select is((select outcome from finance.event_delivery_keys where event_key = 'receipt-key-A3'),
  'conflict', 'a conflicting natural-identity delivery key is durably bound');
select is(current_setting('test.key_reuse_conflict')::jsonb->>'status', 'conflict',
  'a receipt key remains bound after alias duplicate and cannot be reused for another economic event');
select is(current_setting('test.same_key_conflict')::jsonb->>'status', 'conflict',
  'same event key with changed canonical content returns conflict');
select is(current_setting('test.event_fee_split')::jsonb->>'status', 'recorded',
  'known fee may be an explicit allocation when split from the charged amount');
select is(current_setting('test.event_zero')::jsonb->>'status', 'recorded',
  '100-percent discount records zero charged gross with no allocations');
select is(current_setting('test.event_invalid')::jsonb->>'status', 'failed',
  'unknown or unsafe DTO fields fail without aborting the outer RPC');
select is(current_setting('test.event_numeric_money')::jsonb->>'status', 'failed',
  'JSON numeric money is rejected at the API boundary; exact decimal strings are required');
select is((select count(*) from finance.source_events where source_record_id = 'economic-1'),
  1::bigint, 'idempotent and conflicting deliveries preserve exactly one original source event');
select is((select count(*) from finance.transactions where original_order_id = 'order-1'),
  1::bigint, 'conflicting deliveries never create a second transaction');
select is((select count(*) from finance.event_delivery_keys where event_key = 'receipt-key-A2'),
  1::bigint, 'duplicate alias key binding is durably retained');
select is((select outcome from finance.event_delivery_keys where event_key = 'receipt-key-A2'),
  'duplicate', 'a later conflicting reuse cannot overwrite an existing receipt binding');
select is((select gross_amount_minor::text from finance.transactions
  where transaction_id = current_setting('test.event_primary')::jsonb->>'transaction_id'),
  '9007199254740993', 'signed-64-bit minor-unit value round-trips exactly as a decimal string');
select is((select status from finance.source_events where source_record_id = 'economic-1'),
  'allocated', 'core event capture stops at allocated and does not post');
select ok(not exists (select 1 from finance.exceptions
  where details::text like '%SHOULD_NEVER_BE_STORED%'),
  'durable event exceptions never include raw untrusted payload or credentials');
select ok(not exists (select 1 from finance.audit_log
  where old_values::text || new_values::text || coalesce(reason,'') like '%SHOULD_NEVER_BE_STORED%'),
  'durable event audit entries never include raw untrusted payload or credentials');
select ok(exists (select 1 from finance.exceptions
  where category = 'ingestion.conflict' and event_id = (current_setting('test.event_primary')::jsonb->>'event_id')::uuid),
  'same-key and natural-identity conflicts create durable linked exceptions');
select ok(exists (select 1 from finance.exceptions
  where id = (current_setting('test.event_invalid')::jsonb->>'exception_id')::uuid
    and category = 'ingestion.failed'),
  'invalid event returns a durable sanitized exception when the caller commits');
select ok(exists (select 1 from finance.exceptions
  where id = (current_setting('test.event_numeric_money')::jsonb->>'exception_id')::uuid
    and category = 'ingestion.failed'),
  'numeric-money rejection persists a safe exception outside the ingestion subtransaction');

-- Manual journal failures can link an entry without a source event and retain
-- only safe SQLSTATE/UUID/semantic reason metadata.
select set_config('test.manual_exception', finance.record_exception(
  'journal_post_failed', null,
  jsonb_build_object('reason_code','entry_not_approved','sqlstate','23514',
    'entry_id','f2000000-0000-4000-8000-000000000001','password','synthetic-secret')
)::text, true);
select ok((select details->>'reason_code' = 'entry_not_approved'
    and details->>'sqlstate' = '23514'
    and details->>'entry_id' = 'f2000000-0000-4000-8000-000000000001'
    and not (details ? 'password')
  from finance.exceptions where id = current_setting('test.manual_exception')::uuid),
  'exception helper preserves safe journal failure cause/link while stripping unapproved details');

-- Permission-gated bounded reads: AR has transactions.read but not ledger.read.
select set_config('request.jwt.claim.sub', 'f1000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is(private.finance_has_permission('transactions.read'), true, 'AR role has transaction-read permission');
select is(private.finance_has_permission('ledger.read'), false, 'AR role does not receive ledger-read permission implicitly');
set local role authenticated;
select set_config('test.transaction_page', (
  select to_jsonb(row_value)::text
  from public.finance_list_transactions(null::bigint, 10) as row_value
  where row_value.transaction_id = current_setting('test.event_primary')::jsonb->>'transaction_id'
  limit 1
), true);
select is(current_setting('test.transaction_page')::jsonb->>'gross_amount_minor',
  '9007199254740993', 'transaction register emits bigint money as an exact decimal string');
select set_config('test.detail', public.finance_get_transaction(
  current_setting('test.event_primary')::jsonb->>'transaction_id', 'Synthetic authorized detail review')::text, true);
select is(current_setting('test.detail')::jsonb#>>'{transaction,gross_amount_minor}', '9007199254740993',
  'transaction detail returns exact bigint string');
select is(jsonb_array_length(current_setting('test.detail')::jsonb->'allocations'), 3,
  'transaction detail exposes every source-linked exclusive allocation');
select is(current_setting('test.detail')::jsonb#>>'{source_event,status}', 'allocated',
  'transaction detail preserves source event and status linkage');
select set_config('test.event_page', (
  select to_jsonb(row_value)::text
  from public.finance_list_events(null::timestamptz, null::uuid, 10) as row_value
  where row_value.event_id = (current_setting('test.event_primary')::jsonb->>'event_id')::uuid
  limit 1
), true);
select is(current_setting('test.event_page')::jsonb->>'status', 'allocated',
  'event read RPC returns status in its declared output row');
select set_config('test.exception_page', (
  select to_jsonb(row_value)::text from public.finance_list_exceptions(null::timestamptz, null::uuid, 10) as row_value
  where row_value.exception_id = current_setting('test.manual_exception')::uuid limit 1
), true);
select is(current_setting('test.exception_page')::jsonb->>'category', 'journal_post_failed',
  'permission-gated exception page returns durable journal failure');
select throws_ok($$select * from public.finance_list_transactions(null::bigint, 101)$$,
  '22023', 'Finance page limit must be between 1 and 100', 'read RPC bounds pagination');
reset role;

-- The Owner may read the audit trail. The read appends a safe access record only
-- after forming the page, so the page does not recursively include itself.
select set_config('request.jwt.claim.sub', 'f1000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$select * from public.finance_list_audit(null::bigint, 10)$$,
  'audit trail read RPC is available to an authorized finance Owner');
select lives_ok($$select * from public.finance_list_exceptions(null::timestamptz, null::uuid, 10)$$,
  'exceptions read RPC is available to an authorized finance Owner');
reset role;
select ok(exists (select 1 from finance.audit_log
  where action = 'finance.read.transaction_detail' and entity_id = current_setting('test.event_primary')::jsonb->>'transaction_id')
  and exists (select 1 from finance.audit_log where action = 'finance.read' and entity_type = 'audit_register'),
  'sensitive transaction and audit reads are themselves audited');

-- Source transaction, allocations, delivery bindings, exceptions, and audit
-- rows cannot be silently edited or deleted.
select throws_ok($$update finance.transactions set gross_amount_minor = 1
  where transaction_id = current_setting('test.event_primary')::jsonb->>'transaction_id'$$,
  '55000', 'Finance history is append-only', 'transaction amount is immutable');
select throws_ok($$update finance.source_events set event_type = 'payment.changed'
  where source_record_id = 'economic-1'$$,
  '55000', 'Finance source event data is immutable', 'source event fields are immutable apart from valid status transitions');
select throws_ok($$update finance.allocations set amount_minor = 2
  where transaction_id = (select id from finance.transactions
    where transaction_id = current_setting('test.event_primary')::jsonb->>'transaction_id')$$,
  '55000', 'Finance history is append-only', 'allocation amount is immutable');
select throws_ok($$update finance.event_delivery_keys set outcome = 'conflict'
  where event_key = 'receipt-key-A2'$$,
  '55000', 'Finance history is append-only', 'event receipt-key binding is immutable');
select throws_ok($$update finance.exceptions set category = 'hidden'
  where id = current_setting('test.manual_exception')::uuid$$,
  '55000', 'Finance history is append-only', 'finance exceptions are immutable');
select throws_ok($$update finance.audit_log set action = 'rewritten'
  where entry_no = (select min(entry_no) from finance.audit_log)$$,
  '55000', 'Finance history is append-only', 'audit entries cannot be rewritten');
select throws_ok($$delete from finance.user_roles
  where id = current_setting('test.ar_grant')::uuid$$,
  '55000', 'Finance history is append-only', 'role grant history cannot be deleted');

-- Recompute one audit hash after changing the session timezone. The persisted
-- epoch-microsecond input keeps the SHA-256 chain independent of display zone.
set local time zone 'Pacific/Honolulu';
select is((
  select encode(extensions.digest(convert_to(jsonb_build_object(
      'id', a.id,
      'entry_no', a.entry_no,
      'actor_id', a.actor_id,
      'actor_role', a.actor_role,
      'actor_finance_roles', to_jsonb(a.actor_finance_roles),
      'action', a.action,
      'entity_type', a.entity_type,
      'entity_id', a.entity_id,
      'old_values', a.old_values,
      'new_values', a.new_values,
      'reason', a.reason,
      'recorded_at_epoch_microseconds', (extract(epoch from a.recorded_at) * 1000000)::bigint,
      'prev_hash', encode(a.prev_hash, 'hex')
    )::text, 'UTF8'), 'sha256'), 'hex')
  from finance.audit_log a order by a.entry_no desc limit 1
), (
  select encode(a.row_hash, 'hex') from finance.audit_log a order by a.entry_no desc limit 1
), 'audit hash recomputes under another session timezone');
set local time zone 'UTC';

-- The display ID remains unique and readable beyond twelve digits.
select setval('finance.transaction_number_seq'::regclass, 999999999999, false);
insert into finance.source_events (
  event_key, event_type, schema_version, occurred_at, source_provider,
  source_account_id, source_livemode, source_record_kind, source_record_id, payload_hash
) values (
  'gx-sequence-boundary', 'test.sequence', 1, '2026-12-10T14:00:00Z', 'test',
  'acct_test', false, 'test', 'gx-sequence-boundary',
  extensions.digest(convert_to('gx-sequence-boundary', 'UTF8'), 'sha256')
);
insert into finance.transactions (source_event_id, occurred_at, currency_code, gross_amount_minor,
    fee_basis, processing_fee_minor)
select se.id, se.occurred_at, 'USD', 0, 'unknown', null
from finance.source_events se where se.event_key = 'gx-sequence-boundary';
select is((select transaction_id from finance.transactions where transaction_number = 999999999999),
  'GX-999999999999', 'GX-number has twelve-digit padding at the boundary');
select setval('finance.transaction_number_seq'::regclass, 999999999999, true);
insert into finance.source_events (
  event_key, event_type, schema_version, occurred_at, source_provider,
  source_account_id, source_livemode, source_record_kind, source_record_id, payload_hash
) values (
  'gx-sequence-overflow', 'test.sequence', 1, '2026-12-10T14:01:00Z', 'test',
  'acct_test', false, 'test', 'gx-sequence-overflow',
  extensions.digest(convert_to('gx-sequence-overflow', 'UTF8'), 'sha256')
);
insert into finance.transactions (source_event_id, occurred_at, currency_code, gross_amount_minor,
    fee_basis, processing_fee_minor)
select se.id, se.occurred_at, 'USD', 0, 'unknown', null
from finance.source_events se where se.event_key = 'gx-sequence-overflow';
select is((select transaction_id from finance.transactions where transaction_number = 1000000000000),
  'GX-1000000000000', 'GX-number padding grows beyond twelve digits without truncation');

select * from finish();
rollback;
