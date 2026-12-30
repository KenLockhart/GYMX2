-- PR A2: feature inventory, campaign details, immutable version content and captions,
-- duplicate, Admin preview and the user content read. Synthetic accounts only; this suite never
-- writes referrals, commissions or money records.
begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('e1300000-0000-4000-8000-000000000001', 'a2-admin@test.invalid', '{}'),
  ('e1300000-0000-4000-8000-000000000002', 'a2-member@test.invalid', '{}'),
  ('e1300000-0000-4000-8000-000000000003', 'a2-coach-no-capability@test.invalid', '{}'),
  ('e1300000-0000-4000-8000-000000000004', 'a2-unpaid-member@test.invalid', '{}');
update public.profiles set role = 'admin' where id = 'e1300000-0000-4000-8000-000000000001';
update public.profiles set role = 'coach' where id = 'e1300000-0000-4000-8000-000000000003';
insert into public.platform_test_entitlements (member_id, tier, grant_reason, granted_by) values
  ('e1300000-0000-4000-8000-000000000002', 'regular', 'sharing A2 fixture', 'e1300000-0000-4000-8000-000000000001');

update auth.users set email_confirmed_at=now() where email like 'a2-%@test.invalid';
insert into public.gymx2_house_accounts(member_id,tier,grant_reason)
values ('e1300000-0000-4000-8000-000000000002','regular','synthetic sharing fixture');

-- ---------------------------------------------------------------------------------------------
-- Schema and privileges
-- ---------------------------------------------------------------------------------------------
select ok((select bool_and(c.relrowsecurity and c.relforcerowsecurity) from pg_class c
  where c.oid in ('public.sharing_campaign_version_content'::regclass,
                  'public.sharing_campaign_version_captions'::regclass)),
  'content and caption tables have row level security enabled and forced');

select ok(not exists (
  select 1
  from pg_class c
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
  where c.oid in ('public.sharing_campaign_version_content'::regclass,
                  'public.sharing_campaign_version_captions'::regclass)
    and (a.grantee = 0 or a.grantee in (select oid from pg_roles
      where rolname in ('anon', 'authenticated', 'service_role')))
), 'no client role has any privilege on the content and caption tables');

select ok(not exists (
  select 1 from (values
    ('public.admin_sharing_append_campaign_content_version(uuid,integer,text,text,text,uuid,integer,jsonb,text,text)'),
    ('public.admin_sharing_set_campaign_details(uuid,text,text,text,integer,boolean,text,text)'),
    ('public.admin_sharing_duplicate_campaign(uuid,text,integer,text,text)'),
    ('public.admin_sharing_get_campaign_content(uuid,integer)'),
    ('public.admin_sharing_list_features()'),
    ('public.admin_sharing_preview_campaign(uuid,text[],integer)'),
    ('public.get_my_share_campaign_content(uuid)')
  ) f(sig)
  cross join (values ('anon'), ('service_role')) r(role_name)
  where has_function_privilege(r.role_name, f.sig, 'EXECUTE')
), 'anon and service_role cannot execute any new RPC');

select ok((select bool_and(has_function_privilege('authenticated', f.sig, 'EXECUTE')) from (values
    ('public.admin_sharing_append_campaign_content_version(uuid,integer,text,text,text,uuid,integer,jsonb,text,text)'),
    ('public.admin_sharing_set_campaign_details(uuid,text,text,text,integer,boolean,text,text)'),
    ('public.admin_sharing_duplicate_campaign(uuid,text,integer,text,text)'),
    ('public.admin_sharing_get_campaign_content(uuid,integer)'),
    ('public.admin_sharing_list_features()'),
    ('public.admin_sharing_preview_campaign(uuid,text[],integer)'),
    ('public.get_my_share_campaign_content(uuid)')
  ) f(sig)), 'authenticated callers can reach the new RPCs, which check authority themselves');

