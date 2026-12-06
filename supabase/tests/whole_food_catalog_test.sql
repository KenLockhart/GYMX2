begin;
grant usage on schema auth to authenticated;
grant usage on schema extensions to service_role;
set local search_path = public, extensions;
select no_plan();

select ok(not private.valid_whole_food_nutrients('[]'::jsonb),
  'core nutrient validator rejects non-object JSON without raising');
select ok(not private.valid_whole_food_full_nutrients('"not an object"'::jsonb),
  'full nutrient validator rejects non-object JSON without raising');
select ok(not private.valid_whole_food_portions('{"grams":10}'::jsonb),
  'portion validator rejects non-array JSON without raising');

insert into auth.users (id, email, raw_user_meta_data) values
  ('a5500000-0000-4000-8000-000000000001', 'food-admin@example.test', '{"display_name":"Synthetic Food Admin"}'),
  ('a5500000-0000-4000-8000-000000000002', 'food-author-a@example.test', '{"display_name":"Synthetic Food Author A"}'),
  ('a5500000-0000-4000-8000-000000000003', 'food-author-b@example.test', '{"display_name":"Synthetic Food Author B"}'),
  ('a5500000-0000-4000-8000-000000000004', 'food-test-author@example.test', '{"display_name":"Synthetic Test Author"}'),
  ('a5500000-0000-4000-8000-000000000005', 'food-member@example.test', '{"display_name":"Synthetic Food Member"}'),
  ('a5500000-0000-4000-8000-000000000006', 'food-trainer@example.test', '{"display_name":"Synthetic Trainer"}'),
  ('a5500000-0000-4000-8000-000000000007', 'food-admin-creator@example.test', '{"display_name":"Synthetic Admin Creator"}'),
  ('a5500000-0000-4000-8000-000000000008', 'food-expired-author@example.test', '{"display_name":"Synthetic Expired Author"}'),
  ('a5500000-0000-4000-8000-000000000009', 'food-revoked-author@example.test', '{"display_name":"Synthetic Revoked Author"}'),
  ('a5500000-0000-4000-8000-000000000010', 'food-pending-author@example.test', '{"display_name":"Synthetic Pending Author"}'),
  ('a5500000-0000-4000-8000-000000000011', 'food-copy-test-author@example.test', '{"display_name":"Synthetic Copy Test Author"}');

update public.profiles set role = 'admin' where id in (
  'a5500000-0000-4000-8000-000000000001', 'a5500000-0000-4000-8000-000000000007'
);
update public.profiles set role = 'coach', public_page = false where id in (
  'a5500000-0000-4000-8000-000000000002', 'a5500000-0000-4000-8000-000000000003',
  'a5500000-0000-4000-8000-000000000004', 'a5500000-0000-4000-8000-000000000006',
  'a5500000-0000-4000-8000-000000000008', 'a5500000-0000-4000-8000-000000000009',
  'a5500000-0000-4000-8000-000000000010', 'a5500000-0000-4000-8000-000000000011'
);

