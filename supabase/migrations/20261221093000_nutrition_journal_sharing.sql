begin;

-- Sharing is an explicit member choice for one currently connected, approved
-- professional. The underlying journal tables remain owner-only.
create table public.nutrition_journal_share_consents (
  member_id uuid not null references public.profiles(id) on delete cascade,
  professional_id uuid not null references public.profiles(id) on delete cascade,
  consent_status text not null default 'pending'
    check (consent_status in ('pending', 'yes', 'no', 'revoked')),
  updated_at timestamptz not null default now(),
  primary key (member_id, professional_id),
  check (member_id <> professional_id)
);

create table public.nutrition_journal_share_feedback (
  member_id uuid not null references public.profiles(id) on delete cascade,
  professional_id uuid not null references public.profiles(id) on delete cascade,
  entry_date date not null,
  reaction text check (reaction is null or reaction in ('💚', '👏', '💪', '✨')),
  day_note text not null default '' check (char_length(day_note) <= 300),
  updated_at timestamptz not null default now(),
  primary key (member_id, professional_id, entry_date),
  check (member_id <> professional_id),
  check (reaction is not null or char_length(btrim(day_note)) > 0)
);
create index nutrition_journal_share_feedback_member_date_idx
  on public.nutrition_journal_share_feedback(member_id, entry_date desc);

alter table public.nutrition_journal_share_consents enable row level security;
alter table public.nutrition_journal_share_feedback enable row level security;
revoke all on public.nutrition_journal_share_consents,
  public.nutrition_journal_share_feedback from public, anon, authenticated;
grant all on public.nutrition_journal_share_consents,
  public.nutrition_journal_share_feedback to service_role;

create function private.revoke_nutrition_journal_share_on_disconnect()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.nutrition_journal_share_consents
  set consent_status = 'revoked', updated_at = clock_timestamp()
  where member_id = old.member_id
    and professional_id = old.coach_id
    and consent_status in ('pending', 'yes');

  delete from public.nutrition_journal_share_feedback
  where member_id = old.member_id and professional_id = old.coach_id;

  return old;
end;
$$;
revoke all on function private.revoke_nutrition_journal_share_on_disconnect()
  from public, anon, authenticated, service_role;

create trigger coach_members_revoke_nutrition_journal_sharing
after delete on public.coach_members
for each row execute function private.revoke_nutrition_journal_share_on_disconnect();

create function public.list_my_nutrition_journal_sharing_choices()
returns table (
  professional_id uuid,
  professional_name text,
  professional_kind text,
  consent_status text,
  eligible boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles p where p.id = caller and p.role::text = 'member'
  ) then
    raise exception 'Member account required' using errcode = '42501';
  end if;

  return query
  select p.id, p.display_name,
    case
      when capability.has_fitness and capability.has_nutrition then 'joint'
      when capability.has_nutrition then 'nutritionist'
      else 'coach'
    end,
    coalesce(consent.consent_status, 'pending'),
    capability.has_fitness or capability.has_nutrition
  from public.coach_members cm
  join public.profiles p on p.id = cm.coach_id and p.role::text = 'coach'
  cross join lateral (
    select private.has_professional_capability(p.id, 'fitness_training') as has_fitness,
           private.has_professional_capability(p.id, 'nutrition_education') as has_nutrition
  ) capability
  left join public.nutrition_journal_share_consents consent
    on consent.member_id = caller and consent.professional_id = p.id
  where cm.member_id = caller
  order by p.display_name, p.id;
end;
$$;

create function public.set_my_nutrition_journal_sharing_consent(
  p_professional_id uuid,
  p_share boolean
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  active_link boolean;
  approved_capability boolean;
  saved_status text;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_professional_id is null or p_share is null then
    raise exception 'Invalid journal sharing choice' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.profiles p where p.id = caller and p.role::text = 'member'
  ) then
    raise exception 'Member account required' using errcode = '42501';
  end if;

  select true into active_link
  from public.coach_members cm
  where cm.member_id = caller and cm.coach_id = p_professional_id
  for key share;
  if not found or not active_link then
    raise exception 'Current professional connection required' using errcode = '42501';
  end if;

  approved_capability := private.has_professional_capability(p_professional_id, 'fitness_training')
    or private.has_professional_capability(p_professional_id, 'nutrition_education');
  if p_share and not approved_capability then
    raise exception 'Current approved professional capability required' using errcode = '42501';
  end if;

  saved_status := case when p_share then 'yes' else 'no' end;
  insert into public.nutrition_journal_share_consents(
    member_id, professional_id, consent_status
  ) values (caller, p_professional_id, saved_status)
  on conflict (member_id, professional_id) do update
    set consent_status = excluded.consent_status, updated_at = clock_timestamp();
  return saved_status;
