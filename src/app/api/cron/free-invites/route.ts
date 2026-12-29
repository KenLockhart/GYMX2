import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { closeDeferredCoachCheckout } from "@/lib/platform-membership-server";
import { runFreeInviteLifecycleTick } from "@/lib/free-invite-lifecycle";

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  try {
    const [report, expiry] = await Promise.all([
      runFreeInviteLifecycleTick(),
      createAdminClient().rpc("service_expire_deferred_coach_invite"),
      closeDeferredCoachCheckout(),
    ]);
    if (expiry.error) throw new Error("Could not finalize expired Coach invite.");
    return NextResponse.json(report, { status: report.status === "retry" ? 503 : 200 });
  } catch {
    return NextResponse.json({ status: "failed" }, { status: 503 });
  }
}
