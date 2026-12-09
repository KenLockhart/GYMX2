#!/usr/bin/env node
// GYMX2 shared Graphify graph: find it, check whether it is current, and rebuild it safely.
// No dependencies. Works from the main checkout, any worktree, a terminal, Codex or a scheduled task.
//
//   node scripts/graphify/gymx2-graph.mjs where            paths in use
//   node scripts/graphify/gymx2-graph.mjs status [--fetch] [--json]
//   node scripts/graphify/gymx2-graph.mjs update [--sync] [--if-changed] [--force] [--quiet]
//   node scripts/graphify/gymx2-graph.mjs lock | unlock    hold the build lock for a manual /graphify run
//   node scripts/graphify/gymx2-graph.mjs record-semantic  note that a /graphify semantic pass just finished
//   node scripts/graphify/gymx2-graph.mjs install-task [--minutes 15] | uninstall-task
//
// Settings (all optional), in this order: environment variables, then <install dir>/config.json,
// then values derived from git.
//   GYMX2_MAIN_CHECKOUT  folder of the main checkout (default: parent of `git rev-parse --git-common-dir`)
//   GYMX2_GRAPH_DIR      graph output folder (default: <main checkout>/graphify-out)
//   GRAPHIFY_BIN         graphify executable (default: `graphify` on PATH, then %UV_TOOL_BIN_DIR%)
//
// It never commits, merges, pushes or deploys. `update --sync` only fast-forwards a clean main
// checkout to origin/main, and only when asked.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(SCRIPT);
const INSTALL_DIR = path.join(os.homedir(), ".gymx2-graphify");
const TASK_NAME = "GYMX2 Graphify update";
const LOCK_STALE_MS = 2 * 60 * 60 * 1000;
const BUILD_TIMEOUT_MS = 30 * 60 * 1000;
const KEEP_FILES = [
  "graph.json", "GRAPH_REPORT.md", "graph.html", "manifest.json", ".graphify_labels.json",
  ".graphify_labels.json.sig", ".graphify_partition_cache.json", ".graphify_build_state.json",
];

const args = process.argv.slice(2);
const cmd = args[0] ?? "status";
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const quiet = flag("quiet");
const say = (...m) => { if (!quiet) console.log(...m); };

function run(bin, argv, { cwd, env, timeout } = {}) {
  const r = spawnSync(bin, argv, {
    cwd, env: env ?? process.env, encoding: "utf8", timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
  });
  return { ok: r.status === 0, code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() || r.error?.message || "" };
}
const git = (cwd, ...a) => run("git", a, { cwd });

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function config() {
  const saved = readJson(path.join(INSTALL_DIR, "config.json"), {});
  let main = process.env.GYMX2_MAIN_CHECKOUT || saved.mainCheckout;
  if (!main) {
    for (const from of [process.cwd(), SCRIPT_DIR]) {
      const r = git(from, "rev-parse", "--path-format=absolute", "--git-common-dir");
      if (r.ok) { main = path.dirname(path.resolve(r.out)); break; }
    }
  }
  if (!main) throw new Error("Can't find the GYMX2 main checkout. Set GYMX2_MAIN_CHECKOUT.");
  const graphDir = process.env.GYMX2_GRAPH_DIR || saved.graphDir || path.join(main, "graphify-out");
  return { main: path.resolve(main), graphDir: path.resolve(graphDir), graph: path.join(path.resolve(graphDir), "graph.json") };
}

function graphifyBin() {
  if (process.env.GRAPHIFY_BIN) return process.env.GRAPHIFY_BIN;
  if (run("graphify", ["--version"]).ok) return "graphify";
  const dir = process.env.UV_TOOL_BIN_DIR || path.join(os.homedir(), "scoop", "persist", "uv", "tools", "shims");
  const exe = path.join(dir, process.platform === "win32" ? "graphify.exe" : "graphify");
  if (fs.existsSync(exe)) return exe;
  throw new Error("graphify is not installed or not on PATH. Set GRAPHIFY_BIN.");
}

const statusFile = (c) => path.join(c.graphDir, "gymx2-graph-status.json");
const lockFile = (c) => path.join(c.graphDir, ".gymx2-update.lock");
const logFile = (c) => path.join(c.graphDir, "gymx2-graph-update.log");

