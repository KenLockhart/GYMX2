-- Affiliate payouts claim their commissions before any money moves.
--
-- Before this, the Admin action summed the ready commissions, sent a Stripe transfer, and only
-- then marked the commissions paid with an update whose filter put every commission id in the
-- request URL. With a few hundred commissions that update could fail on URL length after the
-- money was sent, leaving the rows pending so the next click paid them again.
--
-- Now a payout is an attempt:
--   1. admin_claim_affiliate_payout: the ready commissions are claimed for one attempt before
--      Stripe is called. A commission belongs to one attempt at most, and an affiliate has at
--      most one open attempt; a second click gets the open attempt back instead of a new one.
--   2. The app sends one transfer per attempt, keyed by the attempt (idempotency key and
--      transfer_group), for the attempt's stored amount.
--   3. admin_record_affiliate_payout_transfer stores the transfer id on the attempt as soon as
--      Stripe answers, in its own transaction.
--   4. admin_complete_affiliate_payout writes the payout row and marks the claimed commissions
--      paid. Commissions voided or refunded while the transfer was in flight are left as they
--      are and listed on the attempt for review; they stay claimed, so they are never paid again.
--   5. admin_release_affiliate_payout gives the commissions back only while no transfer id is
--      stored. The app calls it only when Stripe definitely refused the transfer.
-- Every id travels in the request body. The functions check for an Admin themselves.
--
-- Commission rows, their status values and their guard trigger are unchanged: the guard already
-- allows pending -> paid with a payout id, which is the only change completion makes.

begin;

create table private.affiliate_payout_attempts (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliates (user_id) on delete cascade,
  amount_cents integer not null check (amount_cents > 0),
  commission_count integer not null check (commission_count > 0),
  status text not null default 'processing'
    check (status in ('processing', 'paid', 'released')),
  stripe_transfer_id text unique check (stripe_transfer_id ~ '^tr_[A-Za-z0-9_]{6,250}$'),
  payout_id uuid unique references public.affiliate_payouts (id) on delete set null,
  -- Claimed commissions that were no longer payable when the payout was recorded.
  exception_commission_ids uuid[] not null default '{}',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check (status <> 'paid' or (stripe_transfer_id is not null and finished_at is not null)),
  check (status <> 'released' or (stripe_transfer_id is null and finished_at is not null))
);
-- One open attempt per affiliate: concurrent clicks resume it instead of starting another.
create unique index affiliate_payout_attempts_one_open
  on private.affiliate_payout_attempts (affiliate_id) where status = 'processing';

create table private.affiliate_payout_claims (
  -- The primary key makes a claim exclusive: a commission belongs to one attempt at most.
  commission_id uuid primary key references public.commissions (id) on delete cascade,
  attempt_id uuid not null references private.affiliate_payout_attempts (id) on delete cascade
);
create index affiliate_payout_claims_attempt_idx on private.affiliate_payout_claims (attempt_id);

revoke all on private.affiliate_payout_attempts, private.affiliate_payout_claims
  from public, anon, authenticated, service_role;

-- What the app needs to know about one attempt.
create function private.affiliate_payout_attempt_json(attempt private.affiliate_payout_attempts)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'attempt_id', attempt.id,
    'affiliate_id', attempt.affiliate_id,
    'amount_cents', attempt.amount_cents,
    'commission_count', attempt.commission_count,
    'status', attempt.status,
    'stripe_transfer_id', attempt.stripe_transfer_id,
    'payout_id', attempt.payout_id,
    'exception_count', coalesce(cardinality(attempt.exception_commission_ids), 0)
  );
$$;
revoke all on function private.affiliate_payout_attempt_json(private.affiliate_payout_attempts)
  from public, anon, authenticated, service_role;

