-- Phase 8 AI-agent connector hardening: database-enforced rate limits.
--
-- Limits live in the database so they hold across serverless instances. Every limit is
-- checked only after the key resolves to an allowed Nutritionist, so revocation, the
-- switches and lost approval still fail first, and unknown or bad keys still write
-- nothing (no counter rows, no audit rows).
--
-- Per-minute limits use fixed one-minute windows counted in one row per bucket and
-- minute (insert ... on conflict do update, so concurrent calls never lose a count):
--   * 120 requests a minute per Nutritionist: MCP endpoint requests (initialize,
--     tools/list, tools/call) plus REST requests, across every key.
--   *  60 tool calls a minute per Nutritionist, across every key and both channels
--     (the spec's limit).
--   *  30 calls a minute per API key and tool.
-- The existing 20 AI drafts an hour and 20 food requests a day keep their counts and
-- their in-function checks (still the race-safe backstop under an advisory lock); this
-- front-door check adds the time until the oldest counted row leaves the window.
--
-- A refused call returns code rate_limited with retry_after_seconds, and resolved
-- Nutritionists' refused tool calls are audited as denied. MCP endpoint requests are not
-- audited (no tool runs), as before.

create table public.ai_agent_rate_counters (
  bucket text not null check (char_length(bucket) between 1 and 120),
  window_start timestamptz not null,
  hits integer not null default 0 check (hits >= 0),
  primary key (bucket, window_start)
);

alter table public.ai_agent_rate_counters enable row level security;
revoke all privileges on table public.ai_agent_rate_counters
from public, anon, authenticated, service_role;

-- Human wording for a wait, rounded up.
create function private.ai_agent_wait_text(p_seconds integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_seconds <= 1 then '1 second'
    when p_seconds < 60 then p_seconds::text || ' seconds'
    when p_seconds <= 60 then '1 minute'
    when p_seconds < 3600 then ceil(p_seconds / 60.0)::integer::text || ' minutes'
    when p_seconds <= 3600 then '1 hour'
    else ceil(p_seconds / 3600.0)::integer::text || ' hours'
  end;
$$;

create function private.ai_agent_rate_limited(p_message text, p_retry_after integer)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'ok', false,
    'error', jsonb_build_object(
      'code', 'rate_limited',
      'message', p_message,
      'retry_after_seconds', greatest(1, p_retry_after)
    )
  );
$$;

-- Counts one hit in the current minute for a bucket. Returns null when the hit is within
-- the limit, otherwise the seconds until the next window. Refused hits still count.
create function private.ai_agent_rate_hit(p_bucket text, p_limit integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  current_window timestamptz := date_trunc('minute', now());
  total integer;
begin
  insert into public.ai_agent_rate_counters as c (bucket, window_start, hits)
  values (p_bucket, current_window, 1)
  on conflict (bucket, window_start) do update set hits = c.hits + 1
  returning c.hits into total;

  -- Keep one row per bucket: earlier windows can never count again.
  delete from public.ai_agent_rate_counters c
  where c.bucket = p_bucket and c.window_start < current_window;

  if total > p_limit then
    return greatest(1, ceil(extract(epoch from (current_window + interval '1 minute' - now())))::integer);
  end if;
  return null;
end;
$$;

-- Rate limits for one resolved, allowed principal. Null means the call may run.
create function private.ai_agent_rate_check(
  p_user_id uuid,
  p_api_key_id uuid,
  p_channel text,
  p_tool_name text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  wait_seconds integer;
  recent integer;
  oldest timestamptz;
begin
  -- REST requests count toward the request cap here; MCP requests count in check_access.
  if p_channel = 'rest' then
    wait_seconds := private.ai_agent_rate_hit('requests:' || p_user_id::text, 120);
    if wait_seconds is not null then
      return private.ai_agent_rate_limited(
        'Too many requests to GYMX2. You can send up to 120 a minute. Try again in '
          || private.ai_agent_wait_text(wait_seconds) || '.', wait_seconds);
    end if;
  end if;

  wait_seconds := private.ai_agent_rate_hit('tool_calls:' || p_user_id::text, 60);
  if wait_seconds is not null then
    return private.ai_agent_rate_limited(
      'You can make up to 60 AI agent tool calls a minute. Try again in '
        || private.ai_agent_wait_text(wait_seconds) || '.', wait_seconds);
  end if;

  wait_seconds := private.ai_agent_rate_hit('key_tool:' || p_api_key_id::text || ':' || p_tool_name, 30);
  if wait_seconds is not null then
    return private.ai_agent_rate_limited(
      'This API key can call ' || p_tool_name || ' up to 30 times a minute. Try again in '
        || private.ai_agent_wait_text(wait_seconds) || '.', wait_seconds);
  end if;

  if p_tool_name in ('create_meal_plan_draft', 'update_meal_plan_draft') then
    select count(*) into recent from public.nutrition_meal_plans p
    where p.owner_id = p_user_id and p.source = 'ai_agent'
      and p.created_at > now() - interval '1 hour';
    if recent >= 20 then
      select p.created_at into oldest from public.nutrition_meal_plans p
      where p.owner_id = p_user_id and p.source = 'ai_agent'
        and p.created_at > now() - interval '1 hour'
      order by p.created_at asc
      offset recent - 20 limit 1;
      wait_seconds := greatest(1, ceil(extract(epoch from (oldest + interval '1 hour' - now())))::integer);
      return private.ai_agent_rate_limited(
        'You can create up to 20 AI drafts per hour. Try again in '
          || private.ai_agent_wait_text(wait_seconds) || '.', wait_seconds);
    end if;
  end if;

  if p_tool_name = 'request_food' then
    select count(*) into recent from public.ai_agent_food_requests r
    where r.owner_id = p_user_id and r.created_at > now() - interval '1 day';
    if recent >= 20 then
      select r.created_at into oldest from public.ai_agent_food_requests r
      where r.owner_id = p_user_id and r.created_at > now() - interval '1 day'
      order by r.created_at asc
      offset recent - 20 limit 1;
      wait_seconds := greatest(1, ceil(extract(epoch from (oldest + interval '1 day' - now())))::integer);
      return private.ai_agent_rate_limited(
        'You can send up to 20 food requests a day. Try again in '
          || private.ai_agent_wait_text(wait_seconds) || '.', wait_seconds);
    end if;
  end if;

  return null;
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
      'Only approved GYMX2 Nutritionists can use the AI agent connector.'
    when 'nutritionist_disabled' then
      'AI agent access is turned off for your GYMX2 account. Contact GYMX2 support to turn it on.'
    when 'invalid_input' then
      'The request had an invalid value. Check the tool inputs and try again.'
    when 'not_found' then
      'Nothing with that ID is available to you.'
    when 'rate_limited' then
      'Too many requests to GYMX2. Wait a minute and try again.'
    else 'The request could not be completed.'
  end;
$$;

-- Shared front door for every tool, now with rate limits after the access checks.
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

-- Per-request gate for the MCP endpoint, now counting toward the request cap.
create or replace function public.ai_agent_check_access(p_api_key text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  principal record;
  wait_seconds integer;
begin
  select * into principal from private.ai_agent_resolve_api_key(p_api_key);
  if principal.denial <> 'ok' then
    return private.ai_agent_error(principal.denial);
  end if;
  wait_seconds := private.ai_agent_rate_hit('requests:' || principal.user_id::text, 120);
  if wait_seconds is not null then
    return private.ai_agent_rate_limited(
      'Too many requests to GYMX2. You can send up to 120 a minute. Try again in '
        || private.ai_agent_wait_text(wait_seconds) || '.', wait_seconds);
  end if;
  return private.ai_agent_ok(jsonb_build_object('user_id', principal.user_id));
end;
$$;

revoke all on function
  private.ai_agent_wait_text(integer),
  private.ai_agent_rate_limited(text, integer),
  private.ai_agent_rate_hit(text, integer),
  private.ai_agent_rate_check(uuid, uuid, text, text),
  private.ai_agent_denial_message(text),
  private.ai_agent_begin_call(text, text, text)
from public, anon, authenticated, service_role;

revoke all on function public.ai_agent_check_access(text)
from public, anon, authenticated, service_role;
grant execute on function public.ai_agent_check_access(text) to anon;
