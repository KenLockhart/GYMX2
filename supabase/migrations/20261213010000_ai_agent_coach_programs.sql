-- AI agent connector: Coach programs.
--
-- Coaches can now connect their own AI agent. The agent saves Program drafts only: a title,
-- a description and days (title, instructions, pillar), with an optional suggested audience
-- and price. A draft lives in its own table and never touches public.programs. The Coach
-- reviews it in GYMX2 and creates the real Program from it with the existing Program Studio
-- writer, choosing the price, the audience (everyone, their members, or members they pick)
-- and accepting the payment terms themselves. The Program starts unpublished; publishing,
-- lesson videos and every Program Studio rule stay in the app.
--
-- Who may connect: approved Nutritionists (unchanged) and Coaches, meaning role 'coach'
-- accounts that are not Nutritionist-only workspaces. Food, recipe, meal plan and member
-- tools still require current Nutritionist approval; Program tools require role 'coach'.
-- The global switch and the per-account admin switch still gate every call.

-- ---------------------------------------------------------------------------------------
-- Who may connect.
-- ---------------------------------------------------------------------------------------

create function private.ai_agent_is_coach(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
      select 1 from public.profiles p
      where p.id = p_user_id and p.role::text = 'coach'
    )
    and not private.is_nutritionist_only_workspace(p_user_id);
$$;

