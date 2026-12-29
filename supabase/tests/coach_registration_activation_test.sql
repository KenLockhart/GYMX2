-- Coach self-registration, activation and per-credential review (spec section 11).
begin;
select plan(94);

set local role service_role;
insert into storage.objects (bucket_id, name, owner, metadata) values
  ('coach-photos', 'c0ac0000-0000-4000-8000-0000000000c1/20000000-0000-4000-8000-000000000001.jpg', 'c0ac0000-0000-4000-8000-0000000000c1', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'c0ac0000-0000-4000-8000-0000000000c2/20000000-0000-4000-8000-000000000001.jpg', 'c0ac0000-0000-4000-8000-0000000000c2', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'c0ac0000-0000-4000-8000-0000000000c3/20000000-0000-4000-8000-000000000001.jpg', 'c0ac0000-0000-4000-8000-0000000000c3', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'c0ac0000-0000-4000-8000-0000000000c4/20000000-0000-4000-8000-000000000001.jpg', 'c0ac0000-0000-4000-8000-0000000000c4', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'c0ac0000-0000-4000-8000-0000000000d1/20000000-0000-4000-8000-000000000001.jpg', 'c0ac0000-0000-4000-8000-0000000000d1', '{"mimetype":"image/jpeg","size":1024}'::jsonb);
reset role;

create function pg_temp.valid_coach_draft() returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'headline', 'Strength coaching',
    'location', 'New York',
    'formats', jsonb_build_array('online'),
    'experienceYears', 0,
    'specialties', jsonb_build_array('Strength'),
    'identity', 'woman',
    'about', jsonb_build_object(
      'intro', 'I help people build strength with patient coaching, thoughtful plans, and steady progress.'
    ),
    'populations', jsonb_build_array(jsonb_build_object('label', 'Complete beginners')),
    'style', jsonb_build_object(
      'motivation', jsonb_build_object('primary', 'encouraging'),
      'structure', jsonb_build_object('primary', 'moderate'),
      'communication', jsonb_build_object('primary', 'educational'),
      'accountability', jsonb_build_object('primary', 'weekly'),
      'relationship', jsonb_build_object('primary', 'mentor')
    ),
    'loveLanguages', jsonb_build_object('primary', 'encouragement'),
    'coaching', jsonb_build_object('included', jsonb_build_array('Personalized training plans')),
    'packages', jsonb_build_array(jsonb_build_object(
      'name', 'Starter', 'kind', 'monthly', 'priceCents', 10000
    )),
    'policies', jsonb_build_object('cancellation', 'Cancel any time with notice.')
  );
$$;
grant execute on function pg_temp.valid_coach_draft() to authenticated;

-- Test helper (rolled back with the test): a credential id by its unique title.
create function public._t_cred(target_title text) returns uuid
language sql stable security definer set search_path = '' as $tf$
  select id from public.coach_credentials where title = target_title;
$tf$;
grant execute on function public._t_cred(text) to authenticated;

-- People -------------------------------------------------------------------------------------------
-- a1 admin, m1 member, c1..c4 Coach applicants, c5 unverified applicant, c6 unpaid applicant,
-- l1 Coach made by an Admin before this change (no self-service registration).
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('c0ac0000-0000-4000-8000-0000000000a1', 'reg-admin@example.test', now(), '{"display_name":"Admin","account_type":"member"}'),
  ('c0ac0000-0000-4000-8000-0000000000b1', 'reg-member@example.test', now(), '{"display_name":"Member","account_type":"member"}'),
  ('c0ac0000-0000-4000-8000-0000000000c1', 'reg-coach1@example.test', now(), '{"display_name":"Coach One","account_type":"coach"}'),
  ('c0ac0000-0000-4000-8000-0000000000c2', 'reg-coach2@example.test', now(), '{"display_name":"Coach Two","account_type":"coach"}'),
  ('c0ac0000-0000-4000-8000-0000000000c3', 'reg-coach3@example.test', now(), '{"display_name":"Coach Three","account_type":"coach"}'),
  ('c0ac0000-0000-4000-8000-0000000000c4', 'reg-coach4@example.test', now(), '{"display_name":"Coach Four","account_type":"coach"}'),
  ('c0ac0000-0000-4000-8000-0000000000c5', 'reg-coach5@example.test', null, '{"display_name":"Coach Five","account_type":"coach"}'),
  ('c0ac0000-0000-4000-8000-0000000000c6', 'reg-coach6@example.test', now(), '{"display_name":"Coach Six","account_type":"coach"}'),
  ('c0ac0000-0000-4000-8000-0000000000d1', 'reg-legacy@example.test', now(), '{"display_name":"Legacy","account_type":"member"}');
