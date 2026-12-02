-- Durable private outbox for narrowly scoped item availability notifications.

create table private.armory_waitlist_notifications (
  request_id uuid primary key references private.armory_waitlist_requests(id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'sending', 'retry', 'sent', 'needs_review')),
  attempt_count smallint not null default 0 check (attempt_count between 0 and 5),
  first_dispatch_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  frozen_product_id uuid,
  purchase_url text,
  provider_body text,
  idempotency_key text,
  provider_email_id text,
  failure_code text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'sending' and lease_token is not null and lease_expires_at is not null)
    or (status <> 'sending' and lease_token is null and lease_expires_at is null)
  ),
  check (
    (attempt_count = 0 and first_dispatch_at is null and provider_body is null
      and frozen_product_id is null and purchase_url is null and idempotency_key is null)
    or (attempt_count > 0 and first_dispatch_at is not null and provider_body is not null
      and frozen_product_id is not null and purchase_url is not null and idempotency_key is not null)
  ),
  check ((status = 'sent' and sent_at is not null and provider_email_id is not null)
    or (status <> 'sent' and sent_at is null and provider_email_id is null))
);

create index armory_waitlist_notifications_due_idx
  on private.armory_waitlist_notifications (next_attempt_at, created_at)
  where status in ('waiting', 'retry');
create index armory_waitlist_notifications_lease_idx
  on private.armory_waitlist_notifications (lease_expires_at)
  where status = 'sending';
alter table private.armory_waitlist_notifications enable row level security;
revoke all on private.armory_waitlist_notifications from public, anon, authenticated, service_role;

create function private.create_armory_waitlist_notification()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.armory_waitlist_notifications (request_id)
  values (new.id) on conflict (request_id) do nothing;
  return new;
end;
$$;
revoke all on function private.create_armory_waitlist_notification() from public, anon, authenticated, service_role;

create trigger armory_waitlist_notification_after_insert
after insert on private.armory_waitlist_requests
for each row execute function private.create_armory_waitlist_notification();
insert into private.armory_waitlist_notifications (request_id)
select request.id from private.armory_waitlist_requests request
on conflict (request_id) do nothing;

create function public.list_armory_waitlist_email_candidates()
returns table (request_id uuid, item_id uuid, product_id uuid, item_title text, recipient_email text, candidate_kind text)
language sql stable security definer set search_path = ''
as $$
  select request.id, request.item_id, sale.product_id, item.title, request.email, 'dispatch'::text
  from private.armory_waitlist_notifications n
  join private.armory_waitlist_requests request on request.id = n.request_id
  join public.armory_items source on source.id = request.item_id
  join public.public_armory_catalog item on item.id = source.id
    and item.kind = 'preview' and item.category = 'gear'
    and item.required_membership_tier = 'everyone'
  join public.list_printful_armory_sale_links() sale on sale.item_id = request.item_id
  where n.status in ('waiting', 'retry', 'sending')
    and n.attempt_count < 5
    and (n.first_dispatch_at is null or n.first_dispatch_at > now() - interval '20 hours')
    and (
      (n.status in ('waiting', 'retry') and n.next_attempt_at <= now())
      or (n.status = 'sending' and n.lease_expires_at <= now())
    )
  union all
  select request.id, request.item_id, n.frozen_product_id, null::text, request.email, 'review'::text
  from private.armory_waitlist_notifications n
  join private.armory_waitlist_requests request on request.id = n.request_id
  left join public.armory_items source on source.id = request.item_id
  where (n.status in ('retry', 'sending'))
    and (n.attempt_count >= 5 or n.first_dispatch_at <= now() - interval '20 hours')
    and (n.status <> 'retry' or n.next_attempt_at <= now())
    and (n.status <> 'sending' or n.lease_expires_at <= now())
  order by 1
  limit 10;
$$;
revoke all on function public.list_armory_waitlist_email_candidates() from public, anon, authenticated;
grant execute on function public.list_armory_waitlist_email_candidates() to service_role;

