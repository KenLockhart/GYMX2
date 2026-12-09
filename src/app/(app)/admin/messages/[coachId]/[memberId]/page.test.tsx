import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const COACH = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  messageResult: null as unknown,
  orders: [] as unknown[][],
}));

vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/message-photos", () => ({ loadMessagePhotos: async () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const result =
        table === "messages"
          ? mocks.messageResult
          : table === "profiles"
            ? { data: [{ id: COACH, display_name: "Coach Kim" }, { id: MEMBER, display_name: "Member Lee" }], error: null }
            : { data: { coach_id: COACH }, error: null };
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        order: (...args: unknown[]) => (table === "messages" && mocks.orders.push(args), builder),
        limit: () => builder,
        maybeSingle: () => builder,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
      };
      return builder;
    },
  }),
}));

import ReviewConversationPage from "./page";

const message = (n: number) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  coach_id: COACH,
  member_id: MEMBER,
  sender_id: n % 2 ? COACH : MEMBER,
  body: `message ${n}`,
  read_at: null,
  created_at: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(),
});

const render = async () =>
  renderToStaticMarkup(
    await ReviewConversationPage({
      params: Promise.resolve({ coachId: COACH, memberId: MEMBER }),
      searchParams: Promise.resolve({}),
    }),
  );

describe("Admin conversation review", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.orders = [];
    mocks.requireAdmin.mockResolvedValue({ profile: { role: "admin" } });
  });

  it("reads the newest messages and shows them oldest first, with the full count", async () => {
    // The newest three of five, as the database returns them (newest first).
    mocks.messageResult = { data: [message(5), message(4), message(3)], error: null, count: 5 };
    const html = await render();
    expect(mocks.orders[0]).toEqual(["created_at", { ascending: false }]);
    expect(html.indexOf("message 3")).toBeLessThan(html.indexOf("message 5"));
    expect(html).toContain("5 messages");
    expect(html).toContain("Showing the newest 3 of 5 messages");
  });

  it("doesn't add the note when every message is shown", async () => {
    mocks.messageResult = { data: [message(2), message(1)], error: null, count: 2 };
    const html = await render();
    expect(html).toContain("2 messages");
    expect(html).not.toContain("Showing the newest");
  });
});
