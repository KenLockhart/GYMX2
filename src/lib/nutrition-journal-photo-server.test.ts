import { afterEach, describe, expect, it, vi } from "vitest";

const RESPONSE = {
  status: "completed",
  output: [{
    type: "message",
    content: [{
      type: "output_text",
      text: JSON.stringify({ foods: [{ name: "Rice", portion: "1 cup" }] }),
    }],
  }],
};

describe("OpenAI photo analysis adapter", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("prepares a Responses API structured image request and uses the signed-in locale", async () => {
    vi.stubEnv("NUTRITION_JOURNAL_PHOTO_OPENAI_BASE_URL", "https://api.openai.test/v1/");
    vi.stubEnv("NUTRITION_JOURNAL_PHOTO_OPENAI_API_KEY", "test-only-key");
    vi.stubEnv("NUTRITION_JOURNAL_PHOTO_OPENAI_MODEL", "vision-test-model");
    const mockedFetch = vi.fn().mockImplementation(() => Promise.resolve(Response.json(RESPONSE)));
    vi.stubGlobal("fetch", mockedFetch);

    const { prepareNutritionJournalPhotoInference } = await import("@/lib/nutrition-journal-photo-server");
    const invoke = prepareNutritionJournalPhotoInference(Buffer.from("sanitized-jpeg"), "es");
    expect(mockedFetch).not.toHaveBeenCalled();
    await expect(invoke()).resolves.toBe("Estimación visual para revisar: Rice (aproximadamente 1 cup)");

    expect(mockedFetch).toHaveBeenCalledOnce();
    const [url, options] = mockedFetch.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe("https://api.openai.test/v1/responses");
    expect(options.method).toBe("POST");
    expect(options.redirect).toBe("error");
    expect(new Headers(options.headers).get("authorization")).toBe("Bearer test-only-key");
    const body = JSON.parse(String(options.body));
    expect(body).toMatchObject({ model: "vision-test-model", store: false, max_output_tokens: 300 });
    expect(body.text.format).toMatchObject({
      type: "json_schema", name: "nutrition_journal_food_photo_estimate", strict: true,
    });
    expect(body.input[0].content[0].text).toContain("alimentos, bebidas y suplementos claramente visibles");
    expect(body.input[0].content[0].text).toContain("Excluye los medicamentos");
    expect(body.input[0].content[0].text).toContain("omite las pastillas o cápsulas ambiguas");
    expect(body.input[0].content[0].text).toContain("No calcules calorías ni nutrientes");
    expect(body.input[0].content[0].text).toContain("no des consejos");
    expect(body.input[0].content[1]).toMatchObject({
      type: "input_image",
      image_url: `data:image/jpeg;base64,${Buffer.from("sanitized-jpeg").toString("base64")}`,
      detail: "high",
    });

    const english = prepareNutritionJournalPhotoInference(Buffer.from("sanitized-jpeg"), "en");
    await expect(english()).resolves.toBe("Visual estimate to review: Rice (about 1 cup)");
    expect(mockedFetch).toHaveBeenCalledTimes(2);
    const englishBody = JSON.parse(String((mockedFetch.mock.calls[1] as [URL, RequestInit])[1].body));
    expect(englishBody.input[0].content[0].text).toContain("foods, drinks, and supplements");
    expect(englishBody.input[0].content[0].text).toContain("Exclude medications; skip ambiguous pills or capsules");
    expect(englishBody.input[0].content[0].text).toContain("Do not estimate calories or nutrients");
  });

  it("fails configuration before any provider invocation", async () => {
    vi.stubEnv("NUTRITION_JOURNAL_PHOTO_OPENAI_BASE_URL", "");
    vi.stubEnv("NUTRITION_JOURNAL_PHOTO_OPENAI_API_KEY", "");
    vi.stubEnv("NUTRITION_JOURNAL_PHOTO_OPENAI_MODEL", "");
    const mockedFetch = vi.fn();
    vi.stubGlobal("fetch", mockedFetch);
    const { prepareNutritionJournalPhotoInference } = await import("@/lib/nutrition-journal-photo-server");
    expect(() => prepareNutritionJournalPhotoInference(Buffer.from("jpeg"), "en"))
      .toThrow(/provider_unavailable/);
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it("rejects malformed and empty structured output after dispatch", async () => {
    vi.stubEnv("NUTRITION_JOURNAL_PHOTO_OPENAI_BASE_URL", "https://api.openai.test/v1");
    vi.stubEnv("NUTRITION_JOURNAL_PHOTO_OPENAI_API_KEY", "test-only-key");
    vi.stubEnv("NUTRITION_JOURNAL_PHOTO_OPENAI_MODEL", "vision-test-model");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "{\"foods\":[]}" }] }],
    })));
    const { prepareNutritionJournalPhotoInference } = await import("@/lib/nutrition-journal-photo-server");
    await expect(prepareNutritionJournalPhotoInference(Buffer.from("jpeg"), "en")())
      .rejects.toMatchObject({ code: "provider_unavailable" });
  });
});
