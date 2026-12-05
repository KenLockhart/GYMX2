import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildFormCoachWorker, publishFormCoachWorkerArtifacts } from "./build-form-coach-worker.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HASH = "a".repeat(64);
const ASSET_ROOT = "public/form-coach-assets/form-coach-worker";

function workerFiles() {
  const chunks = [
    { relativePath: "chunks/sdk.js", bytes: Buffer.from("self-hosted sdk chunk"), sha256: "" },
    { relativePath: "worker.js", bytes: Buffer.from("worker entry"), sha256: "" },
  ];
  return chunks.map((file) => ({ ...file, sha256: createHash("sha256").update(file.bytes).digest("hex") }));
}

function controlledFileSystem(overrides) {
  return new Proxy(fs, {
    get(target, property) {
      if (Object.hasOwn(overrides, property)) return overrides[property];
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function withProject(callback) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "form-coach-worker-publish-"));
  const root = path.join(parent, "project");
  await fs.mkdir(root);
  try {
    await callback(root);
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
}

async function seedPriorOutput(root) {
  const outputRoot = path.join(root, ASSET_ROOT);
  const unrelatedNamespace = path.join(outputRoot, "unrelated-existing-namespace");
  await fs.mkdir(unrelatedNamespace, { recursive: true });
  await fs.writeFile(path.join(unrelatedNamespace, "keep.js"), "keep existing namespace");
  const manifestPath = path.join(outputRoot, "manifest.json");
  const previousManifest = '{"bundleHash":"previous-complete-bundle"}\n';
  await fs.writeFile(manifestPath, previousManifest);
  return { outputRoot, unrelatedNamespace, manifestPath, previousManifest };
}

async function expectNoStagingDirectories(outputRoot) {
  const names = await fs.readdir(outputRoot);
  expect(names.filter((name) => name.startsWith(".form-coach-worker-stage-"))).toEqual([]);
}

describe("offline Form Coach Worker bundle publication", () => {
  it("publishes a complete hashed ESM namespace and a matching manifest", async () => {
    const result = await buildFormCoachWorker(repositoryRoot);
    expect(result.workerUrl).toMatch(/^\/form-coach-worker\/[a-f0-9]{64}\/worker\.js$/);
    expect(result.bundleHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.fileCount).toBeGreaterThanOrEqual(2);

    const manifestPath = path.join(repositoryRoot, ASSET_ROOT, "manifest.json");
    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    expect(manifest).toMatchObject({
      version: 1,
      sdkVersion: "1.2.3",
      workerUrl: result.workerUrl,
      bundleHash: result.bundleHash,
    });
    expect(manifest.files).toHaveLength(result.fileCount);
    expect(manifest.files.map(({ path: relativePath }) => relativePath)).toContain("worker.js");

    const namespaceRoot = path.join(repositoryRoot, ASSET_ROOT, result.bundleHash);
    for (const entry of manifest.files) {
      expect(entry.path).not.toMatch(/(^|\/)\.\.($|\/)/);
      const bytes = await fs.readFile(path.join(namespaceRoot, ...entry.path.split("/")));
      const digest = createHash("sha256").update(bytes).digest("hex");
      expect(digest).toBe(entry.sha256);
    }
  });

  it("cleans only its stage after an interrupted write and preserves the old manifest and unrelated namespace", async () => {
    await withProject(async (root) => {
      const prior = await seedPriorOutput(root);
      const baseWriteFile = fs.writeFile.bind(fs);
      const fileSystem = controlledFileSystem({
        async writeFile(filePath, bytes, options) {
          if (String(filePath).includes(`${path.sep}namespace${path.sep}chunks${path.sep}sdk.js`)) {
            await baseWriteFile(filePath, Buffer.from(bytes).subarray(0, 4), options);
            throw Object.assign(new Error("controlled interrupted write"), { code: "EIO" });
          }
          return baseWriteFile(filePath, bytes, options);
        },
      });

      await expect(publishFormCoachWorkerArtifacts(root, HASH, workerFiles(), fileSystem)).rejects.toThrow("controlled interrupted write");
      expect(await fs.readFile(prior.manifestPath, "utf8")).toBe(prior.previousManifest);
      expect(await fs.readFile(path.join(prior.unrelatedNamespace, "keep.js"), "utf8")).toBe("keep existing namespace");
      await expect(fs.lstat(path.join(prior.outputRoot, HASH))).rejects.toMatchObject({ code: "ENOENT" });
      await expectNoStagingDirectories(prior.outputRoot);
    });
  });

  it("verifies repeat publishes and preserves unrelated namespaces without duplicate output", async () => {
    await withProject(async (root) => {
      const prior = await seedPriorOutput(root);
      const files = workerFiles();
      const first = await publishFormCoachWorkerArtifacts(root, HASH, files);
      const second = await publishFormCoachWorkerArtifacts(root, HASH, files);
      expect(second).toEqual(first);
      expect(JSON.parse(await fs.readFile(prior.manifestPath, "utf8"))).toMatchObject({
        bundleHash: HASH,
        workerUrl: `/form-coach-worker/${HASH}/worker.js`,
      });
      expect(await fs.readFile(path.join(prior.unrelatedNamespace, "keep.js"), "utf8")).toBe("keep existing namespace");
      expect((await fs.readdir(prior.outputRoot)).filter((name) => name === HASH)).toHaveLength(1);
      await expectNoStagingDirectories(prior.outputRoot);
    });
  });

  it("rejects a conflicting final namespace without replacing its bytes or the previous manifest", async () => {
    await withProject(async (root) => {
      const prior = await seedPriorOutput(root);
      const conflictingNamespace = path.join(prior.outputRoot, HASH);
      await fs.mkdir(path.join(conflictingNamespace, "chunks"), { recursive: true });
      await fs.writeFile(path.join(conflictingNamespace, "chunks", "sdk.js"), "unowned conflicting sdk");
      await fs.writeFile(path.join(conflictingNamespace, "worker.js"), "unowned conflicting worker");

      await expect(publishFormCoachWorkerArtifacts(root, HASH, workerFiles())).rejects.toThrow("differs from its generated content");

      expect(await fs.readFile(path.join(conflictingNamespace, "worker.js"), "utf8")).toBe("unowned conflicting worker");
      expect(await fs.readFile(path.join(conflictingNamespace, "chunks", "sdk.js"), "utf8")).toBe("unowned conflicting sdk");
      expect(await fs.readFile(prior.manifestPath, "utf8")).toBe(prior.previousManifest);
      expect(await fs.readFile(path.join(prior.unrelatedNamespace, "keep.js"), "utf8")).toBe("keep existing namespace");
      await expectNoStagingDirectories(prior.outputRoot);
    });
  });

  it("converges concurrent identical publishers only after exact namespace verification", async () => {
    await withProject(async (root) => {
      const prior = await seedPriorOutput(root);
      const baseRename = fs.rename.bind(fs);
      let renameCount = 0;
      let releaseBarrier;
      const barrier = new Promise((resolve) => { releaseBarrier = resolve; });
      const namespacePath = path.join(prior.outputRoot, HASH);
      const fileSystem = controlledFileSystem({
        async rename(source, destination) {
          if (path.resolve(destination) === namespacePath && path.basename(source) === "namespace") {
            renameCount += 1;
            if (renameCount === 2) releaseBarrier();
            await barrier;
          }
          return baseRename(source, destination);
        },
      });

      const results = await Promise.all([
        publishFormCoachWorkerArtifacts(root, HASH, workerFiles(), fileSystem),
        publishFormCoachWorkerArtifacts(root, HASH, workerFiles(), fileSystem),
      ]);
      expect(results[0]).toEqual(results[1]);
      const manifest = JSON.parse(await fs.readFile(prior.manifestPath, "utf8"));
      expect(manifest.bundleHash).toBe(HASH);
      for (const entry of manifest.files) {
        const bytes = await fs.readFile(path.join(namespacePath, ...entry.path.split("/")));
        expect(createHash("sha256").update(bytes).digest("hex")).toBe(entry.sha256);
      }
      expect(await fs.readFile(path.join(prior.unrelatedNamespace, "keep.js"), "utf8")).toBe("keep existing namespace");
      await expectNoStagingDirectories(prior.outputRoot);
    });
  });

  it("keeps the previous manifest and unrelated namespace when atomic manifest replacement fails", async () => {
    await withProject(async (root) => {
      const prior = await seedPriorOutput(root);
      const baseRename = fs.rename.bind(fs);
      const fileSystem = controlledFileSystem({
        async rename(source, destination) {
          if (path.resolve(destination) === prior.manifestPath) {
            throw Object.assign(new Error("controlled manifest replace failure"), { code: "EIO" });
          }
          return baseRename(source, destination);
        },
      });

      await expect(publishFormCoachWorkerArtifacts(root, HASH, workerFiles(), fileSystem)).rejects.toThrow("controlled manifest replace failure");
      expect(await fs.readFile(prior.manifestPath, "utf8")).toBe(prior.previousManifest);
      expect(await fs.readFile(path.join(prior.unrelatedNamespace, "keep.js"), "utf8")).toBe("keep existing namespace");
      for (const file of workerFiles()) {
        const published = await fs.readFile(path.join(prior.outputRoot, HASH, ...file.relativePath.split("/")));
        expect(createHash("sha256").update(published).digest("hex")).toBe(file.sha256);
      }
      await expectNoStagingDirectories(prior.outputRoot);
    });
  });
});