create or replace function private.ai_agent_access_denial(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_user_id is null then 'invalid_key'
    when not coalesce((
      select c.connector_enabled from public.ai_agent_connector_controls c where c.singleton
    ), false) then 'connector_disabled'
    when not private.has_professional_capability(p_user_id, 'nutrition_education')
         and not private.ai_agent_is_coach(p_user_id) then
      case when exists (
        select 1 from public.coach_professional_capabilities c
        where c.coach_id = p_user_id
          and c.capability = 'nutrition_education'
          and c.status in ('requested', 'needs_info')
      ) then 'pending_approval' else 'not_approved' end
    -- A missing control row means disabled; only an explicit enabled row allows use.
    when not coalesce((
      select not n.ai_agent_disabled
      from public.ai_agent_nutritionist_controls n
      where n.user_id = p_user_id
    ), false) then 'nutritionist_disabled'
    else null
  end;
$$;

create or replace function private.ai_agent_denial_message(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_code
    when 'invalid_key' then
      'This GYMX2 API key is missing, invalid or revoked. Create a new key on the AI Agents page in GYMX2.'
    when 'connector_disabled' then
      'The GYMX2 AI agent connector is turned off right now. Try again later.'
    when 'pending_approval' then
      'Your Nutritionist profile is pending approval. AI agents can connect once GYMX2 approves it.'
    when 'not_approved' then
      'Only GYMX2 Coaches and approved Nutritionists can use the AI agent connector.'
    when 'nutritionist_disabled' then
      'AI agent access is turned off for your GYMX2 account. Contact GYMX2 support to turn it on.'
    when 'nutrition_approval_required' then
      'This tool is for approved GYMX2 Nutritionists. Coaches can build programs with the program tools.'
    when 'coach_required' then
      'Program tools are for GYMX2 Coaches.'
    when 'invalid_input' then
      'The request had an invalid value. Check the tool inputs and try again.'
    when 'not_found' then
      'Nothing with that ID is available to you.'
    when 'rate_limited' then
      'Too many requests to GYMX2. Wait a minute and try again.'
    when 'member_data_disabled' then
      'Member data is turned off for GYMX2 AI agents right now. Build a general plan, or try again later.'
    when 'member_not_connected' then
      'That member isn''t connected to you in GYMX2. Use a member_id from list_my_members.'
    when 'member_not_opted_in' then
      'This member hasn''t allowed AI access. They can turn it on in GYMX2 under Intake sharing.'
    when 'member_intake_not_shared' then
      'This member hasn''t shared their intake with you. They can share it in GYMX2 under Intake sharing.'
    else 'The request could not be completed.'
  end;
$$;

-- Tools a Coach without Nutritionist approval may call. Everything else needs approval.
create function private.ai_agent_program_tool(p_tool_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_tool_name in (
    'list_my_programs', 'get_program', 'get_program_draft',
    'validate_program', 'create_program_draft', 'update_program_draft'
  );
$$;

-- Shared front door for every tool: key, switches, then the tool's own requirement, then
-- rate limits.
create or replace function private.ai_agent_begin_call(p_api_key text, p_channel text, p_tool_name text)
returns table (user_id uuid, api_key_id uuid, connection_id uuid, failure jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  principal record;
  limited jsonb;
  tool_denial text;
begin
  if p_channel is null or p_channel not in ('mcp', 'rest') then
    return query select null::uuid, null::uuid, null::uuid, private.ai_agent_error('invalid_input');
    return;
  end if;
  select * into principal from private.ai_agent_resolve_api_key(p_api_key);
  if principal.denial <> 'ok' then
    if principal.user_id is not null then
      perform private.ai_agent_write_audit(principal.user_id, principal.connection_id,
        principal.api_key_id, p_channel, p_tool_name, 'denied');
    end if;
    return query select principal.user_id, principal.api_key_id, principal.connection_id,
      private.ai_agent_error(principal.denial);
    return;
  end if;

  tool_denial := case
    when p_tool_name = 'whoami' then null
    when private.ai_agent_program_tool(p_tool_name) then
      case when exists (
        select 1 from public.profiles p where p.id = principal.user_id and p.role::text = 'coach'
      ) then null else 'coach_required' end
    when not private.has_professional_capability(principal.user_id, 'nutrition_education')
      then 'nutrition_approval_required'
    else null
  end;
  if tool_denial is not null then
    perform private.ai_agent_write_audit(principal.user_id, principal.connection_id,
      principal.api_key_id, p_channel, p_tool_name, 'denied');
    return query select principal.user_id, principal.api_key_id, principal.connection_id,
      private.ai_agent_error(tool_denial);
    return;
  end if;

  limited := private.ai_agent_rate_check(principal.user_id, principal.api_key_id, p_channel, p_tool_name);
  if limited is not null then
    perform private.ai_agent_write_audit(principal.user_id, principal.connection_id,
      principal.api_key_id, p_channel, p_tool_name, 'denied');
    return query select principal.user_id, principal.api_key_id, principal.connection_id, limited;
    return;
  end if;
  return query select principal.user_id, principal.api_key_id, principal.connection_id, null::jsonb;
end;
$$;

-- whoami now says which tools the account can use.
create or replace function public.ai_agent_whoami(p_api_key text, p_channel text default 'mcp')
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  result jsonb;
  nutritionist boolean;
  coach boolean;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'whoami');
  if ctx.failure is not null then return ctx.failure; end if;

  nutritionist := private.has_professional_capability(ctx.user_id, 'nutrition_education');
  coach := exists (select 1 from public.profiles p where p.id = ctx.user_id and p.role::text = 'coach');

  select jsonb_build_object(
    'name', p.display_name,
    'role', case when nutritionist then 'nutritionist' else 'coach' end,
    'approval_status', 'approved',
    'credentials', coalesce((
      select jsonb_agg(jsonb_build_object(
        'classification', c.classification,
        'jurisdiction', c.jurisdiction_country || '-' || c.jurisdiction_region
      ) order by c.classification, c.jurisdiction_region)
      from public.coach_professional_capabilities c
      where c.coach_id = p.id and c.capability = 'nutrition_education' and c.status = 'approved'
    ), '[]'::jsonb),
    'can_build_programs', coach,
    'can_build_meal_plans', nutritionist,
    'unit_preference', 'grams'
  ) into result
  from public.profiles p
  where p.id = ctx.user_id;

  perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'whoami', 'ok');
  return private.ai_agent_ok(result);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Program drafts.
-- ---------------------------------------------------------------------------------------

create table public.ai_agent_program_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  connection_id uuid,
  parent_draft_id uuid,
  version integer not null default 1 check (version > 0),
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  days jsonb not null check (jsonb_typeof(days) = 'array'),
  day_count integer not null check (day_count between 1 and 365),
  suggested_audience text
    check (suggested_audience in ('everyone', 'coach_members', 'selected_members')),
  suggested_pricing_mode text check (suggested_pricing_mode in ('one_time', 'monthly')),
  suggested_price_cents integer check (suggested_price_cents between 1000 and 99999999),
  notes text not null default '' check (char_length(notes) <= 2000),
  status text not null default 'draft' check (status in ('draft', 'imported', 'discarded')),
  imported_program_id uuid references public.programs (id) on delete set null,
  imported_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  constraint ai_agent_program_drafts_connection_owner_fkey
    foreign key (connection_id, owner_id)
    references public.ai_agent_connections (id, user_id)
    on delete set null (connection_id),
  constraint ai_agent_program_drafts_parent_owner_fkey
    foreign key (parent_draft_id, owner_id)
    references public.ai_agent_program_drafts (id, owner_id)
    on delete set null (parent_draft_id),
  constraint ai_agent_program_drafts_parent_not_self_check
    check (parent_draft_id is null or parent_draft_id <> id),
  constraint ai_agent_program_drafts_imported_check
    check ((status = 'imported') = (imported_at is not null))
);
create index ai_agent_program_drafts_owner_created_idx
  on public.ai_agent_program_drafts (owner_id, created_at desc, id);

alter table public.ai_agent_program_drafts enable row level security;
create policy "Coaches read their own AI program drafts"
on public.ai_agent_program_drafts for select to authenticated
using (owner_id = (select auth.uid()));
revoke all on public.ai_agent_program_drafts from public, anon, authenticated;
grant select on public.ai_agent_program_drafts to authenticated;

-- New tool names in the audit log.
alter table public.ai_agent_audit_log drop constraint ai_agent_audit_log_tool_name_check;
alter table public.ai_agent_audit_log add constraint ai_agent_audit_log_tool_name_check
  check (tool_name in (
    'whoami', 'search_foods', 'get_food', 'request_food',
    'search_recipes', 'get_recipe', 'create_recipe', 'list_my_members',
    'get_member_context', 'list_my_meal_plans', 'get_meal_plan',
    'validate_meal_plan', 'create_meal_plan_draft', 'update_meal_plan_draft',
    'list_my_programs', 'get_program', 'get_program_draft',
    'validate_program', 'create_program_draft', 'update_program_draft'
  ));

-- Checks a program payload. Returns errors, warnings and, when valid, a normalized copy.
-- Pure: nothing here writes.
create function private.ai_agent_check_program(p_program jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  errors jsonb := '[]'::jsonb;
  warnings jsonb := '[]'::jsonb;
  title text;
  description text;
  notes text;
  audience text;
  pricing_mode text;
  price_cents integer;
  day_item jsonb;
  day_index integer := 0;
  day_number integer;
  day_title text;
  day_instructions text;
  day_pillar text;
  seen integer[] := '{}';
  days jsonb := '[]'::jsonb;
  max_day integer := 0;
  path text;
begin
  if p_program is null or jsonb_typeof(p_program) <> 'object' then
    return jsonb_build_object('errors', jsonb_build_array(private.ai_agent_issue('program',
      'invalid_program', 'Send the program as an object with title, description and days.')),
      'warnings', '[]'::jsonb, 'day_count', 0);
  end if;

  if jsonb_typeof(p_program -> 'title') = 'string' then
    title := btrim(p_program ->> 'title');
  end if;
  if title is null or char_length(title) not between 1 and 120 then
    errors := errors || private.ai_agent_issue('title', 'invalid_title', 'title must be 1 to 120 characters.');
  end if;

  if p_program ? 'description' and p_program -> 'description' <> 'null'::jsonb then
    if jsonb_typeof(p_program -> 'description') <> 'string'
       or char_length(p_program ->> 'description') > 2000 then
      errors := errors || private.ai_agent_issue('description', 'invalid_description',
        'description must be text of at most 2000 characters.');
    else
      description := btrim(p_program ->> 'description');
    end if;
  end if;
  description := coalesce(description, '');

  if p_program ? 'notes' and p_program -> 'notes' <> 'null'::jsonb then
    if jsonb_typeof(p_program -> 'notes') <> 'string' or char_length(p_program ->> 'notes') > 2000 then
      errors := errors || private.ai_agent_issue('notes', 'invalid_notes',
        'notes must be text of at most 2000 characters.');
    else
      notes := btrim(p_program ->> 'notes');
    end if;
  end if;
  notes := coalesce(notes, '');

  if p_program ? 'suggested_audience' and p_program -> 'suggested_audience' <> 'null'::jsonb then
    audience := p_program ->> 'suggested_audience';
    if jsonb_typeof(p_program -> 'suggested_audience') <> 'string'
       or audience not in ('everyone', 'my_members', 'selected_members') then
      errors := errors || private.ai_agent_issue('suggested_audience', 'invalid_audience',
        'suggested_audience must be everyone, my_members or selected_members.');
      audience := null;
    elsif audience = 'my_members' then
      audience := 'coach_members';
    end if;
  end if;

  if p_program ? 'suggested_pricing_mode' and p_program -> 'suggested_pricing_mode' <> 'null'::jsonb then
    pricing_mode := p_program ->> 'suggested_pricing_mode';
    if jsonb_typeof(p_program -> 'suggested_pricing_mode') <> 'string'
       or pricing_mode not in ('one_time', 'monthly') then
      errors := errors || private.ai_agent_issue('suggested_pricing_mode', 'invalid_pricing_mode',
        'suggested_pricing_mode must be one_time or monthly.');
      pricing_mode := null;
    end if;
  end if;

  if p_program ? 'suggested_price_usd' and p_program -> 'suggested_price_usd' <> 'null'::jsonb then
    if not private.ai_agent_json_number_between(p_program -> 'suggested_price_usd', 10, 999999.99)
       or round((p_program ->> 'suggested_price_usd')::numeric, 2) <> (p_program ->> 'suggested_price_usd')::numeric then
      errors := errors || private.ai_agent_issue('suggested_price_usd', 'invalid_price',
        'suggested_price_usd must be at least 10.00 and have at most two decimals. GYMX2 Programs are paid.');
    else
      price_cents := ((p_program ->> 'suggested_price_usd')::numeric * 100)::integer;
    end if;
  end if;

  if p_program ? 'member_ids' or p_program ? 'member_id' then
    errors := errors || private.ai_agent_issue('member_ids', 'members_chosen_in_app',
      'Leave member IDs out. The Coach picks members in GYMX2 when they create the Program.');
  end if;

  if jsonb_typeof(p_program -> 'days') <> 'array' or jsonb_array_length(p_program -> 'days') = 0 then
    errors := errors || private.ai_agent_issue('days', 'invalid_days', 'days must list at least one day.');
  elsif jsonb_array_length(p_program -> 'days') > 365 then
    errors := errors || private.ai_agent_issue('days', 'too_many_days', 'A program can have at most 365 days.');
  else
    for day_item in select value from jsonb_array_elements(p_program -> 'days') loop
      path := 'days[' || day_index || ']';
      day_index := day_index + 1;
      if jsonb_typeof(day_item) <> 'object' then
        errors := errors || private.ai_agent_issue(path, 'invalid_day', 'Each day must be an object.');
        continue;
      end if;

      day_number := null;
      if private.ai_agent_json_integer_between(day_item -> 'day', 1, 365) then
        day_number := (day_item ->> 'day')::integer;
        if day_number = any(seen) then
          errors := errors || private.ai_agent_issue(path || '.day', 'duplicate_day',
            'Day ' || day_number || ' is listed more than once.');
        end if;
        seen := seen || day_number;
        max_day := greatest(max_day, day_number);
      else
        errors := errors || private.ai_agent_issue(path || '.day', 'invalid_day_number',
          'day must be a whole number from 1 to 365.');
      end if;

      day_title := case when jsonb_typeof(day_item -> 'title') = 'string'
        then btrim(day_item ->> 'title') end;
      if day_title is null or char_length(day_title) not between 1 and 120 then
        errors := errors || private.ai_agent_issue(path || '.title', 'invalid_day_title',
          'Each day needs a title of 1 to 120 characters.');
      end if;

      day_instructions := '';
      if day_item ? 'instructions' and day_item -> 'instructions' <> 'null'::jsonb then
        if jsonb_typeof(day_item -> 'instructions') <> 'string'
           or char_length(day_item ->> 'instructions') > 2000 then
          errors := errors || private.ai_agent_issue(path || '.instructions', 'invalid_instructions',
            'instructions must be text of at most 2000 characters.');
        else
          day_instructions := btrim(day_item ->> 'instructions');
        end if;
      end if;
      if day_instructions = '' then
        warnings := warnings || private.ai_agent_issue(path || '.instructions', 'empty_instructions',
          'Day has no instructions. Members will only see its title.');
      end if;

      day_pillar := case when jsonb_typeof(day_item -> 'pillar') = 'string' then day_item ->> 'pillar' end;
      if day_pillar is null or day_pillar not in ('mind', 'body', 'spirit') then
        errors := errors || private.ai_agent_issue(path || '.pillar', 'invalid_pillar',
          'pillar must be mind, body or spirit.');
      end if;

      if day_title is not null and private.contains_external_payment_request(
           day_title || ' ' || day_instructions) then
        errors := errors || private.ai_agent_issue(path, 'external_payment',
          'Remove payment instructions or outside payment links. Members pay for Programs in GYMX2.');
      end if;

      days := days || jsonb_build_object('day', day_number, 'title', day_title,
        'instructions', day_instructions, 'pillar', day_pillar);
    end loop;
  end if;

  if title is not null and private.contains_external_payment_request(title || ' ' || description) then
    errors := errors || private.ai_agent_issue('program', 'external_payment',
      'Remove payment instructions or outside payment links. Members pay for Programs in GYMX2.');
  end if;

  if jsonb_array_length(errors) = 0 and max_day > jsonb_array_length(days) then
    warnings := warnings || private.ai_agent_issue('days', 'day_gaps',
      'Some day numbers between 1 and ' || max_day || ' are missing.');
  end if;

  return jsonb_build_object(
    'errors', errors,
    'warnings', warnings,
    'day_count', jsonb_array_length(days),
    'normalized', case when jsonb_array_length(errors) = 0 then jsonb_build_object(
      'title', title,
      'description', description,
      'notes', notes,
      'suggested_audience', audience,
      'suggested_pricing_mode', pricing_mode,
      'suggested_price_cents', price_cents,
      'days', (select coalesce(jsonb_agg(d order by (d ->> 'day')::integer), '[]'::jsonb)
        from jsonb_array_elements(days) d)
    ) end);
end;
$$;

create function private.ai_agent_program_draft_payload(p_draft public.ai_agent_program_drafts)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'draft_id', p_draft.id,
    'parent_draft_id', p_draft.parent_draft_id,
    'version', p_draft.version,
    'status', p_draft.status,
    'imported_program_id', p_draft.imported_program_id,
    'day_count', p_draft.day_count,
    'suggested_audience', case p_draft.suggested_audience
      when 'coach_members' then 'my_members' else p_draft.suggested_audience end,
    'suggested_pricing_mode', p_draft.suggested_pricing_mode,
    'suggested_price_usd', round(p_draft.suggested_price_cents / 100.0, 2),
    'review_path', '/ai-agents/program-drafts/' || p_draft.id,
    'created_at', p_draft.created_at,
    'written_text', jsonb_build_object(
      'title', p_draft.title,
      'description', p_draft.description,
      'notes', p_draft.notes),
    'days', p_draft.days
  );
$$;

create function private.ai_agent_draft_program(
  ctx_user_id uuid,
  ctx_connection_id uuid,
  ctx_api_key_id uuid,
  p_channel text,
  p_tool_name text,
  p_program jsonb,
  p_parent public.ai_agent_program_drafts
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  checked jsonb;
  normalized jsonb;
  saved public.ai_agent_program_drafts;
  recent_drafts integer;
begin
  -- 20 new program drafts per hour per Coach, counted across every key and channel.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ai_agent_program_draft:' || ctx_user_id::text, 0));
  select count(*) into recent_drafts from public.ai_agent_program_drafts d
  where d.owner_id = ctx_user_id and d.created_at > now() - interval '1 hour';
  if recent_drafts >= 20 then
    perform private.ai_agent_write_audit(ctx_user_id, ctx_connection_id, ctx_api_key_id,
      p_channel, p_tool_name, 'denied');
    return private.ai_agent_error('rate_limited',
      'You can create up to 20 AI program drafts per hour. Try again later.');
  end if;

  checked := private.ai_agent_check_program(p_program);
  if jsonb_array_length(checked -> 'errors') > 0 then
    perform private.ai_agent_write_audit(ctx_user_id, ctx_connection_id, ctx_api_key_id,
      p_channel, p_tool_name, 'error',
      jsonb_build_object('item_count', least((checked ->> 'day_count')::integer, 1000)));
    return private.ai_agent_ok(jsonb_build_object(
      'saved', false, 'valid', false,
      'errors', checked -> 'errors', 'warnings', checked -> 'warnings'));
  end if;

  normalized := checked -> 'normalized';
  insert into public.ai_agent_program_drafts (
    owner_id, connection_id, parent_draft_id, version, title, description, days, day_count,
    suggested_audience, suggested_pricing_mode, suggested_price_cents, notes
  ) values (
    ctx_user_id, ctx_connection_id, p_parent.id,
    case when p_parent.id is null then 1 else p_parent.version + 1 end,
    normalized ->> 'title', normalized ->> 'description', normalized -> 'days',
    jsonb_array_length(normalized -> 'days'),
    normalized ->> 'suggested_audience', normalized ->> 'suggested_pricing_mode',
    (normalized ->> 'suggested_price_cents')::integer, normalized ->> 'notes'
  ) returning * into saved;

  perform private.ai_agent_write_audit(ctx_user_id, ctx_connection_id, ctx_api_key_id,
    p_channel, p_tool_name, 'ok', jsonb_build_object('item_count', least(saved.day_count, 1000)));
  return private.ai_agent_ok(jsonb_build_object(
    'saved', true,
    'draft_id', saved.id,
    'parent_draft_id', saved.parent_draft_id,
    'version', saved.version,
    'status', 'draft',
    'day_count', saved.day_count,
    'review_path', '/ai-agents/program-drafts/' || saved.id,
    'warnings', checked -> 'warnings'));
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Program tools.
-- ---------------------------------------------------------------------------------------

create function public.ai_agent_validate_program(p_api_key text, p_channel text, p_program jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  checked jsonb;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'validate_program');
  if ctx.failure is not null then return ctx.failure; end if;

  checked := private.ai_agent_check_program(p_program);
  perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'validate_program', 'ok',
    jsonb_build_object('item_count', least((checked ->> 'day_count')::integer, 1000)));
  return private.ai_agent_ok(jsonb_build_object(
    'valid', jsonb_array_length(checked -> 'errors') = 0,
    'errors', checked -> 'errors',
    'warnings', checked -> 'warnings',
    'day_count', (checked ->> 'day_count')::integer));
end;
$$;

create function public.ai_agent_create_program_draft(p_api_key text, p_channel text, p_program jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  no_parent public.ai_agent_program_drafts;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'create_program_draft');
  if ctx.failure is not null then return ctx.failure; end if;
  return private.ai_agent_draft_program(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'create_program_draft', p_program, no_parent);
end;
$$;

-- Never edits the draft it is given: it saves a new draft version linked by parent_draft_id.
create function public.ai_agent_update_program_draft(
  p_api_key text,
  p_channel text,
  p_draft_id uuid,
  p_program jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  parent public.ai_agent_program_drafts;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'update_program_draft');
  if ctx.failure is not null then return ctx.failure; end if;

  select d.* into parent from public.ai_agent_program_drafts d
  where d.id = p_draft_id and d.owner_id = ctx.user_id
  for share;
  if not found then
    perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
      p_channel, 'update_program_draft', 'error');
    return private.ai_agent_error('not_found',
      'No program draft with that draft_id is available to you. Use list_my_programs to find valid IDs.');
  end if;
  return private.ai_agent_draft_program(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'update_program_draft', p_program, parent);
