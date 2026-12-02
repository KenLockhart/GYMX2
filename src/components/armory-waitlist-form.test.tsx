import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/app/armory/waitlist-actions", () => ({ submitArmoryWaitlist: vi.fn() }));
import { ArmoryWaitlistForm } from "./armory-waitlist-form";

const ITEM_ID = "c40fc99b-48b9-4cce-8541-4cc253195a7b";

describe("ArmoryWaitlistForm", () => {
  it("reveals required labeled fields and the item-only privacy line when opened", () => {
    const html = renderToStaticMarkup(
      createElement(ArmoryWaitlistForm, { itemId: ITEM_ID, initiallyOpen: true }),
    );

    expect(html).toContain('name="item_id"');
    expect(html).toContain(ITEM_ID);
    expect(html).toContain("Name");
    expect(html).toContain("Email");
    expect(html).toContain("Mobile phone");
    expect(html).toContain("We’ll use your contact details only to let you know when this item is available.");
    expect(html).toContain("Join the Waitlist");
  });

  it("keeps a direct detail visit collapsed until the button is clicked", () => {
    const html = renderToStaticMarkup(createElement(ArmoryWaitlistForm, { itemId: ITEM_ID }));

    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('name="email"');
    expect(html).not.toContain('name="phone"');
  });
});

