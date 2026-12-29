-- Social sharing foundation, PR A.
-- This migration creates private configuration and immutable content history only.
-- No share destinations, media storage, attribution, or executable share links exist here.

create table public.sharing_campaigns (
  id uuid primary key default gen_random_uuid(),
  campaign_key text not null unique
    check (campaign_key ~ '^[a-z0-9][a-z0-9_-]{1,62}$'),
  status text not null default 'draft'
    check (status in ('draft', 'active', 'paused', 'archived')),
  starts_at timestamptz,
  ends_at timestamptz,
  published_version_no integer,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (starts_at is null or ends_at is null or starts_at < ends_at),
  check (status <> 'active' or published_version_no is not null)
);

create table public.sharing_message_templates (
  id uuid primary key default gen_random_uuid(),
  template_key text not null unique
    check (template_key ~ '^[a-z0-9][a-z0-9_-]{1,62}$'),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp()
);

create table public.sharing_message_template_versions (
  template_id uuid not null references public.sharing_message_templates(id) on delete restrict,
  version_no integer not null check (version_no > 0),
  body_text text not null check (char_length(body_text) <= 8000 and char_length(btrim(body_text)) > 0),
  variable_keys text[] not null default '{}',
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (template_id, version_no),
  check (variable_keys <@ array['campaign_title']::text[])
);

create table public.sharing_campaign_versions (
  id uuid not null unique default gen_random_uuid(),
  campaign_id uuid not null references public.sharing_campaigns(id) on delete restrict,
  version_no integer not null check (version_no > 0),
  title text not null check (char_length(title) <= 160 and char_length(btrim(title)) > 0),
  summary text not null default '' check (char_length(summary) <= 1000),
  message_snapshot text not null check (char_length(message_snapshot) <= 8000 and char_length(btrim(message_snapshot)) > 0),
  template_id uuid,
  template_version_no integer,
  -- Sharing remains unavailable until a separately approved disclosure decision exists.
  disclosure_state text not null default 'unavailable_pending_review'
    check (disclosure_state in ('unavailable_pending_review', 'approved')),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (campaign_id, version_no),
  check ((template_id is null) = (template_version_no is null)),
  foreign key (template_id, template_version_no)
    references public.sharing_message_template_versions(template_id, version_no)
    on delete restrict
);

alter table public.sharing_campaigns
  add constraint sharing_campaign_published_version_fk
  foreign key (id, published_version_no)
  references public.sharing_campaign_versions(campaign_id, version_no)
  on delete restrict;

create table public.sharing_campaign_audiences (
  campaign_id uuid not null references public.sharing_campaigns(id) on delete restrict,
  audience_key text not null
    check (audience_key in ('member', 'coach', 'nutritionist', 'dual', 'affiliate')),
  effect text not null check (effect in ('include', 'exclude')),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (campaign_id, audience_key)
);

create table public.sharing_campaign_credential_rules (
  rule_id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.sharing_campaigns(id) on delete restrict,
  rule_type text not null check (rule_type in (
    'verified_coach_credential', 'verified_nutrition_authorization', 'credential_kind'
  )),
  credential_kind text check (credential_kind in (
    'certification', 'cpr_aed', 'education', 'license', 'insurance', 'continuing_ed'
  )),
  professional_classification text check (professional_classification in (
    'fitness_trainer', 'nutritionist', 'certified_nutrition_coach',
    'registered_dietitian', 'licensed_dietitian_nutritionist', 'sports_nutrition'
  )),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  unique nulls not distinct
    (campaign_id, rule_type, credential_kind, professional_classification),
  check ((
    (rule_type = 'verified_coach_credential'
      and credential_kind is null
      and professional_classification = 'fitness_trainer')
    or (rule_type = 'verified_nutrition_authorization'
      and credential_kind is null
      and (professional_classification is null or professional_classification in (
          'nutritionist', 'certified_nutrition_coach', 'registered_dietitian',
          'licensed_dietitian_nutritionist', 'sports_nutrition'
        )))
    or (rule_type = 'credential_kind'
      and credential_kind is not null)
  ) is true)
);

create table public.sharing_channels (
  channel_key text primary key
    check (channel_key in (
      'facebook', 'instagram', 'tiktok', 'x', 'linkedin', 'threads', 'whatsapp',
      'telegram', 'pinterest', 'snapchat', 'email', 'sms', 'native', 'copy_link'
    )),
  sort_order smallint not null unique check (sort_order > 0)
);

insert into public.sharing_channels (channel_key, sort_order) values
  ('facebook', 1), ('instagram', 2), ('tiktok', 3), ('x', 4), ('linkedin', 5),
  ('threads', 6), ('whatsapp', 7), ('telegram', 8), ('pinterest', 9),
  ('snapchat', 10), ('email', 11), ('sms', 12), ('native', 13), ('copy_link', 14);

create table public.sharing_campaign_channels (
  campaign_id uuid not null references public.sharing_campaigns(id) on delete restrict,
  channel_key text not null references public.sharing_channels(channel_key) on delete restrict,
  enabled boolean not null default false,
  quick_share boolean not null default false,
  copy_message_share boolean not null default false,
  native_share boolean not null default false,
  copy_link boolean not null default false,
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (campaign_id, channel_key)
);

create table public.sharing_feature_registry (
  flag_key text primary key check (flag_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  default_enabled boolean not null,
  allowed_scopes text[] not null,
  check (cardinality(allowed_scopes) > 0),
  check (allowed_scopes <@ array['global', 'role', 'channel', 'campaign', 'user']::text[])
);

insert into public.sharing_feature_registry (flag_key, default_enabled, allowed_scopes) values
  ('engine', false, array['global', 'role', 'user']),
  ('campaign_library', true, array['global', 'role', 'user']),
  ('channel_enabled', false, array['global', 'role', 'channel', 'campaign', 'user']),
  ('quick_share', false, array['global', 'role', 'channel', 'campaign', 'user']),
  ('copy_message_share', false, array['global', 'role', 'channel', 'campaign', 'user']),
  ('native_share', false, array['global', 'role', 'channel', 'campaign', 'user']),
  ('copy_link', false, array['global', 'role', 'channel', 'campaign', 'user']);

create table public.sharing_feature_overrides (
  flag_key text not null references public.sharing_feature_registry(flag_key) on delete restrict,
  scope_type text not null check (scope_type in ('global', 'role', 'channel', 'campaign', 'user')),
  scope_key text not null,
  enabled boolean not null,
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (flag_key, scope_type, scope_key),
  check ((scope_type = 'global' and scope_key = '') or (scope_type <> 'global' and scope_key <> ''))
);

create index sharing_campaigns_active_idx
  on public.sharing_campaigns (created_at desc, id desc)
  where status in ('active', 'scheduled');
create index sharing_campaign_audiences_lookup_idx
  on public.sharing_campaign_audiences (audience_key, campaign_id, effect);
create index sharing_feature_overrides_scope_idx
  on public.sharing_feature_overrides (scope_type, scope_key, flag_key);

create table private.sharing_admin_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  action_key text not null check (char_length(action_key) between 1 and 80),
  object_type text not null check (char_length(object_type) between 1 and 80),
  object_id text not null check (char_length(object_id) between 1 and 160),
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default clock_timestamp()
);