end;
$$;

create function public.ai_agent_list_my_programs(p_api_key text, p_channel text, p_limit integer default 10)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  programs jsonb;
  drafts jsonb;
  program_count integer;
  draft_count integer;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'list_my_programs');
  if ctx.failure is not null then return ctx.failure; end if;

  if p_limit is null or p_limit not between 1 and 25 then
    perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
      p_channel, 'list_my_programs', 'error');
    return private.ai_agent_error('invalid_input', 'limit must be 1 to 25.');
  end if;

  select coalesce(jsonb_agg(item order by updated_at desc, program_id), '[]'::jsonb), count(*)
  into programs, program_count
  from (
    select jsonb_build_object(
        'program_id', p.id,
        'title', p.title,
        'published', p.published,
        'audience', case p.audience when 'coach_members' then 'my_members' else p.audience end,
        'pricing_mode', p.pricing_mode,
        'price_usd', round(p.price_cents / 100.0, 2),
        'day_count', (select count(*) from public.program_days d where d.program_id = p.id),
        'updated_at', p.updated_at) as item,
      p.updated_at, p.id as program_id
    from public.programs p
    where p.coach_id = ctx.user_id and not p.platform_owned
    order by p.updated_at desc, p.id
    limit p_limit
  ) picked;

  select coalesce(jsonb_agg(item order by created_at desc, draft_id), '[]'::jsonb), count(*)
  into drafts, draft_count
  from (
    select jsonb_build_object(
        'draft_id', d.id,
        'title', d.title,
        'status', d.status,
        'version', d.version,
        'parent_draft_id', d.parent_draft_id,
        'imported_program_id', d.imported_program_id,
        'day_count', d.day_count,
        'created_at', d.created_at) as item,
      d.created_at, d.id as draft_id
    from public.ai_agent_program_drafts d
    where d.owner_id = ctx.user_id
    order by d.created_at desc, d.id
    limit p_limit
  ) picked;

  perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'list_my_programs', 'ok',
    jsonb_build_object('limit', p_limit, 'result_count', least(program_count + draft_count, 25)));
  return private.ai_agent_ok(jsonb_build_object('programs', programs, 'drafts', drafts));
