begin;
select plan(19);

insert into auth.users (id, email, raw_user_meta_data) values
  ('e2000000-0000-4000-8000-000000000001', 'notify-admin@example.test', '{"display_name":"Notify Admin"}'),
  ('e2000000-0000-4000-8000-000000000002', 'notify-member@example.test', '{"display_name":"Notify Member"}');
update public.profiles set role = 'admin'
where id = 'e2000000-0000-4000-8000-000000000001';

insert into private.armory_waitlist_requests
  (id, item_id, contact_name, email, phone)
values
  ('e2000000-0000-4000-8000-000000000101',
   'c40fc99b-48b9-4cce-8541-4cc253195a7b',
   'Synthetic Contact', 'notify@example.test', '+12025550100');

select ok(
  (select relrowsecurity from pg_class where oid = 'private.armory_waitlist_notifications'::regclass)
  and not has_table_privilege('anon', 'private.armory_waitlist_notifications', 'SELECT')
  and not has_table_privilege('authenticated', 'private.armory_waitlist_notifications', 'SELECT')
  and not has_table_privilege('service_role', 'private.armory_waitlist_notifications', 'SELECT'),
  'outbox is RLS enabled and has no direct browser or service-role reads'
);
select ok(
  not has_function_privilege('anon', 'public.list_armory_waitlist_email_candidates()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.list_armory_waitlist_email_candidates()', 'EXECUTE')
  and has_function_privilege('service_role', 'public.list_armory_waitlist_email_candidates()', 'EXECUTE')
  and has_function_privilege('service_role', 'public.claim_armory_waitlist_email(uuid,uuid,text,text,uuid)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.complete_armory_waitlist_email(uuid,uuid,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.list_armory_waitlist_email_status()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.list_armory_waitlist_email_status()', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.list_armory_waitlist_email_status()', 'EXECUTE'),
  'worker RPCs are service-only and delivery roster is authenticated-only'
);
select is(
  (select count(*)::int from private.armory_waitlist_notifications where request_id = 'e2000000-0000-4000-8000-000000000101'),
  1, 'new waitlist writes create exactly one durable notification row'
);
select is(
  (select status from private.armory_waitlist_notifications where request_id = 'e2000000-0000-4000-8000-000000000101'),
  'waiting', 'notification starts in waiting state'
);

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  (select count(*)::int from public.list_armory_waitlist_email_candidates()),
  0, 'an item without a current ready Printful sale mapping is never dispatchable'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e2000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select * from public.list_armory_waitlist_email_status()$$::text,
  '42501'::character(5), null::text, 'members cannot read delivery state or impersonate an admin'
);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e2000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (select count(*)::int from public.list_armory_waitlist_email_status()),
  1, 'authenticated admin sees one delivery status row'
);
reset role;

select is(
  (select count(*)::int from private.armory_waitlist_notifications
   where provider_body is not null or idempotency_key is not null or provider_email_id is not null),
  0, 'ineligible rows retain no frozen recipient payload or provider state'
);
select ok(
  exists (
    select 1 from pg_trigger
    where tgname = 'armory_waitlist_notification_after_insert' and not tgisinternal
  ),
  'outbox trigger is installed before historical backfill is relied upon'
);

update private.armory_waitlist_notifications
set status = 'sending', attempt_count = 1, first_dispatch_at = now(),
  frozen_product_id = 'e2000000-0000-4000-8000-000000000201',
  purchase_url = 'https://gymx2.com/armory/apparel?product=e2000000-0000-4000-8000-000000000201',
  provider_body = '{"frozen":"bytes"}', idempotency_key = 'armory-waitlist-available/e2000000-0000-4000-8000-000000000101',
  lease_token = 'e2000000-0000-4000-8000-000000000202', lease_expires_at = now() + interval '1 minute'
