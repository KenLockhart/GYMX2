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

import { cancelProgramSubscriptionAction, createProgram, deleteProgram, saveProgramDay, setProgramDayDone, setProgramPublished, startProgram, updateProgram } from "./actions";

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

  it("rejects a forged intro from a different Library category", async () => {
    mocks.requireCoachOrAdmin.mockResolvedValue({ profile: { id: "coach-id", role: "coach" } });
    mocks.from.mockReturnValue(selection({
      id: VIDEO_ID,
      coach_id: "coach-id",
      status: "ready",
      category: "Nutrition",
      paid_program_exclusive: false,
    }));
    const data = form();
    data.set("intro_video_id", VIDEO_ID);

    await expect(createProgram({}, data)).resolves.toEqual({
      error: "Choose a ready Program video you own.",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("preserves the exact ready legacy intro when saving other program fields", async () => {
    mocks.requireCoachOrAdmin.mockResolvedValue({ profile: { id: "coach-id", role: "coach" } });
    mocks.from.mockImplementation((table: string) =>
      table === "programs"
        ? selection({
            coach_id: "coach-id",
            platform_owned: false,
            pricing_mode: "one_time",
            published: false,
            intro_video_id: VIDEO_ID,
          })
        : selection({
            id: VIDEO_ID,
            coach_id: "coach-id",
            status: "ready",
            category: "Nutrition",
            paid_program_exclusive: false,
          }),
    );
    const data = form();
    data.set("program_id", PROGRAM_ID);
    data.set("intro_video_id", VIDEO_ID);

    await expect(updateProgram({}, data)).resolves.toEqual({
      message: "Saved. New purchases will use the updated offer.",
    });
    expect(mocks.rpc).toHaveBeenCalledWith("create_or_update_program_studio", expect.objectContaining({
      target_program_id: PROGRAM_ID,
      target_intro_video_id: VIDEO_ID,
    }));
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
              data: [{ program_id: PROGRAM_ID, member_id: CREATOR_ID, source_type: "one_time", status: "active", paid_through: null }],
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

function listSelection(data: unknown[]) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
      Promise.resolve({ data, error: null }).then(resolve),
  };
  return query;
}

function configureStart(options: {
  role: "member" | "coach" | "admin";
  enrollment?: unknown;
  grants?: unknown[];
  published?: boolean;
}) {
  mocks.requireAuthenticatedAccount.mockResolvedValue({
    profile: { id: CREATOR_ID, role: options.role },
    email: "owner@example.test",
  });
  mocks.from.mockImplementation((table: string) => {
    if (table === "program_enrollments") return selection(options.enrollment ?? null);
    if (table === "programs") return selection({
      id: PROGRAM_ID,
      pricing_mode: "monthly",
      published: options.published ?? true,
    });
    if (table === "program_access_grants") return listSelection(options.grants ?? []);
    throw new Error(`Unexpected table ${table}`);
  });
  mocks.createClient.mockResolvedValue({ from: mocks.from });
  mocks.startProgramCheckout.mockResolvedValue({ url: "https://checkout.example.test/session" });
}

describe("role continuity for owned Programs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminClient.mockReturnValue({ rpc: mocks.adminRpc });
    mocks.adminRpc.mockResolvedValue({ data: "enrollment-id", error: null });
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`REDIRECT:${destination}`);
    });
  });

  it.each(["coach", "admin"] as const)("lets the same %s account resume its active purchase", async (role) => {
    configureStart({
      role,
      grants: [{
        program_id: PROGRAM_ID,
        member_id: CREATOR_ID,
        source_type: "monthly",
        status: "active",
        paid_through: new Date(Date.now() + 60_000).toISOString(),
      }],
    });

    await expect(startProgram({}, startForm())).rejects.toThrow(`REDIRECT:/programs/${PROGRAM_ID}`);
    expect(mocks.adminRpc).toHaveBeenCalledWith("ensure_program_enrollment", {
      target_program_id: PROGRAM_ID,
      target_member_id: CREATOR_ID,
    });
    expect(mocks.startProgramCheckout).not.toHaveBeenCalled();
  });

  it("does not allow a coach to reopen a held or expired enrollment", async () => {
    configureStart({
      role: "coach",
      enrollment: { id: "owned-enrollment", program_id: PROGRAM_ID, member_id: CREATOR_ID },
      grants: [{
        program_id: PROGRAM_ID,
        member_id: CREATOR_ID,
        source_type: "monthly",
        status: "held",
        paid_through: new Date(Date.now() + 60_000).toISOString(),
      }],
    });
    await expect(startProgram({}, startForm())).resolves.toMatchObject({ error: expect.any(String) });
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.startProgramCheckout).not.toHaveBeenCalled();

    configureStart({
      role: "coach",
      enrollment: { id: "owned-enrollment", program_id: PROGRAM_ID, member_id: CREATOR_ID },
      grants: [{
        program_id: PROGRAM_ID,
        member_id: CREATOR_ID,
        source_type: "monthly",
        status: "active",
        paid_through: "2026-01-01T00:00:00.000Z",
      }],
    });
    await expect(startProgram({}, startForm())).resolves.toMatchObject({ error: expect.any(String) });
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.startProgramCheckout).not.toHaveBeenCalled();
  });

  it("lets a current member retry checkout after an expired enrollment", async () => {
    configureStart({
      role: "member",
      enrollment: { id: "owned-enrollment", program_id: PROGRAM_ID, member_id: CREATOR_ID },
      grants: [{
        program_id: PROGRAM_ID,
        member_id: CREATOR_ID,
        source_type: "monthly",
        status: "active",
        paid_through: "2026-01-01T00:00:00.000Z",
      }],
    });

    await expect(startProgram({}, startForm())).rejects.toThrow("REDIRECT:https://checkout.example.test/session");
    expect(mocks.startProgramCheckout).toHaveBeenCalledWith(
      { id: CREATOR_ID, email: "owner@example.test" }, PROGRAM_ID,
    );
  });

  it("does not let a coach start a new purchase through the member checkout path", async () => {
    configureStart({ role: "coach", published: true });

    await expect(startProgram({}, startForm())).resolves.toMatchObject({ error: "Only members can start a program." });
    expect(mocks.startProgramCheckout).not.toHaveBeenCalled();
  });

  it.each(["coach", "admin"] as const)("allows %s role to cancel only its authenticated account's subscription", async (role) => {
    mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: CREATOR_ID, role } });
    mocks.cancelProgramSubscription.mockResolvedValue({ message: "Cancellation scheduled." });
    const data = startForm();

    await expect(cancelProgramSubscriptionAction({}, data)).resolves.toEqual({ message: "Cancellation scheduled." });
    expect(mocks.cancelProgramSubscription).toHaveBeenCalledWith(CREATOR_ID, PROGRAM_ID);
  });

  it("never accepts a different buyer ID from submitted form data", async () => {
    mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: OTHER_ID, role: "coach" } });
    mocks.cancelProgramSubscription.mockResolvedValue({ error: "Subscription unavailable." });
    const data = startForm();
    data.set("member_id", CREATOR_ID);

    await expect(cancelProgramSubscriptionAction({}, data)).resolves.toEqual({ error: "Subscription unavailable." });
    expect(mocks.cancelProgramSubscription).toHaveBeenCalledWith(OTHER_ID, PROGRAM_ID);
    expect(mocks.cancelProgramSubscription).not.toHaveBeenCalledWith(CREATOR_ID, PROGRAM_ID);
  });

  it("keeps progress writes bound to a promoted account's own enrollment", async () => {
    mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: CREATOR_ID, role: "coach" } });
    const insert = vi.fn(async () => ({ error: null }));
    mocks.from.mockReturnValue({ insert });
    mocks.createClient.mockResolvedValue({ from: mocks.from });
    const data = new FormData();
    data.set("enrollment_id", PROGRAM_ID);
    data.set("day_id", VIDEO_ID);
    data.set("program_id", PROGRAM_ID);
    data.set("done", "true");

    await expect(setProgramDayDone({}, data)).resolves.toEqual({ message: "Nice work! +3 points." });
    expect(insert).toHaveBeenCalledWith({
      enrollment_id: PROGRAM_ID,
      day_id: VIDEO_ID,
      member_id: CREATOR_ID,
    });
  });
});

