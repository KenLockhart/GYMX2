-- Social sharing foundation, PR A2 (stacked on 20261230100000_sharing_foundation.sql).
--
-- Adds, still inactive:
--   * the rest of the planned feature-switch inventory, with groups and descriptions for the
--     Admin screens (every new switch defaults off);
--   * campaign details (display name, internal description, category, priority, featured);
--   * immutable per-version content (headline, call to action, hashtags, same-site destination
--     path, Open Graph text) and captions per channel with numbered variations;
--   * Admin RPCs to append a version with content, set details, duplicate a campaign and preview a
--     campaign as an audience class; a user RPC that reads the content of an eligible campaign.
--
-- Not added here: disclosure approval (every version stays unavailable_pending_review), media,
-- external destinations, personalization variables beyond {{campaign_title}}, share links,
-- attribution, cookies and anything affiliate-, referral- or commission-related.

-- 1. Feature-switch inventory ---------------------------------------------------------------

alter table public.sharing_feature_registry
  add column flag_group text not null default 'core'
    check (flag_group in ('core', 'experience', 'placement', 'prompts', 'reporting', 'analytics')),
  add column description text not null default ''
    check (char_length(description) <= 300);

update public.sharing_feature_registry r set description = d.description
from (values
  ('engine', 'Master switch for the whole sharing engine.'),
  ('campaign_library', 'Users can browse the campaigns they are eligible for.'),
  ('channel_enabled', 'A social channel is offered. Scope by channel to turn one channel off.'),
  ('quick_share', 'Quick Share: share the branded link through a channel.'),
  ('copy_message_share', 'Copy Message & Share: copy the campaign message, then share.'),
  ('native_share', 'Native device share sheet where the device supports it.'),
  ('copy_link', 'Copy the campaign link.')
) as d(flag_key, description)
where r.flag_key = d.flag_key;

insert into public.sharing_feature_registry (flag_key, default_enabled, allowed_scopes, flag_group, description) values
  ('multiple_active_campaigns', false, array['global'], 'core',
    'More than one campaign may be offered at once. Off means only the highest-priority eligible campaign is offered.'),
  ('personalized_links', false, array['global', 'role', 'campaign'], 'core',
    'Links are generated per sharing user so their activity can be tracked.'),
  ('affiliate_referral_links', false, array['global', 'campaign'], 'core',
    'Eligible affiliates share with their own affiliate attribution. Does not affect existing /r/ links or any commission record.'),
  ('admin_directed_attribution', false, array['global', 'campaign'], 'core',
    'Admin-directed affiliate assignments apply to links shared by non-affiliates. Does not affect existing attribution records.'),
  ('favorite_channels', false, array['global', 'role', 'campaign', 'user'], 'experience',
    'Users can save favorite channels, shown first.'),
  ('share_again', false, array['global', 'role', 'campaign', 'user'], 'experience',
    'Return to a campaign and share through another channel.'),
  ('sharing_history', false, array['global', 'role', 'campaign', 'user'], 'experience',
    'Users can see their own sharing activity.'),
  ('platform_specific_media', false, array['global', 'role', 'campaign', 'user'], 'experience',
    'Offer media sized for the selected channel.'),
  ('media_downloads', false, array['global', 'role', 'campaign', 'user'], 'experience',
    'Users can download promotional media.'),
  ('caption_personalization', false, array['global', 'role', 'campaign', 'user'], 'experience',
    'Approved personalization variables are filled in captions.'),
  ('caption_editing', false, array['global', 'role', 'campaign', 'user'], 'experience',
    'Users may edit suggested captions. Required disclosures stay included.'),
  ('caption_variations', false, array['global', 'role', 'campaign', 'user'], 'experience',
    'Offer every caption variation. Off offers variation 1 only.'),
  ('placement_top_bar_icon', false, array['global', 'role', 'user'], 'placement',
    'Universal share icon in the top utility bar.'),
  ('placement_dashboard_card', false, array['global', 'role', 'user'], 'placement',
    'Promotional card on user dashboards.'),
  ('placement_sidebar', false, array['global', 'role', 'user'], 'placement',
    'Entry in the sidebar navigation.'),
  ('placement_onboarding', false, array['global', 'role', 'user'], 'placement',
    'Prompt on onboarding completion screens.'),
  ('placement_subscription_activation', false, array['global', 'role', 'user'], 'placement',
    'Prompt on subscription activation screens.'),
  ('placement_profile_completion', false, array['global', 'role', 'user'], 'placement',
    'Prompt on professional profile completion screens.'),
  ('placement_affiliate_dashboard', false, array['global', 'role', 'user'], 'placement',
    'Entry on the affiliate dashboard.'),
  ('placement_campaign_notifications', false, array['global', 'role', 'user'], 'placement',
    'Campaign notifications link to the sharing experience.'),
  ('placement_milestone_notifications', false, array['global', 'role', 'user'], 'placement',
    'Eligible milestone notifications link to the sharing experience.'),
  ('onboarding_prompts', false, array['global', 'role', 'user'], 'prompts',
    'Automated sharing prompts after onboarding events.'),
  ('milestone_prompts', false, array['global', 'role', 'user'], 'prompts',
    'Automated sharing prompts after milestones. Health milestones need the user''s consent.'),
  ('campaign_notifications', false, array['global', 'role', 'user'], 'prompts',
    'Notify eligible users about new campaigns.'),
  ('user_referral_reporting', false, array['global', 'role', 'user'], 'reporting',
    'Users see referral traffic and registrations from their shares.'),
  ('affiliate_earnings_visibility', false, array['global', 'role', 'user'], 'reporting',
    'Affiliates see earnings from shared campaigns on their dashboard.'),
  ('affiliate_source_breakdown', false, array['global', 'role', 'user'], 'reporting',
    'Affiliates see self-generated and GYMX2-directed referrals separately.'),
  ('affiliate_directed_notifications', false, array['global', 'role', 'user'], 'reporting',
    'Notify affiliates about newly attributed GYMX2-directed referrals.'),
  ('analytics_interactions', false, array['global'], 'analytics',
    'Record optional interaction events (preview opened, channel picked). Never affects attribution, financial or audit records.'),
  ('analytics_channels', false, array['global'], 'analytics',
    'Optional per-channel analytics.'),
  ('analytics_user_facing', false, array['global'], 'analytics',
    'Optional performance analytics shown to users.'),
  ('analytics_admin_dashboards', false, array['global'], 'analytics',
    'Optional Admin performance dashboards.'),
  ('analytics_conversion_reporting', false, array['global'], 'analytics',
    'Optional campaign conversion reporting.');

update public.sharing_feature_registry set flag_group = 'core'
where flag_key in ('engine', 'campaign_library', 'channel_enabled', 'quick_share',
  'copy_message_share', 'native_share', 'copy_link');

-- 2. Campaign details -----------------------------------------------------------------------

alter table public.sharing_campaigns
  add column display_name text not null default ''
    check (char_length(display_name) <= 120),
  add column internal_description text not null default ''
    check (char_length(internal_description) <= 2000),
  add column category text not null default 'custom'
    check (category in (
      'general', 'new_member', 'coach', 'nutritionist', 'dual_role', 'affiliate',
      'credential_verification', 'new_program', 'product', 'milestone', 'seasonal', 'custom'
    )),
  add column priority smallint not null default 0 check (priority between 0 and 1000),
  add column featured boolean not null default false;

create index sharing_campaigns_library_order_idx
  on public.sharing_campaigns (featured desc, priority desc, created_at desc, id desc)
  where status in ('active', 'scheduled');

