begin;
set local search_path = public, extensions;
grant usage on schema extensions to authenticated;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('a4000000-0000-4000-8000-000000000001', 'food-owner@example.test', '{"display_name":"Food Owner"}'),
  ('a4000000-0000-4000-8000-000000000002', 'nutrition-coach@example.test', '{"display_name":"Nutrition Coach"}'),
  ('a4000000-0000-4000-8000-000000000003', 'food-admin@example.test', '{"display_name":"Food Admin"}'),
  ('a4000000-0000-4000-8000-000000000004', 'food-moderator@example.test', '{"display_name":"Food Moderator"}'),
  ('a4000000-0000-4000-8000-000000000005', 'food-cleanup@example.test', '{"display_name":"Food Cleanup"}'),
  ('a4000000-0000-4000-8000-000000000006', 'food-linked-member@example.test', '{"display_name":"Food Linked Member"}');
update public.profiles set role = 'coach'
where id in (
  'a4000000-0000-4000-8000-000000000001',
  'a4000000-0000-4000-8000-000000000002',
  'a4000000-0000-4000-8000-000000000005'
);
update public.profiles set role = 'admin'
where id = 'a4000000-0000-4000-8000-000000000003';
update public.profiles set role = 'moderator'
where id = 'a4000000-0000-4000-8000-000000000004';
insert into public.coach_credentials (
  id, coach_id, kind, organization, title, status,
  professional_classification, jurisdiction_country, jurisdiction_region,
  authorization_revision
) values
  ('a4100000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001',
   'education', 'Synthetic University', 'Nutrition degree', 'verified',
   'nutritionist', 'US', 'NY', 1),
  ('a4100000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-000000000002',
   'education', 'Synthetic University', 'Nutrition degree', 'verified',
   'nutritionist', 'US', 'NY', 1),
  ('a4100000-0000-4000-8000-000000000005', 'a4000000-0000-4000-8000-000000000005',
   'education', 'Synthetic University', 'Nutrition degree', 'verified',
   'nutritionist', 'US', 'NY', 1);
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country,
  jurisdiction_region, credential_id, credential_revision, source, reviewed_at
) values
  ('a4000000-0000-4000-8000-000000000001', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000001', 1, 'nutrition_application', now()),
  ('a4000000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000002', 1, 'nutrition_application', now()),
  ('a4000000-0000-4000-8000-000000000005', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000005', 1, 'nutrition_application', now());
insert into public.coach_members (coach_id, member_id)
values ('a4000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-000000000006');

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a4000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok(
  $$insert into public.nutrition_foods
      (owner_id, name, basis_kind, basis_amount, basis_unit, nutrients)
    values
      ('a4000000-0000-4000-8000-000000000001', 'Synthetic oats', 'per_100g', 100, 'g', '{"energy_kcal":200,"protein_g":8}')$$,
  'an approved nutrition professional can add a private user-entered food label'
);
select set_config('test.food_id', (
  select id::text from public.nutrition_foods
  where owner_id = 'a4000000-0000-4000-8000-000000000001' and name = 'Synthetic oats'
), true);
select is((select count(*)::int from public.nutrition_foods), 1,
  'a food owner can read their private library entry');
select throws_ok(
  $$insert into public.nutrition_foods
      (owner_id, name, basis_kind, basis_amount, basis_unit, nutrients, data_origin)
    values
      ('a4000000-0000-4000-8000-000000000001', 'Forged provider food', 'per_100g', 100, 'g', '{"protein_g":12}', 'usda_verified')$$,
  '42501', null,
  'ordinary clients cannot set a provider-verified provenance marker'
);
select throws_ok(
  $$insert into public.nutrition_foods
      (owner_id, name, basis_kind, basis_amount, basis_unit, nutrients)
    values
      ('a4000000-0000-4000-8000-000000000002', 'Spoofed owner', 'per_100g', 100, 'g', '{}')$$,
  '42501', null,
  'a caller cannot create a food row for another owner'
);
select throws_ok(
  $$insert into public.nutrition_foods
      (owner_id, name, basis_kind, basis_amount, basis_unit, nutrients)
    values ('a4000000-0000-4000-8000-000000000001', 'Invalid negative label', 'per_100g', 100, 'g', '{"protein_g":-1}')$$,
  '23514', null,
  'database constraints reject negative nutrient values'
);
select throws_ok(
  $$insert into public.nutrition_foods
      (owner_id, name, basis_kind, basis_amount, basis_unit, nutrients)
    values ('a4000000-0000-4000-8000-000000000001', 'Invalid unknown field', 'per_100g', 100, 'g', '{"allergen_free":true}')$$,
  '23514', null,
  'database constraints reject unrecognized nutrient keys'
);
select throws_ok(
  $$update public.nutrition_foods set owner_id = 'a4000000-0000-4000-8000-000000000002'
    where id = current_setting('test.food_id')::uuid$$,
  '42501', null,
  'a caller cannot transfer a food row by changing its owner'
);

select set_config('test.recipe_id', public.save_private_nutrition_recipe(
  null, 'Oat bowl', 'Simple breakfast', 'Mix and serve.', 2, 5, 0,
  array['vegetarian'], '',
  jsonb_build_array(jsonb_build_object(
    'food_id', current_setting('test.food_id'), 'amount', '50', 'unit', 'g'
  )), false
)::text, true);
select set_config('test.initial_recipe_revision', (
  select updated_at::text from public.nutrition_recipes
  where id = current_setting('test.recipe_id')::uuid
), true);
select set_config('test.ingredient_id', (
  select id::text from public.nutrition_recipe_ingredients
  where recipe_id = current_setting('test.recipe_id')::uuid
), true);
select is((select count(*)::int from public.nutrition_recipes), 1,
  'the owner RPC creates a private recipe');
select is((select count(*)::int from public.nutrition_recipe_ingredients), 1,
  'the owner recipe contains its saved ingredient');
select is((select nutrients_snapshot->>'protein_g' from public.nutrition_recipe_ingredients
  where id = current_setting('test.ingredient_id')::uuid), '8',
  'a recipe ingredient captures its original food facts');
select throws_ok(
  $$insert into public.nutrition_recipe_ingredients
      (owner_id, recipe_id, food_id, amount, amount_unit, food_name_snapshot, basis_kind_snapshot,
       basis_amount_snapshot, basis_unit_snapshot, nutrients_snapshot)
    values
      ('a4000000-0000-4000-8000-000000000001', current_setting('test.recipe_id')::uuid, current_setting('test.food_id')::uuid,
       1, 'g', 'Forged snapshot', 'per_100g', 100, 'g', '{"protein_g":999}')$$,
  '42501', null,
  'direct client writes cannot forge saved ingredient snapshots'
);
select set_config('test.second_recipe_id', public.save_private_nutrition_recipe(
  null, 'Second recipe', '', 'Mix.', 1, null, null, array[]::text[], '',
  jsonb_build_array(jsonb_build_object(
    'food_id', current_setting('test.food_id'), 'amount', '25', 'unit', 'g'
  )), false
)::text, true);
select set_config('test.foreign_ingredient_id', (
  select id::text from public.nutrition_recipe_ingredients
  where recipe_id = current_setting('test.second_recipe_id')::uuid
), true);
select throws_ok(
  $$select public.save_private_nutrition_recipe(
    current_setting('test.recipe_id')::uuid, 'Must roll back', '', 'Serve.',
    2, 5, 0, array[]::text[], '',
    jsonb_build_array(
      jsonb_build_object('food_id', current_setting('test.food_id'), 'amount', '10', 'unit', 'g'),
      jsonb_build_object('id', current_setting('test.foreign_ingredient_id'),
        'food_id', current_setting('test.food_id'), 'amount', '10', 'unit', 'g')
    ), false)$$,
  'P0002', 'Recipe ingredient not found',
  'a foreign same-owner recipe ingredient ID is rejected'
);
select is((select title from public.nutrition_recipes
  where id = current_setting('test.recipe_id')::uuid), 'Oat bowl',
  'a failed multi-ingredient save rolls back recipe metadata');
select is((select count(*)::int from public.nutrition_recipe_ingredients
  where recipe_id = current_setting('test.recipe_id')::uuid), 1,
  'a failed multi-ingredient save rolls back ingredient deletion and insertion');
select is((select amount from public.nutrition_recipe_ingredients
  where id = current_setting('test.ingredient_id')::uuid), 50::numeric,
  'a failed multi-ingredient save preserves the original ingredient amount');

update public.nutrition_foods set nutrients = '{"energy_kcal":500,"protein_g":20}'
where id = current_setting('test.food_id')::uuid;
select is(public.save_private_nutrition_recipe(
  current_setting('test.recipe_id')::uuid, 'Oat bowl renamed', 'Saved facts remain fixed',
  'Mix and serve.', 2, 5, 0, array['vegetarian'], '',
  jsonb_build_array(jsonb_build_object(
    'id', current_setting('test.ingredient_id'),
    'food_id', current_setting('test.food_id'), 'amount', '75', 'unit', 'g'
  )), false
)::text, current_setting('test.recipe_id'),
  'renaming and saving the recipe preserves its recipe identity');
select is((select id::text from public.nutrition_recipe_ingredients
  where recipe_id = current_setting('test.recipe_id')::uuid),
  current_setting('test.ingredient_id'),
  'ordinary recipe saves preserve existing ingredient IDs');
select is((select nutrients_snapshot->>'protein_g' from public.nutrition_recipe_ingredients
  where id = current_setting('test.ingredient_id')::uuid), '8',
  'editing the food label does not silently change the saved recipe facts');
select is((select amount * (nutrients_snapshot->>'protein_g')::numeric / basis_amount_snapshot
  from public.nutrition_recipe_ingredients where id = current_setting('test.ingredient_id')::uuid), 6::numeric,
  'quantity edits scale using the captured nutrient basis');
select ok((select updated_at > current_setting('test.initial_recipe_revision')::timestamptz
  from public.nutrition_recipes where id = current_setting('test.recipe_id')::uuid),
  'a successful recipe save changes its editor revision');
select set_config('test.pre_refresh_revision', (
  select updated_at::text from public.nutrition_recipes
  where id = current_setting('test.recipe_id')::uuid
), true);
select is(public.refresh_private_nutrition_recipe_facts(current_setting('test.recipe_id')::uuid), 1,
  'the owner can explicitly refresh saved ingredient facts');
select is((select nutrients_snapshot->>'protein_g' from public.nutrition_recipe_ingredients
  where id = current_setting('test.ingredient_id')::uuid), '20',
  'explicit refresh replaces the captured label facts');
select ok((select updated_at > current_setting('test.pre_refresh_revision')::timestamptz
  from public.nutrition_recipes where id = current_setting('test.recipe_id')::uuid),
  'explicit refresh changes its editor revision so refreshed snapshots can remount');

select set_config('test.duplicate_id', public.duplicate_private_nutrition_recipe(
  current_setting('test.recipe_id')::uuid
)::text, true);
select is((select count(*)::int from public.nutrition_recipe_ingredients
  where recipe_id = current_setting('test.duplicate_id')::uuid), 1,
  'the owner can duplicate a recipe with its captured ingredient');
select isnt((select id::text from public.nutrition_recipe_ingredients
  where recipe_id = current_setting('test.duplicate_id')::uuid),
  current_setting('test.ingredient_id'),
  'a duplicate receives a new ingredient identity');
select is((select nutrients_snapshot->>'protein_g' from public.nutrition_recipe_ingredients
  where recipe_id = current_setting('test.duplicate_id')::uuid), '20',
  'a duplicate retains the source recipe nutrient snapshot');

select is(public.delete_private_nutrition_recipe(current_setting('test.duplicate_id')::uuid), true,
  'the owner RPC deletes only their own recipe');
select is((select count(*)::int from public.nutrition_recipes
  where id = current_setting('test.duplicate_id')::uuid), 0,
  'recipe deletion cascades its owned ingredient rows');

-- A linked nutrition professional is not granted the member's private library or recipe.
reset role;
-- Seed the member's legacy rows as trusted fixtures: the whole_food_catalog guard requires no JWT caller.
select set_config('request.jwt.claims', '', true);
insert into public.nutrition_foods (
  id, owner_id, name, basis_kind, basis_amount, basis_unit, nutrients
) values (
  'a4300000-0000-4000-8000-000000000006',
  'a4000000-0000-4000-8000-000000000006',
  'Linked member legacy label', 'per_100g', 100, 'g', '{"protein_g":5}'
);
insert into public.nutrition_recipes (id, owner_id, title, servings)
values (
  'a4400000-0000-4000-8000-000000000006',
  'a4000000-0000-4000-8000-000000000006',
  'Linked member legacy recipe', 1
);
insert into public.nutrition_recipe_ingredients(
  owner_id, recipe_id, food_id, amount, amount_unit, food_name_snapshot,
  basis_kind_snapshot, basis_amount_snapshot, basis_unit_snapshot, nutrients_snapshot
) values (
  'a4000000-0000-4000-8000-000000000006',
  'a4400000-0000-4000-8000-000000000006',
  'a4300000-0000-4000-8000-000000000006',
  20, 'g', 'Linked member legacy label', 'per_100g', 100, 'g', '{"protein_g":5}'
);
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a4000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.nutrition_foods), 0,
  'a linked nutrition professional cannot read another member food library');
