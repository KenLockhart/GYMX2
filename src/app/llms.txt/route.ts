import { buildLlmsTxt } from "@/lib/ai-agent-docs";
import { docsOrigin } from "@/lib/ai-agent-docs-server";

export const dynamic = "force-dynamic";

// Public plain-text overview for AI agents, generated from the live MCP tool definitions.
// It holds no data and no keys.
export function GET() {
  return new Response(buildLlmsTxt(docsOrigin()), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
