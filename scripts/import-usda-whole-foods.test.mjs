import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  APPLY_TIMEOUT_MS,
  SQL_EXPORT_BATCH_SIZE,
  applyOnlyWithMatchingReport,
  applyPlan,
  assertJsonArtifactHash,
  buildPlan,
  exportOnlyWithMatchingReport,
  exportSqlBatches,
  parseArgs,
  parseJsonBytes,
  sha256Bytes,
  sha256Text,
  stableJsonStringify,
  validateManifestContract,
} from "./import-usda-whole-foods.mjs";
import {
  mapUsdaWholeFoodRecord,
  USDA_WHOLE_FOOD_ARTIFACTS,
} from "../src/lib/usda-whole-food-import.ts";

function rawFood(overrides = {}) {
  return {
    fdcId: 990100,
    description: "Synthetic food fixture",
    foodCategory: { description: "Other" },
    foodNutrients: [{ amount: 0, nutrient: { id: 1008, name: "Energy", unitName: "kcal" } }],
    foodPortions: [],
    ...overrides,
  };
}

function fakeDataset(dataType, records) {
  return {
    dataType,
    expected: USDA_WHOLE_FOOD_ARTIFACTS[dataType],
    records,
  };
}

function fakeImporter(mapper = mapUsdaWholeFoodRecord) {
  return {
    USDA_WHOLE_FOOD_ARTIFACTS,
    USDA_WHOLE_FOOD_MAPPING_VERSION: "gymx2-fdc-whole-food-v1",
    sha256Text,
    stableJsonStringify,
    mapUsdaWholeFoodRecord: mapper,
  };
}

function makePlan(record = rawFood(), mapper = mapUsdaWholeFoodRecord) {
  return buildPlan([fakeDataset("Foundation", [record])], fakeImporter(mapper));
}

const testUuid = "11111111-1111-4111-8111-111111111111";
const productionUrl = "https://vftmkwwqioysetghbruk.supabase.co";

