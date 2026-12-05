import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const SDK_VERSION = "1.2.3";
const ENTRY_PATH = "src/workers/form-coach-pose.worker.ts";
const ASSET_ROOT = "public/form-coach-assets/form-coach-worker";
const MANIFEST_RELATIVE_PATH = `${ASSET_ROOT}/manifest.json`;
const MANIFEST_URL = "/form-coach-assets/form-coach-worker/manifest.json";
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const STAGE_PREFIX = ".form-coach-worker-stage-";

function fail(message) {
  throw new Error(`Form Coach Worker build: ${message}`);
}

function toPortablePath(value) {
  return value.split(path.sep).join("/");
}

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

function isSafeOutputPath(value) {
  if (typeof value !== "string" || value.length === 0 || value.includes("\\") || path.posix.isAbsolute(value)) return false;
  return value.split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

async function assertNoLinkedAncestors(root, absolutePath, fileSystem = fs) {
  const relative = path.relative(root, absolutePath);
  if (relative.startsWith(`..${path.sep}`) || relative === ".." || path.isAbsolute(relative)) {
    fail("an output path escapes the repository.");
  }
  let current = root;
  for (const segment of relative.split(path.sep)) {
    if (!segment) continue;
    current = path.join(current, segment);
    try {
      const stat = await fileSystem.lstat(current);
      if (stat.isSymbolicLink()) fail("an output path contains a symlink or reparse point.");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
}

async function ensureDirectory(root, directory, fileSystem = fs) {
  await assertNoLinkedAncestors(root, directory, fileSystem);
  await fileSystem.mkdir(directory, { recursive: true });
  const stat = await fileSystem.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail("an output directory is not a regular directory.");
}

async function hashBytes(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function checkExistingNamespace(directory, files, fileSystem = fs) {
  let rootStat;
  try {
    rootStat = await fileSystem.lstat(directory);
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) fail("a Worker namespace path is not a regular directory.");

  const expected = new Map(files.map((file) => [file.relativePath, file]));
  const found = [];
  async function visit(current, prefix = "") {
    for (const item of await fileSystem.readdir(current, { withFileTypes: true })) {
      const relativePath = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.isSymbolicLink()) fail("a Worker namespace contains a symlink or reparse point.");
      if (item.isDirectory()) {
        await visit(path.join(current, item.name), relativePath);
      } else if (item.isFile()) {
        found.push(relativePath);
      } else {
        fail("a Worker namespace contains an unsupported file type.");
      }
    }
  }
  await visit(directory);
  if (found.length !== expected.size || found.some((name) => !expected.has(name))) {
    fail("a Worker namespace contains unexpected or missing files.");
  }
  for (const relativePath of found) {
    const existing = await fileSystem.readFile(path.join(directory, ...relativePath.split("/")));
    const planned = expected.get(relativePath);
    if (existing.length !== planned.bytes.length || (await hashBytes(existing)) !== planned.sha256) {
      fail("an existing Worker namespace differs from its generated content.");
    }
  }
  return true;
}

function assertPublishInputs(repositoryRoot, namespaceHash, files) {
  if (!HASH_PATTERN.test(namespaceHash)) fail("the generated namespace hash is invalid.");
  if (!Array.isArray(files) || files.length < 2 || !files.some((file) => file.relativePath === "worker.js")) {
    fail("the ESM build did not produce the Worker entry and a separate SDK chunk.");
  }
  const paths = new Set();
  for (const file of files) {
    if (!isSafeOutputPath(file.relativePath) || paths.has(file.relativePath) || !/^[a-f0-9]{64}$/.test(file.sha256)) {
      fail("the bundler emitted an invalid or duplicate output path.");
    }
    paths.add(file.relativePath);
    if (!Buffer.isBuffer(file.bytes) && !(file.bytes instanceof Uint8Array)) fail("the bundler emitted an invalid file payload.");
  }
  return path.resolve(repositoryRoot);
}

function expectedManifest(namespaceHash, files) {
  return {
    version: 1,
    sdkVersion: SDK_VERSION,
    workerUrl: `/form-coach-worker/${namespaceHash}/worker.js`,
    bundleHash: namespaceHash,
    files: files.map(({ relativePath, sha256 }) => ({ path: relativePath, sha256 })),
  };
}

function stagePathIsOwned(repositoryRoot, outputRoot, stageRoot, namespaceHash) {
  const resolvedStage = path.resolve(stageRoot);
  return path.dirname(resolvedStage) === path.resolve(outputRoot) &&
    path.basename(resolvedStage).startsWith(`${STAGE_PREFIX}${namespaceHash}-`) &&
    isInside(repositoryRoot, resolvedStage);
}

async function removeOwnedStage(repositoryRoot, outputRoot, stageRoot, namespaceHash, fileSystem) {
  if (!stagePathIsOwned(repositoryRoot, outputRoot, stageRoot, namespaceHash)) {
    fail("refusing to remove a path outside this publish operation's staging directory.");
  }
  await assertNoLinkedAncestors(repositoryRoot, stageRoot, fileSystem);
  let stat;
  try {
    stat = await fileSystem.lstat(stageRoot);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail("refusing to remove an unverified staging path.");
  await fileSystem.rm(stageRoot, { recursive: true, force: false });
}

async function verifyManifestFile(filePath, contents, fileSystem) {
  const bytes = await fileSystem.readFile(filePath, "utf8");
  if (bytes !== contents) fail("a staged or published Worker manifest failed exact verification.");
  let parsed;
  try {
    parsed = JSON.parse(bytes);
  } catch {
    fail("a staged Worker manifest is invalid JSON.");
  }
  if (JSON.stringify(parsed) !== JSON.stringify(JSON.parse(contents))) fail("a staged Worker manifest differs from its planned content.");
}

async function replaceManifestAtomically(repositoryRoot, manifestPath, stageManifestPath, manifestText, fileSystem) {
  await assertNoLinkedAncestors(repositoryRoot, manifestPath, fileSystem);
  try {
    const stat = await fileSystem.lstat(manifestPath);
    if (!stat.isFile() || stat.isSymbolicLink()) fail("the Worker manifest path is not a regular file.");
    const existing = await fileSystem.readFile(manifestPath, "utf8");
    if (existing === manifestText) return;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  try {
    // Both paths are on the same filesystem; rename makes the new complete manifest visible at once.
    await fileSystem.rename(stageManifestPath, manifestPath);
  } catch (error) {
    try {
      await verifyManifestFile(manifestPath, manifestText, fileSystem);
      return;
    } catch {
      throw error;
    }
  }
  await verifyManifestFile(manifestPath, manifestText, fileSystem);
}

/** Publishes only complete verified output. The injectable filesystem is for isolated failure tests. */
export async function publishFormCoachWorkerArtifacts(repositoryRoot, namespaceHash, files, fileSystem = fs) {
  const root = assertPublishInputs(repositoryRoot, namespaceHash, files);
  const outputRoot = path.resolve(root, ASSET_ROOT);
  const namespace = path.join(outputRoot, namespaceHash);
  const manifestPath = path.join(root, MANIFEST_RELATIVE_PATH);
  const manifest = expectedManifest(namespaceHash, files);
  const manifestText = `${JSON.stringify(manifest)}\n`;
  let stageRoot;
  let stageRootOwned = false;
  let primaryError;

  try {
    await ensureDirectory(root, outputRoot, fileSystem);
    stageRoot = await fileSystem.mkdtemp(path.join(outputRoot, `${STAGE_PREFIX}${namespaceHash}-`));
    if (!stagePathIsOwned(root, outputRoot, stageRoot, namespaceHash)) fail("the Worker staging directory was created outside the expected output root.");
    await assertNoLinkedAncestors(root, stageRoot, fileSystem);
    const stageStat = await fileSystem.lstat(stageRoot);
    if (!stageStat.isDirectory() || stageStat.isSymbolicLink()) fail("the Worker staging path is not a regular directory.");
    stageRootOwned = true;

    const stageNamespace = path.join(stageRoot, "namespace");
    await ensureDirectory(root, stageNamespace, fileSystem);
    for (const file of files) {
      if ((await hashBytes(file.bytes)) !== file.sha256) fail("the bundler output changed before staging.");
      const destination = path.resolve(stageNamespace, ...file.relativePath.split("/"));
      if (!isInside(stageNamespace, destination)) fail("a Worker staging path escapes its owned namespace.");
      await ensureDirectory(root, path.dirname(destination), fileSystem);
      await fileSystem.writeFile(destination, file.bytes, { flag: "wx" });
    }
    if (!(await checkExistingNamespace(stageNamespace, files, fileSystem))) fail("the staged Worker namespace is missing.");

    const stageManifestPath = path.join(stageRoot, "manifest.json");
    await fileSystem.writeFile(stageManifestPath, manifestText, { flag: "wx" });
    await verifyManifestFile(stageManifestPath, manifestText, fileSystem);
    await assertNoLinkedAncestors(root, namespace, fileSystem);

    if (!(await checkExistingNamespace(namespace, files, fileSystem))) {
      try {
        // The stage and final namespace are siblings on the same filesystem; the directory appears atomically.
        await fileSystem.rename(stageNamespace, namespace);
      } catch (error) {
        // A concurrent identical publisher may have won the rename. Converge only after byte verification.
        if (!(await checkExistingNamespace(namespace, files, fileSystem))) throw error;
      }
    }
    if (!(await checkExistingNamespace(namespace, files, fileSystem))) fail("the published Worker namespace failed verification.");
    await replaceManifestAtomically(root, manifestPath, stageManifestPath, manifestText, fileSystem);
    return { workerUrl: manifest.workerUrl, bundleHash: namespaceHash, fileCount: files.length, manifestUrl: MANIFEST_URL };
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (stageRootOwned) {
      try {
        await removeOwnedStage(root, outputRoot, stageRoot, namespaceHash, fileSystem);
      } catch (cleanupError) {
        if (!primaryError) throw cleanupError;
      }
    }
  }
}

export async function buildFormCoachWorker(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")) {
  const repositoryRoot = path.resolve(root);
  const entry = path.join(repositoryRoot, ENTRY_PATH);
  const outputRoot = path.join(repositoryRoot, ASSET_ROOT);
  if (!isInside(repositoryRoot, entry) || !isInside(repositoryRoot, outputRoot)) {
    fail("the build input or output path is outside the repository.");
  }
  await assertNoLinkedAncestors(repositoryRoot, entry);
  const entryStat = await fs.lstat(entry);
  if (!entryStat.isFile() || entryStat.isSymbolicLink()) fail("the Worker entry is not a regular file.");

  const result = await build({
    entryPoints: [entry],
    absWorkingDir: repositoryRoot,
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    outdir: path.join(repositoryRoot, ".next", "form-coach-worker-build"),
    entryNames: "worker",
    chunkNames: "chunks/[name]-[hash]",
    assetNames: "assets/[name]-[hash]",
    write: false,
    minify: true,
    legalComments: "none",
    sourcemap: false,
    treeShaking: true,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' },
    metafile: true,
  });

  const files = await Promise.all(result.outputFiles.map(async (output) => {
    const relativePath = toPortablePath(path.relative(path.join(repositoryRoot, ".next", "form-coach-worker-build"), output.path));
    if (
      relativePath.length === 0 ||
      relativePath.startsWith("../") ||
      path.posix.isAbsolute(relativePath) ||
      relativePath.includes("\\")
    ) {
      fail("the bundler emitted a path outside its expected output directory.");
    }
    const bytes = Buffer.from(output.contents);
    return { relativePath, bytes, sha256: await hashBytes(bytes) };
  }));
  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));

  const hash = createHash("sha256");
  hash.update(`@mediapipe/tasks-vision@${SDK_VERSION}\0`);
  for (const file of files) {
    hash.update(file.relativePath);
    hash.update("\0");
    hash.update(file.sha256);
    hash.update("\0");
  }
  const namespaceHash = hash.digest("hex");
  if (!HASH_PATTERN.test(namespaceHash)) fail("the generated namespace hash is invalid.");

  return publishFormCoachWorkerArtifacts(repositoryRoot, namespaceHash, files);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const result = await buildFormCoachWorker();
    process.stdout.write(`Form Coach Worker ready: ${result.workerUrl} (${result.fileCount} files, ${result.bundleHash})\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown build error";
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}