function writeStatus(c, patch) {
  const next = { ...readJson(statusFile(c), {}), ...patch };
  fs.mkdirSync(c.graphDir, { recursive: true });
  fs.writeFileSync(statusFile(c), JSON.stringify(next, null, 2) + "\n");
  return next;
}
function log(c, line) {
  try { fs.appendFileSync(logFile(c), `${new Date().toISOString()} ${line}\n`); } catch { /* log is best effort */ }
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}
function acquireLock(c, owner) {
  fs.mkdirSync(c.graphDir, { recursive: true });
  const file = lockFile(c);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, owner, at: new Date().toISOString() }), { flag: "wx" });
      return true;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const held = readJson(file, {});
      const age = Date.now() - Date.parse(held.at ?? 0);
      const dead = held.owner !== "manual" && held.pid && !pidAlive(held.pid);
      if (!(age > LOCK_STALE_MS || dead)) return false;
      fs.rmSync(file, { force: true });
    }
  }
  return false;
}
const releaseLock = (c) => fs.rmSync(lockFile(c), { force: true });

function gitBusy(main) {
  const gitDir = path.resolve(main, git(main, "rev-parse", "--git-dir").out || ".git");
  return ["index.lock", "MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD"]
    .find((f) => fs.existsSync(path.join(gitDir, f)));
}

function graphCounts(file) {
  const g = readJson(file);
  if (!g) return null;
  const nodes = (g.nodes ?? []).length;
  const edges = (g.links ?? g.edges ?? []).length;
  return { nodes, edges, communities: new Set((g.nodes ?? []).map((n) => n.community)).size };
}

// ---------- commands ----------

function cmdWhere() {
  const c = config();
  let bin = "(not found)";
  try { bin = graphifyBin(); } catch { /* reported as not found */ }
  console.log(`main checkout : ${c.main}\ngraph         : ${c.graph}\nstatus file   : ${statusFile(c)}\ngraphify      : ${bin}`);
}

function cmdStatus() {
  const c = config();
  const s = readJson(statusFile(c), {});
  const report = { graph: c.graph, mainCheckout: c.main, problems: [], notes: [] };
  if (!fs.existsSync(c.graph)) report.problems.push("No graph yet. Run: node scripts/graphify/gymx2-graph.mjs update");
  else if (!s.commit) report.problems.push("No successful update is recorded, so freshness is unknown. Run: node scripts/graphify/gymx2-graph.mjs update");
  report.lastSuccessAt = s.lastSuccessAt ?? null;
  report.graphCommit = s.commit ?? null;
  report.counts = s.counts ?? null;
  report.semantic = s.semantic ?? null;

  const branch = git(c.main, "rev-parse", "--abbrev-ref", "HEAD").out;
  const head = git(c.main, "rev-parse", "HEAD").out;
  report.mainBranch = branch;
  report.mainHead = head;
  if (branch !== "main") report.problems.push(`Main checkout is on "${branch}", not main; the graph can't be refreshed until it's back on main.`);
  if (s.commit && head && s.commit !== head) {
    const n = git(c.main, "rev-list", "--count", `${s.commit}..${head}`).out;
    report.problems.push(`Graph is stale: built from ${s.commit.slice(0, 7)}, main checkout is at ${head.slice(0, 7)} (${n || "?"} commits newer).`);
  }
  if (flag("fetch")) {
    const f = git(c.main, "fetch", "--quiet", "origin", "main");
    if (!f.ok) report.notes.push(`git fetch failed: ${f.err.split("\n")[0]}`);
  }
  const behind = git(c.main, "rev-list", "--count", "HEAD..origin/main").out;
  if (behind && behind !== "0") report.problems.push(`Main checkout is ${behind} commits behind origin/main${flag("fetch") ? "" : " (as of the last fetch)"}. Refresh with: update --sync`);
  if (fs.existsSync(path.join(c.graphDir, "needs_update")) || fs.existsSync(path.join(c.graphDir, ".needs_update"))) {
    report.problems.push("Docs changed since the last semantic pass. In Claude Code run: /graphify . --update");
  }
  if (s.lastError) report.problems.push(`Last update failed at ${s.lastAttemptAt}: ${s.lastError}`);
  if (fs.existsSync(lockFile(c))) report.notes.push("A graph update is running right now.");

  // The current worktree: what it has that the graph doesn't.
  const top = git(process.cwd(), "rev-parse", "--show-toplevel");
  if (top.ok && s.commit && path.resolve(top.out) !== c.main) {
    const changed = new Set(git(top.out, "diff", "--name-only", s.commit).out.split("\n").filter(Boolean));
    git(top.out, "ls-files", "--others", "--exclude-standard").out.split("\n").filter(Boolean).forEach((f) => changed.add(f));
    report.worktree = { path: path.resolve(top.out), branch: git(top.out, "rev-parse", "--abbrev-ref", "HEAD").out, changedSinceGraph: [...changed] };
  }

  if (flag("json")) { console.log(JSON.stringify(report, null, 2)); }
  else {
    console.log(`Graph:   ${c.graph}`);
    console.log(`Built:   ${report.lastSuccessAt ?? "unknown"} from ${report.graphCommit?.slice(0, 7) ?? "unknown commit"}` +
      (report.counts ? ` (${report.counts.nodes} nodes, ${report.counts.edges} edges)` : ""));
    if (report.semantic) console.log(`Docs:    semantic pass ${report.semantic.at} at ${report.semantic.commit?.slice(0, 7)}`);
    console.log(report.problems.length ? `Status:  STALE OR INCOMPLETE` : `Status:  current with the main checkout`);
    for (const p of report.problems) console.log(`  ! ${p}`);
    for (const n of report.notes) console.log(`  - ${n}`);
    if (report.worktree) {
      const files = report.worktree.changedSinceGraph;
      console.log(`This worktree (${report.worktree.branch}): ${files.length} file(s) differ from the graph; read these from source.`);
      files.slice(0, 25).forEach((f) => console.log(`    ${f}`));
      if (files.length > 25) console.log(`    ... and ${files.length - 25} more`);
    }
  }
  process.exitCode = report.problems.length ? 2 : 0;
}