update public.profiles set role = 'admin' where id = 'c0ac0000-0000-4000-8000-0000000000a1';
update public.profiles set role = 'coach' where id = 'c0ac0000-0000-4000-8000-0000000000d1';
insert into public.coach_profiles_public (coach_id, data, photo_path)
values ('c0ac0000-0000-4000-8000-0000000000d1', '{"headline":"Legacy"}', 'c0ac0000-0000-4000-8000-0000000000d1/20000000-0000-4000-8000-000000000001.jpg');

-- Paid Coach memberships, as the Stripe webhook sync would write them (c6 never pays; c5 pays but
-- has not verified the email; c4 uses an Admin test grant).
insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id, status, current_period_end
)
select id, 'coach', 'sub_reg_' || right(id::text, 2), 'cus_reg_' || right(id::text, 2), 'price_coach_40', 'active', now() + interval '30 days'
from (values
  ('c0ac0000-0000-4000-8000-0000000000c1'::uuid), ('c0ac0000-0000-4000-8000-0000000000c2'::uuid),
  ('c0ac0000-0000-4000-8000-0000000000c3'::uuid), ('c0ac0000-0000-4000-8000-0000000000c5'::uuid)
) as paid(id);
insert into public.platform_test_entitlements (member_id, tier, grant_reason, granted_by)
values ('c0ac0000-0000-4000-8000-0000000000c4', 'coach', 'QA coach registration', 'c0ac0000-0000-4000-8000-0000000000a1');

-- 1. Registration keeps the Coach role choice and checks payment and email server-side -------------
select is((select role::text from public.profiles where id = 'c0ac0000-0000-4000-8000-0000000000c1'), 'member',
  'a Coach applicant is not a Coach before payment and verification');

set local role service_role;
select is((select outcome from public.reserve_platform_checkout('c0ac0000-0000-4000-8000-0000000000c6', 'coach', null, 'reg-coach6@example.test')),
  'reserved', 'an unpaid Coach applicant can reserve a Coach checkout');
select is((select outcome from public.reserve_platform_checkout('c0ac0000-0000-4000-8000-0000000000c6', 'coach', null, 'reg-coach6@example.test')),
  'pending', 'a second Coach checkout request reuses the open reservation (no duplicate charge)');
select is((select outcome from public.reserve_platform_checkout('c0ac0000-0000-4000-8000-0000000000c1', 'coach', null, null)),
  'subscription_pending', 'a paid Coach cannot open another Coach checkout');
select is((select outcome from public.reserve_platform_checkout('c0ac0000-0000-4000-8000-0000000000c4', 'coach', null, null)),
  'already_entitled', 'a Coach test grant cannot open a Coach checkout');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c6","role":"authenticated"}';
select is(public.complete_coach_registration(), 'payment_required', 'registration without payment is refused');
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c5","role":"authenticated"}';
select is(public.complete_coach_registration(), 'email_unverified', 'registration without a verified email is refused');
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is(public.complete_coach_registration(), 'not_applicant', 'a Member who did not choose Coach cannot register as a Coach');
select throws_ok($$select public.activate_coach_account()$$, '42501', 'Coach access required',
  'a Member cannot activate a Coach account');
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c1","role":"authenticated"}';
select is(public.complete_coach_registration(), 'registered', 'a verified, paid Coach applicant registers');
select is(public.complete_coach_registration(), 'registered', 'registration is idempotent');
reset role;

