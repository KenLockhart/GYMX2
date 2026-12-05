import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { messages } from "@/i18n/messages";
import { requireAccount } from "@/lib/auth";
import { loadDailyFuelAssignmentOptions } from "@/lib/member-daily-fuel-data";
import { isStreamConfigured } from "@/lib/stream";
import { createClient } from "@/lib/supabase/server";
import { VideoPlayer } from "@/components/video-player";
import { DailyFuelAssignmentForm } from "@/components/daily-fuel-assignment-form";
import VideoPage from "./page";

const mocks = vi.hoisted(() => ({
  getT: vi.fn(),
  requireAccount: vi.fn(),
  loadDailyFuelAssignmentOptions: vi.fn(),
  isStreamConfigured: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  getPlayerUrl: vi.fn(),
  getActiveVideoThumbnailUrl: vi.fn(),
  role: "admin" as "admin" | "coach" | "member",
  locale: "en" as "en" | "es",
  videoStatus: "ready" as "ready" | "processing",
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/i18n/server", () => ({ getT: mocks.getT }));
vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/member-daily-fuel-data", () => ({
  loadDailyFuelAssignmentOptions: mocks.loadDailyFuelAssignmentOptions,
}));
vi.mock("@/lib/stream", () => ({
  getPlayerUrl: mocks.getPlayerUrl,
  isStreamConfigured: mocks.isStreamConfigured,
}));
vi.mock("@/lib/video-thumbnail-read", () => ({ getActiveVideoThumbnailUrl: mocks.getActiveVideoThumbnailUrl }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

const mockGetT = vi.mocked(mocks.getT);
const mockRequireAccount = vi.mocked(requireAccount);
const mockLoadAssignment = vi.mocked(loadDailyFuelAssignmentOptions);
const mockStreamConfigured = vi.mocked(isStreamConfigured);
const mockCreateClient = vi.mocked(createClient);

function findAssignmentForm(
  page: ReactElement<{ children?: ReactNode }>,
): ReactElement<ComponentProps<typeof DailyFuelAssignmentForm>> | undefined {
  const form = Children.toArray(page.props.children).find(
    (child) => isValidElement(child) && child.type === DailyFuelAssignmentForm,
  );
  return form as
    | ReactElement<ComponentProps<typeof DailyFuelAssignmentForm>>
    | undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.role = "admin";
  mocks.locale = "en";
  mocks.videoStatus = "ready";
  mocks.getActiveVideoThumbnailUrl.mockReset();
  mockGetT.mockImplementation(async () => messages[mocks.locale]);
  mockRequireAccount.mockImplementation(async () => ({
    profile: { id: "viewer-id", role: mocks.role },
  } as never));
  mockStreamConfigured.mockReturnValue(false);
  mockLoadAssignment.mockResolvedValue({
    videoReady: true,
    members: [{ id: "member-id", name: "Ada Member" }],
    error: false,
  });
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockImplementation(async () => ({
      data: {
        id: "video-id",
        title: "Test video",
        description: null,
        status: mocks.videoStatus,
        coach: { display_name: "Test coach" },
      },
      error: null,
    })),
  };
  mockCreateClient.mockResolvedValue({ from: vi.fn(() => query) } as never);
});

describe("library video page client props", () => {
  it("keeps the authorized player when custom thumbnail signing fails", async () => {
    mocks.isStreamConfigured.mockReturnValue(true);
    mocks.getPlayerUrl.mockResolvedValue("https://stream.example.test/signed-player");
    mocks.getActiveVideoThumbnailUrl.mockRejectedValue(new Error("private storage unavailable"));
    const adminQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: {
          id: "video-id",
          coach_id: "coach-id",
          cloudflare_uid: "opaque-stream-uid",
          thumbnail_path: "coach-id/library/video-id/upload.webp",
          paid_program_exclusive: false,
        },
        error: null,
      }),
    };
    mocks.createAdminClient.mockReturnValue({ from: vi.fn(() => adminQuery) } as never);

    const page = await VideoPage({ params: Promise.resolve({ id: "video-id" }) });
    const player = Children.toArray(page.props.children).find(
      (child) => isValidElement(child) && child.type === VideoPlayer,
    );

    expect(mocks.getPlayerUrl).toHaveBeenCalledWith("opaque-stream-uid");
    expect(mocks.getActiveVideoThumbnailUrl).toHaveBeenCalledWith({
      scope: { kind: "library", ownerId: "coach-id", videoId: "video-id" },
      path: "coach-id/library/video-id/upload.webp",
    });
    expect(player).toMatchObject({
      props: {
        playerUrl: "https://stream.example.test/signed-player",
        posterUrl: null,
      },
    });
  });

  it.each([
    ["admin", "en"],
    ["admin", "es"],
    ["coach", "en"],
    ["coach", "es"],
  ] as const)(
    "passes only serializable, localized assignment labels for %s in %s",
    async (role, locale) => {
      mocks.role = role;
      mocks.locale = locale;
      const page = await VideoPage({ params: Promise.resolve({ id: "video-id" }) });
      const form = findAssignmentForm(page);

      expect(form).toBeDefined();
      if (!form) throw new Error("Assignment form was not rendered.");

      // These are the exact props React will serialize for the client entry component.
      const clientProps = form.props;
      const serializedProps = JSON.parse(JSON.stringify(clientProps));
      expect(serializedProps).toEqual(clientProps);
      expect(Object.values(clientProps.copy).every((value) => typeof value === "string")).toBe(true);
      expect(clientProps.copy).toEqual({
        dailyFuelAssignmentTitle: messages[locale].library.dailyFuelAssignmentTitle,
        dailyFuelAssignmentHint: messages[locale].library.dailyFuelAssignmentHint,
        dailyFuelAssigned: messages[locale].library.dailyFuelAssigned,
        dailyFuelNotReady: messages[locale].library.dailyFuelNotReady,
        dailyFuelAssignmentError: messages[locale].library.dailyFuelAssignmentError,
        dailyFuelNoMembers: messages[locale].library.dailyFuelNoMembers,
        dailyFuelMember: messages[locale].library.dailyFuelMember,
        dailyFuelChooseMember: messages[locale].library.dailyFuelChooseMember,
        saving: messages[locale].library.saving,
        dailyFuelAssign: messages[locale].library.dailyFuelAssign,
      });
      expect(clientProps.copy).not.toHaveProperty("savedRemoveConfirm");
      expect(clientProps.copy.dailyFuelAssignmentTitle).toBe(
        messages[locale].library.dailyFuelAssignmentTitle,
      );
    },
  );

  it.each(["en", "es"] as const)(
    "does not render the assignment client boundary for members in %s",
    async (locale) => {
      mocks.role = "member";
      mocks.locale = locale;
      const page = await VideoPage({ params: Promise.resolve({ id: "video-id" }) });

      expect(findAssignmentForm(page)).toBeUndefined();
      expect(mockLoadAssignment).not.toHaveBeenCalled();
    },
  );

  it("skips assignment props while video processing is incomplete", async () => {
    mocks.videoStatus = "processing";
    const page = await VideoPage({ params: Promise.resolve({ id: "video-id" }) });

    expect(findAssignmentForm(page)).toBeUndefined();
    expect(mockLoadAssignment).not.toHaveBeenCalled();
  });
});
