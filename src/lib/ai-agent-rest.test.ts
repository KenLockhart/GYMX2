import { describe, expect, it, vi } from "vitest";
import type { ConnectorRpc } from "@/lib/ai-agent-connector";
import { buildOpenApiDocument } from "@/lib/ai-agent-openapi";
import { handleRestRequest, restStatusForError, type RestDeps, type RestRoute } from "@/lib/ai-agent-rest";

const KEY = "gx2_live_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef";
const FOOD_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const RECIPE_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const PLAN_ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const OTHER_PLAN_ID = "9b2d6f0e-1c3a-4e5b-8d7f-0a1b2c3d4e5f";
const BASE = "https://gymx2.test/api/v1";

const plan = {
  title: "One-day plan",
  duration_days: 1,
  days: [{ day: 1, meals: [{ slot: "lunch", items: [{ food_id: FOOD_ID, grams: 200, energy_kcal: 9999 }] }] }],
};

type Call = { fn: string; args: Record<string, unknown> };

function fakeDeps(responses: Record<string, unknown | ((args: Record<string, unknown>) => unknown)>, extra: Partial<RestDeps> = {}) {
  const calls: Call[] = [];
  const rpc: ConnectorRpc = async (fn, args) => {
    calls.push({ fn, args });
    const response = responses[fn];
    if (response === undefined) throw new Error(`unexpected ${fn}`);
    return typeof response === "function" ? (response as (a: Record<string, unknown>) => unknown)(args) : response;
  };
  const deps: RestDeps = { rpc, allowedOrigins: ["https://gymx2.test"], allowLocalhostOrigins: false, ...extra };
  return { deps, calls };
}

function req(path: string, init: RequestInit & { key?: string | null } = {}) {
  const { key = KEY, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (key) headers.set("authorization", `Bearer ${key}`);
  if (rest.body !== undefined) headers.set("content-type", "application/json");
  return new Request(`${BASE}${path}`, { ...rest, headers });
}

const PROGRAM_ID = "5d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const program = {
  title: "Four-week strength",
  suggested_audience: "my_members",
  suggested_pricing_mode: "monthly",
  suggested_price_usd: 29,
  days: [{ day: 1, title: "Start", instructions: "Three rounds of squats.", pillar: "body" }],
};

const ID_ROUTES: RestRoute[] = ["food", "recipe", "meal_plan", "program", "program_draft"];
const idFor = (route: RestRoute, path: string) => (ID_ROUTES.includes(route) ? { id: path.split("/")[2] } : {});

const ok = (data: unknown) => ({ ok: true, data });
const fail = (code: string, message = "No.") => ({ ok: false, error: { code, message } });

describe("restStatusForError", () => {
  it("maps connector codes to HTTP statuses", () => {
    expect(restStatusForError("invalid_key")).toBe(401);
    expect(restStatusForError("connector_disabled")).toBe(403);
    expect(restStatusForError("pending_approval")).toBe(403);
    expect(restStatusForError("nutritionist_disabled")).toBe(403);
    expect(restStatusForError("not_found")).toBe(404);
    expect(restStatusForError("save_failed")).toBe(409);
    expect(restStatusForError("rate_limited")).toBe(429);
    expect(restStatusForError("server_error")).toBe(503);
    expect(restStatusForError("member_data_unavailable")).toBe(400);
    expect(restStatusForError("food_not_supported")).toBe(400);
  });
});