select is((select role::text from public.profiles where id = 'c0ac0000-0000-4000-8000-0000000000c1'), 'coach',
  'registration preserves the Coach role choice');
select is((select role::text from public.profiles where id = 'c0ac0000-0000-4000-8000-0000000000c6'), 'member',
  'the unpaid applicant stays an applicant');
select is((select role::text from public.profiles where id = 'c0ac0000-0000-4000-8000-0000000000c5'), 'member',
  'the unverified applicant stays an applicant');
select ok((select activated_at is null and onboarding_completed_at is null from public.coach_activations
  where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'), 'a registered Coach is not active until onboarding is done');
select is((select count(*)::int from public.coach_professional_capabilities
  where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1' and capability = 'fitness_training' and status = 'requested'),
  1, 'trainer tools wait for activation');

-- 2. A Coach without credentials completes onboarding and becomes active ---------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c1","role":"authenticated"}';
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Finish your profile and add a photo first',
  'activation needs the onboarding profile');
insert into public.coach_profile_drafts (coach_id, data, photo_path)
values ('c0ac0000-0000-4000-8000-0000000000c1', pg_temp.valid_coach_draft(), 'c0ac0000-0000-4000-8000-0000000000c1/20000000-0000-4000-8000-000000000001.jpg');
select is(public.activate_coach_account(), 'activated', 'a Coach with no credentials activates');
select is(public.activate_coach_account(), 'active', 'activation is idempotent');
reset role;
select ok((select activated_at is not null and onboarding_completed_at is not null from public.coach_activations
  where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'), 'activation and onboarding are recorded');
select is((select count(*)::int from public.coach_credentials where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  0, 'no credential was needed');
select is((select data from public.coach_profiles_public where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  pg_temp.valid_coach_draft() - 'identity', 'activation publishes the profile without the private identity answer');
select is((select status from public.coach_profile_drafts where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  'approved', 'the draft is marked published');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  1, 'members see the activated Coach profile');
select ok(exists (select 1 from public.list_trainer_profiles() where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  'the activated Coach appears in trainer discovery');
select ok(exists (select 1 from public.list_trainer_profiles() where coach_id = 'c0ac0000-0000-4000-8000-0000000000d1')
  or not exists (select 1 from public.coach_professional_capabilities where coach_id = 'c0ac0000-0000-4000-8000-0000000000d1'),
  'Admin-made Coaches keep their existing discovery rules');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'c0ac0000-0000-4000-8000-0000000000d1'),
  1, 'Admin-made Coaches stay visible without a Coach fee');
reset role;

-- Later edits publish right away for an activated Coach.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c1","role":"authenticated"}';
update public.coach_profile_drafts set data = jsonb_set(
  pg_temp.valid_coach_draft(), '{headline}', to_jsonb('Strength and conditioning'::text), true
)
where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1';
select lives_ok($$select public.publish_my_coach_profile()$$, 'an activated Coach publishes an edit directly');
reset role;
select is((select data->>'headline' from public.coach_profiles_public where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  'Strength and conditioning', 'the edit is public');

-- 3. A Coach with pending credentials can become active --------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c2","role":"authenticated"}';
select is(public.complete_coach_registration(), 'registered', 'second Coach registers');
insert into public.coach_credentials (coach_id, kind, organization, title, document_path) values
  ('c0ac0000-0000-4000-8000-0000000000c2', 'certification', 'NSCA', 'CSCS', 'c0ac0000-0000-4000-8000-0000000000c2/a.pdf'),
  ('c0ac0000-0000-4000-8000-0000000000c2', 'certification', 'ACE', 'CPT', 'c0ac0000-0000-4000-8000-0000000000c2/b.pdf'),
  ('c0ac0000-0000-4000-8000-0000000000c2', 'cpr_aed', 'Red Cross', 'CPR', 'c0ac0000-0000-4000-8000-0000000000c2/c.pdf');
select lives_ok($$select public.request_credential_verification(public._t_cred('CSCS'))$$, 'credential one sent for review');
select lives_ok($$select public.request_credential_verification(public._t_cred('CPT'))$$, 'credential two sent for review');
select lives_ok($$select public.request_credential_verification(public._t_cred('CPR'))$$, 'credential three sent for review');
insert into public.coach_profile_drafts (coach_id, data, photo_path)
values ('c0ac0000-0000-4000-8000-0000000000c2', pg_temp.valid_coach_draft(), 'c0ac0000-0000-4000-8000-0000000000c2/20000000-0000-4000-8000-000000000001.jpg');
select is(public.activate_coach_account(), 'activated', 'a Coach with pending credentials activates');
select is((select count(*)::int from public.notifications where type = 'credential_received'),
  3, 'the Coach is told each submission was received');
reset role;

-- 4. Unapproved credentials stay private --------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.public_coach_credentials('c0ac0000-0000-4000-8000-0000000000c2')),
  0, 'pending credentials are not public');
select is((select count(*)::int from public.coach_credentials), 0, 'members cannot read credential rows');
select ok(not exists (select 1 from public.verified_coaches() where coach_id = 'c0ac0000-0000-4000-8000-0000000000c2'),
  'pending credentials do not count in the verified search filter');
reset role;

-- 5. Multiple credentials are reviewed independently; approval publishes automatically --------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c2","role":"authenticated"}';
select throws_ok($$select public.review_credential(public._t_cred('CSCS'), 'approve', 'self', '', '')$$,
  '42501', 'Only admins verify credentials', 'a Coach cannot approve their own credential');
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000a1","role":"authenticated"}';
select throws_ok($$select public.review_credential(public._t_cred('CSCS'), 'approve', '', '', '')$$,
  'P0001', 'Say where you checked it', 'approval needs a source');
select lives_ok($$select public.review_credential(public._t_cred('CSCS'), 'approve', 'NSCA online lookup', '', 'Matched certificate number')$$,
  'Admin approves credential one');
select lives_ok($$select public.review_credential(public._t_cred('CPT'), 'request_info', '', 'Upload the back of the card', 'Front only')$$,
  'Admin asks for more information on credential two');
select throws_ok($$select public.review_credential(public._t_cred('CPT'), 'request_info', '', '', '')$$,
  'P0001', 'Tell the coach what is needed', 'asking for information needs a note for the Coach');
reset role;
select is((select string_agg(title || '=' || status, ',' order by title) from public.coach_credentials where coach_id = 'c0ac0000-0000-4000-8000-0000000000c2'),
  'CPR=pending,CPT=info_requested,CSCS=verified',
  'each credential keeps its own status');
select is((select count(*)::int from public.credential_events where action = 'note'),
  2, 'internal review notes are recorded in the audit history');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is((select string_agg(title || ':' || display_status, ',') from public.public_coach_credentials('c0ac0000-0000-4000-8000-0000000000c2')),
  'CSCS:verified', 'only the approved credential is public, with the verified indicator');
select ok(exists (select 1 from public.verified_coaches() where coach_id = 'c0ac0000-0000-4000-8000-0000000000c2'),
  'the approved certification counts in the verified search filter');
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c2","role":"authenticated"}';
select is((select count(*)::int from public.credential_events), 0, 'the Coach cannot read internal review notes');
select is((select admin_note from public.coach_credentials where id = public._t_cred('CPT')),
  'Upload the back of the card', 'the Coach sees the feedback meant for them');
select is((select count(*)::int from public.notifications where type in ('credential_approved', 'credential_info_requested')),
  2, 'the Coach is notified of the approval and the information request');
-- Provide more information: change the document and send it again.
update public.coach_credentials set document_path = 'c0ac0000-0000-4000-8000-0000000000c2/b2.pdf'
where id = public._t_cred('CPT');
select lives_ok($$select public.request_credential_verification(public._t_cred('CPT'))$$,
  'the Coach resubmits after providing more information');
reset role;

-- 6. Approval does not alter membership or account activation -------------------------------------
select is((select status || ':' || tier || ':' || state_revision from public.platform_memberships where member_id = 'c0ac0000-0000-4000-8000-0000000000c2'),
  'active:coach:0', 'credential review left the membership untouched');
select ok((select activated_at is not null from public.coach_activations where coach_id = 'c0ac0000-0000-4000-8000-0000000000c2'),
  'credential review left activation untouched');

-- 7. Revoked or expired credentials leave public display ---------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000a1","role":"authenticated"}';
select lives_ok($$select public.review_credential(public._t_cred('CPR'), 'approve', 'Red Cross lookup', '', '')$$,
  'Admin approves the CPR credential');
select lives_ok($$select public.review_credential(public._t_cred('CSCS'), 'revoke', '', 'Certificate withdrawn by issuer', '')$$,
  'Admin revokes credential one');
reset role;
-- Editing details resets review, so set the past expiry first and restore the approval after.
update public.coach_credentials set expires_on = current_date - 1, issued_on = current_date - 400
where id = public._t_cred('CPR');
update public.coach_credentials set status = 'verified', verified_at = now()
where id = public._t_cred('CPR');
select is((select status from public.coach_credentials where id = public._t_cred('CPR')),
  'verified', 'the CPR credential is approved but past its expiry date');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.public_coach_credentials('c0ac0000-0000-4000-8000-0000000000c2')),
  0, 'revoked and expired credentials are not public');
reset role;
select is((select role::text || ':' || (a.activated_at is not null)::text from public.profiles p
  join public.coach_activations a on a.coach_id = p.id where p.id = 'c0ac0000-0000-4000-8000-0000000000c2'),
  'coach:true', 'revocation does not deactivate the Coach');

-- 8. A Coach with rejected credentials remains active -------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c3","role":"authenticated"}';
select is(public.complete_coach_registration(), 'registered', 'third Coach registers');
insert into public.coach_credentials (coach_id, kind, organization, title, document_path) values
  ('c0ac0000-0000-4000-8000-0000000000c3', 'certification', 'Unknown', 'Online cert', 'c0ac0000-0000-4000-8000-0000000000c3/a.pdf');
select lives_ok($$select public.request_credential_verification(public._t_cred('Online cert'))$$, 'sent for review');
insert into public.coach_profile_drafts (coach_id, data, photo_path)
values ('c0ac0000-0000-4000-8000-0000000000c3', pg_temp.valid_coach_draft(), 'c0ac0000-0000-4000-8000-0000000000c3/20000000-0000-4000-8000-000000000001.jpg');
select is(public.activate_coach_account(), 'activated', 'third Coach activates');
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000a1","role":"authenticated"}';
select lives_ok($$select public.verify_credential(public._t_cred('Online cert'), false, '', 'Issuer not recognised')$$,
  'the older Admin entry point still rejects');
reset role;
select is((select status from public.coach_credentials where id = public._t_cred('Online cert')), 'rejected', 'credential rejected');
select ok((select activated_at is not null from public.coach_activations where coach_id = 'c0ac0000-0000-4000-8000-0000000000c3'),
  'a Coach with a rejected credential remains active');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'c0ac0000-0000-4000-8000-0000000000c3'),
  1, 'and stays published');
