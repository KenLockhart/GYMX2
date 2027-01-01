import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import RefundsPage from "../refunds/page";
import TermsPage from "../terms/page";
import PrivacyPage from "./page";

it("lists the approved GYMX2 notice immediately before Service providers", () => {
  const html = renderToStaticMarkup(<PrivacyPage />);
  const section = html.split("<h2>Who sees your information</h2>")[1].split("</ul>")[0];
  expect(section).toContain(
    "<li><strong>GYMX2 support:</strong> if you contact support, the GYMX2 support team sees your name, email, account type and what you write. We keep support conversations for up to 24 months after the last message, or until 30 days after you delete your account, whichever comes first.</li>" +
    "<li><strong>Service providers</strong>",
  );
});

it("dates the privacy update separately from Terms and Refunds", () => {
  expect(renderToStaticMarkup(<PrivacyPage />)).toContain("Last updated January 1, 2027");
  for (const page of [<TermsPage key="terms" />, <RefundsPage key="refunds" />]) {
    expect(renderToStaticMarkup(page)).toContain("Last updated November 9, 2026");
  }
});
