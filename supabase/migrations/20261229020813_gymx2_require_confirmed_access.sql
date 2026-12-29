-- PostgREST checks are not run by Storage or Realtime. Preserve all original per-row policies.
do $policy$
declare relation regclass;
begin
  foreach relation in array array['public.messages'::regclass,'public.group_messages'::regclass,
    'public.live_chat_messages'::regclass,'public.notifications'::regclass,'public.post_comments'::regclass,
    'public.session_live'::regclass,'storage.objects'::regclass] loop
    execute format('create policy gymx2_membership_required on %s as restrictive for all to authenticated using ((select private.gymx2_signed_access())) with check ((select private.gymx2_signed_access()))',relation);
  end loop;
end $policy$;
do $guard$
begin
  if exists(select 1 from pg_catalog.pg_roles r cross join lateral unnest(r.rolconfig) as c
            where r.rolname='authenticator' and c like 'pgrst.db_pre_request=%' and c<>'pgrst.db_pre_request=')
    or exists(select 1 from pg_catalog.pg_db_role_setting s cross join lateral unnest(s.setconfig) as c
              where c like 'pgrst.db_pre_request=%' and c<>'pgrst.db_pre_request=') then
    raise exception 'Review existing Data API request function before installing';
  end if;
end $guard$;
alter role authenticator set pgrst.db_pre_request = 'public.gymx2_check_request';
notify pgrst,'reload config';
notify pgrst,'reload schema';

