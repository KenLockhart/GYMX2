import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireCoachOrAdmin: vi.fn(),
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`REDIRECT ${path}`);
  }),
}));

vi.mock("@/lib/auth", () => ({ requireCoachOrAdmin: mocks.requireCoachOrAdmin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { discardAiProgramDraft, importAiProgramDraft } from "./actions";

const DRAFT_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const PROGRAM_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const MEMBER_ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

function form(values: Record<string, string | string[]>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values))
    for (const entry of Array.isArray(value) ? value : [value]) data.append(key, entry);
  return data;
}

const valid = {
  draft_id: DRAFT_ID,
  pricing_mode: "monthly",
  price: "29.50",
  audience: "coach_members",
  on_platform_payments: "on",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireCoachOrAdmin.mockResolvedValue({ profile: { id: "coach", role: "coach" } });
});

describe("importAiProgramDraft", () => {
  it("adds the draft as an unpublished Program with the Coach's price and audience, then opens it", async () => {
    mocks.rpc.mockResolvedValue({ data: PROGRAM_ID, error: null });
    await expect(importAiProgramDraft({}, form(valid))).rejects.toThrow(`REDIRECT /programs/${PROGRAM_ID}`);
    expect(mocks.rpc).toHaveBeenCalledWith("import_my_ai_program_draft", {
      p_draft_id: DRAFT_ID,
      p_pricing_mode: "monthly",
      p_price_cents: 2950,
      p_audience: "coach_members",
      p_selected_member_ids: [],
      p_payment_terms_accepted: true,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/ai-agents");
  });

  it("sends the members the Coach picked only for selected members", async () => {
    mocks.rpc.mockResolvedValue({ data: PROGRAM_ID, error: null });
    await expect(importAiProgramDraft({}, form({ ...valid, audience: "selected_members", member_id: [MEMBER_ID] })))
      .rejects.toThrow("REDIRECT");
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({ p_audience: "selected_members", p_selected_member_ids: [MEMBER_ID] });
  });

  it("checks the price, audience, members and payment terms before calling the database", async () => {
    for (const bad of [
      { ...valid, price: "9.99" },
      { ...valid, pricing_mode: "weekly" },
      { ...valid, audience: "friends" },
      { ...valid, audience: "selected_members" },
      { ...valid, audience: "selected_members", member_id: ["not-a-uuid"] },
      { ...valid, on_platform_payments: "" },
      { ...valid, draft_id: "1 or 1=1" },
    ]) {
      expect(await importAiProgramDraft({}, form(bad)), JSON.stringify(bad)).toMatchObject({ error: expect.any(String) });
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("explains a used draft and hides database details", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "22023", message: "This draft was already used or discarded" } });
    expect((await importAiProgramDraft({}, form(valid))).error).toContain("already added");
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "internal detail" } });
    const state = await importAiProgramDraft({}, form(valid));
    expect(state.error).toContain("couldn't add");
    expect(JSON.stringify(state)).not.toContain("internal detail");
  });
});

describe("discardAiProgramDraft", () => {
  it("discards the draft and returns to AI Agents", async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    await expect(discardAiProgramDraft({}, form({ draft_id: DRAFT_ID }))).rejects.toThrow("REDIRECT /ai-agents");
    expect(mocks.rpc).toHaveBeenCalledWith("discard_my_ai_program_draft", { p_draft_id: DRAFT_ID });
  });

  it("refuses a bad ID without calling the database", async () => {
    expect(await discardAiProgramDraft({}, form({ draft_id: "x" }))).toMatchObject({ error: expect.any(String) });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