reset role;

-- 9. A Coach can submit credentials after activation (test-grant Coach) -----------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c4","role":"authenticated"}';
select is(public.complete_coach_registration(), 'registered', 'a Coach on an Admin test grant registers');
insert into public.coach_profile_drafts (coach_id, data, photo_path)
values ('c0ac0000-0000-4000-8000-0000000000c4', pg_temp.valid_coach_draft(), 'c0ac0000-0000-4000-8000-0000000000c4/20000000-0000-4000-8000-000000000001.jpg');
select is(public.activate_coach_account(), 'activated', 'and activates');
insert into public.coach_credentials (coach_id, kind, organization, title, document_path) values
  ('c0ac0000-0000-4000-8000-0000000000c4', 'certification', 'NASM', 'NASM CPT', 'c0ac0000-0000-4000-8000-0000000000c4/a.pdf');
select lives_ok($$select public.request_credential_verification(public._t_cred('NASM CPT'))$$,
  'a Coach submits a credential after activation');
select ok(private.has_platform_tier('c0ac0000-0000-4000-8000-0000000000c4', 'premium'),
  'the Coach membership includes Premium shopping access');
reset role;

-- 10. Legally mandated qualifications keep their restrictions ---------------------------------------
select ok(not private.has_professional_capability('c0ac0000-0000-4000-8000-0000000000c1', 'nutrition_education'),
  'activation does not grant nutrition education');
