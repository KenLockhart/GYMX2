import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("the key utility only reports the temporary path and public x", async (t) => {
  const x = "x".repeat(43);
  const folder = join(fs.realpathSync(os.tmpdir()), "gymx2-support-fixture");
  const output = t.mock.method(console, "log", () => {});
  const generate = t.mock.method(crypto, "generateKeyPairSync", () => ({
    privateKey: { export: () => ({ x, d: "private-placeholder" }) },
    publicKey: { export: () => ({ x }) },
  }));
  const makeDir = t.mock.method(fs, "mkdtempSync", () => folder);
  const write = t.mock.method(fs, "writeFileSync", () => {});
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  syncBuiltinESMExports();
  await import("./make-support-key.mjs");
  assert.deepEqual(generate.mock.calls[0].arguments, ["ed25519"]);
  assert.equal(makeDir.mock.calls[0].arguments[0], join(fs.realpathSync(os.tmpdir()), "gymx2-support-"));
  const file = join(folder, "private.jwk");
  assert.deepEqual(write.mock.calls[0].arguments, [
    file, JSON.stringify({ x, d: "private-placeholder" }), { flag: "wx", mode: 0o600 },
  ]);
  const lines = output.mock.calls.map((call) => call.arguments.join(" "));
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes(file) && lines[0].includes("Vercel") && lines[0].includes("delete"));
  assert.equal(lines[1], "Public key: " + x);
  assert.ok(!lines.join("").includes("private-placeholder"));

  t.mock.method(os, "tmpdir", () => fileURLToPath(new URL("../", import.meta.url)));
  syncBuiltinESMExports();
  await assert.rejects(import("./make-support-key.mjs?unsafe-temp"), /outside the repository/);
  assert.equal(generate.mock.callCount(), 1);
  assert.equal(write.mock.callCount(), 1);
});