insert into public.coach_credentials (
  id, coach_id, kind, organization, title, professional_classification,
  jurisdiction_country, jurisdiction_region, status, verification_source,
  verified_by, verified_at, expires_on
) values
  ('a5600000-0000-4000-8000-000000000002', 'a5500000-0000-4000-8000-000000000002',
   'education', 'Synthetic Board', 'Current nutrition credential A', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a5500000-0000-4000-8000-000000000001', now(), null),
  ('a5600000-0000-4000-8000-000000000003', 'a5500000-0000-4000-8000-000000000003',
   'education', 'Synthetic Board', 'Current nutrition credential B', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a5500000-0000-4000-8000-000000000001', now(), null),
  ('a5600000-0000-4000-8000-000000000008', 'a5500000-0000-4000-8000-000000000008',
   'education', 'Synthetic Board', 'Expired nutrition credential', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a5500000-0000-4000-8000-000000000001', now(), current_date - 1);

insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_by, reviewed_at
) values
  ('a5500000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a5600000-0000-4000-8000-000000000002', 1, 'nutrition_application',
   'a5500000-0000-4000-8000-000000000001', now()),
  ('a5500000-0000-4000-8000-000000000003', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a5600000-0000-4000-8000-000000000003', 1, 'nutrition_application',
   'a5500000-0000-4000-8000-000000000001', now()),
  ('a5500000-0000-4000-8000-000000000002', 'fitness_training', 'fitness_trainer', 'approved',
   null, 'US', null, null, 'legacy_seed', 'a5500000-0000-4000-8000-000000000001', now()),
  ('a5500000-0000-4000-8000-000000000006', 'fitness_training', 'fitness_trainer', 'approved',
   null, 'US', null, null, 'legacy_seed', 'a5500000-0000-4000-8000-000000000001', now()),
  ('a5500000-0000-4000-8000-000000000008', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a5600000-0000-4000-8000-000000000008', 1, 'nutrition_application',
   'a5500000-0000-4000-8000-000000000001', now()),
  ('a5500000-0000-4000-8000-000000000009', 'nutrition_education', 'nutritionist', 'revoked',
   'US', 'NY', null, null, 'nutrition_application', 'a5500000-0000-4000-8000-000000000001', now()),
  ('a5500000-0000-4000-8000-000000000010', 'nutrition_education', 'nutritionist', 'requested',
   'US', 'NY', null, null, 'nutrition_application', null, null);

insert into private.nutrition_test_authoring_grants (
  user_id, status, granted_by, grant_note
) values (
  'a5500000-0000-4000-8000-000000000004', 'active',
  'a5500000-0000-4000-8000-000000000001', 'Synthetic test-only food author'
), (
  'a5500000-0000-4000-8000-000000000011', 'active',
  'a5500000-0000-4000-8000-000000000001', 'Synthetic USDA copy test author'
);

-- Raw legacy food writes remain available to an authorized owner. New catalog metadata comes
-- from the trigger defaults; favorites do not alter food-content revisions.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$insert into public.nutrition_foods (
    owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients
  ) values (
    'a5500000-0000-4000-8000-000000000002', 'Synthetic legacy food', '',
    'per_100g', 100, 'g', '{"protein_g":2}'::jsonb
  )$$, 'a current nutrition author retains the old private food insert path');
select set_config('test.legacy_food_id', (
  select id::text from public.nutrition_foods where owner_id = 'a5500000-0000-4000-8000-000000000002'
    and name = 'Synthetic legacy food'
), true);
select lives_ok($$update public.nutrition_foods set nutrients='{"protein_g":3}'::jsonb
  where id=current_setting('test.legacy_food_id')::uuid$$,
  'a current nutrition author retains the old private food update path');
select is((select catalog_revision from public.nutrition_foods
  where id=current_setting('test.legacy_food_id')::uuid), 2,
  'legacy food fact edits advance its content revision');
select lives_ok($$update public.nutrition_foods set is_favorite=true
  where id=current_setting('test.legacy_food_id')::uuid$$,
  'a current nutrition author retains the old food favorite path');
select is((select catalog_revision from public.nutrition_foods
  where id=current_setting('test.legacy_food_id')::uuid), 2,
  'favorite changes do not invalidate a food revision');
select throws_ok($$update public.nutrition_foods set catalog_status='approved'
  where id=current_setting('test.legacy_food_id')::uuid$$,
  '42501', null, 'the client cannot forge global approval through new food columns');

-- A privileged synthetic legacy fixture receives persistent test provenance; a later live
-- credential must not make that row reviewable.
select set_config('test.core_nutrients',
  '{"energy_kcal":0,"protein_g":null,"carbohydrate_g":0,"fiber_g":null,"sugar_g":0,"fat_g":0,"saturated_fat_g":null,"sodium_mg":null}', true);
select set_config('test.full_nutrients', '{"1008":{"amount":0,"unit":"kcal","name":"Energy"}}', true);
select set_config('test.portions', '[{"label":"1 medium fruit","grams":149}]', true);

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000002","role":"authenticated"}';
select ok(private.has_professional_capability(auth.uid(), 'fitness_training')
  and private.has_professional_capability(auth.uid(), 'nutrition_education'),
  'a hybrid trainer and nutrition author retains both capabilities');
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000006","role":"authenticated"}';
select throws_ok($$select public.create_private_whole_food(
  'Trainer-only food', 'meat', null, array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb)$$,
  '42501', 'Private Nutritionist draft access required',
  'trainer capability alone does not grant whole-food authoring');
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000008","role":"authenticated"}';
select ok(private.can_manage_private_nutrition_drafts(auth.uid()),
  'a Nutritionist with a current workspace request retains private draft access after credential expiry');
select ok(not private.has_professional_capability(auth.uid(), 'nutrition_education'),
  'expired credentials do not retain catalog submission authority');
select set_config('test.expired_food_id', public.create_private_whole_food(
  'Expired author food', 'meat', null, array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb
)::text, true);
select throws_ok($$select public.submit_private_whole_food_for_review(
  current_setting('test.expired_food_id')::uuid, 1)$$,
  '42501', 'Current reviewed nutrition capability required to submit a shared food',
  'expired credentials permit private drafts but never catalog submission');
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000010","role":"authenticated"}';
select ok(private.can_manage_private_nutrition_drafts(auth.uid()),
  'a Nutritionist with a pending workspace request can manage private drafts');
select set_config('test.pending_food_id', public.create_private_whole_food(
  'Pending author food', 'meat', null, array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb
)::text, true);
select is((select count(*)::integer from public.search_whole_food_catalog('Pending author food', null, null, 50, 0)
  where food_id=current_setting('test.pending_food_id')::uuid), 1,
  'a pending Nutritionist can search their own private draft');
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000009","role":"authenticated"}';
select throws_ok($$select public.create_private_whole_food(
  'Revoked author food', 'meat', null, array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb)$$,
  '42501', 'Private Nutritionist draft access required',
  'a revoked nutrition capability does not grant whole-food authoring');
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok($$select public.create_private_whole_food(
  'Member food', 'meat', null, array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb)$$,
  '42501', 'Private Nutritionist draft access required',
  'member role alone does not grant whole-food authoring');
reset role;

-- A test-author grantee can create a private catalog draft through the real authenticated RPC,
-- but that capability never grants shared catalog submission.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000004","role":"authenticated"}';
select ok(private.can_manage_private_nutrition_drafts(auth.uid()),
  'an active test-author grant receives the established private-draft capability');
select set_config('test.runtime_test_food_id', public.create_private_whole_food(
  'Synthetic test-only RPC food', 'produce', 'fruits', array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb
)::text, true);
select is((select catalog_status from public.nutrition_foods
  where id=current_setting('test.runtime_test_food_id')::uuid), 'private',
  'the authenticated test-author RPC creates only a private food');
select is((select test_author_content from public.nutrition_foods
  where id=current_setting('test.runtime_test_food_id')::uuid), true,
  'the authenticated test-author RPC records permanent non-promotable provenance');
select throws_ok($$select public.submit_private_whole_food_for_review(
  current_setting('test.runtime_test_food_id')::uuid, 1)$$,
  '42501', 'Current reviewed nutrition capability required to submit a shared food',
  'a test-author food cannot be submitted before later nutrition approval');
reset role;

set local request.jwt.claims = '{}';
insert into public.nutrition_foods (
  owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients
) values (
  'a5500000-0000-4000-8000-000000000004', 'Synthetic test-only apple', '',
  'per_100g', 100, 'g', '{"protein_g":10}'::jsonb
);
select set_config('test.test_food_id', (
  select id::text from public.nutrition_foods
  where owner_id='a5500000-0000-4000-8000-000000000004' and name='Synthetic test-only apple'
), true);
select is((select test_author_content from public.nutrition_foods
  where id=current_setting('test.test_food_id')::uuid), true,
  'a food created under test-only authoring remains permanently marked');
reset role;

insert into public.coach_credentials (
  id, coach_id, kind, organization, title, professional_classification,
  jurisdiction_country, jurisdiction_region, status, verification_source,
  verified_by, verified_at
) values (
  'a5600000-0000-4000-8000-000000000004', 'a5500000-0000-4000-8000-000000000004',
  'education', 'Synthetic Board', 'Later live nutrition credential', 'nutritionist', 'US', 'NY',
  'verified', 'synthetic fixture', 'a5500000-0000-4000-8000-000000000001', now()
);
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_by, reviewed_at
) values (
  'a5500000-0000-4000-8000-000000000004', 'nutrition_education', 'nutritionist', 'approved',
  'US', 'NY', 'a5600000-0000-4000-8000-000000000004', 1, 'nutrition_application',
  'a5500000-0000-4000-8000-000000000001', now()
);
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$select public.submit_private_whole_food_for_review(
  current_setting('test.runtime_test_food_id')::uuid, 1)$$,
  '42501', 'Test-author food cannot be submitted for catalog approval',
  'later nutrition approval does not promote the test-author RPC food');
select throws_ok($$select public.submit_private_whole_food_for_review(
  current_setting('test.test_food_id')::uuid, 1)$$,
  '42501', 'Test-author food cannot be submitted for catalog approval',
  'a formerly test-only food cannot be promoted through the later nutritionist submission path');
select is((select catalog_status from public.nutrition_foods
  where id=current_setting('test.runtime_test_food_id')::uuid), 'private',
  'a rejected promotion attempt leaves the test-author source private');
select ok(not exists (select 1 from public.coach_profiles_public
  where coach_id='a5500000-0000-4000-8000-000000000004'),
  'test-author promotion coverage does not publish a coach profile');
reset role;

-- Private author food may be used in the owner's draft plan context; empty allergies only mean
-- safe when a reviewer explicitly sets allergen_review_status to reviewed.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.apple_source_id', public.create_private_whole_food(
  'Synthetic apple', 'produce', 'fruits', array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb,
  current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb
)::text, true);
select is(public.can_use_whole_food_in_authoring(current_setting('test.apple_source_id')::uuid), true,
  'the current owner can use a confirmed private whole food with explicitly unknown allergens');
select throws_ok($$update public.nutrition_foods set catalog_facts_revision=0
  where id=current_setting('test.apple_source_id')::uuid$$,
  '42501', 'permission denied for table nutrition_foods',
  'the owner cannot directly change the server-managed whole-food fact revision');
select is((select jsonb_typeof(nutrients_per_100g->'energy_kcal') from public.nutrition_foods
  where id=current_setting('test.apple_source_id')::uuid), 'number',
  'a nutrient value of zero remains distinct from an unknown value');
select is((select jsonb_typeof(nutrients_per_100g->'protein_g') from public.nutrition_foods
  where id=current_setting('test.apple_source_id')::uuid), 'null',
  'an unknown core nutrient remains null rather than becoming zero');
