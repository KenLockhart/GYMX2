begin;
grant usage on schema extensions to service_role;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('a3500000-0000-4000-8000-000000000001', 'category-basic@example.test', '{}'),
  ('a3500000-0000-4000-8000-000000000002', 'category-premium@example.test', '{}'),
  ('a3500000-0000-4000-8000-000000000003', 'category-nutritionist@example.test', '{}'),
  ('a3500000-0000-4000-8000-000000000004', 'category-admin@example.test', '{}'),
  ('a3500000-0000-4000-8000-000000000005', 'category-premium-annual@example.test', '{}'),
  ('a3500000-0000-4000-8000-000000000006', 'category-coach@example.test', '{}');

update public.profiles
set role = 'coach', requested_professional_classification = 'nutritionist', requested_professional_region = 'GA'
where id = 'a3500000-0000-4000-8000-000000000003';
update public.profiles set role = 'admin'
where id = 'a3500000-0000-4000-8000-000000000004';
update public.profiles set role = 'coach'
where id = 'a3500000-0000-4000-8000-000000000006';

insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id,
  status, current_period_end, last_event_created, last_event_id
) values (
  'a3500000-0000-4000-8000-000000000001', 'regular', 'sub_category_basic', 'cus_category_basic', 'price_regular_test',
  'active', now() + interval '30 days', 1, 'evt_category_basic'
), (
  'a3500000-0000-4000-8000-000000000002', 'premium', 'sub_category_premium', 'cus_category_premium', 'price_premium_test',
  'active', now() + interval '30 days', 1, 'evt_category_premium'
), (
  'a3500000-0000-4000-8000-000000000005', 'premium', 'sub_category_premium_annual', 'cus_category_premium_annual', 'price_premium_annual_test',
  'active', now() + interval '365 days', 1, 'evt_category_premium_annual'
);

insert into public.armory_items (
  id, coach_id, kind, category, title, description, price_cents, buy_url, file_path, file_name,
  visible_to_all, required_membership_tier
) values
  ('a3500000-0000-4000-8000-000000000101', 'a3500000-0000-4000-8000-000000000004', 'link', 'peptides', 'Peptide listing', 'Synthetic category test', null, 'https://peptides.example.test', null, null, true, 'everyone'),
  ('a3500000-0000-4000-8000-000000000102', 'a3500000-0000-4000-8000-000000000004', 'paid', 'doctor_network', 'Doctor listing', 'Synthetic category test', 2000, null, 'a3500000-0000-4000-8000-000000000004/doctor.pdf', 'doctor.pdf', true, 'everyone'),
  ('a3500000-0000-4000-8000-000000000103', 'a3500000-0000-4000-8000-000000000004', 'link', 'partners', 'Partner listing', 'Synthetic category test', null, 'https://partners.example.test', null, null, true, 'everyone'),
  ('a3500000-0000-4000-8000-000000000104', 'a3500000-0000-4000-8000-000000000004', 'link', 'supplements', 'Supplements remain unchanged', 'Synthetic category test', null, 'https://supplements.example.test', null, null, true, 'everyone'),
  ('a3500000-0000-4000-8000-000000000105', 'a3500000-0000-4000-8000-000000000004', 'paid', 'doctor_network', 'Premium Doctor listing', 'Synthetic category test', 2000, null, 'a3500000-0000-4000-8000-000000000004/premium-doctor.pdf', 'premium-doctor.pdf', true, 'premium'),
  ('a3500000-0000-4000-8000-000000000106', 'a3500000-0000-4000-8000-000000000004', 'link', 'peptides', 'Premium Peptide listing', 'Synthetic category test', null, 'https://peptides.example.test/premium', null, null, true, 'premium'),
  ('a3500000-0000-4000-8000-000000000107', 'a3500000-0000-4000-8000-000000000004', 'link', 'partners', 'Premium Partner listing', 'Synthetic category test', null, 'https://partners.example.test/premium', null, null, true, 'premium'),
  ('a3500000-0000-4000-8000-000000000108', 'a3500000-0000-4000-8000-000000000004', 'paid', 'supplements', 'Premium Supplements listing', 'Synthetic category test', 2000, null, 'a3500000-0000-4000-8000-000000000004/premium-supplements.pdf', 'premium-supplements.pdf', true, 'premium');

