-- Phase 1 plan metadata and bounded, untrusted request staging only.
-- nutrition_meal_plans.revision remains the existing compare-and-swap revision;
-- `version` below is lineage metadata and is not used for concurrency control.
alter table public.nutrition_meal_plans
  add column source text not null default 'builder'
    check (source in ('builder', 'ai_agent')),
  add column ai_connection_id uuid,
  add column version integer not null default 1 check (version > 0),
  add column parent_plan_id uuid;

alter table public.nutrition_meal_plans
  add constraint nutrition_meal_plans_ai_connection_owner_fkey
    foreign key (ai_connection_id, owner_id)
    references public.ai_agent_connections (id, user_id)
    on delete set null (ai_connection_id),
  add constraint nutrition_meal_plans_parent_owner_fkey
    foreign key (parent_plan_id, owner_id)
    references public.nutrition_meal_plans (id, owner_id)
    on delete set null (parent_plan_id),
  add constraint nutrition_meal_plans_builder_has_no_ai_connection_check
    check (source = 'ai_agent' or ai_connection_id is null),
  add constraint nutrition_meal_plans_parent_not_self_check
    check (parent_plan_id is null or parent_plan_id <> id);
create index nutrition_meal_plans_parent_owner_idx
  on public.nutrition_meal_plans (owner_id, parent_plan_id)
  where parent_plan_id is not null;
create index nutrition_meal_plans_ai_connection_owner_idx
  on public.nutrition_meal_plans (owner_id, ai_connection_id)
  where ai_connection_id is not null;

comment on column public.nutrition_meal_plans.source is
  'Untrusted provenance label. AI-agent use remains disabled until a separately reviewed authenticated writer exists.';
comment on column public.nutrition_meal_plans.version is
  'Plan lineage version; nutrition_meal_plans.revision remains the mutable CAS revision.';
comment on column public.nutrition_meal_plans.parent_plan_id is
  'Same-owner lineage parent. Deleting the parent clears this reference without deleting the child.';

create function private.ai_agent_plan_payload_has_bounded_shape(value jsonb)
returns boolean
language sql immutable strict parallel safe
set search_path = pg_catalog
as $function$
  select case when jsonb_typeof(value) = 'object' then
    octet_length(value::text) <= 262144
    and value ? 'days'
    and jsonb_typeof(value -> 'days') = 'array'
    and not exists (
      select 1
      from jsonb_object_keys(value) as entry(key)
      where entry.key not in (
        'title', 'description', 'goal', 'target_kcal_per_day', 'target_macros',
        'duration_days', 'dietary_tags', 'member_id', 'days', 'notes'
      )
    )
    and case when value ? 'title'
      then jsonb_typeof(value -> 'title') = 'string' else true end
    and case when value ? 'description'
      then jsonb_typeof(value -> 'description') = 'string' else true end
    and case when value ? 'goal'
      then jsonb_typeof(value -> 'goal') = 'string' else true end
    and case when value ? 'target_kcal_per_day'
      then jsonb_typeof(value -> 'target_kcal_per_day') = 'number' else true end
    and case when value ? 'target_macros'
      then jsonb_typeof(value -> 'target_macros') = 'object' else true end
    and case when value ? 'duration_days'
      then jsonb_typeof(value -> 'duration_days') = 'number' else true end
    and case when value ? 'dietary_tags'
      then jsonb_typeof(value -> 'dietary_tags') = 'array' else true end
    and case when value ? 'member_id'
      then jsonb_typeof(value -> 'member_id') in ('string', 'null') else true end
    and case when value ? 'notes'
      then jsonb_typeof(value -> 'notes') = 'string' else true end
  else false end
$function$;

create table public.ai_agent_plan_draft_payloads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  plan_id uuid not null,
  connection_id uuid not null,
  -- Snapshot only; deliberately not an FK to mutable nutrition_meal_plans.revision.
  expected_plan_revision integer not null check (expected_plan_revision > 0),
  payload jsonb not null check (private.ai_agent_plan_payload_has_bounded_shape(payload)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_agent_plan_draft_payloads_plan_owner_fkey
    foreign key (plan_id, owner_id)
    references public.nutrition_meal_plans (id, owner_id) on delete cascade,
  constraint ai_agent_plan_draft_payloads_connection_owner_fkey
    foreign key (connection_id, owner_id)
    references public.ai_agent_connections (id, user_id) on delete cascade
);
create index ai_agent_plan_draft_payloads_owner_plan_created_idx
  on public.ai_agent_plan_draft_payloads (owner_id, plan_id, created_at desc, id);

comment on table public.ai_agent_plan_draft_payloads is
  'Bounded untrusted request staging only. No current builder, assignment, snapshot, or nutrition calculation consumes these payloads.';
comment on column public.ai_agent_plan_draft_payloads.expected_plan_revision is
  'Positive CAS snapshot for a later validator; intentionally not an FK to the plan revision.';
comment on column public.ai_agent_plan_draft_payloads.payload is
  'Untrusted bounded request data, not validated facts or an authoritative meal-plan snapshot.';

alter table public.ai_agent_plan_draft_payloads enable row level security;
revoke all privileges on table public.ai_agent_plan_draft_payloads
  from public, anon, authenticated, service_role;
revoke all privileges on function private.ai_agent_plan_payload_has_bounded_shape(jsonb)
  from public, anon, authenticated, service_role;