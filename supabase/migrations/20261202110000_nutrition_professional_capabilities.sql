-- First Nutrition professional slice: classification, verified education capability,
-- and privacy guards around existing trainer-only health readers.

create function private.is_us_state_code(p_code text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select upper(coalesce(p_code, '')) = any (array[
    'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
    'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
    'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
    'VA','WA','WV','WI','WY','DC'
  ]);
$$;
revoke all on function private.is_us_state_code(text) from public, anon;
grant execute on function private.is_us_state_code(text) to authenticated;

alter table public.profiles
  add column requested_professional_classification text not null default 'fitness_trainer',
  add column requested_professional_region text;
alter table public.profiles
  add constraint profiles_requested_professional_classification_check check (
    requested_professional_classification in (
      'fitness_trainer', 'nutritionist', 'certified_nutrition_coach',
      'registered_dietitian', 'licensed_dietitian_nutritionist', 'sports_nutrition'
    )
  ),
  add constraint profiles_requested_professional_region_check check (
    requested_professional_region is null
    or private.is_us_state_code(requested_professional_region)
  ),
  add constraint profiles_nutrition_request_region_required check (
    requested_professional_classification = 'fitness_trainer'
    or requested_professional_region is not null
  );
grant update (requested_professional_classification, requested_professional_region)
  on public.profiles to authenticated;

alter table public.coach_credentials
  add column professional_classification text not null default 'fitness_trainer',
  add column jurisdiction_country text not null default 'US',
  add column jurisdiction_region text,
  add column authorization_revision integer not null default 1 check (authorization_revision > 0),
  add constraint coach_credentials_professional_classification_check check (
    professional_classification in (
      'fitness_trainer', 'nutritionist', 'certified_nutrition_coach',
      'registered_dietitian', 'licensed_dietitian_nutritionist', 'sports_nutrition'
    )
  ),
  add constraint coach_credentials_jurisdiction_country_check check (jurisdiction_country = 'US'),
  add constraint coach_credentials_jurisdiction_region_check check (
    jurisdiction_region is null or private.is_us_state_code(jurisdiction_region)
  ),
  add constraint coach_credentials_nutrition_region_required check (
    professional_classification = 'fitness_trainer' or jurisdiction_region is not null
  ),
  add constraint coach_credentials_id_coach_unique unique (id, coach_id);
grant update (professional_classification, jurisdiction_country, jurisdiction_region)
  on public.coach_credentials to authenticated;
grant insert (professional_classification, jurisdiction_country, jurisdiction_region)
  on public.coach_credentials to authenticated;

create table public.coach_professional_capabilities (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.profiles (id) on delete cascade,
  capability text not null check (capability in ('fitness_training', 'nutrition_education')),
  classification text not null check (classification in (
    'fitness_trainer', 'nutritionist', 'certified_nutrition_coach',
    'registered_dietitian', 'licensed_dietitian_nutritionist', 'sports_nutrition'
  )),
  status text not null check (status in ('requested', 'approved', 'rejected', 'revoked')),
  jurisdiction_country text,
  jurisdiction_region text not null default 'US',
  credential_id uuid,
  credential_revision integer,
  source text not null check (source in ('legacy_seed', 'admin_role', 'nutrition_application')),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '' check (char_length(review_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (coach_id, capability, classification, jurisdiction_region),
  foreign key (credential_id, coach_id)
    references public.coach_credentials (id, coach_id) on delete restrict,
  check (
    (capability = 'fitness_training'
      and classification = 'fitness_trainer'
      and credential_id is null
      and credential_revision is null
      and jurisdiction_country is null
      and jurisdiction_region = 'US')
    or
    (capability = 'nutrition_education'
      and classification <> 'fitness_trainer'
      and jurisdiction_country = 'US'
      and private.is_us_state_code(jurisdiction_region)
      and ((status = 'approved' and credential_id is not null and credential_revision is not null)
        or (status <> 'approved' and credential_revision is null)))
  )
);
create index coach_professional_capabilities_owner_idx
  on public.coach_professional_capabilities (coach_id, status);
create index coach_professional_capabilities_public_idx
  on public.coach_professional_capabilities (capability, status, classification);
alter table public.coach_professional_capabilities enable row level security;
revoke all on public.coach_professional_capabilities from public, anon, authenticated;
grant select on public.coach_professional_capabilities to authenticated;
create policy "Professionals and admins read capability status"
on public.coach_professional_capabilities for select to authenticated
using (coach_id = (select auth.uid()) or (select private.is_admin()));
grant all on public.coach_professional_capabilities to service_role;

create table public.coach_professional_capability_events (
  id uuid primary key default gen_random_uuid(),
  capability_id uuid not null references public.coach_professional_capabilities (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null check (action in ('requested', 'approved', 'rejected', 'revoked')),
  note text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index coach_professional_capability_events_idx
  on public.coach_professional_capability_events (capability_id, created_at);
alter table public.coach_professional_capability_events enable row level security;
revoke all on public.coach_professional_capability_events from public, anon, authenticated;
grant select on public.coach_professional_capability_events to authenticated;
create policy "Professionals and admins read capability history"
on public.coach_professional_capability_events for select to authenticated
using (
  (select private.is_admin())
  or exists (
    select 1 from public.coach_professional_capabilities c
    where c.id = capability_id and c.coach_id = (select auth.uid())
  )
);
grant all on public.coach_professional_capability_events to service_role;

-- Existing coaches retain their approved trainer capability. Missing rows never imply trainer access.
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, source, review_note, reviewed_at
)
select p.id, 'fitness_training', 'fitness_trainer', 'approved', 'legacy_seed',
       'Legacy coach capability seeded by migration.', now()
from public.profiles p
where p.role::text = 'coach'
  on conflict (coach_id, capability, classification, jurisdiction_region) do nothing;

insert into public.coach_professional_capability_events (capability_id, action, note)
select c.id, 'approved', 'Legacy trainer capability seeded by migration.'
from public.coach_professional_capabilities c
where c.source = 'legacy_seed'
  and not exists (
    select 1 from public.coach_professional_capability_events e
    where e.capability_id = c.id and e.action = 'approved'
  );

create function private.has_professional_capability(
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

create function public.apply_for_nutrition_education(
  p_classification text,
  p_region text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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
    where public.coach_professional_capabilities.status in ('rejected', 'revoked')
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

create function public.review_nutrition_education_capability(
  p_capability_id uuid,
  p_credential_id uuid,
  p_approve boolean,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
  from public.coach_professional_capabilities
  where id = p_capability_id and capability = 'nutrition_education'
  for update;
  if not found or application.status <> 'requested' then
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
    set status = 'approved',
        credential_id = credential.id,
        credential_revision = credential.authorization_revision,
        reviewed_by = caller,
        reviewed_at = now(),
        review_note = left(btrim(p_note), 500),
        updated_at = now()
    where id = application.id;
    event_action := 'approved';
  else
    update public.coach_professional_capabilities
    set status = 'rejected',
        credential_id = null,
        credential_revision = null,
        reviewed_by = caller,
        reviewed_at = now(),
        review_note = left(btrim(p_note), 500),
        updated_at = now()
    where id = application.id;
    event_action := 'rejected';
  end if;

  insert into public.coach_professional_capability_events (
    capability_id, actor_id, action, note
  ) values (application.id, caller, event_action, left(btrim(coalesce(p_note, '')), 500));
end;
$$;
revoke all on function public.review_nutrition_education_capability(uuid, uuid, boolean, text)
  from public, anon;
grant execute on function public.review_nutrition_education_capability(uuid, uuid, boolean, text)
  to authenticated;

create function public.list_nutrition_education_profiles()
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
    and cr.status = 'verified'
    and (cr.expires_on is null or cr.expires_on >= current_date)
    and c.jurisdiction_country = 'US'
    and private.is_us_state_code(c.jurisdiction_region)
  order by c.classification;
$$;
revoke all on function public.list_nutrition_education_profiles() from public, anon;
grant execute on function public.list_nutrition_education_profiles() to authenticated;

create function public.list_trainer_profiles()
returns table (coach_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select c.coach_id
  from public.coach_professional_capabilities c
  where (select auth.uid()) is not null
    and c.capability = 'fitness_training'
    and c.status = 'approved'
    and (select private.has_professional_capability(c.coach_id, 'fitness_training'));
$$;
revoke all on function public.list_trainer_profiles() from public, anon;
grant execute on function public.list_trainer_profiles() to authenticated;

-- A verified credential revision is bound to the capability decision. Any edit forces both
-- credential re-verification and a fresh capability decision, including jurisdiction edits.
create or replace function private.credential_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.kind, new.organization, new.title, new.credential_number, new.issued_on,
      new.expires_on, new.document_path, new.professional_classification,
      new.jurisdiction_country, new.jurisdiction_region)
     is distinct from
     (old.kind, old.organization, old.title, old.credential_number, old.issued_on,
      old.expires_on, old.document_path, old.professional_classification,
      old.jurisdiction_country, old.jurisdiction_region)
  then
    new.authorization_revision := old.authorization_revision + 1;
    if old.status in ('pending', 'verified', 'rejected') then
      new.status := 'unverified';
      new.verified_by := null;
      new.verified_at := null;
      new.verification_source := '';
    end if;
    insert into public.credential_events (credential_id, actor_id, action)
    values (new.id, (select auth.uid()), 'changed');
    with invalidated as (
      update public.coach_professional_capabilities
      set status = 'revoked', credential_id = null, credential_revision = null,
          reviewed_by = null, reviewed_at = null,
          review_note = 'Credential details changed; capability review is required.',
          updated_at = now()
      where credential_id = old.id and status = 'approved'
      returning id
    )
    insert into public.coach_professional_capability_events (
      capability_id, actor_id, action, note
    )
    select id, (select auth.uid()), 'revoked',
      'Credential details changed; capability review is required.'
    from invalidated;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- Deleting a qualification safely revokes every capability bound to it before the composite
-- credential FK is checked. Historical decisions remain in the capability event ledger.
create or replace function private.credential_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with invalidated as (
    update public.coach_professional_capabilities
    set status = 'revoked', credential_id = null, credential_revision = null,
        reviewed_by = null, reviewed_at = null,
        review_note = 'Bound credential deleted; capability review is required.',
        updated_at = now()
    where credential_id = old.id and coach_id = old.coach_id and status = 'approved'
    returning id
  )
  insert into public.coach_professional_capability_events (
    capability_id, actor_id, action, note
  )
  select id, (select auth.uid()), 'revoked',
    'Bound credential deleted; capability review is required.'
  from invalidated;
  return old;
end;
$$;
revoke all on function private.credential_deleted() from public, anon, authenticated;
drop trigger if exists coach_credential_deleted on public.coach_credentials;
create trigger coach_credential_deleted
before delete on public.coach_credentials
for each row execute function private.credential_deleted();

-- Legacy coach access is a positive approved capability. New nutrition-only accounts cannot
-- inherit these readers from the broad account role or a member link.
create or replace function private.can_view_tracking(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_user_id = (select auth.uid())
    or (
      (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
      and exists (
        select 1
        from public.profiles p
        join public.coach_members cm on cm.member_id = p.id
        where p.id = target_user_id
          and p.share_tracking
          and cm.coach_id = (select auth.uid())
      )
    );
$$;

drop policy if exists "Members and their coaches see daily check-ins"
  on public.member_daily_checkins;
create policy "Members and trainer-capable coaches see daily check-ins"
on public.member_daily_checkins for select to authenticated
using (
  (member_id = (select auth.uid()) and (select private.has_role((select auth.uid()), 'member')))
  or (
    (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
    and (select private.coaches_member(member_id))
  )
);

drop policy if exists "Members and their coaches see check-ins" on public.checkins;
create policy "Members and trainer-capable coaches see check-ins"
on public.checkins for select to authenticated
using (
  member_id = (select auth.uid())
  or (
    (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
    and (select private.coaches_member(member_id))
  )
);

drop policy if exists "Members and their coaches see replies" on public.checkin_replies;
create policy "Members and trainer-capable coaches see replies"
on public.checkin_replies for select to authenticated
using (
  exists (
    select 1 from public.checkins c
    where c.id = checkin_id
      and (c.member_id = (select auth.uid()) or (
        (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
        and (select private.coaches_member(c.member_id))
      ))
  )
);

drop policy if exists "Coaches reply to their members" on public.checkin_replies;
create policy "Trainer-capable coaches reply to their members"
on public.checkin_replies for insert to authenticated
with check (
  coach_id = (select auth.uid())
  and (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
  and exists (
    select 1 from public.checkins c
    where c.id = checkin_id and (select private.coaches_member(c.member_id))
  )
);

create or replace function private.has_intake_coach_access(p_intake_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
    and exists (
      select 1 from public.intake_coach_access a
      where a.intake_id = p_intake_id and a.coach_id = (select auth.uid())
    );
$$;

drop policy if exists "Members and exact coaches read intake access rows"
  on public.intake_coach_access;
create policy "Members and trainer-capable coaches read intake access rows"
on public.intake_coach_access for select to authenticated
using (
  (coach_id = (select auth.uid())
    and (select private.has_professional_capability((select auth.uid()), 'fitness_training')))
  or (select private.member_intake_owner(intake_id))
);

create or replace function public.coach_member_intake_status(p_member_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  state text;
begin
  if caller is null
     or not (select private.has_professional_capability(caller, 'fitness_training')) then
    raise exception 'Trainer capability required' using errcode = '42501';
  end if;
  select case
    when exists (
      select 1 from public.intake_coach_access a
      join public.member_intakes i on i.id = a.intake_id
      where a.coach_id = caller and i.member_id = p_member_id
        and (i.status = 'completed' or exists (
          select 1 from public.member_intake_history h where h.intake_id = i.id
        ))
    ) then 'complete'
    when exists (
      select 1 from private.member_confirmed_intake_bookings(p_member_id) b
      where b.coach_id = caller
    ) then 'pending'
    else null
  end into state;
  return state;
end;
$$;

create or replace function public.coach_session_intake_status(p_session_id uuid)
returns table (member_id uuid, intake_status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null
     or not (select private.has_professional_capability(caller, 'fitness_training')) then
    raise exception 'Trainer capability required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.calendar_sessions s
    where s.id = p_session_id and s.coach_id = caller
  ) then
    raise exception 'Session not found.' using errcode = 'P0002';
  end if;
  return query
  select i.member_id,
    case when exists (
      select 1 from public.member_intakes mi
      join public.intake_coach_access a on a.intake_id = mi.id and a.coach_id = caller
      where mi.member_id = i.member_id
        and (mi.status = 'completed' or exists (
          select 1 from public.member_intake_history h where h.intake_id = mi.id
        ))
    ) then 'complete'::text else 'pending'::text end
  from public.session_invites i
  where i.session_id = p_session_id and i.response = 'going'
  order by i.created_at, i.member_id;
end;
$$;

-- Admin promotions preserve the four account roles; capability never comes from profile metadata.
create function private.admin_change_user_role(
  target_user_id uuid,
  new_role public.user_role,
  requested_classification text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_role_value public.user_role;
  request_pending boolean;
  requested_region text;
  cap_id uuid;
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  perform 1 from public.profiles where role = 'admin' for update;
  select role, coach_requested, requested_professional_region
    into current_role_value, request_pending, requested_region
  from public.profiles where id = target_user_id for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  if current_role_value = 'admin' and new_role <> 'admin'
     and (select count(*) from public.profiles where role = 'admin') = 1 then
    raise exception 'GYMX2 must keep at least one admin' using errcode = 'P0001';
  end if;
  if new_role = 'coach' and requested_classification not in (
    'keep', 'fitness_trainer', 'nutritionist', 'certified_nutrition_coach',
    'registered_dietitian', 'licensed_dietitian_nutritionist', 'sports_nutrition'
  ) then
    raise exception 'Choose a supported professional classification' using errcode = '22023';
  end if;
  if new_role = 'coach' and requested_classification = 'keep'
     and current_role_value <> 'coach' then
    raise exception 'Choose the initial professional classification' using errcode = '22023';
  end if;
  if new_role = 'coach' and requested_classification in (
    'nutritionist', 'certified_nutrition_coach', 'registered_dietitian',
    'licensed_dietitian_nutritionist', 'sports_nutrition'
  ) and (requested_region is null or not private.is_us_state_code(requested_region)) then
    raise exception 'A nutrition professional needs a US service state' using errcode = '22023';
  end if;

  if current_role_value = 'coach' and new_role <> 'coach' then
    with revoked as (
      update public.coach_professional_capabilities
      set status = 'revoked', credential_id = null, credential_revision = null,
          reviewed_by = (select auth.uid()), reviewed_at = now(),
          review_note = 'Coach role removed by an administrator.', updated_at = now()
      where coach_id = target_user_id and status in ('approved', 'requested')
      returning id
    )
    insert into public.coach_professional_capability_events (capability_id, actor_id, action, note)
    select id, (select auth.uid()), 'revoked', 'Coach role removed by an administrator.' from revoked;
  end if;

  update public.profiles
  set role = new_role, coach_requested = false
  where id = target_user_id;

  if new_role = 'coach' and requested_classification <> 'keep' then
    if requested_classification = 'fitness_trainer' then
      insert into public.coach_professional_capabilities (
        coach_id, capability, classification, status, source,
        reviewed_by, reviewed_at, review_note
      ) values (
        target_user_id, 'fitness_training', 'fitness_trainer', 'approved', 'admin_role',
        (select auth.uid()), now(), 'Trainer access granted by an administrator.'
      )
      on conflict (coach_id, capability, classification, jurisdiction_region) do update
        set status = 'approved', source = 'admin_role',
            reviewed_by = (select auth.uid()), reviewed_at = now(),
            review_note = 'Trainer access granted by an administrator.', updated_at = now();
      select id into cap_id from public.coach_professional_capabilities
        where coach_id = target_user_id and capability = 'fitness_training';
      insert into public.coach_professional_capability_events (capability_id, actor_id, action, note)
      values (cap_id, (select auth.uid()), 'approved', 'Trainer access granted by an administrator.');
    elsif requested_classification <> 'keep' then
      insert into public.coach_professional_capabilities (
        coach_id, capability, classification, status, jurisdiction_country,
        jurisdiction_region, source
      ) values (
        target_user_id, 'nutrition_education', requested_classification, 'requested',
        'US', requested_region, 'nutrition_application'
      )
      on conflict (coach_id, capability, classification, jurisdiction_region) do update
        set status = case when public.coach_professional_capabilities.status = 'approved'
          then 'approved' else 'requested' end,
            jurisdiction_country = 'US', jurisdiction_region = excluded.jurisdiction_region,
            credential_id = case when public.coach_professional_capabilities.status = 'approved'
              then public.coach_professional_capabilities.credential_id else null end,
            credential_revision = case when public.coach_professional_capabilities.status = 'approved'
              then public.coach_professional_capabilities.credential_revision else null end,
            source = 'nutrition_application', updated_at = now()
      returning id into cap_id;
      if cap_id is not null then
        insert into public.coach_professional_capability_events (capability_id, actor_id, action)
        values (cap_id, (select auth.uid()), 'requested');
      end if;
    end if;
  end if;
end;
$$;
revoke all on function private.admin_change_user_role(uuid, public.user_role, text)
  from public, anon, authenticated;

drop function public.admin_list_users();
create function public.admin_list_users()
returns table (
  id uuid,
  email text,
  display_name text,
  role public.user_role,
  coach_requested boolean,
  created_at timestamptz,
  requested_professional_classification text,
  requested_professional_region text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return query
  select p.id, u.email::text, p.display_name, p.role, p.coach_requested, p.created_at,
         p.requested_professional_classification, p.requested_professional_region
  from public.profiles p join auth.users u on u.id = p.id
  order by p.coach_requested desc, p.created_at desc;
end;
$$;
grant execute on function public.admin_list_users() to authenticated;

create or replace function public.admin_set_user_role(
  target_user_id uuid,
  new_role public.user_role
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_role_value public.user_role;
  coach_request boolean;
  requested_classification text;
  selected_classification text := 'keep';
begin
  if not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select role, coach_requested, requested_professional_classification
    into current_role_value, coach_request, requested_classification
  from public.profiles where id = target_user_id;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  if new_role = 'coach' then
    if current_role_value <> 'coach' then
      selected_classification := case when coach_request then requested_classification
        else 'fitness_trainer' end;
    end if;
  end if;
  perform private.admin_change_user_role(target_user_id, new_role, selected_classification);
end;
$$;

create function public.admin_set_user_role_with_classification(
  target_user_id uuid,
  new_role public.user_role,
  requested_classification text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.admin_change_user_role(target_user_id, new_role, requested_classification);
end;
$$;
revoke all on function public.admin_set_user_role(uuid, public.user_role),
  public.admin_set_user_role_with_classification(uuid, public.user_role, text)
  from public, anon;
grant execute on function public.admin_set_user_role(uuid, public.user_role),
  public.admin_set_user_role_with_classification(uuid, public.user_role, text)
  to authenticated;

-- Nutrition education does not grant access to individual coaching, consultations or training.
drop policy if exists "Coaches read their intro times" on public.coach_intro_slots;
create policy "Trainer-capable coaches read their intro times"
on public.coach_intro_slots for select to authenticated
using (
  (coach_id = (select auth.uid())
    and (select private.has_professional_capability((select auth.uid()), 'fitness_training')))
  or (select private.is_admin())
);

drop policy if exists "Coaches add future intro times" on public.coach_intro_slots;
create policy "Trainer-capable coaches add future intro times"
on public.coach_intro_slots for insert to authenticated
with check (
  coach_id = (select auth.uid())
  and (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
  and starts_at > now()
  and starts_at < now() + interval '120 days'
);

drop policy if exists "Coaches remove intro times nobody has booked" on public.coach_intro_slots;
create policy "Trainer-capable coaches remove open intro times"
on public.coach_intro_slots for delete to authenticated
using (
  coach_id = (select auth.uid())
  and (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
  and not exists (
    select 1 from public.coach_intro_bookings b
    where b.slot_id = coach_intro_slots.id and b.status = 'booked'
  )
);

drop policy if exists "People read their own intro bookings" on public.coach_intro_bookings;
create policy "People and trainer-capable coaches read intro bookings"
on public.coach_intro_bookings for select to authenticated
using (
  member_id = (select auth.uid())
  or (coach_id = (select auth.uid())
    and (select private.has_professional_capability((select auth.uid()), 'fitness_training')))
  or (select private.is_admin())
);

drop policy if exists "People can read sessions they run or were invited to" on public.calendar_sessions;
create policy "People and trainer-capable coaches read sessions"
on public.calendar_sessions for select to authenticated
using (
  (coach_id = (select auth.uid())
    and (select private.has_professional_capability((select auth.uid()), 'fitness_training')))
  or (select private.is_admin())
  or private.is_session_invitee(id)
);

drop policy if exists "Coaches can cancel their own sessions" on public.calendar_sessions;
create policy "Trainer-capable coaches can cancel their own sessions"
on public.calendar_sessions for delete to authenticated
using (
  coach_id = (select auth.uid())
  and (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
);

drop policy if exists "People can read invites they sent or received" on public.session_invites;
create policy "People and trainer-capable coaches read session invites"
on public.session_invites for select to authenticated
using (
  member_id = (select auth.uid())
  or (select private.is_admin())
  or exists (
    select 1 from public.calendar_sessions s
    where s.id = session_invites.session_id
      and s.coach_id = (select auth.uid())
      and (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
  )
);

create or replace function public.open_intro_slots(target_coach_id uuid)
returns table (id uuid, starts_at timestamptz, minutes integer, format text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.starts_at, s.minutes, s.format
  from public.coach_intro_slots s
  where s.coach_id = target_coach_id
    and s.starts_at > now() + interval '1 hour'
    and (select private.has_professional_capability(s.coach_id, 'fitness_training'))
    and exists (select 1 from public.coach_profiles_public p where p.coach_id = s.coach_id)
    and not private.coach_blocked(s.coach_id, (select auth.uid()))
    and not exists (
      select 1 from public.coach_intro_bookings b where b.slot_id = s.id and b.status = 'booked'
    )
  order by s.starts_at
  limit 200;
$$;

create or replace function public.book_intro(target_slot_id uuid, intro_message text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  slot public.coach_intro_slots;
  member_name text;
  new_session uuid;
  booking uuid;
  clean_message text := btrim(coalesce(intro_message, ''));
begin
  if caller is null or not private.has_role(caller, 'member') then
    raise exception 'Only members can book an intro.' using errcode = '42501';
  end if;
  if char_length(clean_message) > 1000 then
    raise exception 'Keep your message to 1,000 characters.' using errcode = '22023';
  end if;

  select * into slot from public.coach_intro_slots where id = target_slot_id for update;
  if slot.id is null
     or slot.starts_at <= now() + interval '1 hour'
     or not (select private.has_professional_capability(slot.coach_id, 'fitness_training'))
     or not exists (select 1 from public.coach_profiles_public p where p.coach_id = slot.coach_id)
     or private.coach_blocked(slot.coach_id, caller)
  then
    raise exception 'That time isn''t available any more.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.coach_intro_bookings where slot_id = slot.id and status = 'booked') then
    raise exception 'Someone just booked that time. Please pick another.' using errcode = '23505';
  end if;
  if exists (
    select 1 from public.coach_intro_bookings
    where coach_id = slot.coach_id and member_id = caller and status = 'booked'
  ) then
    raise exception 'You already have an intro with this coach.' using errcode = '23505';
  end if;
  if (
    select count(*) from public.coach_intro_bookings b
    join public.coach_intro_slots s on s.id = b.slot_id
    where b.member_id = caller and b.status = 'booked' and s.starts_at > now()
  ) >= 3 then
    raise exception 'You can have up to 3 upcoming intros at a time.' using errcode = '54000';
  end if;

  select display_name into member_name from public.profiles where id = caller;
  insert into public.calendar_sessions (coach_id, title, notes, location, meeting_url, starts_at, ends_at)
  values (
    slot.coach_id,
    left('Free intro: ' || coalesce(member_name, 'New member'), 120),
    'A free intro session booked from your GYMX2 profile.',
    slot.location,
    slot.meeting_url,
    slot.starts_at,
    slot.starts_at + make_interval(mins => slot.minutes)
  )
  returning id into new_session;
  insert into public.session_invites (session_id, member_id, response, responded_at)
  values (new_session, caller, 'going', now());
  insert into public.coach_intro_bookings (slot_id, coach_id, member_id, session_id, message)
  values (slot.id, slot.coach_id, caller, new_session, clean_message)
  returning id into booking;
  return booking;
end;
$$;

-- These RPCs underpin direct session and task writes as well as the app actions.
create or replace function private.check_session_input(
  caller uuid,
  session_title text,
  session_starts_at timestamptz,
  session_ends_at timestamptz,
  target_member_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_professional_capability(caller, 'fitness_training') then
    raise exception 'Trainer capability required' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(session_title, ''))) = 0 then
    raise exception 'Enter a title' using errcode = 'P0001';
  end if;
  if session_ends_at <= session_starts_at then
    raise exception 'The session must end after it starts' using errcode = 'P0001';
  end if;
  if session_ends_at > session_starts_at + interval '24 hours' then
    raise exception 'A session can last up to 24 hours' using errcode = 'P0001';
  end if;
  if coalesce(cardinality(target_member_ids), 0) = 0 then
    raise exception 'Invite at least one member' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from unnest(target_member_ids) as m (id)
    where not exists (
      select 1 from public.coach_members cm
      where cm.coach_id = caller and cm.member_id = m.id
    )
  ) then
    raise exception 'You can only invite members who joined you' using errcode = 'P0001';
  end if;
end;
$$;

drop function if exists public.create_task(uuid, text, text, date, uuid[]);
create or replace function public.create_task(
  target_video_id uuid,
  task_title text,
  task_instructions text,
  task_due_on date,
  target_member_ids uuid[],
  task_pillar public.pillar default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  new_task_id uuid;
begin
  if not private.has_professional_capability(caller, 'fitness_training') then
    raise exception 'Trainer capability required' using errcode = '42501';
  end if;
  if coalesce(cardinality(target_member_ids), 0) = 0 then
    raise exception 'Choose at least one member' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.videos
    where id = target_video_id and coach_id = caller and status = 'ready'
  ) then
    raise exception 'Choose one of your videos that has finished processing' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from unnest(target_member_ids) as m (id)
    where not exists (
      select 1 from public.coach_members cm
      where cm.coach_id = caller and cm.member_id = m.id
    )
  ) then
    raise exception 'Tasks can only go to members who joined you' using errcode = 'P0001';
  end if;
  insert into public.tasks (coach_id, video_id, title, instructions, pillar)
  values (caller, target_video_id, task_title, task_instructions, task_pillar)
  returning id into new_task_id;
  insert into public.task_assignments (task_id, member_id, due_on)
  select distinct new_task_id, m.id, task_due_on
  from unnest(target_member_ids) as m (id);
  return new_task_id;
end;
$$;

-- Preserve invited-member access to their session, but require trainer capability on the owner
-- branch used by live-room, attendance and chat policies.
create or replace function private.in_session(target_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.calendar_sessions s
    where s.id = target_session_id
      and s.coach_id = (select auth.uid())
      and (select private.has_professional_capability(s.coach_id, 'fitness_training'))
  ) or private.is_session_invitee(target_session_id);
$$;

create or replace function private.can_read_session_live(target_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.calendar_sessions s
    where s.id = target_session_id
      and s.live_mode = 'broadcast'
      and (
        (select private.is_admin())
        or (s.coach_id = (select auth.uid())
          and (select private.has_professional_capability(s.coach_id, 'fitness_training')))
        or (
          (select private.in_session(s.id))
          and (select private.member_has_intake_clearance_for_coach(s.coach_id))
        )
      )
  ) or exists (
    select 1
    from public.private_session_grants g
    join public.calendar_sessions s on s.id = g.session_id
    where g.session_id = target_session_id
      and s.live_mode = 'one_on_one'
      and g.state in ('accepted', 'live')
      and g.expires_at > now()
      and (
        (s.coach_id = (select auth.uid())
          and (select private.has_professional_capability(s.coach_id, 'fitness_training')))
        or (
          g.chosen_member_id = (select auth.uid())
          and (select private.member_has_intake_clearance_for_coach(s.coach_id))
        )
      )
      and (select count(*) from public.session_invites i where i.session_id = s.id) = 1
      and exists (
        select 1 from public.session_invites i
        where i.session_id = s.id and i.member_id = g.chosen_member_id
      )
      and exists (
        select 1 from public.profiles p where p.id = s.coach_id and p.role::text = 'coach'
      )
      and exists (
        select 1 from public.profiles p where p.id = g.chosen_member_id and p.role::text = 'member'
      )
  );
$$;

-- A legacy coach/member relationship is not blanket permission to read a shared personal memo.
drop policy if exists "People can read their own Memos and ones shared with them" on public.memos;
create policy "People and trainer-capable coaches read shared Memos"
on public.memos for select to authenticated
using (
  user_id = (select auth.uid())
  or (
    shared_with_coaches
    and (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
    and exists (
      select 1 from public.coach_members cm
      where cm.member_id = memos.user_id and cm.coach_id = (select auth.uid())
    )
  )
);
