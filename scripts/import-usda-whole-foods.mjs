import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MAPPING_MODULE = "../src/lib/usda-whole-food-import.ts";
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OFFICIAL_INDEX = "https://fdc.nal.usda.gov/download-datasets/";
const PRODUCTION_SUPABASE_URL = "https://vftmkwwqioysetghbruk.supabase.co";
const PRODUCTION_SUPABASE_PROJECT_REF = "vftmkwwqioysetghbruk";
const APPLY_TIMEOUT_MS = 15_000;
const SQL_EXPORT_BATCH_SIZE = 25;
const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function parseArgs(argv) {
  const options = { apply: false, dryRun: false, localRehearsal: false, exportSql: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") options.apply = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--local-rehearsal") options.localRehearsal = true;
    else if (arg === "--export-sql") {
      const value = argv[index + 1];
      if (!value) throw new Error("--export-sql needs a new output directory");
      options.exportSql = value;
      index += 1;
    }
    else if (["--manifest", "--foundation", "--sr-legacy", "--report"].includes(arg)) {
      const value = argv[index + 1];
      if (!value) throw new Error(`${arg} needs a path`);
      options[arg.slice(2).replaceAll("-", "")] = value;
      index += 1;
    } else if (arg === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  const requestedActions = Number(options.apply) + Number(options.dryRun) + Number(options.exportSql !== null);
  if (requestedActions > 1) throw new Error("Choose only one of --apply, --dry-run, or --export-sql");
  if (options.localRehearsal && !options.apply) throw new Error("--local-rehearsal is only valid with --apply");
  return options;
}

function usage() {
  return [
    "Offline USDA whole-food import (dry-run unless --apply is explicit)",
    "node --experimental-strip-types scripts/import-usda-whole-foods.mjs --manifest <manifest.json> --foundation <Foundation.json> --sr-legacy <SRLegacy.json> --report <outside-repo-report.json> [--dry-run|--apply [--local-rehearsal]|--export-sql <new-outside-repo-directory>]",
    "--apply rereads and verifies all artifacts and the exact dry-run report before any service-RPC write.",
    "Production apply is pinned to the exact GYMX2 Supabase URL. --local-rehearsal permits only loopback HTTP targets.",
    "--export-sql writes fixed, guarded SQL batches only after revalidating the saved dry-run report; it never connects to a database.",
  ].join("\n");
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stableJsonStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableJsonStringify).join(",")}]`;
  if (!isRecord(value)) {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error("Value is not JSON serializable");
    return serialized;
  }
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJsonStringify(value[key])}`).join(",")}}`;
}

function sha256Text(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function sha256Bytes(value) {
  return createHash("sha256").update(value).digest("hex");
}

function sha256File(path) {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);
    stream.on("error", rejectHash);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolveHash(hash.digest("hex")));
  });
}

function assertOutsideRepo(path) {
  if (typeof path !== "string" || !isAbsolute(path)) {
    throw new Error("Report and export paths must be absolute and outside the repository");
  }
  const absolute = resolve(path);
  const rel = relative(REPO_ROOT, absolute);
  const isInsideRepo = rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
  if (isInsideRepo) {
    throw new Error("Report and export paths must be absolute and outside the repository");
  }
  return absolute;
}

async function createFreshExportDirectory(path) {
  const absolute = assertOutsideRepo(path);
  const [realRepositoryRoot, realParent] = await Promise.all([
    realpath(REPO_ROOT),
    realpath(dirname(absolute)),
  ]);
  const realDestination = resolve(realParent, basename(absolute));
  const destinationRelative = relative(realRepositoryRoot, realDestination);
  const destinationIsInsideRepo = destinationRelative === ""
    || (!isAbsolute(destinationRelative) && destinationRelative !== ".."
      && !destinationRelative.startsWith(`..${sep}`));
  if (destinationIsInsideRepo) {
    throw new Error("SQL export directory must resolve outside the repository");
  }

  try {
    await lstat(realDestination);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    await mkdir(realDestination);
    return realDestination;
  }
  throw new Error("SQL export directory must be new and empty of prior artifacts");
}

async function loadImporter() {
  if (!process.execArgv.includes("--experimental-strip-types")) {
    throw new Error("Run with Node's --experimental-strip-types flag to load the typed offline mapper");
  }
  return import(MAPPING_MODULE);
}

async function readJson(path) {
  return parseJsonBytes(await readFile(path));
}

function parseJsonBytes(inputBytes) {
  const bytes = Buffer.from(inputBytes);
  return { bytes, value: JSON.parse(bytes.toString("utf8")) };
}

function assertJsonArtifactHash(bytes, expectedHash, dataType) {
  if (sha256Bytes(bytes) !== expectedHash) throw new Error(`${dataType} JSON hash mismatch`);
}

function validateManifestContract(manifest, importer) {
  if (!isRecord(manifest) || manifest.retrieved_on !== "2026-12-05"
      || manifest.official_index !== OFFICIAL_INDEX
      || manifest.runtime_usda_api_calls !== false || manifest.imported_to_database !== false
      || !Array.isArray(manifest.entries) || manifest.entries.length !== 2) {
    throw new Error("Manifest is not the expected two-file official offline artifact manifest");
  }
  return ["Foundation", "SR Legacy"].map((dataType) => {
    const expected = importer.USDA_WHOLE_FOOD_ARTIFACTS[dataType];
    const entry = manifest.entries.find((candidate) => candidate?.dataset === dataType);
    if (!entry || entry.release !== expected.release
        || entry.archive !== expected.archive
        || entry.json !== expected.json
        || entry.archive_sha256?.toLowerCase() !== expected.archiveSha256
        || entry.json_sha256?.toLowerCase() !== expected.artifactSha256
        || entry.source_records !== expected.recordCount) {
      throw new Error(`${dataType} manifest metadata does not match the pinned artifact contract`);
    }
    return { dataType, expected };
  });
}

async function verifyArtifacts(options, importer) {
  const manifestPath = resolve(options.manifest ?? "");
  const manifestResult = await readJson(manifestPath);
  const manifest = manifestResult.value;
  const manifestContract = validateManifestContract(manifest, importer);
  const datasets = [];
  const suppliedPaths = {
    Foundation: resolve(options.foundation ?? ""),
    "SR Legacy": resolve(options.srlegacy ?? ""),
  };
  for (const { dataType, expected } of manifestContract) {
    const jsonPath = suppliedPaths[dataType];
    if (basename(jsonPath) !== expected.json) throw new Error(`${dataType} JSON path must use ${expected.json}`);
    const archivePath = resolve(dirname(manifestPath), expected.archive);
    const [archiveHash, parsed] = await Promise.all([
      sha256File(archivePath),
      readJson(jsonPath),
    ]);
    if (archiveHash !== expected.archiveSha256) throw new Error(`${dataType} archive hash mismatch`);
    assertJsonArtifactHash(parsed.bytes, expected.artifactSha256, dataType);
    const root = parsed.value;
    if (!isRecord(root) || !Array.isArray(root[expected.rootKey])) {
      throw new Error(`${dataType} JSON root must contain an array at ${expected.rootKey}`);
    }
    if (root[expected.rootKey].length !== expected.recordCount) {
      throw new Error(`${dataType} root record count mismatch: expected ${expected.recordCount}, got ${root[expected.rootKey].length}`);
    }
    datasets.push({ dataType, expected, jsonPath, records: root[expected.rootKey] });
  }
  return datasets;
}

function buildPlan(datasets, importer) {
  const internalRecords = [];
  const firstByFdcId = new Map();
  for (const dataset of datasets) {
    for (let index = 0; index < dataset.records.length; index += 1) {
      const raw = dataset.records[index];
      let record;
      if (isRecord(raw) && typeof raw.fdcId === "number" && Number.isSafeInteger(raw.fdcId)) {
        record = { dataset: dataset.dataType, index, fdcId: raw.fdcId, recordSha256: null, mappedBundleSha256: null, outcome: "held", reason: "unclassified" };
      } else {
        record = { dataset: dataset.dataType, index, fdcId: null, recordSha256: null, mappedBundleSha256: null, outcome: "held", reason: "invalid_fdc_record" };
      }
      try {
        const recordSha256 = importer.sha256Text(importer.stableJsonStringify(raw));
        record.recordSha256 = recordSha256;
        const mapped = importer.mapUsdaWholeFoodRecord(raw, dataset.dataType, recordSha256);
        if ("excluded" in mapped) {
          record.outcome = "excluded";
          record.reason = mapped.excluded;
        } else {
          record.fdcId = mapped.payload.fdcId;
          record.recordSha256 = mapped.provenance.recordSha256;
          record.outcome = "importable";
          record.reason = "validated";
          record.payload = mapped.payload;
          record.provenance = mapped.provenance;
          record.mappedBundleSha256 = importer.sha256Text(importer.stableJsonStringify({
            payload: mapped.payload,
            provenance: mapped.provenance,
          }));
        }
      } catch (error) {
        if (error?.name === "UsdaImportHoldError" && typeof error.reason === "string") {
          record.outcome = "held";
          record.reason = error.reason;
        } else {
          record.outcome = "error";
          record.reason = "unexpected_mapper_error";
        }
      }

      if (record.fdcId !== null) {
        const previous = firstByFdcId.get(record.fdcId);
        if (previous) {
          const exactDuplicate = previous.recordSha256 === record.recordSha256
            && previous.dataset === record.dataset;
          if (exactDuplicate) {
            record.outcome = "duplicate";
            record.reason = "exact_duplicate_fdc_record";
            delete record.payload;
            delete record.provenance;
          } else {
            previous.outcome = "held";
            previous.reason = "conflicting_duplicate_fdc_id";
            delete previous.payload;
            delete previous.provenance;
            record.outcome = "held";
            record.reason = "conflicting_duplicate_fdc_id";
            delete record.payload;
            delete record.provenance;
          }
        } else {
          firstByFdcId.set(record.fdcId, record);
        }
      }
      internalRecords.push(record);
    }
  }

  const summary = { total: internalRecords.length, importable: 0, excluded: 0, held: 0, duplicate: 0, error: 0, reasons: {} };
  const reportRecords = internalRecords.map((record) => {
    summary[record.outcome] += 1;
    summary.reasons[record.reason] = (summary.reasons[record.reason] ?? 0) + 1;
    return {
      dataset: record.dataset,
      index: record.index,
      fdcId: record.fdcId,
      recordSha256: record.recordSha256,
      mappedBundleSha256: record.mappedBundleSha256,
      outcome: record.outcome,
      reason: record.reason,
    };
  });
  const base = {
    mappingVersion: importer.USDA_WHOLE_FOOD_MAPPING_VERSION,
    datasets: datasets.map(({ dataType, expected }) => ({
      dataset: dataType,
      release: expected.release,
      artifactSha256: expected.artifactSha256,
      archiveSha256: expected.archiveSha256,
      rootKey: expected.rootKey,
      recordCount: expected.recordCount,
    })),
    summary,
    records: reportRecords,
  };
  const reportHash = importer.sha256Text(importer.stableJsonStringify(base));
  return {
    report: { ...base, reportHash },
    importable: internalRecords.filter((record) => record.outcome === "importable"),
  };
}

function assertApplyReportMatches(saved, current) {
  if (!isRecord(saved) || saved.reportHash !== current.reportHash
      || saved.mappingVersion !== current.mappingVersion
      || stableJsonStringify(saved) !== stableJsonStringify(current)) {
    throw new Error("Apply report does not match the exact current artifacts and mapping plan");
  }
}

async function applyOnlyWithMatchingReport(saved, current, apply) {
  assertApplyReportMatches(saved, current);
  return apply();
}

function verifiedImportableRecords(plan) {
  if (!isRecord(plan) || !isRecord(plan.report) || !Array.isArray(plan.report.records)
      || !Array.isArray(plan.importable)) {
    throw new Error("SQL export requires the complete verified import plan");
  }
  if (!Number.isSafeInteger(plan.report.summary?.error) || plan.report.summary.error !== 0) {
    throw new Error("SQL export is blocked unless the dry-run mapper error count is exactly zero");
  }
  const reportByLocation = new Map(plan.report.records.map((record) => [
    `${record.dataset}:${record.index}`,
    record,
  ]));
  const reportImportableCount = plan.report.records.filter((record) => record.outcome === "importable").length;
  if (reportImportableCount !== plan.importable.length
      || plan.report.summary?.importable !== plan.importable.length) {
    throw new Error("SQL export report does not reconcile to the importable payload count");
  }

  for (const record of plan.importable) {
    if (!isRecord(record.payload) || !isRecord(record.provenance)
        || !Number.isSafeInteger(record.fdcId) || record.payload.fdcId !== record.fdcId
        || record.provenance.dataset !== record.dataset
        || record.provenance.recordSha256 !== record.recordSha256) {
      throw new Error("SQL export plan contains an invalid payload or provenance binding");
    }
    const reportRecord = reportByLocation.get(`${record.dataset}:${record.index}`);
    const bundleSha256 = sha256Text(stableJsonStringify({
      payload: record.payload,
      provenance: record.provenance,
    }));
    if (!reportRecord || reportRecord.outcome !== "importable"
        || reportRecord.fdcId !== record.fdcId
        || reportRecord.recordSha256 !== record.recordSha256
        || reportRecord.mappedBundleSha256 !== bundleSha256) {
      throw new Error("SQL export payload does not match the mapped bundle bound in the dry-run report");
    }
  }
  return plan.importable;
}

const SQL_RPC_CONTRACT_GUARD = `DO $gymx2_usda_rpc_guard$
DECLARE
  rpc_oid oid;
  overload_count integer;
  claims jsonb;
  effective_role text;
  effective_subject text;
