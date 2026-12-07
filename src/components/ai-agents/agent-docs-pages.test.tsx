import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/i18n/server", async () => {
  const { translate } = await import("@/i18n/phrases");
  return { getTr: async () => (text: string, vars?: Record<string, string | number>) => translate(text, "en", vars) };
});

import AgentKitPage from "@/app/agents/kit/page";
import AgentSetupPage from "@/app/agents/setup/page";
import { GET as getLlmsTxt } from "@/app/llms.txt/route";
import { GET as getSkillZip } from "@/app/agents/gymx2-skill.zip/route";
import { ConnectPanel } from "./connect-panel";

const ORIGIN = "http://localhost:3000";

describe("public agent docs", () => {
  it("serves llms.txt as plain text built for this site", async () => {
    const response = getLlmsTxt();
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    const text = await response.text();
    expect(text.startsWith("# GYMX2\n")).toBe(true);
    expect(text).toContain(`${ORIGIN}/api/mcp`);
  });

  it("serves the skill as a zip download", async () => {
    const response = getSkillZip();
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="gymx2-skill.zip"');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new DataView(bytes.buffer).getUint32(0, true)).toBe(0x04034b50);
    expect(Number(response.headers.get("Content-Length"))).toBe(bytes.length);
  });

  it("shows the agent kit: URL, header placeholder, both prompts, files and sample code", async () => {
    const html = renderToStaticMarkup(await AgentKitPage());
    expect(html).toContain(`${ORIGIN}/api/mcp`);
    expect(html).toContain("Authorization: Bearer gx2_live_YOUR_KEY");
    expect(html).toContain("Master prompt");
    expect(html).toContain("Use the GYMX2 MCP server");
    for (const href of [`${ORIGIN}/llms.txt`, "/agents/gymx2-skill.zip", `${ORIGIN}/api/v1/openapi.json`, "/agents/setup"]) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html).toContain("process.env.GYMX2_API_KEY");
    expect(html).toContain("Member tools are coming later");
  });

  it("shows every agent's steps, with verified commands and unverified apps marked", async () => {
    const html = renderToStaticMarkup(await AgentSetupPage());
    for (const id of ["claude", "chatgpt", "grok", "gemini", "cursor", "openclaw", "hermes", "other", "api"]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain("claude mcp add --transport http gymx2");
    expect(html).toContain("grok mcp add --transport http gymx2");
    expect(html).toContain("gemini mcp add --transport http");
    expect(html).toContain("bearer_token_env_var");
    expect(html).toContain("cursor://anysphere.cursor-deeplink/mcp/install?name=gymx2&amp;config=");
    expect(html).toContain("Not verified yet");
    expect(html).toContain('href="/ai-agents#api-keys"');
    expect(html).toContain("Coming soon:");
    expect(html).not.toMatch(/mcp login|mcp auth/);
  });
});

describe("AI Agents connect panel, Phase 7", () => {
  it("recommends the API key, and links the starter prompt and every doc", () => {
    const html = renderToStaticMarkup(createElement(ConnectPanel, { origin: "https://gymx2.test" }));
    expect(html.match(/Recommended/g)).toHaveLength(1);
    expect(html).toMatch(/API key<\/span><span[^>]*>Recommended/);
    expect(html).toContain("Use the GYMX2 MCP server (https://gymx2.test/api/mcp)");
    for (const href of ["/llms.txt", "/agents/gymx2-skill.zip", "/agents/kit", "/agents/setup"]) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html).not.toContain("comes with the agent guides");
  });
});
