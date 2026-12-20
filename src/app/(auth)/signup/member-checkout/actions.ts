"use server";

import { resumeMemberCheckout } from "@/lib/member-registration-server";

export async function resumeMemberCheckoutAction() {
  return resumeMemberCheckout();
}
