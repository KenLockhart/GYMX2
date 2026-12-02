"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  DOWNLOAD_TYPES,
  IMAGE_TYPES,
  MAX_DOWNLOAD_BYTES,
  MAX_IMAGE_BYTES,
  fileExtension,
  parsePrice,
  parseSizes,
  safeFileName,
} from "@/lib/armory";
import { requireCoachOrAdmin } from "@/lib/auth";
import { hasRetainedArmoryFileReference } from "@/lib/armory-file-retention";
import { isCoachEbookItem } from "@/lib/coach-armory";
import { validatePrintfulMappingInput } from "@/lib/printful-mapping";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { ActionState, ArmoryItem } from "@/lib/types";
import { armoryItemSchema, idSchema, uploadRequestSchema } from "@/lib/validation";

// Gives the browser a one-time address to upload a file straight to storage, inside the owner's folder.
// Large ebooks never pass through the server this way.
export async function prepareArmoryUpload(input: {
  bucket: "armory-files" | "armory-images";
  file_name: string;
  size: number;
  managed_item_id?: string;
}): Promise<{ error?: string; path?: string; token?: string }> {
  const { profile } = await requireCoachOrAdmin();
  const parsed = uploadRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "Choose a file to upload." };

  const isImage = parsed.data.bucket === "armory-images";
  const allowed = isImage ? IMAGE_TYPES : DOWNLOAD_TYPES;
  const limit = isImage ? MAX_IMAGE_BYTES : MAX_DOWNLOAD_BYTES;
  if (!(fileExtension(parsed.data.file_name) in allowed)) {
    return {
      error: isImage
        ? "Use a PNG, JPG or WebP image."
        : "Use a PDF, EPUB, ZIP, MP3, MP4, PNG or JPG file.",
    };
  }
  if (parsed.data.size > limit) {
    return { error: isImage ? "Images can be up to 5 MB." : "Files can be up to 50 MB." };
  }

  let ownerId = profile.id;
  if (input.managed_item_id !== undefined) {
    if (parsed.data.bucket !== "armory-images" || profile.role !== "admin" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.managed_item_id)) {
      return { error: "Choose an image for this Printful draft." };
    }
    try {
      const { data, error } = await createAdminClient().rpc("get_printful_armory_draft_upload_owner", {
        target_item_id: input.managed_item_id,
        target_admin_id: profile.id,
      });
      if (error || typeof data !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data)) {
        return { error: "This Printful draft is unavailable for image upload." };
      }
      ownerId = data;
    } catch {
      return { error: "This Printful draft is unavailable for image upload." };
    }
  }

  const path = `${ownerId}/${randomUUID().slice(0, 8)}-${safeFileName(parsed.data.file_name)}`;
  const { data, error } = await createAdminClient()
    .storage.from(parsed.data.bucket)
    .createSignedUploadUrl(path);
  if (error || !data) return { error: "We couldn't start the upload. Please try again." };
  return { path: data.path, token: data.token };
}

async function removeFiles(paths: { bucket: string; path: string | null }[]) {
  const admin = createAdminClient();
  for (const { bucket, path } of paths) {
    if (!path) continue;
    if (bucket === "armory-files" && await hasRetainedArmoryFileReference(path)) {
      continue;
    }
    const { error } = await admin.storage.from(bucket).remove([path]);
    if (error) console.error(error);
  }
}

