import {
  isNutritionJournalPhotoRequestId,
  NUTRITION_JOURNAL_PHOTO_MAX_UPLOAD_BYTES,
} from "@/lib/nutrition-journal-photo";
import type { NutritionJournalPhotoTier } from "@/lib/nutrition-journal-photo-server";
import { nutritionJournalPhotoCopy, nutritionJournalPhotoLocale, type NutritionJournalPhotoLocale } from "@/lib/nutrition-journal-photo-copy";

const MAX_MULTIPART_BYTES = 3_750_000;

type RouteAccount = { profile: { id: string; role: string; locale?: string } } | null;
type RouteAccess =
  | { ok: true; accountId: string; tier: NutritionJournalPhotoTier; adminOverride: boolean; locale: NutritionJournalPhotoLocale }
  | { ok: false; status: number; error: string; locale: NutritionJournalPhotoLocale };

type PhotoRouteDependencies = {
  getAccount: () => Promise<RouteAccount>;
  getEntitlement: (accountId: string) => Promise<{
    ok: boolean;
    entitlement?: { tier: string } | null;
  }>;
  sanitize: (bytes: Uint8Array, mimeType: string) => Promise<Buffer>;
  prepareInference: (jpeg: Buffer, locale: NutritionJournalPhotoLocale) => () => Promise<string>;
  reserve: (input: {
    accountId: string;
    requestId: string;
    tier: NutritionJournalPhotoTier;
    adminOverride: boolean;
  }) => Promise<{ status: "reserved" | "limited" | "in_progress" | "already_submitted" }>;
  begin: (input: { accountId: string; requestId: string }) => Promise<boolean>;
  finish: (input: { accountId: string; requestId: string; providerInvoked: boolean }) => Promise<boolean>;
};

function json(body: { description: string } | { error: string }, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  });
}

async function accountAccess(dependencies: PhotoRouteDependencies): Promise<RouteAccess> {
  let account: RouteAccount;
  try {
    account = await dependencies.getAccount();
  } catch {
    return { ok: false, status: 503, error: nutritionJournalPhotoCopy("en").accountUnavailable, locale: "en" };
  }
  const locale = nutritionJournalPhotoLocale(account?.profile.locale);
  const copy = nutritionJournalPhotoCopy(locale);
  if (!account) return { ok: false, status: 401, error: copy.signIn, locale };
  if (account.profile.role === "admin") {
    return { ok: true, accountId: account.profile.id, tier: "premium", adminOverride: true, locale };
  }
  if (account.profile.role !== "member") {
    return { ok: false, status: 403, error: copy.memberOnly, locale };
  }

  let access: Awaited<ReturnType<PhotoRouteDependencies["getEntitlement"]>>;
  try {
    access = await dependencies.getEntitlement(account.profile.id);
  } catch {
    return { ok: false, status: 503, error: copy.entitlementUnavailable, locale };
  }
  if (!access.ok) return { ok: false, status: 503, error: copy.entitlementUnavailable, locale };
  if (!access.entitlement) {
    return { ok: false, status: 403, error: copy.membershipRequired, locale };
  }
  if (access.entitlement.tier === "regular") {
    return { ok: true, accountId: account.profile.id, tier: "basic", adminOverride: false, locale };
  }
  if (access.entitlement.tier === "premium") {
    return { ok: true, accountId: account.profile.id, tier: "premium", adminOverride: false, locale };
  }
  return { ok: false, status: 403, error: copy.memberOnly, locale };
}

class MultipartError extends Error {
  constructor(readonly status: 400 | 413) { super("invalid_multipart"); }
}

async function readBoundedFormData(request: Request): Promise<FormData> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;\s*boundary=/i.test(contentType)) throw new MultipartError(400);
  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    if (!/^\d+$/.test(contentLength)) throw new MultipartError(400);
    if (Number(contentLength) > MAX_MULTIPART_BYTES) throw new MultipartError(413);
  }
  if (!request.body) throw new MultipartError(400);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_MULTIPART_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new MultipartError(413);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof MultipartError) throw error;
    throw new MultipartError(400);
  }

  const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
  try {
    const boundedRequest = new Request(request.url, {
      method: "POST",
      headers: { "content-type": contentType },
      body: bytes,
    });
    return await boundedRequest.formData();
  } catch {
    throw new MultipartError(400);
  }
}