BEGIN
  IF current_user IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'USDA SQL export requires service_role with no user identity' USING ERRCODE = '42501';
  END IF;

  claims := COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
  effective_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    claims ->> 'role'
  );
  effective_subject := COALESCE(
    NULLIF(current_setting('request.jwt.claim.sub', true), ''),
    NULLIF(claims ->> 'sub', '')
  );
  IF effective_role IS DISTINCT FROM 'service_role' OR effective_subject IS NOT NULL THEN
    RAISE EXCEPTION 'USDA SQL export requires service_role with no user identity' USING ERRCODE = '42501';
  END IF;

  SELECT pg_catalog.count(*)::integer INTO overload_count
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'import_usda_whole_food';
  IF overload_count <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one USDA import RPC overload';
  END IF;

  rpc_oid := pg_catalog.to_regprocedure('public.import_usda_whole_food(jsonb,jsonb)');
  IF rpc_oid IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    WHERE p.oid = rpc_oid
      AND p.pronargs = 2
      AND p.proargnames = ARRAY['p_payload', 'p_provenance']::text[]
      AND p.prorettype = pg_catalog.to_regtype('uuid')
      AND p.prosecdef
  ) THEN
    RAISE EXCEPTION 'The deployed USDA import RPC does not match the two-argument 1100 contract';
  END IF;
