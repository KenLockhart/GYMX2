import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ rpc: mocks.rpc })),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode; [key: string]: unknown }) =>
    createElement("a", { href, ...props }, children),
}));

import ArmoryWaitlistAdminPage from "./page";

describe("Armory waitlist admin roster", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue(undefined);
    mocks.rpc.mockImplementation(async (name: string) => name === "list_armory_waitlist_requests"
      ? {
          data: [{
            request_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            item_id: "c40fc99b-48b9-4cce-8541-4cc253195a7b",
            item_title: "Synthetic Gym Shorts",
            contact_name: "Synthetic Person",
            email: "person@example.test",
            phone: "+12025550100",
            created_at: "2026-12-01T12:00:00.000Z",
          }],
          error: null,
        }
      : {
          data: [{
            request_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            status: "retry",
            attempt_count: 2,
            next_attempt_at: "2026-12-01T12:05:00.000Z",
            sent_at: null,
            failure_code: "ambiguous_provider_result",
          }],
          error: null,
        });
  });

  it("requires admin and renders a private roster from the authenticated RPC", async () => {
    const html = renderToStaticMarkup(await ArmoryWaitlistAdminPage());

    expect(mocks.requireAdmin).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("list_armory_waitlist_requests");
    expect(mocks.rpc).toHaveBeenCalledWith("list_armory_waitlist_email_status");
    expect(html).toContain("Synthetic Person");
    expect(html).toContain("person@example.test");
    expect(html).toContain("+12025550100");
    expect(html).toContain("No messages are sent from this page.");
    expect(html).toContain("Availability email");
    expect(html).toContain("retry");
  });

  it("does not read contact data when admin authorization fails", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("redirect"));

    await expect(ArmoryWaitlistAdminPage()).rejects.toThrow("redirect");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
