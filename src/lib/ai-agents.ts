// The AI Agents page: which agents and apps GYMX2 lists, how each one connects, and the steps
// shown for each choice. Pure data and functions so the page and the tests share them.
//
// Only API keys work today. Sign-in (OAuth), one-line installs that open a sign-in page and the
// Master prompt arrive in later phases, so those options are listed but marked "coming soon".
// Agent docs (llms.txt, the skill, the agent kit, the every-agent page) and the Add to Cursor link
// come in Phase 7 and appear here as placeholders.

export type AgentId =
  | "claude"
  | "chatgpt"
  | "grok"
  | "gemini"
  | "cursor"
  | "openclaw"
  | "hermes"
  | "other"
  | "api";

export type ConnectMethod = "sign_in" | "one_line" | "master_prompt" | "api_key";

/** The only connect method that works before OAuth and the agent docs ship. */
export const AVAILABLE_METHODS: readonly ConnectMethod[] = ["api_key"];

export type AgentApp = {
  id: string;
  name: string;
  methods: ConnectMethod[];
  /** Where the app keeps its MCP or connector settings, from the spec. */
  where: string;
};

export type Agent = {
  id: AgentId;
  name: string;
  /** Short text mark shown on the tile instead of a logo. */
  mark: string;
  apps: AgentApp[];
  /** "Other app" shows a "Your app" dropdown instead of app cards. */
  appPicker: "cards" | "dropdown" | "none";
};

const WEB = ["sign_in", "api_key"] as ConnectMethod[];
const TERMINAL = ["one_line", "master_prompt", "api_key"] as ConnectMethod[];

export const AGENTS: Agent[] = [
  {
    id: "claude", name: "Claude", mark: "C", appPicker: "cards",
    apps: [
      { id: "claude_web", name: "Claude (web & desktop)", methods: WEB, where: "Customize → Connectors → Add custom connector" },
      { id: "claude_code", name: "Claude Code (terminal)", methods: TERMINAL, where: "Claude Code's MCP servers (claude mcp add)" },
    ],
  },
  {
    id: "chatgpt", name: "ChatGPT", mark: "GPT", appPicker: "cards",
    apps: [
      { id: "chatgpt_web", name: "ChatGPT", methods: WEB, where: "Settings → Connectors" },
      { id: "codex", name: "Codex (terminal)", methods: TERMINAL, where: "Codex's MCP servers (codex mcp add)" },
    ],
  },
  {
    id: "grok", name: "Grok", mark: "Gr", appPicker: "cards",
    apps: [
      { id: "grok_web", name: "Grok (web)", methods: WEB, where: "Connectors" },
      { id: "grok_build", name: "Grok Build (terminal)", methods: TERMINAL, where: "Grok Build's MCP servers (grok mcp add)" },
    ],
  },
  {
    id: "gemini", name: "Gemini", mark: "Ge", appPicker: "cards",
    apps: [
      { id: "gemini_cli", name: "Gemini CLI", methods: TERMINAL, where: "Gemini CLI's MCP servers (gemini mcp add)" },
      { id: "antigravity", name: "Antigravity", methods: WEB, where: "MCP Servers" },
    ],
  },
  {
    id: "cursor", name: "Cursor", mark: "Cu", appPicker: "none",
    apps: [{ id: "cursor", name: "Cursor", methods: ["api_key"], where: "Cursor's MCP settings" }],
  },
  {
    id: "openclaw", name: "OpenClaw", mark: "OC", appPicker: "none",
    apps: [{ id: "openclaw", name: "OpenClaw", methods: TERMINAL, where: "OpenClaw's MCP servers (openclaw mcp set)" }],
  },
  {
    id: "hermes", name: "Hermes", mark: "H", appPicker: "none",
    apps: [{ id: "hermes", name: "Hermes", methods: ["sign_in", "master_prompt", "api_key"], where: "mcp_servers in ~/.hermes/config.yaml" }],
  },
  {
    id: "other", name: "Other app", mark: "+", appPicker: "dropdown",
    apps: [
      { id: "any_mcp", name: "Any MCP client", methods: ["sign_in", "master_prompt", "api_key"], where: "its remote MCP server (Streamable HTTP) settings" },
      { id: "vscode", name: "VS Code", methods: ["sign_in", "master_prompt", "api_key"], where: "its MCP server settings" },
      { id: "windsurf", name: "Windsurf", methods: ["sign_in", "master_prompt", "api_key"], where: "its MCP server settings" },
      { id: "cline", name: "Cline", methods: ["sign_in", "master_prompt", "api_key"], where: "its MCP server settings" },
    ],
  },
  {
    id: "api", name: "API / code", mark: "{}", appPicker: "none",
    apps: [{ id: "api", name: "Your code", methods: ["api_key"], where: "" }],
  },
];

export const METHOD_LABELS: Record<ConnectMethod, string> = {
  sign_in: "Sign in",
  one_line: "One-line install",
  master_prompt: "Master prompt",
  api_key: "API key",
};

export function isMethodAvailable(method: ConnectMethod) {
  return AVAILABLE_METHODS.includes(method);
}

