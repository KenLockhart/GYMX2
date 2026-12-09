-- The Admin detail view of a nutrition template version says whether its author published it.
--
-- Since 20261214010000, a version a Nutritionist publishes alone is stored as review_status
-- 'approved' with published_by_author = true, and the Admin list shows it under "Published by
-- authors". The detail read didn't return the flag, so the Admin page sent the back link to the
-- "Approved by Admin" tab (which leaves these versions out) and said the version had already
-- been reviewed. This only adds the flag to the result. The Admin check, the rows returned and
-- the grants are unchanged.

begin;

drop function public.read_admin_nutrition_plan_template_version(uuid);
create function public.read_admin_nutrition_plan_template_version(p_version_id uuid)
returns table(
  version_id uuid, title text, duration_days integer, author_attribution text, snapshot jsonb,
  review_status text, submitted_at timestamptz, review_note text,
  assignment_stopped boolean, recalled boolean, is_test_resource boolean,
  published_by_author boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return query select v.id, v.title, v.duration_days, v.submitter_label, v.snapshot, v.review_status,
    v.submitted_at, v.review_note, v.assignment_stopped_at is not null,
    v.recalled_at is not null, v.is_test_resource, v.published_by_author
  from public.nutrition_plan_template_versions v
  where v.id = p_version_id and v.review_status in ('submitted', 'approved', 'rejected');
end;
$$;

revoke all on function public.read_admin_nutrition_plan_template_version(uuid) from public, anon;
grant execute on function public.read_admin_nutrition_plan_template_version(uuid) to authenticated;

commit;
