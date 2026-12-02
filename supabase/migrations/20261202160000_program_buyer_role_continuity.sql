-- Preserve access for an existing buyer when their account later becomes a coach or admin.
-- These functions remain service-role only; ownership and current paid/legacy entitlement
-- are still checked against the authenticated account ID supplied by the server.
create or replace function public.authorize_program_video_playback(
  target_program_id uuid, target_day_id uuid, target_video_id uuid, target_viewer_id uuid,
  target_cloudflare_uid text
) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.programs p
    join public.program_days d on d.program_id = p.id
    join public.videos v on v.id = d.video_id and v.coach_id = p.coach_id
    where p.id = target_program_id and d.id = target_day_id and d.video_id = target_video_id
      and v.cloudflare_uid = target_cloudflare_uid
      and v.status = 'ready' and v.paid_program_exclusive
      and (
        p.coach_id = target_viewer_id
        or private.has_role(target_viewer_id, 'admin')
        or exists (
          select 1 from public.program_enrollments e
          where e.program_id = p.id and e.member_id = target_viewer_id
            and d.day_number <= ((now() at time zone 'America/New_York')::date - e.started_on) + 1
            and (
              private.has_program_paid_access(p.id, target_viewer_id)
              or (p.pricing_mode is null and exists (
                select 1 from public.program_legacy_enrollments l where l.enrollment_id = e.id
              ))
            )
        )
      )
  );
$$;
revoke all on function public.authorize_program_video_playback(uuid, uuid, uuid, uuid, text) from public;
grant execute on function public.authorize_program_video_playback(uuid, uuid, uuid, uuid, text) to service_role;

create or replace function public.ensure_program_enrollment(target_program_id uuid, target_member_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  enrollment public.program_enrollments%rowtype;
begin
  if not private.has_program_paid_access(target_program_id, target_member_id) then
    raise exception 'paid program access required' using errcode = '42501';
  end if;
  insert into public.program_enrollments(program_id, member_id, started_on)
  values(target_program_id, target_member_id, (now() at time zone 'America/New_York')::date)
  on conflict(program_id, member_id) do update set program_id = excluded.program_id
  returning * into enrollment;
  return enrollment.id;
end;
$$;
revoke all on function public.ensure_program_enrollment(uuid, uuid) from public;
grant execute on function public.ensure_program_enrollment(uuid, uuid) to service_role;