-- Claim the given ready commissions for a new attempt, or return the affiliate's open attempt.
create function public.admin_claim_affiliate_payout(
  target_affiliate_id uuid,
  target_commission_ids uuid[]
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  open_attempt private.affiliate_payout_attempts%rowtype;
  new_attempt private.affiliate_payout_attempts%rowtype;
  requested integer := coalesce(cardinality(target_commission_ids), 0);
  matched integer;
  total bigint;
  minimum integer;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if target_affiliate_id is null or requested > 50000 then
    raise exception 'Choose an affiliate and at most 50,000 commissions' using errcode = '22023';
  end if;
  if requested <> (
    select count(distinct ids.id) from unnest(coalesce(target_commission_ids, '{}')) as ids(id)
    where ids.id is not null
  ) then
    raise exception 'Commission ids must be distinct' using errcode = '22023';
  end if;

  -- Serialize payouts for this affiliate.
  perform 1 from public.affiliates a where a.user_id = target_affiliate_id for update;
  if not found then
    raise exception 'Affiliate not found' using errcode = '22023';
  end if;

  select * into open_attempt
  from private.affiliate_payout_attempts t
  where t.affiliate_id = target_affiliate_id and t.status = 'processing';
  if found then
    return private.affiliate_payout_attempt_json(open_attempt) || jsonb_build_object('resumed', true);
  end if;

  if requested = 0 then
    raise exception 'There are no eligible commissions ready to pay'
      using errcode = 'P0001', hint = 'nothing_ready';
  end if;

  perform 1 from public.commissions c
  where c.id = any(target_commission_ids)
  order by c.id
  for update;

  select count(*), coalesce(sum(c.amount_cents), 0) into matched, total
  from public.commissions c
  where c.id = any(target_commission_ids)
    and c.affiliate_id = target_affiliate_id
    and c.status = 'pending'
    and c.payout_id is null
    and c.available_at <= now()
    and private.affiliate_purchase_eligibility(c.purchase_id) = 'eligible'
    and not exists (
      select 1 from private.affiliate_payout_claims claim where claim.commission_id = c.id
    );
  if matched <> requested then
    raise exception 'Ready commissions changed while they were checked. Try again'
      using errcode = '40001', hint = 'changed';
  end if;
  if total <= 0 then
    raise exception 'There are no eligible commissions ready to pay'
      using errcode = 'P0001', hint = 'nothing_ready';
  end if;
  select s.min_payout_cents into minimum from public.affiliate_settings s where s.id;
  if total < coalesce(minimum, 0) or total > 2147483647 then
    raise exception 'The ready total is below the payout minimum'
      using errcode = 'P0001', hint = 'below_minimum';
  end if;

  insert into private.affiliate_payout_attempts (affiliate_id, amount_cents, commission_count, created_by)
  values (target_affiliate_id, total::integer, requested, caller)
  returning * into new_attempt;
  insert into private.affiliate_payout_claims (commission_id, attempt_id)
  select ids.id, new_attempt.id from unnest(target_commission_ids) as ids(id);

  return private.affiliate_payout_attempt_json(new_attempt) || jsonb_build_object('resumed', false);
end;
$$;

-- Store the transfer id Stripe returned, before anything else can fail.
create function public.admin_record_affiliate_payout_transfer(
  target_attempt_id uuid,
  target_transfer_id text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  attempt private.affiliate_payout_attempts%rowtype;
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if target_attempt_id is null or target_transfer_id is null
     or target_transfer_id !~ '^tr_[A-Za-z0-9_]{6,250}$' then
    raise exception 'Choose a payout attempt and a Stripe transfer id' using errcode = '22023';
  end if;
  select * into attempt from private.affiliate_payout_attempts t
  where t.id = target_attempt_id for update;
  if not found then
    raise exception 'Payout attempt not found' using errcode = '22023';
  end if;
  if attempt.stripe_transfer_id is not null then
    if attempt.stripe_transfer_id = target_transfer_id then
      return private.affiliate_payout_attempt_json(attempt);
    end if;
    raise exception 'This payout attempt already has a different transfer' using errcode = '23514';
  end if;
  if attempt.status <> 'processing' then
    raise exception 'This payout attempt is no longer open' using errcode = '23514';
  end if;
  update private.affiliate_payout_attempts t
  set stripe_transfer_id = target_transfer_id
  where t.id = target_attempt_id
  returning * into attempt;
  return private.affiliate_payout_attempt_json(attempt);
end;
$$;

-- Write the payout row and mark the claimed commissions paid. Needs a recorded transfer.
create function public.admin_complete_affiliate_payout(target_attempt_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  attempt private.affiliate_payout_attempts%rowtype;
  new_payout_id uuid;
  exceptions uuid[];
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select * into attempt from private.affiliate_payout_attempts t
  where t.id = target_attempt_id for update;
  if not found then
    raise exception 'Payout attempt not found' using errcode = '22023';
  end if;
  if attempt.status = 'paid' then
    return private.affiliate_payout_attempt_json(attempt);
  end if;
  if attempt.status <> 'processing' or attempt.stripe_transfer_id is null then
    raise exception 'Record the Stripe transfer before completing this payout' using errcode = '23514';
  end if;

  insert into public.affiliate_payouts (affiliate_id, amount_cents, stripe_transfer_id, paid_by)
  values (attempt.affiliate_id, attempt.amount_cents, attempt.stripe_transfer_id, caller)
  returning id into new_payout_id;

  perform 1 from public.commissions c
  join private.affiliate_payout_claims claim on claim.commission_id = c.id
  where claim.attempt_id = attempt.id
  order by c.id
  for update of c;

  update public.commissions c
  set status = 'paid', payout_id = new_payout_id
  from private.affiliate_payout_claims claim
  where claim.commission_id = c.id
    and claim.attempt_id = attempt.id
    and c.status = 'pending'
    and c.payout_id is null
    and private.affiliate_purchase_eligibility(c.purchase_id) = 'eligible';

  select coalesce(array_agg(claim.commission_id order by claim.commission_id), '{}') into exceptions
  from private.affiliate_payout_claims claim
  join public.commissions c on c.id = claim.commission_id
  where claim.attempt_id = attempt.id
    and c.payout_id is distinct from new_payout_id;

  update private.affiliate_payout_attempts t
  set status = 'paid', payout_id = new_payout_id, exception_commission_ids = exceptions,
      finished_at = now()
  where t.id = attempt.id
  returning * into attempt;
  return private.affiliate_payout_attempt_json(attempt);
end;
$$;

-- Give the commissions back after Stripe refused the transfer. Never once a transfer is stored.
create function public.admin_release_affiliate_payout(target_attempt_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  attempt private.affiliate_payout_attempts%rowtype;
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select * into attempt from private.affiliate_payout_attempts t
  where t.id = target_attempt_id for update;
  if not found then
    raise exception 'Payout attempt not found' using errcode = '22023';
  end if;
  if attempt.status = 'released' then
    return private.affiliate_payout_attempt_json(attempt);
  end if;
  if attempt.status <> 'processing' or attempt.stripe_transfer_id is not null then
    raise exception 'A payout with a Stripe transfer cannot be released' using errcode = '23514';
  end if;
  delete from private.affiliate_payout_claims claim where claim.attempt_id = attempt.id;
  update private.affiliate_payout_attempts t
  set status = 'released', finished_at = now()
  where t.id = attempt.id
  returning * into attempt;
  return private.affiliate_payout_attempt_json(attempt);
end;
$$;

revoke all on function
  public.admin_claim_affiliate_payout(uuid, uuid[]),
  public.admin_record_affiliate_payout_transfer(uuid, text),
  public.admin_complete_affiliate_payout(uuid),
  public.admin_release_affiliate_payout(uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.admin_claim_affiliate_payout(uuid, uuid[]),
  public.admin_record_affiliate_payout_transfer(uuid, text),
  public.admin_complete_affiliate_payout(uuid),
  public.admin_release_affiliate_payout(uuid)
to authenticated;

commit;
