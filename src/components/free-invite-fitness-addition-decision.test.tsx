import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.ComponentProps<"a">) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/i18n/t", () => ({ T: ({ children }: { children: React.ReactNode }) => children }));

import { FreeInviteFitnessAdditionDecision } from "./free-invite-fitness-addition-decision";

const input = {
  inviteId: "d476aada-b16c-4596-941b-24b3ea21489c",
  userId: "9449c67e-d34f-45b1-ae73-e22f1302d63a",
  email: "coach@example.com",
  action: vi.fn(),
};

describe("FreeInviteFitnessAdditionDecision", () => {
  it("shows explicit approval, note-required decline and the existing credential review link", () => {
    const html = renderToStaticMarkup(<FreeInviteFitnessAdditionDecision {...input} />);
    expect(html).toContain("Approve fitness capability");
    expect(html).toContain("Decline request");
    expect(html).toContain("required when declining");
    expect(html).toContain('href="/admin/coach-profiles/9449c67e-d34f-45b1-ae73-e22f1302d63a"');
    expect(html).toContain("adds the requested fitness capability only");
    expect(html).toMatch(/Decline request<\/button>/);
  });

  it("does not render a profile link when no account id is available", () => {
    const html = renderToStaticMarkup(<FreeInviteFitnessAdditionDecision {...input} userId={null} />);
    expect(html).not.toContain("/admin/coach-profiles/");
  });
});
