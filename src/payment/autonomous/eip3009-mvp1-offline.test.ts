import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateMvpOfflineSession,
  disableMvpOfflineSession,
  enableMvpOfflineAutonomousSession,
  getMvpPublicSessionView,
  mockFundMvpOfflineSession,
  runMvpOfflineFixtureHire,
} from "./eip3009-mvp-offline-session.js";

describe("D15 MVP1 offline session lifecycle", () => {
  let root: string;
  let productDir: string;
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mvp1-state-"));
    productDir = mkdtempSync(join(tmpdir(), "mvp1-product-"));
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
  });

  afterEach(() => {
    if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
    else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
    if (prevReal == null) delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    else process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = prevReal;
    rmSync(root, { recursive: true, force: true });
    rmSync(productDir, { recursive: true, force: true });
  });

  it("enables, funds, activates, hires once, disables; never leaks secrets", async () => {
    const enabled = enableMvpOfflineAutonomousSession({ productDir });
    expect(enabled.record.sessionAddress).toMatch(/^0x[a-fA-F0-9]{40}$/);
    expect(JSON.stringify(enabled)).not.toMatch(/privateKey/);
    expect(JSON.stringify(enabled)).not.toMatch(/serviceToken/);

    expect(() =>
      enableMvpOfflineAutonomousSession({ productDir }),
    ).toThrow(/session_exists/);

    const funded = mockFundMvpOfflineSession({ productDir });
    expect(funded.record.fundingStatus).toBe("funded_confirmed");
    expect(funded.mockBalanceAtomic).toBe("1000");

    const armed = activateMvpOfflineSession({ productDir });
    expect(armed.ready).toBe(true);
    expect(armed.record.signerRuntimeStatus).toBe("armed");

    const hire = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "hire-mvp1",
    });
    expect(hire.ok).toBe(true);
    expect(hire.livePayment).toBe(false);
    expect(hire.txHash).toMatch(/^0x[a-fA-F0-9]{64}$/);
    expect(hire.view.record.signerRuntimeStatus).toBe("disabled");
    expect(hire.ledgerState).toBe("completed");
    expect(JSON.stringify(hire)).not.toMatch(/privateKey/);

    const second = await runMvpOfflineFixtureHire({ productDir });
    expect(second.ok).toBe(false);

    // Key file should be removed after hire
    const keys = join(root, "keys");
    if (existsSync(keys)) {
      expect(readdirSync(keys).filter((f) => f.endsWith(".key"))).toEqual([]);
    }
  });

  it("refuses wrong network mock fund and real-ops flag", () => {
    enableMvpOfflineAutonomousSession({ productDir });
    expect(() =>
      mockFundMvpOfflineSession({ productDir, expectedChainId: 8453 }),
    ).toThrow(/wrong_network/);

    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    expect(() => enableMvpOfflineAutonomousSession({ productDir })).toThrow(
      /real_ops_active/,
    );
  });

  it("negative paths: uncertain disables without retry", async () => {
    enableMvpOfflineAutonomousSession({ productDir });
    mockFundMvpOfflineSession({ productDir });
    activateMvpOfflineSession({ productDir });
    const bad = await runMvpOfflineFixtureHire({
      productDir,
      simulateFailure: "uncertain",
    });
    expect(bad.ok).toBe(false);
    expect(bad.reason).toBe("uncertain_outcome");
    expect(bad.view.record.signerRuntimeStatus).toBe("disabled");
    const again = await runMvpOfflineFixtureHire({ productDir });
    expect(again.ok).toBe(false);
  });

  it("public view never includes secrets", () => {
    enableMvpOfflineAutonomousSession({ productDir });
    const view = getMvpPublicSessionView(productDir);
    const text = JSON.stringify(view);
    expect(text).not.toMatch(/privateKey/);
    expect(view.secrets).toBe("never_included");
    disableMvpOfflineSession({ productDir });
  });

  it("honors custom session budgets end-to-end", async () => {
    const budget = 5_000n; // 0.005 USDC
    const enabled = enableMvpOfflineAutonomousSession({
      productDir,
      budgetAtomic: budget,
    });
    expect(enabled.record.approvedFundingExposureAtomic).toBe("5000");
    expect(enabled.record.perHireMaximumAtomic).toBe("5000");

    expect(() =>
      mockFundMvpOfflineSession({ productDir, amountAtomic: 1000n }),
    ).toThrow(/amount_must_match_session_budget/);

    const funded = mockFundMvpOfflineSession({
      productDir,
      amountAtomic: budget,
    });
    expect(funded.mockBalanceAtomic).toBe("5000");

    const armed = activateMvpOfflineSession({ productDir });
    expect(armed.ready).toBe(true);

    const hire = await runMvpOfflineFixtureHire({ productDir });
    expect(hire.ok).toBe(true);
    expect(hire.view.paymentActivity[0]?.amountAtomic).toBe("5000");
  });

  it("reports insufficient against the chosen budget", async () => {
    const budget = 1_250_000n; // 1.25 USDC
    enableMvpOfflineAutonomousSession({ productDir, budgetAtomic: budget });
    mockFundMvpOfflineSession({ productDir, amountAtomic: budget });
    activateMvpOfflineSession({ productDir });
    const bad = await runMvpOfflineFixtureHire({
      productDir,
      simulateFailure: "insufficient",
    });
    expect(bad.ok).toBe(false);
    expect(bad.reason).toMatch(/insufficient_budget:need_1\.25_USDC/);
  });

  it("scopes mock balances to session IDs (no stale 1.25 carryover)", async () => {
    const first = enableMvpOfflineAutonomousSession({
      productDir,
      budgetAtomic: 1_250_000n,
    });
    mockFundMvpOfflineSession({
      productDir,
      amountAtomic: 1_250_000n,
    });
    expect(getMvpPublicSessionView(productDir).mockBalanceAtomic).toBe("1250000");
    const firstId = first.record.sessionId!;

    // Replace with a new 0.002 USDC session — balance must reset to 0 for the new id
    const second = enableMvpOfflineAutonomousSession({
      productDir,
      forceDisableFirst: true,
      budgetAtomic: 2000n,
    });
    expect(second.record.sessionId).not.toBe(firstId);
    expect(second.record.approvedFundingExposureAtomic).toBe("2000");
    const view = getMvpPublicSessionView(productDir);
    expect(view.mockBalanceAtomic).toBe("0");
    expect(view.record.fundingStatus).toBe("not_funded");
    // Explicit replace archives the prior product snapshot (not silent overwrite).
    const { existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    expect(
      existsSync(
        join(root, "product", "archive", `eip3009-session-product-${firstId}.json`),
      ),
    ).toBe(true);

    mockFundMvpOfflineSession({ productDir, amountAtomic: 2000n });
    expect(getMvpPublicSessionView(productDir).mockBalanceAtomic).toBe("2000");
    expect(getMvpPublicSessionView(productDir).record.approvedFundingExposureAtomic).toBe("2000");
  });

});
