# Graphify knowledge graph

GYMX2 keeps one shared [Graphify](https://github.com/Graphify-Labs/graphify) knowledge graph of the `main` branch. Code, SQL migrations and config are parsed locally with tree-sitter. Docs get a separate, opt-in semantic pass. Agents (Claude Code, Codex, others) and people query the graph instead of grepping the whole repo. It's a map: always confirm findings in the source, and test.

## Where things are

| What | Where |
|---|---|
| Graph | `<main checkout>/graphify-out/graph.json`. On the owner's machine that's `C:\Users\hfgap\Documents\GYMX2\graphify-out\graph.json`. |
| Interactive view | `graphify-out/graph.html`. Open it in a browser. |
| Summary | `graphify-out/GRAPH_REPORT.md` |
| Last build record | `graphify-out/gymx2-graph-status.json`: time, commit, node and edge counts, last error |
| Build log | `graphify-out/gymx2-graph-update.log` |
| Last good copy | `graphify-out/.gymx2-last-good/`, restored automatically if a build fails |
| Exclusions | `scripts/graphify/graphifyignore`, copied to `<main checkout>/.graphifyignore` on each build |
| Tool | `scripts/graphify/gymx2-graph.mjs`. Plain Node, no dependencies. |

`graphify-out/` and `.graphifyignore` are local only (they're in `.git/info/exclude`). Never commit them.

### Changing the paths

The tool reads these settings, in order: environment variables, then `~/.gymx2-graphify/config.json` (written by `install-task`), then git.

| Variable | Default |
|---|---|
| `GYMX2_MAIN_CHECKOUT` | Parent folder of `git rev-parse --git-common-dir`, which is the same from every worktree |
| `GYMX2_GRAPH_DIR` | `<main checkout>/graphify-out` |
| `GRAPHIFY_BIN` | `graphify` on PATH, then `%UV_TOOL_BIN_DIR%\graphify.exe` |

## Commands

Run these from the main checkout or any worktree:

```powershell
node scripts/graphify/gymx2-graph.mjs where              # paths in use
node scripts/graphify/gymx2-graph.mjs status             # is the graph current? what does my worktree change?
node scripts/graphify/gymx2-graph.mjs status --fetch     # also fetch origin/main to see if the checkout is behind
node scripts/graphify/gymx2-graph.mjs update             # rebuild now (code-only, no AI tokens)
node scripts/graphify/gymx2-graph.mjs update --sync      # fast-forward a clean main checkout to origin/main, then rebuild
```

`status` exits 0 when the graph is current and 2 when it's stale or incomplete. It lists:

- the commit the graph was built from, compared with the main checkout,
- whether the main checkout is behind `origin/main`,
- whether docs changed since the last semantic pass,
- the last failed update, if any,
- the files in the current worktree that differ from the graph (committed, uncommitted and untracked).

Querying, with the graphify CLI:

```powershell
graphify query "how does a coach payout reach Stripe"   # plain-language subgraph
graphify def confirmPlatformCheckout                     # where a symbol is defined
graphify callers syncPlatformSubscriptionById            # who calls it, checked against ripgrep
graphify callees finishCompletedPlatformCheckout
graphify importers src/lib/platform-membership-server.ts
graphify outline supabase/migrations/20261215050000_affiliate_payout_claims.sql
graphify path "confirmPlatformCheckout" "syncPlatformSubscriptionById"
graphify explain "record_affiliate_commissions"
```

From a worktree, add `--graph "<path from where>"`. In bash, `--graph "$(node scripts/graphify/gymx2-graph.mjs where | sed -n 's/^graph *: //p')"` works.

### By environment

- **Claude Code.** The `/graphify` skill is installed per user, so `/graphify query "..."` works, or run the CLI with Bash. `CLAUDE.md` points back to `AGENTS.md`.
- **Codex.** Codex reads `AGENTS.md`. The `$graphify` skill is installed per user in `~/.codex/skills/graphify`. Run the same CLI commands in the shell.
- **Other agents and people.** Anything that can run a shell can use `node scripts/graphify/gymx2-graph.mjs` and `graphify`. For an MCP client, `graphify-mcp` serves `graph.json` over stdio after `uv tool install "graphifyy[mcp]"`. It's not installed by default.

## How the graph stays current

Evaluated options:

| Option | Verdict |
|---|---|
| `graphify hook install` (post-commit / post-checkout git hooks) | Rejected. `.git/hooks` is shared by every worktree, so each feature-branch commit in any session would trigger a rebuild. |
| `post-merge` hook | Rejected for the same reason: it's shared, and it fires on merges in feature worktrees. |
| `graphify watch` | Rejected. It needs a long-running process and rebuilds on every file save. |
| GitHub Action | Rejected. The graph is local by design, and a CI build would upload code to a runner and need the graph pushed or stored somewhere. |
| **Windows scheduled task polling the main checkout** | **Chosen.** It touches no git configuration. It only rebuilds when the main checkout's `HEAD` moves, and it never changes git state. |

The scheduled task (`GYMX2 Graphify update`, every 15 minutes) runs `update --if-changed --quiet` from an installed copy in `~/.gymx2-graphify/`. Each run:

1. Takes the lock file `graphify-out/.gymx2-update.lock`. If another build holds it, the run exits. A lock older than 2 hours, or held by a dead process, is cleared.
2. Skips when the main checkout isn't on `main`, has uncommitted tracked changes, or git is mid-merge or mid-rebase.
3. Exits straight away when the graph already matches `HEAD`. That check costs a few milliseconds.
4. Copies the last good graph to `.gymx2-last-good/`, then runs `graphify update .` with `GRAPHIFY_BACKEND=none`, so no AI model or API key is used.
5. Rejects an empty graph, or one under half the previous size, and restores the last good copy.
6. Records the time, commit, counts and any error in `gymx2-graph-status.json`, and adds a line to the log.

The task never fetches, merges, commits or pushes. Bringing the main checkout up to date stays a person's (or an explicit `update --sync`'s) decision. `--sync` only fast-forwards a clean checkout.

Install or remove the task (Windows):

```powershell
node scripts/graphify/gymx2-graph.mjs install-task --minutes 15
node scripts/graphify/gymx2-graph.mjs uninstall-task
```

Re-run `install-task` after this script changes on `main`, so the installed copy matches. On macOS or Linux, run `update --if-changed --quiet` from cron instead.

## Semantic doc pass

Code updates are free and automatic. Docs (`*.md`) only gain meaning through a semantic pass, which sends their text to the AI model running the agent: Claude via Claude Code, unless `GEMINI_API_KEY` or `GOOGLE_API_KEY` is set, in which case Gemini. So it runs only when the owner asks:

1. Run `node scripts/graphify/gymx2-graph.mjs lock` so the scheduled task waits.
2. In Claude Code at the main checkout, run `/graphify . --update`. Only changed docs are re-read; unchanged ones come from cache.
3. Run `node scripts/graphify/gymx2-graph.mjs record-semantic`, then `unlock`.

Later code-only updates keep the doc nodes. When a doc changes, `status` reports that a semantic pass is pending.

## What is excluded

`scripts/graphify/graphifyignore` lists the exclusions, and `.gitignore` applies too:

- secrets and environment files (`.env*`, keys, certificates, Supabase local state, `.vercel/`),
- local data and exports that could hold customer, payment or health records (`output/`, CSV/TSV/XLSX, database dumps, seed data),
- generated files (`.next/`, `node_modules/`, coverage, lockfiles),
- images and email templates, which hold no architecture and would only cost tokens to describe.

Test files with synthetic keys (`sk_live_synthetic`, `whsec_synthetic`) are code and stay in the graph; they hold no real secrets. Graphify also skips files it detects as sensitive on its own.

## Limits

- The graph is `main` only. Work on unmerged branches isn't in it. `status` lists your worktree's differences.
- `graphify tests NAME` doesn't recognise Vitest `it(...)` tests. Use `graphify importers FILE`.
- Without the `leiden` extra, community detection uses Louvain, and community names come from hub symbols, not AI-written labels.
- `graphify-out/graph.html` shows an aggregated community view above 5,000 nodes.