select throws_ok($$select public.update_private_whole_food(
  current_setting('test.apple_source_id')::uuid, null, 'Synthetic apple', 'produce', 'fruits',
  array['unknown']::text[], 'unknown', true, current_setting('test.core_nutrients')::jsonb,
  current_setting('test.full_nutrients')::jsonb, current_setting('test.portions')::jsonb)$$,
  'P0001', 'This food changed; reload it before saving',
  'whole-food update rejects a NULL expected revision');
select throws_ok($$select public.update_private_whole_food(
  current_setting('test.apple_source_id')::uuid, 0, 'Synthetic apple', 'produce', 'fruits',
  array['unknown']::text[], 'unknown', true, current_setting('test.core_nutrients')::jsonb,
  current_setting('test.full_nutrients')::jsonb, current_setting('test.portions')::jsonb)$$,
  'P0001', 'This food changed; reload it before saving',
  'whole-food update rejects a nonpositive expected revision');
select is((select catalog_revision from public.nutrition_foods
  where id=current_setting('test.apple_source_id')::uuid), 1,
  'invalid update revisions leave the source food unchanged');
select throws_ok($$select public.submit_private_whole_food_for_review(
  current_setting('test.apple_source_id')::uuid, null)$$,
  'P0001', 'This food changed; reload it before submitting',
  'catalog submission rejects a NULL expected revision');
select throws_ok($$select public.submit_private_whole_food_for_review(
  current_setting('test.apple_source_id')::uuid, -1)$$,
  'P0001', 'This food changed; reload it before submitting',
  'catalog submission rejects a nonpositive expected revision');
reset role;
set local request.jwt.claims = '{}';
select is((select count(*)::integer from public.nutrition_food_catalog_reviews
  where source_food_id=current_setting('test.apple_source_id')::uuid), 0,
  'invalid submission revisions create no review audit row');
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.create_private_whole_food(
  'Invalid zero portion', 'produce', 'fruits', array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb,
  current_setting('test.full_nutrients')::jsonb,
  '[{"label":"1 cup","grams":0}]'::jsonb)$$,
  '22023', 'Check the food name, category, allergens, nutrients and gram portions',
  'zero-gram household portions are rejected instead of using inferred density');
select set_config('test.recipe_id', public.save_private_nutrition_recipe(
  null, 'Synthetic apple recipe', '', 'Serve.', 1, null, null, array[]::text[], '',
  jsonb_build_array(jsonb_build_object('food_id', current_setting('test.apple_source_id'), 'amount', 100, 'unit', 'g')),
  false
)::text, true);
select set_config('test.apple_review_id', public.submit_private_whole_food_for_review(
  current_setting('test.apple_source_id')::uuid, 1
)::text, true);
reset role;

-- Admin review approves an immutable global copy. The owner's source UUID stays in place for
-- existing private recipes; the global copy has a separate stable UUID and exact review evidence.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.create_admin_whole_food(
  'Invalid produce classification', 'produce', null, array[]::text[],
  current_setting('test.core_nutrients')::jsonb,
  current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb)$$,
  '22023', 'Check the food name, category, reviewed allergens, nutrients and gram portions',
  'admin catalog entry requires an explicit produce subcategory');
select set_config('test.apple_published_id', public.review_nutritionist_whole_food_submission(
  current_setting('test.apple_review_id')::uuid, true, array['milk']::text[], 'Synthetic admin review'
)::text, true);
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.apple_published_id')::uuid), 0,
  'admin raw SELECT remains owner-scoped after approving a global projection');
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.apple_source_id')::uuid), 0,
  'an admin cannot browse a Nutritionist owner private food row');
select throws_ok($$select count(*) from public.nutrition_food_catalog_reviews$$,
  '42501', null, 'admin cannot read the private review table directly');
reset role;
set local request.jwt.claims = '{}';
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.apple_published_id')::uuid), 1,
  'the synthetic global projection exists before checking ownerless state');
select is((select owner_id from public.nutrition_foods
  where id=current_setting('test.apple_published_id')::uuid), null,
  'the reviewed global projection has no owner');
select is((select allergens from public.nutrition_foods
  where id=current_setting('test.apple_published_id')::uuid), array['milk']::text[],
  'admin-reviewed allergens are stored on the global projection');
select is((select count(*)::integer from public.nutrition_food_catalog_reviews
  where id=current_setting('test.apple_review_id')::uuid), 1,
  'the exact nutritionist review audit exists before its decision is checked');
select is((select decision from public.nutrition_food_catalog_reviews
  where id=current_setting('test.apple_review_id')::uuid), 'approved',
  'the exact nutritionist submission revision remains in review history');
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select owner_id::text from public.nutrition_foods
  where id=current_setting('test.apple_source_id')::uuid), 'a5500000-0000-4000-8000-000000000002',
  'approval keeps the nutritionist source row owner-scoped');
select is((select catalog_status from public.nutrition_foods
  where id=current_setting('test.apple_source_id')::uuid), 'private',
  'the nutritionist source remains a usable private draft after approval');
select is(public.can_use_whole_food_in_authoring(current_setting('test.apple_published_id')::uuid), true,
  'a current Nutritionist can use the reviewed global projection in private authoring');
select is((select count(*)::integer from public.search_whole_food_catalog('Synthetic apple', null, null, 50, 0)
  where food_id in (current_setting('test.apple_source_id')::uuid,
                    current_setting('test.apple_published_id')::uuid)), 1,
  'search hides the unchanged owned source while showing its approved projection once');
select is((select count(*)::integer from public.search_whole_food_catalog('Synthetic apple', null, 'milk', 50, 0)
  where food_id=current_setting('test.apple_published_id')::uuid), 1,
  'the safe search projection supports allergen filtering');
select is((select count(*)::integer from public.search_whole_food_catalog('Synthetic apple', 'produce', null, 50, 0)
  where food_id=current_setting('test.apple_published_id')::uuid), 1,
  'the safe search projection supports category filtering');
reset role;

-- A recipe snapshot stays unchanged after editing its private source. A new approved revision is
-- a separate global copy and retires the earlier shared projection without changing its body.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.updated_core',
  '{"energy_kcal":0,"protein_g":9,"carbohydrate_g":0,"fiber_g":null,"sugar_g":0,"fat_g":0,"saturated_fat_g":null,"sodium_mg":null}', true);
select is(public.update_private_whole_food(
  current_setting('test.apple_source_id')::uuid, 1, 'Synthetic apple', 'produce', 'fruits',
  array['unknown']::text[], 'unknown', true, current_setting('test.updated_core')::jsonb,
  current_setting('test.full_nutrients')::jsonb, current_setting('test.portions')::jsonb
), 2, 'editing the source advances only its new private revision');
select is((select catalog_facts_revision = catalog_revision from public.nutrition_foods
  where id=current_setting('test.apple_source_id')::uuid), true,
  'the private whole-food RPC reconciles facts to its new content revision');
select is(public.can_use_whole_food_in_authoring(current_setting('test.apple_source_id')::uuid), true,
  'a coherent private whole-food RPC update remains eligible for the owner draft');
select throws_ok($$select public.update_private_whole_food(
  current_setting('test.apple_source_id')::uuid, 1, 'Synthetic apple', 'produce', 'fruits',
  array['unknown']::text[], 'unknown', true, current_setting('test.updated_core')::jsonb,
  current_setting('test.full_nutrients')::jsonb, current_setting('test.portions')::jsonb)$$,
  'P0001', 'This food changed; reload it before saving',
  'a stale positive expected revision cannot update a food');
