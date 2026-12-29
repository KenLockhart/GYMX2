begin;
set local search_path = public, extensions;
grant usage on schema public, private, auth, extensions to authenticated, service_role;
grant execute on function auth.uid() to authenticated, service_role;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('c7300000-0000-4000-8000-000000000001', 'journal-share-member@example.test', '{"display_name":"Sharing Member"}'),
  ('c7300000-0000-4000-8000-000000000002', 'journal-share-other@example.test', '{"display_name":"Other Member"}'),
  ('c7300000-0000-4000-8000-000000000003', 'journal-share-coach@example.test', '{"display_name":"Approved Coach"}'),
  ('c7300000-0000-4000-8000-000000000004', 'journal-share-nutritionist@example.test', '{"display_name":"Approved Nutritionist"}'),
  ('c7300000-0000-4000-8000-000000000005', 'journal-share-unapproved@example.test', '{"display_name":"Unapproved Coach"}');

update public.profiles set role = 'coach'
where id in (
  'c7300000-0000-4000-8000-000000000003',
  'c7300000-0000-4000-8000-000000000004',
  'c7300000-0000-4000-8000-000000000005'
);

insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, source, reviewed_at
) values (
  'c7300000-0000-4000-8000-000000000003', 'fitness_training', 'fitness_trainer',
  'approved', 'legacy_seed', now()
);

insert into public.coach_credentials (
  id, coach_id, kind, organization, title, status, professional_classification,
  jurisdiction_region, verification_source, verified_at
) values (
  'c7330000-0000-4000-8000-000000000001',
  'c7300000-0000-4000-8000-000000000004', 'education', 'Test Board', 'Nutritionist',
  'verified', 'nutritionist', 'NY', 'pgTAP fixture', now()
);

insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country,
  jurisdiction_region, credential_id, credential_revision, source, reviewed_at
) values (
  'c7300000-0000-4000-8000-000000000004', 'nutrition_education', 'nutritionist',
  'approved', 'US', 'NY', 'c7330000-0000-4000-8000-000000000001', 1, 'admin_role', now()
);

insert into public.coach_members(coach_id, member_id) values
  ('c7300000-0000-4000-8000-000000000003', 'c7300000-0000-4000-8000-000000000001'),
  ('c7300000-0000-4000-8000-000000000003', 'c7300000-0000-4000-8000-000000000002'),
  ('c7300000-0000-4000-8000-000000000004', 'c7300000-0000-4000-8000-000000000001'),
  ('c7300000-0000-4000-8000-000000000005', 'c7300000-0000-4000-8000-000000000001');

set local role service_role;
insert into public.nutrition_journal_days(
  id, owner_id, entry_date, entry_count, hunger, energy, personal_notes
)
select 'c7310000-0000-4000-8000-000000000001',
  'c7300000-0000-4000-8000-000000000001',
  date_trunc('week', now() at time zone 'America/New_York')::date,
  2, 4, 2, 'PRIVATE_REFLECTION_SHOULD_NOT_APPEAR';
insert into public.nutrition_journal_days(
  id, owner_id, entry_date, entry_count, personal_notes
)
select 'c7310000-0000-4000-8000-000000000002',
  'c7300000-0000-4000-8000-000000000001',
  (date_trunc('week', now() at time zone 'America/New_York')::date - 7),
  1, 'OLD_WEEK_SECRET';
insert into public.nutrition_journal_entries(
  id, day_id, owner_id, entry_type, meal_slot, amount, amount_unit, water_ml,
  food_snapshot, personal_notes
) values (
  'c7320000-0000-4000-8000-000000000001',
  'c7310000-0000-4000-8000-000000000001',
  'c7300000-0000-4000-8000-000000000001',
  'manual_food', 'breakfast', 1, 'serving', null,
  '{"foodId":null,"name":"Vitamin D supplement","brand":"","nutrients":{"energy_kcal":999}}',
  'PRIVATE_ENTRY_NOTE_SHOULD_NOT_APPEAR'
), (
  'c7320000-0000-4000-8000-000000000002',
  'c7310000-0000-4000-8000-000000000001',
  'c7300000-0000-4000-8000-000000000001',
  'water', null, null, null, 350, null, 'PRIVATE_WATER_NOTE_SHOULD_NOT_APPEAR'
);
insert into public.nutrition_journal_entries(
  id, day_id, owner_id, entry_type, meal_slot, amount, amount_unit,
  food_snapshot, personal_notes
) values (
  'c7320000-0000-4000-8000-000000000003',
  'c7310000-0000-4000-8000-000000000002',
  'c7300000-0000-4000-8000-000000000001',
  'manual_food', 'lunch', 1, 'serving',
  '{"foodId":null,"name":"Older week food","nutrients":{}}', ''
);
reset role;

select ok(not has_table_privilege('authenticated', 'public.nutrition_journal_share_consents', 'select')
  and not has_table_privilege('authenticated', 'public.nutrition_journal_share_feedback', 'select'),
  'authenticated users cannot read consent or feedback tables directly');
