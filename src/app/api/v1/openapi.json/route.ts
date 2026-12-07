import { getSiteUrl } from "@/lib/supabase/env";
import { buildOpenApiDocument } from "@/lib/ai-agent-openapi";

export const dynamic = "force-dynamic";

// Public OpenAPI 3.1 description of GYMX2 REST API v1. It holds no data, only the API shape.
export function GET() {
  let origin: string | undefined;
  try {
    origin = new URL(getSiteUrl()).origin;
  } catch {
    origin = undefined;
  }
  return Response.json(buildOpenApiDocument(origin), {
    headers: { "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" },
  });
}