end;
$$;

create function public.ai_agent_get_program(p_api_key text, p_channel text, p_program_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  program public.programs;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'get_program');
  if ctx.failure is not null then return ctx.failure; end if;

  select p.* into program from public.programs p
  where p.id = p_program_id and p.coach_id = ctx.user_id and not p.platform_owned;
  if not found then
    perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
      p_channel, 'get_program', 'error');
    return private.ai_agent_error('not_found',
      'No program with that program_id is available to you. Use list_my_programs to find valid IDs.');
  end if;

  perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'get_program', 'ok');
  return private.ai_agent_ok(jsonb_build_object(
    'program_id', program.id,
    'published', program.published,
    'audience', case program.audience when 'coach_members' then 'my_members' else program.audience end,
    'pricing_mode', program.pricing_mode,
    'price_usd', round(program.price_cents / 100.0, 2),
    'written_text', jsonb_build_object('title', program.title, 'description', program.description),
    'days', (select coalesce(jsonb_agg(jsonb_build_object(
        'day', d.day_number,
        'pillar', d.pillar,
        'has_video', d.video_id is not null,
        'written_text', jsonb_build_object('title', d.title, 'instructions', d.instructions))
      order by d.day_number), '[]'::jsonb)
      from public.program_days d where d.program_id = program.id)));
