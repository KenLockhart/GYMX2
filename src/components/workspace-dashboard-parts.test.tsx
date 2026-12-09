import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/i18n/client";
import { WorkspaceApprovalBanner } from "./workspace-dashboard-parts";

const items = [
  { label: "Credentials submitted", complete: false, href: "/profile/coach?tab=credentials", action: "Ask GYMX2 to verify" },
  { label: "Bio and photo added", complete: true, href: "/profile/coach", action: "Add bio and photo" },
];

const render = (locale: "en" | "es") => renderToStaticMarkup(
  createElement(I18nProvider, { locale }, createElement(WorkspaceApprovalBanner, { status: "pending", items })),
);

describe("WorkspaceApprovalBanner", () => {
  it("counts the steps in English", () => {
    const html = render("en");
    expect(html).toContain("1 of 2 steps done. Your nutrition publishing workspace unlocks");
    expect(html).toContain("1 of 2 steps done</p>");
  });

  it("speaks Spanish, counts included", () => {
    const html = render("es");
    expect(html).toContain("1 de 2 pasos completados. Tu espacio de publicación");
    expect(html).toContain("Completa tu perfil para la aprobación del administrador");
    expect(html).toContain("Credenciales enviadas");
    expect(html).toContain("Pedir a GYMX2 que la verifique");
    expect(html).toContain("EN REVISIÓN");
  });
});
