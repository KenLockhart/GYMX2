import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncPlatformSubscriptionById } from "@/lib/platform-membership-server";

export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const { data, error } = await createAdminClient().rpc("service_due_platform_renewals");
  if (error || !Array.isArray(data)) return NextResponse.json({ error: "lookup" }, { status: 503 });
  let failed = 0;
  for (const row of data) {
    try {
      const synced = await syncPlatformSubscriptionById(row.stripe_subscription_id, null, {
        customerId: row.stripe_customer_id, memberId: row.member_id,
      });
      if (!synced) failed++;
    } catch {
      failed++;
    }
  }
  return NextResponse.json({ checked: data.length, failed }, { status: failed ? 503 : 200 });
}
