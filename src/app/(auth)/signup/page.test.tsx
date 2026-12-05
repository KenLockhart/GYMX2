import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ signupProps: undefined as undefined | { next?: string; initialAccountType?: string; startWithVerification?: boolean } }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/i18n/server", () => ({
  getT: async () => ({ auth: { signup: { metaTitle: "Join GYMX2", title: "Join GYMX2", haveAccount: "Already have an account?", login: "Log in" } } }),
}));
vi.mock("@/lib/auth", () => ({ getCurrentAccount: vi.fn(async () => null) }));
vi.mock("./signup-form", () => ({
  SignupForm: (props: { next?: string; initialAccountType?: string; startWithVerification?: boolean }) => {
    mocks.signupProps = props;
    return null;
  },
}));

import SignupPage from "./page";

describe("signup page verification entry", () => {
  beforeEach(() => {
    mocks.signupProps = undefined;
  });

  it("opens the verification form when resuming through /signup?verify=1", async () => {
    const page = await SignupPage({
      searchParams: Promise.resolve({ verify: "1", next: "/membership?issue=required" }),
    });
    renderToStaticMarkup(createElement(() => page));

    expect(mocks.signupProps).toEqual({
      next: "/membership?issue=required",
      initialAccountType: "member",
      startWithVerification: true,
    });
  });

  it("sanitizes unsafe next paths before passing them to verification", async () => {
    const page = await SignupPage({
      searchParams: Promise.resolve({ verify: "1", next: "//outside.test" }),
    });
    renderToStaticMarkup(createElement(() => page));

    expect(mocks.signupProps).toEqual({
      next: "/dashboard",
      initialAccountType: "member",
      startWithVerification: true,
    });
  });

  it("preselects Nutritionist and defaults professional signup to the profile", async () => {
    const page = await SignupPage({ searchParams: Promise.resolve({ as: "nutritionist" }) });
    renderToStaticMarkup(createElement(() => page));
    expect(mocks.signupProps).toEqual({
      next: "/profile",
      initialAccountType: "nutritionist",
      startWithVerification: false,
    });
  });

  it("falls back from repeated or unknown intent and unsafe next values", async () => {
    const page = await SignupPage({
      searchParams: Promise.resolve({ as: ["nutritionist", "coach"], next: ["//outside.test"] }),
    });
    renderToStaticMarkup(createElement(() => page));
    expect(mocks.signupProps).toEqual({
      next: "/dashboard",
      initialAccountType: "member",
      startWithVerification: false,
    });
  });
});
