begin;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('c1000000-0000-4000-8000-000000000001', 'thumb-coach-a@example.test', '{"display_name":"Coach A"}'),
  ('c1000000-0000-4000-8000-000000000002', 'thumb-coach-b@example.test', '{"display_name":"Coach B"}');
update public.profiles set role = 'coach'
where id in ('c1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002');

grant usage on schema extensions to service_role;

select ok(
  (select relrowsecurity from pg_class where oid = 'public.video_thumbnail_uploads'::regclass)
    and not has_table_privilege('authenticated', 'public.video_thumbnail_uploads', 'SELECT,INSERT,UPDATE,DELETE')
    and has_table_privilege('service_role', 'public.video_thumbnail_uploads', 'SELECT,INSERT,UPDATE,DELETE'),
  'thumbnail registry is private to trusted server code'
);
select ok(
  not (select public from storage.buckets where id = 'video-thumbnails')
    and (select file_size_limit = 5242880 from storage.buckets where id = 'video-thumbnails')
    and (select allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']::text[] from storage.buckets where id = 'video-thumbnails'),
  'thumbnail bucket is private and limited to supported small raster images'
);
select ok(
  not has_function_privilege('anon', 'public.activate_community_video_thumbnail(uuid,uuid,text,uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.activate_community_video_thumbnail(uuid,uuid,text,uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.delete_unattached_community_thumbnail_post(uuid,uuid,text,uuid)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.activate_community_video_thumbnail(uuid,uuid,text,uuid)', 'EXECUTE'),
  'only trusted server code can attach or compensate Community thumbnails'
);

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
insert into public.video_thumbnail_uploads
  (id, owner_id, scope, library_video_id, community_post_id, community_video_uid, path, state, content_type, expected_size)
values
  ('f1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'library',
   'd1000000-0000-4000-8000-000000000001', null, null,
   'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000001/f1000000-0000-4000-8000-000000000001.jpg',
   'active', 'image/jpeg', 1200),
  ('f1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000002', 'library',
   'd1000000-0000-4000-8000-000000000002', null, null,
   'c1000000-0000-4000-8000-000000000002/library/d1000000-0000-4000-8000-000000000002/f1000000-0000-4000-8000-000000000002.png',
   'active', 'image/png', 1400),
  ('f1000000-0000-4000-8000-000000000003', 'c1000000-0000-4000-8000-000000000001', 'library',
   'd1000000-0000-4000-8000-000000000001', null, null,
   'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000001/f1000000-0000-4000-8000-000000000003.webp',
   'retired', 'image/webp', 1300),
  ('f1000000-0000-4000-8000-000000000004', 'c1000000-0000-4000-8000-000000000001', 'community',
   null, 'e1000000-0000-4000-8000-000000000001', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'c1000000-0000-4000-8000-000000000001/community/e1000000-0000-4000-8000-000000000001/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/f1000000-0000-4000-8000-000000000004.webp',
   'verified', 'image/webp', 1500),
  ('f1000000-0000-4000-8000-000000000005', 'c1000000-0000-4000-8000-000000000001', 'community',
   null, 'e1000000-0000-4000-8000-000000000004', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'c1000000-0000-4000-8000-000000000001/community/e1000000-0000-4000-8000-000000000004/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/f1000000-0000-4000-8000-000000000005.png',
   'verified', 'image/png', 1600),
  ('f1000000-0000-4000-8000-000000000006', 'c1000000-0000-4000-8000-000000000001', 'community',
   null, 'e1000000-0000-4000-8000-000000000003', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'c1000000-0000-4000-8000-000000000001/community/e1000000-0000-4000-8000-000000000003/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/f1000000-0000-4000-8000-000000000006.jpg',
   'verified', 'image/jpeg', 1700),
  ('f1000000-0000-4000-8000-000000000007', 'c1000000-0000-4000-8000-000000000002', 'community',
   null, 'e1000000-0000-4000-8000-000000000002', 'cccccccccccccccccccccccccccccccc', 'c1000000-0000-4000-8000-000000000002/community/e1000000-0000-4000-8000-000000000002/cccccccccccccccccccccccccccccccc/f1000000-0000-4000-8000-000000000007.jpg',
   'active', 'image/jpeg', 1800),
  ('f1000000-0000-4000-8000-000000000008', 'c1000000-0000-4000-8000-000000000001', 'community',
   null, 'e1000000-0000-4000-8000-000000000001', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'c1000000-0000-4000-8000-000000000001/community/e1000000-0000-4000-8000-000000000001/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/f1000000-0000-4000-8000-000000000008.jpg',
   'verified', 'image/jpeg', 1900),
  ('f1000000-0000-4000-8000-000000000010', 'c1000000-0000-4000-8000-000000000001', 'library',
   'd1000000-0000-4000-8000-000000000003', null, null, 'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000003/f1000000-0000-4000-8000-000000000010.jpg',
   'pending', 'image/jpeg', 2000),
  ('f1000000-0000-4000-8000-000000000011', 'c1000000-0000-4000-8000-000000000001', 'library',
   'd1000000-0000-4000-8000-000000000003', null, null, 'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000003/f1000000-0000-4000-8000-000000000011.webp',
   'pending', 'image/webp', 2100);

insert into public.videos (id, coach_id, cloudflare_uid, title, category, visibility, paid_program_exclusive, thumbnail_path)
values
  ('d1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', '11111111111111111111111111111111', 'Video A', 'Other', 'members', false,
   'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000001/f1000000-0000-4000-8000-000000000001.jpg'),
  ('d1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000002', '22222222222222222222222222222222', 'Video B', 'Other', 'members', false,
   'c1000000-0000-4000-8000-000000000002/library/d1000000-0000-4000-8000-000000000002/f1000000-0000-4000-8000-000000000002.png');
insert into public.posts (id, author_id, kind, body, audience) values
  ('e1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'workout', 'Video post A', 'everyone'),
  ('e1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000002', 'workout', 'Video post B', 'everyone'),
  ('e1000000-0000-4000-8000-000000000003', 'c1000000-0000-4000-8000-000000000001', 'workout', 'Video post C', 'everyone'),
  ('e1000000-0000-4000-8000-000000000004', 'c1000000-0000-4000-8000-000000000001', 'workout', 'Video post D', 'everyone');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select ok(
  has_column_privilege('authenticated', 'public.posts', 'id', 'INSERT'),
  'authenticated has only the additional parent-ID column privilege needed for thumbnail posts'
);
select lives_ok(
  $$insert into public.posts (id, author_id, kind, body, audience, coach_id)
    values ('e1000000-0000-4000-8000-000000000009', 'c1000000-0000-4000-8000-000000000001', 'workout', 'Custom thumbnail parent', 'everyone', null)$$,
  'an authenticated author can insert its preallocated parent post for custom video media'
);
select throws_ok(
  $$insert into public.posts (id, author_id, kind, body, audience, coach_id)
    values ('e1000000-0000-4000-8000-000000000010', 'c1000000-0000-4000-8000-000000000002', 'workout', 'Foreign author', 'everyone', null)$$,
  '42501', null, 'RLS still rejects a preallocated post ID with another author'
);
select throws_ok(
  $$insert into public.posts (id, author_id, kind, body, audience, coach_id)
    values ('e1000000-0000-4000-8000-000000000011', 'c1000000-0000-4000-8000-000000000001', 'announcement', 'Forbidden audience', 'only_me', null)$$,
  '42501', null, 'RLS still rejects a post kind forbidden for its requested audience'
);
select lives_ok(
  $$update public.videos set title = 'Edited title' where id = 'd1000000-0000-4000-8000-000000000001'$$,
  'an unrelated video metadata edit keeps its exact current thumbnail reference'
);
select throws_ok(
  $$update public.videos set thumbnail_path = null where id = 'd1000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'an authenticated uploader cannot remove a managed thumbnail reference directly'
);
select throws_ok(
  $$update public.videos set thumbnail_path = 'c1000000-0000-4000-8000-000000000002/library/d1000000-0000-4000-8000-000000000002/f1000000-0000-4000-8000-000000000002.png' where id = 'd1000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'an authenticated uploader cannot pin another owner''s thumbnail path'
);
select throws_ok(
  $$insert into public.post_media (post_id, kind, video_uid, position, thumbnail_path)
    values ('e1000000-0000-4000-8000-000000000001', 'video', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 0,
      'c1000000-0000-4000-8000-000000000001/community/e1000000-0000-4000-8000-000000000001/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/f1000000-0000-4000-8000-000000000004.webp')$$,
  '42501', null, 'authenticated media inserts cannot pin even an exact custom thumbnail path'
);
select lives_ok(
  $$insert into public.post_media (post_id, kind, video_uid, position)
    values ('e1000000-0000-4000-8000-000000000003', 'video', 'cccccccccccccccccccccccccccccccc', 0)$$,
  'ordinary Community video media remains available without a custom thumbnail'
);
reset role;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(
  public.verify_video_thumbnail_upload('c1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000010'),
  true, 'the upload finalizer verifies a pending Library thumbnail'
);
select is(
  (select state from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000010'),
  'verified', 'Library verification is persisted before video creation'
);
select lives_ok(
  $$select public.create_library_video_upload(
    'd1000000-0000-4000-8000-000000000003',
    'c1000000-0000-4000-8000-000000000001',
    '33333333333333333333333333333333',
    'Recovered Library video', 'Description', 'Other', 'members', false,
    'f1000000-0000-4000-8000-000000000010'
  )$$,
  'the Library upload RPC creates a new video with its verified thumbnail atomically'
);
select ok(
  exists (select 1 from public.videos where id = 'd1000000-0000-4000-8000-000000000003'
    and coach_id = 'c1000000-0000-4000-8000-000000000001'
    and thumbnail_path = 'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000003/f1000000-0000-4000-8000-000000000010.jpg')
  and exists (select 1 from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000010'
    and state = 'active' and scope = 'library' and library_video_id = 'd1000000-0000-4000-8000-000000000003'),
  'Library creation stores the canonical video binding and active exact upload'
);
select is(
  public.verify_video_thumbnail_upload('c1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000011'),
  true, 'the replacement Library thumbnail verifies before edit'
);
select is(
  public.set_library_video_thumbnail('c1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000011'),
  'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000003/f1000000-0000-4000-8000-000000000010.jpg',
  'Library replacement returns the prior exact object path'
);
select ok(
  exists (select 1 from public.videos where id = 'd1000000-0000-4000-8000-000000000003'
    and thumbnail_path = 'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000003/f1000000-0000-4000-8000-000000000011.webp')
  and exists (select 1 from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000010' and state = 'retired')
  and exists (select 1 from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000011' and state = 'active'),
  'replacement publishes the new exact object and retires the prior object atomically'
);
select is(
  public.set_library_video_thumbnail('c1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000011'),
  null::text, 'an exact Library replacement replay is a no-op'
);
select ok(
  exists (select 1 from public.videos where id = 'd1000000-0000-4000-8000-000000000003'
    and thumbnail_path = 'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000003/f1000000-0000-4000-8000-000000000011.webp')
  and exists (select 1 from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000011' and state = 'active'),
  'a replay preserves the existing video reference and active upload'
);
select is(
  public.set_library_video_thumbnail('c1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000003', null),
  'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000003/f1000000-0000-4000-8000-000000000011.webp',
  'Library removal returns the exact prior path'
);
select ok(
  exists (select 1 from public.videos where id = 'd1000000-0000-4000-8000-000000000003' and thumbnail_path is null)
  and exists (select 1 from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000011' and state = 'retired'),
  'Library removal clears the video reference and retires its prior object'
);
insert into public.video_thumbnail_uploads
  (id, owner_id, scope, library_video_id, community_post_id, community_video_uid, path, state, content_type, expected_size)
values
  ('f1000000-0000-4000-8000-000000000012', 'c1000000-0000-4000-8000-000000000001', 'library',
   'd1000000-0000-4000-8000-000000000003', null, null,
   'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000003/f1000000-0000-4000-8000-000000000012.png',
   'pending', 'image/png', 2200);
select throws_ok(
  $$select public.set_library_video_thumbnail('c1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002', null)$$,
  'P0002', null, 'a Library owner cannot edit another owner''s video'
);
select throws_ok(
  $$select public.set_library_video_thumbnail('c1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000002')$$,
  'P0002', null, 'a Library video cannot attach another owner''s upload'
);
select is(
  public.verify_video_thumbnail_upload('c1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000012'),
  true, 'a duplicate-create candidate verifies before the attempted video insert'
);
select throws_ok(
  $$select public.create_library_video_upload(
    'd1000000-0000-4000-8000-000000000003',
    'c1000000-0000-4000-8000-000000000001',
    '44444444444444444444444444444444',
    'Must roll back', 'Must roll back', 'Other', 'members', false,
    'f1000000-0000-4000-8000-000000000012'
  )$$,
  '23505', null, 'a duplicate video ID fails instead of rebinding the existing Library item'
);
select ok(
  exists (select 1 from public.videos where id = 'd1000000-0000-4000-8000-000000000003'
    and coach_id = 'c1000000-0000-4000-8000-000000000001'
    and cloudflare_uid = '33333333333333333333333333333333'
    and title = 'Recovered Library video' and thumbnail_path is null)
  and exists (select 1 from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000012'
    and state = 'verified' and library_video_id = 'd1000000-0000-4000-8000-000000000003'),
  'a duplicate-ID error leaves the existing video unchanged and candidate upload verified'
);

select ok(
  public.activate_community_video_thumbnail(
    'c1000000-0000-4000-8000-000000000001',
    'e1000000-0000-4000-8000-000000000001',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'f1000000-0000-4000-8000-000000000004'
  ),
  'the server atomically activates and attaches the exact Community upload'
);
select is(
  (select state from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000008'),
  'retired', 'Community activation retires earlier unselected upload candidates'
);
insert into public.video_thumbnail_uploads
  (id, owner_id, scope, library_video_id, community_post_id, community_video_uid, path, state, content_type, expected_size)
values
  ('f1000000-0000-4000-8000-000000000009', 'c1000000-0000-4000-8000-000000000001', 'community',
   null, 'e1000000-0000-4000-8000-000000000001', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
   'c1000000-0000-4000-8000-000000000001/community/e1000000-0000-4000-8000-000000000001/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/f1000000-0000-4000-8000-000000000009.jpg',
   'pending', 'image/jpeg', 1950);
select is(
  public.verify_video_thumbnail_upload('c1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000009'),
  true, 'a fresh post-activation Community upload verifies normally'
);
select is(
  (select state from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000009'),
  'verified', 'the fresh Community candidate is verified before compensation checks'
);
select is(
  (select state from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000004'),
  'active', 'a Community reference cannot point at a verified-but-inactive object'
);
select throws_ok(
  $$insert into public.post_media (post_id, kind, video_uid, position, thumbnail_path)
    values ('e1000000-0000-4000-8000-000000000001', 'video', 'cccccccccccccccccccccccccccccccc', 0,
      'c1000000-0000-4000-8000-000000000002/community/e1000000-0000-4000-8000-000000000002/cccccccccccccccccccccccccccccccc/f1000000-0000-4000-8000-000000000007.jpg')$$,
  '23514', null, 'service references still reject a foreign owner and post binding'
);
select throws_ok(
  $$insert into public.post_media (post_id, kind, video_uid, position, thumbnail_path)
    values ('e1000000-0000-4000-8000-000000000001', 'video', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 0,
      'c1000000-0000-4000-8000-000000000001/community/e1000000-0000-4000-8000-000000000001/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/f1000000-0000-4000-8000-000000000006.jpg')$$,
  '23514', null, 'a same-owner Community path cannot be rebound from another post'
);
select throws_ok(
  $$update public.videos set thumbnail_path = 'c1000000-0000-4000-8000-000000000001/library/d1000000-0000-4000-8000-000000000001/f1000000-0000-4000-8000-000000000003.webp'
    where id = 'd1000000-0000-4000-8000-000000000001'$$,
  '23514', null, 'service writes also reject a retired or wrong-state thumbnail'
);
select ok(
  exists (
    select 1 from public.video_thumbnail_uploads
    where id = 'f1000000-0000-4000-8000-000000000009'
      and owner_id = 'c1000000-0000-4000-8000-000000000001'
      and scope = 'community'
      and community_post_id = 'e1000000-0000-4000-8000-000000000001'
      and community_video_uid = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
      and state = 'verified'
  )
  and exists (
    select 1 from public.post_media
    where post_id = 'e1000000-0000-4000-8000-000000000001'
      and kind = 'video'
      and video_uid = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
      and thumbnail_path = 'c1000000-0000-4000-8000-000000000001/community/e1000000-0000-4000-8000-000000000001/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/f1000000-0000-4000-8000-000000000004.webp'
  ),
  'compensation fixture has an exact verified candidate and attached active media'
);
select is(
  public.delete_unattached_community_thumbnail_post(
    'c1000000-0000-4000-8000-000000000001',
    'e1000000-0000-4000-8000-000000000001',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'f1000000-0000-4000-8000-000000000009'
  ),
  false, 'compensation refuses a post that already has attached media'
);
select ok(
  exists (select 1 from public.posts where id = 'e1000000-0000-4000-8000-000000000001'),
  'compensation preserves a post after any media row has been attached'
);
select ok(
  exists (
    select 1 from public.posts
    where id = 'e1000000-0000-4000-8000-000000000004'
      and author_id = 'c1000000-0000-4000-8000-000000000001'
  )
  and exists (
    select 1 from public.video_thumbnail_uploads
    where id = 'f1000000-0000-4000-8000-000000000005'
      and owner_id = 'c1000000-0000-4000-8000-000000000001'
      and scope = 'community'
      and community_post_id = 'e1000000-0000-4000-8000-000000000004'
      and community_video_uid = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
      and state = 'verified'
  )
  and not exists (
    select 1 from public.post_media
    where post_id = 'e1000000-0000-4000-8000-000000000004'
      and kind = 'video'
      and video_uid = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  ),
  'compensation fixture has the exact owned unattached post and verified upload'
);
select is(
  public.delete_unattached_community_thumbnail_post(
    'c1000000-0000-4000-8000-000000000001',
    'e1000000-0000-4000-8000-000000000004',
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    'f1000000-0000-4000-8000-000000000005'
  ),
  true, 'compensation accepts the exact owned unattached post and upload'
);
select ok(
  not exists (select 1 from public.posts where id = 'e1000000-0000-4000-8000-000000000004'),
  'compensation removes only the confirmed unattached post'
);
select ok(
  exists (
    select 1 from public.video_thumbnail_uploads
    where id = 'f1000000-0000-4000-8000-000000000005'
      and owner_id = 'c1000000-0000-4000-8000-000000000001'
      and scope = 'community'
      and community_post_id = 'e1000000-0000-4000-8000-000000000004'
      and community_video_uid = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
      and state = 'retired'
  ),
  'compensation retires only the exact upload after confirmed post removal'
);
reset role;
select * from finish();
rollback;