select is((select catalog_revision from public.nutrition_foods
  where id=current_setting('test.apple_source_id')::uuid), 2,
  'a stale update leaves the current food revision unchanged');
select is((select nutrients_snapshot->>'protein_g' from public.nutrition_recipe_ingredients
  where recipe_id=current_setting('test.recipe_id')::uuid), null,
  'old recipe snapshots retain their original unknown protein value');
select is((select jsonb_typeof(nutrients_snapshot->'protein_g') from public.nutrition_recipe_ingredients
  where recipe_id=current_setting('test.recipe_id')::uuid), 'null',
  'the saved recipe still carries an explicit unknown value after its source changes');
select is((select count(*)::integer from public.search_whole_food_catalog('Synthetic apple', null, null, 50, 0)
  where food_id=current_setting('test.apple_published_id')::uuid), 1,
  'the approved global projection remains available through the safe author search');
select is((select nutrients_per_100g->>'protein_g' from public.search_whole_food_catalog('Synthetic apple', null, null, 50, 0)
  where food_id=current_setting('test.apple_published_id')::uuid), null,
  'editing the owned source does not rewrite the approved global body');
select set_config('test.apple_revision2_review_id', public.submit_private_whole_food_for_review(
  current_setting('test.apple_source_id')::uuid, 2
)::text, true);
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.apple_published_revision2_id', public.review_nutritionist_whole_food_submission(
  current_setting('test.apple_revision2_review_id')::uuid, true, array['milk']::text[], 'Synthetic revision 2 review'
)::text, true);
select is((select count(*)::integer from public.search_whole_food_catalog('Synthetic apple', null, null, 50, 0)
  where food_id=current_setting('test.apple_published_id')::uuid), 0,
  'a later approved source revision hides the retired global projection from safe search');
select is((select nutrients_per_100g->>'protein_g' from public.search_whole_food_catalog('Synthetic apple', null, null, 50, 0)
  where food_id=current_setting('test.apple_published_revision2_id')::uuid), '9',
  'the newly reviewed projection contains the explicitly approved revision');
reset role;

-- Editing through the legacy table also invalidates the submitted revision and review queue row.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000003","role":"authenticated"}';
select set_config('test.orange_core', jsonb_set(
  current_setting('test.core_nutrients')::jsonb, '{protein_g}', '10'::jsonb
)::text, true);
select set_config('test.orange_source_id', public.create_private_whole_food(
  'Synthetic orange', 'produce', 'fruits', array['unknown']::text[], 'unknown', true,
  current_setting('test.orange_core')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb
)::text, true);
select set_config('test.orange_recipe_id', public.save_private_nutrition_recipe(
  null, 'Synthetic orange recipe', '', 'Serve.', 1, null, null, array[]::text[], '',
  jsonb_build_array(jsonb_build_object('food_id', current_setting('test.orange_source_id'), 'amount', 100, 'unit', 'g')),
  false
)::text, true);
select set_config('test.orange_review_id', public.submit_private_whole_food_for_review(
  current_setting('test.orange_source_id')::uuid, 1
)::text, true);
select lives_ok($$update public.nutrition_foods set
    name='Synthetic orange renamed', basis_kind='per_label_serving', basis_amount=1,
    basis_unit='serving', serving_label='One changed label', nutrients='{"protein_g":20}'::jsonb
  where id=current_setting('test.orange_source_id')::uuid$$,
  'the existing owner update path remains available for a submitted food');
select is((select nutrients->>'protein_g' from public.nutrition_foods
  where id=current_setting('test.orange_source_id')::uuid), '20',
  'the legacy food keeps the owner-entered 10-to-20 nutrient edit');
select is((select jsonb_typeof(nutrients_per_100g->'protein_g') from public.nutrition_foods
  where id=current_setting('test.orange_source_id')::uuid), 'null',
  'a legacy nutrient edit invalidates stale whole-food per-100-gram facts');
select is((select is_single_ingredient_confirmed from public.nutrition_foods
  where id=current_setting('test.orange_source_id')::uuid), false,
  'legacy name and label edits invalidate single-ingredient confirmation');
select is((select basis_kind from public.nutrition_foods
  where id=current_setting('test.orange_source_id')::uuid), 'per_label_serving',
  'the legacy row keeps its changed label-serving basis');
select is((select catalog_facts_revision = catalog_revision from public.nutrition_foods
  where id=current_setting('test.orange_source_id')::uuid), true,
  'legacy invalidation stamps the empty safe catalog facts at the new content revision');
select is((select allergens from public.nutrition_foods
  where id=current_setting('test.orange_source_id')::uuid), array['unknown']::text[],
  'legacy name and label edits reset allergen facts to explicit unknown');
select is(public.can_use_whole_food_in_authoring(current_setting('test.orange_source_id')::uuid), false,
  'an owner cannot select stale whole-food facts after a legacy edit');
select is((select nutrients_snapshot->>'protein_g' from public.nutrition_recipe_ingredients
  where recipe_id=current_setting('test.orange_recipe_id')::uuid), '10',
  'the existing recipe snapshot keeps protein at 10 after the source changes to 20');
select is((select catalog_status from public.nutrition_foods
  where id=current_setting('test.orange_source_id')::uuid), 'private',
  'a legacy food edit returns its catalog source to private instead of leaving a stale submission');
select throws_ok($$select public.submit_private_whole_food_for_review(
  current_setting('test.orange_source_id')::uuid, 1)$$,
  'P0001', 'This food changed; reload it before submitting',
  'a stale positive expected revision cannot create a new submission');
reset role;
set local request.jwt.claims = '{}';
select is((select count(*)::integer from public.nutrition_food_catalog_reviews
  where id=current_setting('test.orange_review_id')::uuid), 1,
  'the stale submitted revision audit survives a legacy direct edit');
select is((select decision from public.nutrition_food_catalog_reviews
  where id=current_setting('test.orange_review_id')::uuid), 'stale',
  'the old submitted revision is recorded stale after a legacy direct edit');
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.apple_source_id')::uuid), 0,
  'a different Nutritionist cannot read another owner private food row');
select is((select count(*)::integer from public.search_whole_food_catalog('Synthetic orange renamed', null, null, 50, 0)
  where food_id=current_setting('test.orange_source_id')::uuid), 1,
  'a Nutritionist can search their own legacy-edited private food');
select is((select count(*)::integer from public.search_whole_food_catalog('Synthetic apple', null, null, 50, 0)
  where food_id=current_setting('test.apple_source_id')::uuid), 0,
  'another author does not receive a duplicate of an unchanged published source row');
select set_config('test.banana_source_id', public.create_private_whole_food(
  'Synthetic banana', 'produce', 'fruits', array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb
)::text, true);
select set_config('test.banana_review_id', public.submit_private_whole_food_for_review(
  current_setting('test.banana_source_id')::uuid, 1
)::text, true);
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.review_nutritionist_whole_food_submission(
  current_setting('test.orange_review_id')::uuid, true, array['milk']::text[], 'Stale review')$$,
  'P0001', 'This submission is no longer waiting for review',
  'admin review rejects a stale submitted revision');
reset role;

-- Foundation/SR Legacy import is service-only, keyed by FDC ID, idempotent, and fail-closed.
select is(has_function_privilege('authenticated', 'public.import_usda_whole_food(jsonb,jsonb)', 'EXECUTE'), false,
  'authenticated callers cannot execute the USDA import RPC');
select is(has_function_privilege('service_role', 'public.import_usda_whole_food(jsonb,jsonb)', 'EXECUTE'), true,
  'only the service role receives execute permission for USDA imports');
