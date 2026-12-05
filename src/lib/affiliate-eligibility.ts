export type AffiliateCommissionEligibility =
  | "eligible"
  | "excluded_gear"
  | "excluded_apparel"
  | "unknown";

type EligibilityRpcRow = {
  commission_id: string;
  status: string;
  eligibility: AffiliateCommissionEligibility;
};

type EligibilityRpcResponse = {
  data: unknown;
  error: unknown;
};

type CommissionPageResponse = {
  data: unknown;
  error: unknown;
  count: number | null;
};

// Supabase/PostgREST can truncate table-returning RPC results at max_rows=1000.
// Keep each request at or below that server-side row cap.
export const MAX_COMMISSION_ELIGIBILITY_BATCH_SIZE = 1000;
export const MAX_COMMISSION_ELIGIBILITY_IDS = 50_000;
export const COMMISSION_HISTORY_PAGE_SIZE = 1000;

const ELIGIBILITY_VALUES = new Set<AffiliateCommissionEligibility>([
  "eligible",
  "excluded_gear",
  "excluded_apparel",
  "unknown",
]);
const COMMISSION_STATUSES = new Set(["pending", "paid", "void"]);

/**
 * Read every row under a fixed cap. Counts must remain stable across pages and
 * each range must be complete before callers can use the result for balances
 * or payouts.
 */
export async function loadCompleteAffiliateCommissionRows<T>(
  request: (
    offset: number,
    pageSize: number,
  ) => PromiseLike<CommissionPageResponse>,
) {
  const rows: T[] = [];
  const seenIds = new Set<string>();
  let expectedCount: number | null = null;
  for (let offset = 0; ; ) {
    let page: CommissionPageResponse;
    try {
      page = await request(offset, COMMISSION_HISTORY_PAGE_SIZE);
    } catch {
      return { rows, complete: false };
    }
    if (
      page.error ||
      page.count === null ||
      !Number.isSafeInteger(page.count) ||
      page.count < 0 ||
      !Array.isArray(page.data)
    ) {
      return { rows, complete: false };
    }
    if (expectedCount !== null && page.count !== expectedCount) {
      return { rows, complete: false };
    }
    expectedCount = page.count;
    if (expectedCount > MAX_COMMISSION_ELIGIBILITY_IDS) {
      return { rows, complete: false };
    }
    const expectedPageLength = Math.min(
      COMMISSION_HISTORY_PAGE_SIZE,
      expectedCount - offset,
    );
    if (page.data.length !== expectedPageLength) {
      return { rows, complete: false };
    }
    for (const value of page.data) {
      if (!value || typeof value !== "object") {
        return { rows, complete: false };
      }
      const id = (value as { id?: unknown }).id;
      if (typeof id !== "string" || id.length === 0 || seenIds.has(id)) {
        return { rows, complete: false };
      }
      seenIds.add(id);
    }
    rows.push(...(page.data as T[]));
    if (rows.length === expectedCount) return { rows, complete: true };
    if (page.data.length === 0) return { rows, complete: false };
    offset += page.data.length;
  }
}

function unknownMap(
  ids: string[],
): Map<string, AffiliateCommissionEligibility> {
  return new Map(
    ids.map((id): [string, AffiliateCommissionEligibility] => [id, "unknown"]),
  );
}

function resolveBatch(
  ids: string[],
  data: unknown,
  expectedStatus?: string | Map<string, string>,
) {
  const result = unknownMap(ids);
  if (!Array.isArray(data) || data.length !== ids.length) {
    return { eligibility: result, complete: false };
  }

  const expectedIds = new Set(ids);
  if (expectedIds.size !== ids.length) {
    return { eligibility: result, complete: false };
  }

  const seen = new Set<string>();
  for (const value of data) {
    if (!value || typeof value !== "object") {
      return { eligibility: unknownMap(ids), complete: false };
    }
    const row = value as Partial<EligibilityRpcRow>;
    const expectedRowStatus =
      typeof expectedStatus === "string"
        ? expectedStatus
        : expectedStatus?.get(row.commission_id ?? "");
    if (
      typeof row.commission_id !== "string" ||
      !expectedIds.has(row.commission_id) ||
      seen.has(row.commission_id) ||
      typeof row.status !== "string" ||
      !COMMISSION_STATUSES.has(row.status) ||
      (expectedRowStatus !== undefined && row.status !== expectedRowStatus) ||
      typeof row.eligibility !== "string" ||
      !ELIGIBILITY_VALUES.has(row.eligibility as AffiliateCommissionEligibility)
    ) {
      return { eligibility: unknownMap(ids), complete: false };
    }
    if (
      (row.status === "paid" || row.status === "void") &&
      row.eligibility !== "eligible"
    ) {
      return { eligibility: unknownMap(ids), complete: false };
    }
    seen.add(row.commission_id);
    result.set(
      row.commission_id,
      row.eligibility as AffiliateCommissionEligibility,
    );
  }

  if (seen.size !== ids.length) {
    return { eligibility: unknownMap(ids), complete: false };
  }
  return { eligibility: result, complete: true };
}

/**
 * Load eligibility in bounded requests. Any query error, missing row, duplicate
 * row, or malformed response marks that entire batch unknown and incomplete.
 */
export async function loadAffiliateCommissionEligibility(
  ids: string[],
  request: (batch: string[]) => PromiseLike<EligibilityRpcResponse>,
  expectedStatus?: string | Map<string, string>,
) {
  const eligibility = unknownMap(ids);
  if (ids.length > MAX_COMMISSION_ELIGIBILITY_IDS) {
    return { eligibility, complete: false };
  }
  if (new Set(ids).size !== ids.length) {
    return { eligibility, complete: false };
  }

  const batches: string[][] = [];
  for (let offset = 0; offset < ids.length; offset += MAX_COMMISSION_ELIGIBILITY_BATCH_SIZE) {
    batches.push(ids.slice(offset, offset + MAX_COMMISSION_ELIGIBILITY_BATCH_SIZE));
  }

  let complete = true;
  const responses = await Promise.all(
    batches.map(async (batch) => {
      try {
        return await request(batch);
      } catch {
        return { data: null, error: new Error("Eligibility lookup failed") };
      }
    }),
  );

  responses.forEach((response, index) => {
    const batch = batches[index];
    if (!batch) return;
    if (response.error) {
      complete = false;
      return;
    }
    const resolved = resolveBatch(batch, response.data, expectedStatus);
    if (!resolved.complete) {
      complete = false;
      return;
    }
    for (const [id, value] of resolved.eligibility) eligibility.set(id, value);
  });

  return { eligibility, complete };
}