select is((select count(*)::int from public.nutrition_recipes), 0,
  'a linked nutrition professional cannot read another member recipes');
select is((select count(*)::int from public.nutrition_recipe_ingredients), 0,
  'a linked nutrition professional cannot read another member ingredient snapshots');
select lives_ok(
  $$insert into public.nutrition_foods
      (owner_id, name, basis_kind, basis_amount, basis_unit, nutrients)
    values ('a4000000-0000-4000-8000-000000000002', 'Coach owned food', 'per_label_serving', 1, 'serving', '{"protein_g":3}')$$,
  'a nutrition professional can use their own private food library'
);
select set_config('test.coach_food_id', (
  select id::text from public.nutrition_foods where owner_id = 'a4000000-0000-4000-8000-000000000002'
), true);
select throws_ok(
  $$select public.save_private_nutrition_recipe(
    null, 'Cross-owner recipe', '', 'No.', 1, null, null, '{}', '',
    jsonb_build_array(jsonb_build_object(
      'food_id', current_setting('test.food_id'), 'amount', '1', 'unit', 'g'
    )), false)$$,
  '42501', 'Only your own food entries can be used in recipes',
  'recipe writes reject another owner food even through the security-definer RPC'
);
select is((select count(*)::int from public.nutrition_recipes), 0,
  'a rejected cross-owner ingredient write creates no partial recipe');