END
$gymx2_usda_rpc_guard$;`;

function buildSqlBatch(records) {
  const recordCalls = records.map((record) => {
    const payloadBase64 = Buffer.from(stableJsonStringify(record.payload), "utf8").toString("base64");
    const provenanceBase64 = Buffer.from(stableJsonStringify(record.provenance), "utf8").toString("base64");
    return `DO $gymx2_usda_import_record$
DECLARE
  imported_food_id uuid;
BEGIN
  imported_food_id := public.import_usda_whole_food(
    pg_catalog.convert_from(pg_catalog.decode('${payloadBase64}', 'base64'), 'UTF8')::jsonb,
    pg_catalog.convert_from(pg_catalog.decode('${provenanceBase64}', 'base64'), 'UTF8')::jsonb
  );
  IF imported_food_id IS NULL THEN
    RAISE EXCEPTION 'USDA import RPC returned no food ID';
  END IF;
END
$gymx2_usda_import_record$;`;
  }).join("\n");

  return [
    "BEGIN;",
    "SET LOCAL ROLE service_role;",
    "SET LOCAL request.jwt.claims = '{\"role\":\"service_role\"}';",
    SQL_RPC_CONTRACT_GUARD,
    recordCalls,
    "COMMIT;",
    "",
  ].join("\n");
}

async function exportSqlBatches(plan, outputDirectory) {
  const importable = verifiedImportableRecords(plan);
  const exportDirectory = await createFreshExportDirectory(outputDirectory);
  const batches = [];
  for (let offset = 0; offset < importable.length; offset += SQL_EXPORT_BATCH_SIZE) {
    const batchRecords = importable.slice(offset, offset + SQL_EXPORT_BATCH_SIZE);
    const order = batches.length + 1;
    const file = `batch-${String(order).padStart(4, "0")}.sql`;
    const sql = buildSqlBatch(batchRecords);
    const bytes = Buffer.from(sql, "utf8");
    await writeFile(join(exportDirectory, file), bytes, { flag: "wx" });
    batches.push({
      order,
      file,
      recordCount: batchRecords.length,
      fdcIds: batchRecords.map((record) => record.fdcId),
      sqlSha256: sha256Bytes(bytes),
    });
  }

  const manifest = {
    formatVersion: 1,
    project: {
      ref: PRODUCTION_SUPABASE_PROJECT_REF,
      url: PRODUCTION_SUPABASE_URL,
    },
    rpc: {
      signature: "public.import_usda_whole_food(jsonb,jsonb)",
      arguments: ["p_payload jsonb", "p_provenance jsonb"],
      returns: "uuid",
    },
    planReportHash: plan.report.reportHash,
    mappingVersion: plan.report.mappingVersion,
    batchSize: SQL_EXPORT_BATCH_SIZE,
    importableRecordCount: importable.length,
    batchCount: batches.length,
    summary: plan.report.summary,
    datasets: plan.report.datasets,
    reconciliation: plan.report.records,
    batches,
  };
  await writeFile(join(exportDirectory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });
  return { exportDirectory, manifest };
}

async function exportOnlyWithMatchingReport(saved, current, plan, outputDirectory) {
  assertApplyReportMatches(saved, current);
  return exportSqlBatches(plan, outputDirectory);
}

async function writeJsonAtomic(path, value) {
  const temporaryPath = `${path}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "w" });
  await rename(temporaryPath, path);
}