set local role service_role;
set local search_path = public, extensions;
set local request.jwt.claims = '{"role":"service_role"}';
select throws_ok($$select public.import_usda_whole_food(
  '{"fdcId":99001,"dataType":"Branded","name":"Synthetic branded row","category":"other","nutrientsPer100g":{"energy_kcal":0,"protein_g":null,"carbohydrate_g":0,"fiber_g":null,"sugar_g":0,"fat_g":0,"saturated_fat_g":null,"sodium_mg":null}}'::jsonb,
  '{}'::jsonb)$$,
  '22023', null, 'the service import rejects Branded Foods even when called with a valid FDC shape');
select throws_ok($$select public.import_usda_whole_food('{}'::jsonb)$$,
  '42883', null, 'the unprovenanced one-argument import RPC is not callable');
select set_config('test.usda_provenance', jsonb_build_object(
  'dataset', 'Foundation', 'release', '2026-10-29',
  'artifactSha256', '990e7731dcec30cecbbb212896a0fe4333f38c65ce7f525e2b679f0dc27658a1',
  'mappingVersion', 'gymx2-fdc-whole-food-v1', 'recordSha256', repeat('a', 64)
)::text, true);
select set_config('test.usda_provenance_updated', jsonb_build_object(
  'dataset', 'Foundation', 'release', '2026-11-01',
  'artifactSha256', repeat('b', 64),
  'mappingVersion', 'gymx2-fdc-whole-food-v1', 'recordSha256', repeat('c', 64)
)::text, true);
select set_config('test.usda_payload', jsonb_build_object(
  'fdcId', 99002, 'dataType', 'Foundation', 'name', 'Synthetic lentil', 'category', 'legumes',
  'subcategory', null, 'nutrientsPer100g', current_setting('test.core_nutrients')::jsonb,
  'fullNutrients', current_setting('test.full_nutrients')::jsonb,
  'portionsGrams', current_setting('test.portions')::jsonb,
  'sourcePortions', jsonb_build_array(jsonb_build_object('amount', 1, 'gramWeight', 99, 'measureUnit', 'cup')),
  'importReviewFlags', jsonb_build_array('single_ingredient_requires_admin_confirmation')
)::text, true);
select throws_ok($$select public.import_usda_whole_food(
  current_setting('test.usda_payload')::jsonb, '{}'::jsonb)$$,
  '22023', 'USDA artifact provenance is missing or invalid',
  'the service import rejects a row without artifact and record provenance');
select set_config('test.usda_id', public.import_usda_whole_food(
  current_setting('test.usda_payload')::jsonb, current_setting('test.usda_provenance')::jsonb
)::text, true);
select is(public.import_usda_whole_food(current_setting('test.usda_payload')::jsonb,
  current_setting('test.usda_provenance')::jsonb)::text,
  current_setting('test.usda_id'), 'repeated FDC import returns the same stable food ID');
reset role;
set local request.jwt.claims = '{}';
select is((select count(*)::integer from public.nutrition_foods where fdc_id=99002), 1,
  'repeated FDC imports do not create duplicate food rows');
select is((select catalog_status from public.nutrition_foods where id=current_setting('test.usda_id')::uuid), 'pending',
  'a new USDA row remains pending until single-ingredient and allergen review');
select is((select allergens from public.nutrition_foods where id=current_setting('test.usda_id')::uuid), array['unknown']::text[],
  'USDA import does not infer that an empty allergen list is safe');
set local role service_role;
set local search_path = public, extensions;
set local request.jwt.claims = '{"role":"service_role"}';
select set_config('test.usda_payload_updated', jsonb_set(
  current_setting('test.usda_payload')::jsonb, '{name}', '"Synthetic lentil source refresh"'::jsonb
)::text, true);
select is(public.import_usda_whole_food(current_setting('test.usda_payload_updated')::jsonb,
  current_setting('test.usda_provenance_updated')::jsonb)::text,
  current_setting('test.usda_id'), 'pending FDC refresh keeps the canonical row UUID');
select throws_ok($$select public.import_usda_whole_food(
  current_setting('test.usda_payload')::jsonb, current_setting('test.usda_provenance')::jsonb)$$,
  'P0001', 'USDA artifact is stale or conflicts with the current source release',
  'an older source replay cannot overwrite a newer pending import');
select set_config('test.usda_provenance_conflict', jsonb_build_object(
  'dataset', 'Foundation', 'release', '2026-11-01',
  'artifactSha256', repeat('d', 64), 'mappingVersion', 'gymx2-fdc-whole-food-v1',
  'recordSha256', repeat('e', 64)
)::text, true);
select throws_ok($$select public.import_usda_whole_food(
  current_setting('test.usda_payload_updated')::jsonb,
  current_setting('test.usda_provenance_conflict')::jsonb)$$,
  'P0001', 'USDA artifact is stale or conflicts with the current source release',
  'a conflicting artifact for the same release cannot overwrite pending import facts');
reset role;
set local request.jwt.claims = '{}';
select is((select count(*)::integer from public.nutrition_foods where fdc_id=99002), 1,
  'pending FDC refresh remains one row');
select is((select name from public.nutrition_foods where id=current_setting('test.usda_id')::uuid),
  'Synthetic lentil source refresh', 'rejected source replays leave the pending food unchanged');
select set_config('test.usda_revision', (select catalog_revision::text from public.nutrition_foods
  where id=current_setting('test.usda_id')::uuid), true);

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000010","role":"authenticated"}';
select throws_ok($$select * from public.list_admin_whole_food_catalog_reviews(100, '', null, 0)$$,
  '42501', 'Admin access required', 'a Nutritionist cannot search the Admin review queue');
select lives_ok($$select count(*) from public.search_whole_food_catalog('', null, null, 50, 100000)$$,
  'catalog search permits the shared maximum bounded offset');
select throws_ok($$select * from public.search_whole_food_catalog('', null, null, 50, 100001)$$,
  '22023', 'Choose a valid food result page', 'catalog search rejects offsets above its maximum');
reset role;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select * from public.list_admin_whole_food_catalog_reviews(100, repeat('x', 101), null, 0)$$,
  '22023', 'Choose a valid queue page and a query up to 100 characters', 'the Admin queue bounds its text query');
select throws_ok($$select * from public.list_admin_whole_food_catalog_reviews(100, '', 'invalid', 0)$$,
  '22023', 'Choose a supported food category', 'the Admin queue validates category filters');
select lives_ok($$select * from public.list_admin_whole_food_catalog_reviews(100, '', null, 100000)$$,
  'the Admin queue permits its maximum bounded offset');
select throws_ok($$select * from public.list_admin_whole_food_catalog_reviews(100, '', null, 100001)$$,
  '22023', 'Choose a valid queue page and a query up to 100 characters', 'the Admin queue rejects offsets above its maximum');
select is(has_function_privilege('authenticated',
  'public.list_admin_whole_food_catalog_reviews(integer,text,text,integer)', 'EXECUTE'), true,
  'authenticated role can reach the Admin-only RPC wrapper');
select is((select count(*)::integer from public.list_admin_whole_food_catalog_reviews(100, 'Synthetic banana', null, 0)
  where review_kind='nutritionist_submission' and name='Synthetic banana'), 1,
  'Admin queue text filtering finds a pending Nutritionist submission');
select is((select count(*)::integer from public.list_admin_whole_food_catalog_reviews(100, 'Synthetic lentil', 'legumes', 0)
  where review_kind='usda_import' and food_id=current_setting('test.usda_id')::uuid), 1,
  'Admin queue filters pending USDA rows by category and text');
