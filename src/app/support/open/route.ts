import { NextResponse } from "next/server";
import { canOpenWorkspace } from "@/lib/registration-access";
import { readRegistrationSession } from "@/lib/registration-session";
import { getSiteUrl } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { makeSupportPass, supportIdentity, supportSigningKey } from "@/lib/support-pass";

export const runtime = "nodejs";

const PORTAL = "https://gymx2.customer-support.app";
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

function isSiteOrigin(request: Request) {
  const origin = new URL(getSiteUrl()).origin;
  return origin !== "null" && request.headers.get("origin") === origin &&
    new URL(request.url).origin === origin;
}

async function displayName(id: string, email: string) {
  try {
    const client = await createClient();
    const { data, error } = await client.from("profiles").select("display_name").eq("id", id).maybeSingle();
    if (!error && data?.display_name?.trim()) return data.display_name.trim();
  } catch {
    // Profile access can be unavailable while payment is pending.
  }
  return email;
}

export async function POST(request: Request) {
  const redirect = (path: string) => NextResponse.redirect(new URL(path, request.url), { status: 303, headers });
  let unavailable = "/help?issue=unavailable";
  try {
    const key = supportSigningKey();
    const allowed = key && isSiteOrigin(request);
    // For rejected requests, use the session only to choose a reachable fallback.
    const session = await readRegistrationSession();
    if (session && !canOpenWorkspace(session.access.state)) unavailable = "/pending-payment?support=unavailable";
    if (!allowed) return redirect(unavailable);
    if (!session) return redirect("/login?next=/help");
    const identity = supportIdentity(session);
    if (!identity) return redirect(unavailable);

    const name = await displayName(identity.id, identity.email);
    const pass = makeSupportPass({ ...identity, name }, key);
    return redirect(`${PORTAL}/enter#pass=${pass}`);
  } catch {
    return redirect(unavailable);
  }
}