describe("REST authentication", () => {
  it("rejects a missing or malformed key with 401 before calling the database", async () => {
    const { deps, calls } = fakeDeps({});
    for (const key of [null, "not-a-key", "gx2_live_short"]) {
      const response = await handleRestRequest(req("/me", { key }), "me", {}, deps);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain("Bearer");
      expect((await response.json()).error.code).toBe("invalid_key");
    }
    const basic = await handleRestRequest(req("/me", { key: null, headers: { authorization: `Basic ${KEY}` } }), "me", {}, deps);
    expect(basic.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("rejects a revoked key on the very next request", async () => {
    let revoked = false;
    const { deps, calls } = fakeDeps({
      ai_agent_whoami: () => (revoked ? fail("invalid_key", "This API key is not valid.") : ok({ display_name: "Dana" })),
    });
    const first = await handleRestRequest(req("/me"), "me", {}, deps);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ display_name: "Dana" });

    revoked = true; // the Nutritionist revokes the key in GYMX2
    const second = await handleRestRequest(req("/me"), "me", {}, deps);
    expect(second.status).toBe(401);
    expect(second.headers.get("www-authenticate")).toContain("Bearer");
    expect((await second.json()).error.code).toBe("invalid_key");
    // Nothing is cached: each request re-checks the key in the database.
    expect(calls).toHaveLength(2);
  });

  it("passes switch and approval denials through as 403", async () => {
    for (const code of ["connector_disabled", "pending_approval", "not_approved", "nutritionist_disabled"]) {
      const { deps } = fakeDeps({ ai_agent_search_foods: fail(code) });
      const response = await handleRestRequest(req("/foods?q=oats"), "foods", {}, deps);
      expect(response.status).toBe(403);
      expect((await response.json()).error.code).toBe(code);
    }
  });

  it("refuses browser origins that aren't GYMX2's own", async () => {
    const { deps, calls } = fakeDeps({ ai_agent_whoami: ok({}) });
    const response = await handleRestRequest(req("/me", { headers: { origin: "https://evil.example" } }), "me", {}, deps);
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("origin_not_allowed");
    expect(calls).toHaveLength(0);
  });

  it("returns 503 with a generic message when the database call throws", async () => {
    const deps: RestDeps = {
      rpc: async () => {
        throw new Error("relation secret_table does not exist");
      },
      allowedOrigins: [],
      allowLocalhostOrigins: false,
    };
    const response = await handleRestRequest(req("/me"), "me", {}, deps);
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("secret_table");
  });
});

describe("REST channel and arguments", () => {
  it("calls the same database functions as MCP with channel rest", async () => {
    const { deps, calls } = fakeDeps({
      ai_agent_whoami: ok({}),
      ai_agent_search_foods: ok({ foods: [] }),
      ai_agent_get_food: ok({ food_id: FOOD_ID }),
      ai_agent_list_my_meal_plans: ok({ plans: [] }),
      ai_agent_get_meal_plan: ok({ plan_id: PLAN_ID }),
      ai_agent_validate_meal_plan: ok({ valid: true, errors: [], warnings: [] }),
    });
    await handleRestRequest(req("/me"), "me", {}, deps);
    await handleRestRequest(req("/foods?q=oats&category=whole_grains&limit=5"), "foods", {}, deps);
    await handleRestRequest(req(`/foods/${FOOD_ID}`), "food", { id: FOOD_ID }, deps);
    await handleRestRequest(req("/meal-plans?status=draft&limit=3"), "meal_plans", {}, deps);
    await handleRestRequest(req(`/meal-plans/${PLAN_ID}`), "meal_plan", { id: PLAN_ID }, deps);
    await handleRestRequest(req("/meal-plans/validate", { method: "POST", body: JSON.stringify(plan) }), "meal_plans_validate", {}, deps);

    expect(calls.every((call) => call.args.p_channel === "rest" && call.args.p_api_key === KEY)).toBe(true);
    expect(calls.map((call) => call.fn)).toEqual([
      "ai_agent_whoami",
      "ai_agent_search_foods",
      "ai_agent_get_food",
      "ai_agent_list_my_meal_plans",
      "ai_agent_get_meal_plan",
      "ai_agent_validate_meal_plan",
    ]);
    expect(calls[1].args).toMatchObject({ p_query: "oats", p_category: "whole_grains", p_limit: 5 });
    expect(calls[2].args).toMatchObject({ p_food_id: FOOD_ID });
    expect(calls[3].args).toMatchObject({ p_status: "draft", p_limit: 3 });
    // The plan goes to the database unchanged, extra fields included: GYMX2 ignores sent macros.
    expect(calls[5].args.p_plan).toEqual(plan);
  });

  it("rejects bad query values with 400 and no database call", async () => {
    const { deps, calls } = fakeDeps({});
    for (const [path, route] of [
      ["/foods?limit=500", "foods"],
      ["/foods?category=candy", "foods"],
      ["/meal-plans?status=published_live", "meal_plans"],
      ["/recipes?max_kcal_per_serving=-1", "recipes"],
    ] as const) {
      const response = await handleRestRequest(req(path), route, {}, deps);
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe("invalid_input");
    }
    expect(calls).toHaveLength(0);
  });

  it("filters recipe search by calories per serving and shapes recipes", async () => {
    const recipe = (id: string, kcal: number) => ({
      recipe_id: id,
      title: "Bowl",
      servings: 1,
      prep_minutes: null,
      cook_minutes: null,
      tags: [],
      ingredients: [{
        food_id: FOOD_ID, food_name: "Rice", amount: 100, unit: "g", basis_kind: "per_100g", basis_amount: 100,
        basis_unit: "g", serving_mass_g: null, serving_volume_ml: null,
        nutrients: { energy_kcal: kcal, protein_g: 1, carbohydrate_g: 1, fiber_g: 0, sugar_g: 0, fat_g: 1, saturated_fat_g: 0, sodium_mg: 1 },
      }],
    });
    const { deps, calls } = fakeDeps({ ai_agent_search_recipes: ok({ recipes: [recipe(RECIPE_ID, 300), recipe(PLAN_ID, 900)] }) });
    const response = await handleRestRequest(req("/recipes?tags=vegan,%20high-protein&tag=gluten-free&max_kcal_per_serving=500"), "recipes", {}, deps);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.recipes.map((r: { recipe_id: string }) => r.recipe_id)).toEqual([RECIPE_ID]);
    expect(body.recipes[0].computed_macros.per_serving.kcal).toBe(300);
    expect(calls[0].args.p_tags).toEqual(["gluten-free", "vegan", "high-protein"]);
  });
});

