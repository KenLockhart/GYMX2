alter table public.nutrition_journal_preferences
  add column daily_reminder_enabled boolean not null default false;

-- Preserve all existing reminder kinds while adding the journal email.
alter table public.reminder_log
  drop constraint reminder_log_kind_check,
  add constraint reminder_log_kind_check
    check (kind in ('session', 'task', 'streak', 'weekly', 'program', 'checkin', 'nutrition_journal'));

create function public.set_nutrition_journal_daily_reminder(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  caller_role public.user_role;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'Invalid journal reminder preference' using errcode = '22023';
  end if;

  select role into caller_role from public.profiles where id = caller;
  if caller_role is distinct from 'member'::public.user_role then
    raise exception 'Member account required' using errcode = '42501';
  end if;

  -- Updating only this column preserves any existing calorie visibility choice.
  insert into public.nutrition_journal_preferences(owner_id, daily_reminder_enabled)
  values (caller, p_enabled)
  on conflict (owner_id) do update
    set daily_reminder_enabled = excluded.daily_reminder_enabled,
        updated_at = clock_timestamp();

  return p_enabled;
end;
$$;

revoke all on function public.set_nutrition_journal_daily_reminder(boolean)
  from public, anon, authenticated;
grant execute on function public.set_nutrition_journal_daily_reminder(boolean)
  to authenticated;

create function public.claim_nutrition_journal_reminder(p_user_id uuid, p_day date)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed boolean := false;
begin
  if p_user_id is null or p_day is null then
    return false;
  end if;

  insert into public.reminder_log(user_id, kind, ref)
  select p_user_id, 'nutrition_journal', p_day::text
  where exists (
    select 1
    from public.nutrition_journal_preferences as preference
    join public.profiles as profile on profile.id = preference.owner_id
    where preference.owner_id = p_user_id
      and preference.daily_reminder_enabled
      and profile.role = 'member'::public.user_role
      and profile.email_updates is distinct from false
  )
  and exists (
    select 1 from auth.users as account
    where account.id = p_user_id and account.email is not null
  )
  and (
    exists (
      select 1 from public.platform_memberships as membership
      where membership.member_id = p_user_id
        and membership.status = 'active'
        and membership.current_period_end > statement_timestamp()
    )
    or exists (
      select 1 from public.platform_test_entitlements as entitlement
      where entitlement.member_id = p_user_id
        and entitlement.revoked_at is null
    )
  )
  and not exists (
    select 1 from public.platform_membership_deletion_locks as deletion_lock
    where deletion_lock.member_id = p_user_id
  )
  and not exists (
    select 1 from public.nutrition_journal_days as journal_day
    where journal_day.owner_id = p_user_id
      and journal_day.entry_date = p_day
      and journal_day.entry_count > 0
  )
  on conflict (user_id, kind, ref) do nothing
  returning true into claimed;

  return coalesce(claimed, false);
end;
$$;

revoke all on function public.claim_nutrition_journal_reminder(uuid, date)
  from public, anon, authenticated;
grant execute on function public.claim_nutrition_journal_reminder(uuid, date)
  to service_role;