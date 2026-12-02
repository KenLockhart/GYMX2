import { NextResponse, type NextRequest } from "next/server";
import { runArmoryWaitlistEmailTick, type ArmoryWaitlistEmailTick } from "@/lib/armory-waitlist-email-worker";

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  let result: ArmoryWaitlistEmailTick;
  try {
    result = await runArmoryWaitlistEmailTick();
  } catch {
    result = { status: "failed", candidates: 0, claimed: 0, sent: 0, retry: 0, review: 0 };
  }
  console.info("armory_waitlist_email_tick", result);
  return NextResponse.json(result, { status: result.status === "failed" ? 503 : 200 });
}