function cmdUpdate() {
  const c = config();
  if (!acquireLock(c, "update")) { say("Another graph update is running; skipping."); return; }
  const started = Date.now();
  const backupDir = path.join(c.graphDir, ".gymx2-last-good");
  let backedUp = false;
  try {
    const branch = git(c.main, "rev-parse", "--abbrev-ref", "HEAD").out;
    if (branch !== "main") throw new Error(`main checkout is on "${branch}", not main`);
    const busy = gitBusy(c.main);
    if (busy) { say(`Git is busy in the main checkout (${busy}); skipping.`); return; }
    const dirty = git(c.main, "status", "--porcelain", "--untracked-files=no").out;

    if (flag("sync")) {
      if (dirty) throw new Error("main checkout has uncommitted changes to tracked files; not syncing");
      const f = git(c.main, "fetch", "--quiet", "origin", "main");
      if (!f.ok) throw new Error(`git fetch failed: ${f.err.split("\n")[0]}`);
      const m = git(c.main, "merge", "--ff-only", "--quiet", "origin/main");
      if (!m.ok) throw new Error(`main can't fast-forward to origin/main: ${m.err.split("\n")[0]}`);
    }
    const head = git(c.main, "rev-parse", "HEAD").out;
    const prev = readJson(statusFile(c), {});
    if (flag("if-changed") && prev.commit === head && fs.existsSync(c.graph) && !prev.lastError) {
      say(`Graph is already current (${head.slice(0, 7)}).`);
      return;
    }
    if (dirty && !flag("force")) throw new Error("main checkout has uncommitted changes to tracked files; the graph must match main (use --force to build anyway)");

    // Exclusions: the committed list wins; this script's own copy is the fallback.
    for (const src of [path.join(c.main, "scripts", "graphify", "graphifyignore"), path.join(SCRIPT_DIR, "graphifyignore")]) {
      if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(c.main, ".graphifyignore")); break; }
    }

    fs.rmSync(backupDir, { recursive: true, force: true });
    fs.mkdirSync(backupDir, { recursive: true });
    for (const f of KEEP_FILES) {
      const p = path.join(c.graphDir, f);
      if (fs.existsSync(p)) fs.copyFileSync(p, path.join(backupDir, f));
    }
    backedUp = true;
    const before = graphCounts(c.graph);

    const env = { ...process.env, GRAPHIFY_BACKEND: "none", PYTHONIOENCODING: "utf-8" };
    const r = run(graphifyBin(), ["update", "."], { cwd: c.main, env, timeout: BUILD_TIMEOUT_MS });
    if (!r.ok) throw new Error(`graphify update failed (${r.code}): ${(r.err || r.out).split("\n").slice(-3).join(" | ")}`);
    const after = graphCounts(c.graph);
    if (!after || after.nodes === 0) throw new Error("graphify produced an empty or unreadable graph.json");
    if (before && after.nodes < before.nodes * 0.5 && !flag("force")) {
      throw new Error(`new graph has ${after.nodes} nodes, under half the previous ${before.nodes}; kept the old graph (use --force if that's expected)`);
    }

    const version = run(graphifyBin(), ["--version"]).out.replace(/^graphify\s*/, "");
    const s = writeStatus(c, {
      lastSuccessAt: new Date().toISOString(), commit: head, branch: "main", counts: after,
      graphifyVersion: version, durationSeconds: Math.round((Date.now() - started) / 1000),
      lastAttemptAt: new Date().toISOString(), lastError: null, builtFromDirtyTree: Boolean(dirty),
    });
    log(c, `ok ${head.slice(0, 7)} nodes=${after.nodes} edges=${after.edges} ${s.durationSeconds}s`);
    say(`Graph updated from ${head.slice(0, 7)}: ${after.nodes} nodes, ${after.edges} edges (${s.durationSeconds}s).`);
  } catch (e) {
    if (backedUp) {
      for (const f of KEEP_FILES) {
        const b = path.join(backupDir, f);
        if (fs.existsSync(b)) fs.copyFileSync(b, path.join(c.graphDir, f));
      }
    }
    writeStatus(c, { lastAttemptAt: new Date().toISOString(), lastError: e.message });
    log(c, `FAILED ${e.message}`);
    console.error(`Graph update failed; the last good graph was kept. ${e.message}`);
    process.exitCode = 1;
  } finally {
    releaseLock(c);
  }
}

