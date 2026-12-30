-- Sharing foundation schema, ACL and append-only history checks.
-- Synthetic identities and credentials are reusable by the follow-up API tests.
begin;
set local search_path = public, extensions;

insert into auth.users (id, email, raw_user_meta_data) values
  ('e1100000-0000-4000-8000-000000000001', 'sharing-admin@example.test', '{"display_name":"Sharing Test Admin"}'),
  ('e1100000-0000-4000-8000-000000000002', 'sharing-member@example.test', '{"display_name":"Sharing Test Member"}'),
  ('e1100000-0000-4000-8000-000000000003', 'sharing-moderator@example.test', '{"display_name":"Sharing Test Moderator"}'),
  ('e1100000-0000-4000-8000-000000000004', 'sharing-trainer@example.test', '{"display_name":"Sharing Test Trainer"}'),
  ('e1100000-0000-4000-8000-000000000005', 'sharing-nutritionist@example.test', '{"display_name":"Sharing Test Nutritionist"}');
update public.profiles set role = 'admin' where id = 'e1100000-0000-4000-8000-000000000001';
update public.profiles set role = 'moderator' where id = 'e1100000-0000-4000-8000-000000000003';
update public.profiles set role = 'coach' where id in (
  'e1100000-0000-4000-8000-000000000004', 'e1100000-0000-4000-8000-000000000005'
);

insert into public.coach_credentials (
  id, coach_id, kind, organization, title, professional_classification,
  jurisdiction_country, jurisdiction_region, status, verification_source,
  verified_by, verified_at, expires_on
) values
  ('e1200000-0000-4000-8000-000000000001', 'e1100000-0000-4000-8000-000000000004',
   'certification', 'Synthetic Trainer Board', 'Verified trainer credential', 'fitness_trainer',
   'US', null, 'verified', 'synthetic fixture', 'e1100000-0000-4000-8000-000000000001', now(), current_date + 365),
  ('e1200000-0000-4000-8000-000000000002', 'e1100000-0000-4000-8000-000000000005',
   'license', 'Synthetic Nutrition Board', 'Verified RD credential', 'registered_dietitian',
   'US', 'NY', 'verified', 'synthetic fixture', 'e1100000-0000-4000-8000-000000000001', now(), current_date + 365),
  ('e1200000-0000-4000-8000-000000000003', 'e1100000-0000-4000-8000-000000000005',
   'certification', 'Synthetic Nutrition Board', 'Pending nutrition credential', 'certified_nutrition_coach',
   'US', 'CA', 'pending', '', null, null, null),
  ('e1200000-0000-4000-8000-000000000004', 'e1100000-0000-4000-8000-000000000005',
   'license', 'Synthetic Nutrition Board', 'Expired RD credential', 'registered_dietitian',
   'US', 'CA', 'verified', 'synthetic fixture', 'e1100000-0000-4000-8000-000000000001', now(), current_date - 1);

-- Use the real admin RPCs to create append-only rows and their stamped audit history.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1100000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.sharing_template_id',
  public.admin_sharing_create_template('sharing-foundation-fixture-template', 'Fixture {{campaign_title}}')::text, true);
select set_config('test.sharing_campaign_id',
  public.admin_sharing_create_campaign('sharing-foundation-fixture-campaign')::text, true);
select public.admin_sharing_append_campaign_version(
  current_setting('test.sharing_campaign_id')::uuid, 0, 'Fixture campaign', '', null,
  current_setting('test.sharing_template_id')::uuid, 1
);
select public.admin_sharing_append_template_version(
  current_setting('test.sharing_template_id')::uuid, 1, 'Revised fixture {{campaign_title}}'
);
select public.admin_sharing_append_campaign_version(
  current_setting('test.sharing_campaign_id')::uuid, 1, 'Fixture campaign v2', '', null,
  current_setting('test.sharing_template_id')::uuid, 2
);
select set_config('test.sharing_other_campaign_id',
  public.admin_sharing_create_campaign('sharing-foundation-other-campaign')::text, true);
select public.admin_sharing_append_campaign_version(
  current_setting('test.sharing_other_campaign_id')::uuid, 0, 'Other campaign', '', 'Other message', null, null
);
select set_config('test.sharing_empty_campaign_id',
  public.admin_sharing_create_campaign('sharing-foundation-empty-campaign')::text, true);
reset role;

select plan(76);

