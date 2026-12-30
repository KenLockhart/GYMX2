import { readdirSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";

test("Supabase migration versions are unique and the two sharing migrations are ordered", () => {
  const files = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => name.endsWith(".sql"));
  const versions = new Map();
  for (const file of files) {
    const prefix = file.split("_")[0];
    assert.ok(!versions.has(prefix), "Duplicate migration version: " + file + " and " + versions.get(prefix));
    versions.set(prefix, file);
  }
  const sharing = files.filter((f) => /_sharing_(foundation|campaign_content)\.sql$/.test(f)).sort();
  assert.equal(sharing.length, 2);
  assert.ok(sharing[0].endsWith("_sharing_foundation.sql"));
  assert.ok(sharing[1].endsWith("_sharing_campaign_content.sql"));
});
