begin;
set local search_path = public, extensions;
grant usage on schema extensions to authenticated;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('a4200000-0000-4000-8000-000000000701', 'author-nutrition@example.test', '{"display_name":"Nutrition Author"}'),
  ('a4200000-0000-4000-8000-000000000702', 'author-hybrid@example.test', '{"display_name":"Hybrid Author"}'),
  ('a4200000-0000-4000-8000-000000000703', 'author-trainer@example.test', '{"display_name":"Fitness Trainer"}'),
  ('a4200000-0000-4000-8000-000000000704', 'author-admin@example.test', '{"display_name":"Administrator"}'),
  ('a4200000-0000-4000-8000-000000000705', 'author-moderator@example.test', '{"display_name":"Moderator"}'),
  ('a4200000-0000-4000-8000-000000000706', 'author-member@example.test', '{"display_name":"Member"}'),
  ('a4200000-0000-4000-8000-000000000707', 'author-requested@example.test', '{"display_name":"Requested Nutritionist"}'),
  ('a4200000-0000-4000-8000-000000000708', 'author-revoked@example.test', '{"display_name":"Revoked Nutritionist"}'),
  ('a4200000-0000-4000-8000-000000000709', 'author-expired@example.test', '{"display_name":"Expired Nutritionist"}'),
  ('a4200000-0000-4000-8000-000000000710', 'author-stale@example.test', '{"display_name":"Stale Credential"}'),
  ('a4200000-0000-4000-8000-000000000711', 'author-mismatch@example.test', '{"display_name":"Credential Mismatch"}');
update public.profiles set role = 'coach'
where id in (
  'a4200000-0000-4000-8000-000000000701',
  'a4200000-0000-4000-8000-000000000702',
  'a4200000-0000-4000-8000-000000000703',
  'a4200000-0000-4000-8000-000000000707',
  'a4200000-0000-4000-8000-000000000708',
  'a4200000-0000-4000-8000-000000000709',
  'a4200000-0000-4000-8000-000000000710',
  'a4200000-0000-4000-8000-000000000711'
);
update public.profiles set role = 'admin' where id = 'a4200000-0000-4000-8000-000000000704';
update public.profiles set role = 'moderator' where id = 'a4200000-0000-4000-8000-000000000705';

