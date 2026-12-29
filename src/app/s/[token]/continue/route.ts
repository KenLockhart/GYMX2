import { NextResponse, type NextRequest } from "next/server";
import { getSiteUrl } from "@/lib/supabase/env";
import { readPublicShare } from "@/lib/social-sharing-public";

export async function POST(request:NextRequest,{params}:{params:Promise<{token:string}>}){
  const origin=new URL(getSiteUrl()).origin;
  // Metadata crawlers use GET; a cross-site form must not plant a referral.
  if (request.headers.get("origin")!==origin) return new NextResponse("Invalid share continuation",{status:403});
  const share=await readPublicShare((await params).token);
  const destination=share?.destination ?? "/";
  const target=share?.affiliateCode ? new URL("/r/"+share.affiliateCode,origin) : new URL(destination,origin);
  if (share?.affiliateCode) target.searchParams.set("to",destination);
  return NextResponse.redirect(target,{status:303,headers:{"Cache-Control":"no-store"}});
}