describe("creator-facing program status errors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireCoachOrAdmin.mockResolvedValue({
      profile: { id: CREATOR_ID, role: "coach" },
    });
  });

  function statusForm(published: boolean) {
    const data = new FormData();
    data.set("program_id", PROGRAM_ID);
    data.set("published", String(published));
    return data;
  }

  function withPublishError(message: string, code = "22023") {
    mocks.from.mockReturnValue(selection({ coach_id: CREATOR_ID, platform_owned: false }));
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message } });
    mocks.createClient.mockResolvedValue({ from: mocks.from, rpc: mocks.rpc });
  }

  it("explains that a program with members or purchases can't be deleted", async () => {
    const programs = {
      ...selection({ coach_id: CREATOR_ID, platform_owned: false, pricing_mode: "one_time" }),
      delete: vi.fn(() => deletion),
    };
    const deletion = {
      eq: vi.fn(() => deletion),
      then: (resolve: (value: unknown) => unknown) =>
        resolve({ error: { code: "23503", message: "programs with enrollments or purchases cannot be deleted" } }),
    };
    mocks.from.mockReturnValue(programs);
    mocks.createClient.mockResolvedValue({ from: mocks.from, rpc: mocks.rpc });
    const data = new FormData();
    data.set("program_id", PROGRAM_ID);

    await expect(deleteProgram({}, data)).resolves.toEqual({
      error: "Members have started or bought this program, so it can't be deleted. Unpublish it to stop new sales.",
    });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("says a lesson is missing when publishing an empty program", async () => {
    withPublishError("add at least one lesson before publishing");
    await expect(setProgramPublished({}, statusForm(true))).resolves.toEqual({
      error: "Add at least one lesson before publishing this program.",
    });
  });

  it("says which lesson videos block publishing", async () => {
    withPublishError("replace unverified lesson videos before publishing");
    await expect(setProgramPublished({}, statusForm(true))).resolves.toEqual({
      error: "Each lesson video must be a private upload for this paid program. Replace the other videos before publishing.",
    });
  });

  it("keeps the Nutritionist approval message for that refusal only", async () => {
    withPublishError("Current nutrition education approval required to publish", "42501");
    await expect(setProgramPublished({}, statusForm(true))).resolves.toEqual({
      error: "Current nutrition education approval is required to publish from a Nutritionist-only workspace.",
    });
  });

  it("does not ask for lessons when unpublishing fails", async () => {
    withPublishError("not authorized", "42501");
    await expect(setProgramPublished({}, statusForm(false))).resolves.toEqual({
      error: "We couldn't unpublish the program. Please try again.",
    });
  });
});
