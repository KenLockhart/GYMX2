import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { id: "owner-id", email: "owner@example.test" } as { id: string; email: string } | null,
  profileResult: { data: undefined as unknown, error: undefined as unknown },
  rpcResult: { data: undefined as unknown, error: undefined as unknown },
  query: null as null | {
    select: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    maybeSingle: ReturnType<typeof vi.fn>;
  },
  from: vi.fn(),
  rpc: vi.fn(),
  access: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: (callback: (...args: unknown[]) => unknown) => callback }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/platform-membership-server", () => ({ getPlatformEntitlement: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
    from: mocks.from,
    rpc: (name: string) => name === "my_gymx2_access" ? mocks.access() : mocks.rpc(name),
  }),
}));

import { getCurrentAccount } from "@/lib/auth";

const profile = {
  id: "owner-id",
  role: "member",
  display_name: "Owner",
  bio: "",
  coach_requested: false,
  requested_professional_classification: "fitness_trainer",
  requested_professional_region: null,
  instagram_url: null,
  tiktok_url: null,
  youtube_url: null,
  x_url: null,
  website_url: null,
  email_updates: false,
  join_mode: "free",
  goals: [],
  experience: null,
  focus: null,
  onboarded_at: null,
  specialties: [],
  public_slug: null,
  public_page: false,
  locale: "en",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = { id: "owner-id", email: "owner@example.test" };
  mocks.access.mockResolvedValue({ data: { state: "paid", plan: "regular" }, error: null });
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data: profile, error: null }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  mocks.query = query;
  mocks.from.mockReturnValue(query);
  mocks.rpc.mockResolvedValue({
    data: [{ share_tracking: false, protein_target_g: 0, calorie_target: null }],
    error: null,
  });
});

describe("getCurrentAccount profile projection", () => {
  it("reads the verified support target without using the owner email or profile", async () => {
    const id = "4ffdddf6-40ae-425f-ae79-79031115cb9f";
    const support = { id, email: "target@example.test", role: "member", expires_at: new Date(Date.now() + 60000).toISOString() };
    mocks.access.mockResolvedValue({ data: { state: "paid", plan: "regular", support }, error: null });
    mocks.query?.maybeSingle.mockResolvedValueOnce({ data: { ...profile, id }, error: null });
    const session = await getCurrentAccount();
    expect(session?.profile.id).toBe(id);
    expect(session?.email).toBe(support.email);
    expect(mocks.query?.eq).toHaveBeenCalledWith("id", id);
    expect(await getCurrentAccount()).toBeNull();
  });

  it.each(["pending","closed","verify"])("withholds workspace and personal features for %s sessions", async (state) => {
    mocks.access.mockResolvedValue({ data: { state, plan: "regular" }, error: null });
    expect(await getCurrentAccount()).toBeNull();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("accepts an active invite verified by the membership service", async () => {
    mocks.access.mockResolvedValue({ data: { state: "invite", plan: "regular" }, error: null });
    expect((await getCurrentAccount())?.profile.id).toBe("owner-id");
  });

  it("fails closed when access verification fails", async () => {
    mocks.access.mockResolvedValue({ data: null, error: { code: "unavailable" } });
    await expect(getCurrentAccount()).rejects.toThrow("Membership status");
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("uses explicit safe columns and merges exact owner preference values", async () => {
    const account = await getCurrentAccount();
    const selected = String(mocks.query?.select.mock.calls[0]?.[0] ?? "");

    expect(selected).not.toContain("*");
    expect(selected).not.toMatch(/share_tracking|protein_target_g|calorie_target/);
    expect(selected).toContain("display_name");
    expect(mocks.rpc).toHaveBeenCalledWith("read_my_profile_tracking_preferences");
    expect(account?.profile).toMatchObject({
      share_tracking: false,
      protein_target_g: 0,
      calorie_target: null,
    });
  });

  it.each([
    { data: [], error: null },
    { data: null, error: { message: "temporary preference read failure" } },
  ])("throws instead of inventing preference defaults when the RPC is missing or fails", async (result) => {
    mocks.rpc.mockResolvedValueOnce(result);

    await expect(getCurrentAccount()).rejects.toThrow(
      "Tracking preferences were not available.",
    );
  });

  it("does not query profile data for a signed-out visitor", async () => {
    mocks.user = null;

    await expect(getCurrentAccount()).resolves.toBeNull();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("blocks a nutritionist-only invite account closed by trusted auth metadata", async () => {
    mocks.user = {
      id: "owner-id",
      email: "owner@example.test",
      app_metadata: { gymx2_free_invite_account_closed: true },
    } as typeof mocks.user;

    await expect(getCurrentAccount()).resolves.toBeNull();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
