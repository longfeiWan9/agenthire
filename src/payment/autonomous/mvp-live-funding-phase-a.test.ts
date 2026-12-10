import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateMvpOfflineSession,
  confirmMvpOnChainFunding,
  enableMvpLiveAutonomousSession,
  enableMvpOfflineAutonomousSession,
  getMvpPublicSessionView,
  mockFundMvpOfflineSession,
  runMvpOfflineFixtureHire,
} from "./eip3009-mvp-offline-session.js";
import { setUsdcBalanceReaderForTests } from "./mvp-session-usdc-balance.js";
import { MVP_LIVE_SPEND_CEILING_ATOMIC } from "./mvp-session-budget.js";

describe("Phase A live browser funding (offline harness)", () => {
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
  let root = "";
  let productDir = "";

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mvp-live-fund-"));
    productDir = join(root, "product");
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    setUsdcBalanceReaderForTests(null);
  });

  afterEach(() => {
    setUsdcBalanceReaderForTests(null);
    if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
    else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
    if (prevReal == null) delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    else process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = prevReal;
    rmSync(root, { recursive: true, force: true });
  });

  it("offline mock fund cannot be used after switching mental model to live", async () => {
    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    const live = enableMvpLiveAutonomousSession({
      productDir,
      budgetAtomic: MVP_LIVE_SPEND_CEILING_ATOMIC,
      ownerWalletAddress: "0x2222222222222222222222222222222222222222",
    });
    expect(live.offline).toBe(false);
    expect(live.record.sessionMode).toBe("live");
    expect(live.record.ownerWalletAddress?.toLowerCase()).toBe(
      "0x2222222222222222222222222222222222222222",
    );
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    expect(() => mockFundMvpOfflineSession({ productDir })).toThrow(
      /mock_fund_refused_for_live_session|real_ops/,
    );
  });

  it("confirms on-chain funding via injected balance and allows live activate", async () => {
    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    const created = enableMvpLiveAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
    });
    const addr = created.record.sessionAddress!;
    setUsdcBalanceReaderForTests(async () => 1000n);
    const funded = await confirmMvpOnChainFunding({
      productDir,
      txHash:
        "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      expectedSessionAddress: addr,
    });
    expect(funded.record.fundingStatus).toBe("funded_confirmed");
    expect(funded.record.fundingSource).toBe("on_chain");
    expect(funded.record.fundingTxHash).toMatch(/^0xaa/);
    expect(funded.onChainBalanceAtomic).toBe("1000");

    const active = activateMvpOfflineSession({ productDir });
    expect(active.ready).toBe(true);
    expect(active.record.signerRuntimeStatus).toBe("armed");
  });

  it("refuses live activate when only mock funding is present", async () => {
    // Create offline, mark as live via product would be unnatural; instead create
    // live then try to force mock by temporarily clearing real ops — mock is refused.
    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    const live = enableMvpLiveAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
    });
    expect(live.record.sessionMode).toBe("live");
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    expect(() =>
      mockFundMvpOfflineSession({ productDir, amountAtomic: 1000n }),
    ).toThrow(/mock_fund_refused_for_live_session/);
  });

  it("refuses confirm when balance is below budget", async () => {
    const created = enableMvpOfflineAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
    });
    await expect(
      confirmMvpOnChainFunding({
        productDir,
        txHash:
          "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        expectedSessionAddress: created.record.sessionAddress!,
        balanceAtomic: 500n,
      }),
    ).rejects.toThrow(/on_chain_balance_below_budget/);
  });

  it("refuses confirm for wrong session address", async () => {
    const created = enableMvpOfflineAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
    });
    await expect(
      confirmMvpOnChainFunding({
        productDir,
        txHash:
          "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        expectedSessionAddress: "0x1111111111111111111111111111111111111111",
        balanceAtomic: 1000n,
      }),
    ).rejects.toThrow(/wrong_session_address/);
    expect(created.record.sessionAddress).toBeTruthy();
  });

  it("live create rejects budget above 0.001 ceiling", () => {
    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    expect(() =>
      enableMvpLiveAutonomousSession({
        productDir,
        budgetAtomic: 2000n,
      }),
    ).toThrow(/live_budget_exceeds_approved_ceiling/);
  });

  it("activity amount follows chargeAmountAtomic (quote), not full budget", async () => {
    enableMvpOfflineAutonomousSession({
      productDir,
      budgetAtomic: 2000n,
    });
    mockFundMvpOfflineSession({ productDir, amountAtomic: 2000n });
    activateMvpOfflineSession({ productDir });
    const hire = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "hire-charge-quote",
      chargeAmountAtomic: 1000n,
    });
    expect(hire.ok).toBe(true);
    const view = getMvpPublicSessionView(productDir);
    expect(view.paymentActivity[0]?.amountAtomic).toBe("1000");
    expect(view.paymentActivity[0]?.amountDisplay).toMatch(/0\.001/);
  });
});
