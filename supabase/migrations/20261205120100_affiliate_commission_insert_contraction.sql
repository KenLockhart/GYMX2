-- CONTRACT: run only after PR121 code is live and every pre-RPC writer has been positively drained.
-- Do not bundle this with 20261205120000; that migration intentionally preserves the old grant.
do $precondition$
begin
  if not has_table_privilege('service_role', 'public.commissions', 'INSERT') then
    raise exception 'Expected guarded compatibility INSERT grant before contraction';
  end if;
  if not has_function_privilege('service_role', 'public.record_affiliate_commissions(uuid,jsonb)', 'EXECUTE') then
    raise exception 'Service commission RPC must be executable before contraction';
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgrelid = 'public.commissions'::regclass
      and trigger_row.tgname = 'commissions_guard_active_affiliate'
      and not trigger_row.tgisinternal
      and trigger_row.tgenabled <> 'D'
  ) then
    raise exception 'Guarded compatibility INSERT trigger is missing';
  end if;
end
$precondition$;

revoke insert on public.commissions from service_role;

do $postcondition$
begin
  if has_table_privilege('service_role', 'public.commissions', 'INSERT') then
    raise exception 'Service role still has direct commissions INSERT after contraction';
  end if;
  if not has_function_privilege('service_role', 'public.record_affiliate_commissions(uuid,jsonb)', 'EXECUTE') then
    raise exception 'Service commission RPC must remain executable after contraction';
  end if;
end
$postcondition$;