import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/profile/coach/credential-actions", () => ({
  addCredential: vi.fn(),
  attachCredentialDocument: vi.fn(),
  deleteCredential: vi.fn(),
  prepareCredentialDocument: vi.fn(),
  requestVerification: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({ createBrowserSupabase: vi.fn() }));

import { CredentialsStep } from "./credentials-step";

function selected(html: string, label: string) {
  const start = html.indexOf(label);
  const select = html.slice(start, html.indexOf("</select>", start));
  return /<option[^>]*value="([^"]*)"[^>]*selected=""/.exec(select)?.[1] ?? null;
}

describe("new credential defaults", () => {
  it("starts a Nutritionist's credential on the qualification and state they applied for", () => {
    const html = renderToStaticMarkup(createElement(CredentialsStep, {
      credentials: [],
      onChange: () => {},
      defaults: { professionalClassification: "nutritionist", jurisdictionRegion: "IN" },
    }));
    expect(selected(html, "Professional qualification")).toBe("nutritionist");
    expect(selected(html, "US professional jurisdiction (state)")).toBe("IN");
  });

  it("keeps Fitness trainer as the Coach default", () => {
    const html = renderToStaticMarkup(createElement(CredentialsStep, { credentials: [], onChange: () => {} }));
    expect(selected(html, "Professional qualification")).toBe("fitness_trainer");
  });
});
