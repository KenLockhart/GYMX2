-- Run after coach_armory_ebooks.sql is applied to an isolated schema-only clone.
-- Every fixture is in one transaction and is rolled back at the end.
\set ON_ERROR_STOP on
begin;
select extensions.plan(1);

-- The schema-only dump omits ACLs. Restore only the source Armory grants needed
-- to exercise the authenticated role inside this disposable test transaction.
grant usage on schema public, private, auth to authenticated;
grant execute on function auth.uid(), private.has_role(uuid, public.user_role),
  private.is_admin(), private.has_platform_tier(uuid, text) to authenticated;
grant select, delete on public.armory_items to authenticated;
grant select on public.coach_members, public.purchases to authenticated;
grant insert (
  coach_id, kind, category, title, description, price_cents, buy_url, file_path,
  file_name, image_path, visible_to_all, sizes, shipping_cents, made_to_order,
  delivery_min_weeks, delivery_max_weeks, printful_sku, printful_sync_variant_id,
  printful_variant_mappings, required_membership_tier
) on public.armory_items to authenticated;
grant update (
  kind, category, title, description, price_cents, buy_url, file_path, file_name,
  image_path, visible_to_all, sizes, shipping_cents, made_to_order,
  delivery_min_weeks, delivery_max_weeks, printful_sku, printful_sync_variant_id,
  printful_variant_mappings, required_membership_tier
) on public.armory_items to authenticated;

insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000001', 'coach-armory-test@example.invalid'),
  ('10000000-0000-4000-8000-000000000002', 'admin-armory-test@example.invalid');

update public.profiles set role = 'coach'
where id = '10000000-0000-4000-8000-000000000001';
update public.profiles set role = 'admin'
where id = '10000000-0000-4000-8000-000000000002';

-- A legacy physical listing remains present for historical owner access checks.
insert into public.armory_items (
  id, coach_id, kind, category, title, price_cents, visible_to_all,
  required_membership_tier
) values (
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  'product', 'gear', 'Legacy coach shirt', 2500, true, 'everyone'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

insert into public.armory_items (
  coach_id, kind, category, title, price_cents, file_path, file_name,
  visible_to_all, required_membership_tier
) values (
  '10000000-0000-4000-8000-000000000001',
  'paid', 'ebook', 'Coach paid e-book', 1299,
  '10000000-0000-4000-8000-000000000001/paid.pdf', 'paid.pdf', true, 'everyone'
);
insert into public.armory_items (
  coach_id, kind, category, title, file_path, file_name,
  visible_to_all, required_membership_tier
) values (
  '10000000-0000-4000-8000-000000000001',
  'download', 'ebook', 'Coach free e-book',
  '10000000-0000-4000-8000-000000000001/free.pdf', 'free.pdf', true, 'everyone'
);

do $$
declare
  affected integer;
begin
  update public.armory_items set description = 'Updated e-book description'
  where coach_id = '10000000-0000-4000-8000-000000000001'
    and title = 'Coach paid e-book';
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'coach could not update an eligible e-book';
  end if;
end;
$$;

do $$
begin
  begin
    insert into public.armory_items (
      coach_id, kind, category, title, price_cents, file_path, file_name,
      visible_to_all, required_membership_tier
    ) values (
      '10000000-0000-4000-8000-000000000001',
      'paid', 'gear', 'Spoofed physical category', 1299,
      '10000000-0000-4000-8000-000000000001/spoofed.pdf', 'spoofed.pdf', true, 'everyone'
    );
    raise exception 'coach category spoof unexpectedly succeeded';
  exception when insufficient_privilege then
    raise notice 'coach category spoof rejected';
  end;

  begin
    insert into public.armory_items (
      coach_id, kind, category, title, price_cents, visible_to_all,
      required_membership_tier
    ) values (
      '10000000-0000-4000-8000-000000000001',
      'product', 'ebook', 'Spoofed product kind', 1299, true, 'everyone'
    );
    raise exception 'coach product kind unexpectedly succeeded';
  exception when insufficient_privilege then
    raise notice 'coach product kind rejected';
  end;

  begin
    insert into public.armory_items (
      coach_id, kind, category, title, buy_url, visible_to_all,
      required_membership_tier
    ) values (
      '10000000-0000-4000-8000-000000000001',
      'link', 'ebook', 'Off-platform e-book checkout', 'https://example.invalid/book', true, 'everyone'
    );
    raise exception 'coach external checkout unexpectedly succeeded';
  exception when insufficient_privilege then
    raise notice 'coach external checkout rejected';
  end;
end;
$$;

do $$
declare
  affected integer;
begin
  update public.armory_items
  set kind = 'paid', category = 'ebook', price_cents = 1299,
      file_path = '10000000-0000-4000-8000-000000000001/legacy.pdf',
      file_name = 'legacy.pdf'
  where id = '20000000-0000-4000-8000-000000000001';
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'coach could convert a legacy non-ebook listing';
  end if;

  delete from public.armory_items
  where id = '20000000-0000-4000-8000-000000000001';
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'coach could delete a legacy non-ebook listing';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
insert into public.armory_items (
  coach_id, kind, category, title, price_cents, visible_to_all,
  required_membership_tier
) values (
  '10000000-0000-4000-8000-000000000002',
  'product', 'gear', 'Admin physical product', 2500, true, 'everyone'
);
do $$
declare
  affected integer;
begin
  update public.armory_items set description = 'Admin edit remains available'
  where coach_id = '10000000-0000-4000-8000-000000000002'
    and title = 'Admin physical product';
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'admin physical product controls were restricted';
  end if;
end;
$$;

-- The trigger also rejects a coach-identity write if table RLS is bypassed by a trusted backend.
reset role;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
do $$
begin
  begin
    insert into public.armory_items (
      coach_id, kind, category, title, price_cents, visible_to_all,
      required_membership_tier
    ) values (
      '10000000-0000-4000-8000-000000000001',
      'product', 'gear', 'RLS-bypassed coach product', 2500, true, 'everyone'
    );
    raise exception 'coach trigger boundary unexpectedly succeeded';
  exception when insufficient_privilege then
    raise notice 'coach trigger boundary rejected RLS-bypassed write';
  end;
end;
$$;

select extensions.pass('coach e-book authoring restrictions and admin controls');
select * from extensions.finish();
rollback;
