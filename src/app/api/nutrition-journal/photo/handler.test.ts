import { describe, expect, it, vi } from "vitest";
import { createNutritionJournalPhotoPostHandler } from "./handler";

const accountId = "c7000000-0000-4000-8000-000000000001";
const requestId = "c7100000-0000-4000-8000-000000000001";

function makeDependencies(overrides: Record<string, unknown> = {}) {
  const infer = vi.fn().mockResolvedValue("Visual estimate to review: rice (about 1 cup)");
  const dependencies = {
    getAccount: vi.fn().mockResolvedValue({ profile: { id: accountId, role: "member", locale: "en" } }),
    getEntitlement: vi.fn().mockResolvedValue({ ok: true, entitlement: { tier: "regular" } }),
    sanitize: vi.fn().mockResolvedValue(Buffer.from("sanitized-jpeg")),
    prepareInference: vi.fn().mockReturnValue(infer),
    reserve: vi.fn().mockResolvedValue({ status: "reserved" }),
    begin: vi.fn().mockResolvedValue(true),
    finish: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
  return { ...dependencies, infer };
}

function formRequest(fields: { consent?: string; requestId?: string; photoBytes?: Uint8Array } = {}) {
  const form = new FormData();
  const photoBytes = Uint8Array.from(fields.photoBytes ?? [1, 2, 3]);
  form.append("photo", new File([photoBytes], "meal.png", { type: "image/png" }));
  if (fields.consent !== undefined) form.set("photo_consent", fields.consent);
  else form.set("photo_consent", "accepted");
  form.set("request_id", fields.requestId ?? requestId);
  return new Request("https://gymx2.test/api/nutrition-journal/photo", {
    method: "POST",
    headers: { origin: "https://gymx2.test" },
    body: form,
  });
}

function handler(dependencies: ReturnType<typeof makeDependencies>) {
  return createNutritionJournalPhotoPostHandler(dependencies as never);
}

describe("nutrition journal photo POST handler", () => {
  it("maps the actual Regular entitlement to Basic and charges a successful dispatch", async () => {
    const events: string[] = [];
    const dependencies = makeDependencies({
      sanitize: vi.fn(async () => { events.push("sanitize"); return Buffer.from("jpeg"); }),
      prepareInference: vi.fn(() => { events.push("prepare"); return vi.fn(async () => { events.push("infer"); return "Visual estimate to review: rice (about 1 cup)"; }); }),
      reserve: vi.fn(async (input: { tier: string }) => { events.push(`reserve:${input.tier}`); return { status: "reserved" }; }),
      begin: vi.fn(async () => { events.push("begin"); return true; }),
      finish: vi.fn(async (input: { providerInvoked: boolean }) => { events.push(`finish:${input.providerInvoked}`); return true; }),
    });
    const response = await handler(dependencies)(formRequest());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ description: "Visual estimate to review: rice (about 1 cup)" });
    expect(dependencies.reserve).toHaveBeenCalledWith({
      accountId, requestId, tier: "basic", adminOverride: false,
    });
    expect(events).toEqual(["sanitize", "prepare", "reserve:basic", "begin", "infer", "finish:true"]);
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("maps Premium entitlement and uses the signed-in Spanish locale", async () => {
    const dependencies = makeDependencies({
      getAccount: vi.fn().mockResolvedValue({ profile: { id: accountId, role: "member", locale: "es" } }),
      getEntitlement: vi.fn().mockResolvedValue({ ok: true, entitlement: { tier: "premium" } }),
      prepareInference: vi.fn((_: Buffer, locale: string) => {
        expect(locale).toBe("es");
        return vi.fn().mockResolvedValue("Estimación visual para revisar: arroz (aprox. 1 taza)");
      }),
    });
    const response = await handler(dependencies)(formRequest());
    expect(response.status).toBe(200);
    expect(dependencies.reserve).toHaveBeenCalledWith({
      accountId, requestId, tier: "premium", adminOverride: false,
    });
  });

  it("requires the consent field and UUID request ID before quota reservation", async () => {
    const dependencies = makeDependencies();
    const response = await handler(dependencies)(formRequest({ consent: "no" }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("privacy notice");
    expect(dependencies.prepareInference).not.toHaveBeenCalled();
    expect(dependencies.reserve).not.toHaveBeenCalled();

    const invalidId = await handler(dependencies)(formRequest({ requestId: "same-photo" }));
    expect(invalidId.status).toBe(400);
    expect(dependencies.reserve).not.toHaveBeenCalled();
  });

  it("does not reserve when provider configuration is missing", async () => {
    const dependencies = makeDependencies({
      prepareInference: vi.fn(() => { throw new Error("provider_unavailable"); }),
    });
    const response = await handler(dependencies)(formRequest());
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("isn't configured");
    expect(dependencies.reserve).not.toHaveBeenCalled();
  });

  it("counts an invoked timeout/error instead of releasing quota", async () => {
    const dependencies = makeDependencies({
      infer: undefined,
      prepareInference: vi.fn().mockReturnValue(vi.fn().mockRejectedValue(new Error("upstream timeout"))),
    });
    const response = await handler(dependencies)(formRequest());
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("attempt was counted");
    expect(dependencies.finish).toHaveBeenCalledWith({ accountId, requestId, providerInvoked: true });
  });

  it("does not dispatch a duplicate provider request or grant quota after dispatch", async () => {
    const dependencies = makeDependencies({
      reserve: vi.fn().mockResolvedValue({ status: "already_submitted" }),
    });
    const response = await handler(dependencies)(formRequest());
    expect(response.status).toBe(409);
    expect(dependencies.begin).not.toHaveBeenCalled();
    expect(dependencies.infer).not.toHaveBeenCalled();
  });

  it("lets admins bypass quota and denies members without an entitlement", async () => {
    const admin = makeDependencies({
      getAccount: vi.fn().mockResolvedValue({ profile: { id: accountId, role: "admin", locale: "en" } }),
    });
    const adminResponse = await handler(admin)(formRequest());
    expect(adminResponse.status).toBe(200);
    expect(admin.getEntitlement).not.toHaveBeenCalled();
    expect(admin.reserve).toHaveBeenCalledWith({ accountId, requestId, tier: "premium", adminOverride: true });

    const noMembership = makeDependencies({
      getEntitlement: vi.fn().mockResolvedValue({ ok: true, entitlement: null }),
    });
    const denied = await handler(noMembership)(formRequest());
    expect(denied.status).toBe(403);
    expect(noMembership.reserve).not.toHaveBeenCalled();
  });

  it("rejects an oversized declared or streamed body before parsing multipart data", async () => {
    const dependencies = makeDependencies();
    const post = handler(dependencies);
    const declared = await post(new Request("https://gymx2.test/api/nutrition-journal/photo", {
      method: "POST",
      headers: {
        origin: "https://gymx2.test",
        "content-type": "multipart/form-data; boundary=declared",
        "content-length": "4000000",
      },
      body: "not parsed",
    }));
    expect(declared.status).toBe(413);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(3_750_001));
        controller.close();
      },
    });
    const streamed = await post(new Request("https://gymx2.test/api/nutrition-journal/photo", {
      method: "POST",
      headers: { origin: "https://gymx2.test", "content-type": "multipart/form-data; boundary=streamed" },
      body: stream,
      duplex: "half",
    } as RequestInit));
    expect(streamed.status).toBe(413);
    expect(dependencies.reserve).not.toHaveBeenCalled();
  });
});
