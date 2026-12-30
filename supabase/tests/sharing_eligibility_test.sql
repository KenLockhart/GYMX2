begin;
select no_plan();

-- Synthetic accounts only. The campaign and credential fixtures are created below in this
-- disposable clone; this suite never writes referrals, commissions, or money records.
insert into auth.users (id, email, raw_user_meta_data) values
  ('e7100000-0000-4000-8000-000000000001', 'share-member@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000002', 'share-unpaid@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000003', 'share-coach@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000004', 'share-nutrition@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000005', 'share-dual@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000006', 'share-member-affiliate@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000007', 'share-admin-affiliate@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000008', 'share-moderator-affiliate@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000009', 'share-trainer-wrong-class@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000010', 'share-trainer-pending@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000011', 'share-trainer-expired@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000012', 'share-trainer-other-owner@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000013', 'share-nutrition-pending@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000014', 'share-nutrition-revision@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000015', 'share-paid-professional-applicant@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000016', 'share-revoked-entitlement@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000017', 'share-expired-membership@test.invalid', '{}'),
  ('e7100000-0000-4000-8000-000000000018', 'share-revoked-nutrition@test.invalid', '{}');

update public.profiles set role = 'coach'
where id in (
  'e7100000-0000-4000-8000-000000000003',
  'e7100000-0000-4000-8000-000000000004',
  'e7100000-0000-4000-8000-000000000005',
  'e7100000-0000-4000-8000-000000000009',
  'e7100000-0000-4000-8000-000000000010',
  'e7100000-0000-4000-8000-000000000011',
  'e7100000-0000-4000-8000-000000000012',
  'e7100000-0000-4000-8000-000000000013',
  'e7100000-0000-4000-8000-000000000014',
  'e7100000-0000-4000-8000-000000000018'
);
update public.profiles set role = 'admin' where id = 'e7100000-0000-4000-8000-000000000007';
update public.profiles set role = 'moderator' where id = 'e7100000-0000-4000-8000-000000000008';

insert into public.platform_test_entitlements (member_id, tier, grant_reason, granted_by)
values
  ('e7100000-0000-4000-8000-000000000001', 'regular', 'sharing eligibility fixture', 'e7100000-0000-4000-8000-000000000007'),
  ('e7100000-0000-4000-8000-000000000006', 'regular', 'sharing eligibility fixture', 'e7100000-0000-4000-8000-000000000007'),
  ('e7100000-0000-4000-8000-000000000015', 'regular', 'sharing eligibility fixture', 'e7100000-0000-4000-8000-000000000007');

insert into public.platform_test_entitlements (
  member_id, tier, grant_reason, granted_by, revoked_by, revoked_at
) values (
  'e7100000-0000-4000-8000-000000000016', 'regular', 'sharing eligibility fixture',
  'e7100000-0000-4000-8000-000000000007', 'e7100000-0000-4000-8000-000000000007', now()
);

insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id,
  status, current_period_end
) values (
  'e7100000-0000-4000-8000-000000000017', 'regular', 'share-expired-membership@test.invalid',
  'share-expired-customer@test.invalid', 'share-expired-price@test.invalid',
  'active', now() - interval '1 day'
);

update public.profiles
set coach_requested = true, requested_professional_classification = 'fitness_trainer'
where id = 'e7100000-0000-4000-8000-000000000015';

insert into public.coach_activations (coach_id, plan, onboarding_completed_at, activated_at)
values
  ('e7100000-0000-4000-8000-000000000003', 'coach', null, null),
  ('e7100000-0000-4000-8000-000000000004', 'nutritionist', now(), now()),
  ('e7100000-0000-4000-8000-000000000005', 'coach_nutritionist', now(), now());

insert into public.affiliates (user_id, code, status) values
  ('e7100000-0000-4000-8000-000000000003', 'share-coach', 'approved'),
  ('e7100000-0000-4000-8000-000000000006', 'share-member', 'approved'),
  ('e7100000-0000-4000-8000-000000000007', 'share-admin', 'approved'),
  ('e7100000-0000-4000-8000-000000000008', 'share-mod', 'approved');