insert into public.coach_credentials (
  id, coach_id, kind, organization, title, document_path, professional_classification,
  jurisdiction_country, jurisdiction_region, status, verified_at
) values (
  'c0ac0000-0000-4000-8000-0000000c4002', 'c0ac0000-0000-4000-8000-0000000000c4', 'license', 'CA Board', 'RD',
  'c0ac0000-0000-4000-8000-0000000000c4/rd.pdf', 'registered_dietitian', 'US', 'CA', 'verified', now()
);
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source
) values (
  'c0ac0000-0000-4000-8000-0000000000c4', 'nutrition_education', 'registered_dietitian', 'approved', 'US', 'CA',
  'c0ac0000-0000-4000-8000-0000000c4002', 1, 'nutrition_application'
);
select ok(not private.has_professional_capability('c0ac0000-0000-4000-8000-0000000000c4', 'nutrition_education'),
  'a $40 Coach test grant does not authorize nutrition education');
update public.platform_test_entitlements set tier = 'coach_nutritionist'
where member_id = 'c0ac0000-0000-4000-8000-0000000000c4' and revoked_at is null;
select ok(private.has_professional_capability('c0ac0000-0000-4000-8000-0000000000c4', 'nutrition_education'),
  'the combined $75 test grant and approved licence authorize nutrition education');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000a1","role":"authenticated"}';
