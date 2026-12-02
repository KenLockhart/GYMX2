"use server";

import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { headers } from "next/headers";
import type { ActionState } from "@/lib/types";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  ARMORY_WAITLIST_SUCCESS,
  isArmoryWaitlistItemId,
  parseArmoryWaitlistSubmission,
} from "@/lib/armory-waitlist";

function trustedVercelClientIp(value: string | null) {
  const ip = value?.trim() ?? "";
  return ip && !ip.includes(",") && isIP(ip) ? ip : null;
}

export async function submitArmoryWaitlist(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const itemId = String(formData.get("item_id") ?? "");
  if (!isArmoryWaitlistItemId(itemId)) {
    return { error: "This item is not available for waitlist sign-up." };
  }

  const parsed = parseArmoryWaitlistSubmission({
    name: formData.get("name"),
    email: formData.get("email"),
    phone: formData.get("phone"),
  });
  if (!parsed.success) {
    return { error: "Enter your name, a valid email, and a valid mobile phone number." };
  }

  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) return { error: "Waitlist sign-up is temporarily unavailable. Please try again later." };

  let clientIp: string;
  try {
    const requestHeaders = await headers();
    if (process.env.VERCEL === "1") {
      const vercelIp = trustedVercelClientIp(requestHeaders.get("x-vercel-forwarded-for"));
      if (!vercelIp) {
        return { error: "Waitlist sign-up is temporarily unavailable. Please try again later." };
      }
      clientIp = vercelIp;
    } else if (process.env.NODE_ENV !== "production") {
      // Local development has no trusted Vercel edge header; use one explicit local-only bucket.
      clientIp = "local-development";
    } else {
      return { error: "Waitlist sign-up is temporarily unavailable. Please try again later." };
    }
  } catch {
    return { error: "Waitlist sign-up is temporarily unavailable. Please try again later." };
  }

  const ipHash = createHmac("sha256", secret).update(clientIp).digest("hex");
  try {
    const { data, error } = await createAdminClient().rpc("submit_armory_waitlist_request", {
      target_item_id: itemId.toLowerCase(),
      target_contact_name: parsed.data.name,
      target_email: parsed.data.email,
      target_phone: parsed.data.phone,
      target_ip_hash: ipHash,
    });
    if (error) return { error: "Waitlist sign-up is temporarily unavailable. Please try again later." };
    if (data === "saved" || data === "duplicate") return { message: ARMORY_WAITLIST_SUCCESS };
    if (data === "limited") {
      return { error: "Too many waitlist requests from this connection. Please try again later." };
    }
    if (data === "unavailable") {
      return { error: "This item is not available for waitlist sign-up right now." };
    }
    return { error: "Waitlist sign-up is temporarily unavailable. Please try again later." };
  } catch {
    return { error: "Waitlist sign-up is temporarily unavailable. Please try again later." };
  }
}

