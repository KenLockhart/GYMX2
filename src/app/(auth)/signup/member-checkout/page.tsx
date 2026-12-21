import type { Metadata } from "next";
import { getT } from "@/i18n/server";
import { isMemberCheckoutSessionId } from "@/lib/member-checkout-url";
import { MemberCheckoutReturn } from "./member-checkout-return";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).auth.signup.memberCheckout.title };
}

function first(value: string | string[] | undefined) {
  return typeof value === "string" ? value : value?.[0];
}

export default async function MemberCheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string | string[]; session_id?: string | string[] }>;
}) {
  const params = await searchParams;
  const checkoutValue = first(params.checkout);
  const sessionValue = first(params.session_id);
  const checkout = checkoutValue === "complete" || checkoutValue === "cancelled"
    ? checkoutValue
    : "invalid";
  const sessionId = typeof sessionValue === "string" && isMemberCheckoutSessionId(sessionValue) ? sessionValue : null;

  return (
    <main className="mx-auto w-full max-w-2xl space-y-4 px-4 py-10">
      <MemberCheckoutReturn checkout={checkout} sessionId={sessionId} />
    </main>
  );
}
