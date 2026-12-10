# Claude Code notes for GYMX2

Project rules for every AI agent live in `AGENTS.md`: read and follow it, including the Next.js and Graphify sections. This file adds only Claude Code specifics.

## Graphify in Claude Code

- The `/graphify` skill is installed per user (`~/.claude/skills/graphify`). Use `/graphify query "<question>"`, or the `graphify` CLI, as `AGENTS.md` describes. From a worktree, pass `--graph` with the path from `node scripts/graphify/gymx2-graph.mjs where`.
- Run `node scripts/graphify/gymx2-graph.mjs status` before architectural work, and report a stale or incomplete graph.
- Only run `/graphify . --update` (the semantic doc pass) when the owner asks. It sends changed docs to the model and costs tokens. Follow `docs/graphify.md` ("Semantic doc pass") so it runs under the shared lock and is recorded.
- Graphify findings are a map. Verify them against the source and run tests before reporting work as done.
