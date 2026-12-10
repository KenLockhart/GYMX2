import { beforeEach, describe, expect, it, vi } from "vitest";

const { createClient } = vi.hoisted(() => ({
  createClient: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient }));

import { emptyDraft } from "./coach-draft";
import { buildView } from "./coach-profile-server";

const COACH_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_COACH_ID = "22222222-2222-4222-8222-222222222222";

type RpcResult = { data: unknown; error?: unknown };
type RpcFixture = RpcResult | Error;

const approvedCredential = {
  data: [
    {
      kind: "certification",
      organization: "Example Association",
      title: "Certified Personal Trainer",
      display_status: "verified",
      expires_on: null,
      verified_at: "2026-01-05T00:00:00.000Z",
    },
  ],
  error: null,
} satisfies RpcResult;

function emptyQuery() {
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "limit"])
    query[method] = () => query;
  query.then = (
    resolve: (result: { data: unknown[] }) => unknown,
    reject?: (reason: unknown) => unknown,
  ) => Promise.resolve({ data: [] as unknown[] }).then(resolve, reject);
  return query;
}

function setupRpcResults({
  trainer = { data: [], error: null },
  nutrition = { data: [], error: null },
  credentials = approvedCredential,
}: {
  trainer?: RpcFixture;
  nutrition?: RpcFixture;
  credentials?: RpcResult;
} = {}) {
  const results = new Map<string, RpcFixture>([
    ["list_trainer_profiles", trainer],
    ["list_nutrition_education_profiles", nutrition],
    ["public_coach_credentials", credentials],
  ]);
  const rpc = vi.fn(async (functionName: string) => {
    const result = results.get(functionName) ?? { data: [], error: null };
    if (result instanceof Error) throw result;
    return result;
  });
  const db = {
    rpc,
    from: () => emptyQuery(),
  };
  createClient.mockResolvedValue(db);
  return rpc;
}

async function buildCoachView() {
  return buildView(
    { id: COACH_ID, display_name: "Coach Example" },
    emptyDraft(),
    null,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("buildView combined professional label", () => {
  it("derives the label only when both public capability lists include this coach", async () => {
    const rpc = setupRpcResults({
      trainer: {
        data: [{ coach_id: OTHER_COACH_ID }, { coach_id: COACH_ID }],
        error: null,
      },
      nutrition: {
        data: [
          { coach_id: OTHER_COACH_ID, classification: "sports_nutrition" },
          { coach_id: COACH_ID, classification: "nutritionist" },
        ],
        error: null,
      },
    });

    const view = await buildCoachView();

    expect(view.id).toBe(COACH_ID);
    expect(view.combinedProfessional).toBe(true);
    expect(view.nutritionEducation).toEqual(["nutritionist"]);
    expect(view.verification).toBe("verified");
    expect(view.credentials).toHaveLength(1);
    expect(view.credentials[0]).toMatchObject({
      title: "Certified Personal Trainer",
      status: "verified",
    });
    expect(rpc).toHaveBeenCalledWith("list_trainer_profiles");
    expect(rpc).toHaveBeenCalledWith("list_nutrition_education_profiles");
  });

  it.each([
    {
      name: "trainer-only capability",
      trainer: { data: [{ coach_id: COACH_ID }], error: null },
      nutrition: { data: [], error: null },
      expectedNutrition: [],
    },
    {
      name: "nutrition-only capability",
      trainer: { data: [], error: null },
      nutrition: {
        data: [{ coach_id: COACH_ID, classification: "nutritionist" }],
        error: null,
      },
      expectedNutrition: ["nutritionist"],
    },
    {
      name: "nutrition data for another coach",
      trainer: { data: [{ coach_id: COACH_ID }], error: null },
      nutrition: {
        data: [{ coach_id: OTHER_COACH_ID, classification: "nutritionist" }],
        error: null,
      },
      expectedNutrition: [],
    },
    {
      name: "absent nutrition data",
      trainer: { data: [{ coach_id: COACH_ID }], error: null },
      nutrition: { data: null, error: null },
      expectedNutrition: [],
    },
    {
      name: "failed nutrition response with partial data",
      trainer: { data: [{ coach_id: COACH_ID }], error: null },
      nutrition: {
        data: [{ coach_id: COACH_ID, classification: "nutritionist" }],
        error: new Error("nutrition capability read failed"),
      },
      expectedNutrition: [],
    },
    {
      name: "rejected nutrition request",
      trainer: { data: [{ coach_id: COACH_ID }], error: null },
      nutrition: new Error("nutrition capability request rejected"),
      expectedNutrition: [],
    },
  ])("$name does not produce a combined label", async ({ trainer, nutrition, expectedNutrition }) => {
    setupRpcResults({ trainer, nutrition });

    const view = await buildCoachView();

    expect(view.combinedProfessional).toBeUndefined();
    expect(view.verification).toBe("verified");
    expect(view.nutritionEducation).toEqual(expectedNutrition);
    expect(view.credentials).toHaveLength(1);
  });

  it.each([
    {
      name: "pending",
      credentials: {
        data: [{ ...approvedCredential.data[0], display_status: "pending" }],
        error: null,
      },
    },
    { name: "rejected", credentials: { data: [], error: null } },
    {
      name: "expired",
      credentials: {
        data: [{ ...approvedCredential.data[0], display_status: "expired" }],
        error: null,
      },
    },
    {
      name: "revoked",
      credentials: {
        data: [{ ...approvedCredential.data[0], display_status: "revoked" }],
        error: null,
      },
    },
  ])("$name nutrition status does not imply approval", async ({ credentials }) => {
    setupRpcResults({
      trainer: { data: [{ coach_id: COACH_ID }], error: null },
      nutrition: { data: [], error: null },
      credentials,
    });

    const view = await buildCoachView();

    expect(view.combinedProfessional).toBeUndefined();
    expect(view.verification).not.toBe("verified");
    expect(view.nutritionEducation).toEqual([]);
  });
});