end;
$$;

create function public.ai_agent_get_program_draft(p_api_key text, p_channel text, p_draft_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  draft public.ai_agent_program_drafts;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'get_program_draft');
  if ctx.failure is not null then return ctx.failure; end if;

  select d.* into draft from public.ai_agent_program_drafts d
  where d.id = p_draft_id and d.owner_id = ctx.user_id;
  if not found then
    perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
      p_channel, 'get_program_draft', 'error');
    return private.ai_agent_error('not_found',
      'No program draft with that draft_id is available to you. Use list_my_programs to find valid IDs.');
  end if;

  perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'get_program_draft', 'ok');
  return private.ai_agent_ok(private.ai_agent_program_draft_payload(draft));
end;
$$;

-- ---------------------------------------------------------------------------------------
-- In-app review: the signed-in Coach lists, discards and imports their drafts.
-- ---------------------------------------------------------------------------------------

create function public.discard_my_ai_program_draft(p_draft_id uuid)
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
  update public.ai_agent_program_drafts d
  set status = 'discarded', updated_at = now()
  where d.id = p_draft_id and d.owner_id = caller and d.status = 'draft';
  if not found then
    raise exception 'Program draft not found' using errcode = 'P0002';
  end if;
  return true;
end;
$$;

-- Creates an unpublished Program from a draft with the existing Program Studio writer, so
-- every Studio rule (Coach role, paid offer, payment terms, linked selected members) applies.
-- The Coach chooses the price, audience and members and accepts the terms here; the
-- agent's suggestions are only defaults in the form.
create function public.import_my_ai_program_draft(
  p_draft_id uuid,
  p_pricing_mode text,
  p_price_cents integer,
  p_audience text,
  p_selected_member_ids uuid[],
  p_payment_terms_accepted boolean
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  draft public.ai_agent_program_drafts;
  new_program_id uuid;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select d.* into draft from public.ai_agent_program_drafts d
  where d.id = p_draft_id and d.owner_id = caller
  for update;
  if not found then
    raise exception 'Program draft not found' using errcode = 'P0002';
  end if;
  if draft.status <> 'draft' then
    raise exception 'This draft was already used or discarded' using errcode = '22023';
  end if;

  new_program_id := public.create_or_update_program_studio(
    null, draft.title, draft.description, null, p_pricing_mode, p_price_cents,
    p_audience, p_selected_member_ids, false, p_payment_terms_accepted);

  insert into public.program_days (program_id, day_number, title, instructions, pillar)
  select new_program_id, (d ->> 'day')::integer, d ->> 'title', d ->> 'instructions',
    (d ->> 'pillar')::public.pillar
  from jsonb_array_elements(draft.days) d;

  update public.ai_agent_program_drafts
  set status = 'imported', imported_program_id = new_program_id, imported_at = now(), updated_at = now()
  where id = draft.id;
  return new_program_id;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Status for the AI Agents page and the admin portal, now covering Coaches.
-- ---------------------------------------------------------------------------------------

create or replace function public.get_my_ai_agent_status()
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
    'coach', private.ai_agent_is_coach(caller)
      or (private.has_professional_capability(caller, 'nutrition_education')
        and exists (select 1 from public.profiles p where p.id = caller and p.role::text = 'coach')),
    'connector_enabled', coalesce((select c.connector_enabled from public.ai_agent_connector_controls c
      where c.singleton), false),
    'nutritionist_enabled', coalesce((select not n.ai_agent_disabled from public.ai_agent_nutritionist_controls n
      where n.user_id = caller), false),
    'active_keys', (select count(*) from public.ai_agent_api_keys k
      where k.user_id = caller and k.revoked_at is null),
    'food_requests', (select count(*) from public.ai_agent_food_requests r where r.owner_id = caller),
    'program_drafts', (select count(*) from public.ai_agent_program_drafts d
      where d.owner_id = caller and d.status = 'draft')
  );
