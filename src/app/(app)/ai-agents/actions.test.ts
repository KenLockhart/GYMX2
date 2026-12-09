import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedAccount: vi.fn(),
  requireAdmin: vi.fn(),
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireAuthenticatedAccount: mocks.requireAuthenticatedAccount,
  requireAdmin: mocks.requireAdmin,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { createAiAgentApiKey, revokeAiAgentApiKey } from "./actions";
import { setAiAgentConnectorEnabled, setAiAgentNutritionistAccess } from "../admin/ai-agents/actions";

const KEY = "gx2_live_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef";
const KEY_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: "coach", role: "coach" } });
  mocks.requireAdmin.mockResolvedValue({ profile: { id: "admin", role: "admin" } });
});

describe("createAiAgentApiKey", () => {
  it("returns the new key once and refreshes the page", async () => {
    mocks.rpc.mockResolvedValue({ data: { api_key: KEY, name: "Claude", last_four: "cdef" }, error: null });
    const state = await createAiAgentApiKey({}, form({ name: "  Claude  " }));
    expect(mocks.rpc).toHaveBeenCalledWith("create_my_ai_agent_api_key", { p_name: "Claude" });
    expect(state).toEqual({ message: expect.stringContaining("won't show it again"), apiKey: KEY, name: "Claude" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/ai-agents");
  });

  it("checks the name before calling the database", async () => {
    expect(await createAiAgentApiKey({}, form({ name: "" }))).toMatchObject({ error: expect.any(String) });
    expect(await createAiAgentApiKey({}, form({ name: "x".repeat(81) }))).toMatchObject({ error: expect.any(String) });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("explains the 10-key limit and turned-off access without database details", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "54000", message: "internal detail" } });
    expect((await createAiAgentApiKey({}, form({ name: "A" }))).error).toContain("10 active API keys");
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "internal detail" } });
    const state = await createAiAgentApiKey({}, form({ name: "A" }));
    expect(state.error).toContain("aren't available");
    expect(JSON.stringify(state)).not.toContain("internal detail");
  });

  it("never returns something that doesn't look like a GYMX2 key", async () => {
    mocks.rpc.mockResolvedValue({ data: { api_key: "not-a-key" }, error: null });
    const state = await createAiAgentApiKey({}, form({ name: "A" }));
    expect(state.apiKey).toBeUndefined();
    expect(state.error).toBeDefined();
  });

  it("requires a signed-in account", async () => {
    mocks.requireAuthenticatedAccount.mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
    await expect(createAiAgentApiKey({}, form({ name: "A" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("revokeAiAgentApiKey", () => {
  it("revokes the chosen key and refreshes the page", async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    const state = await revokeAiAgentApiKey({}, form({ api_key_id: KEY_ID }));
    expect(mocks.rpc).toHaveBeenCalledWith("revoke_my_ai_agent_api_key", { p_api_key_id: KEY_ID });
    expect(state.message).toContain("next request");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/ai-agents");
  });

  it("refuses malformed IDs and keys that aren't the caller's", async () => {
    expect(await revokeAiAgentApiKey({}, form({ api_key_id: "1 or 1=1" }))).toMatchObject({ error: expect.any(String) });
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect(await revokeAiAgentApiKey({}, form({ api_key_id: KEY_ID }))).toMatchObject({ error: expect.any(String) });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("admin switches", () => {
  it("turns the connector on or off", async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    const state = await setAiAgentConnectorEnabled({}, form({ enabled: "false" }));
    expect(mocks.requireAdmin).toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("admin_set_ai_agent_connector_enabled", { p_enabled: false });
    expect(state.message).toContain("off");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/ai-agents");
  });

  it("turns one Nutritionist on or off", async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    await setAiAgentNutritionistAccess({}, form({ user_id: KEY_ID, enabled: "true" }));
    expect(mocks.rpc).toHaveBeenCalledWith("admin_set_ai_agent_nutritionist_access", { p_user_id: KEY_ID, p_enabled: true });
  });

  it("names the row's kind in the reply, so Coach rows don't say Nutritionist", async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    expect((await setAiAgentNutritionistAccess({}, form({ user_id: KEY_ID, enabled: "true", kind: "coach" }))).message)
      .toBe("AI agents turned on for this Coach.");
    expect((await setAiAgentNutritionistAccess({}, form({ user_id: KEY_ID, enabled: "false", kind: "nutritionist" }))).message)
      .toBe("AI agents turned off for this Nutritionist.");
    expect((await setAiAgentNutritionistAccess({}, form({ user_id: KEY_ID, enabled: "true", kind: "<b>" }))).message)
      .toBe("AI agents turned on for this account.");
  });

  it("refuses unclear input and non-admins", async () => {
    expect(await setAiAgentConnectorEnabled({}, form({ enabled: "yes" }))).toMatchObject({ error: expect.any(String) });
    expect(await setAiAgentNutritionistAccess({}, form({ user_id: "x", enabled: "true" }))).toMatchObject({ error: expect.any(String) });
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.requireAdmin.mockRejectedValue(new Error("NEXT_REDIRECT:/dashboard"));
    await expect(setAiAgentConnectorEnabled({}, form({ enabled: "true" }))).rejects.toThrow("NEXT_REDIRECT");
  });
});