-- All configuration and audit rows are reachable only through narrow RPCs.
alter table public.sharing_campaigns enable row level security;
alter table public.sharing_campaigns force row level security;
alter table public.sharing_message_templates enable row level security;
alter table public.sharing_message_templates force row level security;
alter table public.sharing_message_template_versions enable row level security;
alter table public.sharing_message_template_versions force row level security;
alter table public.sharing_campaign_versions enable row level security;
alter table public.sharing_campaign_versions force row level security;
alter table public.sharing_campaign_audiences enable row level security;
alter table public.sharing_campaign_audiences force row level security;
alter table public.sharing_campaign_credential_rules enable row level security;
alter table public.sharing_campaign_credential_rules force row level security;
alter table public.sharing_channels enable row level security;
alter table public.sharing_channels force row level security;
alter table public.sharing_campaign_channels enable row level security;
alter table public.sharing_campaign_channels force row level security;
alter table public.sharing_feature_registry enable row level security;
alter table public.sharing_feature_registry force row level security;
alter table public.sharing_feature_overrides enable row level security;
alter table public.sharing_feature_overrides force row level security;
alter table private.sharing_admin_audit enable row level security;
alter table private.sharing_admin_audit force row level security;

revoke all on table
  public.sharing_campaigns,
  public.sharing_message_templates,
  public.sharing_message_template_versions,
  public.sharing_campaign_versions,
  public.sharing_campaign_audiences,
  public.sharing_campaign_credential_rules,
  public.sharing_channels,
  public.sharing_campaign_channels,
  public.sharing_feature_registry,
  public.sharing_feature_overrides
from public, anon, authenticated, service_role;
revoke all on table private.sharing_admin_audit from public, anon, authenticated, service_role;

create function private.sharing_reject_immutable_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Sharing history is append-only' using errcode = '55000';
end;
$$;
revoke all on function private.sharing_reject_immutable_change() from public, anon, authenticated, service_role;

create trigger sharing_templates_immutable_row
  before update or delete on public.sharing_message_templates
  for each row execute function private.sharing_reject_immutable_change();
create trigger sharing_templates_immutable_truncate
  before truncate on public.sharing_message_templates
  for each statement execute function private.sharing_reject_immutable_change();
create trigger sharing_template_versions_immutable_row
  before update or delete on public.sharing_message_template_versions
  for each row execute function private.sharing_reject_immutable_change();
create trigger sharing_template_versions_immutable_truncate
  before truncate on public.sharing_message_template_versions
  for each statement execute function private.sharing_reject_immutable_change();
create trigger sharing_campaign_versions_immutable_row
  before update or delete on public.sharing_campaign_versions
  for each row execute function private.sharing_reject_immutable_change();
create trigger sharing_campaign_versions_immutable_truncate
  before truncate on public.sharing_campaign_versions
  for each statement execute function private.sharing_reject_immutable_change();

create function private.sharing_stamp_admin_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  new.actor_id := (select auth.uid());
  new.created_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function private.sharing_stamp_admin_audit() from public, anon, authenticated, service_role;

create function private.sharing_reject_audit_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Sharing audit history is append-only' using errcode = '55000';
end;
$$;
revoke all on function private.sharing_reject_audit_mutation() from public, anon, authenticated, service_role;

create trigger sharing_admin_audit_stamp
  before insert on private.sharing_admin_audit
  for each row execute function private.sharing_stamp_admin_audit();
create trigger sharing_admin_audit_immutable_row
  before update or delete on private.sharing_admin_audit
  for each row execute function private.sharing_reject_audit_mutation();
create trigger sharing_admin_audit_immutable_truncate
  before truncate on private.sharing_admin_audit
  for each statement execute function private.sharing_reject_audit_mutation();

-- The campaign API includes explicit lifecycle states while retaining the original checks.
alter table public.sharing_campaigns
  drop constraint sharing_campaigns_status_check,
  add constraint sharing_campaigns_status_check
    check (status in ('draft', 'scheduled', 'active', 'paused', 'expired', 'archived')),
  add constraint sharing_campaigns_scheduled_version_check
    check (status <> 'scheduled' or published_version_no is not null),
  add constraint sharing_campaigns_scheduled_start_check
    check (status <> 'scheduled' or starts_at is not null);

alter table private.sharing_admin_audit
  add column reason text check (reason is null or (char_length(reason) <= 500 and char_length(btrim(reason)) > 0)),
  add column internal_note text check (internal_note is null or char_length(internal_note) <= 2000);

-- Templates are plain text. The sole supported placeholder is {{campaign_title}}.
create function private.sharing_validate_template(p_body text)
returns text[]
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  body_without_allowed_variable text;
begin
  if p_body is null or char_length(p_body) > 8000 or char_length(btrim(p_body)) = 0 then
    raise exception 'Template text must contain 1 to 8000 characters' using errcode = '22023';
  end if;
  body_without_allowed_variable := replace(p_body, '{{campaign_title}}', '');
  if body_without_allowed_variable ~ '[{}]' then
    raise exception 'Template contains a malformed or unsupported variable' using errcode = '22023';
  end if;
  if position('{{campaign_title}}' in p_body) > 0 then
    return array['campaign_title']::text[];
  end if;
  return array[]::text[];
end;
$$;
revoke all on function private.sharing_validate_template(text) from public, anon, authenticated, service_role;

