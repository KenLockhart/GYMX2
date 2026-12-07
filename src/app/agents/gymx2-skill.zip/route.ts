import { buildSkillZip } from "@/lib/ai-agent-docs";
import { docsOrigin } from "@/lib/ai-agent-docs-server";

export const dynamic = "force-dynamic";

// The GYMX2 skill folder (SKILL.md plus reference files), generated from the live tool definitions.
export function GET() {
  const zip = buildSkillZip(docsOrigin());
  return new Response(zip.buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="gymx2-skill.zip"',
      "Content-Length": String(zip.byteLength),
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
