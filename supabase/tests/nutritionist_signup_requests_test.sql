begin;
select plan(30);

insert into auth.users (id, email, raw_user_meta_data) values
  ('b5100000-0000-4000-8000-000000000001', 'signup-member@example.test',
   '{"display_name":"Member","account_type":"member","coach_requested":"true","role":"admin","premium":true,"approved":true,"requested_professional_region":"CA"}'),
  ('b5100000-0000-4000-8000-000000000002', 'signup-coach@example.test',
   '{"display_name":"Coach","account_type":"coach","coach_requested":"false","locale":"es"}'),
  ('b5100000-0000-4000-8000-000000000003', 'signup-nutritionist@example.test',
   '{"display_name":"Nutritionist","account_type":"nutritionist","requested_professional_region":"NY","role":"admin","approved":true}'),
  ('b5100000-0000-4000-8000-000000000004', 'signup-combined@example.test',
   '{"display_name":"Combined","account_type":"coach_nutritionist","requested_professional_region":"CA"}'),
  ('b5100000-0000-4000-8000-000000000005', 'signup-invalid-region@example.test',
   '{"display_name":"","account_type":"nutritionist","requested_professional_region":"XX","role":"admin","approved":true,"locale":"fr"}'),
  ('b5100000-0000-4000-8000-000000000006', 'signup-legacy@example.test',
   '{"display_name":"Legacy coach","coach_requested":"true"}'),
  ('b5100000-0000-4000-8000-000000000007', 'signup-long-name@example.test',
   jsonb_build_object('display_name', repeat('N', 100), 'account_type', 'member'));

select is(
  (select role::text from public.profiles where id = 'b5100000-0000-4000-8000-000000000001'),
  'member', 'explicit member choice and forged role metadata cannot grant access'
);
select is(
  (select coach_requested from public.profiles where id = 'b5100000-0000-4000-8000-000000000001'),
  false, 'explicit member choice wins over the legacy coach flag'
);
select is(
  (select coach_requested from public.profiles where id = 'b5100000-0000-4000-8000-000000000002'),
  true, 'coach choice creates a pending request'
);
select is(
  (select count(*)::integer from public.coach_professional_capabilities
   where coach_id = 'b5100000-0000-4000-8000-000000000002'
     and capability = 'fitness_training' and classification = 'fitness_trainer'
     and status = 'requested' and source = 'signup'
     and credential_id is null and credential_revision is null
     and reviewed_by is null and reviewed_at is null),
  1, 'coach signup creates one unreviewed fitness request'
);
select is(
  (select count(*)::integer from public.coach_professional_capability_events e
   join public.coach_professional_capabilities c on c.id = e.capability_id
   where c.coach_id = 'b5100000-0000-4000-8000-000000000002' and e.action = 'requested'),
  1, 'coach signup records one request event'
);
select is(
  (select requested_professional_classification || ':' || requested_professional_region
   from public.profiles where id = 'b5100000-0000-4000-8000-000000000003'),
  'nutritionist:NY', 'nutrition signup stores the generic classification and selected state'
);
select is(
  (select count(*)::integer from public.coach_professional_capabilities
   where coach_id = 'b5100000-0000-4000-8000-000000000003'
     and capability = 'nutrition_education' and classification = 'nutritionist'
     and status = 'requested' and source = 'nutrition_application'
     and jurisdiction_country = 'US' and jurisdiction_region = 'NY'
     and credential_id is null and credential_revision is null
     and reviewed_by is null and reviewed_at is null),
  1, 'nutrition signup creates one unreviewed nutrition education request'
);
select is(
  (select count(*)::integer from public.coach_professional_capability_events e
   join public.coach_professional_capabilities c on c.id = e.capability_id
   where c.coach_id = 'b5100000-0000-4000-8000-000000000003' and e.action = 'requested'),
  1, 'nutrition signup records one request event'
);
select is(
  (select count(*)::integer from public.coach_professional_capabilities
   where coach_id = 'b5100000-0000-4000-8000-000000000004'
     and status = 'requested' and credential_id is null and reviewed_by is null),
  2, 'combined signup keeps fitness and nutrition as separate pending capabilities'
);
select is(
  (select count(*)::integer from public.coach_professional_capability_events e
   join public.coach_professional_capabilities c on c.id = e.capability_id
   where c.coach_id = 'b5100000-0000-4000-8000-000000000004' and e.action = 'requested'),
  2, 'combined signup records one event per pending capability'
);
select is(
  (select role::text || ':' || coach_requested::text || ':' || requested_professional_classification
   from public.profiles where id = 'b5100000-0000-4000-8000-000000000005'),
  'member:false:fitness_trainer', 'direct malformed nutrition metadata safely falls back to member'
);
select is(
  (select display_name || ':' || locale
   from public.profiles where id = 'b5100000-0000-4000-8000-000000000005'),
  'New member:en', 'empty names and unsupported locales keep the existing defaults'
);
select is(
  (select count(*)::integer from public.coach_professional_capabilities
   where coach_id = 'b5100000-0000-4000-8000-000000000005'),
  0, 'malformed nutrition metadata creates no capability'
);
select is(
  (select coach_requested from public.profiles where id = 'b5100000-0000-4000-8000-000000000006'),
  true, 'legacy coach-only metadata continues to work'
);
select is(
  (select count(*)::integer from public.coach_professional_capabilities
   where coach_id = 'b5100000-0000-4000-8000-000000000006'
     and capability = 'fitness_training' and status = 'requested' and source = 'signup'),
  1, 'legacy coach request gets a pending capability'
);
select is(
  (select locale from public.profiles where id = 'b5100000-0000-4000-8000-000000000002'),
  'es', 'new profiles keep the selected supported locale'
);
select is(
  (select char_length(display_name)::integer
   from public.profiles where id = 'b5100000-0000-4000-8000-000000000007'),
  80, 'display names remain capped at 80 characters'
);
select is(
  (select count(*)::integer from public.profiles
   where id between 'b5100000-0000-4000-8000-000000000001' and 'b5100000-0000-4000-8000-000000000007'
     and role <> 'member'),
  0, 'all signup intents retain member role'
);
select is(
  (select count(*)::integer from public.coach_professional_capability_events e
   join public.coach_professional_capabilities c on c.id = e.capability_id
   where c.coach_id between 'b5100000-0000-4000-8000-000000000001' and 'b5100000-0000-4000-8000-000000000007'
     and e.action = 'requested'),
  5, 'only the five intended capabilities have request events'
);

