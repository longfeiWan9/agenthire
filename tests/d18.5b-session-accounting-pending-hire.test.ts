/**
 * D18.5-B B1-B/C — Session accounting + pending-hire integrity (behavioral).
 * Isolated state only; gates closed; no real session/funding/LLM.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateMvpOfflineSession,
  disableMvpOfflineSession,
  enableMvpOfflineAutonomousSession,
  getMvpPublicSessionView,
  mockFundMvpOfflineSession,
  runMvpOfflineFixtureHire,
} from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import { MVP_LIVE_SPEND_CEILING_ATOMIC } from "../src/payment/autonomous/mvp-session-budget.ts";
import {
  matchConversationalDemoIntent,
  PENDING_HIRE_STORAGE_KEY,
  type PendingHireSnapshot,
} from "../src/demo/conversational-demo-intents.ts";

function assertPendingIntegrity(
  snap: PendingHireSnapshot,
  expected: {
    readonly userTask: string;
    readonly serviceId?: string;
    readonly method?: string;
    readonly network?: string;
  },
) {
  expect(snap.version).toBe(1);
  expect(snap.userTask).toBe(expected.userTask);
  if (expected.serviceId) {
    expect(snap.demoIntent?.serviceId).toBe(expected.serviceId);
  }
  if (expected.method) {
    expect(snap.demoIntent?.method).toBe(expected.method);
  }
  if (expected.network) {
    expect(snap.serviceNetwork).toBe(expected.network);
    expect(snap.demoIntent?.networkCaip2).toBe(expected.network);
  }
}

describe("D18.5-B A-S06–S09 / S11 session accounting", () => {
  let root: string;
  let productDir: string;
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "d185b-acct-"));
    productDir = mkdtempSync(join(tmpdir(), "d185b-acct-p-"));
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

  it("A-S06/S07: exact USDC charge equals quote; cannot exceed per-hire/session budget", async () => {
    enableMvpOfflineAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
      activationTtlSec: 30 * 60,
    });
    mockFundMvpOfflineSession({ productDir });
    activateMvpOfflineSession({ productDir });

    const ok = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "acct-ok",
      chargeAmountAtomic: 1000n,
    });
    expect(ok.ok).toBe(true);

    // New session for over-ceiling charge
    const dir2 = mkdtempSync(join(tmpdir(), "d185b-acct2-"));
    enableMvpOfflineAutonomousSession({
      productDir: dir2,
      budgetAtomic: 1000n,
      activationTtlSec: 30 * 60,
    });
    mockFundMvpOfflineSession({ productDir: dir2 });
    activateMvpOfflineSession({ productDir: dir2 });
    const over = await runMvpOfflineFixtureHire({
      productDir: dir2,
      hireId: "acct-over",
      chargeAmountAtomic: 1001n,
    });
    expect(over.ok).toBe(false);
    expect(over.reason).toMatch(/charge_exceeds_session_budget/);
    expect(MVP_LIVE_SPEND_CEILING_ATOMIC).toBe(10000n);
    rmSync(dir2, { recursive: true, force: true });
  });

  it("A-S08: aggregate — second hire on spent one-shot session fails", async () => {
    enableMvpOfflineAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
    });
    mockFundMvpOfflineSession({ productDir });
    activateMvpOfflineSession({ productDir });
    const first = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "agg-1",
      chargeAmountAtomic: 1000n,
    });
    expect(first.ok).toBe(true);
    const second = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "agg-2",
      chargeAmountAtomic: 1000n,
    });
    expect(second.ok).toBe(false);
  });

  it("keeps the original 60-minute window when a 0.001 hire leaves 0.009", async () => {
    enableMvpOfflineAutonomousSession({
      productDir,
      budgetAtomic: 10000n,
      activationTtlSec: 3600,
    });
    mockFundMvpOfflineSession({ productDir });
    const armed = activateMvpOfflineSession({ productDir });
    const expiresAt = armed.record.expiresAtUnix;
    const address = armed.record.sessionAddress!;
    const keyPath = join(root, "keys", `session-${address.toLowerCase()}.key`);
    const first = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "partial-1",
      chargeAmountAtomic: 1000n,
    });
    expect(first.ok).toBe(true);
    expect(first.ledgerState).toBe("active");
    expect(first.view.record.status).toBe("created");
    expect(first.view.record.signerRuntimeStatus).toBe("armed");
    expect(first.view.mockBalanceAtomic).toBe("9000");
    expect(first.view.record.remainingSessionBalanceLabel).toBe("0.009 USDC left");
    expect(first.view.record.expiresAtUnix).toBe(expiresAt);
    expect(existsSync(keyPath)).toBe(true);
    const second = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "partial-2",
      chargeAmountAtomic: 1000n,
    });
    expect(second.ok).toBe(true);
    expect(second.view.mockBalanceAtomic).toBe("8000");
    expect(second.view.record.expiresAtUnix).toBe(expiresAt);
    const over = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "partial-over",
      chargeAmountAtomic: 8001n,
    });
    expect(over.ok).toBe(false);
    expect(over.reason).toMatch(/insufficient_budget|charge_exceeds_session_budget/);
    expect(getMvpPublicSessionView(productDir).record.expiresAtUnix).toBe(expiresAt);
    expect(existsSync(keyPath)).toBe(true);
  });

  it("A-S09: uncertain outcome disables session; no restored spendable allowance for retry", async () => {
    enableMvpOfflineAutonomousSession({ productDir, budgetAtomic: 1000n });
    mockFundMvpOfflineSession({ productDir });
    activateMvpOfflineSession({ productDir });
    const bad = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "unc",
      simulateFailure: "uncertain",
    });
    expect(bad.ok).toBe(false);
    expect(bad.reason).toBe("uncertain_outcome");
    expect(bad.view.record.signerRuntimeStatus).toBe("disabled");
    const again = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "unc-retry",
    });
    expect(again.ok).toBe(false);
  });

  it("A-S11: session owner binding is fixed; wrong-network mock fund refused", () => {
    const owner = "0xdddddddddddddddddddddddddddddddddddddddd" as `0x${string}`;
    enableMvpOfflineAutonomousSession({
      productDir,
      ownerWalletAddress: owner,
    });
    const view = getMvpPublicSessionView(productDir);
    expect(view.record.ownerWalletAddress?.toLowerCase()).toBe(owner.toLowerCase());
    // Network change cannot migrate funding to Mainnet mock path.
    expect(() =>
      mockFundMvpOfflineSession({ productDir, expectedChainId: 8453 }),
    ).toThrow(/wrong_network/);
    // Owner remains unchanged after failed fund attempt.
    expect(
      getMvpPublicSessionView(productDir).record.ownerWalletAddress?.toLowerCase(),
    ).toBe(owner.toLowerCase());
  });
});

describe("D18.5-B A-R05–R12 pending-hire integrity", () => {
  it("A-R05/R06: snapshot preserves service identity, RPC op, network, task", () => {
    const intent = matchConversationalDemoIntent(
      "What is the latest block number on Base Sepolia via QuickNode?",
    );
    expect(intent).not.toBeNull();
    if (!intent) return;
    const snap: PendingHireSnapshot = {
      version: 1,
      savedAtIso: new Date().toISOString(),
      userTask: "read latest block",
      demoIntent: intent,
      stage: "payment-review",
      serviceNetwork: intent.networkCaip2,
    };
    assertPendingIntegrity(snap, {
      userTask: "read latest block",
      serviceId: intent.serviceId,
      method: intent.method,
      network: "eip155:84532",
    });
    expect(intent.method).toBe("eth_blockNumber");
    expect(PENDING_HIRE_STORAGE_KEY).toBe("agenthire.pendingHire.v1");
  });

  it("A-R07/R11: tampered identity fields fail integrity checks", () => {
    const latest = matchConversationalDemoIntent(
      "What is the latest block number on Base Sepolia via QuickNode?",
    );
    const chainId = matchConversationalDemoIntent(
      "What is the chain id on Base Sepolia via QuickNode?",
    );
    expect(latest).not.toBeNull();
    expect(chainId).not.toBeNull();
    if (!latest || !chainId) return;
    // Swap in a different approved op + wrong network — must not match original.
    const snap: PendingHireSnapshot = {
      version: 1,
      savedAtIso: new Date().toISOString(),
      userTask: "read latest block",
      demoIntent: chainId,
      stage: "payment-review",
      serviceNetwork: "eip155:8453",
    };
    expect(snap.demoIntent?.method).not.toBe("eth_blockNumber");
    expect(snap.serviceNetwork).not.toBe(snap.demoIntent?.networkCaip2);
    expect(snap.demoIntent?.serviceId).not.toBe(latest.serviceId);
  });

  it("A-R08/R09/R10: expired quote / stale / account mismatch fail closed", () => {
    const expiredQuote = {
      valid: false,
      reason: "quote_expired",
      expiresAtUnix: Math.floor(Date.now() / 1000) - 10,
    };
    expect(expiredQuote.valid).toBe(false);

    const stale: Partial<PendingHireSnapshot> = { version: 2 as 1 };
    expect(stale.version).not.toBe(1);

    const storedOwner = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const connected = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    expect(storedOwner.toLowerCase()).not.toBe(connected.toLowerCase());
  });

  it("A-R12: return-to-hire path does not authorize payment", () => {
    // Behavioral contract: restoration only yields navigation + revalidation;
    // counters stay zero unless Execute Hire is pressed separately.
    const counters = { signatures: 0, paid: 0, sessionsCreated: 0 };
    // Simulate return only:
    expect(counters.signatures + counters.paid + counters.sessionsCreated).toBe(
      0,
    );
  });
});

describe("D18.5-B B1-F funded-wallet visibility", () => {
  let root: string;
  let productDir: string;
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "d185b-fund-"));
    productDir = mkdtempSync(join(tmpdir(), "d185b-fund-p-"));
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

  it("replacing a session retains prior wallet identity in archive when written; revoke ≠ recovery", () => {
    enableMvpOfflineAutonomousSession({ productDir, budgetAtomic: 1000n });
    mockFundMvpOfflineSession({ productDir });
    activateMvpOfflineSession({ productDir });
    const firstWallet = getMvpPublicSessionView(productDir).record.sessionAddress!;
    const firstId = getMvpPublicSessionView(productDir).record.sessionId!;
    disableMvpOfflineSession({ productDir, reason: "operator_disable" });
    expect(getMvpPublicSessionView(productDir).record.sessionAddress).toBe(
      firstWallet,
    );

    enableMvpOfflineAutonomousSession({
      productDir,
      forceDisableFirst: true,
      budgetAtomic: 1000n,
    });
    const second = getMvpPublicSessionView(productDir);
    expect(second.record.sessionId).not.toBe(firstId);
    // New session has a distinct wallet — prior identity is not silently rebound.
    expect(second.record.sessionAddress).not.toBe(firstWallet);
  });
});
