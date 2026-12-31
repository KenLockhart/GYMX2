import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
import { readPublicShare } from "./social-sharing-public";
import { compactShareToken } from "./social-sharing-links";

const uuid = "8fa2c381-eb31-41a6-b7a7-425e1d6b6aa3";
const short = compactShareToken(uuid);
const disclosure = "I may earn a commission if you sign up or make a qualifying purchase through my link.";
const base = { title: "Discover GYMX2", description: "Explore GYMX2.", destination: "/signup" };

describe("public share lookup compatibility", () => {
  beforeEach(() => rpc.mockReset());

  it("both the original URL and shorter URL resolve to the same affiliate receipt", async () => {
    rpc.mockResolvedValue({ data: { ...base, affiliate_code: "my-referral", disclosure }, error: null });
    const legacy = await readPublicShare(uuid);
    expect(await readPublicShare(short)).toEqual(legacy);
    expect(rpc.mock.calls).toEqual([
      ["service_read_share_link", { p_token: uuid }],
      ["service_read_share_link", { p_token: uuid }],
    ]);
    expect(legacy).toMatchObject({ affiliateCode: "my-referral", disclosure });
  });

  it("unassigned shares have no disclaimer and no affiliate redirect", async () => {
    rpc.mockResolvedValue({ data: { ...base, affiliate_code: null, disclosure: "" }, error: null });
    expect(await readPublicShare(short)).toMatchObject({ affiliateCode: null, disclosure: "", destination: "/signup" });
  });

  it("rejects malformed or noncanonical encodings before calling the database", async () => {
    expect(await readPublicShare("aaaaaaaaaaaaaaaaaaaaab")).toBeNull();
    expect(await readPublicShare("not-a-receipt")).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("keeps unknown or revoked receipt links unavailable", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await readPublicShare(short)).toBeNull();
  });
});
