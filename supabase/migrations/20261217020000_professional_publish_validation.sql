-- Enforce the same required Coach draft completion and wording checks at the trusted
-- publication boundary used by both activation and self-publishing.

create function private.coach_profile_js_whitespace()
returns text
language sql
immutable
set search_path = ''
as $$
  select chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || chr(32) || chr(160) || chr(5760)
    || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198)
    || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239)
    || chr(8287) || chr(12288) || chr(65279);
$$;
revoke all on function private.coach_profile_js_whitespace() from public, anon, authenticated;

create function private.coach_profile_trim(target_value text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select btrim(target_value, private.coach_profile_js_whitespace());
$$;
revoke all on function private.coach_profile_trim(text) from public, anon, authenticated;

create function private.coach_profile_js_length(target_value text)
returns integer
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  index_value integer;
  codepoint text;
  units integer := 0;
begin
  -- JS String.length counts UTF-16 code units: BMP codepoints count once and astral codepoints twice.
  for index_value in 1..char_length(target_value) loop
    codepoint := substr(target_value, index_value, 1);
    units := units + case when octet_length(convert_to(codepoint, 'UTF8')) = 4 then 2 else 1 end;
  end loop;
  return units;
end;
$$;
revoke all on function private.coach_profile_js_length(text) from public, anon, authenticated;

create function private.coach_profile_text_valid(target_value jsonb, max_length integer, min_length integer default 0)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(target_value) = 'string'
    and private.coach_profile_js_length(private.coach_profile_trim(target_value #>> '{}'))
      between min_length and max_length,
    false
  );
$$;
revoke all on function private.coach_profile_text_valid(jsonb, integer, integer) from public, anon, authenticated;

create function private.coach_profile_text_list_valid(
  target_value jsonb, max_items integer, min_items integer, min_length integer, max_length integer
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  item jsonb;
begin
  if jsonb_typeof(target_value) is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(target_value) < min_items
     or jsonb_array_length(target_value) > max_items then
    return false;
  end if;
  for item in select value from jsonb_array_elements(target_value) loop
    if not private.coach_profile_text_valid(item, max_length, min_length) then
      return false;
    end if;
  end loop;
  return true;
end;
$$;
revoke all on function private.coach_profile_text_list_valid(jsonb, integer, integer, integer, integer)
  from public, anon, authenticated;

create function private.coach_profile_enum_list_valid(
  target_value jsonb, max_items integer, min_items integer, allowed_values text[]
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  item jsonb;
begin
  if jsonb_typeof(target_value) is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(target_value) < min_items
     or jsonb_array_length(target_value) > max_items then
    return false;
  end if;
  for item in select value from jsonb_array_elements(target_value) loop
    if jsonb_typeof(item) is distinct from 'string'
       or not coalesce((item #>> '{}') = any (allowed_values), false) then
      return false;
    end if;
  end loop;
  return true;
end;
$$;
revoke all on function private.coach_profile_enum_list_valid(jsonb, integer, integer, text[])
  from public, anon, authenticated;

create function private.coach_draft_is_publishable(target_data jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  section jsonb;
  item jsonb;
  pair record;
  package_has_name boolean := false;
  package_price numeric;
  style_values text[];
  love_values constant text[] := array['encouragement', 'tough_love', 'education', 'connection', 'milestones'];
  service_values constant text[] := array[
    'Live one-on-one video sessions', 'Personalized training plans', 'Prerecorded workout library',
    'Individual exercise demonstrations', 'Form-review video submissions', 'Progress tracking',
    'Weekly check-ins', 'Daily accountability', 'In-app messaging', 'Group coaching',
    'Hybrid coaching', 'In-person sessions'
  ];
  population_values constant text[] := array[
    'Complete beginners', 'Returning exercisers', 'Weight-loss clients', 'Muscle-building clients',
    'Strength training', 'Bodybuilding', 'Seniors', 'Busy professionals', 'Athletes', 'Women', 'Men',
    'Mobility-focused clients', 'People with disabilities', 'Postpartum clients', 'General wellness',
    'Functional fitness', 'Home workout clients', 'Gym-based clients'
  ];
  policy_values constant text[] := array['commitment', 'renewal', 'cancellation', 'refund', 'pause', 'missed', 'fees'];
  detail_values constant text[] := array[
    'sessionLength', 'frequency', 'channels', 'responseTime', 'equipment', 'environments',
    'reviewFrequency', 'adjustments'
  ];
begin
  if jsonb_typeof(target_data) is distinct from 'object' then
    return false;
  end if;

  -- Basics, specialties and formats. These are the required fields in profileCompletion().
  if not private.coach_profile_text_valid(target_data->'headline', 160, 1)
     or not private.coach_profile_text_valid(target_data->'location', 80, 1)
     or not private.coach_profile_enum_list_valid(target_data->'formats', 2, 1, array['online', 'in_person'])
     or not private.coach_profile_text_list_valid(target_data->'specialties', 3, 1, 1, 30) then
    return false;
  end if;

  -- Zod parses each top-level group as a whole. Validate its optional members too, so a malformed
  -- optional value cannot cause readDraft() to reset an otherwise complete required group.
  section := target_data->'about';
  if jsonb_typeof(section) is distinct from 'object'
     or not private.coach_profile_text_valid(section->'intro', 2000, 80) then
    return false;
  end if;
  if section ? 'threeWords' and not private.coach_profile_text_list_valid(section->'threeWords', 3, 0, 1, 20) then return false; end if;
  if section ? 'interests' and not private.coach_profile_text_list_valid(section->'interests', 8, 0, 1, 40) then return false; end if;
  if section ? 'funFacts' and not private.coach_profile_text_list_valid(section->'funFacts', 4, 0, 1, 120) then return false; end if;
  if section ? 'quote' and not private.coach_profile_text_valid(section->'quote', 200, 0) then return false; end if;
  if section ? 'prompts' then
    if jsonb_typeof(section->'prompts') is distinct from 'array' then return false; end if;
    if jsonb_array_length(section->'prompts') > 6 then return false; end if;
    for item in select value from jsonb_array_elements(section->'prompts') loop
      if jsonb_typeof(item) is distinct from 'object'
         or jsonb_typeof(item->'prompt') is distinct from 'string'
         or not coalesce((item->>'prompt') = any (array[
           'The biggest reason I became a coach is…', 'My coaching superpower is…',
           'If you''re nervous about starting, here''s what I want you to know…',
           'Something most people don''t know about me…', 'What makes working with me different…',
           'My training philosophy in one sentence…'
         ]), false)
       or (item ? 'answer' and not private.coach_profile_text_valid(item->'answer', 500, 0)) then
        return false;
      end if;
    end loop;
  end if;

  -- populations is an array of {label,note}, not a string enum array.
  if jsonb_typeof(target_data->'populations') is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(target_data->'populations') < 1
     or jsonb_array_length(target_data->'populations') > 18 then
    return false;
  end if;
  for item in select value from jsonb_array_elements(target_data->'populations') loop
    if jsonb_typeof(item) is distinct from 'object'
       or jsonb_typeof(item->'label') is distinct from 'string'
       or not coalesce((item->>'label') = any (population_values), false)
       or (item ? 'note' and not private.coach_profile_text_valid(item->'note', 200, 0)) then
      return false;
    end if;
  end loop;

  -- All five coaching-style primary choices and the primary love language are required.
  section := target_data->'style';
  if jsonb_typeof(section) is distinct from 'object' then return false; end if;
  for pair in
    select * from (values
      ('motivation', array['encouraging', 'demanding', 'energetic', 'calm']::text[]),
      ('structure', array['high', 'moderate', 'flexible']::text[]),
      ('communication', array['friendly', 'direct', 'educational', 'high_energy']::text[]),
      ('accountability', array['daily', 'several', 'weekly', 'independent']::text[]),
      ('relationship', array['mentor', 'partner', 'educator', 'companion']::text[])
    ) as options(key, allowed)
  loop
    item := section->pair.key;
    if jsonb_typeof(item) is distinct from 'object'
       or jsonb_typeof(item->'primary') is distinct from 'string'
       or not coalesce((item->>'primary') = any (pair.allowed), false)
       or (item ? 'secondary' and jsonb_typeof(item->'secondary') is distinct from 'null'
           and (jsonb_typeof(item->'secondary') is distinct from 'string'
                or not coalesce((item->>'secondary') = any (pair.allowed), false))) then
      return false;
    end if;
  end loop;
  if section ? 'traits' and not private.coach_profile_text_list_valid(section->'traits', 8, 0, 1, 40) then return false; end if;
  if section ? 'note' and not private.coach_profile_text_valid(section->'note', 300, 0) then return false; end if;

  section := target_data->'loveLanguages';
  if jsonb_typeof(section) is distinct from 'object'
     or jsonb_typeof(section->'primary') is distinct from 'string'
     or not coalesce((section->>'primary') = any (love_values), false)
     or (section ? 'secondary' and jsonb_typeof(section->'secondary') is distinct from 'null'
         and (jsonb_typeof(section->'secondary') is distinct from 'string'
              or not coalesce((section->>'secondary') = any (love_values), false))) then
    return false;
  end if;

  -- Optional fields inside coaching still participate in that top-level Zod parse.
  section := target_data->'coaching';
  if jsonb_typeof(section) is distinct from 'object'
     or not private.coach_profile_enum_list_valid(section->'included', 12, 1, service_values) then
    return false;
  end if;
  if section ? 'customization' and jsonb_typeof(section->'customization') is distinct from 'null'
     and (jsonb_typeof(section->'customization') is distinct from 'string'
          or section->>'customization' not in ('custom', 'mixed', 'template')) then return false; end if;
  if section ? 'details' then
    if jsonb_typeof(section->'details') is distinct from 'object' then return false; end if;
    for pair in select key, value from jsonb_each(section->'details') loop
      if not (pair.key = any (detail_values)) or not private.coach_profile_text_valid(pair.value, 120, 0) then return false; end if;
    end loop;
  end if;

  if not (target_data ? 'experienceYears') or jsonb_typeof(target_data->'experienceYears') is distinct from 'number' then return false; end if;
  if (target_data->>'experienceYears')::numeric < 0
     or (target_data->>'experienceYears')::numeric > 60
     or trunc((target_data->>'experienceYears')::numeric) <> (target_data->>'experienceYears')::numeric then
    return false;
  end if;

  -- Every package must survive the Zod parse; at least one nonblank name is required.
  section := target_data->'packages';
  if jsonb_typeof(section) is distinct from 'array' then return false; end if;
  if jsonb_array_length(section) < 1 or jsonb_array_length(section) > 8 then return false; end if;
  for item in select value from jsonb_array_elements(section) loop
    if jsonb_typeof(item) is distinct from 'object'
       or jsonb_typeof(item->'kind') is distinct from 'string'
       or item->>'kind' not in ('monthly', 'premium', 'package', 'single', 'group', 'trial', 'intro')
       or jsonb_typeof(item->'priceCents') is distinct from 'number' then
      return false;
    end if;
    package_price := (item->>'priceCents')::numeric;
    if package_price < 0 or package_price > 1000000 or trunc(package_price) <> package_price then return false; end if;
    if item ? 'name' and not private.coach_profile_text_valid(item->'name', 60, 0) then return false; end if;
    if item ? 'sessions' and not private.coach_profile_text_valid(item->'sessions', 80, 0) then return false; end if;
    if item ? 'duration' and not private.coach_profile_text_valid(item->'duration', 60, 0) then return false; end if;
    if item ? 'includes' and not private.coach_profile_text_list_valid(item->'includes', 6, 0, 1, 80) then return false; end if;
    if item ? 'featured' and jsonb_typeof(item->'featured') is distinct from 'boolean' then return false; end if;
    if private.coach_profile_text_valid(item->'name', 60, 1) then package_has_name := true; end if;
  end loop;
  if not package_has_name then return false; end if;

  -- The cancellation entry is required. Validate every supplied policy so readDraft() cannot
  -- replace the whole policy object and lose it.
  section := target_data->'policies';
  if jsonb_typeof(section) is distinct from 'object' or not private.coach_profile_text_valid(section->'cancellation', 200, 1) then return false; end if;
  for pair in select key, value from jsonb_each(section) loop
    if not (pair.key = any (policy_values)) or not private.coach_profile_text_valid(pair.value, 200, 0) then return false; end if;
  end loop;

  return true;
end;
$$;
revoke all on function private.coach_draft_is_publishable(jsonb) from public, anon, authenticated;

create function private.coach_draft_claims_are_allowed(target_data jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  draft_text text := translate(
    target_data::text,
    private.coach_profile_js_whitespace(),
    repeat(' ', private.coach_profile_js_length(private.coach_profile_js_whitespace()))
  );
begin
  -- Keep in sync with profileWarnings(draft): RISKY and UNCHECKABLE only. The optional
  -- credential-backed certification branch is intentionally not part of publishing validation.
  if draft_text ~* '(^|[^A-Za-z0-9_])guarantee(d|s)?([^A-Za-z0-9_]|$)'
     or draft_text ~* '(^|[^A-Za-z0-9_])(cure|diagnos[a-zA-Z0-9_]*|prescri[a-zA-Z0-9_]*|treat(s|ing|ment)? (diabetes|disease|injur[a-zA-Z0-9_]*))([^A-Za-z0-9_]|$)'
     or draft_text ~* '(^|[^A-Za-z0-9_])(registered dietitian|RD|doctor|physician|physical therapist)([^A-Za-z0-9_]|$)'
     or draft_text ~* '(^|[^A-Za-z0-9_])(venmo|cash ?app|zelle|paypal\.me|text me at|call me at)([^A-Za-z0-9_]|$)'
     or draft_text ~* '# ?1([^A-Za-z0-9_]|$)'
     or draft_text ~* '(^|[^A-Za-z0-9_])(number one|best (coach|trainer|in)|top[- ]rated)([^A-Za-z0-9_]|$)'
     or draft_text ~* '(^|[^A-Za-z0-9_])(lose|drop|shed) +[0-9]+ *(lbs?|pounds|kg|kilos?) +(in|within) +[0-9]+ *(days?|weeks?)([^A-Za-z0-9_]|$)'
     or draft_text ~* '(^|[^A-Za-z0-9_])(fda|clinically) (approved|proven)([^A-Za-z0-9_]|$)' then
    return false;
  end if;
  return true;
end;
$$;
revoke all on function private.coach_draft_claims_are_allowed(jsonb) from public, anon, authenticated;

create or replace function private.publish_coach_draft(target_coach_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft public.coach_profile_drafts%rowtype;
  coach_identity text;
begin
  select * into draft from public.coach_profile_drafts
  where coach_id = target_coach_id
  for update;
  if not found or draft.photo_path is null
     or private.coach_profile_trim(draft.photo_path) = '' then
    raise exception 'Finish your profile and add a photo first' using errcode = 'P0001';
  end if;
  if not private.coach_draft_is_publishable(draft.data) then
    raise exception 'Finish every required profile section before publishing' using errcode = 'P0001';
  end if;
  if not private.coach_draft_claims_are_allowed(draft.data) then
    raise exception 'Remove claims GYMX2 does not allow before publishing' using errcode = 'P0001';
  end if;

  coach_identity := case
    when draft.data->>'identity' in ('woman', 'man', 'nonbinary') then draft.data->>'identity'
  end;
  insert into public.coach_profiles_public (coach_id, data, photo_path, published_at, identity)
  values (draft.coach_id, draft.data - 'identity', draft.photo_path, now(), coach_identity)
  on conflict (coach_id) do update
    set data = excluded.data, photo_path = excluded.photo_path,
        published_at = excluded.published_at, identity = excluded.identity;
  update public.coach_profile_drafts
  set status = 'approved', review_note = '', submitted_at = coalesce(submitted_at, now()),
      reviewed_at = now(), reviewed_by = null
  where coach_id = target_coach_id;
end;
$$;
revoke all on function private.publish_coach_draft(uuid) from public, anon, authenticated;