select ok((select count(*) = 4 from public.coach_credentials
  where id between 'e1200000-0000-4000-8000-000000000001'::uuid
    and 'e1200000-0000-4000-8000-000000000004'::uuid
    and coach_id in ('e1100000-0000-4000-8000-000000000004'::uuid,
                     'e1100000-0000-4000-8000-000000000005'::uuid)),
  'synthetic trainer and nutrition credentials cover verified, pending and expired states');

select ok(
  not exists (
    select 1 from (values
      ('public','sharing_campaigns'), ('public','sharing_message_templates'),
      ('public','sharing_message_template_versions'), ('public','sharing_campaign_versions'),
      ('public','sharing_campaign_audiences'), ('public','sharing_campaign_credential_rules'),
      ('public','sharing_channels'), ('public','sharing_campaign_channels'),
      ('public','sharing_feature_registry'), ('public','sharing_feature_overrides'),
      ('private','sharing_admin_audit')
    ) as t(schema_name, table_name)
    join pg_namespace n on n.nspname = t.schema_name
    join pg_class c on c.relnamespace = n.oid and c.relname = t.table_name
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    where a.privilege_type in ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER')
      and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon','authenticated','service_role')))
  ) and not exists (
    select 1 from (values
      ('public.sharing_campaigns'), ('public.sharing_message_templates'),
      ('public.sharing_message_template_versions'), ('public.sharing_campaign_versions'),
      ('public.sharing_campaign_audiences'), ('public.sharing_campaign_credential_rules'),
      ('public.sharing_channels'), ('public.sharing_campaign_channels'),
      ('public.sharing_feature_registry'), ('public.sharing_feature_overrides'),
      ('private.sharing_admin_audit')
    ) as t(table_name)
    cross join (values ('anon'),('authenticated'),('service_role')) r(role_name)
    cross join (values ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) p(privilege_name)
    where has_table_privilege(r.role_name, t.table_name, p.privilege_name)
  ), 'sharing tables have no direct PUBLIC, anon, authenticated or service_role access');

select ok(not exists (
  select 1 from (values
    ('public','sharing_campaigns'), ('public','sharing_message_templates'),
    ('public','sharing_message_template_versions'), ('public','sharing_campaign_versions'),
    ('public','sharing_campaign_audiences'), ('public','sharing_campaign_credential_rules'),
    ('public','sharing_channels'), ('public','sharing_campaign_channels'),
    ('public','sharing_feature_registry'), ('public','sharing_feature_overrides'),
    ('private','sharing_admin_audit')
  ) t(schema_name, table_name)
  join pg_namespace n on n.nspname = t.schema_name
  join pg_class c on c.relnamespace = n.oid and c.relname = t.table_name
  where c.relrowsecurity is not true or c.relforcerowsecurity is not true
), 'every sharing table enables and forces row-level security');

select ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  where n.nspname = 'private' and p.proname like 'sharing\_%' escape '\'
    and a.privilege_type = 'EXECUTE'
    and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon','authenticated','service_role')))
), 'all private sharing helpers explicitly withhold EXECUTE from PUBLIC and application roles');

select ok(
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname like 'admin\_sharing\_%' escape '\')
  and not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where n.nspname = 'public' and p.proname like 'admin\_sharing\_%' escape '\'
      and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon','service_role')))
  ) and not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'admin\_sharing\_%' escape '\'
      and not exists (
        select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.privilege_type = 'EXECUTE'
          and a.grantee = (select oid from pg_roles where rolname = 'authenticated')
      )
  ) and not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'admin\_sharing\_%' escape '\'
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
  ), 'every admin sharing RPC overload grants authenticated and explicitly denies PUBLIC, anon and service_role');

select is((select count(*)::int from public.sharing_channels), 14,
  'the foundation seeds fourteen supported channels');
select is((select array_agg(channel_key order by sort_order) from public.sharing_channels),
  array['facebook','instagram','tiktok','x','linkedin','threads','whatsapp','telegram',
        'pinterest','snapchat','email','sms','native','copy_link']::text[],
  'the seeded channel keys and order are stable');
-- Later migrations add more switches (all default off; see sharing_campaign_content_test), so
-- these two checks are limited to the seven foundation keys.
select is((select count(*)::int from public.sharing_feature_registry
  where flag_key in ('engine', 'campaign_library', 'channel_enabled', 'quick_share',
    'copy_message_share', 'native_share', 'copy_link')), 7,
  'the foundation seeds seven sharing feature flags');
