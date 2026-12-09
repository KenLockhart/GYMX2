import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  account: vi.fn(),
  checkout: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth", () => ({ requireAuthenticatedAccount: mocks.account }));
vi.mock("@/lib/platform-membership-server", () => ({
  createPlatformBillingPortalSession: vi.fn(),
  createPlatformCheckoutSession: mocks.checkout,
  PlatformMembershipError: class extends Error {},
  resumePlatformMembership: vi.fn(),
}));

import { startPlatformCheckout } from "./actions";

const tier = (value: string) => {
  const data = new FormData();
  data.set("tier", value);
  return data;
};
const member = {
  id: "u1",
  role: "member",
  coach_requested: false,
  requested_professional_classification: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.checkout.mockResolvedValue("https://checkout.stripe.test/session");
});

describe("Member plan checkout", () => {
  it("never starts a Member checkout for a Coach applicant", async () => {
    mocks.account.mockResolvedValue({
      email: "coach@example.test",
      profile: { ...member, coach_requested: true, requested_professional_classification: "fitness_trainer" },
    });
    expect(await startPlatformCheckout({}, tier("regular"))).toHaveProperty("error");
    expect(await startPlatformCheckout({}, tier("premium"))).toHaveProperty("error");
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("does not sell the Coach plan on the Member plan page", async () => {
    mocks.account.mockResolvedValue({ email: "m@example.test", profile: member });
    expect(await startPlatformCheckout({}, tier("coach"))).toEqual({ error: "Choose a platform plan." });
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("still starts a Member checkout for a Member", async () => {
    mocks.account.mockResolvedValue({ email: "m@example.test", profile: member });
    await expect(startPlatformCheckout({}, tier("regular"))).rejects.toThrow(
      "redirect:https://checkout.stripe.test/session",
    );
    expect(mocks.checkout).toHaveBeenCalledWith({ id: "u1", email: "m@example.test" }, "regular");
  });
});