select ok(not exists (
  select 1 from (values
    ('private.sharing_valid_destination_path(text)'),
    ('private.sharing_insert_version_content(uuid,jsonb)'),
    ('private.sharing_append_version_row(uuid,uuid,integer,text,text,text,uuid,integer)')
  ) f(sig)
  cross join (values ('anon'), ('authenticated'), ('service_role')) r(role_name)
  where has_function_privilege(r.role_name, f.sig, 'EXECUTE')
), 'private helpers are not executable by any client role');

-- ---------------------------------------------------------------------------------------------
-- Feature inventory
-- ---------------------------------------------------------------------------------------------
select is((select count(*)::integer from public.sharing_feature_registry), 40,
  'the registry holds the 7 foundation switches plus 33 new ones');
select is((select count(*)::integer from public.sharing_feature_registry where default_enabled), 1,
  'only the foundation campaign_library switch defaults on; every new switch defaults off');
select ok(not exists (select 1 from public.sharing_feature_registry where description = ''),
  'every switch has a description for the Admin screens');
select is(
  (select array_agg(flag_group order by flag_group) from (select distinct flag_group from public.sharing_feature_registry) g),
  array['analytics', 'core', 'experience', 'placement', 'prompts', 'reporting'],
  'switches are grouped into the six planned groups');
select is(
  (select allowed_scopes from public.sharing_feature_registry where flag_key = 'analytics_interactions'),
  array['global'], 'optional analytics switches are global-only');
select is(
  (select count(*)::integer from public.sharing_feature_registry where flag_group = 'placement'), 9,
  'nine placement switches, one per placement in spec section 8');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok('select * from public.admin_sharing_list_features()', '42501', null,
  'a member cannot list the feature switches');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::integer from public.admin_sharing_list_features()), 40,
  'an Admin lists all 40 switches');
select throws_ok(
  $$select public.admin_sharing_set_feature_override('analytics_interactions', 'user',
    'e1300000-0000-4000-8000-000000000002', false)$$,
  '22023', null, 'a global-only switch refuses a user-scoped override');
select throws_ok($$select public.admin_sharing_set_feature_override('platform_specific_media', 'global', '', true)$$,
  '22023','Feature not available in this release','unfinished feature fails closed even through the Admin RPC');
select lives_ok(
  $$select public.admin_sharing_set_feature_override('caption_variations', 'global', '', true, 'A2 test')$$,
  'an Admin can turn a new switch on globally through the existing audited RPC');
select is(
  (select global_override from public.admin_sharing_list_features() where flag_key = 'caption_variations'),
  true, 'the feature list shows the global override');
select lives_ok(
  $$select public.admin_sharing_set_feature_override('caption_variations', 'global', '', false, 'A2 test reset')$$,
  'the switch can be turned back off');

-- ---------------------------------------------------------------------------------------------
-- Campaign details
-- ---------------------------------------------------------------------------------------------
select set_config('test.a2_campaign', public.admin_sharing_create_campaign('a2-coach-campaign')::text, true);
select lives_ok(
  $$select public.admin_sharing_set_campaign_details(current_setting('test.a2_campaign')::uuid,
    'Coach spotlight', 'Internal: spring push', 'coach', 50, true, 'set up details')$$,
  'an Admin sets campaign details');
reset role;
select is(
  (select row(display_name, internal_description, category, priority, featured)::text
   from public.sharing_campaigns where id = current_setting('test.a2_campaign')::uuid),
  row('Coach spotlight', 'Internal: spring push', 'coach', 50::smallint, true)::text,
  'details are stored');
select is(
  (select new_value ->> 'category' from private.sharing_admin_audit
   where action_key = 'campaign.details.set' and object_id = current_setting('test.a2_campaign')),
  'coach', 'the details change is audited with the new value');
select is(
  (select old_value ->> 'category' from private.sharing_admin_audit
   where action_key = 'campaign.details.set' and object_id = current_setting('test.a2_campaign')),
  'custom', 'the details audit keeps the previous value');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.admin_sharing_set_campaign_details(current_setting('test.a2_campaign')::uuid,
    'X', '', 'not_a_category', 1, false)$$, '22023', null, 'an unknown category is refused');
