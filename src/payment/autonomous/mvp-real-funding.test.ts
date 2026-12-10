import { describe, expect, it, beforeEach } from "vitest";
import {
  buildUsdcTransferFundingTx,
  classifyFundingOutcome,
  resetFundingInFlightLocksForTests,
  submitUsdcFundingViaEip1193,
  type Eip1193FundingProvider,
} from "./mvp-real-funding.js";
import { MVP_LIVE_SPEND_CEILING_ATOMIC } from "./mvp-session-budget.js";

describe("mvp-real-funding", () => {
  const session = "0x1111111111111111111111111111111111111111" as const;
  const from = "0x2222222222222222222222222222222222222222" as const;

  beforeEach(() => {
    resetFundingInFlightLocksForTests();
  });

  it("builds a plain USDC transfer with no approve", () => {
    const built = buildUsdcTransferFundingTx({
      sessionId: "mvp_test",
      sessionAddress: session,
      amountAtomic: 1000n,
      from,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.noApproval).toBe(true);
    expect(built.tx.value).toBe("0x0");
    expect(built.tx.to.toLowerCase()).toBe(
      "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
    );
    expect(built.withinLiveCeiling).toBe(true);
    expect(built.liveCeilingAtomic).toBe(MVP_LIVE_SPEND_CEILING_ATOMIC);
    expect(built.tx.data.toLowerCase()).not.toContain("095ea7b3"); // approve selector
  });

  it("blocks live amounts above the approved 0.001 ceiling", () => {
    const built = buildUsdcTransferFundingTx({
      sessionId: "mvp_test",
      sessionAddress: session,
      amountAtomic: 2000n,
      from,
    });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.reason).toMatch(/live_budget_exceeds_approved_ceiling/);
  });

  it("classifies rejection and pending outcomes", () => {
    expect(
      classifyFundingOutcome({ error: "User rejected the request." }).status,
    ).toBe("rejected");
    expect(
      classifyFundingOutcome({
        txHash: "0xabc",
        receiptStatus: "pending",
      }).status,
    ).toBe("pending");
    expect(
      classifyFundingOutcome({ receiptStatus: "reverted" }).status,
    ).toBe("reverted");
  });

  it("mocked EIP-1193: user rejection", async () => {
    const built = buildUsdcTransferFundingTx({
      sessionId: "mvp_reject",
      sessionAddress: session,
      amountAtomic: 1000n,
      from,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const provider: Eip1193FundingProvider = {
      request: async () => {
        throw new Error("User rejected the request. code=4001");
      },
    };
    const res = await submitUsdcFundingViaEip1193({ provider, built });
    expect(res.status).toBe("rejected");
    expect(res.noApproval).toBe(true);
    expect(res.noAutoRetry).toBe(true);
    expect(res.txHash).toBeNull();
  });

  it("mocked EIP-1193: pending then confirmed receipt", async () => {
    const built = buildUsdcTransferFundingTx({
      sessionId: "mvp_pending",
      sessionAddress: session,
      amountAtomic: 1000n,
      from,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const provider: Eip1193FundingProvider = {
      request: async ({ method, params }) => {
        expect(method).toBe("eth_sendTransaction");
        const tx = (params as readonly unknown[])[0] as { data: string };
        expect(tx.data.toLowerCase().startsWith("0xa9059cbb")).toBe(true); // transfer
        return "0xdeadbeef";
      },
    };
    const pending = await submitUsdcFundingViaEip1193({ provider, built });
    expect(pending.status).toBe("pending");
    const confirmed = await submitUsdcFundingViaEip1193({
      provider,
      built,
      waitForReceipt: true,
      getReceipt: async () => "success",
    });
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.txHash).toBe("0xdeadbeef");
  });

  it("blocks duplicate in-flight funding for the same session", async () => {
    const built = buildUsdcTransferFundingTx({
      sessionId: "mvp_dup",
      sessionAddress: session,
      amountAtomic: 1000n,
      from,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const provider: Eip1193FundingProvider = {
      request: async () => {
        await gate;
        return "0xabc";
      },
    };
    const first = submitUsdcFundingViaEip1193({ provider, built });
    const second = await submitUsdcFundingViaEip1193({ provider, built });
    expect(second.status).toBe("unknown");
    expect(second.message).toMatch(/already in progress/i);
    release();
    const done = await first;
    expect(done.status).toBe("pending");
  });
});
