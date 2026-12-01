const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizePrintfulUuid(value: unknown): string | null {
  return typeof value === "string" && UUID_PATTERN.test(value) ? value.toLowerCase() : null;
}

export function parsePrintfulArmorySaleLinks(value: unknown): ReadonlyMap<string, string> | null {
  if (!Array.isArray(value)) return null;
  const links = new Map<string, string>();
  const productIds = new Set<string>();
  for (const row of value) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const itemId = normalizePrintfulUuid((row as Record<string, unknown>).item_id);
    const productId = normalizePrintfulUuid((row as Record<string, unknown>).product_id);
    if (!itemId || !productId || links.has(itemId) || productIds.has(productId)) return null;
    links.set(itemId, productId);
    productIds.add(productId);
  }
  return links;
}

export function printfulApparelHref(productId: unknown): string | null {
  const normalized = normalizePrintfulUuid(productId);
  return normalized ? `/armory/apparel?product=${normalized}` : null;
}

export function printfulSaleHrefForItem(
  links: ReadonlyMap<string, string> | null,
  itemId: unknown,
): string | null {
  const normalizedItemId = normalizePrintfulUuid(itemId);
  return normalizedItemId && links
    ? printfulApparelHref(links.get(normalizedItemId))
    : null;
}

export function selectPrintfulApparelProduct(
  requested: string | string[] | undefined,
): { kind: "all" } | { kind: "one"; productId: string } | { kind: "invalid" } {
  if (requested === undefined) return { kind: "all" };
  if (Array.isArray(requested)) return { kind: "invalid" };
  const productId = normalizePrintfulUuid(requested);
  return productId ? { kind: "one", productId } : { kind: "invalid" };
}

export function filterPrintfulApparelProducts<T extends { product_id: string }>(
  products: readonly T[],
  selection: ReturnType<typeof selectPrintfulApparelProduct>,
): T[] {
  if (selection.kind === "invalid") return [];
  if (selection.kind === "all") return [...products];
  return products.filter((product) => normalizePrintfulUuid(product.product_id) === selection.productId);
}
