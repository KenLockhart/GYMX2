-- The owner keeps their own Supabase login. No password, target token or user
-- session is issued. One short-lived support view is bound to an owner login.
create table private.gymx2_owner_sessions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null, login_id uuid not null, target_id uuid not null,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '15 minutes',
  ended_at timestamptz,
  check (actor_id<>target_id and expires_at>started_at and expires_at<=started_at+interval '15 minutes')
);
create unique index gymx2_owner_login_active on private.gymx2_owner_sessions(login_id) where ended_at is null;
create table private.gymx2_owner_edits (
  id uuid primary key default gen_random_uuid(),
  support_id uuid not null references private.gymx2_owner_sessions(id),
  changed_at timestamptz not null default now(),
  fields text[] not null
);
revoke all on private.gymx2_owner_sessions,private.gymx2_owner_edits from public,anon,authenticated,service_role;

create function private.gymx2_owner_login()
returns uuid language sql stable security definer set search_path='' as $$
  select s.id from auth.sessions s
  where auth.role()='authenticated' and s.user_id=auth.uid()
    and s.id=nullif(auth.jwt()->>'session_id','')::uuid
    and (s.not_after is null or s.not_after>now())
    and private.is_site_owner() and private.is_admin()
    and private.gymx2_access_state(s.user_id)='admin'
$$;
revoke all on function private.gymx2_owner_login() from public,anon,authenticated,service_role;

create function private.gymx2_support_target(support_id uuid)
returns uuid language sql stable security definer set search_path='' as $$
  select s.target_id from private.gymx2_owner_sessions s
  where s.id=support_id and s.actor_id=auth.uid() and s.login_id=private.gymx2_owner_login()
    and s.ended_at is null and s.expires_at>now()
    and private.gymx2_access_state(s.target_id) in ('paid','invite','house','admin','pending','verify')
    and not exists (select 1 from public.platform_membership_deletion_locks l where l.member_id=s.target_id)
$$;
revoke all on function private.gymx2_support_target(uuid) from public,anon,authenticated,service_role;

create function public.gymx2_owner_switch_start(target_user_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare login uuid:=private.gymx2_owner_login(); result uuid;
begin
  if login is null or target_user_id is null or target_user_id=auth.uid() then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(login::text,12));
  update private.gymx2_owner_sessions set ended_at=least(expires_at,now())
    where login_id=login and actor_id=auth.uid() and ended_at is null;
  insert into private.gymx2_owner_sessions(actor_id,login_id,target_id)
    values(auth.uid(),login,target_user_id) returning id into result;
  if private.gymx2_support_target(result) is distinct from target_user_id then
    raise exception 'Target unavailable' using errcode='42501';
  end if;
  return result;
end $$;

