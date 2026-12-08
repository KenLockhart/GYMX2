-- Phase 2 AI-agent connector: API-key principals and the five read-only tools.
-- OAuth stays deferred. No table grant is added for any client role.
--
-- Every connector call goes through a SECURITY DEFINER function owned by postgres:
-- the raw key is hashed here (so a stored hash can never be replayed as a credential),
-- and every call re-checks the global switch, Nutritionist approval, the
-- per-Nutritionist control row (a missing row means disabled), and key/connection
-- revocation. The connector principal never acquires ordinary user authority: it
-- can only run the functions below, which read on behalf of exactly one resolved user.

create function private.ai_agent_hash_api_key(p_api_key text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select encode(extensions.digest(convert_to(p_api_key, 'UTF8'), 'sha256'), 'hex');
$$;

-- Null means the user may use the connector right now. Otherwise a stable denial code.
create function private.ai_agent_access_denial(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_user_id is null then 'invalid_key'
    when not coalesce((
      select c.connector_enabled from public.ai_agent_connector_controls c where c.singleton
    ), false) then 'connector_disabled'
    when not private.has_professional_capability(p_user_id, 'nutrition_education') then
      case when exists (
        select 1 from public.coach_professional_capabilities c
        where c.coach_id = p_user_id
          and c.capability = 'nutrition_education'
          and c.status in ('requested', 'needs_info')
      ) then 'pending_approval' else 'not_approved' end
    -- A missing control row means disabled; only an explicit enabled row allows use.
    when not coalesce((
      select not n.ai_agent_disabled
      from public.ai_agent_nutritionist_controls n
      where n.user_id = p_user_id
    ), false) then 'nutritionist_disabled'
    else null
  end;
$$;

create function private.ai_agent_denial_message(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_code
    when 'invalid_key' then
      'This GYMX2 API key is missing, invalid or revoked. Create a new key on the AI Agents page in GYMX2.'
    when 'connector_disabled' then
      'The GYMX2 AI agent connector is turned off right now. Try again later.'
    when 'pending_approval' then
      'Your Nutritionist profile is pending approval. AI agents can connect once GYMX2 approves it.'
    when 'not_approved' then
      'Only approved GYMX2 Nutritionists can use the AI agent connector.'
    when 'nutritionist_disabled' then
      'AI agent access is turned off for your GYMX2 account. Contact GYMX2 support to turn it on.'
    when 'invalid_input' then
      'The request had an invalid value. Check the tool inputs and try again.'
    when 'not_found' then
      'Nothing with that ID is available to you.'
    else 'The request could not be completed.'
  end;
$$;

create function private.ai_agent_error(p_code text, p_message text default null)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'ok', false,
    'error', jsonb_build_object(
      'code', p_code,
      'message', coalesce(p_message, private.ai_agent_denial_message(p_code))
    )
  );
$$;

create function private.ai_agent_ok(p_data jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('ok', true, 'data', p_data);
$$;

-- Resolves a raw key to one principal. Only a fully allowed principal updates last_used_at.
create function private.ai_agent_resolve_api_key(p_api_key text)
returns table (user_id uuid, api_key_id uuid, connection_id uuid, denial text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  key_row record;
  denial_code text;
begin
  if p_api_key is null or p_api_key !~ '^gx2_live_[A-Za-z0-9]{32}$' then
    return query select null::uuid, null::uuid, null::uuid, 'invalid_key'::text;
    return;
  end if;

  select k.id, k.user_id, k.connection_id into key_row
  from public.ai_agent_api_keys k
  join public.ai_agent_connections c
    on c.id = k.connection_id and c.user_id = k.user_id and c.auth_type = 'api_key'
  where k.key_hash = private.ai_agent_hash_api_key(p_api_key)
    and k.revoked_at is null
    and c.revoked_at is null;
  if not found then
    return query select null::uuid, null::uuid, null::uuid, 'invalid_key'::text;
    return;
  end if;

  denial_code := private.ai_agent_access_denial(key_row.user_id);
  if denial_code is null then
    update public.ai_agent_api_keys set last_used_at = now() where id = key_row.id;
    update public.ai_agent_connections set last_used_at = now() where id = key_row.connection_id;
  end if;
  return query select key_row.user_id, key_row.id, key_row.connection_id,
    coalesce(denial_code, 'ok');
end;
$$;

create function private.ai_agent_write_audit(
  p_user_id uuid,
  p_connection_id uuid,
  p_api_key_id uuid,
  p_channel text,
  p_tool_name text,
  p_status text,
  p_args_summary jsonb default '{}'::jsonb,
  p_target_member_id uuid default null,
  p_target_plan_id uuid default null
)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.ai_agent_audit_log (
    user_id, connection_id, api_key_id, channel, tool_name,
    target_member_id, target_plan_id, status, args_summary
  ) values (
    p_user_id, p_connection_id, p_api_key_id, p_channel, p_tool_name,
    p_target_member_id, p_target_plan_id, p_status, coalesce(p_args_summary, '{}'::jsonb)
  );
$$;

-- Same eligibility the builder uses for authoring (private.whole_food_is_eligible_for_authoring),
-- applied to a resolved principal instead of auth.uid(): approved, single-ingredient
-- catalog foods with reviewed allergens, or the Nutritionist's own private/pending foods
-- with current facts. An own food already published to the catalog is hidden in favour
-- of the public copy.
create function private.ai_agent_food_is_usable(p_food public.nutrition_foods, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_food.is_single_ingredient_confirmed
    and p_food.catalog_facts_revision = p_food.catalog_revision
    and (
      (p_food.owner_id is null and p_food.catalog_status = 'approved'
        and p_food.allergen_review_status = 'reviewed')
      or
      (p_food.owner_id = p_user_id and p_food.catalog_source = 'nutritionist'
        and p_food.catalog_status in ('private', 'pending')
        and not exists (
          select 1 from public.nutrition_foods published
          where published.owner_id is null and published.catalog_source = 'nutritionist'
            and published.catalog_status = 'approved'
            and published.catalog_source_food_id = p_food.id
            and published.catalog_source_revision = p_food.catalog_revision
        ))
    );
$$;

create function private.ai_agent_food_summary(p_food public.nutrition_foods)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'food_id', p_food.id,
    'name', p_food.name,
    'category', p_food.category,
    'subcategory', p_food.subcategory,
    'allergen_tags', to_jsonb(p_food.allergens),
    'allergen_review_status', p_food.allergen_review_status,
    'private', p_food.owner_id is not null,
    'status', p_food.catalog_status,
    'per_100g', jsonb_build_object(
      'kcal', p_food.nutrients_per_100g -> 'energy_kcal',
      'protein_g', p_food.nutrients_per_100g -> 'protein_g',
      'carbs_g', p_food.nutrients_per_100g -> 'carbohydrate_g',
      'fat_g', p_food.nutrients_per_100g -> 'fat_g',
      'fiber_g', p_food.nutrients_per_100g -> 'fiber_g'
    ),
    'portions_grams', p_food.portions_grams
  );
$$;

-- Shared front door for every tool: validates the channel, resolves the key and audits
-- denials of resolved users. Unresolved keys are not audited (there is no actor), so an
-- anonymous caller cannot make the database write audit rows.
create function private.ai_agent_begin_call(p_api_key text, p_channel text, p_tool_name text)
returns table (user_id uuid, api_key_id uuid, connection_id uuid, failure jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  principal record;
begin
  if p_channel is null or p_channel not in ('mcp', 'rest') then
    return query select null::uuid, null::uuid, null::uuid, private.ai_agent_error('invalid_input');
    return;
  end if;
  select * into principal from private.ai_agent_resolve_api_key(p_api_key);
  if principal.denial <> 'ok' then
    if principal.user_id is not null then
      perform private.ai_agent_write_audit(principal.user_id, principal.connection_id,
        principal.api_key_id, p_channel, p_tool_name, 'denied');
    end if;
    return query select principal.user_id, principal.api_key_id, principal.connection_id,
      private.ai_agent_error(principal.denial);
    return;
  end if;
  return query select principal.user_id, principal.api_key_id, principal.connection_id, null::jsonb;
end;
$$;

-- Per-request gate for the MCP endpoint (initialize, tools/list). Not audited: no tool runs.
create function public.ai_agent_check_access(p_api_key text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  principal record;
begin
  select * into principal from private.ai_agent_resolve_api_key(p_api_key);
  if principal.denial <> 'ok' then
    return private.ai_agent_error(principal.denial);
  end if;
  return private.ai_agent_ok(jsonb_build_object('user_id', principal.user_id));
end;
$$;

create function public.ai_agent_whoami(p_api_key text, p_channel text default 'mcp')
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  result jsonb;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'whoami');
  if ctx.failure is not null then return ctx.failure; end if;

  select jsonb_build_object(
    'name', p.display_name,
    'approval_status', 'approved',
    'credentials', coalesce((
      select jsonb_agg(jsonb_build_object(
        'classification', c.classification,
        'jurisdiction', c.jurisdiction_country || '-' || c.jurisdiction_region
      ) order by c.classification, c.jurisdiction_region)
      from public.coach_professional_capabilities c
      where c.coach_id = p.id and c.capability = 'nutrition_education' and c.status = 'approved'
    ), '[]'::jsonb),
    'unit_preference', 'grams'
  ) into result
  from public.profiles p
  where p.id = ctx.user_id;

  perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'whoami', 'ok');
  return private.ai_agent_ok(result);
end;
$$;

create function public.ai_agent_search_foods(
  p_api_key text,
  p_channel text default 'mcp',
  p_query text default '',
  p_category text default null,
  p_limit integer default 10
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  query_text text := left(btrim(coalesce(p_query, '')), 100);
  rows jsonb;
  row_count integer;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'search_foods');
  if ctx.failure is not null then return ctx.failure; end if;

  if p_limit is null or p_limit not between 1 and 25
     or (p_category is not null and p_category not in ('meat', 'poultry', 'seafood', 'produce',
       'dairy_eggs', 'whole_grains', 'legumes', 'nuts_seeds', 'spices_herbs', 'oils_fats', 'other')) then
    perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
      p_channel, 'search_foods', 'error', jsonb_build_object('query_length', char_length(query_text)));
    return private.ai_agent_error('invalid_input',
      'Use limit 1-25 and one of these categories: meat, poultry, seafood, produce, dairy_eggs, '
      || 'whole_grains, legumes, nuts_seeds, spices_herbs, oils_fats, other.');
  end if;

  select coalesce(jsonb_agg(private.ai_agent_food_summary(f) order by f.name, f.id), '[]'::jsonb),
    count(*)::integer
  into rows, row_count
  from public.nutrition_foods f
  join (
    select candidate.id from public.nutrition_foods candidate
    where private.ai_agent_food_is_usable(candidate, ctx.user_id)
      and (p_category is null or candidate.category = p_category)
      and (query_text = '' or candidate.name ilike '%' || replace(replace(replace(query_text,
        '\', '\\'), '%', '\%'), '_', '\_') || '%')
    order by candidate.name, candidate.id
    limit p_limit
  ) picked on picked.id = f.id;

  perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'search_foods', 'ok', jsonb_build_object(
      'query_length', char_length(query_text), 'limit', p_limit, 'result_count', row_count));
  return private.ai_agent_ok(jsonb_build_object('foods', rows));
end;
$$;

create function public.ai_agent_get_food(p_api_key text, p_channel text, p_food_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  food public.nutrition_foods;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'get_food');
  if ctx.failure is not null then return ctx.failure; end if;

  select f.* into food from public.nutrition_foods f
  where f.id = p_food_id and private.ai_agent_food_is_usable(f, ctx.user_id);
  if not found then
    perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
      p_channel, 'get_food', 'error');
    return private.ai_agent_error('not_found',
      'No food with that food_id is available to you. Never invent a food_id: use only IDs returned by search_foods.');
  end if;

  perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'get_food', 'ok', jsonb_build_object('result_count', 1));
  return private.ai_agent_ok(private.ai_agent_food_summary(food) || jsonb_build_object(
    'nutrients_per_100g', food.nutrients_per_100g,
    'full_nutrients', food.full_nutrients,
    'usda_fdc_id', food.fdc_id
  ));
end;
$$;

create function private.ai_agent_recipe_payload(p_recipe public.nutrition_recipes, p_with_details boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'recipe_id', p_recipe.id,
    'title', p_recipe.title,
    'servings', p_recipe.servings,
    'prep_minutes', p_recipe.prep_minutes,
    'cook_minutes', p_recipe.cook_minutes,
    'tags', to_jsonb(p_recipe.dietary_tags),
    'ingredients', coalesce((
      select jsonb_agg(jsonb_build_object(
        'food_id', i.food_id,
        'food_name', i.food_name_snapshot,
        'amount', i.amount,
        'unit', i.amount_unit,
        'basis_kind', i.basis_kind_snapshot,
        'basis_amount', i.basis_amount_snapshot,
        'basis_unit', i.basis_unit_snapshot,
        'serving_mass_g', i.serving_mass_g_snapshot,
        'serving_volume_ml', i.serving_volume_ml_snapshot,
        'nutrients', i.nutrients_snapshot
      ) order by i.created_at, i.id)
      from public.nutrition_recipe_ingredients i
      where i.recipe_id = p_recipe.id and i.owner_id = p_recipe.owner_id
    ), '[]'::jsonb)
  ) || case when p_with_details then jsonb_build_object(
    'description', p_recipe.description,
    'instructions', p_recipe.instructions,
    'allergen_statement', p_recipe.allergen_statement
  ) else '{}'::jsonb end;
$$;

-- Recipes are owner-only in GYMX2 today, so the "library" is the Nutritionist's own recipes.
create function public.ai_agent_search_recipes(
  p_api_key text,
  p_channel text default 'mcp',
  p_query text default '',
  p_tags text[] default null,
  p_limit integer default 10
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  query_text text := left(btrim(coalesce(p_query, '')), 100);
  rows jsonb;
  row_count integer;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'search_recipes');
  if ctx.failure is not null then return ctx.failure; end if;

  if p_limit is null or p_limit not between 1 and 25
     or coalesce(cardinality(p_tags), 0) > 20 then
    perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
      p_channel, 'search_recipes', 'error', jsonb_build_object('query_length', char_length(query_text)));
    return private.ai_agent_error('invalid_input', 'Use limit 1-25 and at most 20 tags.');
  end if;

  select coalesce(jsonb_agg(private.ai_agent_recipe_payload(r, false) order by r.title, r.id), '[]'::jsonb),
    count(*)::integer
  into rows, row_count
  from public.nutrition_recipes r
  join (
    select candidate.id from public.nutrition_recipes candidate
    where candidate.owner_id = ctx.user_id
      and (query_text = '' or candidate.title ilike '%' || replace(replace(replace(query_text,
        '\', '\\'), '%', '\%'), '_', '\_') || '%')
      and (p_tags is null or candidate.dietary_tags @> p_tags)
    order by candidate.title, candidate.id
    limit p_limit
  ) picked on picked.id = r.id;

  perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'search_recipes', 'ok', jsonb_build_object(
      'query_length', char_length(query_text), 'limit', p_limit, 'result_count', row_count));
  return private.ai_agent_ok(jsonb_build_object('recipes', rows));
end;
$$;

create function public.ai_agent_get_recipe(p_api_key text, p_channel text, p_recipe_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ctx record;
  recipe public.nutrition_recipes;
begin
  select * into ctx from private.ai_agent_begin_call(p_api_key, p_channel, 'get_recipe');
  if ctx.failure is not null then return ctx.failure; end if;

  select r.* into recipe from public.nutrition_recipes r
  where r.id = p_recipe_id and r.owner_id = ctx.user_id;
  if not found then
    perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
      p_channel, 'get_recipe', 'error');
    return private.ai_agent_error('not_found',
      'No recipe with that recipe_id is available to you. Use search_recipes to find valid IDs.');
  end if;

  perform private.ai_agent_write_audit(ctx.user_id, ctx.connection_id, ctx.api_key_id,
    p_channel, 'get_recipe', 'ok', jsonb_build_object('result_count', 1));
  return private.ai_agent_ok(private.ai_agent_recipe_payload(recipe, true));
end;
$$;

-- Key management for the signed-in Nutritionist. The raw key is returned once and never stored.
create function private.ai_agent_generate_api_key()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  random_bytes bytea;
  byte_value integer;
  body text := '';
begin
  -- Rejection sampling keeps every character uniform: 32 base62 characters is about 190 bits.
  while char_length(body) < 32 loop
    random_bytes := extensions.gen_random_bytes(64);
    for i in 0..63 loop
      exit when char_length(body) = 32;
      byte_value := get_byte(random_bytes, i);
      if byte_value < 248 then
        body := body || substr(alphabet, (byte_value % 62) + 1, 1);
      end if;
    end loop;
  end loop;
  return 'gx2_live_' || body;
end;
$$;

create function public.create_my_ai_agent_api_key(p_name text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  key_name text := btrim(coalesce(p_name, ''));
  denial_code text;
  raw_key text;
  new_connection_id uuid := gen_random_uuid();
  new_key_id uuid := gen_random_uuid();
  created timestamptz := now();
begin
  denial_code := private.ai_agent_access_denial(caller);
  if denial_code is not null then
    raise exception '%', private.ai_agent_denial_message(denial_code) using errcode = '42501';
  end if;
  if char_length(key_name) not between 1 and 80 then
    raise exception 'Name the key with 1 to 80 characters' using errcode = '22023';
  end if;
  -- Serialize key creation per user so the active-key cap holds under concurrency.
  perform pg_advisory_xact_lock(hashtextextended('ai_agent_api_keys:' || caller::text, 0));
  if (select count(*) from public.ai_agent_api_keys k
      where k.user_id = caller and k.revoked_at is null) >= 10 then
    raise exception 'You already have 10 active API keys. Revoke one before creating another'
      using errcode = '54000';
  end if;

  raw_key := private.ai_agent_generate_api_key();
  insert into public.ai_agent_connections (id, user_id, client_id, client_name, auth_type, created_at)
  values (new_connection_id, caller, 'api_key:' || new_key_id::text, key_name, 'api_key', created);
  insert into public.ai_agent_api_keys (id, user_id, connection_id, name, key_hash, last_four, created_at)
  values (new_key_id, caller, new_connection_id, key_name,
    private.ai_agent_hash_api_key(raw_key), right(raw_key, 4), created);

  return jsonb_build_object(
    'api_key_id', new_key_id,
    'api_key', raw_key,
    'name', key_name,
    'last_four', right(raw_key, 4),
    'created_at', created
  );
end;
$$;

create function public.list_my_ai_agent_api_keys()
returns table (
  api_key_id uuid,
  name text,
  last_four text,
  created_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select k.id, k.name, k.last_four, k.created_at, k.last_used_at, k.revoked_at
  from public.ai_agent_api_keys k
  where k.user_id = (select auth.uid())
  order by k.created_at desc, k.id;
$$;

-- Revoking always works for the owner, even when access is otherwise turned off.
create function public.revoke_my_ai_agent_api_key(p_api_key_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  target record;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  update public.ai_agent_api_keys k set revoked_at = coalesce(k.revoked_at, now())
  where k.id = p_api_key_id and k.user_id = caller
  returning k.connection_id into target;
  if not found then return false; end if;
  update public.ai_agent_connections c set revoked_at = coalesce(c.revoked_at, now())
  where c.id = target.connection_id and c.user_id = caller;
  return true;
end;
$$;

-- Admin switches. Admin UI comes in a later phase.
create function public.admin_set_ai_agent_connector_enabled(p_enabled boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'Choose on or off' using errcode = '22023';
  end if;
  update public.ai_agent_connector_controls
  set connector_enabled = p_enabled, updated_at = now()
  where singleton;
  return p_enabled;
end;
$$;

create function public.admin_set_ai_agent_nutritionist_access(p_user_id uuid, p_enabled boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_user_id is null or p_enabled is null
     or not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'Choose an existing account and on or off' using errcode = '22023';
  end if;
  insert into public.ai_agent_nutritionist_controls (user_id, ai_agent_disabled)
  values (p_user_id, not p_enabled)
  on conflict (user_id) do update
    set ai_agent_disabled = excluded.ai_agent_disabled, updated_at = now();
  return p_enabled;
end;
$$;

revoke all on function
  private.ai_agent_hash_api_key(text),
  private.ai_agent_access_denial(uuid),
  private.ai_agent_denial_message(text),
  private.ai_agent_error(text, text),
  private.ai_agent_ok(jsonb),
  private.ai_agent_resolve_api_key(text),
  private.ai_agent_write_audit(uuid, uuid, uuid, text, text, text, jsonb, uuid, uuid),
  private.ai_agent_food_is_usable(public.nutrition_foods, uuid),
  private.ai_agent_food_summary(public.nutrition_foods),
  private.ai_agent_begin_call(text, text, text),
  private.ai_agent_recipe_payload(public.nutrition_recipes, boolean),
  private.ai_agent_generate_api_key()
from public, anon, authenticated, service_role;

revoke all on function
  public.ai_agent_check_access(text),
  public.ai_agent_whoami(text, text),
  public.ai_agent_search_foods(text, text, text, text, integer),
  public.ai_agent_get_food(text, text, uuid),
  public.ai_agent_search_recipes(text, text, text, text[], integer),
  public.ai_agent_get_recipe(text, text, uuid),
  public.create_my_ai_agent_api_key(text),
  public.list_my_ai_agent_api_keys(),
  public.revoke_my_ai_agent_api_key(uuid),
  public.admin_set_ai_agent_connector_enabled(boolean),
  public.admin_set_ai_agent_nutritionist_access(uuid, boolean)
from public, anon, authenticated, service_role;

-- Connector tools take the API key as their only credential and run as the anon role.
grant execute on function
  public.ai_agent_check_access(text),
  public.ai_agent_whoami(text, text),
  public.ai_agent_search_foods(text, text, text, text, integer),
  public.ai_agent_get_food(text, text, uuid),
  public.ai_agent_search_recipes(text, text, text, text[], integer),
  public.ai_agent_get_recipe(text, text, uuid)
to anon;

grant execute on function
  public.create_my_ai_agent_api_key(text),
  public.list_my_ai_agent_api_keys(),
  public.revoke_my_ai_agent_api_key(uuid),
  public.admin_set_ai_agent_connector_enabled(boolean),
  public.admin_set_ai_agent_nutritionist_access(uuid, boolean)
to authenticated;
