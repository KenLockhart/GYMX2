begin;
set local search_path = public, extensions;
-- The clean schema-only bootstrap omits extension ACLs; this transaction-local grant exposes pgTAP only while assertions run.
grant usage on schema extensions to authenticated;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('a5000000-0000-4000-8000-000000000001', 'meal-owner@example.test', '{"display_name":"Meal Owner"}'),
  ('a5000000-0000-4000-8000-000000000002', 'meal-coach@example.test', '{"display_name":"Meal Coach"}'),
  ('a5000000-0000-4000-8000-000000000003', 'meal-admin@example.test', '{"display_name":"Meal Admin"}'),
  ('a5000000-0000-4000-8000-000000000004', 'meal-moderator@example.test', '{"display_name":"Meal Moderator"}'),
  ('a5000000-0000-4000-8000-000000000005', 'meal-cleanup@example.test', '{"display_name":"Meal Cleanup"}');
update public.profiles set role = 'coach'
  where id in ('a5000000-0000-4000-8000-000000000001',
               'a5000000-0000-4000-8000-000000000002');
update public.profiles set role = 'admin'
  where id = 'a5000000-0000-4000-8000-000000000003';
update public.profiles set role = 'moderator'
  where id = 'a5000000-0000-4000-8000-000000000004';
insert into public.coach_members(coach_id, member_id)
  values ('a5000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-000000000005');