insert into public.coach_credentials (
  id, coach_id, kind, organization, title, issued_on, expires_on, status,
  verification_source, verified_by, verified_at,
  professional_classification, jurisdiction_country, jurisdiction_region, authorization_revision
) values
  ('e7110000-0000-4000-8000-000000000001', 'e7100000-0000-4000-8000-000000000003', 'certification', 'Synthetic', 'Verified trainer', current_date - 365, current_date + 365, 'verified', 'synthetic fixture', 'e7100000-0000-4000-8000-000000000007', now(), 'fitness_trainer', 'US', null, 1),
  ('e7110000-0000-4000-8000-000000000002', 'e7100000-0000-4000-8000-000000000004', 'certification', 'Synthetic', 'Verified nutritionist', current_date - 365, current_date + 365, 'verified', 'synthetic fixture', 'e7100000-0000-4000-8000-000000000007', now(), 'nutritionist', 'US', 'NY', 1),
  ('e7110000-0000-4000-8000-000000000003', 'e7100000-0000-4000-8000-000000000005', 'license', 'Synthetic', 'Verified nutrition coach', current_date - 365, current_date + 365, 'verified', 'synthetic fixture', 'e7100000-0000-4000-8000-000000000007', now(), 'certified_nutrition_coach', 'US', 'NY', 1),
  ('e7110000-0000-4000-8000-000000000004', 'e7100000-0000-4000-8000-000000000009', 'certification', 'Synthetic', 'Wrong-class credential', current_date - 365, current_date + 365, 'verified', 'synthetic fixture', 'e7100000-0000-4000-8000-000000000007', now(), 'nutritionist', 'US', 'NY', 1),
  ('e7110000-0000-4000-8000-000000000005', 'e7100000-0000-4000-8000-000000000010', 'certification', 'Synthetic', 'Pending trainer', current_date - 10, current_date + 365, 'pending', '', null, null, 'fitness_trainer', 'US', null, 1),
  ('e7110000-0000-4000-8000-000000000006', 'e7100000-0000-4000-8000-000000000011', 'license', 'Synthetic', 'Expired trainer', current_date - 365, current_date - 1, 'verified', 'synthetic fixture', 'e7100000-0000-4000-8000-000000000007', now(), 'fitness_trainer', 'US', null, 1),
  ('e7110000-0000-4000-8000-000000000007', 'e7100000-0000-4000-8000-000000000013', 'certification', 'Synthetic', 'Pending nutrition', current_date - 10, current_date + 365, 'pending', '', null, null, 'nutritionist', 'US', 'NY', 1),
  ('e7110000-0000-4000-8000-000000000008', 'e7100000-0000-4000-8000-000000000014', 'certification', 'Synthetic', 'Revised nutrition credential', current_date - 365, current_date + 365, 'verified', 'synthetic fixture', 'e7100000-0000-4000-8000-000000000007', now(), 'nutritionist', 'US', 'NY', 1),
  ('e7110000-0000-4000-8000-000000000009', 'e7100000-0000-4000-8000-000000000018', 'license', 'Synthetic', 'Revoked nutrition credential', current_date - 365, current_date + 365, 'revoked', 'synthetic fixture', 'e7100000-0000-4000-8000-000000000007', now(), 'nutritionist', 'US', 'NY', 3);

insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_by, reviewed_at
) values
  ('e7100000-0000-4000-8000-000000000003', 'fitness_training', 'fitness_trainer', 'approved', null, 'US', null, null, 'admin_role', 'e7100000-0000-4000-8000-000000000007', now()),
  ('e7100000-0000-4000-8000-000000000004', 'nutrition_education', 'nutritionist', 'approved', 'US', 'NY', 'e7110000-0000-4000-8000-000000000002', 1, 'nutrition_application', 'e7100000-0000-4000-8000-000000000007', now()),
  ('e7100000-0000-4000-8000-000000000005', 'fitness_training', 'fitness_trainer', 'approved', null, 'US', null, null, 'admin_role', 'e7100000-0000-4000-8000-000000000007', now()),
  ('e7100000-0000-4000-8000-000000000005', 'nutrition_education', 'certified_nutrition_coach', 'approved', 'US', 'NY', 'e7110000-0000-4000-8000-000000000003', 1, 'nutrition_application', 'e7100000-0000-4000-8000-000000000007', now()),
  ('e7100000-0000-4000-8000-000000000009', 'fitness_training', 'fitness_trainer', 'approved', null, 'US', null, null, 'admin_role', 'e7100000-0000-4000-8000-000000000007', now()),
  ('e7100000-0000-4000-8000-000000000010', 'fitness_training', 'fitness_trainer', 'approved', null, 'US', null, null, 'admin_role', 'e7100000-0000-4000-8000-000000000007', now()),
  ('e7100000-0000-4000-8000-000000000011', 'fitness_training', 'fitness_trainer', 'approved', null, 'US', null, null, 'admin_role', 'e7100000-0000-4000-8000-000000000007', now()),
  ('e7100000-0000-4000-8000-000000000012', 'fitness_training', 'fitness_trainer', 'approved', null, 'US', null, null, 'admin_role', 'e7100000-0000-4000-8000-000000000007', now()),
  ('e7100000-0000-4000-8000-000000000013', 'nutrition_education', 'nutritionist', 'requested', 'US', 'NY', null, null, 'nutrition_application', null, null),
  ('e7100000-0000-4000-8000-000000000014', 'nutrition_education', 'nutritionist', 'approved', 'US', 'NY', 'e7110000-0000-4000-8000-000000000008', 2, 'nutrition_application', 'e7100000-0000-4000-8000-000000000007', now()),
  ('e7100000-0000-4000-8000-000000000018', 'nutrition_education', 'nutritionist', 'approved', 'US', 'NY', 'e7110000-0000-4000-8000-000000000009', 3, 'nutrition_application', 'e7100000-0000-4000-8000-000000000007', now());

-- The current membership gate rejects legacy test entitlement rows alone.
-- These house grants and confirmations exist only within this rolled-back test.
update auth.users set email_confirmed_at=now() where email like 'share-%@test.invalid';
insert into public.gymx2_house_accounts(member_id,tier,grant_reason)
select p.id, case when p.role='coach' then 'coach_nutritionist' else 'regular' end, 'synthetic sharing fixture'
from public.profiles p
where p.id::text like 'e7100000-0000-4000-8000-%'
  and p.id not in ('e7100000-0000-4000-8000-000000000002','e7100000-0000-4000-8000-000000000007',
   'e7100000-0000-4000-8000-000000000008','e7100000-0000-4000-8000-000000000016','e7100000-0000-4000-8000-000000000017');

-- Activated nutrition professionals must satisfy the canonical current
-- professional membership / good-standing function in addition to the account gate.
-- The house fixture alone intentionally does not satisfy this production predicate.
insert into public.platform_memberships (
  member_id,tier,stripe_subscription_id,stripe_customer_id,stripe_price_id,status,current_period_end
) values
  ('e7100000-0000-4000-8000-000000000004','nutritionist','share-nutrition-sub-fixture','share-nutrition-customer-fixture','share-nutrition-price-fixture','active',now()+interval '30 days'),
  ('e7100000-0000-4000-8000-000000000005','coach_nutritionist','share-dual-sub-fixture','share-dual-customer-fixture','share-dual-price-fixture','active',now()+interval '30 days');