export function findAgent(id: string): Agent {
  return AGENTS.find((agent) => agent.id === id) ?? AGENTS[0];
}

/** The choice after picking a tile: its first app and that app's first method that works. */
export function defaultChoice(agentId: AgentId) {
  const agent = findAgent(agentId);
  const app = agent.apps[0];
  return { agentId: agent.id, appId: app.id, method: firstAvailableMethod(app) };
}

/** The choice after picking an app: the first method that works for it. */
export function firstAvailableMethod(app: AgentApp): ConnectMethod {
  return app.methods.find(isMethodAvailable) ?? "api_key";
}

export type CopyValue = { label: string; value: string };
export type ConnectStep = {
  title: string;
  body: string;
  /** Values for {app} and {where} in the title and body, which are translated as templates. */
  vars?: Record<string, string>;
  copy: CopyValue[];
  /** Shows the "Create an API key" button in this step. */
  createKey?: boolean;
  /** A Phase 7 placeholder shown as "coming soon". */
  placeholder?: string;
};

export const KEY_PLACEHOLDER = "gx2_live_…";
export const TRY_IT_PROMPT = "List my GYMX2 meal plan drafts.";
export const SAMPLE_PROMPT =
  "Use GYMX2 to build a 7-day, 2,200-calorie high-protein, dairy-free plan from whole foods only, and save it as a draft for me to review.";
// The spec's "Show my members who allow AI access" chip waits on the member-data decision.
export const PROMPT_CHIPS = [
  "Find whole-food swaps for salmon",
  "List my meal plan drafts",
  "Check my latest draft for warnings",
];

export function mcpUrl(origin: string) {
  return `${origin}/api/mcp`;
}

export function restUrl(origin: string) {
  return `${origin}/api/v1`;
}

/** The numbered steps for one agent, app and method: three, or two for API / code. */
export function connectSteps(agentId: AgentId, appId: string, method: ConnectMethod, origin: string): ConnectStep[] {
  const agent = findAgent(agentId);
  const app = agent.apps.find((entry) => entry.id === appId) ?? agent.apps[0];
  if (!isMethodAvailable(method)) return [];
  const exportKey: CopyValue = { label: "Save your key in your terminal", value: `export GYMX2_API_KEY=${KEY_PLACEHOLDER}` };

  if (agent.id === "api") {
    return [
      {
        title: "Create an API key",
        body: "GYMX2 shows the key once. Keep it somewhere safe, like a password manager or your server's secrets.",
        copy: [exportKey],
        createKey: true,
      },
      {
        title: "Call the API",
        body: "Send the key as a Bearer token. This returns your GYMX2 profile. The OpenAPI file lists every endpoint.",
        copy: [
          { label: "Try it", value: `curl ${restUrl(origin)}/me -H "Authorization: Bearer $GYMX2_API_KEY"` },
          { label: "OpenAPI file", value: `${restUrl(origin)}/openapi.json` },
        ],
      },
    ];
  }

  const connect: ConnectStep = agent.id === "cursor"
    ? {
        title: "Add GYMX2 to Cursor",
        body: "Add a remote MCP server named GYMX2 with this URL, and send your key in the Authorization header.",
        copy: [
          { label: "URL", value: mcpUrl(origin) },
          { label: "Header", value: `Authorization: Bearer ${KEY_PLACEHOLDER}` },
        ],
        placeholder: "Add to Cursor button",
      }
    : {
        title: "Add GYMX2 to {app}",
        body: "In {where}, add a remote MCP server (Streamable HTTP) named GYMX2 with this URL, and send your key in the Authorization header. If {app} has no place for a header, it needs sign-in, which isn't available yet.",
        vars: { app: app.name, where: app.where },
        copy: [
          { label: "Name", value: "GYMX2" },
          { label: "URL", value: mcpUrl(origin) },
          { label: "Header", value: `Authorization: Bearer ${KEY_PLACEHOLDER}` },
        ],
      };

  return [
    {
      title: "Create an API key",
      body: "GYMX2 shows the key once. Paste it where the next step says, and don't share it.",
      copy: agent.id === "cursor" ? [exportKey] : [],
      createKey: true,
    },
    connect,
    {
      title: "Try it",
      body: "Ask {app} this. It should list your drafts, or say you have none yet.",
      vars: { app: app.name },
      copy: [{ label: "Try it prompt", value: TRY_IT_PROMPT }],
    },
  ];
}

/** Links the spec puts under "Once connected, just ask". They ship in Phase 7. */
export const AGENT_DOC_LINKS = [
  { label: "llms.txt", path: "/llms.txt" },
  { label: "Skill (zip)", path: "/agents/gymx2-skill.zip" },
  { label: "Agent kit", path: "/agents/kit" },
  { label: "Every agent, in full", path: "/agents/setup" },
] as const;

export type AiAgentState =
  | "ready"
  | "connector_disabled"
  | "pending_approval"
  | "not_approved"
  | "nutritionist_disabled"
  | "invalid_key";

