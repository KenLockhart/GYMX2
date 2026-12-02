begin;
select plan(18);

-- Synthetic admin/item/request rows only. The transaction-scoped sale-link stub below models
-- one exact currently purchasable mapping at the existing public mapping boundary. Existing
-- Printful accessory/catalog tests cover the real provider/variant approval implementation.
insert into auth.users (id, email, raw_user_meta_data) values
  ('e3000000-0000-4000-8000-000000000001', 'waitlist-email-admin@example.test', '{"display_name":"Waitlist Email Admin"}');
update public.profiles set role = 'admin'
where id = 'e3000000-0000-4000-8000-000000000001';

insert into public.armory_items (
  id, coach_id, kind, category, title, description, price_cents,
  visible_to_all, sizes, shipping_cents, required_membership_tier
) values (
  'c40fc99b-48b9-4cce-8541-4cc253195a7b',
  'e3000000-0000-4000-8000-000000000001',
  'preview', 'gear', 'Synthetic Gym Shorts', 'Synthetic preview', 100,
  true, array['M'], 0, 'everyone'
);

create or replace function public.list_printful_armory_sale_links()
returns table (item_id uuid, product_id uuid)
language sql stable security definer set search_path = ''
as $$
  select 'c40fc99b-48b9-4cce-8541-4cc253195a7b'::uuid,
    'e3000000-0000-4000-8000-000000000201'::uuid
  where exists (
    select 1 from public.public_armory_catalog item
    where item.id = 'c40fc99b-48b9-4cce-8541-4cc253195a7b'::uuid
      and item.kind = 'preview' and item.category = 'gear'
      and item.required_membership_tier = 'everyone'
  );
$$;

insert into private.armory_waitlist_requests (id, item_id, contact_name, email, phone) values
  ('e3000000-0000-4000-8000-000000000101', 'c40fc99b-48b9-4cce-8541-4cc253195a7b', 'Synthetic One', 'first@example.test', '+12025550100'),
  ('e3000000-0000-4000-8000-000000000102', 'c40fc99b-48b9-4cce-8541-4cc253195a7b', 'Synthetic Two', 'second@example.test', '+12025550101'),
  ('e3000000-0000-4000-8000-000000000103', 'c40fc99b-48b9-4cce-8541-4cc253195a7b', 'Synthetic Three', 'third@example.test', '+12025550102'),
  ('e3000000-0000-4000-8000-000000000104', 'c40fc99b-48b9-4cce-8541-4cc253195a7b', 'Synthetic Four', 'fourth@example.test', '+12025550103');

select is(
  (select count(*)::int from public.list_armory_waitlist_email_candidates()
   where request_id = 'e3000000-0000-4000-8000-000000000101'
     and product_id = 'e3000000-0000-4000-8000-000000000201' and candidate_kind = 'dispatch'),
  1, 'candidate query requires a current public Everyone Gear preview and exact available product mapping'
);

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  (select claim_status from public.claim_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000101', 'e3000000-0000-4000-8000-000000000299',
    null, null, 'e3000000-0000-4000-8000-000000000210'
  )),
  'not_ready', 'claim rejects a changed or wrong Printful product mapping'
);
reset role;
select ok(
  (select status = 'waiting' and attempt_count = 0 and provider_body is null
   from private.armory_waitlist_notifications where request_id = 'e3000000-0000-4000-8000-000000000101'),
  'mapping rejection stores no payload and consumes no attempt'
);

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  (select claim_status from public.claim_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000101', 'e3000000-0000-4000-8000-000000000201',
    json_build_object(
      'from', 'GYMX2 <no-reply@gymx2.com>',
      'to', json_build_array('first@example.test'),
      'subject', 'Synthetic Gym Shorts | GYMX2',
      'html', '<a href="https://gymx2.com/armory/apparel?product=e3000000-0000-4000-8000-000000000201">Shop Gym Shorts</a>',
      'text', 'Shop the item: https://gymx2.com/armory/apparel?product=e3000000-0000-4000-8000-000000000201'
    )::text,
    'https://gymx2.com/armory/apparel?product=e3000000-0000-4000-8000-000000000201',
    'e3000000-0000-4000-8000-000000000202'
  )),
  'claimed', 'first eligible claim freezes exact recipient, copy, URL and key before dispatch'
);
reset role;
select ok(
  (select status = 'sending' and attempt_count = 1 and first_dispatch_at is not null
     and provider_body is not null
     and idempotency_key = 'armory-waitlist-available/e3000000-0000-4000-8000-000000000101'
     and lease_expires_at > now()
   from private.armory_waitlist_notifications where request_id = 'e3000000-0000-4000-8000-000000000101'),
  'first claim durably records the payload, idempotency key and lease'
);

-- Exercise the active fifth-attempt ordering edge while retaining the first real lease.
update private.armory_waitlist_notifications set attempt_count = 5
where request_id = 'e3000000-0000-4000-8000-000000000101';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  (select claim_status from public.claim_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000101', 'e3000000-0000-4000-8000-000000000201',
    null, null, 'e3000000-0000-4000-8000-000000000203'
  )),
  'busy', 'a live lease remains protected even at the attempt budget boundary'
);
select is(
  public.complete_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000101', 'e3000000-0000-4000-8000-000000000203',
    'accepted', 'e3000000-0000-4000-8000-000000000204'
  ),
  'stale_lease', 'a different worker cannot complete the first lease'
);
reset role;
update private.armory_waitlist_notifications set attempt_count = 1
where request_id = 'e3000000-0000-4000-8000-000000000101';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  public.complete_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000101', 'e3000000-0000-4000-8000-000000000202',
    'ambiguous', null
  ),
  'retry', 'ambiguous dispatch is retryable under the first lease'
);
reset role;
select ok(
  (select status = 'retry' and attempt_count = 1 and next_attempt_at > now()
     and provider_body like '%Synthetic Gym Shorts%' and lease_token is null
   from private.armory_waitlist_notifications where request_id = 'e3000000-0000-4000-8000-000000000101'),
  'retry retains the original frozen payload and clears the completed lease'
);

