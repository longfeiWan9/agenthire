import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateMvpOfflineSession,
  confirmMvpOnChainFunding,
  enableMvpLiveAutonomousSession,
} from "./eip3009-mvp-offline-session.js";
import { setUsdcBalanceReaderForTests } from "./mvp-session-usdc-balance.js";
import { runMvpLiveAutonomousHire } from "./mvp-live-autonomous-hire.js";

describe("mvp live autonomous hire (offline mocks)", () => {
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
  const prevPaid = process.env.AGENTHIRE_MVP_PAID_X402;
  let root = "";
  let productDir = "";

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mvp-live-hire-"));
    productDir = join(root, "product");
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    delete process.env.AGENTHIRE_MVP_PAID_X402;
    setUsdcBalanceReaderForTests(null);
  });

  afterEach(() => {
    setUsdcBalanceReaderForTests(null);
    if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
    else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
    if (prevReal == null) delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    else process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = prevReal;
    if (prevPaid == null) delete process.env.AGENTHIRE_MVP_PAID_X402;
    else process.env.AGENTHIRE_MVP_PAID_X402 = prevPaid;
    rmSync(root, { recursive: true, force: true });
  });

  async function armedLiveSession() {
    const live = enableMvpLiveAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
    });
    setUsdcBalanceReaderForTests(async () => 1000n);
    await confirmMvpOnChainFunding({
      productDir,
      txHash:
        "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      expectedSessionAddress: live.record.sessionAddress!,
    });
    return activateMvpOfflineSession({ productDir });
  }

  it("refuses paid public x402 without separate PAID_X402 GO (no sign)", async () => {
    await armedLiveSession();
    const res = await runMvpLiveAutonomousHire({
      productDir,
      chargeAmountAtomic: 1000n,
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/live_paid_x402_requires_separate_po_go/);
    expect(res.paidPostSubmitted).toBe(false);
  });

  it("mocked dry-run exercises live-session constrained path without public POST", async () => {
    await armedLiveSession();
    const res = await runMvpLiveAutonomousHire({
      productDir,
      chargeAmountAtomic: 1000n,
      allowMockedDryRun: true,
      methodLabel: "eth_blockNumber",
    });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("mocked_dry_run");
    expect(res.livePayment).toBe(false);
    expect(res.paidPostSubmitted).toBe(false);
    expect(res.txHash).toMatch(/^0x/);
  });

  it("refuses when real ops gate is off", async () => {
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    const res = await runMvpLiveAutonomousHire({ productDir });
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/real_ops_required/);
  });
});
