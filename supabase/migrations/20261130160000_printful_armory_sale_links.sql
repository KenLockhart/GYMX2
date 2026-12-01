-- Expose only the local Armory/product UUIDs needed to link approved public
-- previews to their exact Printful apparel catalog product.
create function public.list_printful_armory_sale_links()
returns table (item_id uuid, product_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select managed.item_id, catalog.product_id
  from public.list_printful_apparel_catalog() as catalog
  join private.printful_managed_items as managed
    on managed.product_id = catalog.product_id
  join public.public_armory_catalog as item
    on item.id = managed.item_id and item.kind = 'preview'
$$;
revoke all on function public.list_printful_armory_sale_links() from public;
grant execute on function public.list_printful_armory_sale_links() to anon, authenticated, service_role;