create temporary table share_test_campaigns (
  campaign_id uuid primary key,
  campaign_key text not null,
  status text not null,
  starts_at timestamptz,
  ends_at timestamptz,
  disclosure_state text not null
);
insert into share_test_campaigns values
  ('e7200000-0000-4000-8000-000000000001', 'elig-member', 'active', null, null, 'approved'),
  ('e7200000-0000-4000-8000-000000000002', 'elig-coach', 'active', null, null, 'approved'),
  ('e7200000-0000-4000-8000-000000000003', 'elig-nutrition', 'active', null, null, 'approved'),
  ('e7200000-0000-4000-8000-000000000004', 'elig-dual', 'active', null, null, 'approved'),
  ('e7200000-0000-4000-8000-000000000005', 'elig-dual-excluded', 'active', null, null, 'approved'),
  ('e7200000-0000-4000-8000-000000000006', 'elig-affiliate', 'active', null, null, 'approved'),
  ('e7200000-0000-4000-8000-000000000007', 'elig-trainer-rule', 'active', null, null, 'approved'),
  ('e7200000-0000-4000-8000-000000000008', 'elig-future-active', 'active', now() + interval '1 day', null, 'approved'),
  ('e7200000-0000-4000-8000-000000000009', 'elig-expired-active', 'active', null, now() - interval '1 day', 'approved'),
  ('e7200000-0000-4000-8000-000000000010', 'elig-started-scheduled', 'scheduled', now() - interval '1 day', now() + interval '1 day', 'approved'),
  ('e7200000-0000-4000-8000-000000000011', 'elig-paused', 'paused', null, null, 'approved'),
  ('e7200000-0000-4000-8000-000000000012', 'elig-archived', 'archived', null, null, 'approved'),
  ('e7200000-0000-4000-8000-000000000013', 'elig-future-scheduled', 'scheduled', now() + interval '1 day', null, 'approved'),
  ('e7200000-0000-4000-8000-000000000014', 'elig-disclosure-pending', 'active', null, null, 'unavailable_pending_review'),
  ('e7200000-0000-4000-8000-000000000015', 'elig-expired-status', 'expired', null, null, 'approved');

insert into public.sharing_campaigns (id, campaign_key, created_by)
select campaign_id, campaign_key, 'e7100000-0000-4000-8000-000000000007'
from share_test_campaigns;
insert into public.sharing_campaign_versions (
  campaign_id, version_no, title, summary, message_snapshot, disclosure_state, created_by
)
select campaign_id, 1, campaign_key, 'Synthetic campaign summary', 'Synthetic campaign message',
  disclosure_state, 'e7100000-0000-4000-8000-000000000007'
from share_test_campaigns;
insert into private.sharing_version_reviews(version_id, decision, reviewed_by, reason)
select id,'commission','e7100000-0000-4000-8000-000000000007','synthetic approved fixture'
from public.sharing_campaign_versions where disclosure_state='approved';
update public.sharing_campaigns c
set status = f.status, starts_at = f.starts_at, ends_at = f.ends_at, published_version_no = 1
from share_test_campaigns f where f.campaign_id = c.id;

insert into public.sharing_campaign_audiences (campaign_id, audience_key, effect, updated_by)
values
  ('e7200000-0000-4000-8000-000000000001', 'member', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000002', 'coach', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000003', 'nutritionist', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000004', 'dual', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000005', 'coach', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000005', 'nutritionist', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000005', 'dual', 'exclude', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000006', 'affiliate', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000007', 'coach', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000008', 'member', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000009', 'member', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000010', 'member', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000011', 'member', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000012', 'member', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000013', 'member', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000014', 'member', 'include', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000015', 'member', 'include', 'e7100000-0000-4000-8000-000000000007');

insert into public.sharing_campaign_credential_rules
  (campaign_id, rule_type, professional_classification, created_by)
values
  ('e7200000-0000-4000-8000-000000000007', 'verified_coach_credential', 'fitness_trainer', 'e7100000-0000-4000-8000-000000000007'),
  ('e7200000-0000-4000-8000-000000000003', 'verified_nutrition_authorization', null, 'e7100000-0000-4000-8000-000000000007');

insert into public.sharing_campaign_channels (
  campaign_id, channel_key, enabled, quick_share, copy_message_share, native_share, copy_link, updated_by
) values (
  'e7200000-0000-4000-8000-000000000002', 'facebook', true, true, true, true, true,
  'e7100000-0000-4000-8000-000000000007'
);