select throws_ok(
  $$select public.admin_sharing_set_campaign_details(current_setting('test.a2_campaign')::uuid,
    'X', '', 'coach', 1001, false)$$, '22023', null, 'priority above 1000 is refused');
select throws_ok(
  $$select public.admin_sharing_set_campaign_details(current_setting('test.a2_campaign')::uuid,
    '   ', '', 'coach', 1, false)$$, '22023', null, 'a blank display name is refused');
select throws_ok(
  $$select public.admin_sharing_set_campaign_details(gen_random_uuid(), 'X', '', 'coach', 1, false)$$,
  'P0002', null, 'an unknown campaign is refused');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.admin_sharing_set_campaign_details(current_setting('test.a2_campaign')::uuid,
    'Hijack', '', 'coach', 1, true)$$, '42501', null, 'a member cannot change campaign details');
reset role;

-- ---------------------------------------------------------------------------------------------
-- Versions with content
-- ---------------------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  public.admin_sharing_append_campaign_content_version(
    current_setting('test.a2_campaign')::uuid, 0, 'Coach spotlight v1', 'Summary',
    'Train with a GYMX2 coach: {{campaign_title}}', null, null,
    $${"headline": "Meet your coach",
       "call_to_action": "Join GYMX2",
       "hashtags": ["GYMX2", "Fitness", "entrenamiento_fácil"],
       "destination_path": "/signup?plan=regular",
       "og_title": "Train with GYMX2",
       "og_description": "Programs, live sessions and coaching.",
       "captions": [
         {"channel_key": null, "variant_no": 1, "text": "Default caption {{campaign_title}}"},
         {"channel_key": null, "variant_no": 2, "text": "Default caption, second take"},
         {"channel_key": "facebook", "variant_no": 1, "text": "Facebook caption"},
         {"channel_key": "facebook", "variant_no": 2, "text": "Facebook caption two"},
         {"channel_key": "x", "variant_no": 1, "text": "X caption"}
       ]}$$::jsonb, 'first content version'),
  1, 'an Admin appends version 1 with content');
reset role;

select is(
  (select row(c.headline, c.call_to_action, c.destination_path, c.og_title, cardinality(c.hashtags))::text
   from public.sharing_campaign_version_content c
   join public.sharing_campaign_versions v on v.id = c.campaign_version_id
   where v.campaign_id = current_setting('test.a2_campaign')::uuid and v.version_no = 1),
  row('Meet your coach', 'Join GYMX2', '/signup?plan=regular', 'Train with GYMX2', 3)::text,
  'content fields are stored with the version (accented hashtag letters allowed)');
select is(
  (select count(*)::integer from public.sharing_campaign_version_captions c
   join public.sharing_campaign_versions v on v.id = c.campaign_version_id
   where v.campaign_id = current_setting('test.a2_campaign')::uuid and v.version_no = 1),
  5, 'all five captions are stored');
select is(
  (select disclosure_state from public.sharing_campaign_versions
   where campaign_id = current_setting('test.a2_campaign')::uuid and version_no = 1),
  'unavailable_pending_review', 'a content version is still unavailable pending disclosure review');
select is(
  (select (new_value -> 'content' ->> 'caption_count')::integer from private.sharing_admin_audit
   where action_key = 'campaign.version.append' and object_id = current_setting('test.a2_campaign')),
  5, 'one audit row records the version and its content');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
-- Destination paths: only same-site paths outside the link, API and auth routes.
select throws_ok(format($$select public.admin_sharing_append_campaign_content_version(
    %L::uuid, 1, 'Bad', '', 'Msg', null, null, %L::jsonb)$$,
    current_setting('test.a2_campaign'), jsonb_build_object('destination_path', p)),
  '22023', null, 'destination ' || p || ' is refused')