select lives_ok($$select public.review_credential('c0ac0000-0000-4000-8000-0000000c4002', 'revoke', '', 'Licence lapsed', '')$$,
  'Admin revokes the licence');
reset role;
select ok(not private.has_professional_capability('c0ac0000-0000-4000-8000-0000000000c4', 'nutrition_education'),
  'revoking the licence removes the licensed service');
select ok(private.has_professional_capability('c0ac0000-0000-4000-8000-0000000000c4', 'fitness_training'),
  'ordinary coaching continues');

-- 11. Membership lapse: 30 days of good standing, then the profile is hidden until paid ----------------
update public.platform_memberships set status = 'canceled' where member_id = 'c0ac0000-0000-4000-8000-0000000000c1';
select ok((select membership_lapsed_at is not null from public.coach_activations where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  'the lapse is recorded');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  1, 'the profile stays up during the 30-day grace period');
reset role;
update public.coach_activations set membership_lapsed_at = now() - interval '31 days'
where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1';
update public.platform_memberships set current_period_end = now() - interval '31 days'
where member_id = 'c0ac0000-0000-4000-8000-0000000000c1';
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  0, 'from day 31 members no longer see the profile');
select ok(not exists (select 1 from public.list_trainer_profiles() where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  'and it leaves discovery');
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000c1","role":"authenticated"}';
select ok(exists (select 1 from public.list_trainer_profiles() where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  'the Coach keeps their own trainer tools');
reset role;
update public.platform_memberships set status = 'active', current_period_end = now() + interval '30 days'
where member_id = 'c0ac0000-0000-4000-8000-0000000000c1';
set local role authenticated;
set local request.jwt.claims = '{"sub":"c0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'),
  1, 'paying again restores the profile');
reset role;

