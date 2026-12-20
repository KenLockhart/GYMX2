-- Existing-account no-card recovery and Stripe schedule-operation durability.
-- Checkout/session authenticity is verified by the server lifecycle layer before these
-- service-only state transitions are called.

create function public.service_prepare_free_invite_existing_setup(
  target_invite_id uuid,
  target_user_id uuid,
  target_expired_session_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  redemption_row public.free_invite_redemptions%rowtype;
  user_email text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  select * into invite_row from public.free_invites i
  where i.id = target_invite_id for update;
  if not found or invite_row.redeemed_by is distinct from target_user_id
     or invite_row.grant_kind <> 'existing' or invite_row.status <> 'accepted'
     or invite_row.is_lifetime then
    return null;
  end if;
  select lower(u.email) into user_email from auth.users u where u.id = target_user_id;
  if user_email is null or user_email <> invite_row.email_normalized
     or exists (select 1 from public.free_invite_account_closures c
       where c.user_id = target_user_id and c.status <> 'reopened') then
    return null;
  end if;
  select * into redemption_row from public.free_invite_redemptions r
  where r.invite_id = target_invite_id and r.auth_user_id = target_user_id
  order by r.created_at desc limit 1 for update;
  if found then
    if redemption_row.state not in ('reserved', 'payment_ready') then return null; end if;
    if target_expired_session_id is not null then
      if redemption_row.state <> 'reserved'
         or redemption_row.setup_session_id is distinct from target_expired_session_id then
        return null;
      end if;
      update public.free_invite_redemptions set
        setup_session_id = null, setup_session_expires_at = null,
        setup_attempt_generation = setup_attempt_generation + 1, updated_at = now()
      where id = redemption_row.id returning * into redemption_row;
    elsif redemption_row.setup_session_id is not null
       and redemption_row.setup_session_expires_at <= now() then
      update public.free_invite_redemptions set
        setup_session_id = null, setup_session_expires_at = null,
        setup_attempt_generation = setup_attempt_generation + 1, updated_at = now()
      where id = redemption_row.id returning * into redemption_row;
    end if;
  else
    insert into public.free_invite_redemptions(
      invite_id, email_normalized, role, duration_months, is_lifetime,
      code_generation, state, auth_user_id, stripe_customer_id
    ) values (
      invite_row.id, invite_row.email_normalized, invite_row.role, invite_row.duration_months,
      false, invite_row.code_generation, 'reserved', target_user_id, invite_row.stripe_customer_id
    ) returning * into redemption_row;
  end if;
  return jsonb_build_object(
    'redemption_id', redemption_row.id, 'invite_id', invite_row.id,
    'auth_user_id', target_user_id, 'email', invite_row.email,
    'role', invite_row.role, 'duration_months', invite_row.duration_months,
    'is_lifetime', invite_row.is_lifetime, 'state', redemption_row.state,
    'setup_session_id', redemption_row.setup_session_id,
    'setup_session_expires_at', redemption_row.setup_session_expires_at,
    'setup_attempt_generation', redemption_row.setup_attempt_generation,
    'stripe_customer_id', redemption_row.stripe_customer_id,
    'payment_method_id', redemption_row.payment_method_id,
    'price_id', invite_row.stripe_price_id, 'coupon_id', invite_row.stripe_coupon_id,
    'monthly_price_cents', invite_row.monthly_price_cents
  );
end;
$$;
revoke all on function public.service_prepare_free_invite_existing_setup(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.service_prepare_free_invite_existing_setup(uuid, uuid, text) to service_role;

create function public.service_confirm_free_invite_existing_setup_consent(
  target_invite_id uuid, target_user_id uuid, target_redemption_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  update public.free_invite_redemptions r set billing_consent_at = coalesce(r.billing_consent_at, now())
  from public.free_invites i
  where r.id = target_redemption_id and r.invite_id = target_invite_id
    and r.auth_user_id = target_user_id and r.state = 'reserved'
    and i.id = r.invite_id and i.redeemed_by = target_user_id
    and i.grant_kind = 'existing' and i.status = 'accepted' and not i.is_lifetime;
  return found;
end;
$$;
revoke all on function public.service_confirm_free_invite_existing_setup_consent(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_confirm_free_invite_existing_setup_consent(uuid, uuid, uuid) to service_role;

create function public.service_attach_free_invite_existing_setup_session(
  target_invite_id uuid, target_user_id uuid, target_redemption_id uuid,
  target_session_id text, target_expires_at timestamptz, target_customer_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_session_id is null or target_session_id !~ '^cs_[A-Za-z0-9_]+$'
     or target_expires_at is null or target_expires_at <= now() then
    raise exception 'Invalid existing invite setup session' using errcode = '22023';
  end if;
  update public.free_invite_redemptions r set
    setup_session_id = target_session_id,
    setup_session_expires_at = target_expires_at,
    stripe_customer_id = coalesce(r.stripe_customer_id, target_customer_id), updated_at = now()
  from public.free_invites i
  where r.id = target_redemption_id and r.invite_id = target_invite_id
    and r.auth_user_id = target_user_id and r.state = 'reserved'
    and r.billing_consent_at is not null
    and (r.setup_session_id is null or r.setup_session_id = target_session_id)
    and (r.stripe_customer_id is null or target_customer_id is null
      or r.stripe_customer_id = target_customer_id)
    and i.id = r.invite_id and i.redeemed_by = target_user_id
    and i.grant_kind = 'existing' and i.status = 'accepted' and not i.is_lifetime;
  return found;
end;
$$;
revoke all on function public.service_attach_free_invite_existing_setup_session(uuid, uuid, uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.service_attach_free_invite_existing_setup_session(uuid, uuid, uuid, text, timestamptz, text) to service_role;

create function public.service_get_free_invite_existing_setup(target_invite_id uuid, target_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'redemption_id', r.id, 'invite_id', i.id, 'auth_user_id', r.auth_user_id,
      'email', i.email, 'role', r.role, 'duration_months', r.duration_months,
      'is_lifetime', r.is_lifetime, 'state', r.state,
      'setup_session_id', r.setup_session_id, 'setup_session_expires_at', r.setup_session_expires_at,
      'setup_attempt_generation', r.setup_attempt_generation,
      'stripe_customer_id', r.stripe_customer_id, 'payment_method_id', r.payment_method_id,
      'price_id', i.stripe_price_id, 'coupon_id', i.stripe_coupon_id,
      'monthly_price_cents', i.monthly_price_cents
    )
    from public.free_invites i join public.free_invite_redemptions r on r.invite_id = i.id
    where i.id = target_invite_id and i.redeemed_by = target_user_id
      and i.grant_kind = 'existing' and i.status = 'accepted' and not i.is_lifetime
      and r.auth_user_id = target_user_id and r.state in ('reserved', 'payment_ready')
  );
end;
$$;
revoke all on function public.service_get_free_invite_existing_setup(uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_get_free_invite_existing_setup(uuid, uuid) to service_role;

create function public.service_mark_free_invite_existing_payment_ready(
  target_invite_id uuid, target_user_id uuid, target_redemption_id uuid,
  target_payment_method_id text, target_customer_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_payment_method_id is null or target_payment_method_id !~ '^pm_[A-Za-z0-9]+$'
     or target_customer_id is null or target_customer_id !~ '^cus_[A-Za-z0-9]+$' then
    raise exception 'Invalid existing invite payment method' using errcode = '22023';
  end if;
  update public.free_invite_redemptions r set
    state = 'payment_ready', payment_method_id = target_payment_method_id,
    stripe_customer_id = target_customer_id, failure_code = null, updated_at = now()
  from public.free_invites i
  where r.id = target_redemption_id and r.invite_id = target_invite_id
    and r.auth_user_id = target_user_id and r.state = 'reserved'
    and r.billing_consent_at is not null and r.setup_session_id is not null
    and (r.stripe_customer_id is null or r.stripe_customer_id = target_customer_id)
    and i.id = r.invite_id and i.redeemed_by = target_user_id
    and i.grant_kind = 'existing' and i.status = 'accepted' and not i.is_lifetime;
  return found;
end;
$$;
revoke all on function public.service_mark_free_invite_existing_payment_ready(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.service_mark_free_invite_existing_payment_ready(uuid, uuid, uuid, text, text) to service_role;

create function public.service_get_pending_free_invite_existing(target_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'invite_id', i.id, 'auth_user_id', i.redeemed_by, 'email', i.email,
      'role', i.role, 'duration_months', i.duration_months, 'is_lifetime', i.is_lifetime,
      'state', coalesce(r.state, 'reserved'), 'redemption_id', r.id,
      'setup_session_id', r.setup_session_id, 'setup_session_expires_at', r.setup_session_expires_at,
      'setup_attempt_generation', coalesce(r.setup_attempt_generation, 1),
      'stripe_customer_id', coalesce(r.stripe_customer_id, i.stripe_customer_id),
      'payment_method_id', r.payment_method_id, 'price_id', i.stripe_price_id,
      'coupon_id', i.stripe_coupon_id, 'monthly_price_cents', i.monthly_price_cents
    )
    from public.free_invites i
    left join lateral (
      select fr.* from public.free_invite_redemptions fr
      where fr.invite_id = i.id and fr.auth_user_id = target_user_id
      order by fr.created_at desc limit 1
    ) r on true
    where i.redeemed_by = target_user_id and i.grant_kind = 'existing'
      and i.status = 'accepted' and not i.is_lifetime
      and not exists (select 1 from public.free_invite_account_closures c
        where c.user_id = target_user_id and c.status <> 'reopened')
    order by i.created_at desc limit 1
  );
end;
$$;
revoke all on function public.service_get_pending_free_invite_existing(uuid) from public, anon, authenticated;
grant execute on function public.service_get_pending_free_invite_existing(uuid) to service_role;

create function public.service_list_pending_free_invite_existing_setups(target_limit integer default 50)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return query
  select jsonb_build_object(
    'invite_id', i.id, 'auth_user_id', i.redeemed_by, 'redemption_id', r.id,
    'email', i.email, 'role', i.role, 'duration_months', i.duration_months,
    'is_lifetime', i.is_lifetime, 'state', r.state,
    'setup_session_id', r.setup_session_id, 'stripe_customer_id', r.stripe_customer_id,
    'payment_method_id', r.payment_method_id, 'price_id', i.stripe_price_id,
    'coupon_id', i.stripe_coupon_id, 'monthly_price_cents', i.monthly_price_cents
  )
  from public.free_invite_redemptions r
  join public.free_invites i on i.id = r.invite_id
  where i.grant_kind = 'existing' and i.status = 'accepted' and not i.is_lifetime
    and r.state = 'payment_ready' and r.payment_method_id is not null
    and r.stripe_customer_id is not null and i.redeemed_by = r.auth_user_id
    and not exists (select 1 from public.free_invite_account_closures c
      where c.user_id = r.auth_user_id and c.status <> 'reopened')
  order by r.updated_at
  limit greatest(1, least(coalesce(target_limit, 50), 100));
end;
$$;
revoke all on function public.service_list_pending_free_invite_existing_setups(integer) from public, anon, authenticated;
grant execute on function public.service_list_pending_free_invite_existing_setups(integer) to service_role;

create function public.service_reserve_free_invite_schedule_operation(target_invite_id uuid, target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  select * into invite_row from public.free_invites i
  where i.id = target_invite_id and i.redeemed_by = target_user_id
    and i.status in ('accepted', 'active_comp') and not i.is_lifetime
  for update;
  if not found then return null; end if;
  update public.free_invites set
    stripe_schedule_operation_key = coalesce(stripe_schedule_operation_key,
      'gymx2-free-invite-schedule:' || target_invite_id::text),
    stripe_schedule_operation_started_at = coalesce(stripe_schedule_operation_started_at, now())
  where id = target_invite_id
  returning * into invite_row;
  return jsonb_build_object(
    'invite_id', invite_row.id, 'user_id', target_user_id,
    'operation_key', invite_row.stripe_schedule_operation_key,
    'operation_started_at', invite_row.stripe_schedule_operation_started_at,
    'schedule_id', invite_row.stripe_schedule_id
  );
end;
$$;
revoke all on function public.service_reserve_free_invite_schedule_operation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_reserve_free_invite_schedule_operation(uuid, uuid) to service_role;

create function public.service_attach_free_invite_schedule_operation(
  target_invite_id uuid, target_user_id uuid, target_operation_key text, target_schedule_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_schedule_id is null or char_length(target_schedule_id) not between 8 and 255 then
    raise exception 'Invalid Stripe schedule ID' using errcode = '22023';
  end if;
  update public.free_invites set stripe_schedule_id = target_schedule_id
  where id = target_invite_id and redeemed_by = target_user_id
    and status in ('accepted', 'active_comp') and not is_lifetime
    and stripe_schedule_operation_key = target_operation_key
    and (stripe_schedule_id is null or stripe_schedule_id = target_schedule_id);
  return found;
end;
$$;
revoke all on function public.service_attach_free_invite_schedule_operation(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.service_attach_free_invite_schedule_operation(uuid, uuid, text, text) to service_role;

create function public.service_reserve_free_invite_lifetime_early_end_schedule(
  target_invite_id uuid,
  target_user_id uuid,
  target_early_end_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  manual_attention boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_early_end_at is null then
    raise exception 'Invalid Lifetime early-end boundary' using errcode = '22023';
  end if;
  select * into invite_row from public.free_invites i
  where i.id = target_invite_id and i.redeemed_by = target_user_id
    and i.status = 'active_comp' and i.comp_is_lifetime
    and i.user_cancel_requested_at is null
    and i.early_end_requested_at is not null
    and i.early_end_notice_sent_at is not null
    and i.early_end_notice_end_at = target_early_end_at
    and (i.early_end_at is null or i.early_end_at = target_early_end_at)
  for update;
  if not found then return null; end if;

  if invite_row.early_end_schedule_id is not null then
    return jsonb_build_object(
      'invite_id', invite_row.id, 'user_id', target_user_id,
      'operation_key', invite_row.early_end_schedule_operation_key,
      'operation_started_at', invite_row.early_end_schedule_operation_started_at,
      'schedule_id', invite_row.early_end_schedule_id,
      'operation_schedule_id', invite_row.early_end_schedule_operation_schedule_id,
      'manual_attention', false
    );
  end if;

  if invite_row.early_end_schedule_operation_key is null then
    update public.free_invites set
      early_end_schedule_operation_key = 'gymx2-free-invite-lifetime-early-end:' || target_invite_id::text,
      early_end_schedule_operation_started_at = now()
    where id = target_invite_id
    returning * into invite_row;
  end if;

  manual_attention := invite_row.early_end_schedule_operation_schedule_id is null
    and invite_row.early_end_schedule_operation_started_at <= now() - interval '24 hours';
  return jsonb_build_object(
    'invite_id', invite_row.id, 'user_id', target_user_id,
    'operation_key', invite_row.early_end_schedule_operation_key,
    'operation_started_at', invite_row.early_end_schedule_operation_started_at,
    'schedule_id', coalesce(invite_row.early_end_schedule_operation_schedule_id,
      invite_row.early_end_schedule_id),
    'operation_schedule_id', invite_row.early_end_schedule_operation_schedule_id,
    'manual_attention', manual_attention
  );
end;
$$;
revoke all on function public.service_reserve_free_invite_lifetime_early_end_schedule(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.service_reserve_free_invite_lifetime_early_end_schedule(uuid, uuid, timestamptz) to service_role;

create function public.service_attach_free_invite_lifetime_early_end_schedule(
  target_invite_id uuid,
  target_user_id uuid,
  target_early_end_at timestamptz,
  target_operation_key text,
  target_schedule_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  if target_early_end_at is null or target_operation_key is null
     or target_schedule_id is null or char_length(target_schedule_id) not between 8 and 255 then
    raise exception 'Invalid Lifetime early-end schedule identity' using errcode = '22023';
  end if;
  update public.free_invites set early_end_schedule_operation_schedule_id = target_schedule_id
  where id = target_invite_id and redeemed_by = target_user_id
    and status = 'active_comp' and comp_is_lifetime
    and user_cancel_requested_at is null
    and early_end_requested_at is not null and early_end_notice_sent_at is not null
    and early_end_notice_end_at = target_early_end_at
    and (early_end_at is null or early_end_at = target_early_end_at)
    and early_end_schedule_operation_key = target_operation_key
    and early_end_schedule_operation_started_at is not null
    and (early_end_schedule_operation_schedule_id is null
      or early_end_schedule_operation_schedule_id = target_schedule_id)
    and (early_end_schedule_id is null or early_end_schedule_id = target_schedule_id);
  return found;
end;
$$;
revoke all on function public.service_attach_free_invite_lifetime_early_end_schedule(uuid, uuid, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.service_attach_free_invite_lifetime_early_end_schedule(uuid, uuid, timestamptz, text, text) to service_role;