export type AiAgentStatus = {
  state: AiAgentState;
  approved: boolean;
  connector_enabled: boolean;
  nutritionist_enabled: boolean;
  active_keys: number;
  food_requests: number;
};

export type AiAgentConnection = {
  connection_id: string;
  client_name: string;
  auth_type: "api_key" | "oauth";
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  api_key_id: string | null;
  last_four: string | null;
  drafts_created: number;
};

export type AiDraftRow = {
  plan_id: string;
  title: string;
  version: number;
  parent_plan_id: string | null;
  status: "draft" | "in_review" | "published";
  source_app: string | null;
  created_at: string;
  updated_at: string;
  warning_count: number;
  error_count: number;
};

export const READINESS_LABELS = {
  ready: "Ready to review",
  warnings: "Has warnings",
  needs_fixes: "Needs fixes",
  in_review: "In review",
  published: "Published",
} as const;

/** The label the drafts list shows: ready, warnings, or problems to fix. */
export function draftReadiness(row: Pick<AiDraftRow, "warning_count" | "error_count" | "status">) {
  if (row.status !== "draft") return row.status;
  if (row.error_count > 0) return "needs_fixes";
  if (row.warning_count > 0) return "warnings";
  return "ready";
}

export type Nutrients = Partial<Record<
  "energy_kcal" | "protein_g" | "carbohydrate_g" | "fiber_g" | "sugar_g" | "fat_g" | "saturated_fat_g" | "sodium_mg",
  number | null
>>;
export type DraftIssue = { path: string; code: string; message: string };
export type AiDraftReview = {
  plan_id: string;
  source_app: string | null;
  auth_type: "api_key" | "oauth" | null;
  version: number;
  parent_plan_id: string | null;
  status: "draft" | "in_review" | "published";
  created_at: string;
  errors: DraftIssue[];
  warnings: DraftIssue[];
  targets: { target_kcal_per_day?: number | null; target_macros?: Record<string, number> | null } | null;
  days: { day: number; day_type: string; totals: Nutrients }[];
  totals: { plan: Nutrients; daily_average: Nutrients };
};

export const AUDIT_TOOLS = [
  "whoami", "search_foods", "get_food", "request_food", "search_recipes", "get_recipe", "create_recipe",
  "list_my_members", "get_member_context", "list_my_meal_plans", "get_meal_plan", "validate_meal_plan",
  "create_meal_plan_draft", "update_meal_plan_draft",
] as const;
export type AuditTool = (typeof AUDIT_TOOLS)[number];

export type AuditRow = {
  id: string;
  created_at: string;
  user_id: string | null;
  user_name: string | null;
  channel: "mcp" | "rest";
  tool_name: AuditTool;
  status: "ok" | "denied" | "error";
  target_member_id: string | null;
  target_plan_id: string | null;
  api_key_last_four: string | null;
};

export const AUDIT_PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type AuditFilters = {
  user: string;
  member: string;
  tool: AuditTool | "";
  from: string;
  to: string;
  before: string;
  beforeId: string;
};

/** Reads audit filters from the URL, dropping anything malformed instead of passing it on. */
export function parseAuditFilters(query: Record<string, string | string[] | undefined>): AuditFilters {
  const one = (key: string) => {
    const value = query[key];
    return typeof value === "string" ? value.trim() : "";
  };
  const tool = one("tool");
  const before = one("before");
  const beforeId = one("before_id");
  const validCursor = !Number.isNaN(Date.parse(before)) && UUID.test(beforeId);
  return {
    user: UUID.test(one("user")) ? one("user") : "",
    member: UUID.test(one("member")) ? one("member") : "",
    tool: (AUDIT_TOOLS as readonly string[]).includes(tool) ? (tool as AuditTool) : "",
    from: DAY.test(one("from")) ? one("from") : "",
    to: DAY.test(one("to")) ? one("to") : "",
    before: validCursor ? before : "",
    beforeId: validCursor ? beforeId : "",
  };
}

/** Arguments for admin_list_ai_agent_audit. Dates are whole UTC days; "to" includes its day. */
export function auditRpcArgs(filters: AuditFilters, limit = AUDIT_PAGE_SIZE) {
  const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString();
  return {
    p_user_id: filters.user || null,
    p_member_id: filters.member || null,
    p_tool: filters.tool || null,
    p_from: filters.from ? `${filters.from}T00:00:00Z` : null,
    p_to: filters.to ? nextDay(filters.to) : null,
    p_before_created_at: filters.before || null,
    p_before_id: filters.beforeId || null,
    p_limit: limit,
  };
}

/** The URL for an audit page with these filters. */
export function auditHref(filters: Partial<AuditFilters>) {
  const params = new URLSearchParams();
  const keys: [keyof AuditFilters, string][] = [
    ["user", "user"], ["member", "member"], ["tool", "tool"], ["from", "from"], ["to", "to"],
    ["before", "before"], ["beforeId", "before_id"],
  ];
  for (const [key, name] of keys) if (filters[key]) params.set(name, String(filters[key]));
  const query = params.toString();
  return `/admin/ai-agents${query ? `?${query}` : ""}#audit`;
}
