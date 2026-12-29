-- Nutritionist (and combined) self-registration: payment for the right plan, activation without
-- unlocking regulated nutrition tools.
begin;
select plan(24);

set local role service_role;
insert into storage.objects (bucket_id, name, owner, metadata) values
  ('coach-photos', 'd0ac0000-0000-4000-8000-0000000000e1/20000000-0000-4000-8000-000000000001.jpg', 'd0ac0000-0000-4000-8000-0000000000e1', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'd0ac0000-0000-4000-8000-0000000000f1/20000000-0000-4000-8000-000000000001.jpg', 'd0ac0000-0000-4000-8000-0000000000f1', '{"mimetype":"image/jpeg","size":1024}'::jsonb);
reset role;

create function pg_temp.valid_coach_draft() returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'headline', 'Strength coaching',
    'location', 'New York',
    'formats', jsonb_build_array('online'),
    'experienceYears', 0,
    'specialties', jsonb_build_array('Strength'),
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

-- a1 admin, b1 member, n1 Nutritionist applicant, n2 Nutritionist paid with the wrong (Coach) plan,
-- n3 unverified Nutritionist, j1 Coach + Nutritionist applicant.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('d0ac0000-0000-4000-8000-0000000000a1', 'nreg-admin@example.test', now(), '{"display_name":"Admin","account_type":"member"}'),
  ('d0ac0000-0000-4000-8000-0000000000b1', 'nreg-member@example.test', now(), '{"display_name":"Member","account_type":"member"}'),
  ('d0ac0000-0000-4000-8000-0000000000e1', 'nreg-n1@example.test', now(),
   '{"display_name":"Nutri One","account_type":"nutritionist","requested_professional_region":"NY"}'),
  ('d0ac0000-0000-4000-8000-0000000000e2', 'nreg-n2@example.test', now(),
   '{"display_name":"Nutri Two","account_type":"nutritionist","requested_professional_region":"TX"}'),
  ('d0ac0000-0000-4000-8000-0000000000e3', 'nreg-n3@example.test', null,
   '{"display_name":"Nutri Three","account_type":"nutritionist","requested_professional_region":"CA"}'),
  ('d0ac0000-0000-4000-8000-0000000000f1', 'nreg-j1@example.test', now(),
   '{"display_name":"Both","account_type":"coach_nutritionist","requested_professional_region":"FL"}');
update public.profiles set role = 'admin' where id = 'd0ac0000-0000-4000-8000-0000000000a1';
insert into public.platform_test_entitlements (member_id, tier, grant_reason, granted_by) values
  ('d0ac0000-0000-4000-8000-0000000000b1', 'premium', 'QA member', 'd0ac0000-0000-4000-8000-0000000000a1'),
  ('d0ac0000-0000-4000-8000-0000000000e2', 'coach', 'QA wrong plan', 'd0ac0000-0000-4000-8000-0000000000a1'),
  ('d0ac0000-0000-4000-8000-0000000000e3', 'nutritionist', 'QA unverified', 'd0ac0000-0000-4000-8000-0000000000a1'),
  ('d0ac0000-0000-4000-8000-0000000000f1', 'coach_nutritionist', 'QA combined', 'd0ac0000-0000-4000-8000-0000000000a1');
insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id, status, current_period_end
) values (
  'd0ac0000-0000-4000-8000-0000000000e1', 'nutritionist', 'sub_nreg_e1', 'cus_nreg_e1', 'price_nutritionist_50',
  'active', now() + interval '30 days'
);

-- 1. Registration needs the Nutritionist plan, a verified email, and stays server-side ------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"d0ac0000-0000-4000-8000-0000000000e2","role":"authenticated"}';
select is(public.complete_coach_registration(), 'payment_required',
  'a Coach-plan payment does not register a Nutritionist');
set local request.jwt.claims = '{"sub":"d0ac0000-0000-4000-8000-0000000000e3","role":"authenticated"}';
select is(public.complete_coach_registration(), 'email_unverified',
  'a Nutritionist must verify their email before registering');
set local request.jwt.claims = '{"sub":"d0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is(public.complete_coach_registration(), 'not_applicant', 'a Member cannot register as a professional');
select throws_ok($$update public.profiles set role = 'coach' where id = 'd0ac0000-0000-4000-8000-0000000000b1'$$,
  '42501', null, 'nobody can give themselves the professional role');
set local request.jwt.claims = '{"sub":"d0ac0000-0000-4000-8000-0000000000e1","role":"authenticated"}';
select is(public.complete_coach_registration(), 'registered', 'a paid, verified Nutritionist applicant registers');
reset role;
select is((select role::text from public.profiles where id = 'd0ac0000-0000-4000-8000-0000000000e1'), 'coach',
  'a registered Nutritionist has the professional role');
