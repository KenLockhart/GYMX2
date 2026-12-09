<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Graphify code graph (all AI agents)

A shared Graphify knowledge graph of the `main` branch covers code, SQL migrations and docs. Use it as an architectural map, never as a substitute for reading source or running tests. Full guide: `docs/graphify.md`.

- **Find the graph:** `node scripts/graphify/gymx2-graph.mjs where`. By default it's `<main checkout>/graphify-out/graph.json`; override with `GYMX2_GRAPH_DIR` or `GYMX2_MAIN_CHECKOUT`. From a worktree, pass `--graph <that path>` to every `graphify` command.
- **Check freshness first:** `node scripts/graphify/gymx2-graph.mjs status`. It reports a stale graph, a main checkout behind `origin/main`, docs awaiting a semantic pass, and the files in *your* worktree that the graph doesn't reflect. Exit code 2 means stale or incomplete: say so in your report.
- **Before significant architectural changes, new components, migrations, or permission/financial changes:**
  1. Query the graph for existing reusable functions, components, tables and RPCs before creating new ones: `graphify query "<question>"`, `graphify def NAME`, `graphify outline FILE`.
  2. Trace upstream and downstream dependencies: `graphify callers NAME`, `graphify callees NAME`, `graphify importers FILE`, `graphify path A B`.
  3. List the database tables, RLS policies, RPCs, API routes, permissions, dashboards and workflows the change affects.
- **Verify every graph finding against the actual source** before relying on it. Edges marked `INFERRED` or `AMBIGUOUS` are guesses. `graphify tests NAME` doesn't recognise Vitest tests: find tests with `graphify importers FILE` or a search.
- **Account for unmerged work:** the graph reflects `main` only. Read changed files in your worktree, and other sessions' branches, directly from source.
- **Run the relevant tests** before calling a change complete. Graph results are never test evidence.
- **Never commit `graphify-out/`**, and never rebuild the shared graph with a raw `graphify` command. Use `node scripts/graphify/gymx2-graph.mjs update`, which locks, validates and keeps the last good graph.
