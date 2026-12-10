import { describe, expect, it } from "vitest";
import type { Hex } from "viem";
import { verifyLiveHireSettlementOnChain } from "./mvp-live-settlement-verify.js";
import { encodeTestTransferLog } from "./mvp-phase-b-funding-verification.js";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
} from "./eip3009-demo-session-constants.js";

const SESSION = "0x7285d3c8B0ff71bA1b8A3846003DFB2494278603" as const;
const TX =
  "0x9139b584068e5bb8b7938ec11e3274bf48c1087ebf658b794c62a86b7ad8d0bd" as const;

describe("mvp live settlement verify", () => {
  it("accepts matching USDC Transfer on success receipt", async () => {
    const log = encodeTestTransferLog({
      token: G1_BASE_SEPOLIA_USDC,
      from: SESSION,
      to: G1_APPROVED_RECIPIENT,
      value: 1000n,
    });
    const res = await verifyLiveHireSettlementOnChain({
      txHash: TX,
      sessionAddress: SESSION,
      expectedAmountAtomic: 1000n,
      receipt: {
        status: "success",
        logs: [
          {
            address: log.address as `0x${string}`,
            data: log.data as Hex,
            topics: log.topics as Hex[],
          },
        ],
      },
    });
    expect(res.ok).toBe(true);
    expect(res.transfer?.value).toBe("1000");
  });

  it("rejects amount mismatch", async () => {
    const log = encodeTestTransferLog({
      token: G1_BASE_SEPOLIA_USDC,
      from: SESSION,
      to: G1_APPROVED_RECIPIENT,
      value: 999n,
    });
    const res = await verifyLiveHireSettlementOnChain({
      txHash: TX,
      sessionAddress: SESSION,
      expectedAmountAtomic: 1000n,
      receipt: {
        status: "success",
        logs: [
          {
            address: log.address as `0x${string}`,
            data: log.data as Hex,
            topics: log.topics as Hex[],
          },
        ],
      },
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/usdc_transfer_not_matched/);
  });
});
