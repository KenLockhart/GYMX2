begin;
select plan(12);

insert into auth.users (id, email, raw_user_meta_data) values
  ('f6000000-0000-0000-0000-000000000001', 'admin-list-admin@example.test', '{"display_name":"Invite Admin"}'),
  ('f6000000-0000-0000-0000-000000000002', 'admin-list-user@example.test', '{"display_name":"Ordinary User"}');
update public.profiles set role = 'admin'
where id = 'f6000000-0000-0000-0000-000000000001';

insert into public.free_invites (
  email, email_normalized, first_name, last_name, role, duration_months, is_lifetime, status, code_hash,
  created_by, sent_at, expires_at, accepted_at, monthly_price_cents, comp_is_lifetime,
  comp_monthly_value_cents, grant_kind, created_at, updated_at
) values
  (
    'old-pending@example.test', 'old-pending@example.test', 'Old', 'Pending', 'member', 3, false, 'pending', repeat('a', 64),
    'f6000000-0000-0000-0000-000000000001', now() - interval '15 days', now() - interval '1 day', null,
    800, false, 800, 'signup', now() - interval '16 days', '2026-12-01T00:00:00Z'
  ),
  (
    'future-pending@example.test', 'future-pending@example.test', 'Future', 'Pending', 'member', 3, false, 'pending', repeat('b', 64),
    'f6000000-0000-0000-0000-000000000001', now(), now() + interval '14 days', null,
    800, false, 800, 'signup', now(), '2026-12-01T00:00:00Z'
  ),
  (
    'old-revoked@example.test', 'old-revoked@example.test', 'Old', 'Revoked', 'member', 3, false, 'revoked', repeat('c', 64),
    'f6000000-0000-0000-0000-000000000001', now() - interval '15 days', now() - interval '1 day', null,
    800, false, 800, 'signup', now() - interval '16 days', '2026-12-01T00:00:00Z'
  ),
  (
    'old-accepted@example.test', 'old-accepted@example.test', 'Old', 'Accepted', 'member', 3, false, 'accepted', repeat('d', 64),
    'f6000000-0000-0000-0000-000000000001', now() - interval '15 days', now() - interval '1 day', now() - interval '10 days',
    800, false, 800, 'signup', now() - interval '16 days', '2026-12-01T00:00:00Z'
  );

set local role authenticated;
set local request.jwt.claims = '{"sub":"f6000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  (select invite_row ->> 'status'
   from jsonb_array_elements(public.admin_list_free_invites(null, null, null, null, null, null)) as rows(invite_row)
   where invite_row ->> 'email' = 'old-pending@example.test'),
  'expired', 'an unredeemed pending invite past its code expiry is projected as expired'
);
select is(
  jsonb_array_length(public.admin_list_free_invites(null, null, 'expired', null, null, null)),
  1, 'the expired status filter includes the past-due pending invite'
);
select is(
  (select invite_row ->> 'email'
   from jsonb_array_elements(public.admin_list_free_invites(null, null, 'expired', null, null, null)) as rows(invite_row)),
  'old-pending@example.test', 'the expired filter returns the matching pending invite'
);
select is(
  jsonb_array_length(public.admin_list_free_invites(null, null, 'pending', null, null, null)),
  1, 'the pending filter excludes the past-due invite and retains the future invite'
);
select is(
  (select invite_row ->> 'status'
   from jsonb_array_elements(public.admin_list_free_invites(null, null, 'pending', null, null, null)) as rows(invite_row)
   where invite_row ->> 'email' = 'future-pending@example.test'),
  'pending', 'a future-expiry invite remains pending'
);
select is(
  (select invite_row ->> 'status'
   from jsonb_array_elements(public.admin_list_free_invites(null, null, null, null, null, null)) as rows(invite_row)
   where invite_row ->> 'email' = 'old-revoked@example.test'),
  'revoked', 'an explicitly revoked invite stays revoked after its former expiry date'
);
select is(
  jsonb_array_length(public.admin_list_free_invites(null, null, 'revoked', null, null, null)),
  1, 'the revoked status filter continues to find revoked history'
);
select is(
  (select invite_row ->> 'status'
   from jsonb_array_elements(public.admin_list_free_invites(null, null, null, null, null, null)) as rows(invite_row)
   where invite_row ->> 'email' = 'old-accepted@example.test'),
  'accepted', 'an explicitly accepted invite stays accepted after its code expiry'
);
select is(
  jsonb_array_length(public.admin_list_free_invites(null, null, 'accepted', null, null, null)),
  1, 'the accepted status filter continues to find accepted history'
);
reset role;
select is(
  (select status from public.free_invites where email_normalized = 'old-pending@example.test'),
  'pending', 'listing an expired invite does not mutate its stored status'
);
select is(
  (select updated_at from public.free_invites where email_normalized = 'old-pending@example.test'),
  '2026-12-01T00:00:00Z'::timestamptz, 'listing an expired invite does not mutate its history timestamp'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"f6000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.admin_list_free_invites(null, null, 'expired', null, null, null)$$,
  '42501', null, 'an ordinary authenticated user cannot read the Admin invite list'
);
reset role;

select * from finish();
rollback;