from unnest(array[
  '//evil.example', 'https://evil.example/', '/r/someaffiliate', '/R/someaffiliate', '/s/token',
  '/api/stripe/webhook', '/auth/confirm?next=/x', '/_next/static', '/%72/someaffiliate',
  '/a b', '/x\y', 'signup', '/' || repeat('a', 500)
]) as p;
reset role;
select is(
  (select count(*)::integer from public.sharing_campaign_versions
   where campaign_id = current_setting('test.a2_campaign')::uuid), 1,
  'refused appends leave no partial version behind');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_ok(format($$select public.admin_sharing_append_campaign_content_version(
    %L::uuid, 1, 'Bad', '', 'Msg', null, null, %L::jsonb)$$, current_setting('test.a2_campaign'), c),
  '22023', null, d)
from (values
  ('{"image_url": "x"}', 'an unknown content field is refused'),
  ('{"headline": 5}', 'a non-text headline is refused'),
  ('{"hashtags": ["#GYMX2"]}', 'a hashtag with # is refused'),
  ('{"hashtags": ["gymx2", "GYMX2"]}', 'duplicate hashtags (any case) are refused'),
  ('{"hashtags": ["two words"]}', 'a hashtag with a space is refused'),
  ('{"hashtags": [1]}', 'a non-text hashtag is refused'),
  ('{"captions": [{"channel_key": null, "variant_no": 1, "text": "Hi {{first_name}}"}]}',
    'a caption with an unapproved variable is refused'),
  ('{"captions": [{"channel_key": "myspace", "variant_no": 1, "text": "Hi"}]}',
    'a caption for an unknown channel is refused'),
  ('{"captions": [{"channel_key": null, "variant_no": 11, "text": "Hi"}]}',
    'a caption variation above 10 is refused'),
  ('{"captions": [{"channel_key": null, "variant_no": 1.5, "text": "Hi"}]}',
    'a fractional caption variation is refused'),
  ('{"captions": [{"channel_key": "x", "variant_no": 1, "text": "A"}, {"channel_key": "x", "variant_no": 3, "text": "C"}]}',
    'caption variations with a gap are refused'),
  ('{"captions": [{"channel_key": "x", "variant_no": 1, "text": "A"}, {"channel_key": "x", "variant_no": 1, "text": "B"}]}',
    'a repeated caption variation is refused'),
  ('{"captions": [{"channel_key": null, "variant_no": 1, "text": "   "}]}', 'a blank caption is refused'),
  ('{"captions": [{"variant_no": 1, "text": "Hi", "extra": true}]}', 'an unknown caption field is refused'),
  ('{"og_description": "' || repeat('d', 301) || '"}', 'an Open Graph description over 300 characters is refused')
) as cases(c, d)
where d not like '%repeated%';
select throws_ok(format($$select public.admin_sharing_append_campaign_content_version(
    %L::uuid, 1, 'Bad', '', 'Msg', null, null,
    '{"captions": [{"channel_key": "x", "variant_no": 1, "text": "A"}, {"channel_key": "x", "variant_no": 1, "text": "B"}]}'::jsonb)$$,
    current_setting('test.a2_campaign')),
  '23505', null, 'a repeated caption variation is refused by the unique key');
select throws_ok(format($$select public.admin_sharing_append_campaign_content_version(
    %L::uuid, 1, 'Bad', '', 'Msg', null, null,
    (select jsonb_build_object('hashtags', jsonb_agg('tag' || g)) from generate_series(1, 31) g))$$,
    current_setting('test.a2_campaign')),
  '22023', null, 'more than 30 hashtags are refused');
select throws_ok(format($$select public.admin_sharing_append_campaign_content_version(
    %L::uuid, 0, 'Stale', '', 'Msg', null, null, '{}'::jsonb)$$, current_setting('test.a2_campaign')),
  '40001', null, 'a stale expected version is refused');
reset role;
select is(
  (select count(*)::integer from public.sharing_campaign_versions
   where campaign_id = current_setting('test.a2_campaign')::uuid), 1,
  'still exactly one version after every refused append');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  public.admin_sharing_append_campaign_content_version(
    current_setting('test.a2_campaign')::uuid, 1, 'Coach spotlight v2', '', 'Plain message', null, null,
    '{"destination_path": "/coaches/find-a-coach#top"}'::jsonb),
  2, 'a second version with a fragment destination is accepted');
