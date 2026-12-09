import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/printful" }));

import { AdminSidebar } from "./admin-sidebar";

describe("AdminSidebar", () => {
  it("names the Printful page in the phone menu button", () => {
    const html = renderToStaticMarkup(<AdminSidebar badges={{}} />);
    expect(html).toContain('<span class="block truncate font-semibold">Printful catalog</span>');
    expect(html).not.toContain(">Menu</span>");
  });
});