select throws_ok(
  $$select public.duplicate_private_nutrition_recipe(current_setting('test.recipe_id')::uuid)$$,
  'P0002', 'Recipe not found',
  'a professional cannot duplicate another member recipe');
select throws_ok(
  $$select public.save_private_nutrition_recipe(
    current_setting('test.recipe_id')::uuid, 'Foreign edit', '', 'No.',
    1, null, null, '{}', '',
    jsonb_build_array(jsonb_build_object(
      'food_id', current_setting('test.coach_food_id'), 'amount', '1', 'unit', 'g'
    )), false)$$,
  'P0002', 'Recipe not found',
  'a professional cannot save another member recipe');
select throws_ok(
  $$select public.refresh_private_nutrition_recipe_facts(current_setting('test.recipe_id')::uuid)$$,
  'P0002', 'Recipe not found',
  'a professional cannot refresh another member recipe');
select is(public.delete_private_nutrition_recipe(current_setting('test.recipe_id')::uuid), false,
  'a professional cannot delete another member recipe');
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a4000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.nutrition_foods), 0,
  'administrators cannot read another user''s private food library');
select is((select count(*)::int from public.nutrition_recipes), 0,
  'administrators cannot read another user''s private recipes');
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a4000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.nutrition_foods), 0,
  'moderators cannot read another user''s private food library');