function cmdLock() {
  const c = config();
  if (!acquireLock(c, "manual")) { console.error("The graph is locked by another update."); process.exitCode = 1; return; }
  console.log(`Locked ${lockFile(c)}. Run 'unlock' when the manual build is done.`);
}

function cmdRecordSemantic() {
  const c = config();
  const head = git(c.main, "rev-parse", "HEAD").out;
  const counts = graphCounts(c.graph);
  writeStatus(c, {
    semantic: { at: new Date().toISOString(), commit: head }, lastSuccessAt: new Date().toISOString(),
    commit: head, counts, lastError: null,
  });
  log(c, `semantic ${head.slice(0, 7)} nodes=${counts?.nodes}`);
  console.log(`Recorded the semantic pass at ${head.slice(0, 7)}.`);
}

function cmdInstallTask() {
  if (process.platform !== "win32") throw new Error("install-task uses Windows Task Scheduler. On macOS/Linux, run `update --if-changed` from cron.");
  const c = config();
  const minutes = String(Number(opt("minutes", "15")) || 15);
  fs.mkdirSync(INSTALL_DIR, { recursive: true });
  const target = path.join(INSTALL_DIR, "gymx2-graph.mjs");
  fs.copyFileSync(SCRIPT, target);
  const ignore = path.join(SCRIPT_DIR, "graphifyignore");
  if (fs.existsSync(ignore)) fs.copyFileSync(ignore, path.join(INSTALL_DIR, "graphifyignore"));
  fs.writeFileSync(path.join(INSTALL_DIR, "config.json"), JSON.stringify({ mainCheckout: c.main, graphDir: c.graphDir }, null, 2) + "\n");
  const tr = `conhost.exe --headless "${process.execPath}" "${target}" update --if-changed --quiet`;
  const r = run("schtasks", ["/Create", "/F", "/TN", TASK_NAME, "/SC", "MINUTE", "/MO", minutes, "/TR", tr]);
  if (!r.ok) throw new Error(`schtasks failed: ${r.err || r.out}`);
  console.log(`Scheduled "${TASK_NAME}" every ${minutes} minutes:\n  ${tr}`);
}

function cmdUninstallTask() {
  const r = run("schtasks", ["/Delete", "/F", "/TN", TASK_NAME]);
  console.log(r.ok ? `Removed "${TASK_NAME}".` : `Nothing removed: ${r.err || r.out}`);
}

const commands = {
  where: cmdWhere, status: cmdStatus, update: cmdUpdate, lock: cmdLock,
  unlock: () => { releaseLock(config()); console.log("Unlocked."); },
  "record-semantic": cmdRecordSemantic, "install-task": cmdInstallTask, "uninstall-task": cmdUninstallTask,
};
try {
  if (!commands[cmd]) throw new Error(`Unknown command "${cmd}". Use: ${Object.keys(commands).join(", ")}`);
  commands[cmd]();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
