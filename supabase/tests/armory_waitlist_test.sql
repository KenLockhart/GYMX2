begin;
select plan(19);

-- Synthetic account and product fixtures only. The transaction is rolled back.
insert into auth.users (id, email, raw_user_meta_data) values
  ('e1000000-0000-4000-8000-000000000001', 'waitlist-admin@example.test', '{"display_name":"Waitlist Admin"}'),
  ('e1000000-0000-4000-8000-000000000002', 'waitlist-member@example.test', '{"display_name":"Waitlist Member"}');
update public.profiles set role = 'admin'
where id = 'e1000000-0000-4000-8000-000000000001';

insert into public.armory_items (
  id, coach_id, kind, category, title, price_cents, visible_to_all, sizes,
  shipping_cents, required_membership_tier
) values
  ('c40fc99b-48b9-4cce-8541-4cc253195a7b', 'e1000000-0000-4000-8000-000000000001',
   'preview', 'gear', 'Synthetic Gym Shorts', 100, true, array['M'], 0, 'everyone'),
  ('380965b4-ad9f-46c9-a93a-5f73ac3638e7', 'e1000000-0000-4000-8000-000000000001',
   'preview', 'gear', 'Synthetic Rep the Brand', 100, true, array['M'], 0, 'everyone');

select ok(
  not has_table_privilege('anon', 'private.armory_waitlist_requests', 'SELECT')
  and not has_table_privilege('authenticated', 'private.armory_waitlist_requests', 'SELECT')
  and not has_table_privilege('service_role', 'private.armory_waitlist_requests', 'SELECT')
  and not has_table_privilege('anon', 'private.armory_waitlist_rate_buckets', 'SELECT')
  and not has_table_privilege('authenticated', 'private.armory_waitlist_rate_buckets', 'SELECT'),
  'waitlist PII and rate hashes have no direct guest, member, or service-role table access'
);
select ok(
  not has_function_privilege('anon', 'public.submit_armory_waitlist_request(uuid,text,text,text,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.submit_armory_waitlist_request(uuid,text,text,text,text)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.submit_armory_waitlist_request(uuid,text,text,text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.list_armory_waitlist_requests()', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.list_armory_waitlist_requests()', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.list_armory_waitlist_requests()', 'EXECUTE'),
  'write RPC is service-only and roster RPC is authenticated-role-only'
);

set local role anon;
select throws_ok(
  $$select * from private.armory_waitlist_requests$$::text,
  '42501'::character(5), null::text, 'anonymous visitors cannot read waitlist contacts'::text
);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select * from private.armory_waitlist_requests$$::text,
  '42501'::character(5), null::text, 'signed-in members cannot read waitlist contacts'::text
);
reset role;

set local role service_role;
select is(
  public.submit_armory_waitlist_request(
    '11111111-1111-4111-8111-111111111111', 'Synthetic Person',
    'person@example.test', '2025550100', repeat('a', 64)
  ),
  'unavailable', 'unsupported item IDs are rejected'
);
select is(
  public.submit_armory_waitlist_request(
    'c40fc99b-48b9-4cce-8541-4cc253195a7b', '  Synthetic   Person ',
    ' PERSON@EXAMPLE.TEST ', '+12025550100', repeat('a', 64)
  ),
  'saved', 'first valid request for a public Gear preview is saved'
);
select is(
  public.submit_armory_waitlist_request(
    'c40fc99b-48b9-4cce-8541-4cc253195a7b', 'Replacement Name',
    'person@example.test', '2025550199', repeat('a', 64)
  ),
  'duplicate', 'same product and normalized email returns idempotent success without overwrite'
);
reset role;
select is(
  (select count(*)::int from private.armory_waitlist_requests
   where item_id = 'c40fc99b-48b9-4cce-8541-4cc253195a7b'
     and email = 'person@example.test' and contact_name = 'Synthetic Person'
     and phone = '+12025550100'),
  1, 'duplicate retry preserves the original normalized contact row'
);

