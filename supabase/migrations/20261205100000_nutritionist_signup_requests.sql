-- Sign-up metadata is untrusted intent only. New accounts always start as members;
-- professional capabilities created here remain pending until an administrator reviews them.
alter table public.coach_professional_capabilities
  drop constraint coach_professional_capabilities_source_check,
  add constraint coach_professional_capabilities_source_check
    check (source in ('legacy_seed', 'admin_role', 'nutrition_application', 'signup'));

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_name text := left(trim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), 80);
  requested_locale text := new.raw_user_meta_data ->> 'locale';
  signup_account_type text := coalesce(new.raw_user_meta_data ->> 'account_type', '');
  signup_region text := upper(trim(coalesce(new.raw_user_meta_data ->> 'requested_professional_region', '')));
  profile_classification text := 'fitness_trainer';
  profile_region text;
  capability_id uuid;
begin
  -- A valid explicit choice takes precedence; old clients may still send only coach_requested.
  if signup_account_type not in ('member', 'coach', 'nutritionist', 'coach_nutritionist') then
    signup_account_type := case
      when coalesce(new.raw_user_meta_data ->> 'coach_requested', '') = 'true' then 'coach'
      else 'member'
    end;
  end if;

  -- Malformed direct auth metadata must not fail account creation or create a capability.
  if signup_account_type in ('nutritionist', 'coach_nutritionist')
     and not private.is_us_state_code(signup_region) then
    signup_account_type := 'member';
  end if;

  if signup_account_type in ('nutritionist', 'coach_nutritionist') then
    profile_classification := 'nutritionist';
    profile_region := signup_region;
  end if;

  insert into public.profiles (
    id, role, display_name, coach_requested, locale,
    requested_professional_classification, requested_professional_region
  ) values (
    new.id,
    'member',
    coalesce(nullif(requested_name, ''), 'New member'),
    signup_account_type <> 'member',
    case when requested_locale in ('en', 'es') then requested_locale else 'en' end,
    profile_classification,
    profile_region
  );

  if signup_account_type in ('coach', 'coach_nutritionist') then
    capability_id := null;
    insert into public.coach_professional_capabilities (
      coach_id, capability, classification, status, source
    ) values (
      new.id, 'fitness_training', 'fitness_trainer', 'requested', 'signup'
    )
    on conflict (coach_id, capability, classification, jurisdiction_region) do nothing
    returning id into capability_id;

    if capability_id is not null then
      insert into public.coach_professional_capability_events (capability_id, actor_id, action)
      values (capability_id, new.id, 'requested');
    end if;
  end if;

  if signup_account_type in ('nutritionist', 'coach_nutritionist') then
    capability_id := null;
    insert into public.coach_professional_capabilities (
      coach_id, capability, classification, status, jurisdiction_country,
      jurisdiction_region, source
    ) values (
      new.id, 'nutrition_education', 'nutritionist', 'requested', 'US',
      signup_region, 'nutrition_application'
    )
    on conflict (coach_id, capability, classification, jurisdiction_region) do nothing
    returning id into capability_id;

    if capability_id is not null then
      insert into public.coach_professional_capability_events (capability_id, actor_id, action)
      values (capability_id, new.id, 'requested');
    end if;
  end if;

  return new;
end;
$$;
