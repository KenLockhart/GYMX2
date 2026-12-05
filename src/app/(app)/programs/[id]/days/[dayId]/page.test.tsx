import { beforeEach, describe, expect, it, vi } from "vitest";
import { Children, isValidElement } from "react";
import { VideoPlayer } from "@/components/video-player";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedAccount: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  isStreamConfigured: vi.fn(),
  getPlayerUrl: vi.fn(),
  getProgramPlayerUrl: vi.fn(),
  getActiveVideoThumbnailUrl: vi.fn(),
  getT: vi.fn(),
  todayKey: vi.fn(),
  notFound: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuthenticatedAccount: mocks.requireAuthenticatedAccount }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock("@/lib/stream", () => ({
  isStreamConfigured: mocks.isStreamConfigured,
  getPlayerUrl: mocks.getPlayerUrl,
  getProgramPlayerUrl: mocks.getProgramPlayerUrl,
}));
vi.mock("@/lib/video-thumbnail-read", () => ({
  getActiveVideoThumbnailUrl: mocks.getActiveVideoThumbnailUrl,
}));
vi.mock("@/i18n/server", () => ({ getT: mocks.getT }));
vi.mock("@/lib/reminders", () => ({ todayKey: mocks.todayKey }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));

import ProgramDayVideoPage from "./page";

const PROGRAM_ID = "10000000-0000-4000-8000-000000000001";
const DAY_ID = "20000000-0000-4000-8000-000000000002";
const VIDEO_ID = "30000000-0000-4000-8000-000000000003";
const CREATOR_ID = "40000000-0000-4000-8000-000000000004";
const MEMBER_ID = "50000000-0000-4000-8000-000000000005";
const OTHER_ID = "60000000-0000-4000-8000-000000000006";
const PROGRAM = {
  id: PROGRAM_ID,
  coach_id: CREATOR_ID,
  title: "Foundation",
  published: true,
  pricing_mode: null,
};
const DAY = {
  id: DAY_ID,
  program_id: PROGRAM_ID,
  day_number: 1,
  title: "Day One",
  instructions: "Start slowly.",
  video_id: VIDEO_ID,
};
const ENROLLMENT = {
  id: "70000000-0000-4000-8000-000000000007",
  program_id: PROGRAM_ID,
  member_id: MEMBER_ID,
  started_on: "2026-11-18",
};
const VIDEO = {
  id: VIDEO_ID,
  coach_id: CREATOR_ID,
  title: "Day One Video",
  description: "A private program lesson.",
  cloudflare_uid: "cloudflare-uid",
  status: "ready",
  paid_program_exclusive: false,
};

type QueryRecord = { table: string; filters: [string, unknown][] };

const userRows = new Map<string, unknown>();
const adminRows = new Map<string, unknown>();
let userQueries: QueryRecord[];
let adminQueries: QueryRecord[];
let viewer: { id: string; role: "member" | "coach" | "admin" | "moderator" };

function clientFor(rows: Map<string, unknown>, queries: QueryRecord[]) {
  return {
    from(table: string) {
      const record: QueryRecord = { table, filters: [] };
      queries.push(record);
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn((column: string, value: unknown) => {
          record.filters.push([column, value]);
          return query;
        }),
        maybeSingle: vi.fn(async () => ({ data: rows.get(table) ?? null, error: null })),
        then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
          Promise.resolve({ data: rows.get(table) ?? [], error: null }).then(resolve),
      };
      return query;
    },
  };
}

function callPage() {
  return ProgramDayVideoPage({
    params: Promise.resolve({ id: PROGRAM_ID, dayId: DAY_ID }),
  });
}

