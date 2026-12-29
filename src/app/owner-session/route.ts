import { NextRequest, NextResponse } from "next/server";
import { createOwnerControlClient } from "@/lib/supabase/server";
import { OWNER_COOKIE, OWNER_ROUTE, isSupportId } from "@/lib/owner-support";
import { supportChanges } from "@/lib/owner-support-edit";

const headers = { "Cache-Control": "private, no-store" };
const options = {
  httpOnly: true, sameSite: "lax" as const, path: "/", secure: process.env.NODE_ENV === "production",
};

function back(request: NextRequest, path: string) {
  return NextResponse.redirect(new URL(path, request.url), { status: 303, headers });
}

// This route stays available even when the selected profile no longer exists
// or the session has expired. It never accepts a user-supplied redirect URL.
export function GET(request: NextRequest) {
  const active = request.cookies.has(OWNER_COOKIE);
  if (!active) return back(request, "/admin/users");
  const restricted = request.nextUrl.searchParams.get("notice") === "restricted";
  const html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Owner support | GYMX2</title>
    <style>body{background:#0d0f0c;color:#fff;font:16px system-ui;padding:8vh 6vw}main{max-width:32rem;margin:auto}button,a{color:#0d0f0c;background:#c8f135;border:0;padding:14px 18px;font:inherit;font-weight:700;border-radius:6px;cursor:pointer;text-decoration:none;display:inline-block;margin-top:12px}a{background:#eee}</style></head>
    <body><main><h1>GYMX2 owner support</h1>
    <p>${restricted ? "Billing, security and account changes are locked during support. Use Support edits for profile updates." : "This support session has ended or is unavailable."}</p>
    ${restricted ? '<a href="/dashboard">Back to user dashboard</a>' : ""}
    <form method="post" action="/owner-session"><button name="intent" value="end">Return to Admin</button></form></main></body></html>`;
  return new NextResponse(html, { headers: { ...headers, "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" } });
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin ||
      request.headers.has("next-action") ||
      !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded") ||
      Number(request.headers.get("content-length")) > 32768) {
    return new NextResponse("Invalid support request.", { status: 403, headers });
  }
  const form = await request.formData();
  const intent = form.get("intent");
  const target = form.get("target");
  const key = request.cookies.get(OWNER_COOKIE)?.value;
  const client = await createOwnerControlClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (intent === "end") {
    if (!error && user && isSupportId(key)) {
      const result = await client.rpc("gymx2_owner_switch_end", { support_id: key });
      if (result.error) return back(request, OWNER_ROUTE);
    }
    const response = back(request, user && !error ? "/admin/users" : "/login");
    response.cookies.set(OWNER_COOKIE, "", { ...options, maxAge: 0 });
    return response;
  }
  if (error || !user || !isSupportId(target) || user.id === target) {
    return new NextResponse("Owner session required.", { status: 403, headers });
  }
  if (intent === "start" && !request.cookies.has(OWNER_COOKIE)) {
    const { data: id, error: startError } = await client.rpc("gymx2_owner_switch_start", { target_user_id: target });
    if (startError || !isSupportId(id)) return back(request, "/admin/users?support=unavailable");
    const response = back(request, "/dashboard");
    // Keep the cookie until explicit exit. Expiry is enforced server side so an
    // expired tab cannot silently fall back to making changes as the owner.
    response.cookies.set(OWNER_COOKIE, id, options);
    return response;
  }
  if (intent === "save" && isSupportId(key)) {
    const version = form.get("version");
    const changes = supportChanges(form);
    if (!changes || typeof version !== "string" || !Number.isFinite(Date.parse(version))) {
      return back(request, "/owner-session/edit?status=invalid");
    }
    const result = await client.rpc("gymx2_owner_support_edit", {
      support_id: key, target_user_id: target, expected_updated_at: version, changes,
    });
    return back(request, result.data === true && !result.error
      ? "/owner-session/edit?status=saved" : "/owner-session/edit?status=changed");
  }
  return new NextResponse("Invalid support action.", { status: 403, headers });
}