-- 12. Expiry reminders ------------------------------------------------------------------------------
set local role service_role;
select is(public.notify_expiring_credentials(), 0, 'nothing is close to expiry yet');
reset role;
update public.coach_credentials set expires_on = current_date + 10, issued_on = current_date - 300
where id = public._t_cred('Online cert');
update public.coach_credentials set status = 'verified', verified_at = now()
where id = public._t_cred('Online cert');
set local role service_role;
select is(public.notify_expiring_credentials(), 1, 'an approved credential expiring within 30 days triggers one reminder');
select is(public.notify_expiring_credentials(), 0, 'the reminder is not repeated for the same expiry date');
reset role;

-- 13. Professional plans: one subscription per plan, the combined plan covers both ------------------
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('c0ac0000-0000-4000-8000-0000000000e1', 'reg-nutri@example.test', now(),
   '{"display_name":"Nutri","account_type":"nutritionist","requested_professional_region":"NY"}'),
  ('c0ac0000-0000-4000-8000-0000000000e2', 'reg-both@example.test', now(),
   '{"display_name":"Both","account_type":"coach_nutritionist","requested_professional_region":"CA"}');
select is((select plan from public.coach_activations where coach_id = 'c0ac0000-0000-4000-8000-0000000000c1'), 'coach',
  'a registered Coach keeps the Coach plan chosen at signup');
select is(private.registration_plan('c0ac0000-0000-4000-8000-0000000000e1'), 'nutritionist',
  'a Nutritionist applicant needs the Nutritionist plan');
select is(private.registration_plan('c0ac0000-0000-4000-8000-0000000000e2'), 'coach_nutritionist',
  'a Coach + Nutritionist applicant needs one combined plan');
select is(private.registration_plan('c0ac0000-0000-4000-8000-0000000000b1'), null,
  'a Member has no professional plan');
update public.profiles set coach_requested = true, requested_professional_classification = 'fitness_trainer'
where id = 'c0ac0000-0000-4000-8000-0000000000b1';
select is(private.registration_plan('c0ac0000-0000-4000-8000-0000000000b1'), 'coach',
  'a Member who asks to coach from their profile pays the Coach plan');
update public.profiles set requested_professional_classification = 'nutritionist', requested_professional_region = 'NY'
where id = 'c0ac0000-0000-4000-8000-0000000000b1';
select is(private.registration_plan('c0ac0000-0000-4000-8000-0000000000b1'), null,
  'a nutrition request without an application stays on the reviewed path');
update public.profiles set coach_requested = false, requested_professional_classification = 'fitness_trainer', requested_professional_region = null where id = 'c0ac0000-0000-4000-8000-0000000000b1';
insert into public.platform_test_entitlements (member_id, tier, grant_reason, granted_by)
values ('c0ac0000-0000-4000-8000-0000000000e1', 'coach', 'QA wrong plan', 'c0ac0000-0000-4000-8000-0000000000a1');
select ok(not private.coach_membership_paid('c0ac0000-0000-4000-8000-0000000000e1'),
  'a Coach plan never pays for a Nutritionist plan');
insert into public.platform_test_entitlements (member_id, tier, grant_reason, granted_by)
values ('c0ac0000-0000-4000-8000-0000000000e2', 'coach_nutritionist', 'QA combined', 'c0ac0000-0000-4000-8000-0000000000a1');
select ok(private.coach_membership_paid('c0ac0000-0000-4000-8000-0000000000e2'),
  'the combined plan is one payment for both disciplines');
select ok(private.has_platform_tier('c0ac0000-0000-4000-8000-0000000000e2', 'coach')
  and private.has_platform_tier('c0ac0000-0000-4000-8000-0000000000e2', 'nutritionist')
  and private.has_platform_tier('c0ac0000-0000-4000-8000-0000000000e2', 'premium'),
  'the combined plan covers Coach, Nutritionist and Premium access');
select ok(not private.has_platform_tier('c0ac0000-0000-4000-8000-0000000000e1', 'nutritionist'),
  'a Coach-tier payment does not grant the Nutritionist plan');

select * from finish();
rollback;