select is((select plan from public.coach_activations where coach_id = 'd0ac0000-0000-4000-8000-0000000000e1'),
  'nutritionist', 'the Nutritionist plan is recorded');
select is((select role::text from public.profiles where id = 'd0ac0000-0000-4000-8000-0000000000e2'), 'member',
  'the wrong-plan applicant stays an applicant');

-- 2. Activation publishes the profile but never unlocks nutrition education ------------------------
insert into public.coach_profile_drafts (coach_id, data, photo_path)
values ('d0ac0000-0000-4000-8000-0000000000e1', pg_temp.valid_coach_draft(), 'd0ac0000-0000-4000-8000-0000000000e1/20000000-0000-4000-8000-000000000001.jpg');
set local role authenticated;
set local request.jwt.claims = '{"sub":"d0ac0000-0000-4000-8000-0000000000e1","role":"authenticated"}';
select is(public.activate_coach_account(), 'activated', 'a Nutritionist activates without any credential');
reset role;
select ok((select activated_at is not null from public.coach_activations
  where coach_id = 'd0ac0000-0000-4000-8000-0000000000e1'), 'the Nutritionist account is active');
select is((select count(*)::int from public.coach_professional_capabilities
  where coach_id = 'd0ac0000-0000-4000-8000-0000000000e1' and capability = 'fitness_training'),
  0, 'a Nutritionist plan never grants trainer tools');
select is((select status from public.coach_professional_capabilities
  where coach_id = 'd0ac0000-0000-4000-8000-0000000000e1' and capability = 'nutrition_education'),
  'requested', 'nutrition education stays requested until a credential is approved');
select ok(not private.has_professional_capability('d0ac0000-0000-4000-8000-0000000000e1', 'nutrition_education'),
  'nutrition tools stay locked after activation');
select ok(private.coach_publicly_visible('d0ac0000-0000-4000-8000-0000000000e1'),
  'the active, paid Nutritionist profile is publicly visible');

set local role authenticated;
set local request.jwt.claims = '{"sub":"d0ac0000-0000-4000-8000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'd0ac0000-0000-4000-8000-0000000000e1'),
  1, 'members can open the activated Nutritionist profile');
select ok(not exists (select 1 from public.list_nutrition_education_profiles()
  where coach_id = 'd0ac0000-0000-4000-8000-0000000000e1'),
  'nutrition discovery waits for an approved credential');
select ok(not exists (select 1 from public.list_trainer_profiles()
  where coach_id = 'd0ac0000-0000-4000-8000-0000000000e1'),
  'a Nutritionist is not listed as a trainer');
reset role;

-- 3. Plan tiers ------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select ok(private.has_platform_tier('d0ac0000-0000-4000-8000-0000000000e1', 'premium'),
  'the Nutritionist plan includes Premium shopping access');
select ok(not private.has_platform_tier('d0ac0000-0000-4000-8000-0000000000e1', 'coach'),
  'the Nutritionist plan does not include the Coach plan');

-- 4. Combined plan: one payment, trainer tools at activation, nutrition still credential-gated ----
set local role authenticated;
set local request.jwt.claims = '{"sub":"d0ac0000-0000-4000-8000-0000000000f1","role":"authenticated"}';
select is(public.complete_coach_registration(), 'registered', 'a combined applicant registers with one payment');
reset role;
insert into public.coach_profile_drafts (coach_id, data, photo_path)
values ('d0ac0000-0000-4000-8000-0000000000f1', pg_temp.valid_coach_draft(), 'd0ac0000-0000-4000-8000-0000000000f1/20000000-0000-4000-8000-000000000001.jpg');
set local role authenticated;
set local request.jwt.claims = '{"sub":"d0ac0000-0000-4000-8000-0000000000f1","role":"authenticated"}';
select is(public.activate_coach_account(), 'activated', 'a combined professional activates');
reset role;
select is((select plan from public.coach_activations where coach_id = 'd0ac0000-0000-4000-8000-0000000000f1'),
  'coach_nutritionist', 'the combined plan is recorded');
select is((select status from public.coach_professional_capabilities
  where coach_id = 'd0ac0000-0000-4000-8000-0000000000f1' and capability = 'fitness_training'),
  'approved', 'the combined plan unlocks trainer tools at activation');
select is((select status from public.coach_professional_capabilities
  where coach_id = 'd0ac0000-0000-4000-8000-0000000000f1' and capability = 'nutrition_education'),
  'requested', 'the combined plan still needs an approved credential for nutrition');

select * from finish();
rollback;