select is((select array_agg(flag_key || ':' || default_enabled::text order by flag_key)
  from public.sharing_feature_registry
  where flag_key in ('engine', 'campaign_library', 'channel_enabled', 'quick_share',
    'copy_message_share', 'native_share', 'copy_link')),
  array['campaign_library:true','channel_enabled:false','copy_link:false',
        'copy_message_share:false','engine:false','native_share:false','quick_share:false']::text[],
  'all feature defaults are fail closed with the master engine OFF');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.admin_sharing_create_campaign('sharing-denied-member')$$,
  '42501', 'Admin access required', 'members cannot use admin sharing RPCs');
set local request.jwt.claims = '{"sub":"e1100000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$select public.admin_sharing_create_campaign('sharing-denied-moderator')$$,
  '42501', 'Admin access required', 'moderators cannot use admin sharing RPCs');
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$select public.admin_sharing_create_campaign('sharing-denied-no-uid')$$,
  '42501', 'Admin access required', 'admin writes require a bound auth.uid');
set local request.jwt.claims = '{"sub":"e1100000-0000-4000-8000-000000000001","role":"authenticated"}';

select set_config('test.sharing_success_campaign_id',
  public.admin_sharing_create_campaign('sharing-foundation-success', null, null,
    'Approved for synthetic test', 'Synthetic internal note')::text, true);
select ok(current_setting('test.sharing_success_campaign_id') <> '',
  'an authenticated administrator can create a campaign');
select is(public.admin_sharing_append_campaign_version(
    current_setting('test.sharing_success_campaign_id')::uuid, 0, 'Successful campaign', '', null,
    current_setting('test.sharing_template_id')::uuid, 2, 'Version reason', null),
  1, 'an authenticated administrator can append a frozen template version');
select lives_ok($$select public.admin_sharing_set_campaign_state(
    current_setting('test.sharing_success_campaign_id')::uuid, 1, 'active', null, null)$$,
  'an administrator can activate a campaign with its own published version');
select lives_ok($$select public.admin_sharing_set_campaign_audience(
    current_setting('test.sharing_success_campaign_id')::uuid, 'member', 'include')$$,
  'an administrator can include an audience through the RPC');
select lives_ok($$select public.admin_sharing_set_campaign_audience(
    current_setting('test.sharing_success_campaign_id')::uuid, 'member', 'clear')$$,
  'an administrator can clear an audience rule through the RPC');
select lives_ok($$select public.admin_sharing_set_campaign_channel(
    current_setting('test.sharing_success_campaign_id')::uuid, 'email', false, false, false, false, false)$$,
  'an administrator can store a disabled channel configuration');

select lives_ok($$select public.admin_sharing_set_credential_rule(
    current_setting('test.sharing_success_campaign_id')::uuid,
    'verified_coach_credential', null, 'fitness_trainer')$$,
  'a verified trainer rule requires the explicit trainer classification');
select lives_ok($$select public.admin_sharing_set_credential_rule(
    current_setting('test.sharing_success_campaign_id')::uuid,
    'verified_nutrition_authorization', null, null)$$,
  'a nutrition capability rule may omit its optional classification');
select lives_ok($$select public.admin_sharing_set_credential_rule(
    current_setting('test.sharing_success_campaign_id')::uuid,
    'credential_kind', 'certification', null)$$,
  'a credential kind rule may omit its optional classification');
select throws_ok($$select public.admin_sharing_set_credential_rule(
    current_setting('test.sharing_success_campaign_id')::uuid,
    'verified_coach_credential', null, null)$$,
  '22023', 'Credential rule fields are inconsistent or unsupported',
  'a verified trainer rule with NULL classification is rejected');
select throws_ok($$select public.admin_sharing_set_credential_rule(
    current_setting('test.sharing_success_campaign_id')::uuid,
    'verified_coach_credential', 'certification', 'fitness_trainer')$$,
  '22023', 'Credential rule fields are inconsistent or unsupported',
  'a trainer rule rejects an incompatible credential_kind');
select throws_ok($$select public.admin_sharing_set_credential_rule(
    current_setting('test.sharing_success_campaign_id')::uuid,
    'verified_nutrition_authorization', 'license', null)$$,
  '22023', 'Credential rule fields are inconsistent or unsupported',
  'a nutrition capability rule rejects an incompatible credential_kind');