select is(
  public.admin_sharing_append_campaign_content_version(
    current_setting('test.a2_campaign')::uuid, 2, 'Coach spotlight v3', '', 'Plain message', null, null, null),
  3, 'null content stores an empty content row');
select is(
  (public.admin_sharing_get_campaign_content(current_setting('test.a2_campaign')::uuid, 1) -> 'captions' -> 0 ->> 'text'),
  'Default caption {{campaign_title}}', 'an Admin reads a version''s content and captions');
select throws_ok(
  $$select public.admin_sharing_get_campaign_content(current_setting('test.a2_campaign')::uuid, 99)$$,
  'P0002', null, 'reading a missing version is refused');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(format($$select public.admin_sharing_append_campaign_content_version(
    %L::uuid, 3, 'Member write', '', 'Msg', null, null, '{}'::jsonb)$$, current_setting('test.a2_campaign')),
  '42501', null, 'a member cannot append a content version');
select throws_ok(
  $$select public.admin_sharing_get_campaign_content(current_setting('test.a2_campaign')::uuid, 1)$$,
  '42501', null, 'a member cannot read Admin content');
reset role;

-- Content and captions are append-only, even for the table owner.
select throws_ok(
  $$update public.sharing_campaign_version_content set headline = 'changed'$$,
  '55000', null, 'content rows cannot be updated');
select throws_ok(
  $$delete from public.sharing_campaign_version_content$$, '55000', null, 'content rows cannot be deleted');
select throws_ok(
  $$update public.sharing_campaign_version_captions set caption_text = 'changed'$$,
  '55000', null, 'caption rows cannot be updated');
select throws_ok(
  $$delete from public.sharing_campaign_version_captions$$, '55000', null, 'caption rows cannot be deleted');
select throws_ok(
  $$truncate public.sharing_campaign_version_captions$$, '55000', null, 'captions cannot be truncated');

-- ---------------------------------------------------------------------------------------------
-- Duplicate
-- ---------------------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.admin_sharing_set_campaign_audience(current_setting('test.a2_campaign')::uuid, 'coach', 'include');
select public.admin_sharing_set_campaign_audience(current_setting('test.a2_campaign')::uuid, 'affiliate', 'exclude');
select public.admin_sharing_set_credential_rule(current_setting('test.a2_campaign')::uuid,
  'verified_coach_credential', null, 'fitness_trainer');
select public.admin_sharing_set_campaign_channel(current_setting('test.a2_campaign')::uuid,
  'facebook', true, true, true, false, true);
select public.admin_sharing_set_campaign_state(current_setting('test.a2_campaign')::uuid,
  1, 'active', null, null, 'publish for preview');
select set_config('test.a2_copy',
  public.admin_sharing_duplicate_campaign(current_setting('test.a2_campaign')::uuid, 'a2-coach-campaign-copy', 1,
    'duplicate for autumn')::text, true);
reset role;

select is(
  (select row(status, published_version_no, featured, display_name, category, priority, starts_at, ends_at)::text
   from public.sharing_campaigns where id = current_setting('test.a2_copy')::uuid),
  row('draft', null::integer, false, 'Coach spotlight', 'coach', 50::smallint, null::timestamptz, null::timestamptz)::text,
  'the copy is an unscheduled, unpublished, unfeatured draft with the source details');
select is(
  (select array_agg(audience_key || ':' || effect order by audience_key)
   from public.sharing_campaign_audiences where campaign_id = current_setting('test.a2_copy')::uuid),
  array['affiliate:exclude', 'coach:include'], 'audiences are copied');
select is(
  (select count(*)::integer from public.sharing_campaign_credential_rules
   where campaign_id = current_setting('test.a2_copy')::uuid and rule_type = 'verified_coach_credential'), 1,
  'credential rules are copied');