create function public.claim_armory_waitlist_email(
  target_request_id uuid, target_product_id uuid, target_provider_body text,
  target_purchase_url text, target_lease_token uuid
)
returns table (
  claim_status text, request_id uuid, product_id uuid, purchase_url text,
  provider_body text, idempotency_key text, lease_token uuid, attempt_count smallint
)
language plpgsql security definer set search_path = ''
as $$
declare
  notification private.armory_waitlist_notifications%rowtype;
  request private.armory_waitlist_requests%rowtype;
  current_product uuid;
  parsed jsonb;
  canonical_url text;
  stable_key text;
  next_attempt smallint;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if target_request_id is null or target_product_id is null or target_lease_token is null then
    return query select 'invalid'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::uuid, null::smallint; return;
  end if;
  select * into notification from private.armory_waitlist_notifications n
  where n.request_id = target_request_id for update;
  if not found then
    return query select 'unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::uuid, null::smallint; return;
  end if;
  select * into request from private.armory_waitlist_requests r where r.id = target_request_id;
  if not found then
    return query select 'unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::uuid, null::smallint; return;
  end if;

  if notification.status in ('sent', 'needs_review') then
    return query select notification.status, target_request_id, notification.frozen_product_id,
      notification.purchase_url, null::text, notification.idempotency_key, null::uuid, notification.attempt_count; return;
  end if;
  if notification.status = 'sending' and notification.lease_expires_at > now() then
    return query select 'busy'::text, target_request_id, null::uuid, null::text, null::text, null::text, null::uuid, notification.attempt_count; return;
  end if;
  if notification.status = 'retry' and notification.next_attempt_at > now() then
    return query select 'not_due'::text, target_request_id, null::uuid, null::text, null::text, null::text, null::uuid, notification.attempt_count; return;
  end if;

  if notification.attempt_count >= 5
    or (notification.first_dispatch_at is not null and notification.first_dispatch_at <= now() - interval '20 hours') then
    update private.armory_waitlist_notifications n
      set status = 'needs_review', lease_token = null, lease_expires_at = null,
          failure_code = 'retry_window_exhausted', updated_at = now()
    where n.request_id = target_request_id;
    return query select 'needs_review'::text, target_request_id, notification.frozen_product_id,
      notification.purchase_url, null::text, notification.idempotency_key, null::uuid, notification.attempt_count; return;
  end if;

  perform source.id from public.armory_items source where source.id = request.item_id for share;
  select sale.product_id into current_product
  from public.armory_items source
  join public.public_armory_catalog visible on visible.id = source.id
    and visible.kind = 'preview' and visible.category = 'gear'
    and visible.required_membership_tier = 'everyone'
  join public.list_printful_armory_sale_links() sale on sale.item_id = source.id
  where source.id = request.item_id and source.kind = 'preview'
    and source.category = 'gear' and source.visible_to_all
    and source.required_membership_tier = 'everyone';

  if current_product is distinct from target_product_id then
    return query select 'not_ready'::text, target_request_id, null::uuid, null::text, null::text, null::text, null::uuid, notification.attempt_count; return;
  end if;

  if notification.attempt_count = 0 then
    begin parsed := target_provider_body::jsonb;
    exception when others then parsed := null;
    end;
    canonical_url := 'https://gymx2.com/armory/apparel?product=' || lower(target_product_id::text);
    stable_key := 'armory-waitlist-available/' || lower(target_request_id::text);
    if target_provider_body is null or char_length(target_provider_body) > 50000
      or jsonb_typeof(parsed) is distinct from 'object'
      or not (parsed ?& array['from', 'to', 'subject', 'html', 'text'])
      or parsed - array['from', 'to', 'subject', 'html', 'text'] <> '{}'::jsonb
      or parsed ->> 'from' is distinct from 'GYMX2 <no-reply@gymx2.com>'
      or parsed -> 'to' is distinct from jsonb_build_array(request.email)
      or jsonb_typeof(parsed -> 'subject') is distinct from 'string'
      or jsonb_typeof(parsed -> 'html') is distinct from 'string'
      or jsonb_typeof(parsed -> 'text') is distinct from 'string'
      or coalesce(char_length(parsed ->> 'subject') not between 1 and 200, true)
      or coalesce(char_length(parsed ->> 'html') not between 1 and 20000, true)
      or coalesce(char_length(parsed ->> 'text') not between 1 and 10000, true)
      or target_purchase_url is distinct from canonical_url
      or position(canonical_url in parsed ->> 'html') = 0
      or position(canonical_url in parsed ->> 'text') = 0 then
      update private.armory_waitlist_notifications n
      set status = 'needs_review', failure_code = 'invalid_rendered_payload', updated_at = now()
      where n.request_id = target_request_id;
      return query select 'needs_review'::text, target_request_id, null::uuid, null::text, null::text, null::text, null::uuid, notification.attempt_count; return;
    end if;
    next_attempt := 1;
    update private.armory_waitlist_notifications n
    set status = 'sending', attempt_count = next_attempt, first_dispatch_at = now(),
      frozen_product_id = target_product_id, purchase_url = canonical_url,
      provider_body = target_provider_body, idempotency_key = stable_key,
      lease_token = target_lease_token, lease_expires_at = now() + interval '2 minutes',
      next_attempt_at = now(), failure_code = null, updated_at = now()
    where n.request_id = target_request_id;
    return query select 'claimed'::text, target_request_id, target_product_id,
      canonical_url, target_provider_body, stable_key, target_lease_token, next_attempt; return;
  end if;

  if notification.frozen_product_id is distinct from target_product_id then
    update private.armory_waitlist_notifications n
      set status = 'needs_review', lease_token = null, lease_expires_at = null,
          failure_code = 'product_mapping_changed', updated_at = now()
    where n.request_id = target_request_id;
    return query select 'needs_review'::text, target_request_id, notification.frozen_product_id,
      notification.purchase_url, null::text, notification.idempotency_key, null::uuid, notification.attempt_count; return;
  end if;
  next_attempt := notification.attempt_count + 1;
  update private.armory_waitlist_notifications n
  set status = 'sending', attempt_count = next_attempt, lease_token = target_lease_token,
    lease_expires_at = now() + interval '2 minutes', next_attempt_at = now(),
    failure_code = null, updated_at = now()
  where n.request_id = target_request_id;
  return query select 'claimed'::text, target_request_id, notification.frozen_product_id,
    notification.purchase_url, notification.provider_body, notification.idempotency_key,
    target_lease_token, next_attempt;
