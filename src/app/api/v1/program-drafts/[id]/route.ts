import { handleRestRequest } from "@/lib/ai-agent-rest";
import { restDeps } from "@/lib/ai-agent-connector-server";

export const dynamic = "force-dynamic";
// At most 30 seconds per request; each database call gives up after 15 (CONNECTOR_TIMEOUT_MS).
export const maxDuration = 30;

// GYMX2 REST API v1 (GET: one program draft; PUT: save a new draft version).
// Every method goes to the shared handler, which answers methods this endpoint
// doesn't support with 405 and an Allow header.
async function handle(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleRestRequest(request, "program_draft", { id }, restDeps());
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
