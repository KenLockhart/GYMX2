begin;
-- Run only after 20261205120100 contracts the compatibility INSERT grant.
grant usage on schema extensions to service_role;
select plan(9);

insert into auth.users (id,email,raw_user_meta_data) values
  ('d9100000-0000-4000-8000-000000000001','contract-admin@example.test','{"display_name":"Contract Admin"}'),
  ('d9100000-0000-4000-8000-000000000002','contract-affiliate@example.test','{"display_name":"Contract Affiliate"}'),
  ('d9100000-0000-4000-8000-000000000003','contract-buyer@example.test','{"display_name":"Contract Buyer"}');
update public.profiles set role='admin'
where id='d9100000-0000-4000-8000-000000000001';
insert into public.affiliates (user_id,code,status)
values ('d9100000-0000-4000-8000-000000000002','contract-partner','approved');
insert into public.purchases (
  id,member_id,item_title,amount_cents,fee_cents,stripe_session_id,kind
) values
  ('dc100000-0000-4000-8000-000000000001','d9100000-0000-4000-8000-000000000003','Contract sale',10000,1000,'cs_contract_sale_0001','membership'),
  ('dc100000-0000-4000-8000-000000000002','d9100000-0000-4000-8000-000000000003','Post-removal candidate',10000,1000,'cs_contract_sale_0002','membership');

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select ok(
  has_function_privilege('service_role','public.record_affiliate_commissions(uuid,jsonb)','EXECUTE'),
  'service role retains the SECURITY DEFINER commission RPC'
);
select ok(
  not has_table_privilege('service_role','public.commissions','INSERT'),
  'service role cannot directly insert commissions after contraction'
);
select throws_ok(
  $$insert into public.commissions (affiliate_id,kind,purchase_id,referred_user_id,description,base_cents,rate,amount_cents,available_at)
    values ('d9100000-0000-4000-8000-000000000002','sale','dc100000-0000-4000-8000-000000000002',
      'd9100000-0000-4000-8000-000000000003','Direct service insert',10000,'10%',1000,now())$$,
  '42501',null,'a raw service-role INSERT is denied after contraction'
);
select is(
  public.record_affiliate_commissions(
    'd9100000-0000-4000-8000-000000000002',
    '[{"kind":"sale","purchase_id":"dc100000-0000-4000-8000-000000000001","referred_user_id":"d9100000-0000-4000-8000-000000000003","description":"Contract sale","base_cents":10000,"rate":"10%","amount_cents":1000,"available_at":"2026-10-01T00:00:00Z"}]'::jsonb
  ),1,'the SECURITY DEFINER RPC still writes a new commission'
);
select is(
  public.record_affiliate_commissions(
    'd9100000-0000-4000-8000-000000000002',
    '[{"kind":"sale","purchase_id":"dc100000-0000-4000-8000-000000000001","referred_user_id":"d9100000-0000-4000-8000-000000000003","description":"Contract sale","base_cents":10000,"rate":"10%","amount_cents":1000,"available_at":"2026-10-01T00:00:00Z"}]'::jsonb
  ),0,'an exact RPC replay remains idempotent'
);
select is(
  (select count(*)::int from public.commissions where affiliate_id='d9100000-0000-4000-8000-000000000002'),1,
  'the RPC created exactly one row'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"d9100000-0000-4000-8000-000000000001","role":"authenticated"}';
select isnt(
  public.admin_remove_affiliate('d9100000-0000-4000-8000-000000000002','Contract test removal'),
  null::uuid,'the admin removal RPC remains available after contraction'
);
reset role;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  public.record_affiliate_commissions(
    'd9100000-0000-4000-8000-000000000002',
    '[{"kind":"sale","purchase_id":"dc100000-0000-4000-8000-000000000001","referred_user_id":"d9100000-0000-4000-8000-000000000003","description":"Contract sale","base_cents":10000,"rate":"10%","amount_cents":1000,"available_at":"2026-10-01T00:00:00Z"}]'::jsonb
  ),0,'an exact RPC replay remains harmless after removal'
);
select throws_ok(
  $$select public.record_affiliate_commissions(
    'd9100000-0000-4000-8000-000000000002',
    '[{"kind":"sale","purchase_id":"dc100000-0000-4000-8000-000000000002","referred_user_id":"d9100000-0000-4000-8000-000000000003","description":"New sale after removal","base_cents":10000,"rate":"10%","amount_cents":1000,"available_at":"2026-10-01T00:00:00Z"}]'::jsonb
  )$$,
  '23514',null,'the RPC still rejects a new commission after removal'
);
reset role;

select * from finish();
rollback;