-- 3. Immutable version content and captions -------------------------------------------------

create table public.sharing_campaign_version_content (
  campaign_version_id uuid primary key
    references public.sharing_campaign_versions(id) on delete restrict,
  headline text not null default '' check (char_length(headline) <= 160),
  call_to_action text not null default '' check (char_length(call_to_action) <= 80),
  hashtags text[] not null default '{}' check (cardinality(hashtags) <= 30),
  -- A same-site path only. External destinations are deferred by the owner.
  destination_path text,
  og_title text not null default '' check (char_length(og_title) <= 160),
  og_description text not null default '' check (char_length(og_description) <= 300),
  created_at timestamptz not null default clock_timestamp()
);

create table public.sharing_campaign_version_captions (
  id bigint generated always as identity primary key,
  campaign_version_id uuid not null
    references public.sharing_campaign_versions(id) on delete restrict,
  -- Null means the default caption for every channel without its own.
  channel_key text references public.sharing_channels(channel_key) on delete restrict,
  variant_no smallint not null check (variant_no between 1 and 10),
  caption_text text not null
    check (char_length(caption_text) <= 8000 and char_length(btrim(caption_text)) > 0),
  created_at timestamptz not null default clock_timestamp(),
  unique nulls not distinct (campaign_version_id, channel_key, variant_no)
);
create index sharing_campaign_version_captions_version_idx
  on public.sharing_campaign_version_captions (campaign_version_id, channel_key, variant_no);

alter table public.sharing_campaign_version_content enable row level security;
alter table public.sharing_campaign_version_content force row level security;
alter table public.sharing_campaign_version_captions enable row level security;
alter table public.sharing_campaign_version_captions force row level security;
revoke all on table
  public.sharing_campaign_version_content,
  public.sharing_campaign_version_captions
from public, anon, authenticated, service_role;

create trigger sharing_version_content_immutable_row
  before update or delete on public.sharing_campaign_version_content
  for each row execute function private.sharing_reject_immutable_change();
create trigger sharing_version_content_immutable_truncate
  before truncate on public.sharing_campaign_version_content
  for each statement execute function private.sharing_reject_immutable_change();
create trigger sharing_version_captions_immutable_row
  before update or delete on public.sharing_campaign_version_captions
  for each row execute function private.sharing_reject_immutable_change();
create trigger sharing_version_captions_immutable_truncate
  before truncate on public.sharing_campaign_version_captions
  for each statement execute function private.sharing_reject_immutable_change();

-- 4. Validation helpers ---------------------------------------------------------------------