select ok(has_function_privilege('authenticated', 'public.list_my_nutrition_journal_sharing_choices()', 'execute')
  and has_function_privilege('authenticated', 'public.set_my_nutrition_journal_sharing_consent(uuid, boolean)', 'execute')
  and has_function_privilege('authenticated', 'public.get_shared_nutrition_journal_current_week(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.save_shared_nutrition_journal_day_feedback(uuid, date, text, text)', 'execute'),
  'authenticated users can call the guarded sharing functions');
select ok(not has_function_privilege('anon', 'public.get_shared_nutrition_journal_current_week(uuid)', 'execute'),
  'anonymous callers cannot invoke the weekly review function');
select ok(position('for key share' in lower(pg_get_functiondef(
  'public.set_my_nutrition_journal_sharing_consent(uuid, boolean)'::regprocedure
))) > 0, 'the consent write locks the connection row while saving');

set local role authenticated;
set local request.jwt.claims = '{"sub":"c7300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::integer from public.add_private_nutrition_journal_text_entry(
  (now() at time zone 'America/New_York')::date, 0, 'Quick text meal note'
)), 1, 'a member can create the private text entry used to verify placeholder redaction');
select is((select count(*)::integer from public.list_my_nutrition_journal_sharing_choices()), 3,
  'a member sees each connected coach so earlier consent can always be revoked');
select is((select count(*)::integer from public.list_my_nutrition_journal_sharing_choices() where eligible), 2,
  'only currently approved professional capabilities can receive new consent');
select is((select professional_kind from public.list_my_nutrition_journal_sharing_choices()
  where professional_id = 'c7300000-0000-4000-8000-000000000003'), 'coach',
  'the trainer capability is identified as a Coach');
select is((select professional_kind from public.list_my_nutrition_journal_sharing_choices()
  where professional_id = 'c7300000-0000-4000-8000-000000000004'), 'nutritionist',
  'the nutrition education capability is identified as a Nutritionist');
select is(public.set_my_nutrition_journal_sharing_consent(
  'c7300000-0000-4000-8000-000000000003', true
), 'yes', 'a member explicitly enables sharing with their connected Coach');
select is(public.set_my_nutrition_journal_sharing_consent(
  'c7300000-0000-4000-8000-000000000004', true
), 'yes', 'a member explicitly enables sharing with their connected Nutritionist');
select throws_ok($$select public.set_my_nutrition_journal_sharing_consent(
  'c7300000-0000-4000-8000-000000000005', true
)$$, '42501', null, 'a connected but unapproved professional cannot receive consent');
select throws_ok($$select public.set_my_nutrition_journal_sharing_consent(
  'c7300000-0000-4000-8000-000000000002', true
)$$, '42501', null, 'a member cannot grant consent to an unconnected professional');
select throws_ok($$select public.set_my_nutrition_journal_sharing_consent(
  'c7300000-0000-4000-8000-000000000003', null
)$$, '22023', null, 'a missing yes/no choice is rejected');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c7300000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::integer from public.list_shared_nutrition_journal_members()), 1,
  'an approved Coach sees only members who consented');
select is((select sum(logged_entry_count)::integer from public.get_shared_nutrition_journal_current_week(
  'c7300000-0000-4000-8000-000000000001'
)), 3, 'the Coach sees logged entries from the current week, including earlier days');
select is((select sum(water_ml) from public.get_shared_nutrition_journal_current_week(
  'c7300000-0000-4000-8000-000000000001'
)), 350::numeric, 'the weekly projection includes water totals');
select ok(exists (
  select 1 from public.get_shared_nutrition_journal_current_week('c7300000-0000-4000-8000-000000000001') shared_day
  where shared_day.items @> '[{"name":"Vitamin D supplement","kind":"food","mealSlot":"breakfast","amount":1}]'::jsonb
),
  'the weekly projection includes food, supplement descriptions, meal slots, and amounts');
select ok(exists (
  select 1
  from public.get_shared_nutrition_journal_current_week('c7300000-0000-4000-8000-000000000001') shared_day
  cross join lateral jsonb_array_elements(shared_day.items) as projected(item)
  where projected.item ->> 'name' = 'Quick text meal note'
    and projected.item -> 'mealSlot' = 'null'::jsonb
    and projected.item -> 'amount' = 'null'::jsonb
    and projected.item -> 'amountUnit' = 'null'::jsonb
), 'text-only journal entries hide the placeholder snack slot and serving amount');
select is((select count(*)::integer from public.get_shared_nutrition_journal_current_week(
  'c7300000-0000-4000-8000-000000000002'
)), 0, 'an unconsenting connected member has no visible journal');
select ok((select bool_and(row_to_json(shared_day)::text not like '%PRIVATE_%'
  and row_to_json(shared_day)::text not like '%energy_kcal%'
  and row_to_json(shared_day)::text not like '%999%'
  and row_to_json(shared_day)::text not like '%photo%')
  from public.get_shared_nutrition_journal_current_week('c7300000-0000-4000-8000-000000000001') shared_day),
  'the projection omits private notes, reflections, calorie facts, and raw nutrient data');