end;
$$;

create function public.list_shared_nutrition_journal_members()
returns table (member_id uuid, member_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not exists (
    select 1 from public.profiles p where p.id = caller and p.role::text = 'coach'
  ) then
    return;
  end if;
  if not private.has_professional_capability(caller, 'fitness_training')
     and not private.has_professional_capability(caller, 'nutrition_education') then
    return;
  end if;

  return query
  select p.id, p.display_name
  from public.coach_members cm
  join public.profiles p on p.id = cm.member_id and p.role::text = 'member'
  join public.nutrition_journal_share_consents consent
    on consent.member_id = p.id and consent.professional_id = caller
    and consent.consent_status = 'yes'
  where cm.coach_id = caller
    and (
      private.has_professional_capability(caller, 'fitness_training')
      or private.has_professional_capability(caller, 'nutrition_education')
    )
  order by p.display_name, p.id;
end;
$$;

create function public.get_shared_nutrition_journal_current_week(p_member_id uuid)
returns table (
  entry_date date,
  logged_entry_count integer,
  items jsonb,
  water_ml numeric,
  reaction text,
  day_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  week_start date := date_trunc('week', private.current_nutrition_journal_day()::timestamp)::date;
begin
  if caller is null or not exists (
    select 1 from public.profiles p where p.id = caller and p.role::text = 'coach'
  ) then
    raise exception 'Professional account required' using errcode = '42501';
  end if;
  if p_member_id is null then
    raise exception 'Member is required' using errcode = '22023';
  end if;
  if not private.has_professional_capability(caller, 'fitness_training')
     and not private.has_professional_capability(caller, 'nutrition_education') then
    raise exception 'Current approved professional capability required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.coach_members cm
    join public.nutrition_journal_share_consents consent
      on consent.member_id = cm.member_id and consent.professional_id = cm.coach_id
    where cm.coach_id = caller and cm.member_id = p_member_id
      and consent.consent_status = 'yes'
  ) then
    return;
  end if;

  return query
  select d.entry_date,
    count(e.id)::integer,
    coalesce(
      jsonb_agg(jsonb_build_object(
        'kind', case when e.entry_type = 'recipe' then 'recipe' else 'food' end,
        'name', coalesce(
          nullif(e.food_snapshot ->> 'name', ''),
          nullif(e.recipe_snapshot ->> 'title', ''),
          'Food'
        ),
        'mealSlot', case when e.food_snapshot ->> 'textOnly' = 'true' then null else e.meal_slot end,
        'amount', case when e.food_snapshot ->> 'textOnly' = 'true' then null else e.amount end,
        'amountUnit', case when e.food_snapshot ->> 'textOnly' = 'true' then null else e.amount_unit end
      ) order by e.created_at, e.id)
        filter (where e.entry_type <> 'water'),
      '[]'::jsonb
    ),
    coalesce(sum(e.water_ml) filter (where e.entry_type = 'water'), 0),
    feedback.reaction,
    feedback.day_note
  from public.nutrition_journal_days d
  join public.nutrition_journal_entries e
    on e.day_id = d.id and e.owner_id = d.owner_id
  left join public.nutrition_journal_share_feedback feedback
    on feedback.member_id = d.owner_id
    and feedback.professional_id = caller
    and feedback.entry_date = d.entry_date
  where d.owner_id = p_member_id
    and d.entry_date between week_start and week_start + 6
    and d.entry_count > 0
    and exists (
      select 1 from public.coach_members cm
      join public.nutrition_journal_share_consents consent
        on consent.member_id = cm.member_id and consent.professional_id = cm.coach_id
      where cm.coach_id = caller and cm.member_id = p_member_id
        and consent.consent_status = 'yes'
    )
  group by d.entry_date, feedback.reaction, feedback.day_note
  order by d.entry_date;
end;
$$;

create function public.save_shared_nutrition_journal_day_feedback(
  p_member_id uuid,
  p_entry_date date,
  p_reaction text,
  p_day_note text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  week_start date := date_trunc('week', private.current_nutrition_journal_day()::timestamp)::date;
  clean_reaction text := nullif(btrim(coalesce(p_reaction, '')), '');
  clean_note text := btrim(coalesce(p_day_note, ''));
begin
  if caller is null or not exists (
    select 1 from public.profiles p where p.id = caller and p.role::text = 'coach'
  ) then
    raise exception 'Professional account required' using errcode = '42501';
  end if;
  if p_member_id is null or p_entry_date is null or char_length(clean_note) > 300
     or (clean_reaction is not null and clean_reaction not in ('💚', '👏', '💪', '✨')) then
    raise exception 'Invalid journal feedback' using errcode = '22023';
  end if;
  if p_entry_date < week_start or p_entry_date > week_start + 6 then
    raise exception 'Feedback is limited to the current Eastern Time week' using errcode = '22023';
  end if;
  if not private.has_professional_capability(caller, 'fitness_training')
     and not private.has_professional_capability(caller, 'nutrition_education') then
    raise exception 'Current approved professional capability required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.coach_members cm
    join public.nutrition_journal_share_consents consent
      on consent.member_id = cm.member_id and consent.professional_id = cm.coach_id
    join public.nutrition_journal_days d
      on d.owner_id = cm.member_id and d.entry_date = p_entry_date and d.entry_count > 0
    where cm.coach_id = caller and cm.member_id = p_member_id
      and consent.consent_status = 'yes'
  ) then
    raise exception 'Shared journal day is unavailable' using errcode = '42501';
  end if;

  if clean_reaction is null and clean_note = '' then
    delete from public.nutrition_journal_share_feedback
    where member_id = p_member_id and professional_id = caller and entry_date = p_entry_date;
  else
    insert into public.nutrition_journal_share_feedback(
      member_id, professional_id, entry_date, reaction, day_note
    ) values (p_member_id, caller, p_entry_date, clean_reaction, clean_note)
    on conflict (member_id, professional_id, entry_date) do update
      set reaction = excluded.reaction,
          day_note = excluded.day_note,
          updated_at = clock_timestamp();
  end if;
  return true;
end;
$$;

create function public.list_my_nutrition_journal_share_feedback()
returns table (
  professional_id uuid,
  professional_name text,
  entry_date date,
  reaction text,
  day_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  week_start date := date_trunc('week', private.current_nutrition_journal_day()::timestamp)::date;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles p where p.id = caller and p.role::text = 'member'
  ) then
    raise exception 'Member account required' using errcode = '42501';
  end if;

  return query
  select p.id, p.display_name, feedback.entry_date, feedback.reaction, feedback.day_note
  from public.nutrition_journal_share_feedback feedback
  join public.profiles p on p.id = feedback.professional_id and p.role::text = 'coach'
  join public.coach_members cm
    on cm.coach_id = feedback.professional_id and cm.member_id = feedback.member_id
  join public.nutrition_journal_share_consents consent
    on consent.member_id = feedback.member_id and consent.professional_id = feedback.professional_id
    and consent.consent_status = 'yes'
  where feedback.member_id = caller
    and feedback.entry_date between week_start and week_start + 6
    and (
      private.has_professional_capability(p.id, 'fitness_training')
      or private.has_professional_capability(p.id, 'nutrition_education')
    )
  order by feedback.entry_date desc, p.display_name;
end;
$$;

revoke all on function public.list_my_nutrition_journal_sharing_choices(),
  public.set_my_nutrition_journal_sharing_consent(uuid, boolean),
  public.list_shared_nutrition_journal_members(),
  public.get_shared_nutrition_journal_current_week(uuid),
  public.save_shared_nutrition_journal_day_feedback(uuid, date, text, text),
  public.list_my_nutrition_journal_share_feedback()
  from public, anon, authenticated;
grant execute on function public.list_my_nutrition_journal_sharing_choices(),
  public.set_my_nutrition_journal_sharing_consent(uuid, boolean),
  public.list_shared_nutrition_journal_members(),
  public.get_shared_nutrition_journal_current_week(uuid),
  public.save_shared_nutrition_journal_day_feedback(uuid, date, text, text),
  public.list_my_nutrition_journal_share_feedback()
  to authenticated;

commit;
