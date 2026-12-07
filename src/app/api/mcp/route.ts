import { handleMcpHttpRequest } from "@/lib/ai-agent-connector";
import { mcpHttpDeps } from "@/lib/ai-agent-connector-server";

export const dynamic = "force-dynamic";

// GYMX2 remote MCP server (Streamable HTTP, stateless). Approved Nutritionists connect
// with an API key; see src/lib/ai-agent-connector.ts for the tools and rules.
async function handle(request: Request) {
  return handleMcpHttpRequest(request, mcpHttpDeps());
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
