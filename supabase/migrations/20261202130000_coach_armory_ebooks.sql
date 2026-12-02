-- Coaches may author and manage downloadable e-books in the Armory. Admins
-- retain the existing full product controls, and legacy coach listings/history
-- are left in place without allowing coaches to edit or remove those rows.

create or replace function private.enforce_coach_armory_ebook_items()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() = new.coach_id
    and (select private.has_role(auth.uid(), 'coach')) then
    if new.category <> 'ebook'
      or new.kind not in ('download', 'paid')
      or new.file_path is null
      or new.file_name is null
      or new.buy_url is not null
    then
      raise exception 'Coaches may create and manage downloadable e-books only'
        using errcode = '42501';
    end if;

    if tg_op = 'UPDATE'
      and (
        old.coach_id <> auth.uid()
        or old.category <> 'ebook'
        or old.kind not in ('download', 'paid')
      )
    then
      raise exception 'This legacy Armory item cannot be managed by a coach'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_coach_armory_ebook_items()
from public, anon, authenticated;

create trigger armory_items_coach_ebook_only
before insert or update on public.armory_items
for each row execute function private.enforce_coach_armory_ebook_items();

drop policy "Coaches and admins can add their own items" on public.armory_items;
create policy "Coaches and admins can add their own items"
on public.armory_items for insert to authenticated
with check (
  coach_id = (select auth.uid())
  and (
    (select private.is_admin())
    or (
      (select private.has_role((select auth.uid()), 'coach'))
      and category = 'ebook'
      and kind in ('download', 'paid')
      and file_path is not null
      and file_name is not null
      and buy_url is null
    )
  )
);

drop policy "Coaches and admins can edit their own items" on public.armory_items;
create policy "Coaches and admins can edit their own items"
on public.armory_items for update to authenticated
using (
  coach_id = (select auth.uid())
  and (
    (select private.is_admin())
    or (
      (select private.has_role((select auth.uid()), 'coach'))
      and category = 'ebook'
      and kind in ('download', 'paid')
    )
  )
)
with check (
  coach_id = (select auth.uid())
  and (
    (select private.is_admin())
    or (
      (select private.has_role((select auth.uid()), 'coach'))
      and category = 'ebook'
      and kind in ('download', 'paid')
      and file_path is not null
      and file_name is not null
      and buy_url is null
    )
  )
);

drop policy "Owners and admins can remove items" on public.armory_items;
create policy "Owners and admins can remove items"
on public.armory_items for delete to authenticated
using (
  (select private.is_admin())
  or (
    coach_id = (select auth.uid())
    and (select private.has_role((select auth.uid()), 'coach'))
    and category = 'ebook'
    and kind in ('download', 'paid')
  )
);