select is(
  (select row(enabled, quick_share, copy_message_share, native_share, copy_link)::text
   from public.sharing_campaign_channels
   where campaign_id = current_setting('test.a2_copy')::uuid and channel_key = 'facebook'),
  row(true, true, true, false, true)::text, 'channel settings are copied');
select is(
  (select row(v.version_no, v.title, v.disclosure_state, c.headline, c.destination_path)::text
   from public.sharing_campaign_versions v
   join public.sharing_campaign_version_content c on c.campaign_version_id = v.id
   where v.campaign_id = current_setting('test.a2_copy')::uuid),
  row(1, 'Coach spotlight v1', 'unavailable_pending_review', 'Meet your coach', '/signup?plan=regular')::text,
  'the chosen source version becomes version 1 of the copy, pending review, with its content');
select is(
  (select count(*)::integer from public.sharing_campaign_version_captions c
   join public.sharing_campaign_versions v on v.id = c.campaign_version_id
   where v.campaign_id = current_setting('test.a2_copy')::uuid), 5, 'captions are copied');
select is(
  (select count(*)::integer from private.sharing_admin_audit
   where object_id = current_setting('test.a2_copy') and action_key = 'campaign.duplicate'
     and new_value ->> 'source_campaign_id' = current_setting('test.a2_campaign')), 1,
  'the duplicate writes one audit row naming its source');
select is(
  (select count(*)::integer from public.sharing_campaign_versions
   where campaign_id = current_setting('test.a2_campaign')::uuid), 3,
  'the source campaign is unchanged');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.a2_copy_latest',
  public.admin_sharing_duplicate_campaign(current_setting('test.a2_campaign')::uuid, 'a2-copy-latest')::text, true);
reset role;
select is(
  (select title from public.sharing_campaign_versions v
   where v.campaign_id = current_setting('test.a2_copy_latest')::uuid),
  'Coach spotlight v3', 'without a version number the latest version is copied');
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.admin_sharing_duplicate_campaign(current_setting('test.a2_campaign')::uuid, 'a2-copy-missing', 99)$$,
  'P0002', null, 'a missing source version is refused');
select throws_ok(
  $$select public.admin_sharing_duplicate_campaign(current_setting('test.a2_campaign')::uuid, 'a2-coach-campaign-copy')$$,
  '23505', null, 'a duplicate campaign key is refused');
select throws_ok(
  $$select public.admin_sharing_duplicate_campaign(current_setting('test.a2_campaign')::uuid, 'Bad Key')$$,
  '22023', null, 'an invalid campaign key is refused');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.admin_sharing_duplicate_campaign(current_setting('test.a2_campaign')::uuid, 'a2-member-copy')$$,
  '42501', null, 'a member cannot duplicate a campaign');
select throws_ok(
  $$select public.admin_sharing_preview_campaign(current_setting('test.a2_campaign')::uuid, array['coach'])$$,
  '42501', null, 'a member cannot preview campaigns');
reset role;

-- ---------------------------------------------------------------------------------------------
-- Preview as an audience class
-- ---------------------------------------------------------------------------------------------
select set_config('test.a2_audit_before', (select count(*) from private.sharing_admin_audit)::text, true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.admin_sharing_preview_campaign(current_setting('test.a2_campaign')::uuid, array['admin'])$$,
  '22023', null, 'an unknown audience class is refused');
select throws_ok(
  $$select public.admin_sharing_preview_campaign(current_setting('test.a2_campaign')::uuid, array[]::text[])$$,
  '22023', null, 'an empty class list is refused');
select is(
  (select jsonb_build_object('live', p -> 'campaign_live', 'match', p -> 'audience_match',
     'disclosure', p -> 'disclosure_approved', 'engine', p -> 'engine_enabled',
     'rules', jsonb_array_length(p -> 'credential_rules'), 'channels', p -> 'channels',
     'captions', jsonb_array_length(p -> 'captions'))
   from public.admin_sharing_preview_campaign(current_setting('test.a2_campaign')::uuid, array['coach']) p),
  jsonb_build_object('live', true, 'match', true, 'disclosure', false, 'engine', false, 'rules', 1,
    'channels', '[]'::jsonb, 'captions', 3),
  'a coach preview shows the audience match, the pending disclosure, the engine off, the credential rule and no channels');
