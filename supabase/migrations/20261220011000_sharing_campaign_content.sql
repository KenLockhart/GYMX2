-- Social sharing foundation, PR A2 (stacked on 20261220010000_sharing_foundation.sql).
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
    'disclosure_approved', coalesce(version_row.disclosure_state = 'approved', false),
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
