-- Affiliate removal preserves the user and all referral/commission/payout history.
-- Existing purchase rows do not carry a verified Stripe paid_at timestamp, so removal is the
-- earning cutoff. A separate migration must add authoritative paid-time evidence before delayed
-- pre-removal purchases can be credited safely.

alter table public.affiliates
  add column removed_at timestamptz,
  add column removed_by uuid,
  add column removal_reason text,
  add constraint affiliates_removal_fields_consistent check (
    (removed_at is null and removed_by is null and removal_reason is null)
    or (
      removed_at is not null and removed_by is not null and removal_reason is not null
      and char_length(btrim(removal_reason)) between 8 and 1000
    )
  );

create table private.affiliate_removal_audit (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null unique references public.affiliates(user_id) on delete restrict,
  -- Keep the actor as a historical identifier even if their Admin profile is later removed.
  removed_by uuid not null,
  previous_status public.affiliate_status not null,
  reason text not null check (char_length(btrim(reason)) between 8 and 1000),
  created_at timestamptz not null default now()
);
revoke all on private.affiliate_removal_audit from public, anon, authenticated, service_role;

create function private.guard_affiliate_removal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.removed_at is not null then
    if new.removed_at is distinct from old.removed_at
      or new.removed_by is distinct from old.removed_by
      or new.removal_reason is distinct from old.removal_reason
      or new.status is distinct from 'rejected'::public.affiliate_status
      or new.code is distinct from old.code
      or new.application is distinct from old.application
      or new.sale_percent is distinct from old.sale_percent
      or new.signup_bonus_cents is distinct from old.signup_bonus_cents
      or new.decided_at is distinct from old.decided_at
      or (
        new.stripe_account_id is distinct from old.stripe_account_id
        and not (
          old.stripe_account_id is null
          and new.stripe_account_id is not null
          and exists (
            select 1
            from public.commissions as commission
            where commission.affiliate_id = old.user_id
              and commission.status = 'pending'
              and commission.amount_cents > 0
              and private.affiliate_purchase_eligibility(commission.purchase_id) = 'eligible'
          )
        )
      )
    then
      raise exception 'A removed affiliate cannot be restored or edited' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.removed_at is not null then
    if new.status is distinct from 'rejected'::public.affiliate_status
      or not exists (
        select 1
        from private.affiliate_removal_audit as audit
        where audit.affiliate_id = new.user_id
          and audit.removed_by = new.removed_by
          and audit.reason = new.removal_reason
          and audit.previous_status = old.status
      )
    then
      raise exception 'Affiliate removal requires an authorized audit event' using errcode = '23514';
    end if;
  elsif new.removed_by is not null or new.removal_reason is not null then
    raise exception 'Affiliate removal fields must be set together' using errcode = '23514';
  end if;

  return new;
end;
$$;
revoke all on function private.guard_affiliate_removal() from public, anon, authenticated, service_role;

create trigger affiliates_guard_removal
before update on public.affiliates
for each row execute function private.guard_affiliate_removal();

