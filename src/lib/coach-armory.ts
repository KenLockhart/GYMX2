export function isCoachEbookItem(item: {
  category?: unknown;
  kind?: unknown;
}): boolean {
  return (
    item.category === "ebook" &&
    (item.kind === "download" || item.kind === "paid")
  );
}
