import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireCoachOrAdmin: vi.fn(),
  requireAuthenticatedAccount: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  adminRpc: vi.fn(),
  from: vi.fn(),
  insert: vi.fn(),
  rpc: vi.fn(),
  select: vi.fn(),
  single: vi.fn(),
  redirect: vi.fn(),
  startProgramCheckout: vi.fn(),
  cancelProgramSubscription: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireCoachOrAdmin: mocks.requireCoachOrAdmin,
  requireAuthenticatedAccount: mocks.requireAuthenticatedAccount,
  requireAccount: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/achievements", () => ({ isPillar: vi.fn(() => true) }));
vi.mock("@/lib/achievements-data", () => ({ syncProgressQuietly: vi.fn() }));
vi.mock("@/lib/program-billing-server", () => ({
  startProgramCheckout: mocks.startProgramCheckout,
  cancelProgramSubscription: mocks.cancelProgramSubscription,
}));

import { createProgram, saveProgramDay, startProgram } from "./actions";

const PROGRAM_ID = "10000000-0000-4000-8000-000000000001";
const VIDEO_ID = "30000000-0000-4000-8000-000000000003";
const CREATOR_ID = "40000000-0000-4000-8000-000000000004";
const OTHER_ID = "60000000-0000-4000-8000-000000000006";

function selection(data: unknown) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data, error: null })),
  };
  return query;
}

function dayForm(videoId: string) {
  const data = new FormData();
  data.set("program_id", PROGRAM_ID);
  data.set("day_id", "");
  data.set("day_number", "1");
  data.set("title", "Day one");
  data.set("pillar", "body");
  data.set("instructions", "Move well.");
  data.set("video_id", videoId);
  return data;
}

function startForm(programId = PROGRAM_ID) {
  const data = new FormData();
  data.set("program_id", programId);
  return data;
}

function form() {
  const data = new FormData();
  data.set("title", "Intro-backed program");
  data.set("description", "Description");
  data.set("intro_video_id", "");
  data.set("pricing_mode", "one_time");
  data.set("price", "10");
  data.set("audience", "everyone");
  data.set("on_platform_payments", "on");
  return data;
}

