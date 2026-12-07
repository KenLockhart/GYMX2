import { handleMcpHttpRequest } from "@/lib/ai-agent-connector";
import { mcpHttpDeps } from "@/lib/ai-agent-connector-server";

export const dynamic = "force-dynamic";
// At most 30 seconds per request; each database call gives up after 15 (CONNECTOR_TIMEOUT_MS).
export const maxDuration = 30;

// GYMX2 remote MCP server (Streamable HTTP, stateless). Approved Nutritionists connect
// with an API key; see src/lib/ai-agent-connector.ts for the tools and rules.
async function handle(request: Request) {
  return handleMcpHttpRequest(request, mcpHttpDeps());
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