insert into public.purchases (
  item_id, member_id, seller_id, item_title, amount_cents, fee_cents,
  stripe_session_id, kind, fulfillment_status
) values (
  'a3500000-0000-4000-8000-000000000105', 'a3500000-0000-4000-8000-000000000001',
  'a3500000-0000-4000-8000-000000000004', 'Premium Doctor listing', 2000, 200,
  'cs_category_prior_purchase', 'item', 'not_needed'
);

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select ok(not exists (
  select 1 from public.public_armory_catalog
  where id in (
    'a3500000-0000-4000-8000-000000000101',
    'a3500000-0000-4000-8000-000000000102',
    'a3500000-0000-4000-8000-000000000103',
    'a3500000-0000-4000-8000-000000000105',
    'a3500000-0000-4000-8000-000000000106',
    'a3500000-0000-4000-8000-000000000107'
  )
), 'anonymous catalog hides restricted Everyone and Premium items and their image paths');
select ok(exists (
  select 1 from public.public_armory_catalog
  where id = 'a3500000-0000-4000-8000-000000000104'
), 'the public Supplements projection remains unchanged');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a3500000-0000-4000-8000-000000000001","role":"authenticated"}';
select ok(not exists (
  select 1 from public.armory_items
  where id in (
    'a3500000-0000-4000-8000-000000000101',
    'a3500000-0000-4000-8000-000000000102',
    'a3500000-0000-4000-8000-000000000103',
    'a3500000-0000-4000-8000-000000000106',
    'a3500000-0000-4000-8000-000000000107'
  )
), 'Basic members cannot read Everyone items in restricted categories through the table');
select ok(not exists (
  select 1 from public.public_armory_catalog
  where id in (
    'a3500000-0000-4000-8000-000000000101','a3500000-0000-4000-8000-000000000102',
    'a3500000-0000-4000-8000-000000000103','a3500000-0000-4000-8000-000000000105',
    'a3500000-0000-4000-8000-000000000106','a3500000-0000-4000-8000-000000000107'
  )
), 'Basic members cannot read restricted Everyone or Premium rows through the catalog view');
select ok(exists (
  select 1 from public.armory_items where id = 'a3500000-0000-4000-8000-000000000104'
), 'Basic member access to Supplements is unchanged');
select ok(exists (
  select 1 from public.armory_items where id = 'a3500000-0000-4000-8000-000000000105'
), 'a prior unrefunded paid download remains readable after membership downgrade');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a3500000-0000-4000-8000-000000000002","role":"authenticated"}';
select ok((
  select count(*) = 6 from public.armory_items
  where id in (
    'a3500000-0000-4000-8000-000000000101','a3500000-0000-4000-8000-000000000102',
    'a3500000-0000-4000-8000-000000000103','a3500000-0000-4000-8000-000000000105',
    'a3500000-0000-4000-8000-000000000106','a3500000-0000-4000-8000-000000000107'
  )
), 'Premium members can read Everyone and Premium rows in all three restricted categories');
select ok(exists (
  select 1 from public.public_armory_catalog where id = 'a3500000-0000-4000-8000-000000000101'
), 'Premium members can use the catalog view for restricted categories');
select ok(exists (
  select 1 from public.public_armory_catalog where id = 'a3500000-0000-4000-8000-000000000105'
), 'Premium members can use the catalog view for Premium-audience restricted items');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a3500000-0000-4000-8000-000000000005","role":"authenticated"}';
select ok((
  select count(*) = 6 from public.armory_items
  where id in (
    'a3500000-0000-4000-8000-000000000101','a3500000-0000-4000-8000-000000000102',
    'a3500000-0000-4000-8000-000000000103','a3500000-0000-4000-8000-000000000105',
    'a3500000-0000-4000-8000-000000000106','a3500000-0000-4000-8000-000000000107'
  )
), 'annual Premium memberships use the same Premium tier access');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a3500000-0000-4000-8000-000000000003","role":"authenticated"}';
select ok((
  select count(*) = 6 from public.armory_items
  where id in (
    'a3500000-0000-4000-8000-000000000101','a3500000-0000-4000-8000-000000000102',
    'a3500000-0000-4000-8000-000000000103','a3500000-0000-4000-8000-000000000105',
    'a3500000-0000-4000-8000-000000000106','a3500000-0000-4000-8000-000000000107'
  )
), 'nutritionists can read Premium and Everyone rows through the existing coach role');
select ok(not exists (
  select 1 from public.armory_items
  where id = 'a3500000-0000-4000-8000-000000000108'
), 'nutritionist category access does not waive Premium audience rules in Supplements');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a3500000-0000-4000-8000-000000000006","role":"authenticated"}';
select ok((
  select count(*) = 6 from public.armory_items
  where id in (
    'a3500000-0000-4000-8000-000000000101','a3500000-0000-4000-8000-000000000102',
    'a3500000-0000-4000-8000-000000000103','a3500000-0000-4000-8000-000000000105',
    'a3500000-0000-4000-8000-000000000106','a3500000-0000-4000-8000-000000000107'
  )
), 'non-Premium coaches can read Premium and Everyone rows in all three restricted categories');
select ok(not exists (
  select 1 from public.armory_items where id = 'a3500000-0000-4000-8000-000000000108'
), 'non-Premium coaches remain blocked from Premium rows in unrelated categories');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a3500000-0000-4000-8000-000000000004","role":"authenticated"}';
select ok((
  select count(*) = 6 from public.armory_items
  where id in (
    'a3500000-0000-4000-8000-000000000101','a3500000-0000-4000-8000-000000000102',
    'a3500000-0000-4000-8000-000000000103','a3500000-0000-4000-8000-000000000105',
    'a3500000-0000-4000-8000-000000000106','a3500000-0000-4000-8000-000000000107'
  )
), 'admins retain access to the restricted categories');
reset role;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(public.create_armory_checkout_intent(
  'a3500000-0000-4000-8000-000000000205', 'a3500000-0000-4000-8000-000000000102',
  'a3500000-0000-4000-8000-000000000099', null, 'en', null, 2000,
  (select updated_at from public.armory_items where id = 'a3500000-0000-4000-8000-000000000102'),
  2000, 0, 'Doctor listing', 'paid', 'doctor_network',
  'a3500000-0000-4000-8000-000000000004/doctor.pdf', 'doctor.pdf'
), false, 'a missing account profile fails closed at the service-only checkout boundary');
select is(public.create_armory_checkout_intent(
  'a3500000-0000-4000-8000-000000000201', 'a3500000-0000-4000-8000-000000000102',
  'a3500000-0000-4000-8000-000000000001', null, 'en', null, 2000,
  (select updated_at from public.armory_items where id = 'a3500000-0000-4000-8000-000000000102'),
  2000, 0, 'Doctor listing', 'paid', 'doctor_network',
  'a3500000-0000-4000-8000-000000000004/doctor.pdf', 'doctor.pdf'
), false, 'the service-only checkout RPC rejects Basic-member category bypass');
select is(public.create_armory_checkout_intent(
  'a3500000-0000-4000-8000-000000000202', 'a3500000-0000-4000-8000-000000000102',
  'a3500000-0000-4000-8000-000000000002', null, 'en', null, 2000,
  (select updated_at from public.armory_items where id = 'a3500000-0000-4000-8000-000000000102'),
  2000, 0, 'Doctor listing', 'paid', 'doctor_network',
  'a3500000-0000-4000-8000-000000000004/doctor.pdf', 'doctor.pdf'
), true, 'the service-only checkout RPC accepts Premium members on eligible Everyone items');
select is(public.create_armory_checkout_intent(
  'a3500000-0000-4000-8000-000000000203', 'a3500000-0000-4000-8000-000000000105',
  'a3500000-0000-4000-8000-000000000006', null, 'en', null, 2000,
  (select updated_at from public.armory_items where id = 'a3500000-0000-4000-8000-000000000105'),
  2000, 0, 'Premium Doctor listing', 'paid', 'doctor_network',
  'a3500000-0000-4000-8000-000000000004/premium-doctor.pdf', 'premium-doctor.pdf'
), true, 'non-Premium coaches can check out Premium items in a restricted category');
select is(public.create_armory_checkout_intent(
  'a3500000-0000-4000-8000-000000000204', 'a3500000-0000-4000-8000-000000000108',
  'a3500000-0000-4000-8000-000000000006', null, 'en', null, 2000,
  (select updated_at from public.armory_items where id = 'a3500000-0000-4000-8000-000000000108'),
  2000, 0, 'Premium Supplements listing', 'paid', 'supplements',
  'a3500000-0000-4000-8000-000000000004/premium-supplements.pdf', 'premium-supplements.pdf'
), false, 'non-Premium coach checkout remains blocked for Premium items in unrelated categories');
reset role;

select * from finish();
rollback;
