"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteAccount, deletionBlocker } from "@/lib/account-deletion";
import { idSchema } from "@/lib/validation";

type Result = { error?: string; deleted?: boolean };

export async function deleteMember(_: Result, form: FormData): Promise<Result> {
  const { profile: admin } = await requireAdmin();
  const id = idSchema.safeParse(form.get("member_id"));
  const confirmed = form.get("confirm_email");
  if (!id.success || id.data === admin.id || typeof confirmed !== "string" ||
      !confirmed.trim() || form.get("permanent") !== "yes") {
    return { error: "Confirm the member’s email and permanent deletion." };
  }
  const db = createAdminClient();
  const [identity, profile] = await Promise.all([
    db.auth.admin.getUserById(id.data),
    db.from("profiles").select("id,role,display_name,locale").eq("id", id.data).maybeSingle(),
  ]);
  const user = identity.data?.user;
  const target = profile.data;
  if (identity.error || profile.error || !target || !user?.email ||
      target.id !== id.data || user.id !== id.data || target.role === "admin" ||
      confirmed.trim().toLowerCase() !== user.email.toLowerCase()) {
    return { error: "The email must match the current account. Administrator accounts cannot be deleted here." };
  }
  const blocker = await deletionBlocker(target, true);
  if (blocker) return { error: blocker };
  try {
    const removed = await deleteAccount({
      id: target.id, email: user.email, name: target.display_name,
      locale: target.locale, adminClosure: true,
    });
    if (!removed) return { error: "Deletion stopped. Check billing and account status before retrying. Some subscriptions may already be canceled." };
    const remaining = await db.from("profiles").select("id").eq("id", id.data).maybeSingle();
    if (remaining.error || remaining.data) return { error: "Account removed from Auth. Check profile cleanup before continuing." };
  } catch {
    return { error: "Could not confirm deletion. Refresh and verify membership and billing status." };
  }
  revalidatePath("/admin", "layout");
  return { deleted: true };
}