select is(
  (select p -> 'audience_excluded' from public.admin_sharing_preview_campaign(
     current_setting('test.a2_campaign')::uuid, array['coach', 'affiliate']) p),
  'true'::jsonb, 'an excluded class shows as excluded');
select is(
  (select p -> 'audience_match' from public.admin_sharing_preview_campaign(
     current_setting('test.a2_campaign')::uuid, array['member']) p),
  'false'::jsonb, 'a member preview does not match a coach campaign');
select public.admin_sharing_set_feature_override('channel_enabled', 'global', '', true);
select public.admin_sharing_set_feature_override('quick_share', 'global', '', true);
select public.admin_sharing_set_feature_override('copy_link', 'global', '', true);
reset role;
select set_config('test.a2_audit_before', (select count(*) from private.sharing_admin_audit)::text, true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (select p -> 'channels' from public.admin_sharing_preview_campaign(current_setting('test.a2_campaign')::uuid, array['coach']) p),
  '[{"channel_key": "facebook", "methods": ["copy_link", "quick_share"]}]'::jsonb,
  'with channel and method switches on, the preview lists the methods both the campaign and the switches allow');
select public.admin_sharing_set_feature_override('quick_share', 'role', 'coach', false, 'coach restriction');
select is(
  (select p -> 'channels' from public.admin_sharing_preview_campaign(current_setting('test.a2_campaign')::uuid, array['coach']) p),
  '[{"channel_key": "facebook", "methods": ["copy_link"]}]'::jsonb,
  'a role restriction removes the method from that role''s preview');
select is(
  (select p ->> 'previewed_version_no' from public.admin_sharing_preview_campaign(
     current_setting('test.a2_campaign')::uuid, array['coach'], 2) p),
  '2', 'an unpublished version can be previewed by number');
select is(
  (select p -> 'previewed_version_is_published' from public.admin_sharing_preview_campaign(
     current_setting('test.a2_campaign')::uuid, array['coach'], 2) p),
  'false'::jsonb, 'the preview says when the previewed version is not the published one');
reset role;
select is(
  (select count(*)::integer from private.sharing_admin_audit) - 1,
  current_setting('test.a2_audit_before')::integer,
  'previews write no audit rows (the one new row is the role restriction)');

-- ---------------------------------------------------------------------------------------------
-- User content read
-- ---------------------------------------------------------------------------------------------
-- A synthetic approved version, as in the eligibility suite: no approval RPC exists yet.
insert into public.sharing_campaigns (id, campaign_key, created_by, display_name)
values ('e1320000-0000-4000-8000-000000000001', 'a2-member-campaign', 'e1300000-0000-4000-8000-000000000001', 'Members');
insert into public.sharing_campaign_versions (id, campaign_id, version_no, title, message_snapshot, disclosure_state, created_by)
values ('e1330000-0000-4000-8000-000000000001', 'e1320000-0000-4000-8000-000000000001', 1,
  'Member campaign', 'Join me on GYMX2', 'approved', 'e1300000-0000-4000-8000-000000000001');
insert into private.sharing_version_reviews(version_id,decision,reviewed_by,reason)
values ('e1330000-0000-4000-8000-000000000001','commission','e1300000-0000-4000-8000-000000000001','synthetic approved fixture');
insert into public.sharing_campaign_version_content
  (campaign_version_id, headline, hashtags, destination_path, og_title)
