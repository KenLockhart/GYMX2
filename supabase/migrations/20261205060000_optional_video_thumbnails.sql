-- Optional, private custom video thumbnails. Paths are immutable, owner-scoped upload objects;
-- only server code can register uploads, verify them, and activate them on a video or post.

create table public.video_thumbnail_uploads (
  id uuid primary key,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  scope text not null check (scope in ('library', 'community')),
  library_video_id uuid,
  community_post_id uuid,
  community_video_uid text,
  path text not null unique check (char_length(path) <= 300),
  state text not null check (state in ('pending', 'verified', 'active', 'retired')),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  expected_size integer not null check (expected_size between 1 and 5242880),
  created_at timestamptz not null default now(),
  check (
    (scope = 'library'
      and library_video_id is not null
      and community_post_id is null
      and community_video_uid is null
      and path ~ ('^' || owner_id::text || '/library/' || library_video_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'))
    or
    (scope = 'community'
      and library_video_id is null
      and community_post_id is not null
      and community_video_uid is not null
      and community_video_uid ~ '^[a-f0-9]{32}$'
      and path ~ ('^' || owner_id::text || '/community/' || community_post_id::text || '/' || community_video_uid || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'))
  )
);

create index video_thumbnail_uploads_owner_state_idx
  on public.video_thumbnail_uploads (owner_id, state, created_at desc);
create index video_thumbnail_uploads_library_video_idx
  on public.video_thumbnail_uploads (owner_id, library_video_id, state)
  where scope = 'library';
create index video_thumbnail_uploads_community_post_idx
  on public.video_thumbnail_uploads (owner_id, community_post_id, community_video_uid, state)
  where scope = 'community';

alter table public.video_thumbnail_uploads enable row level security;
revoke all on public.video_thumbnail_uploads from public, anon, authenticated;
grant all on public.video_thumbnail_uploads to service_role;

alter table public.videos add column thumbnail_path text;
create unique index videos_thumbnail_path_unique
  on public.videos (thumbnail_path) where thumbnail_path is not null;

alter table public.post_media add column thumbnail_path text
  check (thumbnail_path is null or char_length(thumbnail_path) <= 300);
alter table public.post_media
  add constraint post_media_thumbnail_only_video
  check (thumbnail_path is null or kind = 'video');
create unique index post_media_thumbnail_path_unique
  on public.post_media (thumbnail_path) where thumbnail_path is not null;

-- Community createPost preallocates the parent ID for atomic thumbnail attachment.
-- The existing author/audience column grants and RLS policy still govern every insert.
grant insert (id) on public.posts to authenticated;

-- The existing Community table allows authenticated media inserts. A thumbnail path is accepted
-- only from a trusted server mutation and only when its registry row names this exact owner and
-- media entity; ordinary Community inserts remain available with thumbnail_path = null.
create function private.guard_video_thumbnail_reference()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare upload public.video_thumbnail_uploads%rowtype; post_owner uuid;
begin
  if tg_op = 'UPDATE' then
    if old.thumbnail_path is not null
       and new.thumbnail_path is not distinct from old.thumbnail_path then
      if tg_table_name = 'videos'
         and new.id = old.id and new.coach_id = old.coach_id then
        return new;
      end if;
      if tg_table_name = 'post_media'
         and new.id = old.id and new.post_id = old.post_id
         and new.kind = old.kind and new.video_uid is not distinct from old.video_uid then
        return new;
      end if;
    end if;
    if new.thumbnail_path is null and old.thumbnail_path is not null
       and (select auth.role()) is distinct from 'service_role' then
      raise exception 'Video thumbnail references are server managed' using errcode = '42501';
    end if;
  end if;
  if new.thumbnail_path is null then
    return new;
  end if;
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Video thumbnail references are server managed' using errcode = '42501';
  end if;

  if tg_table_name = 'videos' then
    select * into upload from public.video_thumbnail_uploads
    where path = new.thumbnail_path
    for update;
    if not found or upload.scope <> 'library' or upload.owner_id <> new.coach_id
       or upload.library_video_id <> new.id or upload.state not in ('verified', 'active') then
      raise exception 'Video thumbnail does not match this Library video' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.kind <> 'video' or new.video_uid is null then
    raise exception 'Only Community video media can have a thumbnail' using errcode = '23514';
  end if;
  select author_id into post_owner from public.posts where id = new.post_id;
  if not found then raise exception 'Community post not found' using errcode = '23503'; end if;
  select * into upload from public.video_thumbnail_uploads
  where path = new.thumbnail_path
  for update;
  if not found or upload.scope <> 'community' or upload.owner_id <> post_owner
     or upload.community_post_id <> new.post_id
     or upload.community_video_uid <> new.video_uid or upload.state <> 'active' then
    raise exception 'Video thumbnail does not match this Community video' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger videos_guard_thumbnail_reference
before insert or update on public.videos
for each row execute function private.guard_video_thumbnail_reference();
create trigger post_media_guard_thumbnail_reference
before insert or update on public.post_media
for each row execute function private.guard_video_thumbnail_reference();
revoke all on function private.guard_video_thumbnail_reference() from public, anon, authenticated;

-- Insert the Library row and activate its optional upload in one transaction. The explicit ID
-- is reserved by the browser for this upload; the primary key prevents an existing video from
-- being overwritten or rebound to a new object.
create function public.create_library_video_upload(
  target_video_id uuid,
  target_owner_id uuid,
  target_cloudflare_uid text,
  target_title text,
  target_description text,
  target_category text,
  target_visibility text,
  target_paid_program_exclusive boolean,
  target_thumbnail_upload_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare next_path text;
begin
  if target_thumbnail_upload_id is not null then
    select path into next_path
    from public.video_thumbnail_uploads
    where id = target_thumbnail_upload_id and owner_id = target_owner_id
      and scope = 'library' and library_video_id = target_video_id and state = 'verified'
    for update;
    if not found then
      raise exception 'Thumbnail upload is no longer available' using errcode = 'P0001';
    end if;
    update public.video_thumbnail_uploads set state = 'active'
    where id = target_thumbnail_upload_id and owner_id = target_owner_id and state = 'verified';
    if not found then raise exception 'Thumbnail upload is no longer available' using errcode = 'P0001'; end if;
  end if;

  insert into public.videos (
    id, coach_id, cloudflare_uid, title, description, category, visibility,
    paid_program_exclusive, thumbnail_path
  ) values (
    target_video_id, target_owner_id, target_cloudflare_uid, target_title,
    target_description, target_category, target_visibility,
    target_paid_program_exclusive, next_path
  );
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'video-thumbnails',
  'video-thumbnails',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
);

-- A prepared upload can be verified once. Replays of verify are harmless while still verified.
create function public.verify_video_thumbnail_upload(target_owner_id uuid, target_upload_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare upload_state text;
begin
  select state into upload_state
  from public.video_thumbnail_uploads
  where owner_id = target_owner_id and id = target_upload_id
  for update;
  if not found then return false; end if;
  if upload_state = 'verified' then return true; end if;
  if upload_state <> 'pending' then return false; end if;

  update public.video_thumbnail_uploads
  set state = 'verified'
  where owner_id = target_owner_id and id = target_upload_id and state = 'pending';
  return found;
end;
$$;

-- Retiring an active object is allowed only after its exact DB references have gone away.
create function public.retire_video_thumbnail_upload(target_owner_id uuid, target_upload_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare upload_path text; upload_state text;
begin
  select path, state into upload_path, upload_state
  from public.video_thumbnail_uploads
  where owner_id = target_owner_id and id = target_upload_id
  for update;
  if not found then return false; end if;
  if upload_state = 'retired' then return true; end if;
  if exists (select 1 from public.videos where thumbnail_path = upload_path)
     or exists (select 1 from public.post_media where thumbnail_path = upload_path) then
    return false;
  end if;
  update public.video_thumbnail_uploads
  set state = 'retired'
  where owner_id = target_owner_id and id = target_upload_id
    and state in ('pending', 'verified', 'active');
  return found;
end;
$$;

-- Serialize replacement/removal with competing uploads for this exact owned Library video.
create function public.set_library_video_thumbnail(
  target_owner_id uuid,
  target_video_id uuid,
  target_upload_id uuid default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare current_path text; next_path text; upload_state text;
begin
  select thumbnail_path into current_path
  from public.videos
  where id = target_video_id and coach_id = target_owner_id
  for update;
  if not found then raise exception 'Video not found' using errcode = 'P0002'; end if;

  if target_upload_id is null then
    update public.video_thumbnail_uploads
    set state = 'retired'
    where owner_id = target_owner_id and scope = 'library'
      and library_video_id = target_video_id and state in ('pending', 'verified');
    if current_path is not null then
      update public.video_thumbnail_uploads
      set state = 'retired'
      where owner_id = target_owner_id and path = current_path and state = 'active';
    end if;
    update public.videos set thumbnail_path = null where id = target_video_id;
    return current_path;
  end if;

  select path, state into next_path, upload_state
  from public.video_thumbnail_uploads
  where id = target_upload_id and owner_id = target_owner_id
    and scope = 'library' and library_video_id = target_video_id
  for update;
  if not found then raise exception 'Thumbnail upload not found' using errcode = 'P0002'; end if;
  if upload_state = 'active' and current_path = next_path then return null; end if;
  if upload_state <> 'verified' then
    raise exception 'Thumbnail upload is no longer available' using errcode = 'P0001';
  end if;

  update public.video_thumbnail_uploads
  set state = 'retired'
  where owner_id = target_owner_id and scope = 'library'
    and library_video_id = target_video_id and id <> target_upload_id
    and state in ('pending', 'verified');
  if current_path is not null then
    update public.video_thumbnail_uploads
    set state = 'retired'
    where owner_id = target_owner_id and path = current_path and state = 'active';
  end if;
  update public.video_thumbnail_uploads set state = 'active'
  where id = target_upload_id and owner_id = target_owner_id and state = 'verified';
  if not found then raise exception 'Thumbnail upload is no longer available' using errcode = 'P0001'; end if;
  update public.videos set thumbnail_path = next_path where id = target_video_id;
  return current_path;
end;
$$;

-- The Community post and active thumbnail reference commit together after the parent post exists.
create function public.activate_community_video_thumbnail(
  target_owner_id uuid,
  target_post_id uuid,
  target_video_uid text,
  target_upload_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare upload_path text; upload_state text;
begin
  perform 1 from public.posts
  where id = target_post_id and author_id = target_owner_id
  for update;
  if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;

  select path, state into upload_path, upload_state
  from public.video_thumbnail_uploads
  where id = target_upload_id and owner_id = target_owner_id
    and scope = 'community' and community_post_id = target_post_id
    and community_video_uid = target_video_uid
  for update;
  if not found then raise exception 'Thumbnail upload not found' using errcode = 'P0002'; end if;

  perform 1 from public.post_media
  where post_id = target_post_id and kind = 'video'
    and video_uid = target_video_uid and thumbnail_path = upload_path
  for update;
  if found and upload_state = 'active' then return true; end if;
  if upload_state = 'active' then
    raise exception 'Thumbnail upload is already attached' using errcode = '23505';
  end if;
  if upload_state <> 'verified' then
    raise exception 'Thumbnail upload is no longer available' using errcode = 'P0001';
  end if;

  update public.video_thumbnail_uploads
  set state = 'retired'
  where owner_id = target_owner_id and scope = 'community'
    and community_post_id = target_post_id and community_video_uid = target_video_uid
    and id <> target_upload_id and state in ('pending', 'verified');
  update public.video_thumbnail_uploads set state = 'active'
  where id = target_upload_id and owner_id = target_owner_id and state = 'verified';
  if not found then raise exception 'Thumbnail upload is no longer available' using errcode = 'P0001'; end if;
  insert into public.post_media (post_id, kind, video_uid, position, thumbnail_path)
  values (target_post_id, 'video', target_video_uid, 0, upload_path);
  return true;
end;
$$;

-- Compensation may delete only the exact post claimed by this verified upload and only while
-- it still has no media. Lock post then upload, matching activation order, to fence retries.
create function public.delete_unattached_community_thumbnail_post(
  target_owner_id uuid,
  target_post_id uuid,
  target_video_uid text,
  target_upload_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare post_owner uuid; upload_state text;
begin
  select author_id into post_owner
  from public.posts
  where id = target_post_id
  for update;
  if not found or post_owner <> target_owner_id then return false; end if;

  select state into upload_state
  from public.video_thumbnail_uploads
  where id = target_upload_id and owner_id = target_owner_id
    and scope = 'community' and community_post_id = target_post_id
    and community_video_uid = target_video_uid
  for update;
  if not found or upload_state <> 'verified' then return false; end if;
  if exists (select 1 from public.post_media where post_id = target_post_id) then return false; end if;

  update public.video_thumbnail_uploads
  set state = 'retired'
  where id = target_upload_id and owner_id = target_owner_id and state = 'verified';
  if not found then return false; end if;
  delete from public.posts where id = target_post_id and author_id = target_owner_id;
  return found;
end;
$$;

revoke all on function public.verify_video_thumbnail_upload(uuid, uuid) from public, anon, authenticated;
revoke all on function public.retire_video_thumbnail_upload(uuid, uuid) from public, anon, authenticated;
revoke all on function public.set_library_video_thumbnail(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.activate_community_video_thumbnail(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.delete_unattached_community_thumbnail_post(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.create_library_video_upload(uuid, uuid, text, text, text, text, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.verify_video_thumbnail_upload(uuid, uuid) to service_role;
grant execute on function public.retire_video_thumbnail_upload(uuid, uuid) to service_role;
grant execute on function public.set_library_video_thumbnail(uuid, uuid, uuid) to service_role;
grant execute on function public.activate_community_video_thumbnail(uuid, uuid, text, uuid) to service_role;
grant execute on function public.delete_unattached_community_thumbnail_post(uuid, uuid, text, uuid) to service_role;
grant execute on function public.create_library_video_upload(uuid, uuid, text, text, text, text, text, boolean, uuid) to service_role;
