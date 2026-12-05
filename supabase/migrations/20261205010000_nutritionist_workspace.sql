-- Nutritionist workspace flow. Approval remains the canonical professional capability;
-- private authoring does not grant publication, assignment, clinical, or member-data access.

alter table public.coach_professional_capabilities
  drop constraint coach_professional_capabilities_status_check,
  add constraint coach_professional_capabilities_status_check
    check (status in ('requested', 'needs_info', 'approved', 'rejected', 'revoked'));

alter table public.coach_professional_capability_events
  drop constraint coach_professional_capability_events_action_check,
  add constraint coach_professional_capability_events_action_check
    check (action in ('requested', 'needs_info', 'approved', 'rejected', 'revoked'));

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('like', 'comment', 'reply', 'announcement', 'message', 'progress_reply', 'removed', 'mention', 'nutrition_review'));
alter table public.notification_settings drop constraint notification_settings_type_check;
alter table public.notification_settings add constraint notification_settings_type_check
  check (type in ('like', 'comment', 'reply', 'announcement', 'message', 'progress_reply', 'removed', 'mention', 'nutrition_review'));

-- Intent is explicit even when a capability is currently revoked or otherwise inactive.
create or replace function private.is_nutritionist_only_workspace(target_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = target_user_id and p.role::text = 'coach'
  )
  and exists (
    select 1 from public.coach_professional_capabilities n
    where n.coach_id = target_user_id
      and n.capability = 'nutrition_education'
      and n.source in ('nutrition_application', 'admin_role')
  )
  and not exists (
    select 1 from public.coach_professional_capabilities f
    where f.coach_id = target_user_id and f.capability = 'fitness_training'
  );
$$;
revoke all on function private.is_nutritionist_only_workspace(uuid)
  from public, anon, authenticated, service_role;

create function private.has_nutrition_workspace_intent(target_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    join public.coach_professional_capabilities c on c.coach_id = p.id
    where p.id = target_user_id and p.role::text = 'coach'
      and c.capability = 'nutrition_education'
      and c.source in ('nutrition_application', 'admin_role')
  );
$$;
revoke all on function private.has_nutrition_workspace_intent(uuid)
  from public, anon, authenticated, service_role;