export async function saveArmoryItem(_: ActionState, formData: FormData): Promise<ActionState> {
  const { profile } = await requireCoachOrAdmin();
  const kind = formData.get("kind");
  const rawItemId = String(formData.get("id") ?? "");
  const supabase = await createClient();
  let before: Pick<ArmoryItem, "file_path" | "image_path" | "category" | "kind" | "required_membership_tier"> | null = null;
  if (rawItemId) {
    const parsedId = idSchema.safeParse(rawItemId);
    if (!parsedId.success) return { error: "We couldn't find that item." };
    const { data } = await supabase
      .from("armory_items")
      .select("file_path, image_path, category, kind, required_membership_tier")
      .eq("id", parsedId.data)
      .eq("coach_id", profile.id)
      .maybeSingle<Pick<ArmoryItem, "file_path" | "image_path" | "category" | "kind" | "required_membership_tier">>();
    if (!data) return { error: "We couldn't find that item." };
    before = data;
  }
  const category = String(formData.get("category") ?? "");
  if (profile.role === "coach") {
    if (!isCoachEbookItem({ category, kind })) {
      return { error: "Coaches can add or sell e-books only." };
    }
    if (before && !isCoachEbookItem(before)) {
      return { error: "This item can no longer be managed from the Armory." };
    }
  }
  const physicalKind = kind === "product" || kind === "preview";
  const printfulCategory = category === "gear" || category === "accessories";
  const sizesText = physicalKind && printfulCategory
    ? String(formData.get("sizes") ?? "")
    : "";
  const price_cents = kind === "download" ? null : parsePrice(String(formData.get("price") ?? ""));
  if (Number.isNaN(price_cents)) {
    return {
      error: kind === "link" ? "Enter the price like 24.99, or leave it blank." : "Enter the price like 24.99.",
    };
  }
  // Gear only: a flat shipping fee (blank means free) and the sizes a buyer chooses from.
  const shipping_cents = (kind === "product" || kind === "preview") ? (parsePrice(String(formData.get("shipping") ?? "")) ?? 0) : 0;
  if (Number.isNaN(shipping_cents)) return { error: "Enter the shipping fee like 5.99, or 0 for free shipping." };
  const sizes = parseSizes(sizesText);
  const hasSubmittedAudience = formData.has("required_membership_tier");
  const submittedAudience = formData.get("required_membership_tier");
  const requiredMembershipTier = !hasSubmittedAudience && before
    ? before.required_membership_tier
    : submittedAudience;
  const printful = validatePrintfulMappingInput({
    kind: typeof kind === "string" ? kind : "",
    category,
    sizes: sizesText,
    printful_sku: printfulCategory ? formData.get("printful_sku") ?? "" : "",
    printful_sync_variant_id: printfulCategory ? formData.get("printful_sync_variant_id") ?? "" : "",
    printful_variant_mappings: printfulCategory ? formData.get("printful_variant_mappings") ?? "" : "",
  });
  if (!printful.success) {
    return { error: "Check the Printful SKU and make sure every listed size has one complete mapping." };
  }

  const parsed = armoryItemSchema.safeParse({
    kind,
    id: rawItemId,
    category,
    required_membership_tier: requiredMembershipTier,
    title: formData.get("title"),
    description: formData.get("description") ?? "",
    price_cents,
    buy_url: formData.get("buy_url") ?? "",
    file_path: formData.get("file_path") ?? "",
    file_name: formData.get("file_name") ?? "",
    image_path: formData.get("image_path") ?? "",
    visible_to_all: formData.get("visible_to_all") === "on",
    shipping_cents,
    sizes,
    made_to_order:
      (kind === "product" || kind === "preview") &&
      formData.get("made_to_order") === "on",
    delivery_min_weeks:
      kind === "product" || kind === "preview"
        ? String(formData.get("delivery_min_weeks") ?? "")
        : "",
    delivery_max_weeks:
      kind === "product" || kind === "preview"
        ? String(formData.get("delivery_max_weeks") ?? "")
        : "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const item = parsed.data;

  // Uploads must sit in the owner's own folder. The database checks this too.
  const ownPath = (path: string | null) => !path || path.startsWith(`${profile.id}/`);
  const filePath = item.kind === "download" || item.kind === "paid" ? item.file_path : null;
  if (!ownPath(item.image_path) || !ownPath(filePath)) {
    return { error: "That upload didn't work. Please try again." };
  }

  const fields = {
    kind: item.kind,
    category: item.category,
    ...(hasSubmittedAudience
      ? { required_membership_tier: item.required_membership_tier }
      : {}),
    title: item.title,
    description: item.description,
    price_cents: item.kind === "download" ? null : item.price_cents,
    buy_url: item.kind === "link" ? item.buy_url : null,
    file_path: filePath,
    file_name: item.kind === "download" || item.kind === "paid" ? item.file_name : null,
    image_path: item.image_path,
    visible_to_all: item.visible_to_all,
    sizes: (item.kind === "product" || item.kind === "preview") ? item.sizes : [],
    shipping_cents: (item.kind === "product" || item.kind === "preview") ? item.shipping_cents : 0,
    made_to_order:
      (item.kind === "product" || item.kind === "preview") &&
      item.made_to_order,
    delivery_min_weeks:
      item.kind === "product" || item.kind === "preview"
        ? item.delivery_min_weeks
        : null,
    delivery_max_weeks:
      item.kind === "product" || item.kind === "preview"
        ? item.delivery_max_weeks
        : null,
    ...printful.value,
  };

  let itemId = item.id;
  if (itemId) {
    if (!before) return { error: "We couldn't find that item." };
    if (item.category === "other" && before.category !== "other") {
      return { error: "Legacy / Other is only available for existing legacy items." };
    }

    // Managed Printful previews are curated only through the dedicated
    // server action. This also prevents an administrator from changing one
    // into an ordinary sellable product through the generic form.
    try {
      const { data: printfulManaged, error: managedError } = await createAdminClient().rpc("is_printful_managed_item", {
        target_item_id: itemId,
      });
      if (managedError || typeof printfulManaged !== "boolean") {
        return { error: "We couldn't verify whether this item is managed. Please try again." };
      }
      if (printfulManaged) {
        return { error: "Use the Printful catalog page to edit this preview." };
      }
    } catch {
      return { error: "We couldn't verify whether this item is managed. Please try again." };
    }

    const { error } = await supabase.from("armory_items").update(fields).eq("id", itemId).eq("coach_id", profile.id);
    if (error) return { error: "We couldn't save that item. Please try again." };

    // Files that were replaced or removed are deleted, so storage doesn't fill with old copies.
    await removeFiles([
      { bucket: "armory-files", path: before.file_path !== fields.file_path ? before.file_path : null },
      { bucket: "armory-images", path: before.image_path !== fields.image_path ? before.image_path : null },
    ]);
  } else {
    const { data, error } = await supabase
      .from("armory_items")
      .insert({ coach_id: profile.id, ...fields })
      .select("id")
      .single();
    if (error || !data) return { error: "We couldn't save that item. Please try again." };
    itemId = data.id as string;
  }

  revalidatePath("/armory");
  redirect(`/armory/${itemId}`);
}

export async function removeArmoryItem(_: ActionState, formData: FormData): Promise<ActionState> {
  const { profile } = await requireCoachOrAdmin();
  const itemId = idSchema.safeParse(formData.get("item_id"));
  if (!itemId.success) return { error: "Choose an item." };

  // Row security decides who may remove it: the owner or an admin.
  const supabase = await createClient();
  let deleteQuery = supabase
    .from("armory_items")
    .delete()
    .eq("id", itemId.data);
  if (profile.role === "coach") {
    deleteQuery = deleteQuery
      .eq("category", "ebook")
      .in("kind", ["download", "paid"]);
  }
  const { data, error } = await deleteQuery.select("file_path, image_path");
  if (error) return { error: "We couldn't remove that item. Please try again." };
  const removed = (data ?? [])[0] as Pick<ArmoryItem, "file_path" | "image_path"> | undefined;
  if (!removed) return { error: "We couldn't find that item." };

  await removeFiles([
    { bucket: "armory-files", path: removed.file_path },
    { bucket: "armory-images", path: removed.image_path },
  ]);

  revalidatePath("/armory");
  redirect("/armory");
}