values ('e1330000-0000-4000-8000-000000000001', 'Get moving', array['GYMX2'], '/signup', 'GYMX2');
insert into public.sharing_campaign_version_captions (campaign_version_id, channel_key, variant_no, caption_text) values
  ('e1330000-0000-4000-8000-000000000001', null, 1, 'Default one'),
  ('e1330000-0000-4000-8000-000000000001', null, 2, 'Default two'),
  ('e1330000-0000-4000-8000-000000000001', 'facebook', 1, 'Facebook one'),
  ('e1330000-0000-4000-8000-000000000001', 'x', 1, 'X one');
insert into public.sharing_campaign_audiences (campaign_id, audience_key, effect, updated_by)
values ('e1320000-0000-4000-8000-000000000001', 'member', 'include', 'e1300000-0000-4000-8000-000000000001');
insert into public.sharing_campaign_channels
  (campaign_id, channel_key, enabled, quick_share, copy_message_share, native_share, copy_link, updated_by)
values ('e1320000-0000-4000-8000-000000000001', 'facebook', true, true, false, false, false, 'e1300000-0000-4000-8000-000000000001');
update public.sharing_campaigns set status = 'active', published_version_no = 1
where id = 'e1320000-0000-4000-8000-000000000001';

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.get_my_share_campaign_content('e1320000-0000-4000-8000-000000000001'), null,
  'with the master switch off, a member gets nothing');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.admin_sharing_set_feature_override('engine', 'global', '', true, 'A2 user read test');
select public.admin_sharing_set_feature_override('multiple_active_campaigns', 'global', '', true);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select jsonb_build_object('title', c ->> 'title', 'headline', c ->> 'headline',
     'has_destination', c ? 'destination_path', 'captions', c -> 'captions')
   from public.get_my_share_campaign_content('e1320000-0000-4000-8000-000000000001') c),
  jsonb_build_object('title', 'Member campaign', 'headline', 'Get moving', 'has_destination', false,
    'captions', '[{"text": "Default one", "variant_no": 1, "channel_key": null},
                  {"text": "Facebook one", "variant_no": 1, "channel_key": "facebook"}]'::jsonb),
  'an eligible member gets the content without the destination, variation 1 only, and only captions for offered channels');
select is(public.get_my_share_campaign_content(current_setting('test.a2_campaign')::uuid), null,
  'a member gets nothing for a coach campaign');
select is(public.get_my_share_campaign_content(gen_random_uuid()), null,
  'an unknown campaign id returns nothing, so ids cannot be probed');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.admin_sharing_set_feature_override('caption_variations', 'global', '', true, 'variations on');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  jsonb_array_length(public.get_my_share_campaign_content('e1320000-0000-4000-8000-000000000001') -> 'captions'),
  3, 'with caption variations on, the member also gets variation 2 of the default caption');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.admin_sharing_set_feature_override('caption_variations', 'user',
  'e1300000-0000-4000-8000-000000000002', false, 'user restriction');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  jsonb_array_length(public.get_my_share_campaign_content('e1320000-0000-4000-8000-000000000001') -> 'captions'),
  2, 'a user-level restriction beats the global enable');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000004","role":"authenticated"}';
select is(public.get_my_share_campaign_content('e1320000-0000-4000-8000-000000000001'), null,
  'an unpaid member gets nothing');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(public.get_my_share_campaign_content('e1320000-0000-4000-8000-000000000001'), null,
  'a coach without an approved capability gets nothing');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$select public.get_my_share_campaign_content('e1320000-0000-4000-8000-000000000001')$$,
  '42501', null, 'a caller without an identity is refused');
reset role;

-- Pausing the campaign withdraws the content at once.
update public.sharing_campaigns set status = 'paused' where id = 'e1320000-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1300000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.get_my_share_campaign_content('e1320000-0000-4000-8000-000000000001'), null,
  'a paused campaign returns nothing');
reset role;

-- Nothing here touches the affiliate system.
select is(
  (select count(*)::integer from public.referrals r
   where r.referred_user_id::text like 'e13%') + (select count(*)::integer from public.commissions c
   where c.referred_user_id::text like 'e13%'),
  0, 'no referral or commission rows exist for the A2 fixtures');

select * from finish();
rollback;
