begin;

-- Reject finite-comp early-end requests until the comp phase has actually started.
-- Existing-account Stripe schedules may have a paid current phase before a future comp phase.
create or replace function public.admin_schedule_free_invite_early_end(target_invite_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  invite_row public.free_invites%rowtype;
  notice_end timestamptz;
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select * into invite_row from public.free_invites where id = target_invite_id for update;
  if not found then raise exception 'Invite not found' using errcode = 'P0002'; end if;
  if invite_row.is_lifetime and not private.is_site_owner() then
    raise exception 'Only the GYMX2 site owner can end a Lifetime comp early' using errcode = '42501';
  end if;
  if invite_row.status <> 'active_comp' then
    raise exception 'Only an active comp can be ended early' using errcode = 'P0001';
  end if;
  if invite_row.user_cancel_requested_at is not null then
    raise exception 'The account holder has already scheduled cancellation' using errcode = 'P0001';
  end if;
  if not invite_row.is_lifetime and invite_row.comp_ends_at <= now() + interval '7 days' then
    raise exception 'The finite comp is already within its seven-day end window' using errcode = 'P0001';
  end if;
  if not invite_row.is_lifetime
     and (invite_row.comp_started_at is null or invite_row.comp_started_at > now()) then
    raise exception 'The finite comp period has not started yet' using errcode = 'P0001';
  end if;
  if invite_row.early_end_requested_at is not null then
    return private.free_invite_admin_projection(target_invite_id);
  end if;
  notice_end := to_timestamp(ceil(extract(epoch from now() + interval '7 days'))::double precision);
  update public.free_invites set
    early_end_requested_at = now(),
    early_end_notice_end_at = notice_end
  where id = target_invite_id;
  insert into public.free_invite_outbox(invite_id, kind, payload, available_at)
  values (target_invite_id, 'early_ending', jsonb_build_object(
    'role', invite_row.role, 'duration_months', invite_row.duration_months,
    'is_lifetime', invite_row.is_lifetime,
    'monthly_price_cents', coalesce(invite_row.monthly_price_cents, invite_row.comp_monthly_value_cents),
    'notice_end_at', notice_end
  ), now());
  insert into public.free_invite_audit_events(invite_id, actor_id, action, target_user_id)
  values (target_invite_id, actor, 'end_early', invite_row.redeemed_by);
  return private.free_invite_admin_projection(target_invite_id);
end;
$$;

commit;