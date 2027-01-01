import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseEnv } from "./env";
import { OWNER_COOKIE, OWNER_ROUTE, SUPPORT_HEADER, isSupportId, supportRequest, supportView } from "../owner-support";
import { canOpenWorkspace, parseAccess, pendingReturn } from "../registration-access";

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/help",
  "/pending-payment",
  "/nutrition-journal",
  "/nutrition-meal-plans",
  "/nutrition-templates",
  "/nutrition-studio",
  "/nutrition",
  "/assigned-meal-plans",
  "/intake",
  "/progress",
  "/ai-agents",
  "/profile",
  "/affiliate",
  "/social-sharing",
  "/plans",
  "/insights",
  "/welcome",
  "/community",
  "/notifications",
  "/moderation",
  "/checkin",
  "/checkins",
  "/track",
  "/programs",
  "/groups",
  "/admin",
  "/tasks",
  "/library",
  "/coaches",
  "/members",
  "/memos",
  "/calendar",
  "/messages",
  "/armory",
  "/membership",
];

function matchesPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

const PUBLIC_ARMORY_DETAIL = /^\/armory\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PUBLIC_PRINTFUL_APPAREL_ORDER = /^\/armory\/apparel\/order\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requiresArmorySignIn(pathname: string) {
  if (
    pathname === "/armory" ||
    pathname === "/armory/checkout-complete" ||
    pathname === "/armory/claim" ||
    pathname === "/armory/apparel" ||
    PUBLIC_PRINTFUL_APPAREL_ORDER.test(pathname) ||
    PUBLIC_ARMORY_DETAIL.test(pathname)
  ) {
    return false;
  }
  return true;
}

export function requiresSignIn(pathname: string) {
  return PROTECTED_PREFIXES.some((prefix) => {
    if (!matchesPrefix(pathname, prefix)) return false;
    return prefix !== "/armory" || requiresArmorySignIn(pathname);
  });
}

export async function updateSession(request: NextRequest) {
  const { url, publishableKey } = getSupabaseEnv();
  let response = NextResponse.next({ request });
  const control = request.nextUrl.pathname === OWNER_ROUTE;
  const support = control ? undefined : request.cookies.get(OWNER_COOKIE);
  if (support) {
    const policy = supportRequest(request.method, new URL(request.url));
    if (policy === "blocked") {
      return new NextResponse("Use Support edits or return to your own account.", {
        status: 403, headers: { "Cache-Control": "no-store" },
      });
    }
    if (!isSupportId(support.value)) return NextResponse.redirect(new URL(OWNER_ROUTE, request.url));
    if (policy === "restricted") return NextResponse.redirect(new URL(OWNER_ROUTE + "?notice=restricted", request.url));
  }

  const supabase = createServerClient(url, publishableKey, {
    ...(support ? { global: { headers: { [SUPPORT_HEADER]: support.value } } } : {}),
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
        Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims);
  const { pathname, search } = request.nextUrl;
  if (support) {
    const result = signedIn ? await supabase.rpc("my_gymx2_access") : null;
    const access = result && !result.error && parseAccess(result.data);
    const destination = !access || access.state === "closed" || !supportView(result?.data)
      ? OWNER_ROUTE
      : !canOpenWorkspace(access.state) && pathname !== "/pending-payment" ? "/pending-payment" : null;
    if (destination) {
      const next = NextResponse.redirect(new URL(destination, request.url));
      response.cookies.getAll().forEach((cookie) => next.cookies.set(cookie));
      response = next;
    }
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  // Preserve Stripe's return values for a session that still needs server confirmation.
  // Only the payment page may handle a pending user's checkout. Normal pages, API
  // routes and actions independently use the registration guard in the data layer.
  if (signedIn && request.method === "GET" &&
      (pathname === "/membership" || pathname === "/join" || pathname === "/login")) {
    const { data: state, error } = await supabase.rpc("my_gymx2_access");
    const access = !error && parseAccess(state);
    if (access && !canOpenWorkspace(access.state) && access.state !== "closed") {
      const billingUrl = new URL("/pending-payment", request.url);
      if (pathname !== "/login") billingUrl.search = pendingReturn(request.nextUrl.searchParams);
      const billingRedirect = NextResponse.redirect(billingUrl);
      response.cookies.getAll().forEach((cookie) => billingRedirect.cookies.set(cookie));
      billingRedirect.headers.set("Cache-Control", "private, no-store");
      return billingRedirect;
    }
  }
  if (signedIn || !requiresSignIn(pathname)) {
    return response;
  }

  const redirectTo = new URL("/login", request.url);
  redirectTo.searchParams.set("next", `${pathname}${search}`);

  // A refreshed session must survive the redirect.
  const redirect = NextResponse.redirect(redirectTo);
  response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  response.headers.forEach((value, key) => {
    if (key === "cache-control" || key === "expires" || key === "pragma") {
      redirect.headers.set(key, value);
    }
  });
  return redirect;
}