end;
$$;
revoke all on function public.claim_armory_waitlist_email(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.claim_armory_waitlist_email(uuid, uuid, text, text, uuid) to service_role;

create function public.complete_armory_waitlist_email(
  target_request_id uuid, target_lease_token uuid, target_outcome text,
  target_provider_email_id text default null
)
returns text language plpgsql security definer set search_path = ''
as $$
declare notification private.armory_waitlist_notifications%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if target_outcome is null or target_outcome not in ('accepted', 'retryable_rejection', 'ambiguous', 'permanent_rejection') then return 'invalid'; end if;
  select * into notification from private.armory_waitlist_notifications n
  where n.request_id = target_request_id for update;
  if not found or notification.status <> 'sending'
    or notification.lease_token is distinct from target_lease_token
    or notification.lease_expires_at <= now() then return 'stale_lease'; end if;

  if target_outcome = 'accepted' then
    if target_provider_email_id is null or target_provider_email_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      update private.armory_waitlist_notifications n set status = 'needs_review',
        lease_token = null, lease_expires_at = null, failure_code = 'invalid_provider_receipt', updated_at = now()
      where n.request_id = target_request_id;
      return 'needs_review';
    end if;
    update private.armory_waitlist_notifications n set status = 'sent',
      provider_email_id = target_provider_email_id, sent_at = now(),
      lease_token = null, lease_expires_at = null, failure_code = null, updated_at = now()
    where n.request_id = target_request_id;
    return 'sent';
  end if;

  if target_outcome = 'permanent_rejection' or notification.attempt_count >= 5
    or notification.first_dispatch_at <= now() - interval '20 hours' then
    update private.armory_waitlist_notifications n set status = 'needs_review',
      lease_token = null, lease_expires_at = null,
      failure_code = case when target_outcome = 'permanent_rejection' then 'provider_rejected' else 'retry_window_exhausted' end,
      updated_at = now()
    where n.request_id = target_request_id;
    return 'needs_review';
  end if;

  update private.armory_waitlist_notifications n set status = 'retry',
    next_attempt_at = now() + case notification.attempt_count
      when 1 then interval '5 minutes' when 2 then interval '30 minutes'
      when 3 then interval '2 hours' else interval '8 hours' end,
    lease_token = null, lease_expires_at = null,
    failure_code = case when target_outcome = 'ambiguous' then 'ambiguous_provider_result' else 'provider_retryable' end,
    updated_at = now()
  where n.request_id = target_request_id;
  return 'retry';
end;
$$;
revoke all on function public.complete_armory_waitlist_email(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.complete_armory_waitlist_email(uuid, uuid, text, text) to service_role;

create function public.list_armory_waitlist_email_status()
returns table (request_id uuid, status text, attempt_count smallint,
  next_attempt_at timestamptz, sent_at timestamptz, failure_code text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce((select private.is_admin()), false) then raise exception 'Admin required' using errcode = '42501'; end if;
  return query select n.request_id, n.status, n.attempt_count,
    n.next_attempt_at, n.sent_at, n.failure_code
  from private.armory_waitlist_notifications n
  order by n.created_at desc, n.request_id;
end;
$$;
revoke all on function public.list_armory_waitlist_email_status() from public, anon, service_role;
grant execute on function public.list_armory_waitlist_email_status() to authenticated;