where request_id = 'e2000000-0000-4000-8000-000000000101';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  (select claim_status from public.claim_armory_waitlist_email(
    'e2000000-0000-4000-8000-000000000101', 'e2000000-0000-4000-8000-000000000201', null, null,
    'e2000000-0000-4000-8000-000000000203'
  )),
  'busy', 'a concurrent worker cannot replace a live lease'
);
select is(
  public.complete_armory_waitlist_email(
    'e2000000-0000-4000-8000-000000000101', 'e2000000-0000-4000-8000-000000000203',
    'accepted', 'e2000000-0000-4000-8000-000000000204'
  ),
  'stale_lease', 'a stale worker cannot complete another worker’s lease'
);
reset role;
select is(
  (select status from private.armory_waitlist_notifications where request_id = 'e2000000-0000-4000-8000-000000000101'),
  'sending', 'stale completion leaves the current lease unchanged'
);
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  public.complete_armory_waitlist_email(
    'e2000000-0000-4000-8000-000000000101', 'e2000000-0000-4000-8000-000000000202',
    'ambiguous', null
  ),
  'retry', 'ambiguous provider results enter bounded retry'
);
reset role;
select ok(
  (select status = 'retry' and attempt_count = 1 and next_attempt_at > now()
    and provider_body = '{"frozen":"bytes"}' and lease_token is null
   from private.armory_waitlist_notifications where request_id = 'e2000000-0000-4000-8000-000000000101'),
  'retry keeps the first exact payload and clears the completed lease'
);

insert into private.armory_waitlist_requests
  (id, item_id, contact_name, email, phone)
values
  ('e2000000-0000-4000-8000-000000000102',
   '380965b4-ad9f-46c9-a93a-5f73ac3638e7',
   'Synthetic Contact', 'notify2@example.test', '+12025550101');
update private.armory_waitlist_notifications
set status = 'sending', attempt_count = 1, first_dispatch_at = now(),
  frozen_product_id = 'e2000000-0000-4000-8000-000000000211',
  purchase_url = 'https://gymx2.com/armory/apparel?product=e2000000-0000-4000-8000-000000000211',
  provider_body = '{"frozen":"second"}', idempotency_key = 'armory-waitlist-available/e2000000-0000-4000-8000-000000000102',
  lease_token = 'e2000000-0000-4000-8000-000000000212', lease_expires_at = now() + interval '1 minute'
where request_id = 'e2000000-0000-4000-8000-000000000102';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  public.complete_armory_waitlist_email(
    'e2000000-0000-4000-8000-000000000102', 'e2000000-0000-4000-8000-000000000212',
    'accepted', 'e2000000-0000-4000-8000-000000000214'
  ),
  'sent', 'a valid provider receipt is recorded as sent'
);
reset role;
select is(
  (select status from private.armory_waitlist_notifications where request_id = 'e2000000-0000-4000-8000-000000000102'),
  'sent', 'successful delivery reaches terminal sent state'
);
update private.armory_waitlist_notifications
set status = 'sending', attempt_count = 5, first_dispatch_at = now() - interval '21 hours',
  lease_token = 'e2000000-0000-4000-8000-000000000222', lease_expires_at = now() + interval '1 minute'
where request_id = 'e2000000-0000-4000-8000-000000000101';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  public.complete_armory_waitlist_email(
    'e2000000-0000-4000-8000-000000000101', 'e2000000-0000-4000-8000-000000000222',
    'ambiguous', null
  ),
  'needs_review', 'expired idempotency window stops automatic retries for review'
);
select is(
  public.complete_armory_waitlist_email(
    'e2000000-0000-4000-8000-000000000101', 'e2000000-0000-4000-8000-000000000222', null, null
  ),
  'invalid', 'null outcomes fail closed'
);
reset role;
select is(
  (select status from private.armory_waitlist_notifications where request_id = 'e2000000-0000-4000-8000-000000000101'),
  'needs_review', 'expired requests are retained for manual review without another send'
);

select * from finish();
rollback;
