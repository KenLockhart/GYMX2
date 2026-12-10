-- Keep service-role public coach-page reads aligned with member discovery.
create or replace function public.list_public_coach_pages(target_slug text default null)
returns table (
  id uuid,
  display_name text,
  bio text,
  specialties text[],
  join_mode text,
  public_slug text,
  instagram_url text,
  tiktok_url text,
  youtube_url text,
  x_url text,
  website_url text,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.display_name, p.bio, p.specialties, p.join_mode, p.public_slug,
         p.instagram_url, p.tiktok_url, p.youtube_url, p.x_url, p.website_url, p.updated_at
  from public.profiles p
  where p.role::text = 'coach'
    and p.public_page
    and p.public_slug is not null
    and (target_slug is null or lower(p.public_slug) = lower(target_slug))
    and private.coach_publicly_visible(p.id)
  order by p.public_slug;
$$;
revoke all on function public.list_public_coach_pages(text)
  from public, anon, authenticated, service_role;
grant execute on function public.list_public_coach_pages(text) to service_role;

-- Search exposes verified status only for current Coaches who are publicly visible.
create or replace function public.verified_coaches()
returns table (coach_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct c.coach_id
  from public.coach_credentials c
  join public.profiles p on p.id = c.coach_id and p.role::text = 'coach'
  where c.status = 'verified'
    and c.kind in ('certification', 'license')
    and (c.expires_on is null or c.expires_on >= current_date)
    and private.coach_publicly_visible(c.coach_id);
$$;
revoke all on function public.verified_coaches() from public, anon, authenticated;
grant execute on function public.verified_coaches() to authenticated;

-- Keep the credential detail RPC aligned with the current Coach role and visibility too.
create or replace function public.public_coach_credentials(target_coach_id uuid)
returns table (
  kind text,
  organization text,
  title text,
  display_status text,
  expires_on date,
  verified_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.kind, c.organization, c.title, 'verified'::text, c.expires_on, c.verified_at
  from public.coach_credentials c
  join public.profiles p on p.id = c.coach_id and p.role::text = 'coach'
  where c.coach_id = target_coach_id
    and c.status = 'verified'
    and (c.expires_on is null or c.expires_on >= current_date)
    and private.coach_publicly_visible(target_coach_id)
  order by c.kind, c.verified_at, c.created_at;
$$;
revoke all on function public.public_coach_credentials(uuid)
  from public, anon, authenticated;
grant execute on function public.public_coach_credentials(uuid) to authenticated;

-- Shared database check for trusted publication and legacy Admin approval paths.
create function private.coach_photo_path_is_owned(target_coach_id uuid, target_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_path is not null
    and target_path ~ ('^' || target_coach_id::text || '/[0-9a-f-]{36}[.](jpg|jpeg|png|webp)$')
    and exists (
      select 1 from storage.objects o
      where o.bucket_id = 'coach-photos' and o.name = target_path
    );
$$;
revoke all on function private.coach_photo_path_is_owned(uuid, text)
  from public, anon, authenticated, service_role;

-- Admin-created legacy Coaches still use review_coach_profile. Require a real owned photo only
-- when approving; requesting changes keeps the pre-existing review behavior.
create or replace function public.review_coach_profile(target_coach_id uuid, approve boolean, note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft public.coach_profile_drafts%rowtype;
  coach_identity text;
begin
  if not private.is_admin() then
    raise exception 'Only admins review coach profiles' using errcode = '42501';
  end if;
  select * into draft from public.coach_profile_drafts
  where coach_id = target_coach_id and status = 'submitted'
  for update;
  if not found then
    raise exception 'This profile isn''t waiting for review' using errcode = 'P0001';
  end if;
  if approve then
    if not private.coach_photo_path_is_owned(target_coach_id, draft.photo_path) then
      raise exception 'Upload your own profile photo before publishing' using errcode = 'P0001';
    end if;
    coach_identity := case
      when draft.data->>'identity' in ('woman', 'man', 'nonbinary') then draft.data->>'identity'
    end;
    insert into public.coach_profiles_public (coach_id, data, photo_path, published_at, identity)
    values (draft.coach_id, draft.data - 'identity', draft.photo_path, now(), coach_identity)
    on conflict (coach_id) do update
      set data = excluded.data, photo_path = excluded.photo_path,
          published_at = excluded.published_at, identity = excluded.identity;
  end if;
  update public.coach_profile_drafts
  set status = case when approve then 'approved' else 'changes_requested' end,
      review_note = left(coalesce(note, ''), 1000),
      reviewed_at = now(),
      reviewed_by = (select auth.uid())
  where coach_id = target_coach_id;
end;
$$;

-- A draft path is writable by the owner, so publication independently verifies its namespace,
-- filename format and object presence before updating either publication or approval state.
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
  if not private.coach_photo_path_is_owned(target_coach_id, draft.photo_path) then
    raise exception 'Upload your own profile photo before publishing' using errcode = 'P0001';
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