end;
$$;

create or replace function public.admin_get_ai_agent_settings()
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
          'coach', private.ai_agent_is_coach(p.id),
          'ai_enabled', coalesce((select not n.ai_agent_disabled from public.ai_agent_nutritionist_controls n
            where n.user_id = p.id), false),
          'active_keys', (select count(*) from public.ai_agent_api_keys k
            where k.user_id = p.id and k.revoked_at is null),
          'last_used_at', (select max(k.last_used_at) from public.ai_agent_api_keys k where k.user_id = p.id),
          'drafts_created', (select count(*) from public.nutrition_meal_plans m
            where m.owner_id = p.id and m.source = 'ai_agent'),
          'program_drafts_created', (select count(*) from public.ai_agent_program_drafts d
            where d.owner_id = p.id)) as row_data,
        lower(p.display_name) as sort_name, p.id as sort_id
      from public.profiles p
      where exists (select 1 from public.coach_professional_capabilities c
          where c.coach_id = p.id and c.capability = 'nutrition_education' and c.status = 'approved')
        or private.ai_agent_is_coach(p.id)
        or exists (select 1 from public.ai_agent_nutritionist_controls n where n.user_id = p.id)
      order by lower(p.display_name), p.id
      limit 500) listed)
  );
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Grants.
-- ---------------------------------------------------------------------------------------

