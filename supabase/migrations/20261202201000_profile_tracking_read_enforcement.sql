-- Stage B enforcement for private profile tracking preferences.
-- Deploy only after Stage A application code is live and uses the scoped preference RPCs.

-- Remove table-wide and prior column-level reads before restoring an explicit safe projection.
revoke select on table public.profiles from public, anon, authenticated;
revoke select (share_tracking, protein_target_g, calorie_target)
  on table public.profiles from public, anon, authenticated;

grant select (
  id,
  role,
  display_name,
  bio,
  coach_requested,
  instagram_url,
  tiktok_url,
  youtube_url,
  x_url,
  website_url,
  created_at,
  updated_at,
  email_updates,
  join_mode,
  goals,
  experience,
  focus,
  onboarded_at,
  specialties,
  public_slug,
  public_page,
  locale,
  requested_professional_classification,
  requested_professional_region
) on table public.profiles to authenticated;

-- Preserve owner, public-coach, and admin safe-metadata visibility. Linked member metadata now
-- requires a current coach_members link and the established approved fitness capability; sharing
-- remains relevant only to private tracking readers, not to the safe profile metadata projection.
drop policy "Signed-in users can read the profiles open to them" on public.profiles;
create policy "Signed-in users can read the profiles open to them"
on public.profiles for select to authenticated
using (
  id = (select auth.uid())
  or role = 'coach'
  or (select private.is_admin())
  or (
    role::text = 'member'
    and (select private.has_professional_capability((select auth.uid()), 'fitness_training'))
    and exists (
      select 1
      from public.coach_members cm
      where cm.member_id = profiles.id
        and cm.coach_id = (select auth.uid())
    )
  )
);