select is(
  has_function_privilege('anon', 'public.list_my_share_campaigns(integer,timestamptz,uuid)', 'EXECUTE'),
  false,
  'anonymous role cannot execute the self campaign RPC'
);
select is(
  has_function_privilege('service_role', 'public.list_my_share_campaigns(integer,timestamptz,uuid)', 'EXECUTE'),
  false,
  'service role cannot execute the self campaign RPC'
);
select is(
  has_function_privilege('anon', 'public.list_my_share_campaign_channels(uuid)', 'EXECUTE'),
  false,
  'anonymous role cannot execute the self channel RPC'
);
select is(
  has_function_privilege('service_role', 'public.list_my_share_campaign_channels(uuid)', 'EXECUTE'),
  false,
  'service role cannot execute the self channel RPC'
);

-- Master-off is the registry default. Test a paid member and the authenticated null-uid path.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaigns()), 0::bigint,
  'master-off returns no self campaign data');
select is((select count(*) from public.list_my_share_campaign_channels(
  'e7200000-0000-4000-8000-000000000002')), 0::bigint,
  'master-off returns no channel data');
select throws_ok('select * from public.list_my_share_campaigns(null)', '22023', null,
  'self campaign list rejects a null page limit');
select throws_ok(
  $$select * from public.list_my_share_campaigns(25, null, 'e7200000-0000-4000-8000-000000000001')$$,
  '22023', null, 'self campaign list rejects an incomplete cursor'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok('select * from public.list_my_share_campaigns()', '42501', 'Authentication required',
  'self campaign list rejects a missing auth.uid');
select throws_ok(
  $$select * from public.list_my_share_campaign_channels('e7200000-0000-4000-8000-000000000002')$$,
  '42501', 'Authentication required', 'self channel query rejects a missing auth.uid'
);
reset role;

-- Exercise the normal Admin authoring path: its immutable version remains disclosure-unavailable.
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
create temporary table share_admin_campaign_id (id uuid);
grant select on share_admin_campaign_id to authenticated;
insert into share_admin_campaign_id
select public.admin_sharing_create_campaign('elig-admin-created', now() - interval '1 day', now() + interval '1 day');
select public.admin_sharing_append_campaign_version(
  (select id from share_admin_campaign_id), 0, 'Admin-created unavailable', '',
  'No approved disclosure yet', null, null
);
select public.admin_sharing_set_campaign_state(
  (select id from share_admin_campaign_id), 1, 'active',
  now() - interval '1 hour', now() + interval '1 day'
);

-- Global engine is explicitly off. A lower-scope enable cannot turn it on.
select public.admin_sharing_set_feature_override('engine', 'global', '', false);
select public.admin_sharing_set_feature_override('engine', 'role', 'member', true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaigns()), 0::bigint,
  'member role enable cannot bypass global engine-off');
reset role;

set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
select public.admin_sharing_set_feature_override('engine', 'global', '', true);
select public.admin_sharing_set_feature_override('multiple_active_campaigns', 'global', '', true);

-- Paid and unpaid member access, plus the professional-registration applicant gate.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000002","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000001'),
  'unpaid member cannot see member campaign');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000016","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000001'),
  'revoked platform test entitlement cannot grant member audience');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000017","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000001'),
  'expired active membership cannot grant member audience');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000015","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000001'),
  'paid member with a pending professional registration plan has no member base audience');
reset role;

-- Self-registered pre-activation professionals cannot use role campaigns. Legacy coaches without
-- an activation row retain their existing capability-based audience.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000002'),
  'pre-activation coach cannot use coach campaign');
select ok(exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000006'),
  'approved affiliate audience remains independent during coach activation');
reset role;
update public.coach_activations set onboarding_completed_at = now(), activated_at = now()
where coach_id = 'e7100000-0000-4000-8000-000000000003';
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select ok(exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000002'),
  'activated self-registered coach can use coach campaign');