create function private.notify_nutrition_review(
  target_user_id uuid,
  target_actor_id uuid,
  target_capability_id uuid,
  target_action text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if target_action not in ('needs_info', 'approved', 'rejected') then
    raise exception 'Invalid nutrition review notification' using errcode = '22023';
  end if;
  insert into public.notifications (
    recipient_id, type, actor_id, link, group_key, count, updated_at
  ) values (
    target_user_id, 'nutrition_review', target_actor_id,
    '/profile/coach?tab=credentials',
    'nutrition-review:' || target_capability_id::text || ':' || target_action,
    1, now()
  )
  on conflict (recipient_id, group_key) where read_at is null
  do update set
    count = public.notifications.count + 1,
    actor_id = excluded.actor_id,
    link = excluded.link,
    updated_at = excluded.updated_at;
end;
$$;
revoke all on function private.notify_nutrition_review(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;

create or replace function public.apply_for_nutrition_education(
  p_classification text,
  p_region text
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  capability_id uuid;
begin
  if caller is null or not (select private.has_role(caller, 'coach')) then
    raise exception 'Coach access required' using errcode = '42501';
  end if;
  if p_classification not in (
    'nutritionist', 'certified_nutrition_coach', 'registered_dietitian',
    'licensed_dietitian_nutritionist', 'sports_nutrition'
  ) or not private.is_us_state_code(p_region) then
    raise exception 'Choose a nutrition qualification and US state' using errcode = '22023';
  end if;

  insert into public.coach_professional_capabilities (
    coach_id, capability, classification, status, jurisdiction_country,
    jurisdiction_region, source
  ) values (
    caller, 'nutrition_education', p_classification, 'requested', 'US', upper(p_region),
    'nutrition_application'
  )
  on conflict (coach_id, capability, classification, jurisdiction_region) do update
    set status = 'requested',
        jurisdiction_country = excluded.jurisdiction_country,
        jurisdiction_region = excluded.jurisdiction_region,
        credential_id = null,
        credential_revision = null,
        reviewed_by = null,
        reviewed_at = null,
        review_note = '',
        source = 'nutrition_application',
        updated_at = now()
    where public.coach_professional_capabilities.status in ('needs_info', 'rejected', 'revoked')
      or (
        public.coach_professional_capabilities.status = 'approved'
        and not exists (
          select 1 from public.coach_credentials cr
          where cr.id = public.coach_professional_capabilities.credential_id
            and cr.coach_id = public.coach_professional_capabilities.coach_id
            and cr.status = 'verified'
            and cr.authorization_revision = public.coach_professional_capabilities.credential_revision
            and (cr.expires_on is null or cr.expires_on >= current_date)
        )
      )
  returning id into capability_id;

  if capability_id is null then
    select c.id into capability_id
    from public.coach_professional_capabilities c
    where c.coach_id = caller
      and c.capability = 'nutrition_education'
      and c.classification = p_classification
      and c.jurisdiction_region = upper(p_region);
  else
    insert into public.coach_professional_capability_events (capability_id, actor_id, action)
      values (capability_id, caller, 'requested');
  end if;
  return capability_id;
end;
$$;
revoke all on function public.apply_for_nutrition_education(text, text) from public, anon;
grant execute on function public.apply_for_nutrition_education(text, text) to authenticated;

create or replace function public.review_nutrition_education_capability(
  p_capability_id uuid,
  p_credential_id uuid,
  p_approve boolean,
  p_note text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  application public.coach_professional_capabilities%rowtype;
  credential public.coach_credentials%rowtype;
  caller uuid := (select auth.uid());
  event_action text;
begin
  if caller is null or not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if char_length(coalesce(p_note, '')) > 500
     or (not p_approve and char_length(btrim(coalesce(p_note, ''))) = 0) then
    raise exception 'Add a review note' using errcode = '22023';
  end if;

  select * into application
  from public.coach_professional_capabilities selected
  where selected.id = p_capability_id and selected.capability = 'nutrition_education'
    and selected.source in ('nutrition_application', 'admin_role')
    and selected.id = (
      select latest.id from public.coach_professional_capabilities latest
      where latest.coach_id = selected.coach_id
        and latest.capability = 'nutrition_education'
        and latest.source in ('nutrition_application', 'admin_role')
        and latest.classification = selected.classification
        and latest.jurisdiction_region = selected.jurisdiction_region
      order by latest.created_at desc, latest.id desc limit 1
    )
  for update;
  if not found or application.status not in ('requested', 'needs_info') then
    raise exception 'This nutrition application is not waiting for review' using errcode = 'P0001';
  end if;

  if p_approve then
    select * into credential
    from public.coach_credentials
    where id = p_credential_id and coach_id = application.coach_id
    for share;
    if not found
       or credential.status <> 'verified'
       or credential.professional_classification <> application.classification
       or credential.jurisdiction_country <> 'US'
       or credential.jurisdiction_region <> application.jurisdiction_region
       or (credential.expires_on is not null and credential.expires_on < current_date) then
      raise exception 'Choose a current verified credential for this exact qualification and state'
        using errcode = 'P0001';
    end if;
    update public.coach_professional_capabilities
    set status = 'approved', credential_id = credential.id,
        credential_revision = credential.authorization_revision,
        reviewed_by = caller, reviewed_at = now(),
        review_note = left(btrim(p_note), 500), updated_at = now()
    where id = application.id;
    event_action := 'approved';
  else
    update public.coach_professional_capabilities
    set status = 'rejected', credential_id = null, credential_revision = null,
        reviewed_by = caller, reviewed_at = now(),
        review_note = left(btrim(p_note), 500), updated_at = now()
    where id = application.id;
    event_action := 'rejected';
  end if;

  insert into public.coach_professional_capability_events (capability_id, actor_id, action, note)
    values (application.id, caller, event_action, left(btrim(coalesce(p_note, '')), 500));
  perform private.notify_nutrition_review(application.coach_id, caller, application.id, event_action);
end;
$$;
revoke all on function public.review_nutrition_education_capability(uuid, uuid, boolean, text)
  from public, anon;
grant execute on function public.review_nutrition_education_capability(uuid, uuid, boolean, text)
  to authenticated;

create function public.request_nutrition_education_info(
  p_capability_id uuid,
  p_note text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  application public.coach_professional_capabilities%rowtype;
  caller uuid := (select auth.uid());
  clean_note text := btrim(coalesce(p_note, ''));
begin
  if caller is null or not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if char_length(clean_note) not between 1 and 500 then
    raise exception 'Add a note explaining what information is needed' using errcode = '22023';
  end if;
  select * into application
  from public.coach_professional_capabilities selected
  where selected.id = p_capability_id and selected.capability = 'nutrition_education'
    and selected.source in ('nutrition_application', 'admin_role')
    and selected.id = (
      select latest.id from public.coach_professional_capabilities latest
      where latest.coach_id = selected.coach_id
        and latest.capability = 'nutrition_education'
        and latest.source in ('nutrition_application', 'admin_role')
        and latest.classification = selected.classification
        and latest.jurisdiction_region = selected.jurisdiction_region
      order by latest.created_at desc, latest.id desc limit 1
    )
  for update;
  if not found or application.status not in ('requested', 'needs_info') then
    raise exception 'This nutrition application is not waiting for review' using errcode = 'P0001';
  end if;
  if application.status = 'needs_info' and application.review_note = clean_note then
    return;
  end if;
  update public.coach_professional_capabilities
  set status = 'needs_info', credential_id = null, credential_revision = null,
      reviewed_by = caller, reviewed_at = now(), review_note = clean_note, updated_at = now()
  where id = application.id;
  insert into public.coach_professional_capability_events (capability_id, actor_id, action, note)
    values (application.id, caller, 'needs_info', clean_note);
  perform private.notify_nutrition_review(application.coach_id, caller, application.id, 'needs_info');
end;
$$;
revoke all on function public.request_nutrition_education_info(uuid, text) from public, anon;
grant execute on function public.request_nutrition_education_info(uuid, text) to authenticated;

-- Own private draft access remains separate from publishing. Pending/rejected intent may draft,
-- and an approved but expired or revision-stale bound credential may keep drafting while renewal
-- is pending. Revoked or missing capability rows do not grant draft access.
create function private.can_manage_private_nutrition_drafts(target_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null
    and target_user_id = (select auth.uid())
    and (
      private.can_author_private_nutrition_content()
      or (
        private.has_nutrition_workspace_intent(target_user_id)
        and (
          exists (
            select 1
            from public.coach_professional_capabilities c
            where c.coach_id = target_user_id
              and c.capability = 'nutrition_education'
              and c.source in ('nutrition_application', 'admin_role')
              and c.status in ('requested', 'needs_info', 'rejected')
          )
          or (
            exists (
              select 1
              from public.coach_professional_capabilities c
              where c.coach_id = target_user_id
                and c.capability = 'nutrition_education'
                and c.source in ('nutrition_application', 'admin_role')
                and c.status = 'approved'
                and c.credential_id is not null
                and c.credential_revision is not null
            )
            and not private.has_professional_capability(target_user_id, 'nutrition_education')
          )
        )
      )
    );
$$;
revoke all on function private.can_manage_private_nutrition_drafts(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.can_manage_private_nutrition_drafts(uuid) to authenticated;

create function public.can_manage_private_nutrition_drafts()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_manage_private_nutrition_drafts((select auth.uid()));
$$;
revoke all on function public.can_manage_private_nutrition_drafts() from public, anon;
grant execute on function public.can_manage_private_nutrition_drafts() to authenticated;

-- Refreshing ingredient snapshots is an owner-private draft operation. Keep the existing
-- unchecked routine and its owner checks; only change the wrapper's role gate.
create or replace function public.refresh_private_nutrition_recipe_facts(p_recipe_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null
     or not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.refresh_private_nutrition_recipe_facts_unchecked(p_recipe_id);
end;
$$;

drop policy "Nutrition authors create their own foods" on public.nutrition_foods;
create policy "Nutrition professionals create their own private food drafts"
on public.nutrition_foods for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and (select private.can_manage_private_nutrition_drafts((select auth.uid())))
);
drop policy "Nutrition authors update their own foods" on public.nutrition_foods;
create policy "Nutrition professionals update their own private food drafts"
on public.nutrition_foods for update to authenticated
using (
  owner_id = (select auth.uid())
  and (select private.can_manage_private_nutrition_drafts((select auth.uid())))
)
with check (
  owner_id = (select auth.uid())
  and (select private.can_manage_private_nutrition_drafts((select auth.uid())))
);

create or replace function public.save_private_nutrition_recipe(
  p_recipe_id uuid,
  p_title text,
  p_description text,
  p_instructions text,
  p_servings integer,
  p_prep_minutes integer,
  p_cook_minutes integer,
  p_dietary_tags text[],
  p_allergen_statement text,
  p_ingredients jsonb,
  p_refresh_food_facts boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null
     or not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.save_private_nutrition_recipe_unchecked(
    p_recipe_id, p_title, p_description, p_instructions, p_servings,
    p_prep_minutes, p_cook_minutes, p_dietary_tags, p_allergen_statement,
    p_ingredients, p_refresh_food_facts
  );
end;
$$;

create or replace function public.duplicate_private_nutrition_recipe(p_recipe_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null
     or not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.duplicate_private_nutrition_recipe_unchecked(p_recipe_id);
end;
$$;

-- Existing meal-plan sources are private owner drafts. Submission and assignment functions
-- continue to call the unchanged current-credential guard from the preceding migrations.
create or replace function public.create_private_nutrition_meal_plan(
  p_title text, p_duration_days integer, p_is_template boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.create_private_nutrition_meal_plan_unchecked(p_title, p_duration_days, p_is_template);
end;
$$;

create or replace function public.update_private_nutrition_meal_plan(
  p_plan_id uuid, p_expected_revision integer, p_title text,
  p_duration_days integer, p_is_template boolean
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.update_private_nutrition_meal_plan_unchecked(
    p_plan_id, p_expected_revision, p_title, p_duration_days, p_is_template
  );
end;
$$;

create or replace function public.set_private_nutrition_meal_day_type(
  p_plan_id uuid, p_expected_revision integer, p_day_index integer, p_day_type text
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.set_private_nutrition_meal_day_type_unchecked(
    p_plan_id, p_expected_revision, p_day_index, p_day_type
  );
end;
$$;

create or replace function public.add_private_nutrition_plan_meal(
  p_plan_id uuid, p_recipe_id uuid, p_expected_revision integer,
  p_day_index integer, p_slot text, p_portions numeric
)
returns table(meal_id uuid, plan_revision integer)
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return query select * from private.add_private_nutrition_plan_meal_unchecked(
    p_plan_id, p_recipe_id, p_expected_revision, p_day_index, p_slot, p_portions
  );
end;
$$;

create or replace function public.update_private_nutrition_plan_meal_portions(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer, p_portions numeric
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.update_private_nutrition_plan_meal_portions_unchecked(
    p_plan_id, p_meal_id, p_expected_revision, p_portions
  );
end;
$$;

create or replace function public.move_private_nutrition_plan_meal(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer,
  p_target_day integer, p_target_slot text, p_target_position integer
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.move_private_nutrition_plan_meal_unchecked(
    p_plan_id, p_meal_id, p_expected_revision,
    p_target_day, p_target_slot, p_target_position
  );
end;
$$;

create or replace function public.delete_private_nutrition_plan_meal(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.delete_private_nutrition_plan_meal_unchecked(
    p_plan_id, p_meal_id, p_expected_revision
  );
end;
$$;

create or replace function public.refresh_private_nutrition_plan_meal(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.refresh_private_nutrition_plan_meal_unchecked(
    p_plan_id, p_meal_id, p_expected_revision
  );
end;
$$;

create or replace function public.duplicate_private_nutrition_meal_plan(
  p_plan_id uuid, p_title text, p_is_template boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_private_nutrition_drafts((select auth.uid())) then
    raise exception 'Private Nutritionist draft access required' using errcode = '42501';
  end if;
  return private.duplicate_private_nutrition_meal_plan_unchecked(
    p_plan_id, p_title, p_is_template
  );
end;
$$;

create function public.nutritionist_workspace_metrics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  active_enrollments bigint;
  followers bigint;
begin
  if caller is null or not private.is_nutritionist_only_workspace(caller) then
    raise exception 'Nutritionist workspace access required' using errcode = '42501';
  end if;
  select count(*)::bigint into active_enrollments
  from (
    select distinct g.program_id, g.member_id
    from public.program_access_grants g
    join public.programs p on p.id = g.program_id
    where p.coach_id = caller and g.status = 'active'
      and (g.source_type = 'one_time' or g.paid_through > now())
    union
    select distinct l.program_id, e.member_id
    from public.program_legacy_enrollments l
    join public.program_enrollments e on e.id = l.enrollment_id
      and e.program_id = l.program_id
    join public.programs p on p.id = l.program_id
    where p.coach_id = caller
  ) active;
  select count(*)::bigint into followers
  from public.follows f where f.followed_id = caller;
  return jsonb_build_object(
    'active_program_enrollments', coalesce(active_enrollments, 0),
    'followers', coalesce(followers, 0)
  );
end;
$$;
revoke all on function public.nutritionist_workspace_metrics() from public, anon;
grant execute on function public.nutritionist_workspace_metrics() to authenticated;

-- Armory visibility is public or members-only, never private. Until a Nutritionist is approved,
-- prevent new and edited Armory e-books from being shown to members through either visibility mode.
create function private.guard_nutritionist_ebook_publication()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() = new.coach_id
     and new.category = 'ebook'
     and private.is_nutritionist_only_workspace(new.coach_id)
     and not private.has_professional_capability(new.coach_id, 'nutrition_education') then
    raise exception 'Current nutrition education approval required before sharing e-books'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_nutritionist_ebook_publication()
  from public, anon, authenticated, service_role;
create trigger armory_nutritionist_ebook_publication
before insert or update on public.armory_items
for each row execute function private.guard_nutritionist_ebook_publication();

-- The database remains authoritative if a pending Nutritionist calls the RPC directly.
create or replace function public.set_program_studio_published(
  target_program_id uuid, target_published boolean
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  p public.programs%rowtype;
begin
  select * into p from public.programs where id = target_program_id for update;
  if not found or p.coach_id <> actor
     or (p.platform_owned and not (select private.is_admin()))
     or (not p.platform_owned and not private.has_role(actor, 'coach')) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if target_published is null then raise exception 'choose publish state' using errcode = '22023'; end if;
  if target_published and private.is_nutritionist_only_workspace(actor)
     and not private.has_professional_capability(actor, 'nutrition_education') then
    raise exception 'Current nutrition education approval required to publish' using errcode = '42501';
  end if;
  if target_published then
    if p.pricing_mode is null or p.price_cents is null or p.price_cents < 1000
       or p.payment_terms_accepted_at is null then
      raise exception 'a paid offer and payment agreement are required' using errcode = '22023';
    end if;
    if not exists (select 1 from public.program_days d where d.program_id = p.id) then
      raise exception 'add at least one lesson before publishing' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.program_days d
      left join public.videos v on v.id = d.video_id
      where d.program_id = p.id and d.video_id is not null
        and (v.id is null or v.status <> 'ready' or not v.paid_program_exclusive or v.coach_id <> p.coach_id)
    ) then
      raise exception 'replace unverified lesson videos before publishing' using errcode = '22023';
    end if;
  end if;
  update public.programs set published = target_published, updated_at = now() where id = p.id;
  return true;
end;
$$;
revoke all on function public.set_program_studio_published(uuid, boolean) from public;
grant execute on function public.set_program_studio_published(uuid, boolean) to authenticated;
