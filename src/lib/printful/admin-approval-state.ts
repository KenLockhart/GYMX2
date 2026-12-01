import { PRINTFUL_ACCESSORY_TYPES } from "./apparel-core";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parsePrintfulApparelApprovalMap(value: unknown): Map<string, boolean> {
  if (!Array.isArray(value)) return new Map();
  return new Map(value.flatMap((entry: unknown) => {
    if (!isRecord(entry) || entry.classification !== "apparel" ||
      typeof entry.product_id !== "string" || !UUID_PATTERN.test(entry.product_id) ||
      typeof entry.enabled !== "boolean") return [];
    return [[entry.product_id, entry.enabled] as const];
  }));
}

export function parsePrintfulAccessoryApprovalMap(value: unknown): Map<string, { enabled: boolean; accessoryType: string }> {
  if (!Array.isArray(value)) return new Map();
  return new Map(value.flatMap((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.product_id !== "string" || !UUID_PATTERN.test(entry.product_id) ||
      typeof entry.enabled !== "boolean" || typeof entry.accessory_type !== "string" ||
      !PRINTFUL_ACCESSORY_TYPES.includes(entry.accessory_type as typeof PRINTFUL_ACCESSORY_TYPES[number])) return [];
    return [[entry.product_id, { enabled: entry.enabled, accessoryType: entry.accessory_type }] as const];
  }));
}
