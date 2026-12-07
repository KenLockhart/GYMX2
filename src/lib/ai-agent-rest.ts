import { z } from "zod";
import {
  FOOD_CATEGORIES,
  GENERIC_FAILURE_MESSAGE,
  MAX_MCP_REQUEST_BYTES,
  PLAN_STATUSES,
  callConnector,
  isAllowedOrigin,
  readBearerApiKey,
  shapeRecipe,
  toolInputSchemas,
  type ConnectorError,
  type ConnectorFunction,
  type ConnectorRpc,
} from "@/lib/ai-agent-connector";

// GYMX2 REST API v1: a thin layer over the same database functions as the MCP tools,
// called with channel "rest". API keys only, JSON in and out, no CORS. No endpoint
// publishes, prices, assigns, sends or deletes. Member endpoints wait on the Phase 4
// privacy decision.

export type RestDeps = {
  rpc: ConnectorRpc;
  /** Browser origins allowed to call the API. Servers and local tools send no Origin header. */
  allowedOrigins: string[];
  allowLocalhostOrigins: boolean;
  /** GYMX2's own origin, used to build review links and Location headers. */
  siteOrigin?: string;
};

export type RestRoute =
  | "me"
  | "foods"
  | "food"
  | "food_requests"
  | "recipes"
  | "recipe"
  | "meal_plans"
  | "meal_plan"
  | "meal_plans_validate";

const ROUTE_METHODS: Record<RestRoute, string[]> = {
  me: ["GET"],
  foods: ["GET"],
  food: ["GET"],
  food_requests: ["POST"],
  recipes: ["GET", "POST"],
  recipe: ["GET"],
  meal_plans: ["GET", "POST"],
  meal_plan: ["GET", "PUT"],
  meal_plans_validate: ["POST"],
};

const BASE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
const UNAUTHORIZED_HEADERS = { "WWW-Authenticate": 'Bearer realm="GYMX2", error="invalid_token"' };

const ERROR_STATUS: Record<string, number> = {
  invalid_key: 401,
  connector_disabled: 403,
  pending_approval: 403,
  not_approved: 403,
  nutritionist_disabled: 403,
  origin_not_allowed: 403,
  not_found: 404,
  method_not_allowed: 405,
  save_failed: 409,
  payload_too_large: 413,
  invalid_plan: 422,
  invalid_recipe: 422,
  rate_limited: 429,
  server_error: 503,
};

/** HTTP status for a connector error code. Unknown codes are treated as bad input. */
export function restStatusForError(code: string): number {
  return ERROR_STATUS[code] ?? 400;
}

function json(status: number, body: unknown, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...extraHeaders } });
}

function errorResponse(error: ConnectorError & { details?: unknown }, extraHeaders: Record<string, string> = {}) {
  const status = restStatusForError(error.code);
  return json(status, { error }, status === 401 ? { ...UNAUTHORIZED_HEADERS, ...extraHeaders } : extraHeaders);
}

function inputError(message: string, issues?: z.core.$ZodIssue[]) {
  const details = issues?.slice(0, 20).map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
  return errorResponse({ code: "invalid_input", message, ...(details ? { details } : {}) });
}

async function readJsonBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_MCP_REQUEST_BYTES) {
    return { ok: false, response: errorResponse({ code: "payload_too_large", message: "Requests to GYMX2 can be at most 256 KB." }) };
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_MCP_REQUEST_BYTES) {
    return { ok: false, response: errorResponse({ code: "payload_too_large", message: "Requests to GYMX2 can be at most 256 KB." }) };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, response: inputError("Send a JSON request body.") };
  }
}

const uuid = z.uuid();
const optionalInt = (min: number, max: number, fallback: number) =>
  z.preprocess((value) => (value === undefined || value === null || value === "" ? undefined : Number(value)),
    z.number().int().min(min).max(max).default(fallback));

const foodsQuery = z.object({
  q: z.string().max(100).default(""),
  category: z.enum(FOOD_CATEGORIES).optional(),
  limit: optionalInt(1, 25, 10),
});

const recipesQuery = z.object({
  q: z.string().max(100).default(""),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  max_kcal_per_serving: z.preprocess((value) => (value === undefined || value === null || value === "" ? undefined : Number(value)),
    z.number().positive().max(10000).optional()),
  limit: optionalInt(1, 25, 10),
});

const plansQuery = z.object({
  status: z.enum(PLAN_STATUSES).optional(),
  limit: optionalInt(1, 25, 10),
});

