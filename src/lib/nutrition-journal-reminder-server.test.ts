import { beforeEach, describe, expect, it, vi } from "vitest";
import { runNutritionJournalReminders } from "./nutrition-journal-reminder-server";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  isEmailConfigured: vi.fn(),
  loadRecipient: vi.fn(),
  sendEmail: vi.fn(),
  getSiteUrl: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock("@/lib/supabase/env", () => ({
  getSiteUrl: mocks.getSiteUrl,
}));
vi.mock("@/lib/email", () => ({
  isEmailConfigured: mocks.isEmailConfigured,
  loadRecipient: mocks.loadRecipient,
  sendEmail: mocks.sendEmail,
}));

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const claimed = new Set<string>();
const deniedAtClaim = new Set<string>();
let preferenceCursors: (string | null)[] = [];

function fakeQuery(table: string) {
  const equals: [string, unknown][] = [];
  const greaterThan: [string, unknown][] = [];
  const inValues: [string, unknown[]][] = [];
  const isValues: [string, unknown][] = [];
  let orderedBy: string | null = null;
  let maximum = Number.POSITIVE_INFINITY;

  const query: Record<string, (...args: never[]) => unknown> = {};
  const chain = query as unknown as {
    select: (...args: unknown[]) => typeof query;
    eq: (field: string, value: unknown) => typeof query;
    gt: (field: string, value: unknown) => typeof query;
    in: (field: string, values: unknown[]) => typeof query;
    is: (field: string, value: unknown) => typeof query;
    order: (field: string) => typeof query;
    limit: (value: number) => typeof query;
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise<unknown>;
  };

  chain.select = () => chain;
  chain.eq = (field, value) => {
    equals.push([field, value]);
    return chain;
  };
  chain.gt = (field, value) => {
    greaterThan.push([field, value]);
    if (table === "nutrition_journal_preferences" && field === "owner_id") {
      preferenceCursors.push(String(value));
    }
    return chain;
  };
  chain.in = (field, values) => {
    inValues.push([field, values]);
    return chain;
  };
  chain.is = (field, value) => {
    isValues.push([field, value]);
    return chain;
  };
  chain.order = (field) => {
    orderedBy = field;
    return chain;
  };
  chain.limit = (value) => {
    maximum = value;
    return chain;
  };
  chain.then = (resolve, reject) => {
    let result = [...(tables[table] ?? [])];
    for (const [field, value] of equals) result = result.filter((row) => row[field] === value);
    for (const [field, value] of greaterThan) result = result.filter((row) => {
      const actual = row[field];
      if (typeof actual === "number" && typeof value === "number") return actual > value;
      return String(actual) > String(value);
    });
    for (const [field, values] of inValues) result = result.filter((row) => values.includes(row[field]));
    for (const [field, value] of isValues) result = result.filter((row) => row[field] === value);
    if (orderedBy) result.sort((left, right) => String(left[orderedBy!]).localeCompare(String(right[orderedBy!])));
    result = result.slice(0, maximum);
    return Promise.resolve({ data: result, error: null }).then(resolve, reject);
  };
  return query;
}

function installDefaultRows() {
  const ids = [
    "member-send",
    "member-fail",
    "member-note-only",
    "member-has-entry",
    "member-expired",
    "member-deleting",
    "member-opted-out",
    "member-global-off",
    "member-test-entitled",
    "coach",
    "member-disabled",
  ];
  tables.nutrition_journal_preferences = ids.map((owner_id) => ({
    owner_id,
    daily_reminder_enabled: owner_id !== "member-disabled",
  }));
  tables.profiles = ids.map((id) => ({
    id,
    role: id === "coach" ? "coach" : "member",
  }));
  tables.nutrition_journal_days = [
    { owner_id: "member-has-entry", entry_date: "2026-12-16", entry_count: 1 },
    { owner_id: "member-note-only", entry_date: "2026-12-16", entry_count: 0 },
  ];
  tables.platform_memberships = [];
  tables.platform_test_entitlements = [];
  tables.platform_membership_deletion_locks = [];
}

describe("nutrition journal reminder delivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(tables)) delete tables[key];
    claimed.clear();
    deniedAtClaim.clear();
    preferenceCursors = [];
    installDefaultRows();

    mocks.from.mockImplementation((table: string) => fakeQuery(table));
    mocks.isEmailConfigured.mockReturnValue(true);
    mocks.getSiteUrl.mockReturnValue("https://gymx2.example.test");
    mocks.loadRecipient.mockImplementation(async (userId: string) => ({
      email: userId + "@example.test",
      name: "Member",
      wantsUpdates: userId !== "member-global-off",
      locale: userId === "member-fail" ? "es" : "en",
    }));
    deniedAtClaim.add("member-expired");
    deniedAtClaim.add("member-deleting");
    deniedAtClaim.add("member-opted-out");
    mocks.rpc.mockImplementation(async (name: string, args: { p_user_id: string; p_day: string }) => {
      if (name !== "claim_nutrition_journal_reminder") return { data: null, error: { message: "unexpected RPC" } };
      if (deniedAtClaim.has(args.p_user_id)) return { data: false, error: null };
      const key = args.p_user_id + ":" + args.p_day;
      if (claimed.has(key)) return { data: false, error: null };
      claimed.add(key);
      return { data: true, error: null };
    });
    mocks.sendEmail.mockImplementation(async (_email: string, message: { locale: string }) =>
      message.locale !== "es",
    );
  });

  it("uses enabled, entitled member candidates, skips only positive entry counts, and claims once", async () => {
    const now = new Date("2026-12-17T04:30:00.000Z");
    const sent = await runNutritionJournalReminders(now);

    expect(sent).toBe(3);
    expect(mocks.loadRecipient).toHaveBeenCalledWith("member-note-only");
    expect(mocks.loadRecipient).not.toHaveBeenCalledWith("member-has-entry");
    expect(mocks.loadRecipient).not.toHaveBeenCalledWith("member-disabled");
    expect(mocks.rpc).toHaveBeenCalledWith("claim_nutrition_journal_reminder", {
      p_user_id: "member-note-only",
      p_day: "2026-12-16",
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith(
      "claim_nutrition_journal_reminder",
      expect.objectContaining({ p_user_id: "coach" }),
    );
    expect(mocks.sendEmail).toHaveBeenCalledTimes(4);

    const sendsBeforeRetry = mocks.sendEmail.mock.calls.length;
    expect(await runNutritionJournalReminders(now)).toBe(0);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(sendsBeforeRetry);
    expect(claimed.has("member-fail:2026-12-16")).toBe(true);
  });

  it("checks every opt-in through stable keyset pages beyond 500 rows", async () => {
    const optedIn = Array.from({ length: 501 }, (_unused, index) => {
      const id = "id-" + String(index).padStart(4, "0");
      return { owner_id: id, daily_reminder_enabled: true };
    });
    tables.nutrition_journal_preferences = optedIn;
    tables.profiles = optedIn.map(({ owner_id }, index) => ({
      id: owner_id,
      role: index === 500 ? "member" : "coach",
    }));
    tables.nutrition_journal_days = [];

    const sent = await runNutritionJournalReminders(new Date("2026-12-17T04:30:00.000Z"));

    expect(sent).toBe(1);
    expect(preferenceCursors).toEqual(["id-0499"]);
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("claim_nutrition_journal_reminder", {
      p_user_id: "id-0500",
      p_day: "2026-12-16",
    });
  });
});