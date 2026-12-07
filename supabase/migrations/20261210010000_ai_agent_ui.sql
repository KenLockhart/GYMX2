-- AI agent connector, Phase 6: read functions for the AI Agents page, the meal plan builder's
-- AI-draft review panel and the admin portal. Everything here reads; the only writes the UI
-- makes go through the existing key and switch functions from Phase 2.
-- Nothing here reads member data: member endpoints and consent UI wait on the Phase 4 decision.

-- The signed-in Nutritionist's connector status, for showing, hiding or disabling the page.
create function public.get_my_ai_agent_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'state', coalesce(private.ai_agent_access_denial(caller), 'ready'),
    'approved', private.has_professional_capability(caller, 'nutrition_education'),
    'connector_enabled', coalesce((select c.connector_enabled from public.ai_agent_connector_controls c
      where c.singleton), false),
    'nutritionist_enabled', coalesce((select not n.ai_agent_disabled from public.ai_agent_nutritionist_controls n
      where n.user_id = caller), false),
    'active_keys', (select count(*) from public.ai_agent_api_keys k
      where k.user_id = caller and k.revoked_at is null),
    'food_requests', (select count(*) from public.ai_agent_food_requests r where r.owner_id = caller)
  );
end;
$$;

-- Connected agents: one row per connection, with its key (if any) and how many drafts it saved.
create function public.list_my_ai_agent_connections()
returns table (
  connection_id uuid,
  client_name text,
  auth_type text,
  created_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  api_key_id uuid,
  last_four text,
  drafts_created bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  return query
  select c.id, c.client_name, c.auth_type, c.created_at,
    greatest(c.last_used_at, k.last_used_at), coalesce(c.revoked_at, k.revoked_at),
    k.id, k.last_four,
    (select count(*) from public.nutrition_meal_plans p
      where p.owner_id = caller and p.ai_connection_id = c.id)
  from public.ai_agent_connections c
  left join public.ai_agent_api_keys k on k.connection_id = c.id and k.user_id = caller
  where c.user_id = caller
  order by (coalesce(c.revoked_at, k.revoked_at) is not null), c.created_at desc, c.id
  limit 100;
end;
$$;

-- Issues for an AI draft, re-checked from the request the agent sent. Errors can appear later
-- if a food stopped being usable after the save.
create function private.ai_agent_draft_issues(p_owner_id uuid, p_plan_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  request jsonb;
  checked jsonb;
begin
  select r.payload into request from public.ai_agent_plan_draft_payloads r
  where r.plan_id = p_plan_id and r.owner_id = p_owner_id
  order by r.created_at desc, r.id desc limit 1;
  if request is null then
    return jsonb_build_object('errors', '[]'::jsonb, 'warnings', '[]'::jsonb, 'targets', null);
  end if;
  checked := private.ai_agent_check_plan(p_owner_id, request);
  return jsonb_build_object(
    'errors', checked -> 'errors',
    'warnings', checked -> 'warnings',
    'targets', jsonb_build_object(
      'target_kcal_per_day', request -> 'target_kcal_per_day',
      'target_macros', request -> 'target_macros'));
end;
$$;

-- Recent AI drafts for the AI Agents page.
create function public.list_my_ai_drafts(p_limit integer default 10)
returns table (
  plan_id uuid,
  title text,
  version integer,
  parent_plan_id uuid,
  status text,
  source_app text,
  created_at timestamptz,
  updated_at timestamptz,
  warning_count integer,
  error_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 20 then
    raise exception 'Choose 1 to 20 drafts' using errcode = '22023';
  end if;
  return query
  select p.id, p.title, p.version, p.parent_plan_id, private.ai_agent_plan_status(p.id),
    c.client_name, p.created_at, p.updated_at,
    jsonb_array_length(issues -> 'warnings'), jsonb_array_length(issues -> 'errors')
  from (
    select * from public.nutrition_meal_plans m
    where m.owner_id = caller and m.source = 'ai_agent'
    order by m.created_at desc, m.id desc
    limit p_limit
  ) p
  left join public.ai_agent_connections c on c.id = p.ai_connection_id and c.user_id = caller
  cross join lateral (select private.ai_agent_draft_issues(caller, p.id) as issues) i
  order by p.created_at desc, p.id desc;
end;
$$;

-- The builder's review panel: which app saved the draft, its issues, and computed totals per
-- day from the plan as it is now (including any edits made in the builder).
create function public.get_my_ai_draft_review(p_plan_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  plan public.nutrition_meal_plans;
  plan_day public.nutrition_meal_plan_days;
  meal public.nutrition_plan_meals;
  day_total jsonb;
  plan_total jsonb := private.ai_agent_nutrients_zero();
  days jsonb := '[]'::jsonb;
  issues jsonb;
  connection public.ai_agent_connections;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select p.* into plan from public.nutrition_meal_plans p
  where p.id = p_plan_id and p.owner_id = caller and p.source = 'ai_agent';
  if not found then
    return null;
  end if;
  select c.* into connection from public.ai_agent_connections c
  where c.id = plan.ai_connection_id and c.user_id = caller;

  for plan_day in
    select d.* from public.nutrition_meal_plan_days d
    where d.plan_id = plan.id and d.owner_id = caller order by d.day_index
  loop
    day_total := private.ai_agent_nutrients_zero();
    for meal in
      select m.* from public.nutrition_plan_meals m
      where m.plan_id = plan.id and m.owner_id = caller and m.day_index = plan_day.day_index
    loop
      day_total := private.ai_agent_nutrients_sum(day_total, private.ai_agent_plan_meal_totals(meal));
    end loop;
    plan_total := private.ai_agent_nutrients_sum(plan_total, day_total);
    days := days || jsonb_build_object('day', plan_day.day_index, 'day_type', plan_day.day_type,
      'totals', private.ai_agent_nutrients_round(day_total));
  end loop;

  issues := private.ai_agent_draft_issues(caller, plan.id);
  return jsonb_build_object(
    'plan_id', plan.id,
    'source_app', connection.client_name,
    'auth_type', connection.auth_type,
    'version', plan.version,
    'parent_plan_id', plan.parent_plan_id,
    'status', private.ai_agent_plan_status(plan.id),
    'created_at', plan.created_at,
    'errors', issues -> 'errors',
    'warnings', issues -> 'warnings',
    'targets', issues -> 'targets',
    'days', days,
    'totals', jsonb_build_object(
      'plan', private.ai_agent_nutrients_round(plan_total),
      'daily_average', private.ai_agent_nutrients_round(
        private.ai_agent_nutrients_scale(plan_total, 1.0 / greatest(plan.duration_days, 1)))));
end;
$$;

-- Admin: switch states and Nutritionists who can use the connector, with their key activity.
create function public.admin_get_ai_agent_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'connector_enabled', coalesce((select c.connector_enabled from public.ai_agent_connector_controls c
      where c.singleton), false),
    'member_data_enabled', coalesce((select c.member_data_enabled from public.ai_agent_connector_controls c
      where c.singleton), false),
    'nutritionists', (select coalesce(jsonb_agg(row_data order by sort_name, sort_id), '[]'::jsonb) from (
      select jsonb_build_object(
          'user_id', p.id,
          'display_name', p.display_name,
          'approved', private.has_professional_capability(p.id, 'nutrition_education'),
          'ai_enabled', coalesce((select not n.ai_agent_disabled from public.ai_agent_nutritionist_controls n
            where n.user_id = p.id), false),
          'active_keys', (select count(*) from public.ai_agent_api_keys k
            where k.user_id = p.id and k.revoked_at is null),
          'last_used_at', (select max(k.last_used_at) from public.ai_agent_api_keys k where k.user_id = p.id),
          'drafts_created', (select count(*) from public.nutrition_meal_plans m
            where m.owner_id = p.id and m.source = 'ai_agent')) as row_data,
        lower(p.display_name) as sort_name, p.id as sort_id
      from public.profiles p
      where exists (select 1 from public.coach_professional_capabilities c
          where c.coach_id = p.id and c.capability = 'nutrition_education' and c.status = 'approved')
        or exists (select 1 from public.ai_agent_nutritionist_controls n where n.user_id = p.id)
      order by lower(p.display_name), p.id
      limit 500) listed)
  );
end;
$$;

-- Admin audit log viewer. Newest first, keyset-paginated by (created_at, id). Returns no
-- argument summaries or other free text: tool, channel, status, targets and who called.
create function public.admin_list_ai_agent_audit(
  p_user_id uuid default null,
  p_member_id uuid default null,
  p_tool text default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  created_at timestamptz,
  user_id uuid,
  user_name text,
  channel text,
  tool_name text,
  status text,
  target_member_id uuid,
  target_plan_id uuid,
  api_key_last_four text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Choose 1 to 100 rows' using errcode = '22023';
  end if;
  if p_tool is not null and p_tool not in ('whoami', 'search_foods', 'get_food', 'request_food',
      'search_recipes', 'get_recipe', 'create_recipe', 'list_my_members', 'get_member_context',
      'list_my_meal_plans', 'get_meal_plan', 'validate_meal_plan', 'create_meal_plan_draft',
      'update_meal_plan_draft') then
    raise exception 'Unknown tool' using errcode = '22023';
  end if;
  if (p_before_created_at is null) <> (p_before_id is null) then
    raise exception 'Give both parts of the page cursor' using errcode = '22023';
  end if;
  return query
  select a.id, a.created_at, a.user_id, p.display_name, a.channel, a.tool_name, a.status,
    a.target_member_id, a.target_plan_id, k.last_four
  from public.ai_agent_audit_log a
  left join public.profiles p on p.id = a.user_id
  left join public.ai_agent_api_keys k on k.id = a.api_key_id
  where (p_user_id is null or a.user_id = p_user_id)
    and (p_member_id is null or a.target_member_id = p_member_id)
    and (p_tool is null or a.tool_name = p_tool)
    and (p_from is null or a.created_at >= p_from)
    and (p_to is null or a.created_at < p_to)
    and (p_before_created_at is null or (a.created_at, a.id) < (p_before_created_at, p_before_id))
  order by a.created_at desc, a.id desc
  limit p_limit;
end;
$$;

revoke all on function private.ai_agent_draft_issues(uuid, uuid)
  from public, anon, authenticated, service_role;

revoke all on function
  public.get_my_ai_agent_status(),
  public.list_my_ai_agent_connections(),
  public.list_my_ai_drafts(integer),
  public.get_my_ai_draft_review(uuid),
  public.admin_get_ai_agent_settings(),
  public.admin_list_ai_agent_audit(uuid, uuid, text, timestamptz, timestamptz, timestamptz, uuid, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.get_my_ai_agent_status(),
  public.list_my_ai_agent_connections(),
  public.list_my_ai_drafts(integer),
  public.get_my_ai_draft_review(uuid),
  public.admin_get_ai_agent_settings(),
  public.admin_list_ai_agent_audit(uuid, uuid, text, timestamptz, timestamptz, timestamptz, uuid, integer)
to authenticated;