const mealPlanBody = toolInputSchemas.validate_meal_plan.plan;
const createRecipeBody = z.object(toolInputSchemas.create_recipe).strict();
const requestFoodBody = z.object(toolInputSchemas.request_food).strict();

function queryObject(url: URL, keys: string[]) {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const value = url.searchParams.get(key);
    if (value !== null) out[key] = value;
  }
  return out;
}

const REVIEW_PATH = /^\/nutrition-meal-plans\/[0-9a-f-]{36}$/;

/** Calls one connector function on the REST channel and maps its envelope to HTTP. */
async function callRest(
  deps: RestDeps,
  apiKey: string,
  fn: ConnectorFunction,
  args: Record<string, unknown>,
  shape: (data: unknown) => Response = (data) => json(200, data),
): Promise<Response> {
  const result = await callConnector(deps.rpc, fn, { p_api_key: apiKey, p_channel: "rest", ...args });
  if (!result.ok) return errorResponse(result.error);
  try {
    return shape(result.data);
  } catch {
    return errorResponse({ code: "server_error", message: GENERIC_FAILURE_MESSAGE });
  }
}

const savedSchema = z.looseObject({
  saved: z.boolean().optional(),
  plan_id: z.string().optional(),
  recipe_id: z.string().optional(),
  review_path: z.string().optional(),
});

/** A save the database refused for validation reasons is a 422 that keeps every problem. */
function writeShape(deps: RestDeps, kind: "plan" | "recipe") {
  return (data: unknown) => {
    const parsed = savedSchema.parse(data);
    if (parsed.saved === false) {
      return errorResponse({
        code: kind === "plan" ? "invalid_plan" : "invalid_recipe",
        message: kind === "plan"
          ? "The plan was not saved. Fix the errors in details and try again."
          : "The recipe was not saved. Fix the errors in details and try again.",
        details: data,
      });
    }
    const headers: Record<string, string> = {};
    let body: Record<string, unknown> = parsed;
    if (kind === "plan" && parsed.plan_id && uuid.safeParse(parsed.plan_id).success) {
      headers.Location = `/api/v1/meal-plans/${parsed.plan_id}`;
      if (deps.siteOrigin && parsed.review_path && REVIEW_PATH.test(parsed.review_path)) {
        body = { ...parsed, review_url: `${deps.siteOrigin}${parsed.review_path}` };
      }
    }
    if (kind === "recipe" && parsed.recipe_id && uuid.safeParse(parsed.recipe_id).success) {
      headers.Location = `/api/v1/recipes/${parsed.recipe_id}`;
    }
    return json(201, body, headers);
  };
}