describe("program day playback route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    userRows.clear();
    adminRows.clear();
    userQueries = [];
    adminQueries = [];
    viewer = { id: MEMBER_ID, role: "member" };
    userRows.set("programs", PROGRAM);
    userRows.set("program_days", DAY);
    userRows.set("program_enrollments", ENROLLMENT);
    adminRows.set("videos", VIDEO);
    mocks.requireAuthenticatedAccount.mockImplementation(async () => ({ profile: viewer }));
    mocks.createClient.mockImplementation(async () =>
      clientFor(userRows, userQueries),
    );
    mocks.createAdminClient.mockImplementation(() =>
      clientFor(adminRows, adminQueries),
    );
    mocks.isStreamConfigured.mockReturnValue(true);    mocks.getT.mockResolvedValue({
      programs: { back: "Back to program", dayTitle: (number: number, title: string) => `Day ${number}: ${title}` },
      library: { cantPlay: "This video cannot play right now." },
    });
    mocks.getPlayerUrl.mockResolvedValue(
      "https://customer.example.test/signed-token/iframe",
    );
    mocks.getProgramPlayerUrl.mockResolvedValue(
      "https://customer.example.test/program-token/iframe",
    );
    mocks.getActiveVideoThumbnailUrl.mockResolvedValue(null);
    mocks.getT.mockResolvedValue({
      programs: {
        back: "Back to program",
        dayTitle: (number: number, title: string) => `Day ${number}: ${title}`,
      },
      library: { cantPlay: "This video cannot play right now." },
    });
    mocks.todayKey.mockReturnValue("2026-11-18");
    mocks.notFound.mockImplementation(() => {
      throw new Error("NEXT_NOT_FOUND");
    });
  });

  it("signs only the ready video attached to the exact visible, unlocked member day", async () => {
    await callPage();

    expect(mocks.getPlayerUrl).toHaveBeenCalledOnce();
    expect(mocks.getPlayerUrl).toHaveBeenCalledWith("cloudflare-uid");
    expect(userQueries[0]).toMatchObject({
      table: "programs",
      filters: [["id", PROGRAM_ID]],
    });
    expect(userQueries[1]).toMatchObject({
      table: "program_days",
      filters: [
        ["id", DAY_ID],
        ["program_id", PROGRAM_ID],
      ],
    });
    expect(userQueries[2]).toMatchObject({
      table: "program_enrollments",
      filters: [
        ["program_id", PROGRAM_ID],
        ["member_id", MEMBER_ID],
      ],
    });
    expect(adminQueries[0]).toMatchObject({
      table: "videos",
      filters: [
        ["id", VIDEO_ID],
        ["coach_id", CREATOR_ID],
        ["status", "ready"],
      ],
    });
  });

  it("keeps authorized Program playback when custom thumbnail signing fails", async () => {
    mocks.getActiveVideoThumbnailUrl.mockRejectedValue(new Error("private storage unavailable"));

    const page = await callPage();
    const player = Children.toArray(page.props.children).find(
      (child) => isValidElement(child) && child.type === VideoPlayer,
    );

    expect(mocks.getPlayerUrl).toHaveBeenCalledWith("cloudflare-uid");
    expect(mocks.getActiveVideoThumbnailUrl).toHaveBeenCalledWith({
      scope: { kind: "library", ownerId: CREATOR_ID, videoId: VIDEO_ID },
      path: undefined,
    });
    expect(player).toMatchObject({
      props: {
        playerUrl: "https://customer.example.test/signed-token/iframe",
        posterUrl: null,
      },
    });
  });

  it("does not sign or load a video for an unenrolled member", async () => {
    userRows.set("program_enrollments", null);

    await expect(callPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(adminQueries).toHaveLength(0);
    expect(mocks.getPlayerUrl).not.toHaveBeenCalled();
  });

  it("rejects a locked day before loading its private video", async () => {
    userRows.set("program_days", {
      ...DAY,
      day_number: 2,
    });

    await expect(callPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(adminQueries).toHaveLength(0);
    expect(mocks.getPlayerUrl).not.toHaveBeenCalled();
    expect(mocks.getActiveVideoThumbnailUrl).not.toHaveBeenCalled();
  });

  it("rejects programs hidden from this signed-in viewer", async () => {
    userRows.set("programs", null);

    await expect(callPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(userQueries.map(({ table }) => table)).toEqual(["programs"]);
    expect(adminQueries).toHaveLength(0);
  });

  it("rejects a day returned for another program", async () => {
    userRows.set("program_days", {
      ...DAY,
      program_id: OTHER_ID,
    });

    await expect(callPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(adminQueries).toHaveLength(0);
  });

  it("rejects an enrollment that belongs to another member", async () => {
    userRows.set("program_enrollments", {
      ...ENROLLMENT,
      member_id: OTHER_ID,
    });

    await expect(callPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(adminQueries).toHaveLength(0);
    expect(mocks.getPlayerUrl).not.toHaveBeenCalled();
  });

  it.each([
    ["another creator's video", { coach_id: OTHER_ID, status: "ready" }],
    ["a video that is not ready", { coach_id: CREATOR_ID, status: "processing" }],
    ["a different video id", { id: OTHER_ID, coach_id: CREATOR_ID, status: "ready" }],
  ])("rejects %s", async (_name, override) => {
    adminRows.set("videos", {
      ...VIDEO,
      ...override,
    });

    await expect(callPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.getPlayerUrl).not.toHaveBeenCalled();
  });

  it("lets the creator preview an unpublished day without member enrollment", async () => {
    viewer = { id: CREATOR_ID, role: "coach" };
    userRows.set("programs", {
      ...PROGRAM,
      published: false,
    });

    await callPage();

    expect(userQueries.some(({ table }) => table === "program_enrollments")).toBe(
      false,
    );
    expect(mocks.getPlayerUrl).toHaveBeenCalledWith("cloudflare-uid");
  });

  it("lets admins preview a program without member enrollment", async () => {
    viewer = { id: OTHER_ID, role: "admin" };

    await callPage();

    expect(userQueries.some(({ table }) => table === "program_enrollments")).toBe(
      false,
    );
    expect(mocks.getPlayerUrl).toHaveBeenCalledWith("cloudflare-uid");
  });

  it("uses exact lesson authorization for exclusive paid media", async () => {
    userRows.set("programs", { ...PROGRAM, pricing_mode: "one_time" });    userRows.set("program_access_grants", [{
      program_id: PROGRAM_ID,
      member_id: MEMBER_ID,
      source_type: "one_time",
      status: "active",
      paid_through: null,
    }]);
    adminRows.set("videos", { ...VIDEO, paid_program_exclusive: true });

    await callPage();

    expect(mocks.getProgramPlayerUrl).toHaveBeenCalledWith("cloudflare-uid", {
      programId: PROGRAM_ID,
      dayId: DAY_ID,
      videoId: VIDEO_ID,
      viewerId: MEMBER_ID,
    });
    expect(mocks.getPlayerUrl).not.toHaveBeenCalled();
  });

  it("signs an exclusive paid poster only after the exact released-day token succeeds", async () => {
    const posterPath = `${CREATOR_ID}/library/${VIDEO_ID}/70000000-0000-4000-8000-000000000007.webp`;
    adminRows.set("videos", { ...VIDEO, paid_program_exclusive: true, thumbnail_path: posterPath });
    userRows.set("programs", { ...PROGRAM, pricing_mode: "one_time" });
    userRows.set("program_access_grants", [{
      program_id: PROGRAM_ID,
      member_id: MEMBER_ID,
      source_type: "one_time",
      status: "active",
      paid_through: null,
    }]);
    mocks.getActiveVideoThumbnailUrl.mockResolvedValue("https://storage.example/private-poster");

    await callPage();

    expect(mocks.getProgramPlayerUrl).toHaveBeenCalledWith("cloudflare-uid", {
      programId: PROGRAM_ID,
      dayId: DAY_ID,
      videoId: VIDEO_ID,
      viewerId: MEMBER_ID,
    });
    expect(mocks.getActiveVideoThumbnailUrl).toHaveBeenCalledWith({
      scope: { kind: "library", ownerId: CREATOR_ID, videoId: VIDEO_ID },
      path: posterPath,
    });
  });

  it("does not use the generic Library token for paid lessons with unverified media", async () => {
    userRows.set("programs", { ...PROGRAM, pricing_mode: "monthly" });
    adminRows.set("videos", { ...VIDEO, paid_program_exclusive: false });

    await expect(callPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.getProgramPlayerUrl).not.toHaveBeenCalled();
    expect(mocks.getPlayerUrl).not.toHaveBeenCalled();
  });
});

describe("promoted buyer day playback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    userRows.clear();
    adminRows.clear();
    userQueries = [];
    adminQueries = [];
    viewer = { id: MEMBER_ID, role: "coach" };
    userRows.set("programs", { ...PROGRAM, pricing_mode: "one_time" });    userRows.set("program_access_grants", [{
      program_id: PROGRAM_ID,
      member_id: MEMBER_ID,
      source_type: "one_time",
      status: "active",
      paid_through: null,
    }]);
    userRows.set("program_days", DAY);
    userRows.set("program_enrollments", ENROLLMENT);
    userRows.set("program_access_grants", [{
      program_id: PROGRAM_ID,
      member_id: MEMBER_ID,
      source_type: "one_time",
      status: "active",
      paid_through: null,
    }]);
    adminRows.set("videos", { ...VIDEO, paid_program_exclusive: true });
    mocks.requireAuthenticatedAccount.mockImplementation(async () => ({ profile: viewer }));
    mocks.createClient.mockImplementation(async () => clientFor(userRows, userQueries));
    mocks.createAdminClient.mockImplementation(() => clientFor(adminRows, adminQueries));
    mocks.isStreamConfigured.mockReturnValue(true);    mocks.getT.mockResolvedValue({
      programs: { back: "Back to program", dayTitle: (number: number, title: string) => `Day ${number}: ${title}` },
      library: { cantPlay: "This video cannot play right now." },
    });
    mocks.getProgramPlayerUrl.mockResolvedValue("https://customer.example.test/program-token/iframe");
    mocks.todayKey.mockReturnValue("2026-11-18");
    mocks.notFound.mockImplementation(() => { throw new Error("NEXT_NOT_FOUND"); });
  });

  it("signs a paid lesson for the promoted viewer's own active grant and enrollment", async () => {
    await callPage();

    expect(mocks.getProgramPlayerUrl).toHaveBeenCalledWith("cloudflare-uid", {
      programId: PROGRAM_ID,
      dayId: DAY_ID,
      videoId: VIDEO_ID,
      viewerId: MEMBER_ID,
    });
  });

  it.each([
    ["held", "2026-12-03T00:00:00.000Z"],
    ["active", "2026-01-01T00:00:00.000Z"],
  ])("denies a promoted viewer with %s or expired access", async (status, paidThrough) => {
    userRows.set("programs", { ...PROGRAM, pricing_mode: "monthly" });
    userRows.set("program_access_grants", [{
      program_id: PROGRAM_ID,
      member_id: MEMBER_ID,
      source_type: "monthly",
      status,
      paid_through: paidThrough,
    }]);

    await expect(callPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(adminQueries).toHaveLength(0);
    expect(mocks.getProgramPlayerUrl).not.toHaveBeenCalled();
  });

  it("denies another account even if a query unexpectedly returns a foreign enrollment and grant", async () => {
    userRows.set("program_enrollments", { ...ENROLLMENT, member_id: OTHER_ID });
    userRows.set("program_access_grants", [{
      program_id: PROGRAM_ID,
      member_id: OTHER_ID,
      source_type: "one_time",
      status: "active",
      paid_through: null,
    }]);

    await expect(callPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(adminQueries).toHaveLength(0);
  });
});