insert into public.coach_credentials (
  id, coach_id, kind, organization, title, status,
  professional_classification, jurisdiction_country, jurisdiction_region,
  authorization_revision
) values
  ('a5100000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001',
   'education', 'Synthetic University', 'Nutrition degree', 'verified',
   'nutritionist', 'US', 'NY', 1),
  ('a5100000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-000000000002',
   'education', 'Synthetic University', 'Nutrition degree', 'verified',
   'nutritionist', 'US', 'NY', 1);
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country,
  jurisdiction_region, credential_id, credential_revision, source, reviewed_at
) values
  ('a5000000-0000-4000-8000-000000000001', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a5100000-0000-4000-8000-000000000001', 1, 'nutrition_application', now()),
  ('a5000000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a5100000-0000-4000-8000-000000000002', 1, 'nutrition_application', now());
insert into public.nutrition_meal_plans(id, owner_id, title, duration_days) values
  ('a5200000-0000-4000-8000-000000000003', 'a5000000-0000-4000-8000-000000000003', 'Legacy admin plan', 1),
  ('a5200000-0000-4000-8000-000000000004', 'a5000000-0000-4000-8000-000000000004', 'Legacy moderator plan', 1);

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5000000-0000-4000-8000-000000000001","role":"authenticated"}';

select lives_ok($$insert into public.nutrition_foods
  (owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients, allergen_statement)
  values ('a5000000-0000-4000-8000-000000000001', 'Synthetic oats', 'Test Mill', 'per_100g', 100, 'g',
    '{"energy_kcal":null,"protein_g":8}', 'May contain wheat')$$,
  'owner can create a private source food');
select set_config('test.food_id', (select id::text from public.nutrition_foods where name = 'Synthetic oats'), true);
select set_config('test.recipe_id', public.save_private_nutrition_recipe(
  null, 'Overnight oats', 'Cold breakfast', 'Mix and chill.', 2, 5, null, array['vegetarian'], 'Contains oats.',
  jsonb_build_array(jsonb_build_object('food_id', current_setting('test.food_id'), 'amount', 50, 'unit', 'g')), false
)::text, true);
select set_config('test.recipe_ingredient_id', (select id::text from public.nutrition_recipe_ingredients
  where recipe_id = current_setting('test.recipe_id')::uuid), true);

select set_config('test.plan_id', public.create_private_nutrition_meal_plan('Ninety day plan', 90, false)::text, true);
select is((select count(*)::integer from public.nutrition_meal_plan_days
  where plan_id = current_setting('test.plan_id')::uuid), 90,
  'a custom plan creates the complete requested day range');
select is((select count(*)::integer from public.nutrition_meal_plan_days
  where plan_id = current_setting('test.plan_id')::uuid and day_index = 90), 1,
  '90-day plans include their final day');
select throws_ok($$select public.create_private_nutrition_meal_plan('Too long', 367, false)$$,
  '22023', 'Invalid meal plan details', 'plan duration is capped at 366 days');
select throws_ok($$select public.create_private_nutrition_meal_plan('   ', 7, false)$$,
  '22023', 'Invalid meal plan details', 'plan title cannot be blank');

select set_config('test.meal_id', meal_id::text, true)
from public.add_private_nutrition_plan_meal(
  current_setting('test.plan_id')::uuid, current_setting('test.recipe_id')::uuid,
  1, 1, 'breakfast', 2
);
select is((select recipe_snapshot->>'title' from public.nutrition_plan_meals
  where id = current_setting('test.meal_id')::uuid), 'Overnight oats',
  'adding an owned recipe captures its title in the meal snapshot');
select is((select food_name_snapshot from public.nutrition_plan_meal_ingredients
  where meal_id = current_setting('test.meal_id')::uuid), 'Synthetic oats',
  'adding a recipe atomically copies its ingredient label facts');
select is((select food_facts_snapshot->'nutrients'->>'protein_g'
  from public.nutrition_plan_meal_ingredients where meal_id = current_setting('test.meal_id')::uuid), '8',
  'meal snapshot captures original nutrient values');
select is((select food_facts_snapshot->'nutrients'->>'energy_kcal'
  from public.nutrition_plan_meal_ingredients where meal_id = current_setting('test.meal_id')::uuid), null,
  'unknown nutrient values remain unknown in meal snapshots');

select throws_ok($$insert into public.nutrition_meal_plans(owner_id,title,duration_days)
  values ('a5000000-0000-4000-8000-000000000001','Direct insert',1)$$,
  '42501', null, 'authenticated clients cannot bypass owner RPCs with direct plan inserts');
select throws_ok($$update public.nutrition_plan_meals set portions = 20
  where id = current_setting('test.meal_id')::uuid$$,
  '42501', null, 'authenticated clients cannot directly rewrite meal facts');
select throws_ok($$select public.add_private_nutrition_plan_meal(
  current_setting('test.plan_id')::uuid, 'a5000000-0000-4000-8000-000000000002',
  2, 1, 'lunch', 1)$$,
  '42501', 'Choose one of your saved recipes', 'a plan cannot link another owner recipe');
select throws_ok($$select public.add_private_nutrition_plan_meal(
  current_setting('test.plan_id')::uuid, current_setting('test.recipe_id')::uuid,
  2, 91, 'lunch', 1)$$,
  '22023', 'Choose a day within this plan', 'a meal cannot be placed outside the plan duration');
select throws_ok($$select public.add_private_nutrition_plan_meal(
  current_setting('test.plan_id')::uuid, current_setting('test.recipe_id')::uuid,
  2, 2, 'lunch', 0)$$,
  '22023', 'Invalid meal details', 'meal portions must be positive and bounded');

select set_config('test.plan_revision', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan_id')::uuid), true);
select set_config('test.day2_meal_id', meal_id::text, true)
from public.add_private_nutrition_plan_meal(
  current_setting('test.plan_id')::uuid, current_setting('test.recipe_id')::uuid,
  current_setting('test.plan_revision')::integer, 2, 'lunch', 1
);
select set_config('test.plan_revision', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan_id')::uuid), true);
select throws_ok($$select public.update_private_nutrition_meal_plan(
  current_setting('test.plan_id')::uuid, current_setting('test.plan_revision')::integer,
  'Shortened plan', 1, false)$$,
  '23514', 'Move or remove meals beyond the new duration before shortening this plan',
  'duration cannot shrink past existing meals');
select is((select duration_days from public.nutrition_meal_plans where id = current_setting('test.plan_id')::uuid), 90,
  'failed duration shrink preserves the original plan');
select set_config('test.latest_revision', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan_id')::uuid), true);
select lives_ok($$select public.set_private_nutrition_meal_day_type(
  current_setting('test.plan_id')::uuid, current_setting('test.latest_revision')::integer,
  1, 'training')$$,
  'owner can tag a plan day as training');
select is((select day_type from public.nutrition_meal_plan_days
  where plan_id = current_setting('test.plan_id')::uuid and day_index = 1), 'training',
  'training/rest day tags persist');
select throws_ok($$select public.set_private_nutrition_meal_day_type(
  current_setting('test.plan_id')::uuid, current_setting('test.plan_revision')::integer,
  1, 'training')$$,
  '40001', 'Meal plan changed in another tab; reload and try again',
  'a stale plan revision cannot overwrite newer edits');
select throws_ok($$select public.refresh_private_nutrition_plan_meal(
  current_setting('test.plan_id')::uuid, current_setting('test.meal_id')::uuid, null)$$,
  '22023', 'Invalid plan revision', 'recipe refresh rejects a NULL optimistic revision');
select set_config('test.failed_refresh_revision', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan_id')::uuid), true);
select throws_ok($$select public.refresh_private_nutrition_plan_meal(
  current_setting('test.plan_id')::uuid, current_setting('test.meal_id')::uuid,
  current_setting('test.plan_revision')::integer)$$,
  '40001', 'Meal plan changed in another tab; reload and try again',
  'stale recipe refresh is rejected');
select is((select revision from public.nutrition_meal_plans
  where id = current_setting('test.plan_id')::uuid), current_setting('test.failed_refresh_revision')::integer,
  'NULL and stale refresh failures do not advance the plan revision');
select is((select food_facts_snapshot->'nutrients'->>'protein_g'
  from public.nutrition_plan_meal_ingredients where meal_id = current_setting('test.meal_id')::uuid), '8',
  'NULL and stale refresh failures preserve captured recipe facts');

select set_config('test.recipe_revision', (select updated_at::text from public.nutrition_recipes
  where id = current_setting('test.recipe_id')::uuid), true);
select lives_ok($$update public.nutrition_foods set nutrients = '{"energy_kcal":null,"protein_g":20}'
  where id = current_setting('test.food_id')::uuid$$,
  'owner can update a user-entered source label');
select is(public.refresh_private_nutrition_recipe_facts(current_setting('test.recipe_id')::uuid), 1,
  'owner explicitly refreshes the source recipe facts');
select is((select food_facts_snapshot->'nutrients'->>'protein_g'
  from public.nutrition_plan_meal_ingredients where meal_id = current_setting('test.meal_id')::uuid), '8',
  'source food edits do not silently change an existing plan snapshot');
select lives_ok($$select public.save_private_nutrition_recipe(
  current_setting('test.recipe_id')::uuid, 'Overnight oats updated', 'Updated description', 'Mix and chill.',
  2, 5, null, array['vegetarian'], 'Contains oats.',
  jsonb_build_array(jsonb_build_object('id', current_setting('test.recipe_ingredient_id'),
    'food_id', current_setting('test.food_id'), 'amount', 50, 'unit', 'g')), false)$$,
  'owner can change the saved source recipe header');
select is((select recipe_snapshot->>'title' from public.nutrition_plan_meals
  where id = current_setting('test.meal_id')::uuid), 'Overnight oats',
  'source recipe title edits do not silently change a plan snapshot');
select set_config('test.plan_revision', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan_id')::uuid), true);
select lives_ok($$select public.refresh_private_nutrition_plan_meal(
  current_setting('test.plan_id')::uuid, current_setting('test.meal_id')::uuid,
  current_setting('test.plan_revision')::integer)$$,
  'owner explicitly refreshes one plan meal from its current recipe');
select is((select food_facts_snapshot->'nutrients'->>'protein_g'
  from public.nutrition_plan_meal_ingredients where meal_id = current_setting('test.meal_id')::uuid), '20',
  'explicit plan meal refresh replaces captured source facts');
select is((select recipe_snapshot->>'title' from public.nutrition_plan_meals
  where id = current_setting('test.meal_id')::uuid), 'Overnight oats updated',
  'explicit refresh captures the current source recipe header');
select set_config('test.plan_revision', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan_id')::uuid), true);
select lives_ok($$select public.refresh_private_nutrition_plan_meal(
  current_setting('test.plan_id')::uuid, current_setting('test.day2_meal_id')::uuid,
  current_setting('test.plan_revision')::integer)$$,
  'each plan meal refresh is explicit and revision checked');
select is((select food_facts_snapshot->'nutrients'->>'protein_g'
  from public.nutrition_plan_meal_ingredients where meal_id = current_setting('test.day2_meal_id')::uuid), '20',
  'the second meal now has matching saved food facts');

select set_config('test.plan_revision', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan_id')::uuid), true);
select lives_ok($$select public.update_private_nutrition_plan_meal_portions(
  current_setting('test.plan_id')::uuid, current_setting('test.meal_id')::uuid,
  current_setting('test.plan_revision')::integer, 3.5)$$,
  'owner can update meal portions');
select is((select source_ingredient_id::text from public.nutrition_plan_meal_ingredients
  where meal_id = current_setting('test.meal_id')::uuid), current_setting('test.recipe_ingredient_id'),
  'portion edits preserve captured source ingredient identity');
select is((select food_facts_snapshot->'nutrients'->>'protein_g'
  from public.nutrition_plan_meal_ingredients where meal_id = current_setting('test.meal_id')::uuid), '20',
  'portion edits preserve captured source nutrition facts');

select set_config('test.copy_plan_id', public.duplicate_private_nutrition_meal_plan(
  current_setting('test.plan_id')::uuid, 'Private template copy', true)::text, true);
select is((select is_template from public.nutrition_meal_plans
  where id = current_setting('test.copy_plan_id')::uuid), true,
  'owner can save a plan copy as a private template');
select is((select count(*)::integer from public.nutrition_plan_meals
  where plan_id = current_setting('test.copy_plan_id')::uuid), 2,
  'plan copy duplicates all meals');
select isnt((select id::text from public.nutrition_plan_meals
  where plan_id = current_setting('test.copy_plan_id')::uuid and day_index = 1),
  current_setting('test.meal_id'), 'plan copy receives a new meal ID');
select is((select source_ingredient_id::text from public.nutrition_plan_meal_ingredients i
  join public.nutrition_plan_meals m on m.id = i.meal_id
  where m.plan_id = current_setting('test.copy_plan_id')::uuid and m.day_index = 1),
  current_setting('test.recipe_ingredient_id'), 'plan copy preserves source ingredient identity');
select is((select food_facts_snapshot->'nutrients'->>'protein_g' from public.nutrition_plan_meal_ingredients i
  join public.nutrition_plan_meals m on m.id = i.meal_id
  where m.plan_id = current_setting('test.copy_plan_id')::uuid and m.day_index = 1), '20',
  'plan copy preserves saved facts');

select set_config('test.plan_revision', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan_id')::uuid), true);
select lives_ok($$select public.move_private_nutrition_plan_meal(
  current_setting('test.plan_id')::uuid, current_setting('test.meal_id')::uuid,
  current_setting('test.plan_revision')::integer, 2, 'lunch', 1)$$,
  'owner can move a meal to another day and slot');
select is((select day_index from public.nutrition_plan_meals where id = current_setting('test.meal_id')::uuid), 2,
  'moved meal adopts the selected day');
select is((select slot from public.nutrition_plan_meals where id = current_setting('test.meal_id')::uuid), 'lunch',
  'moved meal adopts the selected slot');
select is((select position from public.nutrition_plan_meals where id = current_setting('test.meal_id')::uuid), 1,
  'moving a meal into a populated slot places it at the requested position');
select is((select position from public.nutrition_plan_meals where id = current_setting('test.day2_meal_id')::uuid), 2,
  'moving a meal preserves unique contiguous order for existing meals');

select set_config('test.plan_revision', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan_id')::uuid), true);
select set_config('test.grocery_list_id', public.generate_private_nutrition_grocery_list(
  current_setting('test.plan_id')::uuid, current_setting('test.plan_revision')::integer,
  1, 2, 2)::text, true);
select is((select count(*)::integer from public.nutrition_grocery_items
  where list_id = current_setting('test.grocery_list_id')::uuid and origin = 'generated'), 1,
  'grocery generation consolidates the same saved food and unit across plan meals');
select is((select amount from public.nutrition_grocery_items
  where list_id = current_setting('test.grocery_list_id')::uuid and origin = 'generated'), 225::numeric,
  'grocery quantity scales from saved meal portions and household size');
select is((select food_facts_snapshot->'nutrients'->>'protein_g' from public.nutrition_grocery_items
  where list_id = current_setting('test.grocery_list_id')::uuid and origin = 'generated'), '20',
  'generated grocery items preserve snapshot facts');
select is((select source_revision from public.nutrition_grocery_lists
  where id = current_setting('test.grocery_list_id')::uuid), current_setting('test.plan_revision')::integer,
  'grocery generation records the exact plan revision it used');
select throws_ok($$select public.generate_private_nutrition_grocery_list(
  current_setting('test.plan_id')::uuid, current_setting('test.plan_revision')::integer,
  0, 1, 1)$$,
  '22023', 'Choose days within this plan', 'grocery generation rejects out-of-range day selections');
select throws_ok($$select public.generate_private_nutrition_grocery_list(
  current_setting('test.plan_id')::uuid, current_setting('test.plan_revision')::integer,
  1, 2, 0)$$,
  '22023', 'Invalid grocery list range or household scale', 'household scaling must be valid and bounded');

select set_config('test.manual_item_id', public.add_private_nutrition_grocery_item(
  current_setting('test.grocery_list_id')::uuid, 'Lemons', 2, 'serving', 'produce')::text, true);
select lives_ok($$select public.set_private_nutrition_grocery_item_checked(
  current_setting('test.grocery_list_id')::uuid, current_setting('test.manual_item_id')::uuid, true)$$,
  'owner can persist a grocery checklist check');
select is((select checked from public.nutrition_grocery_items where id = current_setting('test.manual_item_id')::uuid), true,
  'manual checklist state remains saved');
select lives_ok($$select public.set_private_nutrition_grocery_item_category(
  current_setting('test.grocery_list_id')::uuid, current_setting('test.manual_item_id')::uuid, 'pantry')$$,
  'owner can categorize a manual checklist item');
select is((select category from public.nutrition_grocery_items where id = current_setting('test.manual_item_id')::uuid), 'pantry',
  'grocery category change persists');
select throws_ok($$select public.update_private_nutrition_grocery_item(
  current_setting('test.grocery_list_id')::uuid,
  (select id from public.nutrition_grocery_items where list_id = current_setting('test.grocery_list_id')::uuid and origin = 'generated' limit 1),
  'Forged generated item', 1, 'g', 'other')$$,
  'P0002', 'Manual grocery item not found', 'manual edits cannot rewrite generated provenance');
select lives_ok($$select public.update_private_nutrition_grocery_item(
  current_setting('test.grocery_list_id')::uuid,
  current_setting('test.manual_item_id')::uuid, 'Lime', 3, 'serving', 'produce')$$,
  'owner can update name, amount, and category of a manual item');
select is((select name from public.nutrition_grocery_items where id = current_setting('test.manual_item_id')::uuid), 'Lime',
  'manual item updates persist on the saved list');

select set_config('test.new_list_id', public.generate_private_nutrition_grocery_list(
  current_setting('test.plan_id')::uuid, current_setting('test.plan_revision')::integer,
  1, 2, 1)::text, true);
select is((select generation from public.nutrition_grocery_lists
  where id = current_setting('test.new_list_id')::uuid), 2,
  'regeneration creates a new persisted list generation');
select is((select checked from public.nutrition_grocery_items where id = current_setting('test.manual_item_id')::uuid), true,
  'regeneration leaves the older checked list intact');
select is((select count(*)::integer from public.nutrition_grocery_items
  where list_id = current_setting('test.new_list_id')::uuid and origin = 'manual'), 0,
  'a new generated list does not silently copy old manual items');
select is(public.delete_private_nutrition_recipe(current_setting('test.recipe_id')::uuid), true,
  'owner can delete the source recipe after saving a meal snapshot');
select is((select recipe_id::text from public.nutrition_plan_meals
  where id = current_setting('test.meal_id')::uuid), null,
  'source recipe deletion unlinks its optional source reference');
select is((select recipe_snapshot->>'title' from public.nutrition_plan_meals
  where id = current_setting('test.meal_id')::uuid), 'Overnight oats updated',
  'source recipe deletion preserves the meal title snapshot');
select is((select food_facts_snapshot->'nutrients'->>'protein_g'
  from public.nutrition_plan_meal_ingredients where meal_id = current_setting('test.meal_id')::uuid), '20',
  'source recipe deletion preserves saved ingredient facts');
select is(public.delete_private_nutrition_grocery_item(
  current_setting('test.grocery_list_id')::uuid, current_setting('test.manual_item_id')::uuid), true,
  'owner can remove their own manual checklist item');

select is((select count(*)::integer from public.nutrition_meal_plans
  where owner_id = 'a5000000-0000-4000-8000-000000000001'), 2,
  'approved nutrition author owns the original and copied plans');

reset role;
insert into public.nutrition_meal_plans(owner_id, title, duration_days)
  values ('a5000000-0000-4000-8000-000000000005', 'Cleanup plan', 1)
  returning id;
select set_config('test.cleanup_plan_id', (select id::text from public.nutrition_meal_plans
  where owner_id = 'a5000000-0000-4000-8000-000000000005'), true);
insert into public.nutrition_meal_plan_days(plan_id, owner_id, day_index)
  values (current_setting('test.cleanup_plan_id')::uuid, 'a5000000-0000-4000-8000-000000000005', 1);
insert into public.nutrition_plan_meals(
  plan_id, owner_id, day_index, slot, position, portions, recipe_snapshot
) values (
  current_setting('test.cleanup_plan_id')::uuid, 'a5000000-0000-4000-8000-000000000005',
  1, 'lunch', 1, 1, '{"title":"Cleanup meal","servings":1}'
);
insert into public.nutrition_plan_meal_ingredients(
  meal_id, owner_id, source_ingredient_id, amount, amount_unit,
  food_name_snapshot, food_facts_snapshot
) select meal.id, meal.owner_id, 'b5000000-0000-4000-8000-000000000001', 1, 'g', 'Cleanup food', '{}'
  from public.nutrition_plan_meals meal where meal.plan_id = current_setting('test.cleanup_plan_id')::uuid;
insert into public.nutrition_grocery_lists(
  plan_id, owner_id, generation, source_revision, first_day, last_day, household_scale
) values (current_setting('test.cleanup_plan_id')::uuid,
  'a5000000-0000-4000-8000-000000000005', 1, 1, 1, 1, 1)
returning id;
select set_config('test.cleanup_list_id', (select id::text from public.nutrition_grocery_lists
  where plan_id = current_setting('test.cleanup_plan_id')::uuid), true);
insert into public.nutrition_grocery_items(
  list_id, owner_id, origin, category, name, amount, amount_unit,
  source_ingredient_id, food_facts_snapshot
) values (current_setting('test.cleanup_list_id')::uuid,
  'a5000000-0000-4000-8000-000000000005', 'generated', 'other', 'Cleanup food', 1, 'g',
  'b5000000-0000-4000-8000-000000000001', '{}');

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::integer from public.nutrition_meal_plans), 0,
  'linked coach cannot read a member meal plan');
select is((select count(*)::integer from public.nutrition_plan_meals), 0,
  'linked coach cannot read another owner meals');
select is((select count(*)::integer from public.nutrition_grocery_items), 0,
  'linked coach cannot read another owner grocery list');
select set_config('test.coach_plan_id', public.create_private_nutrition_meal_plan(
  'Coach owned private plan', 1, false)::text, true);
select is((select count(*)::integer from public.nutrition_meal_plans
  where id = current_setting('test.coach_plan_id')::uuid and owner_id = 'a5000000-0000-4000-8000-000000000002'), 1,
  'a linked coach can create and read their own private plan');
select throws_ok($$select public.update_private_nutrition_meal_plan(
  current_setting('test.plan_id')::uuid, 1, 'Coach takeover', 90, false)$$,
  'P0002', 'Meal plan not found', 'linked professional cannot mutate a member plan');

reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::integer from public.nutrition_meal_plans
  where owner_id <> 'a5000000-0000-4000-8000-000000000003'), 0,
  'admin cannot read another account private plans');
select is((select count(*)::integer from public.nutrition_meal_plans
  where id = 'a5200000-0000-4000-8000-000000000003' and owner_id = 'a5000000-0000-4000-8000-000000000003'), 1,
  'an admin can still read their own legacy plan');
select is(public.can_author_private_nutrition_content(), false,
  'admin authoring access fails closed');
select throws_ok($$select public.create_private_nutrition_meal_plan('Admin plan', 1, false)$$,
  '42501', 'Approved nutrition professional access required', 'admin cannot create a new plan');
select throws_ok($$select public.update_private_nutrition_meal_plan(
  'a5200000-0000-4000-8000-000000000003', 1, 'Admin edit', 1, false)$$,
  '42501', 'Approved nutrition professional access required', 'admin cannot edit legacy plan structure');
select is(public.delete_private_nutrition_meal_plan('a5200000-0000-4000-8000-000000000003'), true,
  'admin can delete their own legacy plan');
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::integer from public.nutrition_grocery_lists), 0,
  'moderator cannot read another account private grocery lists');
select is((select count(*)::integer from public.nutrition_meal_plans
  where id = 'a5200000-0000-4000-8000-000000000004' and owner_id = 'a5000000-0000-4000-8000-000000000004'), 1,
  'moderator can still read their own legacy plan');
select is(public.can_author_private_nutrition_content(), false,
  'moderator authoring access fails closed');
select throws_ok($$select public.create_private_nutrition_meal_plan('Moderator plan', 1, false)$$,
  '42501', 'Approved nutrition professional access required', 'moderator cannot create a plan');
select throws_ok($$select public.duplicate_private_nutrition_meal_plan(
  'a5200000-0000-4000-8000-000000000004', 'Moderator copy', false)$$,
  '42501', 'Approved nutrition professional access required', 'moderator cannot duplicate a plan');
select is(public.delete_private_nutrition_meal_plan('a5200000-0000-4000-8000-000000000004'), true,
  'moderator can delete their own legacy plan');

reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a5000000-0000-4000-8000-000000000005","role":"authenticated"}';
select is(public.can_author_private_nutrition_content(), false,
  'member cannot author meal plans');
select is((select count(*)::integer from public.nutrition_meal_plans
  where id = current_setting('test.cleanup_plan_id')::uuid), 1,
  'member can read their own legacy plan');
select throws_ok($$select public.update_private_nutrition_meal_plan(
  current_setting('test.cleanup_plan_id')::uuid, 1, 'Member edit', 1, false)$$,
  '42501', 'Approved nutrition professional access required',
  'member cannot structurally edit a legacy plan');
select set_config('test.cleanup_manual_item_id', public.add_private_nutrition_grocery_item(
  current_setting('test.cleanup_list_id')::uuid, 'Lemons', 2, 'serving', 'produce')::text, true);
select lives_ok($$select public.set_private_nutrition_grocery_item_checked(
  current_setting('test.cleanup_list_id')::uuid,
  current_setting('test.cleanup_manual_item_id')::uuid, true)$$,
  'member can still use the owner-scoped manual grocery checklist');
select is((select checked from public.nutrition_grocery_items
  where id = current_setting('test.cleanup_manual_item_id')::uuid), true,
  'member grocery checklist state persists');
select is(public.delete_private_nutrition_meal_plan(
  current_setting('test.cleanup_plan_id')::uuid), true,
  'member can delete their own legacy plan');
reset role;
delete from auth.users where id = 'a5000000-0000-4000-8000-000000000005';
select is((select count(*)::integer from public.nutrition_meal_plans
  where owner_id = 'a5000000-0000-4000-8000-000000000005'), 0,
  'profile cleanup cascades private meal plan rows');
select is((select count(*)::integer from public.nutrition_plan_meal_ingredients
  where owner_id = 'a5000000-0000-4000-8000-000000000005'), 0,
  'profile cleanup cascades private meal snapshot facts');
select is((select count(*)::integer from public.nutrition_grocery_items
  where owner_id = 'a5000000-0000-4000-8000-000000000005'), 0,
  'profile cleanup cascades private grocery checklist items');

select * from finish();
rollback;