revoke all on function
  private.ai_agent_is_coach(uuid),
  private.ai_agent_access_denial(uuid),
  private.ai_agent_denial_message(text),
  private.ai_agent_program_tool(text),
  private.ai_agent_begin_call(text, text, text),
  private.ai_agent_check_program(jsonb),
  private.ai_agent_program_draft_payload(public.ai_agent_program_drafts),
  private.ai_agent_draft_program(uuid, uuid, uuid, text, text, jsonb, public.ai_agent_program_drafts)
from public, anon, authenticated, service_role;

revoke all on function
  public.ai_agent_whoami(text, text),
  public.ai_agent_validate_program(text, text, jsonb),
  public.ai_agent_create_program_draft(text, text, jsonb),
  public.ai_agent_update_program_draft(text, text, uuid, jsonb),
  public.ai_agent_list_my_programs(text, text, integer),
  public.ai_agent_get_program(text, text, uuid),
  public.ai_agent_get_program_draft(text, text, uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.ai_agent_whoami(text, text),
  public.ai_agent_validate_program(text, text, jsonb),
  public.ai_agent_create_program_draft(text, text, jsonb),
  public.ai_agent_update_program_draft(text, text, uuid, jsonb),
  public.ai_agent_list_my_programs(text, text, integer),
  public.ai_agent_get_program(text, text, uuid),
  public.ai_agent_get_program_draft(text, text, uuid)
to anon;

revoke all on function
  public.discard_my_ai_program_draft(uuid),
  public.import_my_ai_program_draft(uuid, text, integer, text, uuid[], boolean),
  public.get_my_ai_agent_status(),
  public.admin_get_ai_agent_settings()
from public, anon, service_role;
grant execute on function
  public.discard_my_ai_program_draft(uuid),
  public.import_my_ai_program_draft(uuid, text, integer, text, uuid[], boolean),
  public.get_my_ai_agent_status(),
  public.admin_get_ai_agent_settings()
to authenticated;
