import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  listLinkedMemberIdentities: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/profile-read-server", () => ({
  listLinkedMemberIdentities: mocks.listLinkedMemberIdentities,
}));

import { loadContacts } from "./contacts";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createClient.mockResolvedValue({});
});

describe("coach message contacts", () => {
  it("lists the coach's linked members by name", async () => {
    mocks.listLinkedMemberIdentities.mockResolvedValue([
      { id: "b", display_name: "Zoe" },
      { id: "a", display_name: "Ana" },
    ]);
    await expect(loadContacts({ id: "coach", role: "coach" })).resolves.toEqual({
      contacts: [
        { id: "a", display_name: "Ana", connected: true },
        { id: "b", display_name: "Zoe", connected: true },
      ],
      error: null,
    });
  });

  it("reports a failed read instead of throwing, so the page can show its error state", async () => {
    mocks.listLinkedMemberIdentities.mockRejectedValue(
      new Error("Linked member identities are unavailable."),
    );
    const result = await loadContacts({ id: "coach", role: "coach" });
    expect(result.contacts).toEqual([]);
    expect(result.error).toBeTruthy();
  });
});
