import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(), client: vi.fn(), getUserById: vi.fn(), profile: vi.fn(),
  blocker: vi.fn(), remove: vi.fn(), invalidate: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.invalidate }));
vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.client }));
vi.mock("@/lib/account-deletion", () => ({ deletionBlocker: mocks.blocker, deleteAccount: mocks.remove }));

import { deleteMember } from "./delete-actions";

const id = "55c988b1-c644-4280-96ad-04f9380f3b1b";
const email = "member@example.test";
function form() {
  const values = new FormData();
  values.set("member_id", id);
  values.set("confirm_email", email);
  values.set("permanent", "yes");
  return values;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAdmin.mockResolvedValue({ profile: { id: "owner" } });
  mocks.client.mockReturnValue({
    auth: { admin: { getUserById: mocks.getUserById } },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.profile }) }) }),
  });
  mocks.getUserById.mockResolvedValue({ data: { user: { id, email } } });
  mocks.profile.mockResolvedValueOnce({ data: { id, role: "member", display_name: "Member" } })
    .mockResolvedValue({ data: null });
  mocks.blocker.mockResolvedValue(null);
  mocks.remove.mockResolvedValue(true);
});

describe("admin deletion", () => {
  it("enforces admin rights before using the privileged client", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("forbidden"));
    await expect(deleteMember({}, form())).rejects.toThrow("forbidden");
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it("does not accept self-deletion, an unchecked confirmation or a stale address", async () => {
    mocks.requireAdmin.mockResolvedValueOnce({ profile: { id } });
    expect((await deleteMember({}, form())).error).toBeTruthy();
    const values = form();
    values.delete("permanent");
    expect((await deleteMember({}, values)).error).toBeTruthy();
    expect(mocks.client).not.toHaveBeenCalled();
    mocks.getUserById.mockResolvedValue({ data: { user: { id, email: "other@example.test" } } });
    expect((await deleteMember({}, form())).error).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("protects other administrators and outstanding obligations", async () => {
    mocks.profile.mockReset().mockResolvedValueOnce({ data: { id, role: "admin" } })
      .mockResolvedValue({ data: { id, role: "member" } });
    expect((await deleteMember({}, form())).error).toBeTruthy();
    mocks.blocker.mockResolvedValue("Unsettled billing");
    expect((await deleteMember({}, form())).error).toBe("Unsettled billing");
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("does not claim success on a cancellation or profile cleanup failure", async () => {
    mocks.remove.mockResolvedValueOnce(false);
    expect((await deleteMember({}, form())).error).toBeTruthy();
    mocks.profile.mockResolvedValue({ data: { id, role: "member" } });
    expect((await deleteMember({}, form())).error).toContain("profile cleanup");
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });

  it("removes the exact account and refreshes the admin roster", async () => {
    await expect(deleteMember({}, form())).resolves.toEqual({ deleted: true });
    expect(mocks.remove).toHaveBeenCalledWith(expect.objectContaining({ id, email, adminClosure: true }));
    expect(mocks.invalidate).toHaveBeenCalledWith("/admin", "layout");
  });
});