update public.armory_items set title = 'Changed curated copy'
where id = 'c40fc99b-48b9-4cce-8541-4cc253195a7b';
update private.armory_waitlist_notifications set next_attempt_at = now() - interval '1 minute'
where request_id = 'e3000000-0000-4000-8000-000000000101';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select ok(
  (select claim_status = 'claimed' and attempt_count = 2
      and provider_body like '%Synthetic Gym Shorts%'
      and idempotency_key = 'armory-waitlist-available/e3000000-0000-4000-8000-000000000101'
   from public.claim_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000101', 'e3000000-0000-4000-8000-000000000201',
    '{"new":"mutable retry copy"}',
    'https://gymx2.com/armory/apparel?product=e3000000-0000-4000-8000-000000000201',
    'e3000000-0000-4000-8000-000000000205'
  )),
  'retry ignores changed title/body and returns the original exact frozen message'
);
reset role;
update private.armory_waitlist_notifications set lease_expires_at = now() - interval '1 second'
where request_id = 'e3000000-0000-4000-8000-000000000101';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select ok(
  (select claim_status = 'claimed' and attempt_count = 3
      and provider_body like '%Synthetic Gym Shorts%'
      and idempotency_key = 'armory-waitlist-available/e3000000-0000-4000-8000-000000000101'
   from public.claim_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000101', 'e3000000-0000-4000-8000-000000000201',
    '{"changed":"again"}',
    'https://gymx2.com/armory/apparel?product=e3000000-0000-4000-8000-000000000201',
    'e3000000-0000-4000-8000-000000000206'
  )),
  'expired-lease recovery retries identical provider bytes and key'
);
select is(
  public.complete_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000101', 'e3000000-0000-4000-8000-000000000206',
    'accepted', 'e3000000-0000-4000-8000-000000000207'
  ),
  'sent', 'valid Resend UUID receipt completes the notification'
);
select ok(
  (select claim_status = 'sent' and attempt_count = 3
   from public.claim_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000101', 'e3000000-0000-4000-8000-000000000201',
    null, null, 'e3000000-0000-4000-8000-000000000208'
  )),
  'terminal sent rows remain stable under reclaim attempts'
);
reset role;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  (select claim_status from public.claim_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000102', 'e3000000-0000-4000-8000-000000000201',
    '{}',
    'https://gymx2.com/armory/apparel?product=e3000000-0000-4000-8000-000000000201',
    'e3000000-0000-4000-8000-000000000220'
  )),
  'needs_review', 'missing message keys are rejected before any provider attempt'
);
select is(
  (select claim_status from public.claim_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000103', 'e3000000-0000-4000-8000-000000000201',
    json_build_object(
      'from', 'GYMX2 <no-reply@gymx2.com>',
      'to', json_build_array('third@example.test'),
      'subject', 'Synthetic Gym Shorts | GYMX2',
      'html', '<a href="https://gymx2.com/armory/apparel?product=e3000000-0000-4000-8000-000000000201">Shop Gym Shorts</a>',
      'text', 'Shop the item: https://gymx2.com/armory/apparel?product=e3000000-0000-4000-8000-000000000201',
      'bcc', 'other@example.test'
    )::text,
    'https://gymx2.com/armory/apparel?product=e3000000-0000-4000-8000-000000000201',
    'e3000000-0000-4000-8000-000000000221'
  )),
  'needs_review', 'extra recipient fields such as bcc are rejected'
);
reset role;
select is(
  (select count(*)::int from private.armory_waitlist_notifications
   where request_id in ('e3000000-0000-4000-8000-000000000102', 'e3000000-0000-4000-8000-000000000103')
     and status = 'needs_review' and attempt_count = 0 and provider_body is null),
  2, 'invalid payloads neither consume attempts nor persist contact payloads'
);

update private.armory_waitlist_notifications set
  status = 'sending', attempt_count = 5, first_dispatch_at = now() - interval '21 hours',
  frozen_product_id = 'e3000000-0000-4000-8000-000000000201',
  purchase_url = 'https://gymx2.com/armory/apparel?product=e3000000-0000-4000-8000-000000000201',
  provider_body = '{"frozen":"expired"}',
  idempotency_key = 'armory-waitlist-available/e3000000-0000-4000-8000-000000000104',
  lease_token = 'e3000000-0000-4000-8000-000000000224',
  lease_expires_at = now() - interval '1 second'
where request_id = 'e3000000-0000-4000-8000-000000000104';
delete from public.armory_items where id = 'c40fc99b-48b9-4cce-8541-4cc253195a7b';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  (select candidate_kind from public.list_armory_waitlist_email_candidates()
   where request_id = 'e3000000-0000-4000-8000-000000000104'),
  'review', 'expired deleted-item work is listed for cleanup without rendering a template'
);
select is(
  (select claim_status from public.claim_armory_waitlist_email(
    'e3000000-0000-4000-8000-000000000104', 'e3000000-0000-4000-8000-000000000201',
    null, null, 'e3000000-0000-4000-8000-000000000225'
  )),
  'needs_review', 'expired rows are closed for review even after their item was deleted'
);
reset role;

select * from finish();
rollback;
