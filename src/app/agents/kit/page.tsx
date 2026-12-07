import type { Metadata } from "next";
import { CopyBlock } from "@/components/ai-agents/connect-steps";
import { CopyField } from "@/components/copy-field";
import { getTr } from "@/i18n/server";
import { T } from "@/i18n/t";
import { masterPrompt, sampleCode, starterPrompt } from "@/lib/ai-agent-docs";
import { docsOrigin } from "@/lib/ai-agent-docs-server";
import { KEY_PLACEHOLDER, llmsUrl, mcpUrl, restUrl } from "@/lib/ai-agents";

export const metadata: Metadata = { title: "GYMX2 agent kit" };
export const dynamic = "force-dynamic";

// Everything an agent or a developer needs to connect to GYMX2 with an API key.
export default async function AgentKitPage() {
  const tr = await getTr();
  const origin = docsOrigin();
  const code = sampleCode(origin);
  return (
    <>
      <header className="space-y-3">
        <h1 className="text-4xl sm:text-5xl"><T>GYMX2 agent kit</T></h1>
        <p className="max-w-3xl text-muted">
          <T>Connect an AI agent to GYMX2 to build meal plans from GYMX2&apos;s whole-food catalog. Everything it saves is a private draft that you review in GYMX2. Connecting needs an API key from the AI Agents page; sign-in with your GYMX2 login isn&apos;t available yet.</T>
        </p>
      </header>

      <Section title={tr("Connect")}>
        <CopyField label={tr("MCP server URL (Streamable HTTP)")} value={mcpUrl(origin)} />
        <CopyField label={tr("Header")} value={`Authorization: Bearer ${KEY_PLACEHOLDER}`} />
        <p className="text-sm text-muted">
          <T>Replace gx2_live_YOUR_KEY with your key. Keep it in an environment variable, and never paste it into a chat or a shared file.</T>
        </p>
      </Section>

      <Section title={tr("Master prompt")}>
        <p className="text-sm text-muted"><T>For agents that can change their own settings, such as terminal agents. Save your key as GYMX2_API_KEY first.</T></p>
        <CopyBlock label={tr("Master prompt")} value={masterPrompt(origin)} />
      </Section>

      <Section title={tr("Full starter prompt")}>
        <p className="text-sm text-muted"><T>Paste this at the start of a chat. It walks your agent through building a plan the GYMX2 way.</T></p>
        <CopyBlock label={tr("Full starter prompt")} value={starterPrompt(origin)} />
      </Section>

      <Section title={tr("Files for agents")}>
        <ul className="list-disc space-y-2 pl-5 text-sm">
          <li><a className="text-link" href={llmsUrl(origin)}>llms.txt</a> · <T>an overview of GYMX2&apos;s tools and rules</T></li>
          <li><a className="text-link" href="/agents/gymx2-skill.zip">gymx2-skill.zip</a> · <T>a skill folder with the workflow, the meal plan schema and an example</T></li>
          <li><a className="text-link" href={`${restUrl(origin)}/openapi.json`}>openapi.json</a> · <T>the REST API v1 description</T></li>
          <li><a className="text-link" href="/agents/setup"><T>Every agent, in full</T></a> · <T>setup steps for each agent and app</T></li>
        </ul>
      </Section>

      <Section title={tr("Sample code")}>
        <CopyBlock label="curl" value={code.curl} />
        <CopyBlock label="TypeScript" value={code.typescript} />
      </Section>

      <p className="text-sm text-muted">
        <T>Agents can search foods and recipes, check plans and save drafts. They can&apos;t publish, price, assign or send anything. Member tools are coming later.</T>
      </p>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
      <h2 className="text-2xl">{title}</h2>
      {children}
    </section>
  );
}