function getPhotoAndFields(form: FormData): { photo: File; requestId: string } | null {
  const allowedNames = new Set(["photo", "photo_consent", "request_id"]);
  for (const [name, value] of form.entries()) {
    if (!allowedNames.has(name) || (name !== "photo" && typeof value !== "string")) return null;
  }
  const photos = form.getAll("photo");
  const consents = form.getAll("photo_consent");
  const requestIds = form.getAll("request_id");
  const photo = photos[0];
  const consent = consents[0];
  const requestId = requestIds[0];
  if (
    photos.length !== 1 || consents.length !== 1 || requestIds.length !== 1 ||
    typeof File === "undefined" || !(photo instanceof File) ||
    typeof consent !== "string" || consent !== "accepted" ||
    typeof requestId !== "string" || !isNutritionJournalPhotoRequestId(requestId)
  ) return null;
  return { photo, requestId };
}

export function createNutritionJournalPhotoPostHandler(dependencies: PhotoRouteDependencies) {
  return async function POST(request: Request): Promise<Response> {
    const access = await accountAccess(dependencies);
    if (!access.ok) return json({ error: access.error }, access.status);
    const copy = nutritionJournalPhotoCopy(access.locale);

    const origin = request.headers.get("origin");
    if (origin) {
      try {
        if (new URL(origin).origin !== new URL(request.url).origin) {
          return json({ error: copy.invalidOrigin }, 403);
        }
      } catch {
        return json({ error: copy.invalidOrigin }, 403);
      }
    }

    let form: FormData;
    try {
      form = await readBoundedFormData(request);
    } catch (error) {
      const status = error instanceof MultipartError ? error.status : 400;
      return json({ error: status === 413 ? copy.tooLarge : copy.invalidMultipart }, status);
    }
    const submitted = getPhotoAndFields(form);
    if (!submitted) {
      return json({ error: copy.invalidMultipart }, 400);
    }
    if (submitted.photo.size > NUTRITION_JOURNAL_PHOTO_MAX_UPLOAD_BYTES) {
      return json({ error: copy.tooLarge }, 413);
    }

    let jpeg: Buffer;
    try {
      jpeg = await dependencies.sanitize(
        Buffer.from(await submitted.photo.arrayBuffer()),
        submitted.photo.type,
      );
    } catch {
      return json({ error: copy.invalidPhoto }, 400);
    }

    let inference: () => Promise<string>;
    try {
      inference = dependencies.prepareInference(jpeg, access.locale);
    } catch {
      return json({ error: copy.providerNotConfigured }, 503);
    }

    let reservation: Awaited<ReturnType<PhotoRouteDependencies["reserve"]>>;
    try {
      reservation = await dependencies.reserve({
        accountId: access.accountId,
        requestId: submitted.requestId,
        tier: access.tier,
        adminOverride: access.adminOverride,
      });
    } catch {
      return json({ error: copy.reservationUnavailable }, 503);
    }
    if (reservation.status === "limited") {
      return json({ error: copy.quotaReached }, 429);
    }
    if (reservation.status === "in_progress") {
      return json({ error: copy.inProgress }, 409);
    }
    if (reservation.status === "already_submitted") {
      return json({ error: copy.alreadySubmitted }, 409);
    }

    let began = false;
    try {
      began = await dependencies.begin({
        accountId: access.accountId,
        requestId: submitted.requestId,
      });
    } catch {
      return json({ error: copy.reservationUnavailable }, 503);
    }
    if (!began) return json({ error: copy.inProgress }, 409);

    let description: string;
    try {
      description = await inference();
    } catch {
      const charged = await dependencies.finish({
        accountId: access.accountId,
        requestId: submitted.requestId,
        providerInvoked: true,
      }).catch(() => false);
      return json({ error: charged ? copy.analysisUnavailable : copy.chargeUnknown }, 503);
    }

    const charged = await dependencies.finish({
      accountId: access.accountId,
      requestId: submitted.requestId,
      providerInvoked: true,
    }).catch(() => false);
    if (!charged) return json({ error: copy.chargeUnknown }, 503);
    return json({ description });
  };
}
