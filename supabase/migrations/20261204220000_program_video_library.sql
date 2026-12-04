-- Program introductions can be selected from a dedicated Library category.
-- Existing intro IDs keep their legacy category only while still ready, owned, and non-exclusive.
alter table public.videos
  drop constraint videos_category_check,
  add constraint videos_category_check check (
    category in (
      'Upper Body', 'Lower Body', 'Core', 'Full Body', 'Cardio', 'Mobility',
      'Warm-up', 'Recovery', 'Technique', 'Nutrition', 'Program Videos', 'Other'
    )
  );

create or replace function private.validate_program_intro_video()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  keep_legacy_category boolean := false;
begin
  if new.intro_video_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE'
    and new.coach_id is not distinct from old.coach_id
    and new.intro_video_id is not distinct from old.intro_video_id then
    keep_legacy_category := true;
  end if;

  if not exists (
    select 1
    from public.videos v
    where v.id = new.intro_video_id
      and v.coach_id = new.coach_id
      and v.status = 'ready'
      and v.paid_program_exclusive = false
      and (v.category = 'Program Videos' or keep_legacy_category)
  ) then
    raise exception 'Choose a ready Program video that belongs to this program creator'
      using errcode = '23514';
  end if;

  return new;
end;
$$;
revoke all on function private.validate_program_intro_video() from public, anon, authenticated;
