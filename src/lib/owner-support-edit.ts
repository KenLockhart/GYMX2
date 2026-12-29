import { z } from "zod";
import { profileSchema } from "./validation";

export const SUPPORT_LINKS = ["website_url", "instagram_url", "tiktok_url", "youtube_url", "x_url"] as const;

const profile = z.object({
  display_name: profileSchema.shape.display_name,
  bio: profileSchema.shape.bio,
  website_url: profileSchema.shape.website_url,
  instagram_url: profileSchema.shape.instagram_url,
  tiktok_url: profileSchema.shape.tiktok_url,
  youtube_url: profileSchema.shape.youtube_url,
  x_url: profileSchema.shape.x_url,
  locale: z.enum(["en", "es"]),
  experience: z.enum(["new", "some", "experienced", ""]).transform((s) => s || null).optional(),
  focus: z.enum(["mind", "body", "spirit", ""]).transform((s) => s || null).optional(),
}).strict();

export function supportChanges(form: FormData) {
  const fields: Record<string, FormDataEntryValue> = {};
  for (const [key, value] of form.entries()) {
    if (["target", "intent", "version"].includes(key)) continue;
    if (key in fields || !(key in profile.shape)) return null;
    fields[key] = value;
  }
  const parsed = profile.safeParse(fields);
  return parsed.success ? parsed.data : null;
}
