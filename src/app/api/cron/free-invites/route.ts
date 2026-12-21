import { NextResponse, type NextRequest } from "next/server";
import { runFreeInviteLifecycleTick } from "@/lib/free-invite-lifecycle";

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  try {
    const report = await runFreeInviteLifecycleTick();
    return NextResponse.json(report, { status: report.status === "retry" ? 503 : 200 });
  } catch {
    return NextResponse.json({ status: "failed" }, { status: 503 });
  }
}