select is((select count(*)::int from public.nutrition_recipes), 0,
  'moderators cannot read another user''s private recipes');
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a4000000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.nutrition_foods), 0,
  'another approved author cannot read a different owner''s private food library');
select lives_ok(
  $$insert into public.nutrition_foods
      (owner_id, name, basis_kind, basis_amount, basis_unit, nutrients)
    values ('a4000000-0000-4000-8000-000000000005', 'Cleanup food', 'per_100g', 100, 'g', '{"protein_g":1}')$$,
  'an approved author can create its own food for profile cleanup coverage'
);
select set_config('test.cleanup_food_id', (
  select id::text from public.nutrition_foods where owner_id = 'a4000000-0000-4000-8000-000000000005'
), true);
select set_config('test.cleanup_recipe_id', public.save_private_nutrition_recipe(
  null, 'Cleanup recipe', '', 'Mix.', 1, null, null, '{}', '',
  jsonb_build_array(jsonb_build_object(
    'food_id', current_setting('test.cleanup_food_id'), 'amount', '10', 'unit', 'g'
  )), false
)::text, true);
reset role;
delete from public.coach_professional_capabilities
where coach_id = 'a4000000-0000-4000-8000-000000000005';
delete from public.profiles where id = 'a4000000-0000-4000-8000-000000000005';
select is((select count(*)::int from public.nutrition_foods
  where owner_id = 'a4000000-0000-4000-8000-000000000005'), 0,
  'profile deletion cascades its private foods');