create function public.admin_remove_affiliate(target_user_id uuid, target_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  affiliate_row public.affiliates%rowtype;
  audit_id uuid;
  clean_reason text := btrim(coalesce(target_reason, ''));
begin
  if actor_id is null or not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if target_user_id is null or char_length(clean_reason) not between 8 and 1000 then
    raise exception 'Provide an affiliate and a removal reason' using errcode = '22023';
  end if;

  select * into affiliate_row
  from public.affiliates
  where user_id = target_user_id
  for update;
  if not found then
    raise exception 'Affiliate not found' using errcode = 'P0002';
  end if;

  if affiliate_row.removed_at is not null then
    select id into audit_id
    from private.affiliate_removal_audit
    where affiliate_id = target_user_id;
    return audit_id;
  end if;

  insert into private.affiliate_removal_audit (
    affiliate_id, removed_by, previous_status, reason
  ) values (
    target_user_id, actor_id, affiliate_row.status, clean_reason
  ) returning id into audit_id;

  update public.affiliates
  set status = 'rejected',
      decided_at = coalesce(decided_at, now()),
      removed_at = now(),
      removed_by = actor_id,
      removal_reason = clean_reason
  where user_id = target_user_id;

  return audit_id;
end;
$$;
revoke all on function public.admin_remove_affiliate(uuid, text) from public, anon;
grant execute on function public.admin_remove_affiliate(uuid, text) to authenticated;

-- The atomic service RPC is the new writer. During this expand phase, retain the existing
-- service INSERT grant so older server versions continue to work; this trigger serializes each
-- legacy row with removal and permits only active approved affiliates. It does not make separate
-- legacy sale/signup inserts atomic. Migration 20261205120100 revokes the compatibility grant only
-- after every old writer is proven drained.
create function private.guard_affiliate_commission_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  affiliate_status public.affiliate_status;
  affiliate_removed_at timestamptz;
begin
  select affiliate.status, affiliate.removed_at
    into affiliate_status, affiliate_removed_at
  from public.affiliates as affiliate
  where affiliate.user_id = new.affiliate_id
  for update;

  if not found
    or affiliate_status is distinct from 'approved'::public.affiliate_status
    or affiliate_removed_at is not null
  then
    raise exception 'New commissions require an active approved affiliate'
      using errcode = '23514';
  end if;

  return new;
end;
$$;
revoke all on function private.guard_affiliate_commission_insert() from public, anon, authenticated, service_role;

create trigger commissions_guard_active_affiliate
before insert on public.commissions
for each row execute function private.guard_affiliate_commission_insert();
create function public.record_affiliate_commissions(target_affiliate_id uuid, target_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  affiliate_row public.affiliates%rowtype;
  candidate record;
  existing_row public.commissions%rowtype;
  rows_to_insert jsonb := '[]'::jsonb;
  inserted_count integer := 0;
  row_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_affiliate_id is null or target_rows is null
    or jsonb_typeof(target_rows) is distinct from 'array'
  then
    raise exception 'Invalid commission batch' using errcode = '22023';
  end if;
  row_count := jsonb_array_length(target_rows);
  if row_count > 2 then
    raise exception 'Commission batch is too large' using errcode = '22023';
  end if;
  if row_count = 0 then return 0; end if;
  if (
    select count(*) from (
      select item.kind
      from jsonb_to_recordset(target_rows) as item(kind text)
      group by item.kind
    ) as distinct_kinds
  ) <> row_count then
    raise exception 'Commission batch contains duplicate kinds' using errcode = '22023';
  end if;

  select * into affiliate_row
  from public.affiliates
  where user_id = target_affiliate_id
  for update;
  if not found then
    raise exception 'Affiliate not found' using errcode = 'P0002';
  end if;

  for candidate in
    select *
    from jsonb_to_recordset(target_rows) as item(
      kind text,
      purchase_id uuid,
      referred_user_id uuid,
      description text,
      base_cents integer,
      rate text,
      amount_cents integer,
      available_at timestamptz
    )
  loop
    if candidate.kind is null or candidate.kind not in ('sale', 'signup')
      or candidate.referred_user_id is null
      or char_length(coalesce(candidate.description, '')) not between 1 and 200
      or char_length(coalesce(candidate.rate, '')) not between 1 and 40
      or candidate.base_cents is null or candidate.base_cents < 0
      or candidate.amount_cents is null or candidate.amount_cents < 0
      or candidate.available_at is null
      or (candidate.kind = 'sale' and candidate.purchase_id is null)
    then
      raise exception 'Invalid commission row' using errcode = '22023';
    end if;

    if candidate.kind = 'sale' then
      select * into existing_row
      from public.commissions
      where kind = 'sale' and purchase_id = candidate.purchase_id;
    else
      select * into existing_row
      from public.commissions
      where kind = 'signup' and referred_user_id = candidate.referred_user_id;
    end if;

    if found then
      if candidate.kind = 'signup'
        and existing_row.purchase_id is distinct from candidate.purchase_id
      then
        -- The one-time bonus slot was already consumed by a different purchase.
        -- Later purchases may earn a sale commission even when bonus defaults changed.
        continue;
      end if;
      if existing_row.affiliate_id is distinct from target_affiliate_id
        or existing_row.kind::text is distinct from candidate.kind
        or existing_row.referred_user_id is distinct from candidate.referred_user_id
        or (candidate.kind = 'sale' and existing_row.purchase_id is distinct from candidate.purchase_id)
        or existing_row.description is distinct from candidate.description
        or existing_row.base_cents is distinct from candidate.base_cents
        or existing_row.rate is distinct from candidate.rate
        or existing_row.amount_cents is distinct from candidate.amount_cents
      then
        raise exception 'Commission replay does not match recorded history' using errcode = '23514';
      end if;
    else
      rows_to_insert := rows_to_insert || jsonb_build_array(jsonb_build_object(
        'kind', candidate.kind,
        'purchase_id', candidate.purchase_id,
        'referred_user_id', candidate.referred_user_id,
        'description', candidate.description,
        'base_cents', candidate.base_cents,
        'rate', candidate.rate,
        'amount_cents', candidate.amount_cents,
        'available_at', candidate.available_at
      ));
    end if;
  end loop;

  if jsonb_array_length(rows_to_insert) = 0 then return 0; end if;
  if affiliate_row.status is distinct from 'approved'::public.affiliate_status
    or affiliate_row.removed_at is not null
  then
    raise exception 'New commissions are not allowed for this affiliate' using errcode = '23514';
  end if;

  insert into public.commissions (
    affiliate_id, kind, purchase_id, referred_user_id, description,
    base_cents, rate, amount_cents, available_at
  )
  select target_affiliate_id, item.kind::public.commission_kind, item.purchase_id,
    item.referred_user_id, item.description, item.base_cents, item.rate,
    item.amount_cents, item.available_at
  from jsonb_to_recordset(rows_to_insert) as item(
    kind text,
    purchase_id uuid,
    referred_user_id uuid,
    description text,
    base_cents integer,
    rate text,
    amount_cents integer,
    available_at timestamptz
  );
  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;
revoke all on function public.record_affiliate_commissions(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_affiliate_commissions(uuid, jsonb) to service_role;
-- Keep the baseline service_role INSERT grant until migration 20261205120100 contracts old writers.