-- Same-site destination paths only. Mirrors safeRedirectPath (leading "/", no "//", no "\") and
-- also refuses whitespace, control characters, percent-encoding in the first segment, and the
-- link, API and auth routes, so a campaign can never point at /r/<code> (which would set another
-- affiliate's referral cookie), at a share link, or at an API or auth endpoint.
create function private.sharing_valid_destination_path(p_path text)
returns boolean
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  first_segment text;
begin
  if p_path is null or char_length(p_path) not between 1 and 500 then return false; end if;
  if p_path !~ '^/[A-Za-z0-9._~-]*([/?#][A-Za-z0-9._~!$&''()*+,;=:@%/?#-]*)?$' then return false; end if;
  if p_path ~ '^//' or position(E'\\' in p_path) > 0 then return false; end if;
  first_segment := lower(substring(p_path from '^/([^/?#]*)'));
  if first_segment in ('r', 's', 'api', 'auth', '_next') then return false; end if;
  return true;
end;
$$;
revoke all on function private.sharing_valid_destination_path(text)
  from public, anon, authenticated, service_role;

-- Validates and stores the content of a new version. Called only by the Admin RPCs below, in the
-- same transaction that created the version, so content can never be attached later.
create function private.sharing_insert_version_content(p_version_id uuid, p_content jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  unknown_keys text[];
  hashtags_in text[];
  caption jsonb;
  caption_channel text;
  caption_variant integer;
  caption_text text;
  captions_out integer := 0;
  destination text;
begin
  if p_version_id is null or p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception 'Content must be a JSON object' using errcode = '22023';
  end if;
  select array_agg(k order by k) into unknown_keys
  from jsonb_object_keys(p_content) as k
  where k <> all (array['headline', 'call_to_action', 'hashtags', 'destination_path',
    'og_title', 'og_description', 'captions']);
  if unknown_keys is not null then
    raise exception 'Unsupported content fields: %', array_to_string(unknown_keys, ', ')
      using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_each(p_content) e
    where e.key in ('headline', 'call_to_action', 'destination_path', 'og_title', 'og_description')
      and jsonb_typeof(e.value) not in ('string', 'null')
  ) or (p_content ? 'hashtags' and jsonb_typeof(p_content -> 'hashtags') not in ('array', 'null'))
    or (p_content ? 'captions' and jsonb_typeof(p_content -> 'captions') not in ('array', 'null')) then
    raise exception 'Content fields have the wrong type' using errcode = '22023';
  end if;

  if char_length(coalesce(p_content ->> 'headline', '')) > 160
    or char_length(coalesce(p_content ->> 'call_to_action', '')) > 80
    or char_length(coalesce(p_content ->> 'og_title', '')) > 160
    or char_length(coalesce(p_content ->> 'og_description', '')) > 300 then
    raise exception 'Content text is too long' using errcode = '22023';
  end if;

  destination := nullif(p_content ->> 'destination_path', '');
  if destination is not null and not private.sharing_valid_destination_path(destination) then
    raise exception 'Destination must be a same-site path outside /r, /s, /api and /auth'
      using errcode = '22023';
  end if;

  if jsonb_typeof(p_content -> 'hashtags') = 'array' then
    if exists (select 1 from jsonb_array_elements(p_content -> 'hashtags') h
               where jsonb_typeof(h) <> 'string') then
      raise exception 'Hashtags must be text' using errcode = '22023';
    end if;
    select coalesce(array_agg(h order by ord), array[]::text[]) into hashtags_in
    from jsonb_array_elements_text(p_content -> 'hashtags') with ordinality as t(h, ord);
    if cardinality(hashtags_in) > 30
      or exists (select 1 from unnest(hashtags_in) h where h !~ '^[[:alnum:]_]{1,100}$')
      or (select count(distinct lower(h)) from unnest(hashtags_in) h) <> cardinality(hashtags_in) then
      raise exception 'Hashtags: up to 30 unique words of letters, digits or _ without #'
        using errcode = '22023';
    end if;
  else
    hashtags_in := array[]::text[];
  end if;

  insert into public.sharing_campaign_version_content (
    campaign_version_id, headline, call_to_action, hashtags, destination_path, og_title, og_description
  ) values (
    p_version_id, coalesce(p_content ->> 'headline', ''), coalesce(p_content ->> 'call_to_action', ''),
    hashtags_in, destination, coalesce(p_content ->> 'og_title', ''),
    coalesce(p_content ->> 'og_description', '')
  );

  if jsonb_typeof(p_content -> 'captions') = 'array' then
    if jsonb_array_length(p_content -> 'captions') > 150 then
      raise exception 'At most 150 captions per version' using errcode = '22023';
    end if;
    for caption in select value from jsonb_array_elements(p_content -> 'captions') loop
      if jsonb_typeof(caption) <> 'object'
        or exists (select 1 from jsonb_object_keys(caption) k
                   where k <> all (array['channel_key', 'variant_no', 'text']))
        or jsonb_typeof(caption -> 'text') is distinct from 'string'
        or jsonb_typeof(caption -> 'variant_no') is distinct from 'number'
        or (caption ? 'channel_key' and jsonb_typeof(caption -> 'channel_key') not in ('string', 'null')) then
        raise exception 'Each caption needs channel_key (or null), variant_no and text' using errcode = '22023';
      end if;
      caption_channel := caption ->> 'channel_key';
      if caption_channel is not null and not exists (
        select 1 from public.sharing_channels c where c.channel_key = caption_channel
      ) then
        raise exception 'Unknown caption channel' using errcode = '22023';
      end if;
      if (caption ->> 'variant_no') !~ '^[0-9]{1,2}$' then
        raise exception 'Caption variant must be 1 to 10' using errcode = '22023';
      end if;
      caption_variant := (caption ->> 'variant_no')::integer;
      if caption_variant not between 1 and 10 then
        raise exception 'Caption variant must be 1 to 10' using errcode = '22023';
      end if;
      caption_text := caption ->> 'text';
      perform private.sharing_validate_template(caption_text);
      insert into public.sharing_campaign_version_captions
        (campaign_version_id, channel_key, variant_no, caption_text)
      values (p_version_id, caption_channel, caption_variant, caption_text);
      captions_out := captions_out + 1;
    end loop;
  end if;

  -- Variations must be numbered from 1 without gaps for each channel, so "variation 1" always
  -- exists when variations are switched off.
  if exists (
    select 1 from public.sharing_campaign_version_captions c
    where c.campaign_version_id = p_version_id
    group by c.channel_key
    having max(c.variant_no) <> count(*)
  ) then
    raise exception 'Caption variations must be numbered 1, 2, 3 ... for each channel'
      using errcode = '22023';
  end if;

  return jsonb_build_object(
    'headline', coalesce(p_content ->> 'headline', ''),
    'call_to_action', coalesce(p_content ->> 'call_to_action', ''),
    'hashtags', to_jsonb(hashtags_in),
    'destination_path', destination,
    'og_title', coalesce(p_content ->> 'og_title', ''),
    'og_description', coalesce(p_content ->> 'og_description', ''),
    'caption_count', captions_out
  );
end;
$$;
revoke all on function private.sharing_insert_version_content(uuid, jsonb)
  from public, anon, authenticated, service_role;

-- Appends one version row under the campaign lock (same rules as
-- admin_sharing_append_campaign_version). Returns the new version number and id.
create function private.sharing_append_version_row(
  p_caller uuid,
  p_campaign_id uuid,
  p_expected_version integer,
  p_title text,
  p_summary text,
  p_message_text text,
  p_template_id uuid,
  p_template_version_no integer,
  out version_no integer,
  out version_id uuid,
  out variable_keys text[]
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  current_version integer;
  frozen_message text;
begin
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
  variable_keys := private.sharing_validate_template(frozen_message);
  version_no := current_version + 1;
  insert into public.sharing_campaign_versions (
    campaign_id, version_no, title, summary, message_snapshot,
    template_id, template_version_no, created_by
  ) values (
    p_campaign_id, version_no, p_title, coalesce(p_summary, ''), frozen_message,
    p_template_id, p_template_version_no, p_caller
  )
  returning id into version_id;
end;
$$;
revoke all on function private.sharing_append_version_row(uuid, uuid, integer, text, text, text, uuid, integer)
  from public, anon, authenticated, service_role;

-- 5. Admin RPCs -----------------------------------------------------------------------------

create function public.admin_sharing_append_campaign_content_version(
  p_campaign_id uuid,
  p_expected_version integer,
  p_title text,
  p_summary text,
  p_message_text text,
  p_template_id uuid,
  p_template_version_no integer,
  p_content jsonb,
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
  appended record;
  stored jsonb;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select * into appended from private.sharing_append_version_row(
    caller, p_campaign_id, p_expected_version, p_title, p_summary, p_message_text,
    p_template_id, p_template_version_no
  );
  stored := private.sharing_insert_version_content(appended.version_id, coalesce(p_content, '{}'::jsonb));
  perform private.sharing_write_admin_audit(
    'campaign.version.append', 'campaign', p_campaign_id::text,
    jsonb_build_object('latest_version', appended.version_no - 1),
    jsonb_build_object('version_no', appended.version_no, 'title', p_title,
      'template_id', p_template_id, 'template_version_no', p_template_version_no,
      'variable_keys', appended.variable_keys, 'disclosure_state', 'unavailable_pending_review',
      'content', stored),
    p_reason, p_internal_note
  );
  return appended.version_no;
end;
$$;
revoke all on function public.admin_sharing_append_campaign_content_version(uuid, integer, text, text, text, uuid, integer, jsonb, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_append_campaign_content_version(uuid, integer, text, text, text, uuid, integer, jsonb, text, text)
  to authenticated;

create function public.admin_sharing_set_campaign_details(
  p_campaign_id uuid,
  p_display_name text,
  p_internal_description text,
  p_category text,
  p_priority integer,
  p_featured boolean,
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
  if p_display_name is null or char_length(btrim(p_display_name)) = 0 or char_length(p_display_name) > 120
    or char_length(coalesce(p_internal_description, '')) > 2000
    or p_category is null or p_category not in (
      'general', 'new_member', 'coach', 'nutritionist', 'dual_role', 'affiliate',
      'credential_verification', 'new_program', 'product', 'milestone', 'seasonal', 'custom')
    or p_priority is null or p_priority not between 0 and 1000
    or p_featured is null then
    raise exception 'Invalid campaign details' using errcode = '22023';
  end if;
  select * into campaign_row from public.sharing_campaigns c where c.id = p_campaign_id for update;
  if not found then
    raise exception 'Campaign not found' using errcode = 'P0002';
  end if;
  update public.sharing_campaigns c
  set display_name = p_display_name,
      internal_description = coalesce(p_internal_description, ''),
      category = p_category,
      priority = p_priority,
      featured = p_featured,
      updated_at = clock_timestamp()
  where c.id = p_campaign_id;
  perform private.sharing_write_admin_audit(
    'campaign.details.set', 'campaign', p_campaign_id::text,
    jsonb_build_object('display_name', campaign_row.display_name,
      'internal_description', campaign_row.internal_description, 'category', campaign_row.category,
      'priority', campaign_row.priority, 'featured', campaign_row.featured),
    jsonb_build_object('display_name', p_display_name,
      'internal_description', coalesce(p_internal_description, ''), 'category', p_category,
      'priority', p_priority, 'featured', p_featured),
    p_reason, p_internal_note
  );
end;
$$;
revoke all on function public.admin_sharing_set_campaign_details(uuid, text, text, text, integer, boolean, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_set_campaign_details(uuid, text, text, text, integer, boolean, text, text)
  to authenticated;

-- Copies details, audiences, credential rules, channel settings and one version (with its content
-- and captions) into a new draft campaign. The copy has no schedule, is not featured, has no
-- published version and its version 1 is unavailable_pending_review. Campaign-scoped feature
-- overrides are not copied.
create function public.admin_sharing_duplicate_campaign(
  p_source_campaign_id uuid,
  p_new_campaign_key text,
  p_source_version_no integer default null,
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
  source_row public.sharing_campaigns%rowtype;
  source_version public.sharing_campaign_versions%rowtype;
  new_id uuid;
  new_version_id uuid;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_new_campaign_key is null or p_new_campaign_key !~ '^[a-z0-9][a-z0-9_-]{1,62}$' then
    raise exception 'Invalid campaign key' using errcode = '22023';
  end if;
  select * into source_row from public.sharing_campaigns c where c.id = p_source_campaign_id for share;
  if not found then
    raise exception 'Campaign not found' using errcode = 'P0002';
  end if;
  select v.* into source_version from public.sharing_campaign_versions v
  where v.campaign_id = p_source_campaign_id
    and (p_source_version_no is null or v.version_no = p_source_version_no)
  order by v.version_no desc
  limit 1;
  if p_source_version_no is not null and source_version.id is null then
    raise exception 'Source version not found' using errcode = 'P0002';
  end if;

  insert into public.sharing_campaigns (
    campaign_key, created_by, display_name, internal_description, category, priority, featured
  ) values (
    p_new_campaign_key, caller, source_row.display_name, source_row.internal_description,
    source_row.category, source_row.priority, false
  )
  returning id into new_id;

  insert into public.sharing_campaign_audiences (campaign_id, audience_key, effect, updated_by)
  select new_id, a.audience_key, a.effect, caller
  from public.sharing_campaign_audiences a where a.campaign_id = p_source_campaign_id;

  insert into public.sharing_campaign_credential_rules
    (campaign_id, rule_type, credential_kind, professional_classification, created_by)
  select new_id, r.rule_type, r.credential_kind, r.professional_classification, caller
  from public.sharing_campaign_credential_rules r where r.campaign_id = p_source_campaign_id;

  insert into public.sharing_campaign_channels
    (campaign_id, channel_key, enabled, quick_share, copy_message_share, native_share, copy_link, updated_by)
  select new_id, x.channel_key, x.enabled, x.quick_share, x.copy_message_share, x.native_share,
    x.copy_link, caller
  from public.sharing_campaign_channels x where x.campaign_id = p_source_campaign_id;

  if source_version.id is not null then
    insert into public.sharing_campaign_versions (
      campaign_id, version_no, title, summary, message_snapshot,
      template_id, template_version_no, created_by
    ) values (
      new_id, 1, source_version.title, source_version.summary, source_version.message_snapshot,
      source_version.template_id, source_version.template_version_no, caller
    )
    returning id into new_version_id;
    insert into public.sharing_campaign_version_content (
      campaign_version_id, headline, call_to_action, hashtags, destination_path, og_title, og_description
    )
    select new_version_id, c.headline, c.call_to_action, c.hashtags, c.destination_path,
      c.og_title, c.og_description
    from public.sharing_campaign_version_content c where c.campaign_version_id = source_version.id;
    insert into public.sharing_campaign_version_captions
      (campaign_version_id, channel_key, variant_no, caption_text)
    select new_version_id, c.channel_key, c.variant_no, c.caption_text
    from public.sharing_campaign_version_captions c where c.campaign_version_id = source_version.id
    order by c.channel_key nulls first, c.variant_no;
  end if;

  perform private.sharing_write_admin_audit(
    'campaign.duplicate', 'campaign', new_id::text, null,
    jsonb_build_object('source_campaign_id', p_source_campaign_id,
      'source_version_no', source_version.version_no, 'campaign_key', p_new_campaign_key,
      'status', 'draft'),
    p_reason, p_internal_note
  );
  return new_id;
end;
$$;
revoke all on function public.admin_sharing_duplicate_campaign(uuid, text, integer, text, text)
  from public, anon, service_role;
grant execute on function public.admin_sharing_duplicate_campaign(uuid, text, integer, text, text)
  to authenticated;

create function public.admin_sharing_get_campaign_content(p_campaign_id uuid, p_version_no integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  version_row public.sharing_campaign_versions%rowtype;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select v.* into version_row from public.sharing_campaign_versions v
  where v.campaign_id = p_campaign_id and v.version_no = p_version_no;
  if not found then
    raise exception 'Campaign version not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'version', to_jsonb(version_row),
    'content', (select to_jsonb(c) - 'campaign_version_id'
      from public.sharing_campaign_version_content c where c.campaign_version_id = version_row.id),
    'captions', coalesce((select jsonb_agg(jsonb_build_object(
        'channel_key', c.channel_key, 'variant_no', c.variant_no, 'text', c.caption_text)
        order by c.channel_key nulls first, c.variant_no)
      from public.sharing_campaign_version_captions c where c.campaign_version_id = version_row.id),
      '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_sharing_get_campaign_content(uuid, integer) from public, anon, service_role;
grant execute on function public.admin_sharing_get_campaign_content(uuid, integer) to authenticated;

create function public.admin_sharing_list_features()
returns table (
  flag_key text,
  flag_group text,
  description text,
  default_enabled boolean,
  allowed_scopes text[],
  global_override boolean,
  scoped_override_count integer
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
  return query
  select r.flag_key, r.flag_group, r.description, r.default_enabled, r.allowed_scopes,
    (select o.enabled from public.sharing_feature_overrides o
     where o.flag_key = r.flag_key and o.scope_type = 'global' and o.scope_key = ''),
    (select count(*)::integer from public.sharing_feature_overrides o
     where o.flag_key = r.flag_key and o.scope_type <> 'global')
  from public.sharing_feature_registry r
  order by array_position(array['core', 'experience', 'placement', 'prompts', 'reporting', 'analytics'],
    r.flag_group), r.flag_key;
end;
$$;
revoke all on function public.admin_sharing_list_features() from public, anon, service_role;
grant execute on function public.admin_sharing_list_features() to authenticated;

-- What a user with the given audience classes would get for this campaign, ignoring their own
-- credentials (the credential rules are listed so the Admin can see what else applies) and any
-- user-scoped overrides. Read-only: creates nothing and writes no audit row.
create function public.admin_sharing_preview_campaign(
  p_campaign_id uuid,
  p_classes text[],
  p_version_no integer default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  campaign_row public.sharing_campaigns%rowtype;
  version_row public.sharing_campaign_versions%rowtype;
  live boolean;
  audience_ok boolean;
  excluded boolean;
  variations boolean;
begin
  if caller is null or not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_classes is null or cardinality(p_classes) = 0 or cardinality(p_classes) > 5
    or not (p_classes <@ array['member', 'coach', 'nutritionist', 'dual', 'affiliate']::text[])
    or array_position(p_classes, null) is not null then
    raise exception 'Preview needs one or more of member, coach, nutritionist, dual, affiliate'
      using errcode = '22023';
  end if;
  select * into campaign_row from public.sharing_campaigns c where c.id = p_campaign_id;
  if not found then
    raise exception 'Campaign not found' using errcode = 'P0002';
  end if;
  select v.* into version_row from public.sharing_campaign_versions v
  where v.campaign_id = p_campaign_id
    and v.version_no = coalesce(p_version_no, campaign_row.published_version_no);
  if (p_version_no is not null or campaign_row.published_version_no is not null) and version_row.id is null then
    raise exception 'Campaign version not found' using errcode = 'P0002';
  end if;

  live := campaign_row.status in ('active', 'scheduled')
    and campaign_row.published_version_no is not null
    and (campaign_row.starts_at is null or campaign_row.starts_at <= statement_timestamp())
    and (campaign_row.ends_at is null or campaign_row.ends_at > statement_timestamp());
  excluded := exists (select 1 from public.sharing_campaign_audiences a
    where a.campaign_id = p_campaign_id and a.audience_key = any(p_classes) and a.effect = 'exclude');
  audience_ok := not excluded and exists (select 1 from public.sharing_campaign_audiences a
    where a.campaign_id = p_campaign_id and a.audience_key = any(p_classes) and a.effect = 'include');
  variations := private.sharing_feature_enabled('caption_variations', null, p_classes, p_campaign_id, null);

  return jsonb_build_object(
    'campaign_live', live,
    'previewed_version_no', version_row.version_no,
    'previewed_version_is_published', version_row.version_no is not distinct from campaign_row.published_version_no
      and version_row.id is not null,
    'disclosure_approved', coalesce(private.sharing_review_decision(version_row.id) in ('standard', 'commission'), false),
    'audience_match', audience_ok,
    'audience_excluded', excluded,
    'engine_enabled', private.sharing_feature_enabled('engine', null, p_classes, p_campaign_id, null),
    'campaign_library_enabled', private.sharing_feature_enabled('campaign_library', null, p_classes, p_campaign_id, null),
    'credential_rules', coalesce((select jsonb_agg(jsonb_build_object(
        'rule_type', r.rule_type, 'credential_kind', r.credential_kind,
        'professional_classification', r.professional_classification)
        order by r.rule_type, r.credential_kind, r.professional_classification)
      from public.sharing_campaign_credential_rules r where r.campaign_id = p_campaign_id), '[]'::jsonb),
    'channels', coalesce((select jsonb_agg(jsonb_build_object('channel_key', x.channel_key, 'methods', x.methods)
        order by x.sort_order)
      from (
        select cc.channel_key, ch.sort_order,
          jsonb_agg(m.method_key order by m.method_key) as methods
        from public.sharing_campaign_channels cc
        join public.sharing_channels ch on ch.channel_key = cc.channel_key
        cross join lateral (values
          ('quick_share'::text, cc.quick_share),
          ('copy_message_share'::text, cc.copy_message_share),
          ('native_share'::text, cc.native_share),
          ('copy_link'::text, cc.copy_link)
        ) as m(method_key, campaign_enabled)
        where cc.campaign_id = p_campaign_id and cc.enabled and m.campaign_enabled
          and private.sharing_feature_enabled('channel_enabled', null, p_classes, p_campaign_id, cc.channel_key)
          and private.sharing_feature_enabled(m.method_key, null, p_classes, p_campaign_id, cc.channel_key)
        group by cc.channel_key, ch.sort_order
      ) x), '[]'::jsonb),
    'version', case when version_row.id is null then null else jsonb_build_object(
      'title', version_row.title, 'summary', version_row.summary,
      'message', version_row.message_snapshot) end,
    'content', (select to_jsonb(c) - 'campaign_version_id' - 'created_at'
      from public.sharing_campaign_version_content c where c.campaign_version_id = version_row.id),
    'captions', coalesce((select jsonb_agg(jsonb_build_object(
        'channel_key', c.channel_key, 'variant_no', c.variant_no, 'text', c.caption_text)
        order by c.channel_key nulls first, c.variant_no)
      from public.sharing_campaign_version_captions c
      where c.campaign_version_id = version_row.id and (variations or c.variant_no = 1)), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_sharing_preview_campaign(uuid, text[], integer) from public, anon, service_role;
grant execute on function public.admin_sharing_preview_campaign(uuid, text[], integer) to authenticated;

-- 6. User read ------------------------------------------------------------------------------

-- Content of the published version of a campaign the caller may use. Returns null for anything
-- the caller can't use, so campaign ids can't be probed. Captions are limited to the default
-- caption and channels offered to the caller; with caption_variations off only variation 1 is
-- returned. The destination path is not returned: links are generated server-side later.
create function public.get_my_share_campaign_content(p_campaign_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  classes text[];
  version_row public.sharing_campaign_versions%rowtype;
  content_row public.sharing_campaign_version_content%rowtype;
  variations boolean;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  classes := private.sharing_audience_classes(caller);
  if not private.sharing_campaign_is_eligible(caller, p_campaign_id, classes) then
    return null;
  end if;
  select v.* into version_row
  from public.sharing_campaigns c
  join public.sharing_campaign_versions v
    on v.campaign_id = c.id and v.version_no = c.published_version_no
  where c.id = p_campaign_id;
  select x.* into content_row from public.sharing_campaign_version_content x
  where x.campaign_version_id = version_row.id;
  variations := private.sharing_feature_enabled('caption_variations', caller, classes, p_campaign_id, null);
  return jsonb_build_object(
    'campaign_id', p_campaign_id,
    'version_no', version_row.version_no,
    'title', version_row.title,
    'summary', version_row.summary,
    'message', version_row.message_snapshot,
    'headline', coalesce(content_row.headline, ''),
    'call_to_action', coalesce(content_row.call_to_action, ''),
    'hashtags', to_jsonb(coalesce(content_row.hashtags, array[]::text[])),
    'og_title', coalesce(content_row.og_title, ''),
    'og_description', coalesce(content_row.og_description, ''),
    'captions', coalesce((select jsonb_agg(jsonb_build_object(
        'channel_key', cap.channel_key, 'variant_no', cap.variant_no, 'text', cap.caption_text)
        order by cap.channel_key nulls first, cap.variant_no)
      from public.sharing_campaign_version_captions cap
      where cap.campaign_version_id = version_row.id
        and (variations or cap.variant_no = 1)
        and (cap.channel_key is null or exists (
          select 1 from public.list_my_share_campaign_channels(p_campaign_id) ch
          where ch.channel_key = cap.channel_key))), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.get_my_share_campaign_content(uuid) from public, anon, service_role;
grant execute on function public.get_my_share_campaign_content(uuid) to authenticated;

-- Admin-directed affiliation is an append-only assignment policy. No existing referral,
-- commission, affiliate payout or customer record is changed by recording an assignment.
create table private.sharing_assignment_versions (
  id uuid primary key default gen_random_uuid(),
  sequence_no bigint generated always as identity unique,
  scope_type text not null check (scope_type in ('global','role','campaign','individual')),
  scope_key text not null,
  decision text not null check (decision in ('inherit','none','affiliate')),
  beneficiary_id uuid,
  created_by uuid not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  created_at timestamptz not null default clock_timestamp(),
  check ((decision = 'affiliate') = (beneficiary_id is not null)),
  check ((scope_type = 'global' and scope_key = '') or
    (scope_type = 'role' and scope_key in ('member','coach','nutritionist','dual')) or
    (scope_type in ('campaign','individual') and scope_key ~ '^[0-9a-f-]{36}$'))
);
create index sharing_assignments_latest on private.sharing_assignment_versions(scope_type,scope_key,sequence_no desc);
alter table private.sharing_assignment_versions enable row level security;
alter table private.sharing_assignment_versions force row level security;
revoke all on private.sharing_assignment_versions from public, anon, authenticated, service_role;
create trigger sharing_assignment_versions_immutable_row before update or delete
  on private.sharing_assignment_versions for each row execute function private.sharing_reject_immutable_change();
create trigger sharing_assignment_versions_immutable_truncate before truncate
  on private.sharing_assignment_versions for each statement execute function private.sharing_reject_immutable_change();

create function public.admin_sharing_set_assignment(
  p_scope_type text, p_scope_key text, p_decision text, p_beneficiary_id uuid, p_reason text
)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  prior_row private.sharing_assignment_versions%rowtype;
  new_id uuid;
begin
  if caller is null or not (select private.is_admin()) or not private.gymx2_signed_access() then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  if p_scope_type is null or p_scope_type not in ('global','role','campaign','individual') or
     p_scope_key is null or p_decision is null or p_decision not in ('inherit','none','affiliate') or
     (p_decision='affiliate') is distinct from (p_beneficiary_id is not null) or
     p_reason is null or char_length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'Invalid assignment or reason' using errcode='22023';
  end if;
  if p_scope_type='global' and p_scope_key<>'' or
     p_scope_type='role' and p_scope_key not in ('member','coach','nutritionist','dual') or
     p_scope_type in ('campaign','individual') and p_scope_key !~ '^[0-9a-f-]{36}$' then
    raise exception 'Invalid assignment scope' using errcode='22023';
  end if;
  if p_scope_type='campaign' and not exists(select 1 from public.sharing_campaigns c where c.id::text=p_scope_key) or
     p_scope_type='individual' and not exists(select 1 from public.profiles p where p.id::text=p_scope_key) then
    raise exception 'Assignment scope not found' using errcode='P0002';
  end if;
  if p_decision='affiliate' and not exists(select 1 from public.affiliates a
      where a.user_id=p_beneficiary_id and a.status='approved' and a.removed_at is null) then
    raise exception 'Select an approved, nonremoved affiliate' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sharing-assignment:'||p_scope_type||':'||p_scope_key,0));
  select * into prior_row from private.sharing_assignment_versions a
    where a.scope_type=p_scope_type and a.scope_key=p_scope_key order by a.sequence_no desc limit 1;
  insert into private.sharing_assignment_versions(scope_type,scope_key,decision,beneficiary_id,created_by,reason)
    values(p_scope_type,p_scope_key,p_decision,p_beneficiary_id,caller,btrim(p_reason))
    returning id into new_id;
  perform private.sharing_write_admin_audit('assignment.set','sharing_assignment',new_id::text,
    case when prior_row.id is null then null else to_jsonb(prior_row) end,
    jsonb_build_object('id',new_id,'scope_type',p_scope_type,'scope_key',p_scope_key,
      'decision',p_decision,'beneficiary_id',p_beneficiary_id),btrim(p_reason),null);
  return new_id;
end;
$$;
revoke all on function public.admin_sharing_set_assignment(text,text,text,uuid,text) from public,anon,service_role;
grant execute on function public.admin_sharing_set_assignment(text,text,text,uuid,text) to authenticated;

create function public.admin_sharing_list_assignments()
returns table (assignment_id uuid, scope_type text, scope_key text, decision text, beneficiary_id uuid, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not (select private.is_admin()) or not private.gymx2_signed_access() then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  return query
    select x.id,x.scope_type,x.scope_key,x.decision,x.beneficiary_id,x.created_at
    from (select distinct on(a.scope_type,a.scope_key) a.*
      from private.sharing_assignment_versions a
      order by a.scope_type,a.scope_key,a.sequence_no desc) x
    order by x.sequence_no desc limit 100;
end;
$$;
revoke all on function public.admin_sharing_list_assignments() from public,anon,service_role;
grant execute on function public.admin_sharing_list_assignments() to authenticated;

create function public.admin_sharing_list_eligible_affiliates(p_after uuid default null)
returns table (affiliate_id uuid, code text, display_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not (select private.is_admin()) or not private.gymx2_signed_access() then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  return query select a.user_id,a.code,p.display_name
    from public.affiliates a join public.profiles p on p.id=a.user_id
    where a.status='approved' and a.removed_at is null and (p_after is null or a.user_id>p_after)
    order by a.user_id limit 100;
end;
$$;
revoke all on function public.admin_sharing_list_eligible_affiliates(uuid) from public,anon,service_role;
grant execute on function public.admin_sharing_list_eligible_affiliates(uuid) to authenticated;

-- Internal resolver; its output is suitable for a later immutable issuance snapshot.
-- The canonical affiliate eligibility predicate is approved and not removed.
-- Dual professionals have their own role assignment; they never inherit an arbitrary single role.
create function private.sharing_resolve_beneficiary(p_user_id uuid,p_campaign_id uuid,p_classes text[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  assignment_row private.sharing_assignment_versions%rowtype;
  primary_role text;
begin
  if p_user_id is null or p_classes is null or not private.sharing_campaign_is_eligible(p_user_id,p_campaign_id,p_classes) then
    raise exception 'Campaign unavailable' using errcode='42501';
  end if;
  if exists(select 1 from public.affiliates a where a.user_id=p_user_id
       and a.status='approved' and a.removed_at is null) then
    if not private.sharing_feature_enabled('affiliate_referral_links',p_user_id,p_classes,p_campaign_id,null) then
      raise exception 'Own affiliate sharing is disabled' using errcode='42501';
    end if;
    return jsonb_build_object('source','own','beneficiary_id',p_user_id,'assignment_id',null);
  end if;
  if not private.sharing_feature_enabled('admin_directed_attribution',p_user_id,p_classes,p_campaign_id,null) then
    return jsonb_build_object('source','unassigned','beneficiary_id',null,'assignment_id',null);
  end if;
  primary_role := case when 'dual'=any(p_classes) then 'dual' when 'coach'=any(p_classes) then 'coach'
    when 'nutritionist'=any(p_classes) then 'nutritionist' when 'member'=any(p_classes) then 'member' end;
  select x.* into assignment_row from (
    select distinct on(a.scope_type) a.* from private.sharing_assignment_versions a
    where (a.scope_type='individual' and a.scope_key=p_user_id::text)
      or (a.scope_type='campaign' and a.scope_key=p_campaign_id::text)
      or (a.scope_type='role' and a.scope_key=primary_role)
      or (a.scope_type='global' and a.scope_key='')
    order by a.scope_type,a.sequence_no desc
  ) x where x.decision<>'inherit'
  order by array_position(array['individual','campaign','role','global']::text[],x.scope_type) limit 1;
  if assignment_row.id is null then
    return jsonb_build_object('source','unassigned','beneficiary_id',null,'assignment_id',null);
  end if;
  if assignment_row.decision='affiliate' and exists(select 1 from public.affiliates a where a.user_id=assignment_row.beneficiary_id
      and a.status='approved' and a.removed_at is null) then
    return jsonb_build_object('source',assignment_row.scope_type,'beneficiary_id',assignment_row.beneficiary_id,'assignment_id',assignment_row.id);
  end if;
  -- Explicit none and a now-ineligible assignment stop inheritance. No silent reassignment.
  return jsonb_build_object('source',assignment_row.scope_type,'beneficiary_id',null,'assignment_id',assignment_row.id);
end;
$$;
revoke all on function private.sharing_resolve_beneficiary(uuid,uuid,text[]) from public,anon,authenticated,service_role;

-- Each generated link is an immutable issuance receipt, not a commission event.
-- The opaque token is random; promoter and beneficiary identifiers never appear
-- in the public preview. Preserve the canonical referral and payment pipeline.
create table private.sharing_issued_links (
  token uuid primary key default gen_random_uuid(),
  originator_id uuid not null,
  version_id uuid not null references public.sharing_campaign_versions(id) on delete restrict,
  campaign_id uuid not null references public.sharing_campaigns(id) on delete restrict,
  channel_key text not null references public.sharing_channels(channel_key),
  method_key text not null check (method_key in ('quick_share','copy_message_share','native_share','copy_link')),
  beneficiary_id uuid,
  assignment_id uuid references private.sharing_assignment_versions(id),
  attribution_source text not null check (attribution_source in ('own','individual','campaign','role','global','unassigned')),
  disclosure text not null default '',
  destination_path text not null,
  issued_at timestamptz not null default clock_timestamp(),
  check ((beneficiary_id is null)=(disclosure=''))
);
create index sharing_issued_links_origin on private.sharing_issued_links(originator_id,issued_at desc);
create index sharing_issued_links_version on private.sharing_issued_links(version_id);
alter table private.sharing_issued_links enable row level security;
alter table private.sharing_issued_links force row level security;
revoke all on private.sharing_issued_links from public,anon,authenticated,service_role;
create trigger sharing_issued_links_immutable_row before update or delete
  on private.sharing_issued_links for each row execute function private.sharing_reject_immutable_change();
create trigger sharing_issued_links_immutable_truncate before truncate
  on private.sharing_issued_links for each statement execute function private.sharing_reject_immutable_change();

-- Fixed service destinations prevent URL normalization tricks and links into
-- sensitive/authenticated paths. Expand only after reviewing the public route.
create function private.sharing_safe_public_destination(p_path text)
returns text language sql immutable set search_path = '' as $$
  select case when p_path in ('/','/signup','/armory') then p_path else null end
$$;
revoke all on function private.sharing_safe_public_destination(text) from public,anon,authenticated,service_role;

create function public.issue_my_share_link(
  p_campaign_id uuid,p_expected_version_id uuid,p_channel_key text,p_method_key text,p_variant_no integer default 1
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  classes text[];
  version_row public.sharing_campaign_versions%rowtype;
  content_row public.sharing_campaign_version_content%rowtype;
  attribution jsonb;
  beneficiary uuid;
  assignment uuid;
  source text;
  disclosure text := '';
  destination text;
  caption text;
  new_token uuid;
begin
  if caller is null or not private.gymx2_signed_access() then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  -- Bound the number of link receipts created by one authenticated actor.
  perform pg_advisory_xact_lock(hashtextextended('sharing-issuance:'||caller::text,0));
  if (select count(*) from private.sharing_issued_links l
      where l.originator_id=caller and l.issued_at>statement_timestamp()-interval '1 hour')>=100 then
    raise exception 'Sharing limit reached; try again later' using errcode='22023';
  end if;
  classes := private.sharing_audience_classes(caller);
  if not private.sharing_campaign_is_eligible(caller,p_campaign_id,classes)
     or not private.sharing_feature_enabled('personalized_links',caller,classes,p_campaign_id,null)
     or not exists(select 1 from public.list_my_share_campaign_channels(p_campaign_id) ch
       where ch.channel_key=p_channel_key and ch.method_key=p_method_key) then
    raise exception 'Campaign or sharing method unavailable' using errcode='42501';
  end if;
  select v.* into version_row from public.sharing_campaigns c join public.sharing_campaign_versions v
    on v.campaign_id=c.id and v.version_no=c.published_version_no where c.id=p_campaign_id;
  if version_row.id is distinct from p_expected_version_id then
    raise exception 'Campaign changed; refresh before sharing' using errcode='22023';
  end if;
  select * into content_row from public.sharing_campaign_version_content c where c.campaign_version_id=version_row.id;
  destination := private.sharing_safe_public_destination(coalesce(content_row.destination_path,'/signup'));
  if destination is null then raise exception 'Destination is not approved for sharing' using errcode='22023'; end if;
  attribution := private.sharing_resolve_beneficiary(caller,p_campaign_id,classes);
  beneficiary := (attribution->>'beneficiary_id')::uuid;
  assignment := (attribution->>'assignment_id')::uuid;
  source := attribution->>'source';
  if beneficiary is not null then
    -- Link-only methods cannot guarantee a visible commission disclosure in the post.
    if private.sharing_review_decision(version_row.id) is distinct from 'commission'
      or p_method_key not in ('copy_message_share','native_share') then
      raise exception 'Use approved message sharing for a commission-bearing link' using errcode='42501';
    end if;
    disclosure := case when source='own'
      then 'I may earn a commission if you sign up or make a qualifying purchase through my link.'
      else 'A GYMX2 affiliate may earn a commission if you sign up or make a qualifying purchase through this link.' end;
  end if;
  if p_variant_no is null or p_variant_no not between 1 and 10
    or p_variant_no<>1 and not private.sharing_feature_enabled('caption_variations',caller,classes,p_campaign_id,p_channel_key) then
    raise exception 'Invalid caption variant' using errcode='22023';
  end if;
  select c.caption_text into caption from public.sharing_campaign_version_captions c
  where c.campaign_version_id=version_row.id and c.variant_no=p_variant_no
    and (c.channel_key=p_channel_key or c.channel_key is null)
  order by c.channel_key nulls last limit 1;
  if p_variant_no<>1 and caption is null then raise exception 'Caption not found' using errcode='22023'; end if;
  caption := replace(coalesce(caption,version_row.message_snapshot),'{{campaign_title}}',version_row.title);
  insert into private.sharing_issued_links(originator_id,version_id,campaign_id,channel_key,method_key,
    beneficiary_id,assignment_id,attribution_source,disclosure,destination_path)
  values(caller,version_row.id,p_campaign_id,p_channel_key,p_method_key,beneficiary,assignment,source,disclosure,destination)
  returning token into new_token;
  return jsonb_build_object('token',new_token,'caption',caption,'disclosure',disclosure,'has_affiliate',beneficiary is not null);
end;
$$;
revoke all on function public.issue_my_share_link(uuid,uuid,text,text,integer) from public,anon,service_role;
grant execute on function public.issue_my_share_link(uuid,uuid,text,text,integer) to authenticated;

-- Service-side lookup for a public preview and explicit recipient navigation.
-- Never mutate referral cookies from a metadata/GET request. Revocation,
-- global disable, campaign pause/expiry or missing beneficiary disables attribution.
-- The original assignment is never re-resolved for an existing token.
create function public.service_read_share_link(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'title',coalesce(nullif(vc.og_title,''),v.title),
    'description',coalesce(nullif(vc.og_description,''),nullif(v.summary,''),'Discover GYMX2'),
    'disclosure',l.disclosure,'destination',l.destination_path,
    'affiliate_code',a.code)
  from private.sharing_issued_links l
  join public.sharing_campaign_versions v on v.id=l.version_id
  join public.sharing_campaigns c on c.id=l.campaign_id
  left join public.sharing_campaign_version_content vc on vc.campaign_version_id=v.id
  left join public.affiliates a on a.user_id=l.beneficiary_id and a.status='approved' and a.removed_at is null
  where l.token=p_token and c.status in ('active','scheduled')
    and (c.starts_at is null or c.starts_at<=statement_timestamp())
    and (c.ends_at is null or c.ends_at>statement_timestamp())
    and private.sharing_review_decision(v.id) in ('standard','commission')
    and (l.beneficiary_id is null or private.sharing_review_decision(v.id)='commission' and a.user_id is not null)
    and exists(select 1 from public.sharing_feature_overrides o
      where o.flag_key='engine' and o.scope_type='global' and o.scope_key='' and o.enabled)
$$;
revoke all on function public.service_read_share_link(uuid) from public,anon,authenticated;
grant execute on function public.service_read_share_link(uuid) to service_role;

create function public.my_sharing_placements()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  classes text[];
begin
  if caller is null or not private.gymx2_signed_access() then return '{}'::jsonb; end if;
  classes := private.sharing_audience_classes(caller);
  if cardinality(classes)=0 or not private.sharing_feature_enabled('engine',caller,classes,null,null)
    or not private.sharing_feature_enabled('campaign_library',caller,classes,null,null) then return '{}'::jsonb; end if;
  return jsonb_build_object('sidebar',private.sharing_feature_enabled('placement_sidebar',caller,classes,null,null));
end;
$$;
revoke all on function public.my_sharing_placements() from public,anon,service_role;
grant execute on function public.my_sharing_placements() to authenticated;

-- A personal preference is not an audience permission. All advertising of a
-- saved channel is filtered again through the actual campaign permissions.
create table private.sharing_favorites (
  user_id uuid not null references public.profiles(id) on delete cascade,
  channel_key text not null references public.sharing_channels(channel_key),
  created_at timestamptz not null default clock_timestamp(),
  primary key(user_id,channel_key)
);
alter table private.sharing_favorites enable row level security;
alter table private.sharing_favorites force row level security;
revoke all on private.sharing_favorites from public,anon,authenticated,service_role;

create function public.my_sharing_experience(p_campaign_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  classes text[];
  favorites_on boolean;
begin
  classes:=private.sharing_audience_classes(caller);
  if caller is null or not private.sharing_campaign_is_eligible(caller,p_campaign_id,classes) then return '{}'::jsonb; end if;
  favorites_on:=private.sharing_feature_enabled('favorite_channels',caller,classes,p_campaign_id,null);
  return jsonb_build_object('favorite_channels',favorites_on,
    'favorites',case when favorites_on then coalesce((select jsonb_agg(f.channel_key order by f.created_at)
      from private.sharing_favorites f where f.user_id=caller
      and exists(select 1 from public.list_my_share_campaign_channels(p_campaign_id) ch where ch.channel_key=f.channel_key)),
      '[]'::jsonb) else '[]'::jsonb end,
    'share_again',private.sharing_feature_enabled('share_again',caller,classes,p_campaign_id,null));
end;
$$;
revoke all on function public.my_sharing_experience(uuid) from public,anon,service_role;
grant execute on function public.my_sharing_experience(uuid) to authenticated;

create function public.set_my_sharing_favorite(p_campaign_id uuid,p_channel_key text,p_favorite boolean)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  classes text[];
begin
  classes:=private.sharing_audience_classes(caller);
  if caller is null or p_favorite is null or not private.sharing_campaign_is_eligible(caller,p_campaign_id,classes)
    or not private.sharing_feature_enabled('favorite_channels',caller,classes,p_campaign_id,null)
    or not exists(select 1 from public.list_my_share_campaign_channels(p_campaign_id) ch where ch.channel_key=p_channel_key) then
    raise exception 'Favorite channel unavailable' using errcode='42501';
  end if;
  if p_favorite then
    insert into private.sharing_favorites(user_id,channel_key) values(caller,p_channel_key) on conflict do nothing;
  else
    delete from private.sharing_favorites f where f.user_id=caller and f.channel_key=p_channel_key;
  end if;
end;
$$;
revoke all on function public.set_my_sharing_favorite(uuid,text,boolean) from public,anon,service_role;
grant execute on function public.set_my_sharing_favorite(uuid,text,boolean) to authenticated;

create function public.list_my_sharing_history()
returns table(campaign_id uuid,title text,channel_key text,method_key text,issued_at timestamptz,can_share_again boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  classes text[];
begin
  classes:=private.sharing_audience_classes(caller);
  if caller is null or cardinality(classes)=0 or not private.sharing_feature_enabled('engine',caller,classes,null,null)
     or not private.sharing_feature_enabled('sharing_history',caller,classes,null,null) then return; end if;
  -- Restrict history to currently eligible content to prevent cross-role leakage after role changes.
  return query select l.campaign_id,v.title,l.channel_key,l.method_key,l.issued_at,
    private.sharing_feature_enabled('share_again',caller,classes,l.campaign_id,null)
    from private.sharing_issued_links l join public.sharing_campaign_versions v on v.id=l.version_id
    join public.sharing_campaigns c on c.id=l.campaign_id and c.published_version_no=v.version_no
    where l.originator_id=caller
      and private.sharing_campaign_is_eligible(caller,l.campaign_id,classes)
      and private.sharing_feature_enabled('sharing_history',caller,classes,l.campaign_id,null)
    order by l.issued_at desc limit 50;
end;
$$;
revoke all on function public.list_my_sharing_history() from public,anon,service_role;
grant execute on function public.list_my_sharing_history() to authenticated;

-- Core release: unsupported feature switches cannot be enabled via any admin RPC.
create function private.sharing_core_flag_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.enabled and new.flag_key not in ('engine', 'campaign_library', 'channel_enabled', 'quick_share', 'copy_message_share', 'native_share', 'copy_link', 'multiple_active_campaigns', 'personalized_links', 'affiliate_referral_links', 'admin_directed_attribution', 'favorite_channels', 'share_again', 'sharing_history', 'caption_variations', 'placement_sidebar') then
    raise exception 'Feature not available in this release' using errcode='22023';
  end if;
  return new;
end;
$$;
revoke all on function private.sharing_core_flag_guard() from public,anon,authenticated,service_role;
create trigger sharing_core_flag_guard before insert or update on public.sharing_feature_overrides
for each row execute function private.sharing_core_flag_guard();

-- Single-campaign mode applies equally to direct content and issuance requests.
create function private.sharing_campaign_base_eligible(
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
revoke all on function private.sharing_campaign_base_eligible(uuid, uuid, text[])
  from public, anon, authenticated, service_role;


create or replace function private.sharing_campaign_is_eligible(p_user_id uuid,p_campaign_id uuid,p_classes text[])
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.sharing_campaign_base_eligible(p_user_id,p_campaign_id,p_classes) then return false; end if;
  if private.sharing_feature_enabled('multiple_active_campaigns',p_user_id,p_classes,null,null) then return true; end if;
  return p_campaign_id = (select c.id from public.sharing_campaigns c
    where private.sharing_campaign_base_eligible(p_user_id,c.id,p_classes)
    order by c.featured desc,c.priority desc,c.created_at desc,c.id desc limit 1);
end;
$$;

-- Provide the user interface with method availability; issuance still independently validates.
create or replace function public.my_sharing_experience(p_campaign_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  classes text[];
  favorites_on boolean;
  requires_disclosure boolean := false;
  can_issue boolean := false;
  version_id uuid;
begin
  classes:=private.sharing_audience_classes(caller);
  if caller is null or not private.sharing_campaign_is_eligible(caller,p_campaign_id,classes) then return '{}'::jsonb; end if;
  favorites_on:=private.sharing_feature_enabled('favorite_channels',caller,classes,p_campaign_id,null);
  can_issue:=private.sharing_feature_enabled('personalized_links',caller,classes,p_campaign_id,null);
  if can_issue and exists(select 1 from public.affiliates a where a.user_id=caller and a.status='approved' and a.removed_at is null)
    and not private.sharing_feature_enabled('affiliate_referral_links',caller,classes,p_campaign_id,null) then
    can_issue:=false;
  end if;
  if can_issue then
    requires_disclosure:=(private.sharing_resolve_beneficiary(caller,p_campaign_id,classes)->>'beneficiary_id') is not null;
    if requires_disclosure then
      select v.id into version_id from public.sharing_campaigns c join public.sharing_campaign_versions v
        on v.campaign_id=c.id and v.version_no=c.published_version_no where c.id=p_campaign_id;
      can_issue:=private.sharing_review_decision(version_id)='commission';
    end if;
  end if;
  return jsonb_build_object('favorite_channels',favorites_on,
    'favorites',case when favorites_on then coalesce((select jsonb_agg(f.channel_key order by f.created_at)
      from private.sharing_favorites f where f.user_id=caller
      and exists(select 1 from public.list_my_share_campaign_channels(p_campaign_id) ch where ch.channel_key=f.channel_key)),
      '[]'::jsonb) else '[]'::jsonb end,
    'share_again',private.sharing_feature_enabled('share_again',caller,classes,p_campaign_id,null),
    'can_issue',can_issue,'requires_disclosure',requires_disclosure);
end;
$$;