select is((select count(*)::integer from public.list_admin_whole_food_catalog_reviews(1, 'Synthetic banana', null, 1)), 0,
  'Admin queue offset advances beyond the filtered result');
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::integer from public.list_admin_whole_food_catalog_reviews(100)
  where review_kind='nutritionist_submission' and name='Synthetic banana'), 1,
  'the real admin queue includes a pending Nutritionist submission');
select is((select count(*)::integer from public.list_admin_whole_food_catalog_reviews(100)
  where review_kind='usda_import' and food_id=current_setting('test.usda_id')::uuid), 1,
  'the real admin queue includes a pending USDA row');
select throws_ok($$select count(*) from public.nutrition_food_catalog_reviews$$,
  '42501', null, 'admin queue access does not grant direct review-table SELECT');
select throws_ok($$select public.review_usda_whole_food(
  current_setting('test.usda_id')::uuid, null, true, 'legumes', null,
  array[]::text[], true, 'Null revision')$$,
  'P0001', 'USDA item changed; reload before reviewing',
  'USDA review rejects a NULL expected revision');
select throws_ok($$select public.review_usda_whole_food(
  current_setting('test.usda_id')::uuid, 0, true, 'legumes', null,
  array[]::text[], true, 'Zero revision')$$,
  'P0001', 'USDA item changed; reload before reviewing',
  'USDA review rejects a nonpositive expected revision');
select throws_ok($$select public.review_usda_whole_food(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_revision')::integer - 1,
  true, 'legumes', null, array[]::text[], true, 'Stale revision')$$,
  'P0001', 'USDA item changed; reload before reviewing',
  'USDA review rejects a stale positive expected revision');
reset role;
set local request.jwt.claims = '{}';
select is((select catalog_status from public.nutrition_foods where id=current_setting('test.usda_id')::uuid), 'pending',
  'invalid USDA revisions leave the pending food unchanged');
select is((select catalog_revision from public.nutrition_foods where id=current_setting('test.usda_id')::uuid),
  current_setting('test.usda_revision')::integer,
  'invalid USDA revisions do not advance the food revision');
select is((select count(*)::integer from public.nutrition_food_catalog_reviews
  where source_food_id=current_setting('test.usda_id')::uuid and review_kind='usda_import'), 0,
  'invalid USDA revisions create no review audit row');

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$select public.review_usda_whole_food(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_revision')::integer, true,
  'other', null, array[]::text[], true, 'Synthetic USDA review')$$,
  'admin can approve a USDA row only after explicitly confirming single ingredient and reviewed allergens');
reset role;
set local request.jwt.claims = '{}';
select set_config('test.recipe_snapshot_before', (select nutrients_snapshot::text
  from public.nutrition_recipe_ingredients
  where recipe_id=current_setting('test.recipe_id')::uuid
  order by created_at, id limit 1), true);
select set_config('test.recipe_snapshot_count_before', (select count(*)::text
  from public.nutrition_recipe_ingredients
  where recipe_id=current_setting('test.recipe_id')::uuid), true);

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000010","role":"authenticated"}';
select is(public.can_use_whole_food_in_authoring(current_setting('test.usda_id')::uuid), true,
  'a pending Nutritionist can use a reviewed global food in private authoring');
select is((select count(*)::integer from public.search_whole_food_catalog('Synthetic lentil source refresh', null, null, 50, 0)
  where food_id=current_setting('test.usda_id')::uuid), 1,
  'a pending Nutritionist can search approved global foods without gaining publication rights');
select set_config('test.usda_approved_revision', (select revision::text
  from public.search_whole_food_catalog('Synthetic lentil source refresh', null, null, 50, 0)
  where food_id=current_setting('test.usda_id')::uuid), true);
select set_config('test.usda_copy_id', public.copy_approved_usda_food_to_private(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_approved_revision')::integer
)::text, true);
select is(public.copy_approved_usda_food_to_private(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_approved_revision')::integer
)::text, current_setting('test.usda_copy_id'),
  'copying the same approved USDA revision is idempotent');
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.usda_copy_id')::uuid and owner_id='a5500000-0000-4000-8000-000000000010'
    and copied_from_food_id=current_setting('test.usda_id')::uuid
    and copied_from_revision=current_setting('test.usda_approved_revision')::integer), 1,
  'the copy is a private owned row with exact USDA source revision lineage');
select is(public.update_private_whole_food(
  current_setting('test.usda_copy_id')::uuid, 1, 'My curated lentil copy', 'other', null,
  array[]::text[], 'reviewed', true, current_setting('test.core_nutrients')::jsonb,
  current_setting('test.full_nutrients')::jsonb, current_setting('test.portions')::jsonb
), 2, 'an author can edit their private copy without changing its source lineage');
select is((select copied_from_revision from public.nutrition_foods
  where id=current_setting('test.usda_copy_id')::uuid), current_setting('test.usda_approved_revision')::integer,
  'editing a private copy preserves the exact source revision it came from');
select is((select name from public.nutrition_foods
  where id=current_setting('test.usda_copy_id')::uuid), 'My curated lentil copy',
  'the private copy keeps its owner-curated name');
select is(public.can_use_whole_food_in_authoring(current_setting('test.usda_copy_id')::uuid), true,
  'an author can use their exact private USDA copy in the legacy own-food recipe path');
select throws_ok($$insert into public.nutrition_foods (
    owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients,
    allergen_statement, dietary_tags, copied_from_food_id, copied_from_revision
  ) values (auth.uid(), 'Forged USDA copy', '', 'per_100g', 100, 'g', '{"energy_kcal":123}'::jsonb,
    '', '{}', current_setting('test.usda_id')::uuid, current_setting('test.usda_approved_revision')::integer)$$,
  '42501', null, 'authenticated callers cannot insert private-copy lineage columns directly');
reset role;
grant insert (copied_from_food_id, copied_from_revision) on public.nutrition_foods to authenticated;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000010","role":"authenticated"}';
set local role authenticated;
select throws_ok($$insert into public.nutrition_foods (
    owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients,
    allergen_statement, dietary_tags, copied_from_food_id, copied_from_revision
  ) values (auth.uid(), 'Forged USDA copy', '', 'per_100g', 100, 'g', '{"energy_kcal":123}'::jsonb,
    '', '{}', current_setting('test.usda_id')::uuid, current_setting('test.usda_approved_revision')::integer)$$,
  '42501', 'USDA copy must match the exact current approved source snapshot',
  'the copy trigger rejects altered facts even under a transaction-local test grant');
reset role;
revoke insert (copied_from_food_id, copied_from_revision) on public.nutrition_foods from authenticated;
set local request.jwt.claims = '{}';
select is((select nutrients_snapshot::text from public.nutrition_recipe_ingredients
  where recipe_id=current_setting('test.recipe_id')::uuid
  order by created_at, id limit 1), current_setting('test.recipe_snapshot_before'),
  'copying a USDA catalog row leaves existing recipe snapshots unchanged');