describe("Other Nutritionists' records", () => {
  it("answers 404 when the database says an ID isn't the caller's", async () => {
    const { deps } = fakeDeps({
      ai_agent_get_meal_plan: fail("not_found", "No meal plan with that plan_id is available to you."),
      ai_agent_get_recipe: fail("not_found", "No recipe with that recipe_id is available to you."),
      ai_agent_get_food: fail("not_found", "No food with that food_id is available to you."),
      ai_agent_update_meal_plan_draft: fail("not_found", "No meal plan with that plan_id is available to you."),
    });
    const cases: [string, RestRoute, RequestInit][] = [
      [`/meal-plans/${OTHER_PLAN_ID}`, "meal_plan", {}],
      [`/recipes/${OTHER_PLAN_ID}`, "recipe", {}],
      [`/foods/${OTHER_PLAN_ID}`, "food", {}],
      [`/meal-plans/${OTHER_PLAN_ID}`, "meal_plan", { method: "PUT", body: JSON.stringify(plan) }],
    ];
    for (const [path, route, init] of cases) {
      const response = await handleRestRequest(req(path, init), route, { id: OTHER_PLAN_ID }, deps);
      expect(response.status).toBe(404);
      const body = await response.json();
      expect(body.error.code).toBe("not_found");
      expect(Object.keys(body)).toEqual(["error"]);
    }
  });

  it("uses a recipe_id from another Nutritionist only as input to the database check", async () => {
    const rejected = {
      saved: false,
      valid: false,
      errors: [{ path: "days[0].meals[0].recipe_id", code: "unknown_recipe", message: "Use one of your recipes." }],
      warnings: [],
    };
    const { deps, calls } = fakeDeps({ ai_agent_create_meal_plan_draft: ok(rejected) });
    const borrowed = { ...plan, days: [{ day: 1, meals: [{ slot: "lunch", recipe_id: OTHER_PLAN_ID }] }] };
    const response = await handleRestRequest(req("/meal-plans", { method: "POST", body: JSON.stringify(borrowed) }), "meal_plans", {}, deps);
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error.code).toBe("invalid_plan");
    expect(body.error.details).toEqual(rejected);
    expect(response.headers.get("location")).toBeNull();
    expect(calls[0].args.p_plan).toEqual(borrowed);
  });

  it("answers 404 for an ID that isn't a UUID without calling the database", async () => {
    const { deps, calls } = fakeDeps({});
    const response = await handleRestRequest(req("/meal-plans/1%20or%201=1"), "meal_plan", { id: "1 or 1=1" }, deps);
    expect(response.status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});

describe("REST writes", () => {
  it("saves a plan draft with 201, a Location header and a review link", async () => {
    const saved = {
      saved: true,
      plan_id: PLAN_ID,
      parent_plan_id: null,
      version: 1,
      revision: 1,
      status: "draft",
      review_path: `/nutrition-meal-plans/${PLAN_ID}`,
      warnings: [],
      totals: {},
    };
    const { deps, calls } = fakeDeps({ ai_agent_create_meal_plan_draft: ok(saved) }, { siteOrigin: "https://gymx2.test" });
    const response = await handleRestRequest(req("/meal-plans", { method: "POST", body: JSON.stringify(plan) }), "meal_plans", {}, deps);
    expect(response.status).toBe(201);
    expect(response.headers.get("location")).toBe(`/api/v1/meal-plans/${PLAN_ID}`);
    const body = await response.json();
    expect(body.status).toBe("draft");
    expect(body.review_url).toBe(`https://gymx2.test/nutrition-meal-plans/${PLAN_ID}`);
    expect(calls[0]).toEqual({ fn: "ai_agent_create_meal_plan_draft", args: { p_api_key: KEY, p_channel: "rest", p_plan: plan } });
  });

  it("saves a new draft version on PUT and never edits the plan in the path", async () => {
    const saved = { saved: true, plan_id: OTHER_PLAN_ID, parent_plan_id: PLAN_ID, version: 2, status: "draft" };
    const { deps, calls } = fakeDeps({ ai_agent_update_meal_plan_draft: ok(saved) });
    const response = await handleRestRequest(req(`/meal-plans/${PLAN_ID}`, { method: "PUT", body: JSON.stringify(plan) }), "meal_plan", { id: PLAN_ID }, deps);
    expect(response.status).toBe(201);
    expect(response.headers.get("location")).toBe(`/api/v1/meal-plans/${OTHER_PLAN_ID}`);
    expect(calls[0].args).toEqual({ p_api_key: KEY, p_channel: "rest", p_plan_id: PLAN_ID, p_plan: plan });
  });

  it("saves a program draft with 201, a Location header and a review link, and 422 when it can't", async () => {
    const { deps, calls } = fakeDeps({
      ai_agent_create_program_draft: (args: Record<string, unknown>) =>
        (args.p_program as { title: string }).title === program.title
          ? ok({ saved: true, draft_id: PROGRAM_ID, version: 1, review_path: `/ai-agents/program-drafts/${PROGRAM_ID}`, warnings: [] })
          : ok({ saved: false, errors: [{ path: "days[0].pillar", code: "invalid_pillar", message: "x" }] }),
    }, { siteOrigin: "https://gymx2.test" });
    const saved = await handleRestRequest(req("/program-drafts", { method: "POST", body: JSON.stringify(program) }), "program_drafts", {}, deps);
    expect(saved.status).toBe(201);
    expect(saved.headers.get("location")).toBe(`/api/v1/program-drafts/${PROGRAM_ID}`);
    expect((await saved.json()).review_url).toBe(`https://gymx2.test/ai-agents/program-drafts/${PROGRAM_ID}`);
    expect(calls[0]).toEqual({ fn: "ai_agent_create_program_draft", args: { p_api_key: KEY, p_channel: "rest", p_program: program } });

    const rejected = await handleRestRequest(
      req("/program-drafts", { method: "POST", body: JSON.stringify({ ...program, title: "Other" }) }), "program_drafts", {}, deps);
    expect(rejected.status).toBe(422);
    expect((await rejected.json()).error.code).toBe("invalid_program");
    expect(rejected.headers.get("location")).toBeNull();
  });

  it("saves a new program draft version on PUT and refuses a program with no days before calling the database", async () => {
    const { deps, calls } = fakeDeps({
      ai_agent_update_program_draft: ok({ saved: true, draft_id: OTHER_PLAN_ID, version: 2, warnings: [] }),
    });
    const response = await handleRestRequest(
      req(`/program-drafts/${PROGRAM_ID}`, { method: "PUT", body: JSON.stringify(program) }), "program_draft", { id: PROGRAM_ID }, deps);
    expect(response.status).toBe(201);
    expect(response.headers.get("location")).toBe(`/api/v1/program-drafts/${OTHER_PLAN_ID}`);
    expect(calls[0].args).toEqual({ p_api_key: KEY, p_channel: "rest", p_draft_id: PROGRAM_ID, p_program: program });

    const noDays = await handleRestRequest(
      req("/program-drafts", { method: "POST", body: JSON.stringify({ title: "x" }) }), "program_drafts", {}, deps);
    expect(noDays.status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it("saves a private recipe and returns 422 with every problem when it can't", async () => {
    const recipeBody = { name: "Oat bowl", servings: 2, ingredients: [{ food_id: FOOD_ID, grams: 80 }] };
    const { deps, calls } = fakeDeps({
      ai_agent_create_recipe: (args: Record<string, unknown>) =>
        (args.p_recipe as { servings: number }).servings === 2
          ? ok({ saved: true, recipe_id: RECIPE_ID, servings: 2, warnings: [], computed_macros: {} })
          : ok({ saved: false, errors: [{ path: "ingredients[0].food_id", code: "unknown_food", message: "x" }] }),
    });
    const saved = await handleRestRequest(req("/recipes", { method: "POST", body: JSON.stringify(recipeBody) }), "recipes", {}, deps);
    expect(saved.status).toBe(201);
    expect(saved.headers.get("location")).toBe(`/api/v1/recipes/${RECIPE_ID}`);
    expect(calls[0].args.p_recipe).toEqual({
      name: "Oat bowl", servings: 2, ingredients: [{ food_id: FOOD_ID, grams: 80 }],
      steps: [], prep_minutes: null, cook_minutes: null, tags: [],
    });

    const refused = await handleRestRequest(req("/recipes", { method: "POST", body: JSON.stringify({ ...recipeBody, servings: 3 }) }), "recipes", {}, deps);
    expect(refused.status).toBe(422);
    expect((await refused.json()).error.code).toBe("invalid_recipe");
  });

  it("rejects unknown recipe and food-request fields such as a price or publish flag", async () => {
    const { deps, calls } = fakeDeps({});
    const recipe = await handleRestRequest(req("/recipes", {
      method: "POST",
      body: JSON.stringify({ name: "Bowl", servings: 1, ingredients: [{ food_id: FOOD_ID, grams: 50 }], price: 12, publish: true }),
    }), "recipes", {}, deps);
    expect(recipe.status).toBe(400);
    const food = await handleRestRequest(req("/food-requests", { method: "POST", body: JSON.stringify({ name: "Teff", publish: true }) }), "food_requests", {}, deps);
    expect(food.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("records a food request with 201", async () => {
    const { deps, calls } = fakeDeps({ ai_agent_request_food: ok({ requested: true, status: "pending" }) });
    const response = await handleRestRequest(req("/food-requests", { method: "POST", body: JSON.stringify({ name: "Teff", usda_fdc_id: 168922 }) }), "food_requests", {}, deps);
    expect(response.status).toBe(201);
    expect(calls[0].args).toEqual({ p_api_key: KEY, p_channel: "rest", p_name: "Teff", p_category: null, p_usda_fdc_id: 168922, p_reason: "" });
  });

  it("maps rate limits and save conflicts", async () => {
    const { deps } = fakeDeps({ ai_agent_create_meal_plan_draft: fail("rate_limited") });
    expect((await handleRestRequest(req("/meal-plans", { method: "POST", body: JSON.stringify(plan) }), "meal_plans", {}, deps)).status).toBe(429);
    const conflict = fakeDeps({ ai_agent_create_meal_plan_draft: fail("save_failed") });
    expect((await handleRestRequest(req("/meal-plans", { method: "POST", body: JSON.stringify(plan) }), "meal_plans", {}, conflict.deps)).status).toBe(409);
  });

  it("rejects bad JSON, invalid plans and oversized bodies before calling the database", async () => {
    const { deps, calls } = fakeDeps({});
    const badJson = await handleRestRequest(req("/meal-plans", { method: "POST", body: "{nope" }), "meal_plans", {}, deps);
    expect(badJson.status).toBe(400);
    const noDays = await handleRestRequest(req("/meal-plans/validate", { method: "POST", body: JSON.stringify({ title: "x" }) }), "meal_plans_validate", {}, deps);
    expect(noDays.status).toBe(400);
    expect((await noDays.json()).error.details.length).toBeGreaterThan(0);
    const huge = await handleRestRequest(req("/meal-plans", { method: "POST", body: JSON.stringify({ ...plan, notes: "x".repeat(300_000) }) }), "meal_plans", {}, deps);
    expect(huge.status).toBe(413);
    expect(calls).toHaveLength(0);
  });
});

describe("Nothing publishes, prices, sends or deletes", () => {
  const routes: [RestRoute, string, string[]][] = [
    ["me", "/me", ["GET"]],
    ["foods", "/foods", ["GET"]],
    ["food", `/foods/${FOOD_ID}`, ["GET"]],
    ["food_requests", "/food-requests", ["POST"]],
    ["recipes", "/recipes", ["GET", "POST"]],
    ["recipe", `/recipes/${RECIPE_ID}`, ["GET"]],
    ["meal_plans", "/meal-plans", ["GET", "POST"]],
    ["meal_plan", `/meal-plans/${PLAN_ID}`, ["GET", "PUT"]],
    ["meal_plans_validate", "/meal-plans/validate", ["POST"]],
    ["programs", "/programs", ["GET"]],
    ["program", `/programs/${PROGRAM_ID}`, ["GET"]],
    ["program_drafts", "/program-drafts", ["POST"]],
    ["program_draft", `/program-drafts/${PROGRAM_ID}`, ["GET", "PUT"]],
    ["program_drafts_validate", "/program-drafts/validate", ["POST"]],
  ];

  it("answers DELETE, PATCH, OPTIONS and other unsupported methods with 405 and no database call", async () => {
    const { deps, calls } = fakeDeps({});
    for (const [route, path, allowed] of routes) {
      for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].filter((m) => !allowed.includes(m))) {
        const response = await handleRestRequest(req(path, { method }), route, idFor(route, path), deps);
        expect(response.status, `${method} ${path}`).toBe(405);
        expect(response.headers.get("allow")).toBe(allowed.join(", "));
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
      }
    }
    expect(calls).toHaveLength(0);
  });

  it("only ever calls read and draft-write functions", async () => {
    const allowed = new Set([
      "ai_agent_whoami", "ai_agent_search_foods", "ai_agent_get_food", "ai_agent_search_recipes", "ai_agent_get_recipe",
      "ai_agent_validate_meal_plan", "ai_agent_create_meal_plan_draft", "ai_agent_update_meal_plan_draft",
      "ai_agent_list_my_meal_plans", "ai_agent_get_meal_plan", "ai_agent_create_recipe", "ai_agent_request_food",
      "ai_agent_validate_program", "ai_agent_create_program_draft", "ai_agent_update_program_draft",
      "ai_agent_list_my_programs", "ai_agent_get_program", "ai_agent_get_program_draft",
    ]);
    const seen = new Set<string>();
    const rpc: ConnectorRpc = vi.fn(async (fn) => {
      seen.add(fn);
      return ok({ recipes: [], saved: true });
    });
    const deps: RestDeps = { rpc, allowedOrigins: [], allowLocalhostOrigins: false };
    for (const [route, path, methods] of routes) {
      for (const method of methods) {
        const body = method === "GET" ? undefined
          : route === "recipes" ? JSON.stringify({ name: "x", servings: 1, ingredients: [{ food_id: FOOD_ID, grams: 1 }] })
          : route === "food_requests" ? JSON.stringify({ name: "Teff" })
          : route.startsWith("program") ? JSON.stringify(program)
          : JSON.stringify(plan);
        await handleRestRequest(req(path, { method, body }), route, idFor(route, path), deps);
      }
    }
    expect([...seen].every((fn) => allowed.has(fn))).toBe(true);
    expect([...allowed].filter((fn) => !seen.has(fn))).toEqual([]);
  });
});

describe("OpenAPI document", () => {
  const doc = buildOpenApiDocument("https://gymx2.test");

  it("describes only the existing tools, with bearer API-key auth", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.servers).toEqual([{ url: "https://gymx2.test/api/v1" }]);
    expect(doc.components.securitySchemes.apiKey).toMatchObject({ type: "http", scheme: "bearer" });
    expect(Object.keys(doc.paths).sort()).toEqual([
      "/food-requests", "/foods", "/foods/{id}", "/me", "/meal-plans", "/meal-plans/validate", "/meal-plans/{id}",
      "/members", "/members/{id}/context", "/program-drafts", "/program-drafts/validate", "/program-drafts/{id}",
      "/programs", "/programs/{id}", "/recipes", "/recipes/{id}",
    ]);
    expect(doc.paths["/program-drafts"].post.operationId).toBe("create_program_draft");
    expect(doc.paths["/programs"].get.operationId).toBe("list_my_programs");
    expect(doc.paths["/members"].get.operationId).toBe("list_my_members");
    expect(doc.paths["/members/{id}/context"].get.operationId).toBe("get_member_context");
  });

  it("offers no delete, patch or publish operations", () => {
    const methods = Object.values(doc.paths).flatMap((item) => Object.keys(item));
    expect(new Set(methods)).toEqual(new Set(["get", "post", "put"]));
    const ids = Object.values(doc.paths).flatMap((item) => Object.values(item).map((op) => (op as { operationId: string }).operationId));
    expect(ids.some((id) => /publish|price|send|delete|assign/.test(id))).toBe(false);
  });

  it("generates request schemas from the validation schemas", () => {
    const mealPlan = doc.components.schemas.MealPlan as { properties: Record<string, unknown>; required: string[] };
    expect(mealPlan.required).toEqual(expect.arrayContaining(["title", "duration_days", "days"]));
    expect(mealPlan.properties).toHaveProperty("days");
    const recipe = doc.components.schemas.CreateRecipe as { required: string[] };
    expect(recipe.required).toEqual(expect.arrayContaining(["name", "servings", "ingredients"]));
    expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
  });
});

describe("route files", () => {
  it("wire each path to the shared handler with the dynamic id", async () => {
    const { deps, calls } = fakeDeps({ ai_agent_get_meal_plan: ok({ plan_id: PLAN_ID }), ai_agent_whoami: ok({}) });
    vi.doMock("@/lib/ai-agent-connector-server", () => ({ restDeps: () => deps }));
    const planRoute = await import("@/app/api/v1/meal-plans/[id]/route");
    const meRoute = await import("@/app/api/v1/me/route");
    const got = await planRoute.GET(req(`/meal-plans/${PLAN_ID}`), { params: Promise.resolve({ id: PLAN_ID }) });
    expect(got.status).toBe(200);
    const deleted = await planRoute.DELETE(req(`/meal-plans/${PLAN_ID}`, { method: "DELETE" }), { params: Promise.resolve({ id: PLAN_ID }) });
    expect(deleted.status).toBe(405);
    expect((await meRoute.GET(req("/me"))).status).toBe(200);
    expect(calls.map((call) => call.fn)).toEqual(["ai_agent_get_meal_plan", "ai_agent_whoami"]);
    expect(planRoute.dynamic).toBe("force-dynamic");
    vi.doUnmock("@/lib/ai-agent-connector-server");
  });
});