/** Handles one request to /api/v1/*. `id` is the dynamic segment for single-item routes. */
export async function handleRestRequest(
  request: Request,
  route: RestRoute,
  params: { id?: string },
  deps: RestDeps,
): Promise<Response> {
  if (!isAllowedOrigin(request.headers.get("origin"), deps)) {
    return errorResponse({ code: "origin_not_allowed", message: "This origin can't call the GYMX2 API." });
  }
  const allowed = ROUTE_METHODS[route];
  if (!allowed.includes(request.method)) {
    // No CORS preflight support: keys are for servers and local tools, not web pages.
    return errorResponse(
      { code: "method_not_allowed", message: `Use ${allowed.join(" or ")} for this GYMX2 endpoint.` },
      { Allow: allowed.join(", ") },
    );
  }
  const apiKey = readBearerApiKey(request.headers.get("authorization"));
  if (!apiKey) {
    return errorResponse({
      code: "invalid_key",
      message: "Send your GYMX2 API key as \"Authorization: Bearer gx2_live_...\". Create one on the AI Agents page in GYMX2.",
    });
  }
  if (params.id !== undefined && !uuid.safeParse(params.id).success) {
    return errorResponse({ code: "not_found", message: "Nothing with that ID is available to you." });
  }

  const url = new URL(request.url);
  switch (route) {
    case "me":
      return callRest(deps, apiKey, "ai_agent_whoami", {});

    case "foods": {
      const query = foodsQuery.safeParse(queryObject(url, ["q", "category", "limit"]));
      if (!query.success) return inputError("Use q (up to 100 characters), a catalog category and limit 1-25.", query.error.issues);
      return callRest(deps, apiKey, "ai_agent_search_foods", {
        p_query: query.data.q,
        p_category: query.data.category ?? null,
        p_limit: query.data.limit,
      });
    }

    case "food":
      return callRest(deps, apiKey, "ai_agent_get_food", { p_food_id: params.id });

    case "food_requests": {
      const body = await readJsonBody(request);
      if (!body.ok) return body.response;
      const parsed = requestFoodBody.safeParse(body.value);
      if (!parsed.success) return inputError("Send name, and optionally category, usda_fdc_id and reason.", parsed.error.issues);
      return callRest(deps, apiKey, "ai_agent_request_food", {
        p_name: parsed.data.name,
        p_category: parsed.data.category ?? null,
        p_usda_fdc_id: parsed.data.usda_fdc_id ?? null,
        p_reason: parsed.data.reason,
      }, (data) => json(201, data));
    }

    case "recipes": {
      if (request.method === "POST") {
        const body = await readJsonBody(request);
        if (!body.ok) return body.response;
        const parsed = createRecipeBody.safeParse(body.value);
        if (!parsed.success) return inputError("Send name, servings and ingredients [{food_id, grams}].", parsed.error.issues);
        return callRest(deps, apiKey, "ai_agent_create_recipe", {
          p_recipe: {
            name: parsed.data.name,
            servings: parsed.data.servings,
            ingredients: parsed.data.ingredients,
            steps: parsed.data.steps ?? [],
            prep_minutes: parsed.data.prep_minutes ?? null,
            cook_minutes: parsed.data.cook_minutes ?? null,
            tags: parsed.data.tags ?? [],
          },
        }, writeShape(deps, "recipe"));
      }
      const raw = queryObject(url, ["q", "max_kcal_per_serving", "limit"]);
      const tags = url.searchParams.getAll("tag").concat(
        (url.searchParams.get("tags") ?? "").split(",").map((tag) => tag.trim()).filter(Boolean),
      );
      const query = recipesQuery.safeParse({ ...raw, tags });
      if (!query.success) return inputError("Use q, tags, max_kcal_per_serving and limit 1-25.", query.error.issues);
      return callRest(deps, apiKey, "ai_agent_search_recipes", {
        p_query: query.data.q,
        p_tags: query.data.tags.length > 0 ? query.data.tags : null,
        p_limit: query.data.limit,
      }, (data) => {
        const parsed = z.object({ recipes: z.array(z.unknown()) }).parse(data);
        let recipes = parsed.recipes.map((recipe) => shapeRecipe(recipe, false));
        const maxKcal = query.data.max_kcal_per_serving;
        if (maxKcal !== undefined) {
          recipes = recipes.filter((recipe) => {
            const kcal = recipe.computed_macros.per_serving.kcal;
            return kcal !== null && kcal <= maxKcal;
          });
        }
        return json(200, { recipes });
      });
    }

    case "recipe":
      return callRest(deps, apiKey, "ai_agent_get_recipe", { p_recipe_id: params.id },
        (data) => json(200, shapeRecipe(data, true)));

    case "meal_plans": {
      if (request.method === "POST") {
        const body = await readJsonBody(request);
        if (!body.ok) return body.response;
        const parsed = mealPlanBody.safeParse(body.value);
        if (!parsed.success) return inputError("Send a meal plan as described in the OpenAPI file.", parsed.error.issues);
        return callRest(deps, apiKey, "ai_agent_create_meal_plan_draft", { p_plan: parsed.data },
          writeShape(deps, "plan"));
      }
      const query = plansQuery.safeParse(queryObject(url, ["status", "limit"]));
      if (!query.success) return inputError("Use status draft, in_review or published, and limit 1-25.", query.error.issues);
      return callRest(deps, apiKey, "ai_agent_list_my_meal_plans", {
        p_status: query.data.status ?? null,
        p_limit: query.data.limit,
      });
    }

    case "meal_plan": {
      if (request.method === "PUT") {
        const body = await readJsonBody(request);
        if (!body.ok) return body.response;
        const parsed = mealPlanBody.safeParse(body.value);
        if (!parsed.success) return inputError("Send a meal plan as described in the OpenAPI file.", parsed.error.issues);
        return callRest(deps, apiKey, "ai_agent_update_meal_plan_draft", { p_plan_id: params.id, p_plan: parsed.data },
          writeShape(deps, "plan"));
      }
      return callRest(deps, apiKey, "ai_agent_get_meal_plan", { p_plan_id: params.id });
    }

    case "meal_plans_validate": {
      const body = await readJsonBody(request);
      if (!body.ok) return body.response;
      const parsed = mealPlanBody.safeParse(body.value);
      if (!parsed.success) return inputError("Send a meal plan as described in the OpenAPI file.", parsed.error.issues);
      return callRest(deps, apiKey, "ai_agent_validate_meal_plan", { p_plan: parsed.data });
    }
  }
}