insert into public.coach_credentials (
  id, coach_id, kind, organization, title, status, expires_on,
  professional_classification, jurisdiction_country, jurisdiction_region,
  authorization_revision
) values
  ('a4100000-0000-4000-8000-000000000701', 'a4200000-0000-4000-8000-000000000701',
   'education', 'Synthetic University', 'Nutrition degree', 'verified', null,
   'nutritionist', 'US', 'NY', 1),
  ('a4100000-0000-4000-8000-000000000702', 'a4200000-0000-4000-8000-000000000702',
   'education', 'Synthetic University', 'Nutrition degree', 'verified', null,
   'nutritionist', 'US', 'NY', 3),
  ('a4100000-0000-4000-8000-000000000704', 'a4200000-0000-4000-8000-000000000704',
   'education', 'Synthetic University', 'Admin nutrition degree', 'verified', null,
   'nutritionist', 'US', 'NY', 1),
  ('a4100000-0000-4000-8000-000000000705', 'a4200000-0000-4000-8000-000000000705',
   'education', 'Synthetic University', 'Moderator nutrition degree', 'verified', null,
   'nutritionist', 'US', 'NY', 1),
  ('a4100000-0000-4000-8000-000000000706', 'a4200000-0000-4000-8000-000000000706',
   'education', 'Synthetic University', 'Member nutrition degree', 'verified', null,
   'nutritionist', 'US', 'NY', 1),
  ('a4100000-0000-4000-8000-000000000709', 'a4200000-0000-4000-8000-000000000709',
   'education', 'Synthetic University', 'Expired nutrition degree', 'verified', '2020-01-01',
   'nutritionist', 'US', 'NY', 1),
  ('a4100000-0000-4000-8000-000000000710', 'a4200000-0000-4000-8000-000000000710',
   'education', 'Synthetic University', 'Current nutrition degree', 'verified', null,
   'nutritionist', 'US', 'NY', 1),
  ('a4100000-0000-4000-8000-000000000711', 'a4200000-0000-4000-8000-000000000711',
   'education', 'Synthetic University', 'Mismatched nutrition degree', 'verified', null,
   'nutritionist', 'US', 'NY', 1);
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country,
  jurisdiction_region, credential_id, credential_revision, source, reviewed_at
) values
  ('a4200000-0000-4000-8000-000000000701', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000701', 1, 'nutrition_application', now()),
  ('a4200000-0000-4000-8000-000000000702', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000702', 3, 'nutrition_application', now()),
  ('a4200000-0000-4000-8000-000000000704', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000704', 1, 'nutrition_application', now()),
  ('a4200000-0000-4000-8000-000000000705', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000705', 1, 'nutrition_application', now()),
  ('a4200000-0000-4000-8000-000000000706', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000706', 1, 'nutrition_application', now()),
  ('a4200000-0000-4000-8000-000000000702', 'fitness_training', 'fitness_trainer',
   'approved', null, 'US', null, null, 'legacy_seed', now()),
  ('a4200000-0000-4000-8000-000000000703', 'fitness_training', 'fitness_trainer',
   'approved', null, 'US', null, null, 'legacy_seed', now()),
  ('a4200000-0000-4000-8000-000000000707', 'nutrition_education', 'nutritionist',
   'requested', 'US', 'NY', null, null, 'nutrition_application', null),
  ('a4200000-0000-4000-8000-000000000708', 'nutrition_education', 'nutritionist',
   'revoked', 'US', 'NY', null, null, 'nutrition_application', null),
  ('a4200000-0000-4000-8000-000000000709', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000709', 1, 'nutrition_application', now()),
  ('a4200000-0000-4000-8000-000000000710', 'nutrition_education', 'nutritionist',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000710', 2, 'nutrition_application', now()),
  ('a4200000-0000-4000-8000-000000000711', 'nutrition_education', 'sports_nutrition',
   'approved', 'US', 'NY', 'a4100000-0000-4000-8000-000000000711', 1, 'nutrition_application', now());

insert into public.nutrition_foods (id, owner_id, name, basis_kind, basis_amount, basis_unit, nutrients)
select
  ('a4300000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  ('a4200000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  'Legacy private food', 'per_100g', 100, 'g', '{"protein_g":1}'::jsonb
from generate_series(703, 711) actor_number;
insert into public.nutrition_recipes (id, owner_id, title, servings)
select
  ('a4400000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  ('a4200000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  'Legacy private recipe', 1
from generate_series(703, 711) actor_number;
insert into public.nutrition_recipe_ingredients(
  owner_id, recipe_id, food_id, amount, amount_unit, food_name_snapshot,
  basis_kind_snapshot, basis_amount_snapshot, basis_unit_snapshot, nutrients_snapshot
) values (
  'a4200000-0000-4000-8000-000000000709',
  'a4400000-0000-4000-8000-000000000709',
  'a4300000-0000-4000-8000-000000000709',
  25, 'g', 'Legacy private food', 'per_100g', 100, 'g', '{"protein_g":1}'
);
insert into public.nutrition_meal_plans (id, owner_id, title, duration_days)
select
  ('a4500000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  ('a4200000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  'Legacy private plan', 1
from generate_series(703, 711) actor_number;
insert into public.nutrition_meal_plan_days(plan_id, owner_id, day_index)
select
  ('a4500000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  ('a4200000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  1
from generate_series(703, 711) actor_number;
insert into public.nutrition_plan_meals(
  id, plan_id, owner_id, day_index, slot, position, recipe_id, portions, recipe_snapshot
)
select
  ('a4600000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  ('a4500000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  ('a4200000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  1, 'breakfast', 1,
  ('a4400000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid,
  1, '{"title":"Legacy private recipe","servings":1}'::jsonb
from generate_series(703, 711) actor_number;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a4200000-0000-4000-8000-000000000701","role":"authenticated"}';
select ok(public.can_author_private_nutrition_content(),
  'an approved current nutrition professional can author');
select lives_ok($$insert into public.nutrition_foods
  (owner_id, name, basis_kind, basis_amount, basis_unit, nutrients)
  values ('a4200000-0000-4000-8000-000000000701', 'New author food', 'per_100g', 100, 'g', '{"protein_g":5}')$$,
  'approved nutrition author can create a food');
select set_config('test.author_food_id', (
  select id::text from public.nutrition_foods where owner_id='a4200000-0000-4000-8000-000000000701'
), true);
select lives_ok($$update public.nutrition_foods
  set nutrients='{"protein_g":8}', is_favorite=true
  where id=current_setting('test.author_food_id')::uuid$$,
  'approved nutrition author can update food facts and favorites');
select is((select is_favorite from public.nutrition_foods
  where id=current_setting('test.author_food_id')::uuid), true,
  'approved nutrition author favorite changes persist');
select set_config('test.author_recipe_id', public.save_private_nutrition_recipe(
  null, 'New author recipe', '', 'Mix.', 1, null, null, '{}', '',
  jsonb_build_array(jsonb_build_object('food_id',current_setting('test.author_food_id'),'amount',50,'unit','g')),
  false
)::text, true);
select ok(current_setting('test.author_recipe_id') is not null,
  'approved nutrition author can create a recipe through the public RPC');
select set_config('test.author_ingredient_id', (
  select id::text from public.nutrition_recipe_ingredients
  where recipe_id=current_setting('test.author_recipe_id')::uuid
), true);
select lives_ok($$select public.save_private_nutrition_recipe(
  current_setting('test.author_recipe_id')::uuid, 'Updated author recipe', '', 'Mix.', 1, null, null, '{}', '',
  jsonb_build_array(jsonb_build_object('id',current_setting('test.author_ingredient_id'),
    'food_id',current_setting('test.author_food_id'),'amount',60,'unit','g')), false)$$,
  'approved nutrition author can update an existing recipe');
select is(public.refresh_private_nutrition_recipe_facts(
  current_setting('test.author_recipe_id')::uuid), 1,
  'approved nutrition author can refresh recipe facts');
select set_config('test.author_duplicate_id', public.duplicate_private_nutrition_recipe(
  current_setting('test.author_recipe_id')::uuid
)::text, true);
select ok(current_setting('test.author_duplicate_id') is not null,
  'approved nutrition author can duplicate a recipe');

set local request.jwt.claims = '{"sub":"a4200000-0000-4000-8000-000000000702","role":"authenticated"}';
select ok(public.can_author_private_nutrition_content(),
  'an approved hybrid with current nutrition capability can author');
select lives_ok($$insert into public.nutrition_foods
  (owner_id, name, basis_kind, basis_amount, basis_unit, nutrients)
  values ('a4200000-0000-4000-8000-000000000702', 'Hybrid author food', 'per_100g', 100, 'g', '{}')$$,
  'approved hybrid can create a food');

select lives_ok($$select public.create_private_nutrition_meal_plan(
  'Nutrition author plan', 1, true)$$,
  'approved hybrid can create a private plan template');

select lives_ok($$select public.set_private_nutrition_meal_day_type(
  (select id from public.nutrition_meal_plans where owner_id='a4200000-0000-4000-8000-000000000702' limit 1),
  1, 1, 'training')$$,
  'approved hybrid can change plan structure');

select lives_ok($$select public.duplicate_private_nutrition_meal_plan(
  (select id from public.nutrition_meal_plans where owner_id='a4200000-0000-4000-8000-000000000702' limit 1),
  'Hybrid plan copy', false)$$,
  'approved hybrid can duplicate a plan');

select lives_ok($$do $guard_matrix$
declare
  actor_number integer;
  actor_id uuid;
  food_id uuid;
  recipe_id uuid;
  plan_id uuid;
  meal_id uuid;
  changed integer;
  favorite boolean;
begin
  for actor_number in 703..711 loop
    actor_id := ('a4200000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid;
    food_id := ('a4300000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid;
    recipe_id := ('a4400000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid;
    plan_id := ('a4500000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid;
    meal_id := ('a4600000-0000-4000-8000-' || lpad(actor_number::text, 12, '0'))::uuid;
    perform set_config(
      'request.jwt.claims',
      jsonb_build_object('sub', actor_id::text, 'role', 'authenticated')::text,
      true
    );

    if public.can_author_private_nutrition_content() then
      raise exception 'actor % unexpectedly has nutrition authoring access', actor_number;
    end if;
    if (select count(*) from public.nutrition_foods where id = food_id) <> 1
       or (select count(*) from public.nutrition_recipes where id = recipe_id) <> 1
       or (select count(*) from public.nutrition_meal_plans where id = plan_id) <> 1 then
      raise exception 'actor % cannot read their own legacy records', actor_number;
    end if;

    begin
      insert into public.nutrition_foods(owner_id,name,basis_kind,basis_amount,basis_unit,nutrients)
      values (actor_id,'Denied food','per_100g',100,'g','{}');
      raise exception 'actor % inserted a food', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    update public.nutrition_foods set nutrients='{"protein_g":9}' where id=food_id;
    get diagnostics changed = row_count;
    if changed <> 0 then raise exception 'actor % updated a legacy food', actor_number; end if;
    update public.nutrition_foods set is_favorite=true where id=food_id;
    get diagnostics changed = row_count;
    if changed <> 0 then raise exception 'actor % changed a legacy favorite', actor_number; end if;
    select is_favorite into favorite from public.nutrition_foods where id=food_id;
    if favorite is distinct from false then raise exception 'actor % changed favorite state', actor_number; end if;

    begin
      perform public.save_private_nutrition_recipe(
        recipe_id,'Denied recipe edit','','Mix.',1,null,null,'{}'::text[],'','[]'::jsonb,false
      );
      raise exception 'actor % saved a recipe', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.duplicate_private_nutrition_recipe(recipe_id);
      raise exception 'actor % duplicated a recipe', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.refresh_private_nutrition_recipe_facts(recipe_id);
      raise exception 'actor % refreshed a recipe', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.nutrition_recipe_ingredients(
        owner_id,recipe_id,amount,amount_unit,food_name_snapshot,basis_kind_snapshot,
        basis_amount_snapshot,basis_unit_snapshot,nutrients_snapshot
      ) values (actor_id,recipe_id,1,'g','forged','per_100g',100,'g','{}');
      raise exception 'actor % inserted recipe ingredients', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform private.save_private_nutrition_recipe_unchecked(
        null,'Bypass','','Mix.',1,null,null,'{}'::text[],'','[]'::jsonb,false
      );
      raise exception 'actor % called a private unchecked recipe mutator', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;

    begin
      perform public.create_private_nutrition_meal_plan('Denied plan',1,false);
      raise exception 'actor % created a plan', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.update_private_nutrition_meal_plan(plan_id,1,'Denied',1,false);
      raise exception 'actor % edited a plan', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.set_private_nutrition_meal_day_type(plan_id,1,1,'training');
      raise exception 'actor % changed a day type', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.add_private_nutrition_plan_meal(plan_id,recipe_id,1,1,'lunch',1);
      raise exception 'actor % added a plan meal', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.update_private_nutrition_plan_meal_portions(plan_id,meal_id,1,2);
      raise exception 'actor % changed plan portions', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.move_private_nutrition_plan_meal(plan_id,meal_id,1,1,'lunch',1);
      raise exception 'actor % moved a plan meal', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.delete_private_nutrition_plan_meal(plan_id,meal_id,1);
      raise exception 'actor % deleted a plan meal', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.refresh_private_nutrition_plan_meal(plan_id,meal_id,1);
      raise exception 'actor % refreshed a plan meal', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.duplicate_private_nutrition_meal_plan(plan_id,'Denied copy',false);
      raise exception 'actor % duplicated a plan', actor_number using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
  end loop;
end;
$guard_matrix$;$$,
  'admins, moderators, generic coaches, members and noncurrent nutrition credentials cannot mutate owned legacy Food/Recipe/Plan records through RLS or RPCs');

set local request.jwt.claims = '{"sub":"a4200000-0000-4000-8000-000000000709","role":"authenticated"}';
select lives_ok($$delete from public.nutrition_foods
  where id='a4300000-0000-4000-8000-000000000709'$$,
  'an expired former nutrition author can delete their own legacy food');
select is((select food_id::text from public.nutrition_recipe_ingredients
  where owner_id='a4200000-0000-4000-8000-000000000709'
    and recipe_id='a4400000-0000-4000-8000-000000000709'), null,
  'deleting a source food clears only its saved-recipe source link');
select is((select nutrients_snapshot->>'protein_g' from public.nutrition_recipe_ingredients
  where owner_id='a4200000-0000-4000-8000-000000000709'
    and recipe_id='a4400000-0000-4000-8000-000000000709'), '1',
  'deleting a source food preserves the recipe ingredient facts');

set local request.jwt.claims = '{"sub":"a4200000-0000-4000-8000-000000000706","role":"authenticated"}';
select is((select count(*)::integer from public.nutrition_foods
  where owner_id='a4200000-0000-4000-8000-000000000706'), 1,
  'member retains read access to their own legacy food');
select is((select count(*)::integer from public.nutrition_recipes
  where owner_id='a4200000-0000-4000-8000-000000000706'), 1,
  'member retains read access to their own legacy recipe');
select is((select count(*)::integer from public.nutrition_meal_plans
  where owner_id='a4200000-0000-4000-8000-000000000706'), 1,
  'member retains read access to their own legacy plan');
select is((select count(*)::integer from public.nutrition_foods
  where owner_id='a4200000-0000-4000-8000-000000000701'), 0,
  'member cannot read a different owner private library');
select is(public.delete_private_nutrition_recipe('a4400000-0000-4000-8000-000000000706'), true,
  'member can delete their own legacy recipe');
select lives_ok($$delete from public.nutrition_foods
  where id='a4300000-0000-4000-8000-000000000706'$$,
  'member can delete their own legacy food');
select is((select count(*)::integer from public.nutrition_foods
  where id='a4300000-0000-4000-8000-000000000706'), 0,
  'member food delete removes only their legacy row');
select is(public.delete_private_nutrition_meal_plan('a4500000-0000-4000-8000-000000000706'), true,
  'member can delete their own legacy plan');

select * from finish();
rollback;
