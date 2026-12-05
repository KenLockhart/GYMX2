begin;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('c1000000-0000-4000-8000-000000000001', 'thumb-coach-a@example.test', '{"display_name":"Coach A"}'),
  ('c1000000-0000-4000-8000-000000000002', 'thumb-coach-b@example.test', '{"display_name":"Coach B"}');
update public.profiles set role = 'coach'
where id in ('c1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002');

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
   'verified', 'image/jpeg', 1900);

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
  not public.delete_unattached_community_thumbnail_post(
    'c1000000-0000-4000-8000-000000000001',
    'e1000000-0000-4000-8000-000000000001',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'f1000000-0000-4000-8000-000000000008'
  )
  and exists (select 1 from public.posts where id = 'e1000000-0000-4000-8000-000000000001'),
  'compensation preserves a post after any media row has been attached'
);
select ok(
  public.delete_unattached_community_thumbnail_post(
    'c1000000-0000-4000-8000-000000000001',
    'e1000000-0000-4000-8000-000000000004',
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    'f1000000-0000-4000-8000-000000000005'
  )
  and not exists (select 1 from public.posts where id = 'e1000000-0000-4000-8000-000000000004')
  and (select state = 'retired' from public.video_thumbnail_uploads where id = 'f1000000-0000-4000-8000-000000000005'),
  'compensation retires the exact upload and removes only its confirmed unattached post'
);
reset role;
select * from finish();
rollback;