select ok(exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000007'),
  'verified owner trainer credential satisfies trainer rule');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000009","role":"authenticated"}';
select ok(exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000002'),
  'legacy coach without activation row retains coach audience');
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000007'),
  'verified nutrition-class credential cannot satisfy trainer rule');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000010","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000007'),
  'pending trainer credential cannot satisfy trainer rule');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000011","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000007'),
  'expired trainer credential cannot satisfy trainer rule');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000012","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000007'),
  'another coach credential cannot satisfy trainer rule');
reset role;

-- Nutrition access requires the existing approved, revision-bound capability.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000004","role":"authenticated"}';
select ok(exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000003'),
  'activated nutrition professional with matching credential revision is eligible');
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000002'),
  'nutrition capability alone does not grant coach audience');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000013","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000003'),
  'pending nutrition authorization receives no nutrition audience');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000014","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000003'),
  'revised nutrition credential no longer matches approved capability revision');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000018","role":"authenticated"}';
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000003'),
  'revoked nutrition credential cannot satisfy approved capability');
reset role;

-- Dual professionals match ordinary coach/nutrition audiences unless explicitly excluded.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000005","role":"authenticated"}';
select ok((select count(*) from public.list_my_share_campaigns()
  where campaign_id in ('e7200000-0000-4000-8000-000000000002', 'e7200000-0000-4000-8000-000000000003')) = 2,
  'dual professional matches coach and nutrition campaigns');
select ok(exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000004'),
  'dual professional matches explicit dual audience');
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000005'),
  'explicit dual exclusion precedes coach and nutrition includes');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000006","role":"authenticated"}';
select ok(exists (select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000006'),
  'member affiliate receives affiliate audience');
select ok(not exists (select 1 from public.list_my_share_campaigns()
  where campaign_id in ('e7200000-0000-4000-8000-000000000002', 'e7200000-0000-4000-8000-000000000003')),
  'affiliate entitlement does not grant professional audiences');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaigns()), 0::bigint,
  'Admin affiliate is denied sharing audiences');
select is((select count(*) from public.list_my_share_campaign_channels(
  'e7200000-0000-4000-8000-000000000002')), 0::bigint,
  'Admin affiliate is denied channel projection');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000008","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaigns()), 0::bigint,
  'moderator affiliate is denied sharing audiences');
reset role;


-- All campaign fixtures use immutable approved versions, so role, credential, date and flag paths
-- are reachable even while the normal Admin writer intentionally leaves disclosure unavailable.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000001","role":"authenticated"}';
select ok(exists (
  select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000001'
), 'paid member sees member campaign');
select ok(not exists (
  select 1 from public.list_my_share_campaigns()
  where campaign_id = (select id from share_admin_campaign_id)
), 'Admin-created disclosure-unavailable campaign is hidden');
select ok(exists (
  select 1 from public.list_my_share_campaigns()
  where campaign_id = 'e7200000-0000-4000-8000-000000000010'
), 'started scheduled campaign is eligible');
select ok(not exists (select 1 from public.list_my_share_campaigns() where campaign_id in (
  'e7200000-0000-4000-8000-000000000008', 'e7200000-0000-4000-8000-000000000009',
  'e7200000-0000-4000-8000-000000000011', 'e7200000-0000-4000-8000-000000000012',
  'e7200000-0000-4000-8000-000000000013', 'e7200000-0000-4000-8000-000000000014',
  'e7200000-0000-4000-8000-000000000015'
)), 'future, expired, paused, archived, future-scheduled and disclosure-pending campaigns stay hidden');
select is((select count(*) from public.list_my_share_campaigns(1)), 1::bigint,
  'self campaign pagination respects the requested page size');
select ok(not exists (
  select 1
  from public.list_my_share_campaigns(
    1,
    (select created_at from public.list_my_share_campaigns(1)),
    (select campaign_id from public.list_my_share_campaigns(1))
  ) next_page
  where next_page.campaign_id = (select campaign_id from public.list_my_share_campaigns(1))
), 'keyset pagination advances past the prior campaign');
reset role;

