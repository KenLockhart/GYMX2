-- Phase 1 AI-agent foundation only. All connector and member-data controls start off.
-- No authentication flow, credential issuer, application writer, or tool grant is added here.

create table public.ai_agent_connector_controls (
  singleton boolean primary key default true check (singleton),
  connector_enabled boolean not null default false,
  member_data_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.ai_agent_connector_controls (singleton) values (true);

create table public.ai_agent_nutritionist_controls (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  ai_agent_disabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.ai_agent_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  client_id text not null check (char_length(btrim(client_id)) between 1 and 200),
  client_name text not null check (char_length(btrim(client_name)) between 1 and 120),
  auth_type text not null check (auth_type in ('oauth', 'api_key')),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  unique (id, user_id),
  unique (id, user_id, auth_type)
);
create index ai_agent_connections_user_created_idx
  on public.ai_agent_connections (user_id, created_at desc);

create table public.ai_agent_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  connection_id uuid not null,
  connection_auth_type text not null default 'api_key'
    check (connection_auth_type = 'api_key'),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  last_four text not null check (last_four ~ '^[A-Za-z0-9]{4}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  unique (id, user_id),
  constraint ai_agent_api_keys_connection_owner_fkey
    foreign key (connection_id, user_id, connection_auth_type)
    references public.ai_agent_connections (id, user_id, auth_type) on delete cascade
);
create index ai_agent_api_keys_owner_created_idx
  on public.ai_agent_api_keys (user_id, created_at desc);

-- Consent is separate from member_intakes.consent_at and intake_coach_access.
-- Deleting the exact coach-member relationship deletes the consent, so reconnecting starts off.
create table public.member_ai_agent_consents (
  coach_id uuid not null,
  member_id uuid not null,
  allow_ai_agent_access boolean not null default false,
  consent_version integer not null default 1 check (consent_version > 0),
  consented_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (coach_id, member_id),
  constraint member_ai_agent_consents_relationship_fkey
    foreign key (coach_id, member_id)
    references public.coach_members (coach_id, member_id) on delete cascade,
  check (
    (allow_ai_agent_access and consented_at is not null and revoked_at is null)
    or (not allow_ai_agent_access and (consented_at is null or revoked_at is not null))
  ),
  check (consented_at is not null or revoked_at is null)
);

-- Separate request staging: requested_fdc_id is not nutrition_foods.fdc_id and does
-- not create a usable food or change catalog provenance/allergen review state.
create table public.ai_agent_food_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  connection_id uuid not null,
  requested_name text not null check (char_length(btrim(requested_name)) between 1 and 160),
  requested_category text check (requested_category is null or char_length(btrim(requested_category)) between 1 and 80),
  reason text not null default '' check (char_length(reason) <= 1000),
  requested_fdc_id bigint check (requested_fdc_id is null or requested_fdc_id > 0),
  created_at timestamptz not null default now(),
  constraint ai_agent_food_requests_connection_owner_fkey
    foreign key (connection_id, owner_id)
    references public.ai_agent_connections (id, user_id) on delete cascade
);
create index ai_agent_food_requests_owner_created_idx
  on public.ai_agent_food_requests (owner_id, created_at desc);

-- Audit IDs intentionally have no foreign keys: account/member/plan deletion must not
-- block deletion or mutate retained audit rows. The typed summary excludes free text.
create function private.ai_agent_audit_summary_is_safe(value jsonb)
returns boolean
language sql immutable strict parallel safe
set search_path = pg_catalog
as $function$
  select case when jsonb_typeof(value) = 'object' then
    not exists (
      select 1
      from jsonb_each(value) as entry(key, item)
      where case entry.key
        when 'query_length' then case when jsonb_typeof(entry.item) = 'number'
          then (entry.item #>> '{}')::numeric between 0 and 500 else false end
        when 'result_count' then case when jsonb_typeof(entry.item) = 'number'
          then (entry.item #>> '{}')::numeric between 0 and 25 else false end
        when 'limit' then case when jsonb_typeof(entry.item) = 'number'
          then (entry.item #>> '{}')::numeric between 1 and 25 else false end
        when 'item_count' then case when jsonb_typeof(entry.item) = 'number'
          then (entry.item #>> '{}')::numeric between 0 and 1000 else false end
        when 'duration_days' then case when jsonb_typeof(entry.item) = 'number'
          then (entry.item #>> '{}')::numeric between 1 and 28 else false end
        when 'has_member_id' then jsonb_typeof(entry.item) = 'boolean'
        when 'has_food_request' then jsonb_typeof(entry.item) = 'boolean'
        else false
      end is not true
    )
  else false end
$function$;

create table public.ai_agent_audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  connection_id uuid,
  api_key_id uuid,
  channel text not null check (channel in ('mcp', 'rest')),
  tool_name text not null check (tool_name in (
    'whoami', 'search_foods', 'get_food', 'request_food',
    'search_recipes', 'get_recipe', 'create_recipe', 'list_my_members',
    'get_member_context', 'list_my_meal_plans', 'get_meal_plan',
    'validate_meal_plan', 'create_meal_plan_draft', 'update_meal_plan_draft'
  )),
  target_member_id uuid,
  target_plan_id uuid,
  status text not null check (status in ('ok', 'denied', 'error')),
  args_summary jsonb not null default '{}'::jsonb
    check (private.ai_agent_audit_summary_is_safe(args_summary)),
  created_at timestamptz not null default now(),
  check (user_id is not null or status in ('denied', 'error'))
);
create index ai_agent_audit_log_created_idx
  on public.ai_agent_audit_log (created_at desc, id);
create index ai_agent_audit_log_user_created_idx
  on public.ai_agent_audit_log (user_id, created_at desc, id);

create function private.prevent_ai_agent_audit_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  raise exception 'AI agent audit events are append-only' using errcode = '55000';
end;
$function$;
create trigger ai_agent_audit_log_no_update_delete
before update or delete on public.ai_agent_audit_log
for each row execute function private.prevent_ai_agent_audit_mutation();
create trigger ai_agent_audit_log_no_truncate
before truncate on public.ai_agent_audit_log
for each statement execute function private.prevent_ai_agent_audit_mutation();

alter table public.ai_agent_connector_controls enable row level security;
alter table public.ai_agent_nutritionist_controls enable row level security;
alter table public.ai_agent_connections enable row level security;
alter table public.ai_agent_api_keys enable row level security;
alter table public.member_ai_agent_consents enable row level security;
alter table public.ai_agent_food_requests enable row level security;
alter table public.ai_agent_audit_log enable row level security;

-- Explicitly remove any project default grants, including service_role. Phase 1 has
-- no client-readable or writable connector tables and defines no RLS policies.
revoke all privileges on table
  public.ai_agent_connector_controls,
  public.ai_agent_nutritionist_controls,
  public.ai_agent_connections,
  public.ai_agent_api_keys,
  public.member_ai_agent_consents,
  public.ai_agent_food_requests,
  public.ai_agent_audit_log
from public, anon, authenticated, service_role;
revoke all privileges on function private.ai_agent_audit_summary_is_safe(jsonb)
  from public, anon, authenticated, service_role;
revoke all privileges on function private.prevent_ai_agent_audit_mutation()
  from public, anon, authenticated, service_role;