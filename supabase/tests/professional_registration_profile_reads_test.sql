begin;
set local search_path = public, extensions;
select extensions.no_plan();

-- Exercise the ordinary auth.users signup trigger with each professional intent.
insert into auth.users (id, email, raw_user_meta_data) values
  ('b5300000-0000-4000-8000-000000000001', 'profile-read-coach@example.test',
   '{"display_name":"Profile Read Coach","account_type":"coach"}'),
  ('b5300000-0000-4000-8000-000000000002', 'profile-read-nutritionist@example.test',
   '{"display_name":"Profile Read Nutritionist","account_type":"nutritionist","requested_professional_region":"NY"}'),
  ('b5300000-0000-4000-8000-000000000003', 'profile-read-combined@example.test',
   '{"display_name":"Profile Read Combined","account_type":"coach_nutritionist","requested_professional_region":"CA"}');

select extensions.ok(
  not has_table_privilege('service_role', 'public.profiles', 'SELECT')
  and has_column_privilege('service_role', 'public.profiles', 'id', 'SELECT')
  and has_column_privilege('service_role', 'public.profiles', 'role', 'SELECT')
  and has_column_privilege('service_role', 'public.profiles', 'coach_requested', 'SELECT')
  and has_column_privilege('service_role', 'public.profiles', 'requested_professional_classification', 'SELECT'),
  'service_role has only column-scoped SELECT for the four registration fields'
);
select extensions.ok(
  not has_table_privilege('service_role', 'public.profiles', 'INSERT')
  and not has_table_privilege('service_role', 'public.profiles', 'UPDATE')
  and not has_table_privilege('service_role', 'public.profiles', 'DELETE')
  and not has_column_privilege('service_role', 'public.profiles', 'id', 'UPDATE')
  and not has_column_privilege('service_role', 'public.profiles', 'role', 'UPDATE'),
  'the registration read grant adds no service_role profile write access'
);
select extensions.ok(
  not has_column_privilege('service_role', 'public.profiles', 'display_name', 'SELECT')
  and not has_column_privilege('service_role', 'public.profiles', 'requested_professional_region', 'SELECT')
  and not has_column_privilege('service_role', 'public.profiles', 'email_updates', 'SELECT')
  and not has_column_privilege('service_role', 'public.profiles', 'share_tracking', 'SELECT')
  and not has_column_privilege('service_role', 'public.profiles', 'protein_target_g', 'SELECT')
  and not has_column_privilege('service_role', 'public.profiles', 'calorie_target', 'SELECT'),
  'service_role cannot read unneeded profile fields or private tracking targets'
);
select extensions.ok(
  not has_table_privilege('anon', 'public.profiles', 'SELECT')
  and not has_column_privilege('anon', 'public.profiles', 'id', 'SELECT')
  and not has_column_privilege('anon', 'public.profiles', 'role', 'SELECT')
  and not has_column_privilege('anon', 'public.profiles', 'coach_requested', 'SELECT')
  and not has_column_privilege('anon', 'public.profiles', 'requested_professional_classification', 'SELECT')
  and not has_table_privilege('authenticated', 'public.profiles', 'SELECT'),
  'the migration grants no profile reads to anon or table-wide reads to authenticated'
);

-- pgTAP helpers are exposed to the restricted role only for this rolled-back test.
grant usage on schema extensions to service_role, anon;
grant execute on function extensions.ok(boolean, text),
  extensions.is(anyelement, anyelement, text),
  extensions.throws_ok(text, character, text, text)
  to service_role, anon;

set local role service_role;
select extensions.ok(current_user = 'service_role', 'the projection assertions run as service_role');
select extensions.is(
  (select array[id::text, role::text, coach_requested::text, requested_professional_classification]
   from public.profiles where id = 'b5300000-0000-4000-8000-000000000001'),
  array['b5300000-0000-4000-8000-000000000001', 'member', 'true', 'fitness_trainer']::text[],
  'service_role reads the coach signup projection by profile id'
);
select extensions.is(
  (select array[id::text, role::text, coach_requested::text, requested_professional_classification]
   from public.profiles where id = 'b5300000-0000-4000-8000-000000000002'),
  array['b5300000-0000-4000-8000-000000000002', 'member', 'true', 'nutritionist']::text[],
  'service_role reads the nutritionist signup projection by profile id'
);
select extensions.is(
  (select array[id::text, role::text, coach_requested::text, requested_professional_classification]
   from public.profiles where id = 'b5300000-0000-4000-8000-000000000003'),
  array['b5300000-0000-4000-8000-000000000003', 'member', 'true', 'nutritionist']::text[],
  'service_role reads the combined signup projection by profile id'
);
select extensions.throws_ok(
  $$select display_name from public.profiles where id = 'b5300000-0000-4000-8000-000000000001'$$,
  '42501', 'permission denied for table profiles',
  'service_role cannot read profile display names through this grant'
);
select extensions.throws_ok(
  $$select share_tracking from public.profiles where id = 'b5300000-0000-4000-8000-000000000001'$$,
  '42501', 'permission denied for table profiles',
  'service_role cannot read private profile tracking preferences'
);
reset role;

set local role anon;
select extensions.ok(current_user = 'anon', 'the unauthenticated assertion runs as anon');
select extensions.throws_ok(
  $$select id, role, coach_requested, requested_professional_classification
    from public.profiles where id = 'b5300000-0000-4000-8000-000000000001'$$,
  '42501', 'permission denied for table profiles',
  'anon cannot read the registration projection'
);
reset role;

select * from extensions.finish();
rollback;