select throws_ok($$select public.admin_sharing_set_credential_rule(
    current_setting('test.sharing_success_campaign_id')::uuid,
    'credential_kind', null, null)$$,
  '22023', 'Credential rule fields are inconsistent or unsupported',
  'a credential kind rule requires a credential_kind');
select throws_ok($$select public.admin_sharing_set_credential_rule(
    current_setting('test.sharing_success_campaign_id')::uuid,
    null::text, null, null)$$,
  '22023', 'Credential rule fields are inconsistent or unsupported',
  'a NULL credential rule type is rejected');

select lives_ok($$select public.admin_sharing_set_feature_override('engine', 'global', '', false)$$,
  'the master engine override can be explicitly kept OFF');
select is(public.admin_sharing_append_template_version(
    current_setting('test.sharing_template_id')::uuid, 2, 'Third fixture {{campaign_title}}'),
  3, 'an administrator can append an immutable template version');
select throws_ok($$select public.admin_sharing_append_campaign_version(
    current_setting('test.sharing_success_campaign_id')::uuid, 0,
    'Stale campaign version', '', 'Message', null, null)$$,
  '40001', 'Campaign version changed; reload before appending',
  'campaign append rejects a stale expected version');
select throws_ok($$select public.admin_sharing_append_template_version(
    current_setting('test.sharing_template_id')::uuid, 2, 'Stale template version')$$,
  '40001', 'Template version changed; reload before appending',
  'template append rejects a stale expected version');
select throws_ok($$select public.admin_sharing_set_campaign_state(
    current_setting('test.sharing_other_campaign_id')::uuid, 2, 'active', null, null)$$,
  '22023', 'Published version must belong to this campaign',
  'the state RPC rejects a version owned by another campaign');
select throws_ok($$select public.admin_sharing_set_campaign_state(
    current_setting('test.sharing_empty_campaign_id')::uuid, null, 'scheduled', null, null)$$,
  '22023', 'Invalid campaign state or schedule',
  'a campaign cannot be scheduled without a published version and start');

select ok((public.admin_sharing_get_campaign_config(current_setting('test.sharing_success_campaign_id')::uuid)
    ->'campaign'->>'status') = 'active', 'the campaign config RPC returns the current state');
select ok(jsonb_array_length(public.admin_sharing_get_template_config(
    current_setting('test.sharing_template_id')::uuid)->'versions') = 3,
  'the template config RPC returns its immutable version history');
select ok((select count(*) > 0 from public.admin_sharing_list_campaigns()),
  'the admin campaign list returns rows');
select ok((select count(*) > 0 from public.admin_sharing_list_templates()),
  'the admin template list returns rows');
select ok((select count(*) > 0 from public.admin_sharing_list_feature_overrides()),
  'the admin feature override list returns rows');
select ok((select count(*) > 0 from public.admin_sharing_list_audit()),
  'the admin audit list returns rows');
select throws_ok($$select * from public.admin_sharing_list_campaigns(null::integer)$$,
  '22023', 'Invalid campaign page cursor', 'campaign pagination rejects NULL limit');
select throws_ok($$select * from public.admin_sharing_list_templates(null::integer)$$,
  '22023', 'Invalid template page cursor', 'template pagination rejects NULL limit');
select throws_ok($$select * from public.admin_sharing_list_feature_overrides(null::integer)$$,
  '22023', 'Invalid feature override page cursor', 'feature override pagination rejects NULL limit');
select throws_ok($$select * from public.admin_sharing_list_audit(null::integer)$$,
  '22023', 'Invalid audit page cursor', 'audit pagination rejects NULL limit');
reset role;

select ok((select created_by = 'e1100000-0000-4000-8000-000000000001'::uuid
  from public.sharing_campaigns where id = current_setting('test.sharing_success_campaign_id')::uuid),
  'campaign creator is bound to auth.uid');
select ok(
  not exists (select 1 from private.sharing_admin_audit
    where actor_id <> 'e1100000-0000-4000-8000-000000000001'::uuid)
  and exists (select 1 from private.sharing_admin_audit
    where object_id = current_setting('test.sharing_campaign_id') and action_key = 'campaign.create' and reason is null)
  and exists (select 1 from private.sharing_admin_audit
    where object_id = current_setting('test.sharing_success_campaign_id') and reason = 'Approved for synthetic test'),
  'successful writes stamp the authenticated actor and preserve optional and supplied reasons');
