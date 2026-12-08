-- Verified Nutritionists publish their own general-education meal plans to their own linked
-- members without waiting for Admin review. They confirm the plan is general nutrition
-- education when they publish, and that confirmation is recorded.
--
-- What stays the same:
-- * Only an author with current verified US nutrition-education access can publish.
-- * The published copy is the same frozen snapshot as before, with the same outside-payment check.
-- * Assignment still goes only to the author's own linked members, up to 100 per request.
-- * Admins can still stop new assignments and recall any version for safety.
-- * Versions already waiting for Admin review stay in the queue until an Admin decides,
--   unless the author publishes that same revision themselves.
-- * The test-only lane is unchanged: its versions still need Admin review.

begin;

alter table public.nutrition_plan_template_versions
  add column published_by_author boolean not null default false;

-- An author publication is recorded once, as the version's only review decision.
create function private.guard_nutrition_template_author_publication()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.published_by_author is distinct from old.published_by_author
     and not (old.published_by_author = false and new.published_by_author = true
       and old.review_status = 'submitted' and new.review_status = 'approved'
       and old.is_test_resource = false) then
    raise exception 'Author publication can only be recorded when a verified author publishes' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_nutrition_template_author_publication()
  from public, anon, authenticated, service_role;
create trigger nutrition_plan_template_author_publication
before update on public.nutrition_plan_template_versions
for each row execute function private.guard_nutrition_template_author_publication();

alter table public.nutrition_plan_template_review_events
  drop constraint nutrition_plan_template_review_events_action_check;
alter table public.nutrition_plan_template_review_events
  add constraint nutrition_plan_template_review_events_action_check check (action in (
    'submitted', 'approved', 'rejected', 'assignments_stopped', 'recalled', 'published'
  ));

create function public.publish_nutrition_plan_template(
  p_plan_id uuid, p_expected_revision integer, p_general_education_confirmed boolean
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  version_key uuid;
  version_row public.nutrition_plan_template_versions%rowtype;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_general_education_confirmed is distinct from true then
    raise exception 'Confirm this plan is general nutrition education before publishing' using errcode = '22023';
  end if;
  -- Only the verified lane publishes alone; test-only authors still submit for Admin review.
  if not private.lock_nutrition_template_author(caller) then
    raise exception 'Current verified US nutrition education access required' using errcode = '42501';
  end if;

  version_key := private.create_nutrition_template_version(p_plan_id, p_expected_revision);

  select * into version_row from public.nutrition_plan_template_versions v
    where v.id = version_key and v.author_id = caller for update;
  if not found or version_row.is_test_resource then
    raise exception 'Current verified US nutrition education access required' using errcode = '42501';
  end if;
  if version_row.review_status = 'rejected' then
    raise exception 'An Admin rejected this revision. Edit the plan and publish the new revision' using errcode = '22023';
  end if;
  if version_row.review_status = 'approved' then
    return version_key;
  end if;

  update public.nutrition_plan_template_versions set
    review_status = 'approved',
    published_by_author = true,
    reviewed_at = clock_timestamp(),
    review_note = ''
  where id = version_key;
  insert into public.nutrition_plan_template_review_events(version_id, actor_id, action, note)
    values (version_key, caller, 'published',
      'The author confirmed this is general nutrition education and published it.');
  return version_key;
end;
$$;
revoke all on function public.publish_nutrition_plan_template(uuid, integer, boolean)
  from public, anon;
grant execute on function public.publish_nutrition_plan_template(uuid, integer, boolean)
  to authenticated;

-- Admins see what authors published, newest first, alongside the review queues.
drop function public.list_admin_nutrition_plan_template_reviews(text, integer, integer);
create function public.list_admin_nutrition_plan_template_reviews(
  p_status text default 'submitted', p_offset integer default 0, p_limit integer default 50
)
returns table(
  version_id uuid, title text, duration_days integer, author_attribution text,
  review_status text, submitted_at timestamptz, review_note text,
  assignment_stopped boolean, recalled boolean, is_test_resource boolean, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_status not in ('submitted', 'approved', 'rejected', 'published')
     or p_offset < 0 or p_limit not between 1 and 50 then
    raise exception 'Invalid review queue request' using errcode = '22023';
  end if;
  if p_status = 'published' then
    return query
    select v.id, v.title, v.duration_days, v.submitter_label, v.review_status,
      v.submitted_at, v.review_note, v.assignment_stopped_at is not null,
      v.recalled_at is not null, v.is_test_resource, count(*) over ()
    from public.nutrition_plan_template_versions v
    where v.review_status = 'approved' and v.published_by_author
    order by v.reviewed_at desc, v.id offset p_offset limit p_limit;
    return;
  end if;
  return query
  select v.id, v.title, v.duration_days, v.submitter_label, v.review_status,
    v.submitted_at, v.review_note, v.assignment_stopped_at is not null,
    v.recalled_at is not null, v.is_test_resource, count(*) over ()
  from public.nutrition_plan_template_versions v
  where v.review_status = p_status and not (p_status = 'approved' and v.published_by_author)
  order by v.submitted_at, v.id offset p_offset limit p_limit;
end;
$$;
revoke all on function public.list_admin_nutrition_plan_template_reviews(text, integer, integer)
  from public, anon;
grant execute on function public.list_admin_nutrition_plan_template_reviews(text, integer, integer)
  to authenticated;

commit;