create function public.gymx2_owner_switch_end(support_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update private.gymx2_owner_sessions set ended_at=least(now(),expires_at)
    where id=support_id and actor_id=auth.uid() and login_id=private.gymx2_owner_login()
      and ended_at is null;
  return found;
end $$;

-- The control route uses the actual owner's login. Every profile update is
-- restricted to this list and records the changed field names, not their values.
create function public.gymx2_owner_support_edit(support_id uuid, target_user_id uuid,
  expected_updated_at timestamptz, changes jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.profiles%rowtype; updated public.profiles%rowtype; fields text[]; item record;
begin
  perform 1 from private.gymx2_owner_sessions s where s.id=support_id and s.actor_id=auth.uid() for update;
  if target_user_id is null or private.gymx2_support_target(support_id) is distinct from target_user_id then
    raise exception 'Invalid support session' using errcode='42501';
  end if;
  select * into p from public.profiles where id=target_user_id for update;
  if not found or p.role='admin' or private.gymx2_access_state(target_user_id) not in ('paid','house','invite')
     or p.updated_at is distinct from expected_updated_at or changes is null or jsonb_typeof(changes)<>'object' then
    return false;
  end if;
  for item in select key,value from jsonb_each(changes) loop
    if item.key not in ('display_name','bio','locale','website_url','instagram_url','youtube_url','tiktok_url','x_url','experience','focus')
      or jsonb_typeof(item.value) not in ('string','null')
      or (item.key in ('experience','focus') and p.role<>'member') then
      raise exception 'Unsupported profile change' using errcode='42501';
    end if;
    if item.key like '%_url' and item.value<>'null'::jsonb and
       (length(changes->>item.key)>300 or changes->>item.key !~ '^https://[^[:space:]]+$') then return false; end if;
  end loop;
  updated:=jsonb_populate_record(p,changes);
  if updated.display_name is null or char_length(btrim(updated.display_name)) not between 1 and 80
     or updated.bio is null or char_length(updated.bio)>1000 or updated.locale is null
     or updated.locale not in ('en','es') then return false; end if;
  select array_agg(key order by key) into fields from jsonb_object_keys(changes) as k(key)
    where to_jsonb(p)->key is distinct from to_jsonb(updated)->key;
  if fields is null then return true; end if;
  update public.profiles set display_name=updated.display_name,bio=updated.bio,locale=updated.locale,
    website_url=updated.website_url,instagram_url=updated.instagram_url,youtube_url=updated.youtube_url,
    tiktok_url=updated.tiktok_url,x_url=updated.x_url,experience=updated.experience,focus=updated.focus
    where id=target_user_id and role<>'admin';
  if not found then return false; end if;
  insert into private.gymx2_owner_edits(support_id,fields) values (support_id,fields);
  return true;
end $$;

revoke all on function public.gymx2_owner_switch_start(uuid),public.gymx2_owner_switch_end(uuid),
  public.gymx2_owner_support_edit(uuid,uuid,timestamptz,jsonb) from public,anon,service_role;
grant execute on function public.gymx2_owner_switch_start(uuid),public.gymx2_owner_switch_end(uuid),
  public.gymx2_owner_support_edit(uuid,uuid,timestamptz,jsonb) to authenticated;

-- Apply the target identity only within the current read-only Data API transaction.
-- Requests without the support cookie keep the same payment checks as before.
create or replace function public.gymx2_check_request()
returns void language plpgsql volatile security definer set search_path='' as $$
declare
  headers jsonb:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}'::jsonb);
  token text:=headers->>'x-gymx2-support';
  target uuid; context jsonb; claims text;
begin
  if auth.role()='service_role' and headers->>'x-gymx2-readonly'='1' then
    perform set_config('transaction_read_only','on',true);
    return;
  end if;
  if token is not null then
    if auth.role() is distinct from 'authenticated' or token !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid owner session' using errcode='42501';
    end if;
    target:=private.gymx2_support_target(token::uuid);
    if target is null then raise exception 'Owner session unavailable' using errcode='42501'; end if;
    select jsonb_build_object('id',u.id,'email',u.email,'expires_at',s.expires_at,'role',p.role)
      into context from auth.users u join public.profiles p on p.id=u.id
        join private.gymx2_owner_sessions s on s.target_id=u.id
      where u.id=target and s.id=token::uuid;
    if context is null then raise exception 'Target unavailable' using errcode='42501'; end if;
    perform set_config('transaction_read_only','on',true);
    claims:=jsonb_build_object('sub',target,'role','authenticated','email',context->>'email')::text;
    perform set_config('request.jwt.claims',claims,true);
    perform set_config('request.jwt.claim',claims,true);
    perform set_config('request.jwt.claim.sub',target::text,true);
    perform set_config('gymx2.support',context::text,true);
  end if;
  if auth.role() is distinct from 'authenticated' then return; end if;
  if current_setting('request.path',true) in ('/rpc/my_gymx2_access','/rest/v1/rpc/my_gymx2_access') then return; end if;
  if not private.gymx2_signed_access() then
    raise sqlstate 'PT402' using message='GYMX2 membership required';
  end if;
end $$;

create or replace function public.my_gymx2_access()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('state',coalesce(private.gymx2_access_state(auth.uid()),'closed'),
                            'plan',private.gymx2_billing_plan(auth.uid()),
                            'support',nullif(current_setting('gymx2.support',true),'')::jsonb)
$$;
notify pgrst,'reload schema';
