import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createClient: vi.fn(),
  revalidatePath: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { setUserRole } from "./actions";

const USER_ID = "11111111-1111-4111-8111-111111111111";

function capabilityForm(classification: string, role = "coach") {
  const formData = new FormData();
  formData.set("user_id", USER_ID);
  formData.set("role", role);
  formData.set("professional_classification", classification);
  return formData;
}

describe("admin role action professional selection", () => {
  let profileResult: { data: { role: string; requested_professional_region: string | null } | null; error: unknown | null };
  let capabilityResult: { data: { coach_id: string; status: string }[] | null; error: unknown | null };
  let profileQuery: Record<string, ReturnType<typeof vi.fn>>;
  let capabilityQuery: Record<string, ReturnType<typeof vi.fn>>;
  let capabilityStatuses: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue(undefined);
    mocks.rpc.mockResolvedValue({ error: null });
    profileResult = {
      data: { role: "coach", requested_professional_region: "NY" },
      error: null,
    };
    capabilityResult = { data: [], error: null };
    capabilityStatuses = [];
    profileQuery = {};
    profileQuery.select = vi.fn(() => profileQuery);
    profileQuery.eq = vi.fn(() => profileQuery);
    profileQuery.maybeSingle = vi.fn(async () => profileResult);
    capabilityQuery = {};
    capabilityQuery.select = vi.fn(() => capabilityQuery);
    capabilityQuery.eq = vi.fn(() => capabilityQuery);
    capabilityQuery.in = vi.fn((_field: string, statuses: string[]) => {
      capabilityStatuses = statuses;
      return capabilityQuery;
    });
    capabilityQuery.limit = vi.fn(async () => ({
      data: capabilityResult.data
        ? capabilityResult.data.filter((row) => capabilityStatuses.includes(row.status))
        : null,
      error: capabilityResult.error,
    }));

    mocks.createClient.mockResolvedValue({
      from: vi.fn((table: string) =>
        table === "profiles" ? profileQuery : capabilityQuery,
      ),
      rpc: mocks.rpc,
    });
  });

  it("keeps an unchanged needs-info nutrition classification saved in FL without adding a GA request", async () => {
    profileResult = {
      data: { role: "coach", requested_professional_region: "GA" },
      error: null,
    };
    // The selected capability projection omits region; this row represents the active FL assignment.
    capabilityResult = { data: [{ coach_id: USER_ID, status: "needs_info" }], error: null };

    const result = await setUserRole({}, capabilityForm("nutritionist"));

    expect(result).toEqual({ message: "Saved." });
    expect(mocks.rpc).toHaveBeenCalledWith("admin_set_user_role_with_classification", {
      target_user_id: USER_ID,
      new_role: "coach",
      requested_classification: "keep",
    });
    expect(profileQuery.select).toHaveBeenCalledWith("role");
    expect(capabilityQuery.eq).toHaveBeenCalledWith("classification", "nutritionist");
    expect(capabilityQuery.eq).not.toHaveBeenCalledWith("jurisdiction_region", "GA");
    expect(capabilityQuery.in).toHaveBeenCalledWith("status", ["requested", "approved", "needs_info"]);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it.each(["requested", "needs_info"] as const)(
    "keeps an explicit fitness selection actionable when fitness is %s",
    async (status) => {
      capabilityResult = { data: [{ coach_id: USER_ID, status }], error: null };

      const result = await setUserRole({}, capabilityForm("fitness_trainer"));

      expect(result).toEqual({ message: "Saved." });
      expect(capabilityQuery.in).toHaveBeenCalledWith("status", ["approved"]);
      expect(mocks.rpc).toHaveBeenCalledWith("admin_set_user_role_with_classification", {
        target_user_id: USER_ID,
        new_role: "coach",
        requested_classification: "fitness_trainer",
      });
    },
  );

  it("keeps an already approved fitness capability unchanged", async () => {
    capabilityResult = { data: [{ coach_id: USER_ID, status: "approved" }], error: null };

    const result = await setUserRole({}, capabilityForm("fitness_trainer"));

    expect(result).toEqual({ message: "Saved." });
    expect(capabilityQuery.in).toHaveBeenCalledWith("status", ["approved"]);
    expect(mocks.rpc).toHaveBeenCalledWith("admin_set_user_role_with_classification", {
      target_user_id: USER_ID,
      new_role: "coach",
      requested_classification: "keep",
    });
  });

  it("keeps a new nutrition selection additive so existing trainer capability is preserved", async () => {
    const result = await setUserRole({}, capabilityForm("nutritionist"));

    expect(result).toEqual({ message: "Saved." });
    expect(mocks.rpc).toHaveBeenCalledWith("admin_set_user_role_with_classification", {
      target_user_id: USER_ID,
      new_role: "coach",
      requested_classification: "nutritionist",
    });
  });

  it("does not normalize a member's requested class into keep when promoting to coach", async () => {
    profileResult = {
      data: { role: "member", requested_professional_region: "NY" },
      error: null,
    };

    await setUserRole({}, capabilityForm("nutritionist"));

    expect(capabilityQuery.select).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("admin_set_user_role_with_classification", {
      target_user_id: USER_ID,
      new_role: "coach",
      requested_classification: "nutritionist",
    });
  });

  it("fails closed when saved capability state cannot be checked", async () => {
    capabilityResult = { data: null, error: new Error("synthetic database failure") };

    const result = await setUserRole({}, capabilityForm("nutritionist"));

    expect(result).toEqual({
      error: "We couldn't check the saved professional classification. Please refresh and try again.",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