select ok((
  select array_agg(distinct action_key) @> array[
    'campaign.create','campaign.version.append','campaign.state.set','campaign.audience.set',
    'campaign.credential_rule.set','campaign.channel.set','template.create','template.version.append','feature_override.set'
  ]::text[] from private.sharing_admin_audit
), 'admin writers record successful audit actions');
select ok((select message_snapshot = 'Fixture {{campaign_title}}' and template_version_no = 1
  from public.sharing_campaign_versions
  where campaign_id = current_setting('test.sharing_campaign_id')::uuid and version_no = 1)
  and (select body_text = 'Third fixture {{campaign_title}}'
       from public.sharing_message_template_versions
       where template_id = current_setting('test.sharing_template_id')::uuid and version_no = 3),
  'campaign snapshots remain frozen when a template receives later versions');

select throws_ok($$insert into public.sharing_campaign_credential_rules
    (campaign_id, rule_type, credential_kind, professional_classification, created_by)
  values (current_setting('test.sharing_campaign_id')::uuid,
    'verified_coach_credential', null, null, 'e1100000-0000-4000-8000-000000000001')$$,
  '23514', null, 'the table CHECK rejects a NULL trainer classification');
select throws_ok($$update public.sharing_campaigns set published_version_no = 2
  where id = current_setting('test.sharing_other_campaign_id')::uuid$$,
  '23503', null, 'the composite publication foreign key rejects another campaign version');
select throws_ok($$update public.sharing_campaigns set status = 'scheduled'
  where id = current_setting('test.sharing_empty_campaign_id')::uuid$$,
  '23514', null, 'scheduled campaigns require their published version and start');
select lives_ok($$select public.admin_sharing_set_campaign_state(
    current_setting('test.sharing_empty_campaign_id')::uuid, null, 'expired', null, null)$$,
  'a campaign without a published version may transition to expired');
select is(public.admin_sharing_get_campaign_config(
    current_setting('test.sharing_empty_campaign_id')::uuid)->'campaign'->>'status',
  'expired', 'the empty campaign remains expired in persisted config');

select set_config('test.sharing_audit_before_failures',
  (select count(*)::text from private.sharing_admin_audit), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.admin_sharing_create_template(
    'sharing-failed-placeholder-body', 'Hello {{unapproved_variable}}')$$,
  '22023', 'Template contains a malformed or unsupported variable',
  'template creation rejects an undeclared placeholder');
select throws_ok($$select public.admin_sharing_create_template(
    'sharing-failed-malformed-body', 'Hello {{campaign_title}}}')$$,
  '22023', 'Template contains a malformed or unsupported variable',
  'template creation rejects malformed placeholder braces');
select throws_ok($$select public.admin_sharing_create_template(
    'sharing-failed-padded-body', repeat(' ', 8000) || 'Hello')$$,
  '22023', 'Template text must contain 1 to 8000 characters',
  'template body raw length rejects over-limit padding');
select throws_ok($$select public.admin_sharing_append_template_version(
    current_setting('test.sharing_template_id')::uuid, 3, 'Hello {{unapproved_variable}}')$$,
  '22023', 'Template contains a malformed or unsupported variable',
  'template version append rejects an undeclared placeholder');
select throws_ok($$select public.admin_sharing_append_campaign_version(
    current_setting('test.sharing_campaign_id')::uuid, 2, 'Bad snapshot', '',
    'Hello {{unapproved_variable}}', null, null)$$,
  '22023', 'Template contains a malformed or unsupported variable',
  'campaign snapshot rejects an undeclared placeholder');
select throws_ok($$select public.admin_sharing_append_campaign_version(
    current_setting('test.sharing_campaign_id')::uuid, 2, 'Bad braces', '',
    'Hello {{campaign_title}}}', null, null)$$,
  '22023', 'Template contains a malformed or unsupported variable',
  'campaign snapshot rejects malformed placeholder braces');
select throws_ok($$select public.admin_sharing_append_campaign_version(
    current_setting('test.sharing_campaign_id')::uuid, 2, 'Bad snapshot', '',
    repeat(' ', 8000) || 'Hello', null, null)$$,
  '22023', 'Template text must contain 1 to 8000 characters',
  'campaign snapshot raw length rejects over-limit padding');