select is((select count(*)::text from public.nutrition_recipe_ingredients
  where recipe_id=current_setting('test.recipe_id')::uuid), current_setting('test.recipe_snapshot_count_before'),
  'copying a USDA catalog row does not add or remove legacy recipe ingredients');

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok($$select public.copy_approved_usda_food_to_private(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_approved_revision')::integer)$$,
  '42501', 'Current nutrition drafting access required', 'a member cannot copy a global USDA food into authoring');
reset role;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000011","role":"authenticated"}';
set local role authenticated;
select set_config('test.usda_test_copy_id', public.copy_approved_usda_food_to_private(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_approved_revision')::integer
)::text, true);
select is((select catalog_status from public.nutrition_foods
  where id=current_setting('test.usda_test_copy_id')::uuid), 'private',
  'a test-author can copy approved USDA facts only into their own private library');
select is((select test_author_content from public.nutrition_foods
  where id=current_setting('test.usda_test_copy_id')::uuid), true,
  'a test-author copy starts with permanent test provenance');
reset role;
set local request.jwt.claims = '{}';
insert into public.coach_credentials (
  id, coach_id, kind, organization, title, professional_classification,
  jurisdiction_country, jurisdiction_region, status, verification_source,
  verified_by, verified_at, expires_on
) values (
  'a5600000-0000-4000-8000-000000000011', 'a5500000-0000-4000-8000-000000000011',
  'education', 'Synthetic Board', 'Later nutrition credential', 'nutritionist', 'US', 'NY',
  'verified', 'synthetic fixture', 'a5500000-0000-4000-8000-000000000001', now(), null
);
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_by, reviewed_at
) values (
  'a5500000-0000-4000-8000-000000000011', 'nutrition_education', 'nutritionist', 'approved',
  'US', 'NY', 'a5600000-0000-4000-8000-000000000011', 1, 'nutrition_application',
  'a5500000-0000-4000-8000-000000000001', now()
);
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000011","role":"authenticated"}';
set local role authenticated;
select is((select test_author_content from public.nutrition_foods
  where id=current_setting('test.usda_test_copy_id')::uuid), true,
  'later professional approval does not clear permanent test-author copy provenance');
select throws_ok($$select public.submit_private_whole_food_for_review(
  current_setting('test.usda_test_copy_id')::uuid, 1)$$,
  '42501', 'Test-author food cannot be submitted for catalog approval',
  'later professional approval cannot launder a test-author USDA copy');
reset role;
set local request.jwt.claims = '{}';
update public.coach_professional_capabilities set status='revoked', credential_revision = null
where coach_id='a5500000-0000-4000-8000-000000000011' and capability='nutrition_education';
update private.nutrition_test_authoring_grants set status='revoked',
  revoked_by='a5500000-0000-4000-8000-000000000001',
  revoked_at=clock_timestamp(), revoke_note='Synthetic QA revocation'
where user_id='a5500000-0000-4000-8000-000000000011';
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000011","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.update_private_whole_food(
  current_setting('test.usda_test_copy_id')::uuid, 1, 'Synthetic test-only apple', 'other', null,
  array['unknown']::text[], 'unknown', true, current_setting('test.core_nutrients')::jsonb,
  current_setting('test.full_nutrients')::jsonb, current_setting('test.portions')::jsonb)$$,
  '42501', 'Private Nutritionist draft access required',
  'revoking all test-author and nutrition credentials stops private copy mutation');
reset role;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.usda_test_copy_id')::uuid), 0,
  'another Nutritionist cannot read a test-author private USDA copy');
reset role;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000010","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.copy_approved_usda_food_to_private(
  current_setting('test.legacy_food_id')::uuid, 2)$$,
  'P0002', 'Approved USDA food not found', 'a Nutritionist cannot copy another author’s private food through the USDA copy RPC');
reset role;
set local request.jwt.claims = '{}';
set local role authenticated;
select throws_ok($$select public.copy_approved_usda_food_to_private(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_approved_revision')::integer)$$,
  '42501', 'Current nutrition drafting access required', 'an unauthenticated caller cannot copy an approved USDA food');
reset role;

set local request.jwt.claims = '{}';
select set_config('test.usda_curated_name', (select name from public.nutrition_foods
  where id=current_setting('test.usda_id')::uuid), true);
select set_config('test.usda_curated_nutrients', (select nutrients_per_100g::text from public.nutrition_foods
  where id=current_setting('test.usda_id')::uuid), true);
set local role service_role;
set local search_path = public, extensions;
set local request.jwt.claims = '{"role":"service_role"}';
select set_config('test.usda_candidate', jsonb_set(
  jsonb_set(
    jsonb_set(current_setting('test.usda_payload_updated')::jsonb,
      '{name}', '"Unreviewed renamed source"'::jsonb),
    '{category}', '"produce"'::jsonb
  ),
  '{subcategory}', '"vegetables"'::jsonb
  )::text, true);
select set_config('test.usda_candidate', jsonb_set(
  jsonb_set(
    current_setting('test.usda_candidate')::jsonb,
    '{nutrientsPer100g,energy_kcal}', '11'::jsonb
  ),
  '{fullNutrients,1008,amount}', '11'::jsonb
)::text, true);
select set_config('test.usda_candidate_provenance', jsonb_build_object(
  'dataset', 'Foundation', 'release', '2026-12-01',
  'artifactSha256', repeat('f', 64), 'mappingVersion', 'gymx2-fdc-whole-food-v1',
  'recordSha256', repeat('9', 64)
)::text, true);
select is(public.import_usda_whole_food(current_setting('test.usda_candidate')::jsonb,
  current_setting('test.usda_candidate_provenance')::jsonb)::text,
  current_setting('test.usda_id'), 'approved FDC refresh stages candidate on the existing UUID');
select is(public.import_usda_whole_food(current_setting('test.usda_candidate')::jsonb,
  current_setting('test.usda_candidate_provenance')::jsonb)::text,
  current_setting('test.usda_id'), 'repeated candidate refresh remains idempotent');
select is(public.import_usda_whole_food(current_setting('test.usda_payload_updated')::jsonb,
  current_setting('test.usda_provenance_updated')::jsonb)::text,
  current_setting('test.usda_id'), 'replaying approved source facts leaves the staged candidate untouched');
reset role;
set local request.jwt.claims = '{}';
select is((select usda_candidate_provenance from public.nutrition_foods
  where id=current_setting('test.usda_id')::uuid), current_setting('test.usda_candidate_provenance')::jsonb,
  'an older exact-source replay does not clear newer candidate provenance');
select is((select nutrients_per_100g->>'energy_kcal' from public.nutrition_foods
  where id=current_setting('test.usda_id')::uuid), '0',
  'an unreviewed candidate leaves approved USDA facts unchanged');
select is((select name from public.nutrition_foods where id=current_setting('test.usda_id')::uuid),
  current_setting('test.usda_curated_name'), 'unreviewed refresh does not overwrite the curated display name');
select is((select nutrients_per_100g::text from public.nutrition_foods where id=current_setting('test.usda_id')::uuid),
  current_setting('test.usda_curated_nutrients'), 'unreviewed refresh does not overwrite approved nutrients');

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.usda_candidate_revision', (select revision::text
  from public.list_admin_whole_food_catalog_reviews(100)
  where food_id=current_setting('test.usda_id')::uuid and review_kind='usda_refresh'), true);
select lives_ok($$select public.review_usda_whole_food(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_candidate_revision')::integer, true,
  'legumes', null, array[]::text[], true, 'Synthetic refresh review')$$,
  'an approved USDA refresh changes facts only after an exact candidate review');
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.usda_id')::uuid), 0,
  'Admin role still cannot directly read the ownerless global USDA row');
reset role;
set local request.jwt.claims = '{}';
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.usda_id')::uuid), 1,
  'the trusted TAP operator sees the reviewed global USDA row before checking its facts');
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.usda_copy_id')::uuid), 1,
  'the trusted TAP operator sees the existing private copy before checking its facts');
