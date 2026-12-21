import { handleSupabaseAuthEmailHook } from "@/lib/auth-email-hook";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 64_000)
    return new Response(null, { status: 413 });

  let body: string;
  try {
    body = await request.text();
  } catch {
    return new Response(null, { status: 400 });
  }
  const result = await handleSupabaseAuthEmailHook(body, request.headers);
  return new Response(null, { status: result.status });
}
