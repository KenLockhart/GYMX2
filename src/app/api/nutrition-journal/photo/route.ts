import { getCurrentAccount } from "@/lib/auth";
import { getPlatformEntitlement } from "@/lib/platform-membership-server";
import { sanitizeNutritionJournalPhoto } from "@/lib/nutrition-journal-photo";
import {
  beginNutritionJournalPhotoInference,
  finishNutritionJournalPhotoAnalysis,
  prepareNutritionJournalPhotoInference,
  reserveNutritionJournalPhotoAnalysis,
} from "@/lib/nutrition-journal-photo-server";
import { createNutritionJournalPhotoPostHandler } from "./handler";

export const runtime = "nodejs";

export const POST = createNutritionJournalPhotoPostHandler({
  getAccount: getCurrentAccount,
  getEntitlement: getPlatformEntitlement,
  sanitize: sanitizeNutritionJournalPhoto,
  prepareInference: prepareNutritionJournalPhotoInference,
  reserve: reserveNutritionJournalPhotoAnalysis,
  begin: beginNutritionJournalPhotoInference,
  finish: finishNutritionJournalPhotoAnalysis,
});