create function private.sharing_write_admin_audit(
  p_action_key text,
  p_object_type text,
  p_object_id text,
  p_old_value jsonb,
  p_new_value jsonb,
  p_reason text,
  p_internal_note text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_reason is not null and (char_length(p_reason) > 500 or char_length(btrim(p_reason)) = 0) then
    raise exception 'Reason must be 1 to 500 characters' using errcode = '22023';
  end if;
  if p_internal_note is not null and char_length(p_internal_note) > 2000 then
    raise exception 'Internal note must be at most 2000 characters' using errcode = '22023';
  end if;
  insert into private.sharing_admin_audit (
    actor_id, action_key, object_type, object_id, old_value, new_value, reason, internal_note
  ) values (
    (select auth.uid()), p_action_key, p_object_type, p_object_id,
    p_old_value, p_new_value, p_reason, p_internal_note
  );
end;
$$;
revoke all on function private.sharing_write_admin_audit(text, text, text, jsonb, jsonb, text, text)
  from public, anon, authenticated, service_role;

create function public.admin_sharing_create_campaign(
  p_campaign_key text,
  p_starts_at timestamptz default null,
  p_ends_at timestamptz default null,
  p_reason text default null,
  p_internal_note text default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  new_id uuid;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_campaign_key is null or p_campaign_key !~ '^[a-z0-9][a-z0-9_-]{1,62}$'
    or (p_starts_at is not null and p_ends_at is not null and p_starts_at >= p_ends_at) then
    raise exception 'Invalid campaign key or schedule' using errcode = '22023';
  end if;
  insert into public.sharing_campaigns (campaign_key, starts_at, ends_at, created_by)
  values (p_campaign_key, p_starts_at, p_ends_at, caller)
  returning id into new_id;
  perform private.sharing_write_admin_audit(
    'campaign.create', 'campaign', new_id::text, null,
    jsonb_build_object('campaign_key', p_campaign_key, 'status', 'draft',
      'starts_at', p_starts_at, 'ends_at', p_ends_at), p_reason, p_internal_note
  );
  return new_id;
end;
$$;
revoke all on function public.admin_sharing_create_campaign(text, timestamptz, timestamptz, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_create_campaign(text, timestamptz, timestamptz, text, text)
  to authenticated;

create function public.admin_sharing_append_campaign_version(
  p_campaign_id uuid,
  p_expected_version integer,
  p_title text,
  p_summary text,
  p_message_text text,
  p_template_id uuid,
  p_template_version_no integer,
  p_reason text default null,
  p_internal_note text default null
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  current_version integer;
  new_version integer;
  frozen_message text;
  variables text[];
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_campaign_id is null or p_expected_version is null
    or p_title is null or char_length(p_title) > 160 or char_length(btrim(p_title)) = 0
    or char_length(coalesce(p_summary, '')) > 1000 then
    raise exception 'Invalid campaign version fields' using errcode = '22023';
  end if;
  if (p_template_id is null) <> (p_template_version_no is null) then
    raise exception 'Template id and version must be supplied together' using errcode = '22023';
  end if;

  perform 1 from public.sharing_campaigns c where c.id = p_campaign_id for update;
  if not found then
    raise exception 'Campaign not found' using errcode = 'P0002';
  end if;
  select coalesce(max(v.version_no), 0) into current_version
  from public.sharing_campaign_versions v where v.campaign_id = p_campaign_id;
  if p_expected_version <> current_version then
    raise exception 'Campaign version changed; reload before appending' using errcode = '40001';
  end if;
  if current_version = 2147483647 then
    raise exception 'Campaign version sequence is exhausted' using errcode = '22003';
  end if;

  if p_template_id is null then
    if p_message_text is null then
      raise exception 'Provide message text or an immutable template version' using errcode = '22023';
    end if;
    frozen_message := p_message_text;
  else
    if p_message_text is not null then
      raise exception 'Provide either message text or a template version' using errcode = '22023';
    end if;
    select tv.body_text into frozen_message
    from public.sharing_message_template_versions tv
    where tv.template_id = p_template_id and tv.version_no = p_template_version_no;
    if not found then
      raise exception 'Template version not found' using errcode = 'P0002';
    end if;
  end if;
  variables := private.sharing_validate_template(frozen_message);

  new_version := current_version + 1;
  insert into public.sharing_campaign_versions (
    campaign_id, version_no, title, summary, message_snapshot,
    template_id, template_version_no, created_by
  ) values (
    p_campaign_id, new_version, p_title, coalesce(p_summary, ''), frozen_message,
    p_template_id, p_template_version_no, caller
  );
  perform private.sharing_write_admin_audit(
    'campaign.version.append', 'campaign', p_campaign_id::text,
    jsonb_build_object('latest_version', current_version),
    jsonb_build_object('version_no', new_version, 'title', p_title,
      'template_id', p_template_id, 'template_version_no', p_template_version_no,
      'variable_keys', variables, 'disclosure_state', 'unavailable_pending_review'),
    p_reason, p_internal_note
  );
  return new_version;
end;
$$;
revoke all on function public.admin_sharing_append_campaign_version(uuid, integer, text, text, text, uuid, integer, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_append_campaign_version(uuid, integer, text, text, text, uuid, integer, text, text)
  to authenticated;

create function public.admin_sharing_set_campaign_state(
  p_campaign_id uuid,
  p_published_version_no integer,
  p_status text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_reason text default null,
  p_internal_note text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  campaign_row public.sharing_campaigns%rowtype;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('draft', 'scheduled', 'active', 'paused', 'expired', 'archived')
    or (p_starts_at is not null and p_ends_at is not null and p_starts_at >= p_ends_at)
    or (p_status in ('active', 'scheduled') and p_published_version_no is null)
    or (p_status = 'scheduled' and p_starts_at is null) then
    raise exception 'Invalid campaign state or schedule' using errcode = '22023';
  end if;
  select * into campaign_row from public.sharing_campaigns c
  where c.id = p_campaign_id for update;
  if not found then
    raise exception 'Campaign not found' using errcode = 'P0002';
  end if;
  if p_published_version_no is not null and not exists (
    select 1 from public.sharing_campaign_versions v
    where v.campaign_id = p_campaign_id and v.version_no = p_published_version_no
  ) then
    raise exception 'Published version must belong to this campaign' using errcode = '22023';
  end if;
  update public.sharing_campaigns c
  set published_version_no = p_published_version_no,
      status = p_status,
      starts_at = p_starts_at,
      ends_at = p_ends_at,
      updated_at = clock_timestamp()
  where c.id = p_campaign_id;
  perform private.sharing_write_admin_audit(
    'campaign.state.set', 'campaign', p_campaign_id::text,
    jsonb_build_object('published_version_no', campaign_row.published_version_no,
      'status', campaign_row.status, 'starts_at', campaign_row.starts_at, 'ends_at', campaign_row.ends_at),
    jsonb_build_object('published_version_no', p_published_version_no,
      'status', p_status, 'starts_at', p_starts_at, 'ends_at', p_ends_at),
    p_reason, p_internal_note
  );
end;
$$;
revoke all on function public.admin_sharing_set_campaign_state(uuid, integer, text, timestamptz, timestamptz, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_set_campaign_state(uuid, integer, text, timestamptz, timestamptz, text, text)
  to authenticated;

create function public.admin_sharing_set_campaign_audience(
  p_campaign_id uuid,
  p_audience_key text,
  p_effect text,
  p_reason text default null,
  p_internal_note text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  old_effect text;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_audience_key is null or p_effect is null
    or p_audience_key not in ('member', 'coach', 'nutritionist', 'dual', 'affiliate')
    or p_effect not in ('include', 'exclude', 'clear') then
    raise exception 'Unknown audience or effect' using errcode = '22023';
  end if;
  perform 1 from public.sharing_campaigns c where c.id = p_campaign_id for update;
  if not found then raise exception 'Campaign not found' using errcode = 'P0002'; end if;
  select a.effect into old_effect from public.sharing_campaign_audiences a
  where a.campaign_id = p_campaign_id and a.audience_key = p_audience_key;
  if p_effect = 'clear' then
    delete from public.sharing_campaign_audiences a
    where a.campaign_id = p_campaign_id and a.audience_key = p_audience_key;
  else
    insert into public.sharing_campaign_audiences
      (campaign_id, audience_key, effect, updated_by, updated_at)
    values (p_campaign_id, p_audience_key, p_effect, caller, clock_timestamp())
    on conflict (campaign_id, audience_key) do update
      set effect = excluded.effect, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end if;
  perform private.sharing_write_admin_audit(
    'campaign.audience.set', 'campaign', p_campaign_id::text,
    jsonb_build_object('audience_key', p_audience_key, 'effect', old_effect),
    case when p_effect = 'clear' then null
      else jsonb_build_object('audience_key', p_audience_key, 'effect', p_effect) end,
    p_reason, p_internal_note
  );
end;
$$;
revoke all on function public.admin_sharing_set_campaign_audience(uuid, text, text, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_set_campaign_audience(uuid, text, text, text, text)
  to authenticated;

create function public.admin_sharing_set_credential_rule(
  p_campaign_id uuid,
  p_rule_type text,
  p_credential_kind text,
  p_professional_classification text,
  p_required boolean default true,
  p_reason text default null,
  p_internal_note text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  existed boolean;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_rule_type is null or p_required is null
    or p_rule_type not in ('verified_coach_credential', 'verified_nutrition_authorization', 'credential_kind')
    or (p_rule_type = 'verified_coach_credential' and
      (p_credential_kind is not null or p_professional_classification is distinct from 'fitness_trainer'))
    or (p_rule_type = 'verified_nutrition_authorization' and
      (p_credential_kind is not null or (p_professional_classification is not null and
       p_professional_classification not in ('nutritionist', 'certified_nutrition_coach',
         'registered_dietitian', 'licensed_dietitian_nutritionist', 'sports_nutrition'))))
    or (p_rule_type = 'credential_kind' and
      (p_credential_kind is null or p_credential_kind not in
       ('certification', 'cpr_aed', 'education', 'license', 'insurance', 'continuing_ed') or
       (p_professional_classification is not null and p_professional_classification not in
        ('fitness_trainer', 'nutritionist', 'certified_nutrition_coach', 'registered_dietitian',
         'licensed_dietitian_nutritionist', 'sports_nutrition')))) then
    raise exception 'Credential rule fields are inconsistent or unsupported' using errcode = '22023';
  end if;
  perform 1 from public.sharing_campaigns c where c.id = p_campaign_id for update;
  if not found then raise exception 'Campaign not found' using errcode = 'P0002'; end if;
  select exists (
    select 1 from public.sharing_campaign_credential_rules r
    where r.campaign_id = p_campaign_id and r.rule_type = p_rule_type
      and r.credential_kind is not distinct from p_credential_kind
      and r.professional_classification is not distinct from p_professional_classification
  ) into existed;
  if coalesce(p_required, true) then
    insert into public.sharing_campaign_credential_rules
      (campaign_id, rule_type, credential_kind, professional_classification, created_by)
    values (p_campaign_id, p_rule_type, p_credential_kind, p_professional_classification, caller)
    on conflict (campaign_id, rule_type, credential_kind, professional_classification) do nothing;
  else
    delete from public.sharing_campaign_credential_rules r
    where r.campaign_id = p_campaign_id and r.rule_type = p_rule_type
      and r.credential_kind is not distinct from p_credential_kind
      and r.professional_classification is not distinct from p_professional_classification;
  end if;
  perform private.sharing_write_admin_audit(
    'campaign.credential_rule.set', 'campaign', p_campaign_id::text,
    case when existed then jsonb_build_object('rule_type', p_rule_type,
      'credential_kind', p_credential_kind, 'professional_classification', p_professional_classification)
      else null end,
    case when coalesce(p_required, true) then jsonb_build_object('rule_type', p_rule_type,
      'credential_kind', p_credential_kind, 'professional_classification', p_professional_classification)
      else null end,
    p_reason, p_internal_note
  );
end;
$$;
revoke all on function public.admin_sharing_set_credential_rule(uuid, text, text, text, boolean, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_set_credential_rule(uuid, text, text, text, boolean, text, text)
  to authenticated;

create function public.admin_sharing_set_feature_override(
  p_flag_key text,
  p_scope_type text,
  p_scope_key text,
  p_enabled boolean,
  p_reason text default null,
  p_internal_note text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  allowed text[];
  old_enabled boolean;
  target_id uuid;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_flag_key is null or p_enabled is null then
    raise exception 'Feature key and state are required' using errcode = '22023';
  end if;
  select r.allowed_scopes into allowed from public.sharing_feature_registry r
  where r.flag_key = p_flag_key for update;
  if not found or p_scope_type is null or not (p_scope_type = any(allowed)) then
    raise exception 'Unknown feature flag or unsupported scope' using errcode = '22023';
  end if;
  if p_scope_key is null then
    raise exception 'Scope key is required' using errcode = '22023';
  elsif p_scope_type = 'global' and p_scope_key <> '' then
    raise exception 'Global scope key must be empty' using errcode = '22023';
  elsif p_scope_type = 'role' and p_scope_key not in
    ('member', 'coach', 'nutritionist', 'dual', 'affiliate') then
    raise exception 'Unknown role scope key' using errcode = '22023';
  elsif p_scope_type = 'channel' and not exists (
    select 1 from public.sharing_channels c where c.channel_key = p_scope_key
  ) then
    raise exception 'Unknown channel scope key' using errcode = '22023';
  elsif p_scope_type in ('campaign', 'user') then
    if p_scope_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Scope id must be a canonical UUID' using errcode = '22023';
    end if;
    target_id := p_scope_key::uuid;
    if p_scope_type = 'campaign' and not exists (
      select 1 from public.sharing_campaigns c where c.id = target_id
    ) then
      raise exception 'Unknown campaign scope id' using errcode = '22023';
    elsif p_scope_type = 'user' and not exists (
      select 1 from auth.users u where u.id = target_id
    ) then
      raise exception 'Unknown user scope id' using errcode = '22023';
    end if;
  end if;
  select o.enabled into old_enabled from public.sharing_feature_overrides o
  where o.flag_key = p_flag_key and o.scope_type = p_scope_type and o.scope_key = p_scope_key;
  insert into public.sharing_feature_overrides
    (flag_key, scope_type, scope_key, enabled, updated_by, updated_at)
  values (p_flag_key, p_scope_type, p_scope_key, p_enabled, caller, clock_timestamp())
  on conflict (flag_key, scope_type, scope_key) do update
    set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform private.sharing_write_admin_audit(
    'feature_override.set', 'feature_override', p_flag_key || ':' || p_scope_type || ':' || p_scope_key,
    case when old_enabled is null then null else jsonb_build_object('enabled', old_enabled) end,
    jsonb_build_object('enabled', p_enabled), p_reason, p_internal_note
  );
end;
$$;
revoke all on function public.admin_sharing_set_feature_override(text, text, text, boolean, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_set_feature_override(text, text, text, boolean, text, text)
  to authenticated;

create function public.admin_sharing_set_campaign_channel(
  p_campaign_id uuid,
  p_channel_key text,
  p_enabled boolean,
  p_quick_share boolean,
  p_copy_message_share boolean,
  p_native_share boolean,
  p_copy_link boolean,
  p_reason text default null,
  p_internal_note text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  old_config jsonb;
  new_config jsonb;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_campaign_id is null or p_channel_key is null or p_enabled is null
    or p_quick_share is null or p_copy_message_share is null or p_native_share is null or p_copy_link is null
    or not exists (select 1 from public.sharing_channels c where c.channel_key = p_channel_key) then
    raise exception 'Unknown channel or incomplete configuration' using errcode = '22023';
  end if;
  perform 1 from public.sharing_campaigns c where c.id = p_campaign_id for update;
  if not found then raise exception 'Campaign not found' using errcode = 'P0002'; end if;
  select jsonb_build_object('enabled', x.enabled, 'quick_share', x.quick_share,
      'copy_message_share', x.copy_message_share, 'native_share', x.native_share, 'copy_link', x.copy_link)
  into old_config from public.sharing_campaign_channels x
  where x.campaign_id = p_campaign_id and x.channel_key = p_channel_key;
  new_config := jsonb_build_object('enabled', p_enabled, 'quick_share', p_quick_share,
    'copy_message_share', p_copy_message_share, 'native_share', p_native_share, 'copy_link', p_copy_link);
  insert into public.sharing_campaign_channels
    (campaign_id, channel_key, enabled, quick_share, copy_message_share, native_share, copy_link, updated_by)
  values (p_campaign_id, p_channel_key, p_enabled, p_quick_share,
    p_copy_message_share, p_native_share, p_copy_link, caller)
  on conflict (campaign_id, channel_key) do update set
    enabled = excluded.enabled, quick_share = excluded.quick_share,
    copy_message_share = excluded.copy_message_share, native_share = excluded.native_share,
    copy_link = excluded.copy_link, updated_by = excluded.updated_by, updated_at = clock_timestamp();
  perform private.sharing_write_admin_audit(
    'campaign.channel.set', 'campaign_channel', p_campaign_id::text || ':' || p_channel_key,
    old_config, new_config, p_reason, p_internal_note
  );
end;
$$;
revoke all on function public.admin_sharing_set_campaign_channel(uuid, text, boolean, boolean, boolean, boolean, boolean, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_set_campaign_channel(uuid, text, boolean, boolean, boolean, boolean, boolean, text, text)
  to authenticated;

create function public.admin_sharing_create_template(
  p_template_key text,
  p_body_text text,
  p_reason text default null,
  p_internal_note text default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  template_id uuid;
  variables text[];
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_template_key is null or p_template_key !~ '^[a-z0-9][a-z0-9_-]{1,62}$' then
    raise exception 'Invalid template key' using errcode = '22023';
  end if;
  variables := private.sharing_validate_template(p_body_text);
  insert into public.sharing_message_templates (template_key, created_by)
  values (p_template_key, caller) returning id into template_id;
  insert into public.sharing_message_template_versions
    (template_id, version_no, body_text, variable_keys, created_by)
  values (template_id, 1, p_body_text, variables, caller);
  perform private.sharing_write_admin_audit(
    'template.create', 'template', template_id::text, null,
    jsonb_build_object('template_key', p_template_key, 'version_no', 1, 'variable_keys', variables),
    p_reason, p_internal_note
  );
  return template_id;
end;
$$;
revoke all on function public.admin_sharing_create_template(text, text, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_create_template(text, text, text, text)
  to authenticated;

create function public.admin_sharing_append_template_version(
  p_template_id uuid,
  p_expected_version integer,
  p_body_text text,
  p_reason text default null,
  p_internal_note text default null
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  current_version integer;
  new_version integer;
  variables text[];
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_template_id is null or p_expected_version is null then
    raise exception 'Template id and expected version are required' using errcode = '22023';
  end if;
  variables := private.sharing_validate_template(p_body_text);
  perform 1 from public.sharing_message_templates t where t.id = p_template_id for update;
  if not found then raise exception 'Template not found' using errcode = 'P0002'; end if;
  select coalesce(max(v.version_no), 0) into current_version
  from public.sharing_message_template_versions v where v.template_id = p_template_id;
  if p_expected_version <> current_version then
    raise exception 'Template version changed; reload before appending' using errcode = '40001';
  end if;
  if current_version = 2147483647 then
    raise exception 'Template version sequence is exhausted' using errcode = '22003';
  end if;
  new_version := current_version + 1;
  insert into public.sharing_message_template_versions
    (template_id, version_no, body_text, variable_keys, created_by)
  values (p_template_id, new_version, p_body_text, variables, caller);
  perform private.sharing_write_admin_audit(
    'template.version.append', 'template', p_template_id::text,
    jsonb_build_object('latest_version', current_version),
    jsonb_build_object('version_no', new_version, 'variable_keys', variables),
    p_reason, p_internal_note
  );
  return new_version;
end;
$$;
revoke all on function public.admin_sharing_append_template_version(uuid, integer, text, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_append_template_version(uuid, integer, text, text, text)
  to authenticated;

create function public.admin_sharing_list_campaigns(
  p_limit integer default 50,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  campaign_id uuid,
  campaign_key text,
  status text,
  starts_at timestamptz,
  ends_at timestamptz,
  published_version_no integer,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100
    or ((p_before_created_at is null) <> (p_before_id is null)) then
    raise exception 'Invalid campaign page cursor' using errcode = '22023';
  end if;
  return query
  select c.id, c.campaign_key, c.status, c.starts_at, c.ends_at, c.published_version_no, c.created_at
  from public.sharing_campaigns c
  where p_before_created_at is null or (c.created_at, c.id) < (p_before_created_at, p_before_id)
  order by c.created_at desc, c.id desc limit p_limit;
end;
$$;
revoke all on function public.admin_sharing_list_campaigns(integer, timestamptz, uuid)
  from public, anon, service_role;
grant execute on function public.admin_sharing_list_campaigns(integer, timestamptz, uuid)
  to authenticated;

create function public.admin_sharing_get_campaign_config(p_campaign_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  result jsonb;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.sharing_campaigns c where c.id = p_campaign_id) then
    raise exception 'Campaign not found' using errcode = 'P0002';
  end if;
  select jsonb_build_object(
    'campaign', (select to_jsonb(c) from public.sharing_campaigns c where c.id = p_campaign_id),
    'versions', coalesce((select jsonb_agg(to_jsonb(v) order by v.version_no)
      from public.sharing_campaign_versions v where v.campaign_id = p_campaign_id), '[]'::jsonb),
    'audiences', coalesce((select jsonb_agg(to_jsonb(a) order by a.audience_key)
      from public.sharing_campaign_audiences a where a.campaign_id = p_campaign_id), '[]'::jsonb),
    'credential_rules', coalesce((select jsonb_agg(to_jsonb(r) order by r.rule_type, r.credential_kind, r.professional_classification)
      from public.sharing_campaign_credential_rules r where r.campaign_id = p_campaign_id), '[]'::jsonb),
    'channels', coalesce((select jsonb_agg(to_jsonb(ch) order by ch.channel_key)
      from public.sharing_campaign_channels ch where ch.campaign_id = p_campaign_id), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.admin_sharing_get_campaign_config(uuid) from public, anon, service_role;
grant execute on function public.admin_sharing_get_campaign_config(uuid) to authenticated;

create function public.admin_sharing_list_templates(
  p_limit integer default 50,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns table (template_id uuid, template_key text, latest_version integer, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100
    or ((p_before_created_at is null) <> (p_before_id is null)) then
    raise exception 'Invalid template page cursor' using errcode = '22023';
  end if;
  return query
  select t.id, t.template_key,
    (select max(v.version_no) from public.sharing_message_template_versions v where v.template_id = t.id),
    t.created_at
  from public.sharing_message_templates t
  where p_before_created_at is null or (t.created_at, t.id) < (p_before_created_at, p_before_id)
  order by t.created_at desc, t.id desc limit p_limit;
end;
$$;
revoke all on function public.admin_sharing_list_templates(integer, timestamptz, uuid)
  from public, anon, service_role;
grant execute on function public.admin_sharing_list_templates(integer, timestamptz, uuid)
  to authenticated;

create function public.admin_sharing_get_template_config(p_template_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  result jsonb;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.sharing_message_templates t where t.id = p_template_id) then
    raise exception 'Template not found' using errcode = 'P0002';
  end if;
  select jsonb_build_object(
    'template', (select to_jsonb(t) from public.sharing_message_templates t where t.id = p_template_id),
    'versions', coalesce((select jsonb_agg(to_jsonb(v) order by v.version_no)
      from public.sharing_message_template_versions v where v.template_id = p_template_id), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.admin_sharing_get_template_config(uuid) from public, anon, service_role;
grant execute on function public.admin_sharing_get_template_config(uuid) to authenticated;

create function public.admin_sharing_list_feature_overrides(
  p_limit integer default 50,
  p_before_updated_at timestamptz default null,
  p_before_flag_key text default null,
  p_before_scope_type text default null,
  p_before_scope_key text default null
)
returns table (
  flag_key text,
  scope_type text,
  scope_key text,
  enabled boolean,
  updated_by uuid,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  no_cursor boolean;
  full_cursor boolean;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  no_cursor := p_before_updated_at is null and p_before_flag_key is null
    and p_before_scope_type is null and p_before_scope_key is null;
  full_cursor := p_before_updated_at is not null and p_before_flag_key is not null
    and p_before_scope_type is not null and p_before_scope_key is not null;
  if p_limit is null or p_limit not between 1 and 100 or not (no_cursor or full_cursor) then
    raise exception 'Invalid feature override page cursor' using errcode = '22023';
  end if;
  return query
  select o.flag_key, o.scope_type, o.scope_key, o.enabled, o.updated_by, o.updated_at
  from public.sharing_feature_overrides o
  where no_cursor or (o.updated_at, o.flag_key, o.scope_type, o.scope_key) <
    (p_before_updated_at, p_before_flag_key, p_before_scope_type, p_before_scope_key)
  order by o.updated_at desc, o.flag_key desc, o.scope_type desc, o.scope_key desc
  limit p_limit;
end;
$$;
revoke all on function public.admin_sharing_list_feature_overrides(integer, timestamptz, text, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_list_feature_overrides(integer, timestamptz, text, text, text)
  to authenticated;

create function public.admin_sharing_list_audit(
  p_limit integer default 50,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  audit_id uuid,
  actor_id uuid,
  action_key text,
  object_type text,
  object_id text,
  old_value jsonb,
  new_value jsonb,
  reason text,
  internal_note text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100
    or ((p_before_created_at is null) <> (p_before_id is null)) then
    raise exception 'Invalid audit page cursor' using errcode = '22023';
  end if;
  return query
  select a.id, a.actor_id, a.action_key, a.object_type, a.object_id,
    a.old_value, a.new_value, a.reason, a.internal_note, a.created_at
  from private.sharing_admin_audit a
  where p_before_created_at is null or (a.created_at, a.id) < (p_before_created_at, p_before_id)
  order by a.created_at desc, a.id desc limit p_limit;
end;
$$;
revoke all on function public.admin_sharing_list_audit(integer, timestamptz, uuid)
  from public, anon, service_role;
grant execute on function public.admin_sharing_list_audit(integer, timestamptz, uuid)
  to authenticated;

-- Private eligibility primitives. All external identity comes from auth.uid().
-- Separately reviewed content version. Only a decision recorded by an authenticated
-- Admin can authorize a version; the legacy draft disclosure column is informational.
create table private.sharing_version_reviews (
  review_no bigint generated always as identity primary key,
  version_id uuid not null references public.sharing_campaign_versions(id) on delete restrict,
  decision text not null check (decision in ('standard', 'commission', 'revoked')),
  reviewed_by uuid not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  reviewed_at timestamptz not null default clock_timestamp()
);
create index sharing_version_reviews_latest on private.sharing_version_reviews (version_id, review_no desc);
alter table private.sharing_version_reviews enable row level security;
alter table private.sharing_version_reviews force row level security;
revoke all on private.sharing_version_reviews from public, anon, authenticated, service_role;
create trigger sharing_version_reviews_immutable_row before update or delete
  on private.sharing_version_reviews for each row execute function private.sharing_reject_immutable_change();
create trigger sharing_version_reviews_immutable_truncate before truncate
  on private.sharing_version_reviews for each statement execute function private.sharing_reject_immutable_change();

create function private.sharing_review_decision(p_version_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select r.decision from private.sharing_version_reviews r
  where r.version_id = p_version_id order by r.review_no desc limit 1
$$;
revoke all on function private.sharing_review_decision(uuid) from public, anon, authenticated, service_role;

create function public.admin_sharing_review_version(
  p_campaign_id uuid, p_version_no integer, p_decision text, p_reason text
)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  version_id uuid;
  previous text;
begin
  if caller is null or not (select private.is_admin()) or not private.gymx2_signed_access() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('standard', 'commission', 'revoked')
     or p_reason is null or char_length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'A valid review decision and reason are required' using errcode = '22023';
  end if;
  -- Serialize decisions for one version without modifying immutable contents.
  perform 1 from public.sharing_campaigns c where c.id = p_campaign_id for update;
  select v.id into version_id from public.sharing_campaign_versions v
    where v.campaign_id = p_campaign_id and v.version_no = p_version_no;
  if version_id is null then raise exception 'Version not found' using errcode = 'P0002'; end if;
  previous := private.sharing_review_decision(version_id);
  insert into private.sharing_version_reviews(version_id, decision, reviewed_by, reason)
    values (version_id, p_decision, caller, btrim(p_reason));
  perform private.sharing_write_admin_audit('version.review', 'campaign_version', version_id::text,
    jsonb_build_object('decision', previous), jsonb_build_object('decision', p_decision), btrim(p_reason), null);
end;
$$;
revoke all on function public.admin_sharing_review_version(uuid, integer, text, text) from public, anon, service_role;
grant execute on function public.admin_sharing_review_version(uuid, integer, text, text) to authenticated;

create function public.admin_sharing_get_version_review(p_campaign_id uuid, p_version_no integer)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not (select private.is_admin()) or not private.gymx2_signed_access() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return (select private.sharing_review_decision(v.id) from public.sharing_campaign_versions v
    where v.campaign_id=p_campaign_id and v.version_no=p_version_no);
end;
$$;
revoke all on function public.admin_sharing_get_version_review(uuid,integer) from public, anon, service_role;
grant execute on function public.admin_sharing_get_version_review(uuid,integer) to authenticated;

create function private.sharing_audience_classes(p_user_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  account_role text;
  coach_requested boolean;
  classes text[] := array[]::text[];
  coach_ok boolean := false;
  nutrition_ok boolean := false;
  activation_gate_open boolean := false;
begin
  if p_user_id is null or not coalesce(private.gymx2_access_state(p_user_id) in ('paid','invite','house'), false)
    then return classes; end if;
  select p.role::text, p.coach_requested into account_role, coach_requested
  from public.profiles p where p.id = p_user_id;
  if not found or account_role in ('admin', 'moderator') then return classes; end if;
  if account_role = 'member'
    and (select private.has_platform_tier(p_user_id, 'regular'))
    and (not coach_requested or (select private.registration_plan(p_user_id)) is null) then
    classes := array_append(classes, 'member');
  elsif account_role = 'coach' then
    select not exists (
      select 1 from public.coach_activations a
      where a.coach_id = p_user_id and a.activated_at is null
    ) into activation_gate_open;
    if activation_gate_open then
      coach_ok := (select private.has_professional_capability(p_user_id, 'fitness_training'));
      nutrition_ok := (select private.has_professional_capability(p_user_id, 'nutrition_education'));
    end if;
    if coach_ok then classes := array_append(classes, 'coach'); end if;
    if nutrition_ok then classes := array_append(classes, 'nutritionist'); end if;
    if coach_ok and nutrition_ok then classes := array_append(classes, 'dual'); end if;
  end if;
  if exists (
    select 1 from public.affiliates a
    where a.user_id = p_user_id and a.status::text = 'approved' and a.removed_at is null
  ) then
    classes := array_append(classes, 'affiliate');
  end if;
  return classes;
end;
$$;
revoke all on function private.sharing_audience_classes(uuid) from public, anon, authenticated, service_role;

create function private.sharing_feature_enabled(
  p_flag_key text, p_user_id uuid, p_classes text[], p_campaign_id uuid, p_channel_key text
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  default_state boolean;
  global_state boolean;
  allowed text[];
begin
  select r.default_enabled, r.allowed_scopes into default_state, allowed
  from public.sharing_feature_registry r where r.flag_key = p_flag_key;
  if not found then raise exception 'Unknown sharing feature flag' using errcode = '22023'; end if;
  select o.enabled into global_state from public.sharing_feature_overrides o
  where o.flag_key = p_flag_key and o.scope_type = 'global' and o.scope_key = '';
  if found then
    if not global_state then return false; end if;
    default_state := true;
  end if;
  -- Lower-scope enables cannot override a false default or a global disable.
  if not default_state then return false; end if;
  return not exists (
    select 1 from public.sharing_feature_overrides o
    where o.flag_key = p_flag_key and not o.enabled
      and ((o.scope_type = 'role' and 'role' = any(allowed) and o.scope_key = any(coalesce(p_classes, array[]::text[])))
        or (o.scope_type = 'channel' and 'channel' = any(allowed) and o.scope_key = p_channel_key)
        or (o.scope_type = 'campaign' and 'campaign' = any(allowed) and o.scope_key = p_campaign_id::text)
        or (o.scope_type = 'user' and 'user' = any(allowed) and o.scope_key = p_user_id::text))
  );
end;
$$;
revoke all on function private.sharing_feature_enabled(text, uuid, text[], uuid, text)
  from public, anon, authenticated, service_role;

create function private.sharing_credential_rule_passes(
  p_user_id uuid, p_rule_type text, p_credential_kind text, p_classification text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_rule_type
    when 'verified_coach_credential' then exists (
      select 1 from public.coach_credentials cr
      where cr.coach_id = p_user_id
        and cr.kind in ('certification', 'license')
        and cr.status = 'verified'
        and (cr.expires_on is null or cr.expires_on >= current_date)
        and cr.professional_classification = 'fitness_trainer'
    )
    when 'verified_nutrition_authorization' then
      (select private.has_professional_capability(p_user_id, 'nutrition_education'))
      and (p_classification is null or exists (
        select 1
        from public.coach_professional_capabilities cap
        join public.coach_credentials cr
          on cr.id = cap.credential_id and cr.coach_id = cap.coach_id
         and cr.authorization_revision = cap.credential_revision
         and cr.professional_classification = cap.classification
         and cr.jurisdiction_country = cap.jurisdiction_country
         and cr.jurisdiction_region = cap.jurisdiction_region
        where cap.coach_id = p_user_id and cap.capability = 'nutrition_education'
          and cap.status = 'approved' and cap.classification = p_classification
          and cr.status = 'verified' and (cr.expires_on is null or cr.expires_on >= current_date)
          and cr.jurisdiction_country = 'US' and private.is_us_state_code(cr.jurisdiction_region)
      ))
    when 'credential_kind' then exists (
      select 1 from public.coach_credentials cr
      where cr.coach_id = p_user_id and cr.kind = p_credential_kind
        and cr.status = 'verified' and (cr.expires_on is null or cr.expires_on >= current_date)
        and (p_classification is null or cr.professional_classification = p_classification)
    )
    else false
  end;
$$;
revoke all on function private.sharing_credential_rule_passes(uuid, text, text, text)
  from public, anon, authenticated, service_role;

create function private.sharing_campaign_is_eligible(
  p_user_id uuid, p_campaign_id uuid, p_classes text[]
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  campaign_row public.sharing_campaigns%rowtype;
begin
  if p_user_id is null or coalesce(cardinality(p_classes), 0) = 0
    or not private.sharing_feature_enabled('engine', p_user_id, p_classes, p_campaign_id, null)
    or not private.sharing_feature_enabled('campaign_library', p_user_id, p_classes, p_campaign_id, null) then
    return false;
  end if;
  select c.* into campaign_row from public.sharing_campaigns c
  where c.id = p_campaign_id and c.status in ('active', 'scheduled')
    and (c.starts_at is null or c.starts_at <= statement_timestamp())
    and (c.ends_at is null or c.ends_at > statement_timestamp())
    and c.published_version_no is not null;
  if not found or not exists (
    select 1 from public.sharing_campaign_versions v
    where v.campaign_id = campaign_row.id and v.version_no = campaign_row.published_version_no
      and private.sharing_review_decision(v.id) in ('standard', 'commission')
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.sharing_campaign_audiences a
    where a.campaign_id = p_campaign_id and a.audience_key = any(p_classes) and a.effect = 'exclude'
  ) then
    return false;
  end if;
  if not exists (
    select 1 from public.sharing_campaign_audiences a
    where a.campaign_id = p_campaign_id and a.audience_key = any(p_classes) and a.effect = 'include'
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.sharing_campaign_credential_rules r
    where r.campaign_id = p_campaign_id
      and not private.sharing_credential_rule_passes(
        p_user_id, r.rule_type, r.credential_kind, r.professional_classification
      )
  ) then
    return false;
  end if;
  return true;
end;
$$;
revoke all on function private.sharing_campaign_is_eligible(uuid, uuid, text[])
  from public, anon, authenticated, service_role;

create function public.list_my_share_campaigns(
  p_limit integer default 25,
  p_before_created_at timestamptz default null,
  p_before_campaign_id uuid default null
)
returns table (
  campaign_id uuid,
  campaign_version_id uuid,
  version_no integer,
  title text,
  summary text,
  message_snapshot text,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  classes text[];
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_limit is null or p_limit not between 1 and 50
    or ((p_before_created_at is null) <> (p_before_campaign_id is null)) then
    raise exception 'Invalid campaign page cursor' using errcode = '22023';
  end if;
  classes := private.sharing_audience_classes(caller);
  if coalesce(cardinality(classes), 0) = 0
    or not private.sharing_feature_enabled('engine', caller, classes, null, null)
    or not private.sharing_feature_enabled('campaign_library', caller, classes, null, null) then
    return;
  end if;
  return query
  select c.id, v.id, v.version_no, v.title, v.summary, v.message_snapshot,
    c.starts_at, c.ends_at, c.created_at
  from public.sharing_campaigns c
  join public.sharing_campaign_versions v
    on v.campaign_id = c.id and v.version_no = c.published_version_no
  where private.sharing_campaign_is_eligible(caller, c.id, classes)
    and c.status in ('active', 'scheduled') and c.published_version_no is not null
    and (c.starts_at is null or c.starts_at <= statement_timestamp())
    and (c.ends_at is null or c.ends_at > statement_timestamp())
    and private.sharing_review_decision(v.id) in ('standard', 'commission')
    and (p_before_created_at is null or (c.created_at, c.id) < (p_before_created_at, p_before_campaign_id))
  order by c.created_at desc, c.id desc
  limit p_limit;
end;
$$;
revoke all on function public.list_my_share_campaigns(integer, timestamptz, uuid)
  from public, anon, service_role;
grant execute on function public.list_my_share_campaigns(integer, timestamptz, uuid)
  to authenticated;

create function public.list_my_share_campaign_channels(p_campaign_id uuid)
returns table (channel_key text, method_key text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  classes text[];
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  classes := private.sharing_audience_classes(caller);
  if not private.sharing_campaign_is_eligible(caller, p_campaign_id, classes) then return; end if;
  return query
  select cc.channel_key, methods.method_key
  from public.sharing_campaign_channels cc
  join public.sharing_channels ch on ch.channel_key = cc.channel_key
  cross join lateral (values
    ('quick_share'::text, cc.quick_share),
    ('copy_message_share'::text, cc.copy_message_share),
    ('native_share'::text, cc.native_share),
    ('copy_link'::text, cc.copy_link)
  ) as methods(method_key, campaign_enabled)
  where cc.campaign_id = p_campaign_id and cc.enabled and methods.campaign_enabled
    and private.sharing_feature_enabled('channel_enabled', caller, classes, p_campaign_id, cc.channel_key)
    and private.sharing_feature_enabled(methods.method_key, caller, classes, p_campaign_id, cc.channel_key)
  order by ch.sort_order, methods.method_key;
end;
$$;
revoke all on function public.list_my_share_campaign_channels(uuid) from public, anon, service_role;
grant execute on function public.list_my_share_campaign_channels(uuid) to authenticated;
