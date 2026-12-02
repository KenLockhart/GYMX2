import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  listLinkedMemberIdentities,
  readLinkedMemberTrackingPreferences,
  readMyTrackingPreferences,
} from "@/lib/profile-read-server";

function clientWith(data: unknown, error: { message: string } | null = null) {
  const rpc = vi.fn().mockResolvedValue({ data, error });
  return { client: { rpc }, rpc };
}

describe("private profile preference and identity RPC readers", () => {
  it("keeps false, zero, and null as real owner preference values", async () => {
    const { client, rpc } = clientWith([
      { share_tracking: false, protein_target_g: 0, calorie_target: null },
    ]);

    await expect(readMyTrackingPreferences(client)).resolves.toEqual({
      share_tracking: false,
      protein_target_g: 0,
      calorie_target: null,
    });
    expect(rpc).toHaveBeenCalledWith("read_my_profile_tracking_preferences");
  });

  it.each([
    [{ data: [{ share_tracking: true, protein_target_g: null, calorie_target: 0 }], error: null }, null],
    [{ data: [], error: null }, "missing"],
    [{ data: null, error: { message: "temporary RPC failure" } }, "error"],
  ])("does not substitute defaults for an unavailable owner row", async (result, failure) => {
    const rpc = vi.fn().mockResolvedValue(result);
    const client = { rpc };
    if (failure === null) {
      await expect(readMyTrackingPreferences(client)).resolves.toEqual({
        share_tracking: true,
        protein_target_g: null,
        calorie_target: 0,
      });
    } else {
      await expect(readMyTrackingPreferences(client)).rejects.toThrow(
        "Tracking preferences were not available.",
      );
    }
  });

  it("treats a legitimate no-share result separately from an RPC failure", async () => {
    const noShare = clientWith([]);
    await expect(
      readLinkedMemberTrackingPreferences(noShare.client, "member-id"),
    ).resolves.toBeNull();
    expect(noShare.rpc).toHaveBeenCalledWith(
      "read_linked_member_tracking_preferences",
      { target_member_id: "member-id" },
    );

    const failed = clientWith(null, { message: "temporary RPC failure" });
    await expect(
      readLinkedMemberTrackingPreferences(failed.client, "member-id"),
    ).rejects.toThrow("Shared tracking preferences are unavailable.");
    const missing = clientWith(null);
    await expect(
      readLinkedMemberTrackingPreferences(missing.client, "member-id"),
    ).rejects.toThrow("Shared tracking preferences are unavailable.");
  });

  it("maps only current linked member identities and sends no target list", async () => {
    const { client, rpc } = clientWith([
      { id: "linked-member", display_name: "Linked Member", private_note: "discard" },
    ]);

    await expect(listLinkedMemberIdentities(client)).resolves.toEqual([
      { id: "linked-member", display_name: "Linked Member" },
    ]);
    expect(rpc).toHaveBeenCalledWith("list_linked_member_identities");
  });

  it("fails closed if the identity RPC errors or returns malformed data", async () => {
    const failed = clientWith(null, { message: "temporary RPC failure" });
    await expect(listLinkedMemberIdentities(failed.client)).rejects.toThrow(
      "Linked member identities are unavailable.",
    );
    const missing = clientWith(null);
    await expect(listLinkedMemberIdentities(missing.client)).rejects.toThrow(
      "Linked member identities were not available.",
    );
    const malformed = clientWith([{ id: "member-without-name" }]);
    await expect(listLinkedMemberIdentities(malformed.client)).rejects.toThrow(
      "Linked member identities were not available.",
    );
  });
});