-- The self channel projection requires a campaign row, channel flag and matching method flag.
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaign_channels(
  'e7200000-0000-4000-8000-000000000002')), 0::bigint,
  'channels stay hidden until a global channel and method enable exists');
select is((select count(*) from public.list_my_share_campaign_channels(
  'e7200000-0000-4000-8000-000000000099')), 0::bigint,
  'unknown campaign channel query returns no options');
reset role;

set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
select public.admin_sharing_set_feature_override('channel_enabled', 'global', '', true);
select public.admin_sharing_set_feature_override('quick_share', 'global', '', true);
select public.admin_sharing_set_campaign_channel(
  'e7200000-0000-4000-8000-000000000002', 'facebook', true, true, false, false, false
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaign_channels(
  'e7200000-0000-4000-8000-000000000002')), 1::bigint,
  'enabled channel and quick-share method are projected');
reset role;

set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
select public.admin_sharing_set_campaign_channel(
  'e7200000-0000-4000-8000-000000000002', 'facebook', false, true, false, false, false
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaign_channels(
  'e7200000-0000-4000-8000-000000000002')), 0::bigint,
  'disabled campaign channel configuration returns no options');
reset role;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
select public.admin_sharing_set_campaign_channel(
  'e7200000-0000-4000-8000-000000000002', 'facebook', true, true, false, false, false
);
select public.admin_sharing_set_feature_override(
  'channel_enabled', 'campaign', 'e7200000-0000-4000-8000-000000000002', false
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaign_channels(
  'e7200000-0000-4000-8000-000000000002')), 0::bigint,
  'campaign-scope channel disable returns no options');
reset role;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
select public.admin_sharing_set_feature_override(
  'channel_enabled', 'campaign', 'e7200000-0000-4000-8000-000000000002', true
);
select public.admin_sharing_set_feature_override('channel_enabled', 'channel', 'facebook', false);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaign_channels(
  'e7200000-0000-4000-8000-000000000002')), 0::bigint,
  'channel-scope disable returns no options');
reset role;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
select public.admin_sharing_set_feature_override('channel_enabled', 'channel', 'facebook', true);
select public.admin_sharing_set_feature_override(
  'quick_share', 'campaign', 'e7200000-0000-4000-8000-000000000002', false
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaign_channels(
  'e7200000-0000-4000-8000-000000000002')), 0::bigint,
  'disabled quick-share method returns no options');
reset role;

-- A disabled scope on any matched class wins, including the affiliate class on a Coach affiliate.
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
select public.admin_sharing_set_feature_override('campaign_library', 'role', 'coach', true);
select public.admin_sharing_set_feature_override('campaign_library', 'role', 'affiliate', false);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaigns()), 0::bigint,
  'affiliate role disable wins even when coach role is enabled');
reset role;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
select public.admin_sharing_set_feature_override('campaign_library', 'role', 'affiliate', true);
select public.admin_sharing_set_feature_override('campaign_library', 'user', 'e7100000-0000-4000-8000-000000000003', false);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaigns()), 0::bigint,
  'individual user disable blocks an otherwise eligible user');
reset role;

-- Single-campaign mode enforces priority on both list and direct content lookup.
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000007","role":"authenticated"}';
select public.admin_sharing_set_feature_override('multiple_active_campaigns','global','',false);
update public.sharing_campaigns set priority=1000,featured=true where id='e7200000-0000-4000-8000-000000000004';
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7100000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select count(*) from public.list_my_share_campaigns()), 1::bigint, 'single campaign mode returns only the top eligible campaign');
select is((select campaign_id from public.list_my_share_campaigns()), 'e7200000-0000-4000-8000-000000000004'::uuid, 'single campaign mode honors featured priority');
select is(public.my_sharing_experience('e7200000-0000-4000-8000-000000000002'), '{}'::jsonb, 'direct lower-priority campaign experience is unavailable');
reset role;

select * from finish();
rollback;
