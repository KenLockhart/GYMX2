import { describe, expect, it } from "vitest";
import { parsePrintfulAccessoryApprovalMap, parsePrintfulApparelApprovalMap } from "./admin-approval-state";

const accessoryId = "11111111-1111-4111-8111-111111111111";
const apparelId = "22222222-2222-4222-8222-222222222222";

describe("Printful admin approval maps", () => {
  it("keeps accessory approval out of the Apparel checkbox and shows its own typed approval", () => {
    const oldApprovalSnapshot = [
      { product_id: accessoryId, classification: "accessory", enabled: true, approval_version: 2 },
      { product_id: apparelId, classification: "apparel", enabled: true, approval_version: 4 },
    ];
    const apparel = parsePrintfulApparelApprovalMap(oldApprovalSnapshot);
    const accessories = parsePrintfulAccessoryApprovalMap([
      { product_id: accessoryId, accessory_type: "stickers", enabled: true, approval_version: 2 },
    ]);

    expect(apparel.has(accessoryId)).toBe(false);
    expect(apparel.get(apparelId)).toBe(true);
    expect(accessories.get(accessoryId)).toEqual({ enabled: true, accessoryType: "stickers" });
    expect(accessories.has(apparelId)).toBe(false);
  });

  it("fails closed on unknown, malformed, or unsupported accessory approval rows", () => {
    expect(parsePrintfulAccessoryApprovalMap([
      { product_id: accessoryId, accessory_type: "apparel", enabled: true },
      { product_id: "not-a-uuid", accessory_type: "yoga_mat", enabled: true },
      { product_id: apparelId, accessory_type: "gym_bag", enabled: "true" },
    ]).size).toBe(0);
  });
});
