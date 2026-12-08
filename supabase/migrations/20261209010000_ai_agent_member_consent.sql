-- Phase 4 (partial): member opt-in for a Nutritionist's AI agent, and the server-side gate
-- every member-data tool must pass.
--
-- This migration reads no intake data and adds no connector tool. list_my_members,
-- get_member_context and the member allergy checks are on hold: today only trainer-capable
-- coaches with a booking-based grant can read a member's intake
-- (private.has_intake_coach_access), so whether a member's AI opt-in alone should let a
-- Nutritionist's agent read intake answers is a product decision this phase does not make.

-- A member turns AI access on or off for one Nutritionist they are connected to.
-- Default off; turning it off always works and takes effect on the next agent call.
create function public.set_my_ai_agent_consent(p_coach_id uuid, p_allow boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_coach_id is null or p_allow is null then
    raise exception 'Choose a Nutritionist and on or off' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.coach_members cm
    where cm.coach_id = p_coach_id and cm.member_id = caller
  ) then
    raise exception 'You are not connected to this Nutritionist' using errcode = '42501';
  end if;

  if p_allow then
    if not (select private.has_professional_capability(p_coach_id, 'nutrition_education')) then
      raise exception 'Only approved GYMX2 Nutritionists can use AI agents' using errcode = '42501';
    end if;
    insert into public.member_ai_agent_consents as c (
      coach_id, member_id, allow_ai_agent_access, consent_version, consented_at, revoked_at
    ) values (p_coach_id, caller, true, 1, now(), null)
    on conflict (coach_id, member_id) do update
      set allow_ai_agent_access = true, consent_version = 1, consented_at = now(),
          revoked_at = null, updated_at = now();
  else
    update public.member_ai_agent_consents c
    set allow_ai_agent_access = false,
        revoked_at = case when c.consented_at is null then null else now() end,
        updated_at = now()
    where c.coach_id = p_coach_id and c.member_id = caller and c.allow_ai_agent_access;
  end if;
  return p_allow;
end;
$$;

-- The caller's connected Nutritionists and whether each may use AI access.
create function public.list_my_ai_agent_consents()
returns table (
  coach_id uuid,
  coach_display_name text,
  allow_ai_agent_access boolean,
  consented_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select cm.coach_id, p.display_name,
    coalesce(c.allow_ai_agent_access and c.revoked_at is null, false),
    case when c.allow_ai_agent_access and c.revoked_at is null then c.consented_at end
  from public.coach_members cm
  join public.profiles p on p.id = cm.coach_id
  left join public.member_ai_agent_consents c
    on c.coach_id = cm.coach_id and c.member_id = cm.member_id
  where cm.member_id = (select auth.uid())
    and (select private.has_professional_capability(cm.coach_id, 'nutrition_education'))
  order by p.display_name, cm.coach_id;
$$;

-- Admin switch for member data, separate from the connector switch. Default off.
create function public.admin_set_ai_agent_member_data_enabled(p_enabled boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'Choose on or off' using errcode = '22023';
  end if;
  update public.ai_agent_connector_controls
  set member_data_enabled = p_enabled, updated_at = now()
  where singleton;
  return p_enabled;
end;
$$;

-- The gate for every member-data tool. Returns null when allowed, otherwise a denial code.
-- All three must hold on every call: the member-data switch is on (a missing row means
-- off), the coach_members link exists, and the member's consent allows AI access and is
-- not revoked. Key, connector switch and Nutritionist approval are checked earlier by
-- private.ai_agent_begin_call.
create function private.ai_agent_member_access_denial(p_coach_id uuid, p_member_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not coalesce((select c.member_data_enabled from public.ai_agent_connector_controls c
      where c.singleton), false) then 'member_data_disabled'
    when p_coach_id is null or p_member_id is null or not exists (
      select 1 from public.coach_members cm
      where cm.coach_id = p_coach_id and cm.member_id = p_member_id) then 'member_not_connected'
    when not exists (
      select 1 from public.member_ai_agent_consents c
      where c.coach_id = p_coach_id and c.member_id = p_member_id
        and c.allow_ai_agent_access and c.revoked_at is null) then 'member_not_opted_in'
    else null
  end;
$$;

revoke all on function
  public.set_my_ai_agent_consent(uuid, boolean),
  public.list_my_ai_agent_consents(),
  public.admin_set_ai_agent_member_data_enabled(boolean),
  private.ai_agent_member_access_denial(uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.set_my_ai_agent_consent(uuid, boolean),
  public.list_my_ai_agent_consents(),
  public.admin_set_ai_agent_member_data_enabled(boolean)
to authenticated;
