import type { Metadata } from "next";
import { ConnectStepList } from "@/components/ai-agents/connect-steps";
import { getTr } from "@/i18n/server";
import { T } from "@/i18n/t";
import { docsOrigin } from "@/lib/ai-agent-docs-server";
import { AGENTS, METHOD_LABELS, connectSteps, isMethodAvailable } from "@/lib/ai-agents";

export const metadata: Metadata = { title: "Connect an AI agent to GYMX2" };
export const dynamic = "force-dynamic";

// The setup steps from the AI Agents page, for every agent and app, so people can follow along
// outside the dashboard. They come from the same connectSteps the dashboard uses.
export default async function AgentSetupPage() {
  const tr = await getTr();
  const origin = docsOrigin();
  return (
    <>
      <header className="space-y-3">
        <h1 className="text-4xl sm:text-5xl"><T>Every agent, in full</T></h1>
        <p className="max-w-3xl text-muted">
          <T>Setup steps for every agent and app GYMX2 lists. Every connection uses an API key, which you create on the AI Agents page in GYMX2. Sign-in with your GYMX2 login isn&apos;t available yet.</T>
        </p>
        <nav aria-label={tr("Agents")} className="flex flex-wrap gap-2 text-sm">
          {AGENTS.map((agent) => (
            <a key={agent.id} href={`#${agent.id}`} className="rounded-full border border-border px-3 py-1.5 hover:border-accent">
              {agent.id === "other" ? <T>Other app</T> : agent.id === "api" ? <T>API / code</T> : agent.name}
            </a>
          ))}
        </nav>
      </header>

      {AGENTS.map((agent) => (
        <section key={agent.id} id={agent.id} aria-labelledby={`agent-${agent.id}`} className="space-y-6">
          <h2 id={`agent-${agent.id}`} className="text-3xl">
            {agent.id === "other" ? <T>Other app</T> : agent.id === "api" ? <T>API / code</T> : agent.name}
          </h2>
          {agent.apps.map((app) => (
            <div key={app.id} className="space-y-4">
              {agent.apps.length > 1 && <h3 className="text-2xl">{app.id === "any_mcp" ? <T>Any MCP client</T> : app.name}</h3>}
              {app.methods.filter(isMethodAvailable).map((method) => (
                <div key={method} className="space-y-3">
                  <h4 className="text-lg font-semibold"><T>{METHOD_LABELS[method]}</T></h4>
                  <ConnectStepList steps={connectSteps(agent.id, app.id, method, origin)} createKeyHref="/ai-agents#api-keys" />
                </div>
              ))}
              {!app.methods.some(isMethodAvailable) && (
                <ConnectStepList steps={connectSteps(agent.id, app.id, "api_key", origin)} createKeyHref="/ai-agents#api-keys" />
              )}
              {app.methods.some((method) => !isMethodAvailable(method)) && (
                <p className="text-sm text-muted">
                  <T>Coming soon:</T>{" "}
                  {app.methods.filter((method) => !isMethodAvailable(method)).map((method) => tr(METHOD_LABELS[method])).join(", ")}
                </p>
              )}
            </div>
          ))}
        </section>
      ))}
    </>
  );
}