select is((select count(*)::int from public.nutrition_recipes
  where owner_id = 'a4000000-0000-4000-8000-000000000005'), 0,
  'profile deletion cascades its private recipes');
select is((select count(*)::int from public.nutrition_recipe_ingredients
  where owner_id = 'a4000000-0000-4000-8000-000000000005'), 0,
  'profile deletion cascades its private recipe ingredients');

-- An ordinary recipe edit remains possible after the source food is removed, while refresh fails closed.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a4000000-0000-4000-8000-000000000001","role":"authenticated"}';
delete from public.nutrition_foods where id = current_setting('test.food_id')::uuid;
select is((select food_id from public.nutrition_recipe_ingredients
  where id = current_setting('test.ingredient_id')::uuid), null,
  'food deletion clears only the recipe food link');
select is(public.save_private_nutrition_recipe(
  current_setting('test.recipe_id')::uuid, 'Saved after food removal', '', 'Serve.',
  2, 5, 0, array[]::text[], '',
  jsonb_build_array(jsonb_build_object(
    'id', current_setting('test.ingredient_id'), 'food_id', null, 'amount', '90', 'unit', 'g'
  )), false
)::text, current_setting('test.recipe_id'),
  'the owner can edit an existing snapshot after its food entry is deleted');
select is((select nutrients_snapshot->>'protein_g' from public.nutrition_recipe_ingredients
  where id = current_setting('test.ingredient_id')::uuid), '20',
  'editing after source deletion preserves the captured nutrient facts');
select is((select count(*)::int from public.nutrition_recipe_ingredients
  where recipe_id = current_setting('test.recipe_id')::uuid), 1,
  'editing after source deletion preserves the ingredient row');
select throws_ok(
  $$select public.refresh_private_nutrition_recipe_facts(current_setting('test.recipe_id')::uuid)$$,
  'P0001', 'Remove deleted food entries before refreshing recipe facts',
  'explicit refresh refuses to replace snapshots when a source food is deleted'
);

select * from finish();
rollback;