describe("createProgram", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({ data: "program-id", error: null });
    mocks.createClient.mockResolvedValue({ from: mocks.from, rpc: mocks.rpc });
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`REDIRECT:${destination}`);
    });
  });

  it("creates an admin program as platform-owned", async () => {
    mocks.requireCoachOrAdmin.mockResolvedValue({
      profile: { id: "admin-id", role: "admin" },
    });

    await expect(createProgram({}, form())).rejects.toThrow(
      "REDIRECT:/programs/program-id",
    );
    expect(mocks.rpc).toHaveBeenCalledWith("create_or_update_program_studio", expect.objectContaining({
      target_program_id: null,
      target_title: "Intro-backed program",
      target_pricing_mode: "one_time",
      target_price_cents: 1000,
      target_audience: "everyone",
      target_selected_member_ids: [],
      target_published: false,
      payment_terms_accepted: true,
    }));
  });

  it("keeps coach programs coach-owned", async () => {
    mocks.requireCoachOrAdmin.mockResolvedValue({
      profile: { id: "coach-id", role: "coach" },
    });

    await expect(createProgram({}, form())).rejects.toThrow(
      "REDIRECT:/programs/program-id",
    );
    expect(mocks.rpc).toHaveBeenCalledWith("create_or_update_program_studio", expect.objectContaining({
      target_title: "Intro-backed program",
      target_price_cents: 1000,
    }));
  });

  it("rejects a free or below-minimum offer before the database call", async () => {
    mocks.requireCoachOrAdmin.mockResolvedValue({ profile: { id: "coach-id", role: "coach" } });
    const data = form();
    data.set("price", "9.99");

    await expect(createProgram({}, data)).resolves.toEqual({ error: "Set a supported price of at least $10.00." });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects an external payment link before the database call", async () => {
    mocks.requireCoachOrAdmin.mockResolvedValue({ profile: { id: "coach-id", role: "coach" } });
    const data = form();
    data.set("description", "Pay me directly through venmo.com/example");

    await expect(createProgram({}, data)).resolves.toEqual({ error: "Keep checkout on GYMX2. Remove outside payment instructions or payment links." });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("saveProgramDay video attachment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireCoachOrAdmin.mockResolvedValue({
      profile: { id: CREATOR_ID, role: "coach" },
    });
  });

  function configureSave(video: { id: string; coach_id: string; status: string; paid_program_exclusive?: boolean }, pricingMode: string | null = null) {
    const inserted = vi.fn(async () => ({ error: null }));
    const tables: string[] = [];
    mocks.from.mockImplementation((table: string) => {
      tables.push(table);
      if (table === "programs") {
        return selection({ coach_id: CREATOR_ID, platform_owned: false, pricing_mode: pricingMode });
      }
      if (table === "videos") return selection(video);
      return { insert: inserted };
    });
    return { inserted, tables };
  }

  it("rejects a day video that belongs to another creator", async () => {
    const { tables } = configureSave({
      id: VIDEO_ID,
      coach_id: OTHER_ID,
      status: "ready",
      paid_program_exclusive: false,
    });

    const result = await saveProgramDay({}, dayForm(VIDEO_ID));

    expect(result.error).toBe("Choose one of your ready videos.");
    expect(tables).toEqual(["programs", "videos"]);
  });

  it("rejects a day video that is still processing", async () => {
    const { tables } = configureSave({
      id: VIDEO_ID,
      coach_id: CREATOR_ID,
      status: "processing",
      paid_program_exclusive: false,
    });

    const result = await saveProgramDay({}, dayForm(VIDEO_ID));

    expect(result.error).toBe("Choose one of your ready videos.");
    expect(tables).toEqual(["programs", "videos"]);
  });

  it("saves a ready video owned by the program creator", async () => {
    const { inserted } = configureSave({
      id: VIDEO_ID,
      coach_id: CREATOR_ID,
      status: "ready",
      paid_program_exclusive: false,
    });

    const result = await saveProgramDay({}, dayForm(VIDEO_ID));

    expect(result).toEqual({ message: "Saved." });
    expect(inserted).toHaveBeenCalledWith({
      day_number: 1,
      title: "Day one",
      instructions: "Move well.",
      pillar: "body",
      video_id: VIDEO_ID,
      program_id: PROGRAM_ID,
    });
  });

  it("rejects an ordinary Library video from a paid lesson", async () => {
    const { tables } = configureSave({
      id: VIDEO_ID,
      coach_id: CREATOR_ID,
      status: "ready",
      paid_program_exclusive: false,
    }, "one_time");

    const result = await saveProgramDay({}, dayForm(VIDEO_ID));

    expect(result.error).toBe("Choose one of your ready videos.");
    expect(tables).toEqual(["programs", "videos"]);
  });

  it("allows only a verified exclusive upload as a paid lesson video", async () => {
    const { inserted } = configureSave({
      id: VIDEO_ID,
      coach_id: CREATOR_ID,
      status: "ready",
      paid_program_exclusive: true,
    }, "monthly");

    const result = await saveProgramDay({}, dayForm(VIDEO_ID));

    expect(result).toEqual({ message: "Saved." });
    expect(inserted).toHaveBeenCalledWith(expect.objectContaining({ video_id: VIDEO_ID }));
  });
});

describe("startProgram paid access repair", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedAccount.mockResolvedValue({
      profile: { id: CREATOR_ID, role: "member" },
      email: "member@example.test",
    });
    mocks.createAdminClient.mockReturnValue({ rpc: mocks.adminRpc });
    mocks.adminRpc.mockResolvedValue({ data: "enrollment-id", error: null });
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`REDIRECT:${destination}`);
    });
  });

  it("reopens an unpublished paid purchase through the service-only, self-bound enrollment RPC", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "program_enrollments") return selection(null);
      if (table === "programs") return selection({
        id: PROGRAM_ID,
        pricing_mode: "one_time",
        published: false,
      });
      if (table === "program_access_grants") {
        const query = {
          select: vi.fn(() => query),
          eq: vi.fn(() => query),
          then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
            Promise.resolve({
              data: [{ source_type: "one_time", status: "active", paid_through: null }],
              error: null,
            }).then(resolve),
        };
        return query;
      }
      throw new Error(`Unexpected table ${table}`);
    });
    mocks.createClient.mockResolvedValue({ from: mocks.from });

    await expect(startProgram({}, startForm())).rejects.toThrow(
      `REDIRECT:/programs/${PROGRAM_ID}`,
    );
    expect(mocks.createAdminClient).toHaveBeenCalledOnce();
    expect(mocks.adminRpc).toHaveBeenCalledWith("ensure_program_enrollment", {
      target_program_id: PROGRAM_ID,
      target_member_id: CREATOR_ID,
    });
  });
});