function validateApplyTarget(endpoint, localRehearsal) {
  if (typeof endpoint !== "string" || endpoint.length === 0) {
    throw new Error("Explicit apply requires the dedicated GYMX2_USDA Supabase URL and service-role environment values");
  }
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("The configured USDA Supabase URL is invalid");
  }
  if (url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) {
    throw new Error("The USDA Supabase URL cannot include credentials, a path, a query, or a fragment");
  }
  if (localRehearsal) {
    const loopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname.toLowerCase());
    if (url.protocol !== "http:" || !loopback) {
      throw new Error("Local rehearsal apply is restricted to loopback HTTP URLs");
    }
    return url;
  }
  if (endpoint !== PRODUCTION_SUPABASE_URL) {
    throw new Error("Production USDA apply is pinned to the verified GYMX2 Supabase project URL");
  }
  return url;
}

async function applyPlan(plan, reportPath, {
  fetchImpl = fetch,
  env = process.env,
  localRehearsal = false,
} = {}) {
  if (plan.report.summary.error > 0) throw new Error("Apply is blocked while the dry-run contains mapper errors");
  const endpoint = env.GYMX2_USDA_SUPABASE_URL;
  const serviceRoleKey = env.GYMX2_USDA_SERVICE_ROLE_KEY;
  if (!endpoint || !serviceRoleKey) throw new Error("Explicit apply requires the dedicated GYMX2_USDA Supabase URL and service-role environment values");
  const url = validateApplyTarget(endpoint, localRehearsal);

  const progressPath = `${reportPath}.apply.json`;
  const progress = {
    mappingVersion: plan.report.mappingVersion,
    planReportHash: plan.report.reportHash,
    totalImportable: plan.importable.length,
    attempted: 0,
    succeeded: 0,
    status: "running",
    lastFdcId: null,
    failure: null,
  };
  await writeJsonAtomic(progressPath, progress);
  for (const record of plan.importable) {
    progress.attempted += 1;
    progress.lastFdcId = record.fdcId;
    try {
      const response = await fetchImpl(new URL("/rest/v1/rpc/import_usda_whole_food", url), {
        method: "POST",
        redirect: "error",
        headers: {
          apikey: serviceRoleKey,
          authorization: `Bearer ${serviceRoleKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ p_payload: record.payload, p_provenance: record.provenance }),
        signal: AbortSignal.timeout(APPLY_TIMEOUT_MS),
      });
      if (!response.ok) {
        progress.status = "stopped";
        progress.failure = { kind: "rpc_http_status", status: response.status, fdcId: record.fdcId };
        await writeJsonAtomic(progressPath, progress);
        throw new Error(`Import RPC stopped at FDC ${record.fdcId} with HTTP ${response.status}`);
      }
      let returnedId;
      try {
        returnedId = JSON.parse(await response.text());
      } catch {
        returnedId = null;
      }
      if (typeof returnedId !== "string" || !CANONICAL_UUID.test(returnedId)) {
        progress.status = "stopped";
        progress.failure = { kind: "invalid_rpc_result", fdcId: record.fdcId };
        await writeJsonAtomic(progressPath, progress);
        throw new Error(`Import RPC returned an invalid food ID for FDC ${record.fdcId}`);
      }
      progress.succeeded += 1;
      await writeJsonAtomic(progressPath, progress);
    } catch (error) {
      if (progress.status === "running") {
        progress.status = "stopped";
        progress.failure = { kind: "rpc_transport_error", fdcId: record.fdcId };
        await writeJsonAtomic(progressPath, progress);
      }
      throw error;
    }
  }
  progress.status = "complete";
  await writeJsonAtomic(progressPath, progress);
  return progress;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }
  if (!options.manifest || !options.foundation || !options.srlegacy || !options.report) {
    throw new Error(`Required paths are missing.\n${usage()}`);
  }
  const reportPath = assertOutsideRepo(options.report);
  const importerModule = await loadImporter();
  const importer = { ...importerModule, sha256Text, stableJsonStringify };
  const datasets = await verifyArtifacts(options, importer);
  const plan = buildPlan(datasets, importer);

  if (options.exportSql) {
    const saved = (await readJson(reportPath)).value;
    const result = await exportOnlyWithMatchingReport(saved, plan.report, plan, options.exportSql);
    console.log(JSON.stringify({
      reportPath,
      reportHash: plan.report.reportHash,
      exportDirectory: result.exportDirectory,
      importableRecordCount: result.manifest.importableRecordCount,
      batchCount: result.manifest.batchCount,
    }, null, 2));
    return;
  }

  if (options.apply) {
    const saved = (await readJson(reportPath)).value;
    const result = await applyOnlyWithMatchingReport(saved, plan.report, () => applyPlan(
      plan,
      reportPath,
      { localRehearsal: options.localRehearsal },
    ));
    console.log(JSON.stringify({ reportPath, reportHash: plan.report.reportHash, apply: result }, null, 2));
    return;
  }

  await writeJsonAtomic(reportPath, plan.report);
  console.log(JSON.stringify({ reportPath, reportHash: plan.report.reportHash, summary: plan.report.summary }, null, 2));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(`USDA importer stopped: ${error.message}`);
    process.exitCode = 1;
  });
}

export {
  APPLY_TIMEOUT_MS,
  SQL_EXPORT_BATCH_SIZE,
  applyOnlyWithMatchingReport,
  applyPlan,
  assertApplyReportMatches,
  assertJsonArtifactHash,
  buildPlan,
  exportOnlyWithMatchingReport,
  exportSqlBatches,
  parseArgs,
  parseJsonBytes,
  sha256Bytes,
  sha256Text,
  stableJsonStringify,
  validateApplyTarget,
  validateManifestContract,
};
