import { describe, expect, it } from "vitest";
import {
  decodeHexQuantity,
  extractSellerJsonRpcResult,
  toPublicSellerResult,
} from "./mvp-live-seller-result.js";

describe("mvp live seller result", () => {
  it("extracts eth_blockNumber hex + decoded decimal", () => {
    const extracted = extractSellerJsonRpcResult(
      {
        body: { jsonrpc: "2.0", id: 1, result: "0x1234" },
        paymentResponse: {
          settle: {
            success: true,
            transaction:
              "0x9139b584068e5bb8b7938ec11e3274bf48c1087ebf658b794c62a86b7ad8d0bd",
          },
        },
      },
      "eth_blockNumber",
    );
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) return;
    expect(extracted.resultHex).toBe("0x1234");
    expect(extracted.resultDecoded).toBe("4660");
    expect(extracted.displayLabel).toBe("Latest Base Sepolia block is 4660.");
    expect(extracted.displayLabel).not.toMatch(/→|\{/);
    const pub = toPublicSellerResult(extracted);
    expect(pub.ok).toBe(true);
    expect(JSON.stringify(pub)).not.toMatch(/"transaction"/);
  });

  it("decodeHexQuantity handles quantities", () => {
    expect(decodeHexQuantity("0x10")).toBe("16");
    expect(decodeHexQuantity("nope")).toBeNull();
  });
});