select ok((select bool_and(row_to_json(shared_day)::text not like '%Older week food%')
  from public.get_shared_nutrition_journal_current_week('c7300000-0000-4000-8000-000000000001') shared_day),
  'the projection excludes every older week');
select is(public.save_shared_nutrition_journal_day_feedback(
  'c7300000-0000-4000-8000-000000000001',
  date_trunc('week', now() at time zone 'America/New_York')::date,
  '💚', 'Nice work logging your supplement and water.'
), true, 'an approved Coach can save a reaction and short day note');
select throws_ok($$select public.save_shared_nutrition_journal_day_feedback(
  'c7300000-0000-4000-8000-000000000001',
  (date_trunc('week', now() at time zone 'America/New_York')::date - 7),
  '👏', 'Old week'
)$$, '22023', null, 'feedback cannot be written for an older week');
select throws_ok($$select public.save_shared_nutrition_journal_day_feedback(
  'c7300000-0000-4000-8000-000000000001',
  date_trunc('week', now() at time zone 'America/New_York')::date,
  '🔥', 'Unsupported reaction'
)$$, '22023', null, 'only the supported reactions can be saved');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c7300000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::integer from public.list_shared_nutrition_journal_members()), 1,
  'an approved Nutritionist sees members who consented');
select is((select sum(logged_entry_count)::integer from public.get_shared_nutrition_journal_current_week(
  'c7300000-0000-4000-8000-000000000001'
)), 3, 'an approved Nutritionist can review the consented weekly summary');
select is(public.save_shared_nutrition_journal_day_feedback(
  'c7300000-0000-4000-8000-000000000001',
  date_trunc('week', now() at time zone 'America/New_York')::date,
  '👏', 'Thanks for keeping your log.'
), true, 'an approved Nutritionist can leave feedback');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c7300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::integer from public.list_my_nutrition_journal_share_feedback()), 2,
  'the member can see feedback from both connected professionals');
select ok((select bool_and(day_note <> '' and reaction in ('💚', '👏'))
  from public.list_my_nutrition_journal_share_feedback()),
  'member feedback contains only the professionals’ saved reactions and short notes');
select is(public.set_my_nutrition_journal_sharing_consent(
  'c7300000-0000-4000-8000-000000000003', false
), 'no', 'a member can revoke sharing at any time');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c7300000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::integer from public.list_shared_nutrition_journal_members()), 0,
  'revoking consent immediately removes the member from the Coach list');
select is((select count(*)::integer from public.get_shared_nutrition_journal_current_week(
  'c7300000-0000-4000-8000-000000000001'
)), 0, 'revoking consent immediately blocks an already known member ID');
select throws_ok($$select public.save_shared_nutrition_journal_day_feedback(
  'c7300000-0000-4000-8000-000000000001',
  date_trunc('week', now() at time zone 'America/New_York')::date,
  '💪', 'This should fail'
)$$, '42501', null, 'a professional cannot add feedback after sharing is revoked');
reset role;
reset role;
delete from public.coach_members
where coach_id = 'c7300000-0000-4000-8000-000000000004'
  and member_id = 'c7300000-0000-4000-8000-000000000001';
select is((select consent_status from public.nutrition_journal_share_consents
  where professional_id = 'c7300000-0000-4000-8000-000000000004'
    and member_id = 'c7300000-0000-4000-8000-000000000001'), 'revoked',
  'disconnecting a professional marks existing consent revoked');
select is((select count(*)::integer from public.nutrition_journal_share_feedback
  where professional_id = 'c7300000-0000-4000-8000-000000000004'
    and member_id = 'c7300000-0000-4000-8000-000000000001'), 0,
  'disconnecting a professional removes their stored feedback');
insert into public.coach_members(coach_id, member_id)
values ('c7300000-0000-4000-8000-000000000004', 'c7300000-0000-4000-8000-000000000001');
select is((select consent_status from public.nutrition_journal_share_consents
  where professional_id = 'c7300000-0000-4000-8000-000000000004'
    and member_id = 'c7300000-0000-4000-8000-000000000001'), 'revoked',
  'reconnecting does not restore a previous yes automatically');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c7300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select consent_status from public.list_my_nutrition_journal_sharing_choices()
  where professional_id = 'c7300000-0000-4000-8000-000000000004'), 'revoked',
  'the member must make a new choice after reconnecting');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c7300000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select count(*)::integer from public.list_shared_nutrition_journal_members()), 0,
  'a connected professional without an approved capability sees no members');
reset role;

set local role authenticated;
set local request.jwt.claims = '{}';
select throws_ok($$select public.list_my_nutrition_journal_sharing_choices()$$,
  '42501', null, 'anonymous callers cannot read sharing choices');
reset role;
select * from finish();
rollback;