set local role service_role;
select is(
  (select array_agg(public.submit_armory_waitlist_request(
    case when n % 2 = 0 then 'c40fc99b-48b9-4cce-8541-4cc253195a7b'::uuid
         else '380965b4-ad9f-46c9-a93a-5f73ac3638e7'::uuid end,
    'Synthetic Person', format('person%s@example.test', n), '2025550100', repeat('a', 64)
  ) order by n) from generate_series(1, 4) n),
  array['saved', 'saved', 'saved', 'saved']::text[],
  'four additional unique requests fit inside the shared per-IP hourly budget'
);
reset role;
select is(
  (select request_count::int from private.armory_waitlist_rate_buckets where ip_hash = repeat('a', 64)),
  5, 'duplicate retries do not consume the five-row IP budget'
);
set local role service_role;
select is(
  public.submit_armory_waitlist_request(
    '380965b4-ad9f-46c9-a93a-5f73ac3638e7', 'Synthetic Person',
    'sixth@example.test', '2025550100', repeat('a', 64)
  ),
  'limited', 'sixth unique request from one IP is rejected in the active window'
);
reset role;
update private.armory_waitlist_rate_buckets
set window_started_at = now() - interval '61 minutes'
where ip_hash = repeat('a', 64);
set local role service_role;
select is(
  public.submit_armory_waitlist_request(
    '380965b4-ad9f-46c9-a93a-5f73ac3638e7', 'Synthetic Person',
    'restock@example.test', '2025550100', repeat('a', 64)
  ),
  'saved', 'expired hourly budget admits a new request'
);
reset role;
select is(
  (select request_count::int from private.armory_waitlist_rate_buckets where ip_hash = repeat('a', 64)),
  1, 'expired bucket count resets after a new successful write'
);
set local role service_role;
reset role;
update public.armory_items set visible_to_all = false
where id = 'c40fc99b-48b9-4cce-8541-4cc253195a7b';
set local role service_role;
select is(
  public.submit_armory_waitlist_request(
    'c40fc99b-48b9-4cce-8541-4cc253195a7b', 'Synthetic Person',
    'hidden@example.test', '2025550100', repeat('b', 64)
  ),
  'unavailable', 'hidden items are not eligible'
);
reset role;
update public.armory_items set visible_to_all = true, kind = 'product'
where id = 'c40fc99b-48b9-4cce-8541-4cc253195a7b';
set local role service_role;
select is(
  public.submit_armory_waitlist_request(
    'c40fc99b-48b9-4cce-8541-4cc253195a7b', 'Synthetic Person',
    'sellable@example.test', '2025550100', repeat('c', 64)
  ),
  'unavailable', 'non-preview items are not eligible'
);
reset role;
update public.armory_items set kind = 'preview'
where id = 'c40fc99b-48b9-4cce-8541-4cc253195a7b';
update public.armory_items set required_membership_tier = 'premium'
where id = 'c40fc99b-48b9-4cce-8541-4cc253195a7b';
set local role service_role;
select is(
  public.submit_armory_waitlist_request(
    'c40fc99b-48b9-4cce-8541-4cc253195a7b', 'Synthetic Person',
    'premium@example.test', '2025550100', repeat('d', 64)
  ),
  'unavailable', 'Premium audience items are not eligible'
);
reset role;
select is(
  (select count(*)::int from private.armory_waitlist_requests where email = 'premium@example.test'),
  0, 'rejected Premium requests store no contact data'
);
update public.armory_items set required_membership_tier = 'everyone'
where id = 'c40fc99b-48b9-4cce-8541-4cc253195a7b';

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select count(*) from public.list_armory_waitlist_requests()$$::text,
  '42501'::character(5), null::text, 'a member cannot impersonate an admin to read the roster'::text
);
set local request.jwt.claims = '{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (select count(*)::int from public.list_armory_waitlist_requests()),
  6, 'admin roster returns the six successfully saved requests'
);
reset role;
reset role;

select * from finish();
rollback;