async function withTempProgress(callback) {
  const directory = await mkdtemp(join(tmpdir(), "gymx2-usda-apply-test-"));
  try {
    return await callback(join(directory, "report.json"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("USDA import plan preparation", () => {
  it("defaults to dry-run and requires an explicit apply flag", () => {
    assert.deepEqual(parseArgs([]), { apply: false, dryRun: false, localRehearsal: false, exportSql: null });
    assert.equal(parseArgs(["--apply"]).apply, true);
    assert.throws(() => parseArgs(["--apply", "--dry-run"]), /Choose only one/);
    assert.equal(parseArgs(["--apply", "--local-rehearsal"]).localRehearsal, true);
    assert.throws(() => parseArgs(["--local-rehearsal"]), /only valid with --apply/);
    assert.equal(parseArgs(["--export-sql", "C:\\temp\\usda-sql"]).exportSql, "C:\\temp\\usda-sql");
    assert.throws(() => parseArgs(["--export-sql", "out", "--apply"]), /Choose only one/);
    assert.throws(() => parseArgs(["--export-sql"]), /needs a new output directory/);
  });

  it("pins both manifest counts and the combined 8,217-record source total", () => {
    const manifest = {
      retrieved_on: "2026-12-05",
      official_index: "https://fdc.nal.usda.gov/download-datasets/",
      runtime_usda_api_calls: false,
      imported_to_database: false,
      entries: Object.entries(USDA_WHOLE_FOOD_ARTIFACTS).map(([dataset, value]) => ({
        dataset,
        release: value.release,
        archive: value.archive,
        archive_sha256: value.archiveSha256,
        json: value.json,
        json_sha256: value.artifactSha256,
        source_records: value.recordCount,
      })),
    };
    const contract = validateManifestContract(manifest, { USDA_WHOLE_FOOD_ARTIFACTS });
    assert.equal(contract.reduce((count, item) => count + item.expected.recordCount, 0), 8217);
    manifest.entries[0].source_records -= 1;
    assert.throws(() => validateManifestContract(manifest, { USDA_WHOLE_FOOD_ARTIFACTS }), /manifest metadata/);
  });

  it("reconciles all records into importable, excluded, held, duplicate, and error buckets", () => {
    const duplicate = rawFood();
    const foundation = fakeDataset("Foundation", [
      duplicate,
      structuredClone(duplicate),
      rawFood({ fdcId: 990101, description: "Synthetic food soup" }),
      rawFood({ fdcId: 990102, description: "x".repeat(121) }),
      null,
    ]);
    const srLegacy = fakeDataset("SR Legacy", [rawFood({ fdcId: 990103 })]);
    const importer = {
      USDA_WHOLE_FOOD_ARTIFACTS,
      USDA_WHOLE_FOOD_MAPPING_VERSION: "gymx2-fdc-whole-food-v1",
      sha256Text,
      stableJsonStringify,
      mapUsdaWholeFoodRecord,
    };

    const plan = buildPlan([foundation, srLegacy], importer);
    assert.deepEqual(plan.report.summary, {
      total: 6,
      importable: 2,
      excluded: 1,
      held: 2,
      duplicate: 1,
      error: 0,
      reasons: {
        validated: 2,
        exact_duplicate_fdc_record: 1,
        obvious_mixed_food_name: 1,
        food_name_limit_exceeded: 1,
        record_not_object: 1,
      },
    });
    assert.equal(plan.importable.length, 2);
    assert.equal(JSON.stringify(plan.report).includes("foodNutrients"), false);
    assert.equal(typeof plan.report.reportHash, "string");
  });

  it("exports report-bound 25-record SQL batches with a full reconciliation manifest", async () => {
    const specialName = 'Rice "quoted"; SELECT \'raw\';\ncrème brûlée';
    const foods = Array.from({ length: 26 }, (_, index) => rawFood({
      fdcId: 991000 + index,
      description: index === 0 ? specialName : `Synthetic export food ${index}`,
    }));
    const plan = buildPlan([fakeDataset("Foundation", foods)], fakeImporter());
    assert.equal(plan.importable.length, 26);
    assert.equal(SQL_EXPORT_BATCH_SIZE, 25);

    await withTempProgress(async (reportPath) => {
      const target = `${reportPath}.sql-export`;
      const result = await exportSqlBatches(plan, target);
      assert.equal(result.manifest.project.ref, "vftmkwwqioysetghbruk");
      assert.equal(result.manifest.project.url, productionUrl);
      assert.equal(result.manifest.planReportHash, plan.report.reportHash);
      assert.equal(result.manifest.importableRecordCount, 26);
      assert.equal(result.manifest.reconciliation.length, 26);
      assert.deepEqual(result.manifest.reconciliation, plan.report.records);
      assert.deepEqual(result.manifest.batches.map(({ order, recordCount }) => ({ order, recordCount })), [
        { order: 1, recordCount: 25 },
        { order: 2, recordCount: 1 },
      ]);
      assert.deepEqual(await readdir(result.exportDirectory), [
        "batch-0001.sql",
        "batch-0002.sql",
        "manifest.json",
      ]);

      for (const batch of result.manifest.batches) {
        const sql = await readFile(`${result.exportDirectory}/${batch.file}`, "utf8");
        assert.match(sql, /^BEGIN;\nSET LOCAL ROLE service_role;/);
        assert.match(sql, /SET LOCAL request\.jwt\.claims = '\{"role":"service_role"\}';/);
        assert.match(sql, /current_user IS DISTINCT FROM 'service_role'/);
        assert.match(sql, /current_setting\('request\.jwt\.claim\.role', true\)/);
        assert.match(sql, /current_setting\('request\.jwt\.claim\.sub', true\)/);
        assert.match(sql, /current_setting\('request\.jwt\.claims', true\)/);
        assert.match(sql, /effective_role IS DISTINCT FROM 'service_role' OR effective_subject IS NOT NULL/);
        assert.doesNotMatch(sql, /auth\.(?:role|uid)\(/);
        assert.match(sql, /public\.import_usda_whole_food\(jsonb,jsonb\)/);
        assert.match(sql, /p\.proargnames = ARRAY\['p_payload', 'p_provenance'\]::text\[\]/);
        assert.match(sql, /SET LOCAL ROLE service_role;/);
        assert.match(sql, /COMMIT;\n$/);
        assert.doesNotMatch(sql, /^\s*\\/m);
        assert.equal(sql.includes(specialName), false);
        assert.equal(sha256Bytes(Buffer.from(sql, "utf8")), batch.sqlSha256);

        const encodedJson = [...sql.matchAll(/pg_catalog\.decode\('([A-Za-z0-9+/=]+)', 'base64'\)/g)]
          .map(([, value]) => Buffer.from(value, "base64").toString("utf8"));
        const expectedRecords = plan.importable.slice((batch.order - 1) * SQL_EXPORT_BATCH_SIZE,
          (batch.order - 1) * SQL_EXPORT_BATCH_SIZE + batch.recordCount);
        assert.equal(encodedJson.length, expectedRecords.length * 2);
        expectedRecords.forEach((record, index) => {
          assert.equal(encodedJson[index * 2], stableJsonStringify(record.payload));
          assert.equal(encodedJson[index * 2 + 1], stableJsonStringify(record.provenance));
        });
      }

      const savedManifest = JSON.parse(await readFile(`${result.exportDirectory}/manifest.json`, "utf8"));
      assert.deepEqual(savedManifest, result.manifest);
    });
  });

  it("refuses an existing export directory and leaves its contents untouched", async () => {
    const plan = makePlan();
    await withTempProgress(async (reportPath) => {
      const target = `${reportPath}.existing-export`;
      await mkdir(target);
      await writeFile(`${target}/sentinel.txt`, "preserve", "utf8");
      await assert.rejects(exportSqlBatches(plan, target), /must be new and empty of prior artifacts/);
      assert.equal(await readFile(`${target}/sentinel.txt`, "utf8"), "preserve");
      assert.deepEqual(await readdir(target), ["sentinel.txt"]);
    });
  });

  it("refuses mapper errors or a missing or invalid error count before creating output", async () => {
    const mapperErrorPlan = makePlan(rawFood(), () => {
      throw new Error("Unexpected synthetic mapper failure");
    });
    assert.equal(mapperErrorPlan.report.summary.error, 1);

    await withTempProgress(async (reportPath) => {
      const errorTarget = `${reportPath}.mapper-error-export`;
      await assert.rejects(exportSqlBatches(mapperErrorPlan, errorTarget), /error count is exactly zero/);
      await assert.rejects(readdir(errorTarget), { code: "ENOENT" });

      const validPlan = makePlan();
      const missingCountTarget = `${reportPath}.missing-error-export`;
      delete validPlan.report.summary.error;
      await assert.rejects(exportSqlBatches(validPlan, missingCountTarget), /error count is exactly zero/);
      await assert.rejects(readdir(missingCountTarget), { code: "ENOENT" });

      for (const invalidCount of ["0", 0.5, -1]) {
        const invalidPlan = makePlan();
        invalidPlan.report.summary.error = invalidCount;
        const invalidTarget = `${reportPath}.invalid-error-${String(invalidCount).replaceAll(".", "-")}-export`;
        await assert.rejects(exportSqlBatches(invalidPlan, invalidTarget), /error count is exactly zero/);
        await assert.rejects(readdir(invalidTarget), { code: "ENOENT" });
      }
    });
  });

  it("refuses export paths inside the source repository", async () => {
    await assert.rejects(exportSqlBatches(makePlan(), process.cwd()), /outside the repository/);
  });

  it("rejects a changed dry-run report before creating SQL export output", async () => {
    const original = makePlan();
    const changed = makePlan(rawFood({ description: "Changed before SQL export" }));
    await withTempProgress(async (reportPath) => {
      const target = `${reportPath}.rejected-export`;
      await assert.rejects(exportOnlyWithMatchingReport(
        original.report,
        changed.report,
        changed,
        target,
      ), /does not match the exact current artifacts and mapping plan/);
      await assert.rejects(readFile(`${target}/manifest.json`, "utf8"), { code: "ENOENT" });
    });
  });

  it("holds both rows when one FDC ID has conflicting record content or dataset identity", () => {
    const foundation = fakeDataset("Foundation", [rawFood({ fdcId: 990200 })]);
    const srLegacy = fakeDataset("SR Legacy", [rawFood({ fdcId: 990200, description: "Different source record" })]);
    const importer = {
      USDA_WHOLE_FOOD_ARTIFACTS,
      USDA_WHOLE_FOOD_MAPPING_VERSION: "gymx2-fdc-whole-food-v1",
      sha256Text,
      stableJsonStringify,
      mapUsdaWholeFoodRecord,
    };

    const plan = buildPlan([foundation, srLegacy], importer);
    assert.equal(plan.importable.length, 0);
    assert.equal(plan.report.summary.held, 2);
    assert.equal(plan.report.records.every((record) => record.reason === "conflicting_duplicate_fdc_id"), true);
  });

  it("binds mapped payload and provenance so a same-version mapping change invalidates the saved report", async () => {
    const original = makePlan();
    const changedMapper = (input, dataType, recordSha256) => {
      const mapped = mapUsdaWholeFoodRecord(input, dataType, recordSha256);
      return "excluded" in mapped ? mapped : {
        ...mapped,
        payload: {
          ...mapped.payload,
          importReviewFlags: [...mapped.payload.importReviewFlags, "same_version_mapping_change"],
        },
      };
    };
    const changed = makePlan(rawFood(), changedMapper);
    assert.equal(changed.report.mappingVersion, original.report.mappingVersion);
    assert.notEqual(
      changed.report.records[0].mappedBundleSha256,
      original.report.records[0].mappedBundleSha256,
    );
    assert.notEqual(changed.report.reportHash, original.report.reportHash);

    let rpcCalls = 0;
    await assert.rejects(applyOnlyWithMatchingReport(
      original.report,
      changed.report,
      async () => { rpcCalls += 1; },
    ), /does not match the exact current artifacts and mapping plan/);
    assert.equal(rpcCalls, 0);
  });

  it("rejects changed parsed artifact bytes and never reaches the RPC gate", async () => {
    const originalBytes = Buffer.from(JSON.stringify({ FoundationFoods: [rawFood()] }), "utf8");
    const expectedHash = sha256Bytes(originalBytes);
    const parsedOriginal = parseJsonBytes(originalBytes);
    assert.deepEqual(parsedOriginal.value.FoundationFoods[0], rawFood());

    const alteredBytes = Buffer.from(JSON.stringify({
      FoundationFoods: [rawFood({ description: "Altered synthetic food" })],
    }), "utf8");
    const parsedAltered = parseJsonBytes(alteredBytes);
    assert.throws(() => assertJsonArtifactHash(parsedAltered.bytes, expectedHash, "Foundation"), /JSON hash mismatch/);

    const saved = makePlan().report;
    const altered = makePlan(rawFood({ description: "Altered synthetic food" })).report;
    let rpcCalls = 0;
    await assert.rejects(applyOnlyWithMatchingReport(saved, altered, async () => { rpcCalls += 1; }),
      /does not match the exact current artifacts and mapping plan/);
    assert.equal(rpcCalls, 0);
  });

  it("applies only to the pinned production host and counts only a canonical UUID response", async () => {
    const plan = makePlan();
    await withTempProgress(async (reportPath) => {
      let request;
      const result = await applyPlan(plan, reportPath, {
        env: {
          GYMX2_USDA_SUPABASE_URL: productionUrl,
          GYMX2_USDA_SERVICE_ROLE_KEY: "synthetic-test-key",
        },
        fetchImpl: async (url, options) => {
          request = { url: String(url), options };
          return { ok: true, status: 200, text: async () => JSON.stringify(testUuid) };
        },
      });
      assert.equal(result.succeeded, 1);
      assert.equal(request.url, `${productionUrl}/rest/v1/rpc/import_usda_whole_food`);
      assert.equal(request.options.signal instanceof AbortSignal, true);
      assert.equal(request.options.redirect, "error");
      assert.equal(APPLY_TIMEOUT_MS, 15_000);
      assert.deepEqual(JSON.parse(request.options.body).p_provenance, plan.importable[0].provenance);
    });

    let rpcCalls = 0;
    await withTempProgress(async (reportPath) => {
      await assert.rejects(applyPlan(plan, reportPath, {
        env: {
          GYMX2_USDA_SUPABASE_URL: "https://unrelated.example",
          GYMX2_USDA_SERVICE_ROLE_KEY: "synthetic-test-key",
        },
        fetchImpl: async () => { rpcCalls += 1; return { ok: true, status: 200, text: async () => JSON.stringify(testUuid) }; },
      }), /pinned to the verified GYMX2 Supabase project URL/);
    });
    assert.equal(rpcCalls, 0);

    let redirectPolicy;
    await withTempProgress(async (reportPath) => {
      await assert.rejects(applyPlan(plan, reportPath, {
        env: {
          GYMX2_USDA_SUPABASE_URL: productionUrl,
          GYMX2_USDA_SERVICE_ROLE_KEY: "synthetic-test-key",
        },
        fetchImpl: async (_url, options) => {
          redirectPolicy = options.redirect;
          if (options.redirect !== "error") {
            return { ok: true, status: 200, text: async () => JSON.stringify(testUuid) };
          }
          throw new TypeError("synthetic redirect rejected by fetch policy");
        },
      }), /synthetic redirect rejected by fetch policy/);
      const progress = JSON.parse(await readFile(`${reportPath}.apply.json`, "utf8"));
      assert.equal(progress.succeeded, 0);
      assert.equal(progress.failure.kind, "rpc_transport_error");
    });
    assert.equal(redirectPolicy, "error");
  });

  it("does not count a successful HTTP status with an invalid RPC body", async () => {
    const plan = makePlan();
    await withTempProgress(async (reportPath) => {
      await assert.rejects(applyPlan(plan, reportPath, {
        env: {
          GYMX2_USDA_SUPABASE_URL: productionUrl,
          GYMX2_USDA_SERVICE_ROLE_KEY: "synthetic-test-key",
        },
        fetchImpl: async () => ({ ok: true, status: 200, text: async () => "{}" }),
      }), /returned an invalid food ID/);
      const progress = JSON.parse(await readFile(`${reportPath}.apply.json`, "utf8"));
      assert.equal(progress.succeeded, 0);
      assert.equal(progress.failure.kind, "invalid_rpc_result");
    });
  });

  it("permits fake transport to loopback only in explicit local-rehearsal mode", async () => {
    const plan = makePlan();
    await withTempProgress(async (reportPath) => {
      let rpcCalls = 0;
      await assert.rejects(applyPlan(plan, reportPath, {
        env: {
          GYMX2_USDA_SUPABASE_URL: "http://127.0.0.1:54321",
          GYMX2_USDA_SERVICE_ROLE_KEY: "synthetic-test-key",
        },
        fetchImpl: async () => { rpcCalls += 1; return { ok: true, status: 200, text: async () => JSON.stringify(testUuid) }; },
      }), /pinned to the verified GYMX2 Supabase project URL/);
      assert.equal(rpcCalls, 0);
    });

    await withTempProgress(async (reportPath) => {
      let rpcCalls = 0;
      const result = await applyPlan(plan, reportPath, {
        localRehearsal: true,
        env: {
          GYMX2_USDA_SUPABASE_URL: "http://127.0.0.1:54321",
          GYMX2_USDA_SERVICE_ROLE_KEY: "synthetic-test-key",
        },
        fetchImpl: async () => {
          rpcCalls += 1;
          return { ok: true, status: 200, text: async () => JSON.stringify(testUuid) };
        },
      });
      assert.equal(result.succeeded, 1);
      assert.equal(rpcCalls, 1);
    });
  });
});
