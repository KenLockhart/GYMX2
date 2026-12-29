import { describe, expect, it } from "vitest";
import { isSupportId, supportRequest, supportView } from "./owner-support";
import { supportChanges, SUPPORT_LINKS } from "./owner-support-edit";

describe("owner support isolation", () => {
  const active = { id: "506b2905-3ee1-4d25-8dc4-7a8024d46510", role: "member",
    email: "example@example.test", expires_at: new Date(Date.now() + 600000).toISOString() };
  const url = (path: string) => new URL(path, "https://gymx2.example");
  it("requires a valid target and an unexpired support session", () => {
    expect(supportView({ support: active })).toEqual(active);
    expect(isSupportId("owner")).toBe(false);
    expect(supportView({ support: { ...active, expires_at: "2020-01-01" } })).toBeNull();
    expect(supportView({ support: { ...active, id: "../one" } })).toBeNull();
    expect(supportView({ state: "paid" })).toBeNull();
  });
  it.each(["POST","DELETE","PUT","PATCH"])("forbids %s even on ordinary pages", (verb) => {
    expect(supportRequest(verb, url("/dashboard"))).toBe("blocked");
    expect(supportRequest(verb, url("/admin/users"))).toBe("blocked");
    expect(supportRequest(verb, url("/owner-session/edit"))).toBe("blocked");
  });
  it.each(["/membership", "/membership/upgrade", "/auth/confirm", "/reset-password", "/api/me/export",
    "/nutrition?upgrade=returned", "/coaches/example?session_id=cs_example", "/armory/example/download",
    "/signup", "/login", "/join", "/pending-payment?checkout=complete"])
  ("keeps the user out of %s during support", (path) => {
    expect(supportRequest("GET", url(path))).toBe("restricted");
  });
  it("permits navigation and the single control handler", () => {
    expect(supportRequest("GET", url("/dashboard"))).toBe("view");
    expect(supportRequest("POST", url("/owner-session"))).toBe("control");
  });

  function form() {
    const f = new FormData();
    f.set("display_name", "Name");
    f.set("bio", "Bio");
    f.set("locale", "en");
    for (const link of SUPPORT_LINKS) f.set(link, "");
    return f;
  }

  it("parses only normal profile fields", () => {
    const f = form();
    f.set("focus", "mind");
    f.set("experience", "new");
    expect(supportChanges(f)).toMatchObject({ display_name: "Name", focus: "mind", experience: "new" });
    f.set("website_url", "http://example.test");
    expect(supportChanges(f)).toBeNull();
  });
  it.each(["role", "email", "membership", "is_owner", "password", "coach_requested", "delete", "email_updates"])
  ("rejects an unexpected %s change", (field) => {
    const f = form();
    f.set(field, "changed");
    expect(supportChanges(f)).toBeNull();
  });
});
