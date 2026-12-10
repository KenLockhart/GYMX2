begin;

-- A self-service Coach who starts on the Coach plan must have a current, trusted combined
-- membership before nutrition education becomes effective. Once activation.plan records
-- coach_nutritionist, the existing 30-day professional good-standing grace applies. Nutritionist
-- plans keep their existing current nutritionist/combined payment check and grace. Admin-created
-- professionals without an activation row keep their existing behavior.
create function private.has_current_nutrition_membership(target_coach_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with activation as (
    select a.plan
    from public.coach_activations a
    where a.coach_id = target_coach_id
  )
  select case
    when not exists (select 1 from activation) then true
    when (select plan from activation) = 'coach' then
      not exists (
        select 1
        from public.platform_membership_deletion_locks pdl
        where pdl.member_id = target_coach_id
      )
      and (
        exists (
          select 1
          from public.platform_memberships pm
          where pm.member_id = target_coach_id
            and pm.tier = 'coach_nutritionist'
            and pm.status = 'active'
            and pm.current_period_end > now()
        )
        or exists (
          select 1
          from public.platform_test_entitlements pte
          where pte.member_id = target_coach_id
            and pte.tier = 'coach_nutritionist'
            and pte.revoked_at is null
        )
      )
    when (select plan from activation) in ('nutritionist', 'coach_nutritionist') then
      private.coach_in_good_standing(target_coach_id)
    else false
  end;
$$;
revoke all on function private.has_current_nutrition_membership(uuid)
  from public, anon, authenticated, service_role;

create or replace function private.has_professional_capability(
  p_coach_id uuid,
  p_capability text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.coach_professional_capabilities c on c.coach_id = p.id
    where p.id = p_coach_id
      and p.role::text = 'coach'
      and c.capability = p_capability
      and c.status = 'approved'
      and (
        c.capability <> 'nutrition_education'
        or private.has_current_nutrition_membership(p.id)
      )
      and (
        c.capability = 'fitness_training'
        or exists (
          select 1 from public.coach_credentials cr
          where cr.id = c.credential_id
            and cr.coach_id = c.coach_id
            and cr.authorization_revision = c.credential_revision
            and cr.professional_classification = c.classification
            and cr.jurisdiction_country = c.jurisdiction_country
            and cr.jurisdiction_region = c.jurisdiction_region
            and cr.status = 'verified'
            and (cr.expires_on is null or cr.expires_on >= current_date)
            and c.jurisdiction_country = 'US'
            and private.is_us_state_code(c.jurisdiction_region)
        )
      )
  );
$$;
revoke all on function private.has_professional_capability(uuid, text) from public, anon;
grant execute on function private.has_professional_capability(uuid, text) to authenticated;

create or replace function public.list_nutrition_education_profiles()
returns table (coach_id uuid, classification text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.coach_id, c.classification
  from public.coach_professional_capabilities c
  join public.coach_profiles_public published on published.coach_id = c.coach_id
  join public.profiles p on p.id = c.coach_id and p.role::text = 'coach'
  join public.coach_credentials cr
    on cr.id = c.credential_id
   and cr.coach_id = c.coach_id
   and cr.authorization_revision = c.credential_revision
   and cr.professional_classification = c.classification
   and cr.jurisdiction_country = c.jurisdiction_country
   and cr.jurisdiction_region = c.jurisdiction_region
  where (select auth.uid()) is not null
    and c.capability = 'nutrition_education'
    and c.status = 'approved'
    and private.has_professional_capability(c.coach_id, 'nutrition_education')
    and cr.status = 'verified'
    and (cr.expires_on is null or cr.expires_on >= current_date)
    and c.jurisdiction_country = 'US'
    and private.is_us_state_code(c.jurisdiction_region)
    and (c.coach_id = (select auth.uid()) or private.coach_publicly_visible(c.coach_id))
  order by c.classification;
$$;
revoke all on function public.list_nutrition_education_profiles() from public, anon;
grant execute on function public.list_nutrition_education_profiles() to authenticated;

create or replace function private.nutrition_template_author_is_current(p_author_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    join public.coach_professional_capabilities c on c.coach_id = p.id
      and c.capability = 'nutrition_education' and c.status = 'approved'
    join public.coach_credentials cr on cr.id = c.credential_id and cr.coach_id = c.coach_id
      and cr.authorization_revision = c.credential_revision
      and cr.professional_classification = c.classification
      and cr.jurisdiction_country = c.jurisdiction_country
      and cr.jurisdiction_region = c.jurisdiction_region
      and cr.status = 'verified' and (cr.expires_on is null or cr.expires_on >= current_date)
      and cr.jurisdiction_country = 'US'
    where p.id = p_author_id and p.role::text = 'coach'
      and c.jurisdiction_country = 'US'
      and private.is_us_state_code(c.jurisdiction_region)
      and private.has_current_nutrition_membership(p_author_id)
  );
$$;
revoke all on function private.nutrition_template_author_is_current(uuid)
  from public, anon, authenticated, service_role;

-- A trusted, active combined membership sync may promote an existing self-service Coach plan.
-- It never changes roles or grants capabilities. platform_memberships is writable only by the
-- service role; unpaid, expired, and other-tier syncs do not promote activation.plan.
create function private.promote_current_combined_coach_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.tier = 'coach_nutritionist'
    and new.status = 'active'
    and new.current_period_end > now()
    and not exists (
      select 1 from public.platform_membership_deletion_locks pdl
      where pdl.member_id = new.member_id
    )
  then
    update public.coach_activations
    set plan = 'coach_nutritionist', updated_at = now()
    where coach_id = new.member_id and plan = 'coach';
  end if;
  return new;
end;
$$;
revoke all on function private.promote_current_combined_coach_plan()
  from public, anon, authenticated, service_role;

drop trigger if exists platform_memberships_promote_current_combined_plan
  on public.platform_memberships;
create trigger platform_memberships_promote_current_combined_plan
after insert or update of tier, status, current_period_end on public.platform_memberships
for each row execute function private.promote_current_combined_coach_plan();

-- Keep the existing 30-day good-standing window when a combined plan loses its qualifying tier.
-- An active lower tier does not clear the lapse timestamp for a higher registered plan.
create or replace function private.track_coach_membership_lapse()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.coach_activations a where a.coach_id = new.member_id
  ) then
    return new;
  end if;

  if private.coach_membership_paid(new.member_id) then
    update public.coach_activations
    set membership_lapsed_at = null, updated_at = now()
    where coach_id = new.member_id and membership_lapsed_at is not null;
  else
    update public.coach_activations
    set membership_lapsed_at = coalesce(
      membership_lapsed_at,
      least(now(), new.current_period_end)
    ), updated_at = now()
    where coach_id = new.member_id and membership_lapsed_at is null;
  end if;
  return new;
end;
$$;
revoke all on function private.track_coach_membership_lapse()
  from public, anon, authenticated, service_role;

commit;