select throws_ok($$select public.admin_sharing_append_campaign_version(
    current_setting('test.sharing_campaign_id')::uuid, 2, repeat(' ', 160) || 'Hello', '',
    'Valid message', null, null)$$,
  '22023', 'Invalid campaign version fields', 'campaign title raw length rejects over-limit padding');
select throws_ok($$select public.admin_sharing_create_campaign(
    'sharing-failed-reason-padding', null, null, repeat(' ', 500) || 'Hello', null)$$,
  '22023', 'Reason must be 1 to 500 characters', 'audit reason raw length rejects over-limit padding');
select throws_ok($$select public.admin_sharing_create_campaign(
    'sharing-failed-reason-blank', null, null, '   ', null)$$,
  '22023', 'Reason must be 1 to 500 characters', 'audit reason rejects blank text');
select throws_ok($$select public.admin_sharing_create_campaign(
    'sharing-failed-reason-padding-template', null, null, repeat(' ', 500) || 'Hello', null)$$,
  '22023', 'Reason must be 1 to 500 characters', 'failed campaign reason rolls back its insert');
reset role;
select is((select count(*) from private.sharing_admin_audit),
  current_setting('test.sharing_audit_before_failures')::bigint,
  'failed admin mutations add no audit rows');
select ok(not exists (select 1 from public.sharing_campaigns
    where campaign_key like 'sharing-failed-%')
  and not exists (select 1 from public.sharing_message_templates
    where template_key like 'sharing-failed-%')
  and (select count(*) = 3 from public.sharing_message_template_versions
    where template_id = current_setting('test.sharing_template_id')::uuid)
  and (select count(*) = 2 from public.sharing_campaign_versions
    where campaign_id = current_setting('test.sharing_campaign_id')::uuid),
  'failed validation and reason mutations leave no partial rows');

select throws_ok($$update public.sharing_message_templates set template_key = 'changed-template'
  where id = current_setting('test.sharing_template_id')::uuid$$,
  '55000', 'Sharing history is append-only', 'template identity rows reject UPDATE');
select throws_ok($$delete from public.sharing_message_templates
  where id = current_setting('test.sharing_template_id')::uuid$$,
  '55000', 'Sharing history is append-only', 'template identity rows reject DELETE');
select throws_ok($$truncate table public.sharing_message_templates cascade$$,
  '55000', 'Sharing history is append-only', 'template identity rows reject TRUNCATE');

select throws_ok($$update public.sharing_message_template_versions set body_text = 'changed'
  where template_id = current_setting('test.sharing_template_id')::uuid and version_no = 1$$,
  '55000', 'Sharing history is append-only', 'template versions reject UPDATE');
select throws_ok($$delete from public.sharing_message_template_versions
  where template_id = current_setting('test.sharing_template_id')::uuid and version_no = 1$$,
  '55000', 'Sharing history is append-only', 'template versions reject DELETE');
select throws_ok($$truncate table public.sharing_message_template_versions cascade$$,
  '55000', 'Sharing history is append-only', 'template versions reject TRUNCATE');

select throws_ok($$update public.sharing_campaign_versions set title = 'changed'
  where campaign_id = current_setting('test.sharing_campaign_id')::uuid and version_no = 1$$,
  '55000', 'Sharing history is append-only', 'campaign versions reject UPDATE');
select throws_ok($$delete from public.sharing_campaign_versions
  where campaign_id = current_setting('test.sharing_campaign_id')::uuid and version_no = 1$$,
  '55000', 'Sharing history is append-only', 'campaign versions reject DELETE');
select throws_ok($$truncate table public.sharing_campaign_versions cascade$$,
  '55000', 'Sharing history is append-only', 'campaign versions reject TRUNCATE');

select throws_ok($$update private.sharing_admin_audit set reason = 'changed'
  where action_key = 'campaign.create' and object_id = current_setting('test.sharing_campaign_id')$$,
  '55000', 'Sharing audit history is append-only', 'audit rows reject UPDATE');
select throws_ok($$delete from private.sharing_admin_audit
  where action_key = 'campaign.create' and object_id = current_setting('test.sharing_campaign_id')$$,
  '55000', 'Sharing audit history is append-only', 'audit rows reject DELETE');
select throws_ok($$truncate table private.sharing_admin_audit$$,
  '55000', 'Sharing audit history is append-only', 'audit rows reject TRUNCATE');

rollback;
