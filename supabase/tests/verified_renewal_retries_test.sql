begin;
select plan(1);
do $$
declare
  person uuid := 'bcab1010-0000-4000-8000-000000000001';
  cycle_end timestamptz := now()+interval '28 days';
  proof jsonb := jsonb_build_object('paid_tier','regular','paid_invoice','in_Previous',
    'open_invoice','in_Current','paid_through',now()-interval '1 day',
    'next_attempt',now()+interval '2 days','amount_paid',800,'amount_remaining',800,
    'billing_reason','subscription_cycle');
  result text;
begin
  if has_function_privilege('authenticated','public.sync_platform_renewal_retry(uuid,text,text,text,text,text,timestamptz,boolean,bigint,text,uuid,bigint,jsonb)','execute')
    or has_function_privilege('anon','public.service_due_platform_renewals()','execute')
    or has_function_privilege('authenticated','public.service_gymx2_renewal_access(uuid)','execute')
    or has_table_privilege('authenticated','private.platform_renewal_retries','insert') then
    raise exception 'Clients must not mint or inspect renewal evidence';
  end if;
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(person,'synthetic-renewal@example.test',now(),'{"display_name":"Synthetic renewal member"}');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',person,'role','authenticated')::text,true);
  if private.gymx2_access_state(person) is distinct from 'pending' then raise exception 'unpaid signup'; end if;
  perform public.sync_platform_membership(person,'premium','sub_window','cus_window','price_window',
      'past_due',cycle_end,false,1,'evt_first',null,null);
  if private.has_platform_tier(person,'regular') or private.gymx2_signed_access() then
    raise exception 'past due status alone never authorizes'; end if;
  result := public.sync_platform_renewal_retry(person,'premium','sub_window','cus_mismatch','price_window',
      'past_due',cycle_end,false,2,'evt_second',null,1,proof);
  if result <> 'conflict' then raise exception 'wrong customer'; end if;
  result := public.sync_platform_renewal_retry(person,'premium','sub_window','cus_window','price_window',
      'past_due',cycle_end,false,2,'evt_second',null,1,proof);
  if result <> 'applied' or public.my_gymx2_access()->>'state' is distinct from 'retry'
    or not private.gymx2_signed_access() or not private.has_platform_tier(person,'regular')
    or private.has_platform_tier(person,'premium') or private.has_platform_tier(person,'coach')
    or public.service_gymx2_renewal_access(person)->>'tier' is distinct from 'regular'
    or private.gymx2_membership_kind(person) is not null then raise exception 'last paid tier only'; end if;
  update auth.users set banned_until=now()+interval '1 day' where id=person;
  if private.gymx2_signed_access() or private.has_platform_tier(person,'regular') then raise exception 'ban'; end if;
  update auth.users set banned_until=null,email_confirmed_at=null where id=person;
  if private.gymx2_signed_access() then raise exception 'verification'; end if;
  update auth.users set email_confirmed_at=now() where id=person;
  update private.platform_renewal_retries set next_attempt=now()-interval '1 second'
    where open_invoice='in_Current';
  if private.gymx2_signed_access() or private.has_platform_tier(person,'regular') then raise exception 'expired'; end if;
  perform public.sync_platform_renewal_retry(person,'premium','sub_window','cus_window','price_window',
      'past_due',cycle_end,false,3,'evt_reschedule',null,2,proof);
  if not private.gymx2_signed_access() then raise exception 'rescheduled'; end if;
  perform public.sync_platform_membership(person,'premium','sub_window','cus_window','price_window',
      'past_due',cycle_end,false,4,'evt_exhausted',null,3);
  if private.gymx2_signed_access() then raise exception 'exhausted'; end if;
  result := public.sync_platform_renewal_retry(person,'premium','sub_window','cus_window','price_window',
      'past_due',cycle_end,false,3,'evt_replay',null,2,proof);
  if result <> 'conflict' or private.gymx2_signed_access() then raise exception 'stale webhook'; end if;
  perform public.sync_platform_membership(person,'premium','sub_window','cus_window','price_window',
      'active',cycle_end,false,5,'evt_paid',null,4);
  if private.gymx2_access_state(person) is distinct from 'paid' or not private.has_platform_tier(person,'premium')
     or public.service_gymx2_renewal_access(person) is not null then raise exception 'paid recovery'; end if;
  perform public.sync_platform_membership(person,'premium','sub_window','cus_window','price_window',
      'canceled',cycle_end,false,6,'evt_cancel',null,5);
  if private.gymx2_signed_access() then raise exception 'canceled'; end if;
end $$;
select pass('renewal access follows verified evidence, subscription revision, account, tier and time');
select * from finish();
rollback;
