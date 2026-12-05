export type CompletePage<T> = {
  data: T[] | null;
  count: number | null;
  error: unknown | null;
};

export type CompletePagesResult<T> = {
  rows: T[];
  error: boolean;
};

/** Load a stable, exact-count paginated result or discard it entirely on any gap/change. */
export async function loadCompletePages<T>(
  loadPage: (from: number, to: number) => Promise<CompletePage<T>>,
  keyOf: (row: T) => string,
  pageSize = 250,
  maxRows = 10_000,
): Promise<CompletePagesResult<T>> {
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 ||
      !Number.isSafeInteger(maxRows) || maxRows < 0) return { rows: [], error: true };

  const rows: T[] = [];
  const keys = new Set<string>();
  let expectedCount: number | null = null;
  let offset = 0;

  while (expectedCount === null || offset < expectedCount) {
    let page: CompletePage<T>;
    try {
      page = await loadPage(offset, offset + pageSize - 1);
    } catch {
      return { rows: [], error: true };
    }
    if (
      page.error ||
      page.count === null ||
      !Number.isSafeInteger(page.count) ||
      page.count < 0 ||
      page.count > maxRows ||
      (expectedCount !== null && page.count !== expectedCount) ||
      !Array.isArray(page.data)
    ) {
      return { rows: [], error: true };
    }

    expectedCount ??= page.count;
    if (page.data.length > pageSize || (page.data.length === 0 && offset < expectedCount)) {
      return { rows: [], error: true };
    }

    for (const row of page.data) {
      let key: string;
      try {
        key = keyOf(row);
      } catch {
        return { rows: [], error: true };
      }
      if (!key || keys.has(key)) return { rows: [], error: true };
      keys.add(key);
      rows.push(row);
    }

    offset += page.data.length;
    if (offset > expectedCount || (page.data.length < pageSize && offset < expectedCount)) {
      return { rows: [], error: true };
    }
    if (expectedCount === 0) break;
  }

  return rows.length === expectedCount
    ? { rows, error: false }
    : { rows: [], error: true };
}