-- Exercise the combined account's real administrator promotion path through its granted RPC.
update public.profiles set role = 'admin'
where id = 'b5100000-0000-4000-8000-000000000007';
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"b5100000-0000-4000-8000-000000000007","role":"authenticated"}';
select lives_ok(
  $$select public.admin_set_user_role_with_classification(
    'b5100000-0000-4000-8000-000000000004', 'coach', 'nutritionist')$$,
  'an administrator can promote a combined signup for nutrition while leaving fitness pending'
);
select is(
  (select role::text || ':' || coach_requested::text
   from public.profiles where id = 'b5100000-0000-4000-8000-000000000004'),
  'coach:false', 'nutrition promotion assigns the coach role and clears the request flag'
);
select is(
  (select count(*)::integer from public.coach_professional_capabilities
   where coach_id = 'b5100000-0000-4000-8000-000000000004'
     and capability = 'fitness_training' and status = 'requested' and source = 'signup'),
  1, 'nutrition promotion leaves the combined signup fitness request pending'
);
select is(
  (select count(*)::integer from public.coach_professional_capabilities
   where coach_id = 'b5100000-0000-4000-8000-000000000004'
     and capability = 'nutrition_education' and classification = 'nutritionist'
     and status = 'requested' and source = 'nutrition_application'
     and credential_id is null and credential_revision is null
     and reviewed_by is null and reviewed_at is null),
  1, 'nutrition role promotion does not approve or credential the nutrition request'
);
select is(
  (select count(*)::integer from public.coach_professional_capability_events e
   join public.coach_professional_capabilities c on c.id = e.capability_id
   where c.coach_id = 'b5100000-0000-4000-8000-000000000004'
     and c.capability = 'nutrition_education' and e.action = 'approved'),
  0, 'nutrition role promotion creates no approved nutrition event'
);
select lives_ok(
  $$select public.admin_set_user_role_with_classification(
    'b5100000-0000-4000-8000-000000000004', 'coach', 'fitness_trainer')$$,
  'an administrator can separately approve the combined signup fitness request'
);
select is(
  (select role::text from public.profiles where id = 'b5100000-0000-4000-8000-000000000004'),
  'coach', 'fitness approval keeps the account in the coach role'
);
select is(
  (select count(*)::integer from public.coach_professional_capabilities
   where coach_id = 'b5100000-0000-4000-8000-000000000004'
     and capability = 'fitness_training' and status = 'approved' and source = 'admin_role'
     and reviewed_by = 'b5100000-0000-4000-8000-000000000007'),
  1, 'explicit fitness approval changes only the fitness capability'
);
select is(
  (select count(*)::integer from public.coach_professional_capabilities
   where coach_id = 'b5100000-0000-4000-8000-000000000004'
     and capability = 'nutrition_education' and classification = 'nutritionist'
     and status = 'requested' and source = 'nutrition_application'
     and credential_id is null and credential_revision is null
     and reviewed_by is null and reviewed_at is null),
  1, 'fitness approval leaves the nutrition education request unapproved'
);
select is(
  (select count(*)::integer from public.coach_professional_capability_events e
   join public.coach_professional_capabilities c on c.id = e.capability_id
   where c.coach_id = 'b5100000-0000-4000-8000-000000000004'
     and c.capability = 'nutrition_education' and e.action = 'approved'),
  0, 'fitness approval creates no approved nutrition event'
);
select is(
  (select count(*)::integer from public.coach_professional_capability_events e
   join public.coach_professional_capabilities c on c.id = e.capability_id
   where c.coach_id = 'b5100000-0000-4000-8000-000000000004'
     and c.capability = 'nutrition_education' and e.action = 'requested'),
  2, 'nutrition request history records signup and the explicit nutrition role action'
);
reset role;

select * from finish();
rollback;