select is((select category from public.nutrition_foods where id=current_setting('test.usda_id')::uuid), 'legumes',
  'refresh approval applies the Admin-selected category rather than the candidate suggestion');
select is((select subcategory from public.nutrition_foods where id=current_setting('test.usda_id')::uuid), null,
  'refresh approval applies the Admin-selected null subcategory rather than the candidate suggestion');
select is((select nutrients_per_100g->>'energy_kcal' from public.nutrition_foods
  where id=current_setting('test.usda_id')::uuid), '11',
  'review approval applies the newer candidate nutrients');
select is((select full_nutrients->'1008'->>'amount' from public.nutrition_foods
  where id=current_setting('test.usda_id')::uuid), '11',
  'review approval preserves the matching full-source energy value');
select is((select usda_import_provenance from public.nutrition_foods
  where id=current_setting('test.usda_id')::uuid), current_setting('test.usda_candidate_provenance')::jsonb,
  'review approval advances the current source provenance with its facts');
select is((select nutrients_per_100g->>'energy_kcal' from public.nutrition_foods
  where id=current_setting('test.usda_copy_id')::uuid), '0',
  'a private catalog copy stays frozen when its USDA source revision changes');
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select name from public.search_whole_food_catalog('Synthetic lentil source refresh', null, null, 50, 0)
  where food_id=current_setting('test.usda_id')::uuid),
  current_setting('test.usda_curated_name'), 'reviewed refresh continues to preserve the curated name');
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000010","role":"authenticated"}';
select throws_ok($$select public.copy_approved_usda_food_to_private(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_approved_revision')::integer)$$,
  'P0001', 'USDA food changed or is no longer approved for authoring',
  'a source revision change between search and copy is rejected');
select set_config('test.usda_latest_revision', (select revision::text
  from public.search_whole_food_catalog('Synthetic lentil source refresh', null, null, 50, 0)
  where food_id=current_setting('test.usda_id')::uuid), true);
select set_config('test.usda_latest_copy_id', public.copy_approved_usda_food_to_private(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_latest_revision')::integer
)::text, true);
select is(current_setting('test.usda_latest_copy_id') <> current_setting('test.usda_copy_id'), true,
  'copying a later approved source revision creates a distinct private snapshot');
select is((select count(*)::integer from public.nutrition_foods
  where owner_id='a5500000-0000-4000-8000-000000000010'
    and copied_from_food_id=current_setting('test.usda_id')::uuid), 2,
  'each author and source revision has one copy without overwriting older snapshots');
select is((select name from public.nutrition_foods
  where id=current_setting('test.usda_copy_id')::uuid), 'My curated lentil copy',
  'importing a later approved source revision preserves the owner-edited older copy');
select is((select copied_from_revision from public.nutrition_foods
  where id=current_setting('test.usda_copy_id')::uuid), current_setting('test.usda_approved_revision')::integer,
  'a later revision copy does not relink or rewrite the older private copy');
select is((select nutrients_per_100g->>'energy_kcal' from public.nutrition_foods
  where id=current_setting('test.usda_latest_copy_id')::uuid), '11',
  'a later private copy receives the exact approved source revision facts');
select is(public.copy_approved_usda_food_to_private(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_latest_revision')::integer)::text,
  current_setting('test.usda_latest_copy_id'),
  'repeating a newer source copy is idempotent');
reset role;

-- Role and raw-table boundaries: admins see only the review queue, members see no catalog rows,
-- authors see only their private/pending records plus confirmed reviewed public rows, and guests
-- cannot call the catalog projection.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::integer from public.search_whole_food_catalog('Synthetic test-only apple', null, null, 50, 0)), 0,
  'another nutrition author cannot search test-author private foods');
select is((select count(*)::integer from public.search_whole_food_catalog('Synthetic orange renamed', null, null, 50, 0)), 1,
  'an author can search their own private review draft');
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select count(*)::integer from public.nutrition_foods where id=current_setting('test.usda_id')::uuid), 0,
  'a member cannot read the raw global catalog row');
select throws_ok($$select * from public.search_whole_food_catalog('', null, null, 50, 0)$$,
  '42501', 'Signed-in nutrition author or admin access required',
  'a member cannot use nutrition-author catalog search before a member-plan entitlement exists');
reset role;

set local role anon;
set local search_path = public, extensions;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$select * from public.search_whole_food_catalog('', null, null, 50, 0)$$,
  '42501', null, 'a guest cannot call the authenticated whole-food catalog projection');
reset role;

-- A missing-JWT authenticated session cannot use the privileged local-fixture branch.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{}';
select throws_ok($$insert into public.nutrition_foods (
    owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients
  ) values (null, 'Forged ownerless row', '', 'per_100g', 100, 'g', '{}')$$,
  '42501', null, 'an authenticated role without an actor cannot seed an ownerless food');
reset role;

-- Creator account deletion clears nullable attribution but keeps the shared global food and
-- append-only review identity; source owner deletion still removes private owned rows by cascade.
reset role;
update public.nutrition_foods set catalog_status='retired'
where id=current_setting('test.usda_id')::uuid;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5500000-0000-4000-8000-000000000010","role":"authenticated"}';
select throws_ok($$select public.copy_approved_usda_food_to_private(
  current_setting('test.usda_id')::uuid, current_setting('test.usda_latest_revision')::integer)$$,
  'P0001', 'USDA food changed or is no longer approved for authoring',
  'a retired catalog source cannot be copied even at its last approved revision');
reset role;
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.usda_copy_id')::uuid and owner_id='a5500000-0000-4000-8000-000000000010'), 1,
  'retiring a catalog source preserves its already copied private snapshot');
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.usda_latest_copy_id')::uuid and owner_id='a5500000-0000-4000-8000-000000000010'), 1,
  'retiring a catalog source preserves its later copied private snapshot too');
delete from auth.users where id = 'a5500000-0000-4000-8000-000000000002';
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.apple_published_revision2_id')::uuid), 1,
  'deleting a nutritionist creator preserves their global approved projection');
select is((select created_by from public.nutrition_foods
  where id=current_setting('test.apple_published_revision2_id')::uuid), null,
  'global creator attribution becomes null without changing the food body');
select is((select count(*)::integer from public.nutrition_food_catalog_reviews
  where id=current_setting('test.apple_revision2_review_id')::uuid), 1,
  'approved review audit exists after the submitter account is deleted');
select is((select submitted_by::text from public.nutrition_food_catalog_reviews
  where id=current_setting('test.apple_revision2_review_id')::uuid), 'a5500000-0000-4000-8000-000000000002',
  'append-only review history keeps the exact submitter UUID after account deletion');
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.apple_source_id')::uuid), 0,
  'deleting the private source owner retains the existing private-food cascade');
delete from auth.users where id = 'a5500000-0000-4000-8000-000000000003';
select is((select count(*)::integer from public.nutrition_foods
  where id=current_setting('test.orange_source_id')::uuid), 0,
  'deleting another private owner cascades only their private foods');
select is((select count(*)::integer from public.nutrition_food_catalog_reviews
  where id=current_setting('test.orange_review_id')::uuid), 1,
  'stale review audit exists after its private food source is deleted');
select is((select decision from public.nutrition_food_catalog_reviews
  where id=current_setting('test.orange_review_id')::uuid), 'stale',
  'audit history for a deleted private food survives without blocking deletion');

select * from finish();
rollback;
