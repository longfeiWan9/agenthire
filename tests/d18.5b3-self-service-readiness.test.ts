/**
 * D18.5-B3 — Self-service product readiness (isolated / credential-free).
 * Synthetic wallets only. Never enables final PO runtime. Zero LLM / paid / keys.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  resolveManualPaymentPolicy,
  policyAllowsAuthorizeUi,
  policyAllowsLiveNetworkPayment,
  assertLiveManualPaymentArmed,
  isSelfServiceProductMode,
} from "../src/payment/execution-prep/manual-payment-policy.ts";
import {
  createPerHireManualAuthorization,
  resetPerHireManualAuthForTests,
  assertPerHireAuthUsable,
} from "../src/payment/execution-prep/per-hire-manual-authorization.ts";
import {
  enableMvpOfflineAutonomousSession,
  getMvpPublicSessionView,
  mockFundMvpOfflineSession,
  activateMvpOfflineSession,
  runMvpOfflineFixtureHire,
} from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import { MVP_LIVE_SPEND_CEILING_ATOMIC } from "../src/payment/autonomous/mvp-session-budget.ts";
import {
  loadLlmConfig,
  isD152LiveAuthorized,
} from "../src/hiring/llm/config.ts";

function synthWallet() {
  const pk = generatePrivateKey();
  const account = privateKeyToAccount(pk);
  return { address: account.address as `0x${string}` };
}

describe("D18.5-B3 self-service manual policy (SS01–SS10)", () => {
  it("SS01–SS03: self-service enables without static payer; historical payer not required", () => {
    const off = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "off",
    });
    expect(off.authorizeUiAvailable).toBe(false);

    const closed = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "self-service",
      // PAID gate unset
    });
    expect(closed.mode).toBe("self-service");
    expect(closed.authorizeUiAvailable).toBe(false);
    expect(closed.liveNetworkPaymentEnabled).toBe(false);

    const open = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "self-service",
      AGENTHIRE_MVP_PAID_X402: "YES",
    });
    expect(open.mode).toBe("self-service");
    expect(isSelfServiceProductMode(open)).toBe(true);
    expect(policyAllowsAuthorizeUi(open)).toBe(true);
    expect(policyAllowsLiveNetworkPayment(open)).toBe(true);
    expect(open.acceptanceActivation).toBeNull();
    expect(open.realAcceptanceActivated).toBe(false);
    expect(open.note).not.toMatch(/0xd388/i);
    assertLiveManualPaymentArmed(open);
  });

  it("SS04–SS08: dynamic payer binding; wallet B cannot reuse wallet A auth", () => {
    resetPerHireManualAuthForTests();
    const a = synthWallet();
    const b = synthWallet();
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "self-service",
      AGENTHIRE_MVP_PAID_X402: "YES",
    });

    const authA = createPerHireManualAuthorization({
      hireId: "ss-hire-a",
      quoteFingerprint: "qf-a",
      approvalFingerprint: "af-a",
      payer: a.address,
      chainId: 8453,
      amountAtomic: "1000",
      asset: policy.constraints.asset,
      recipient: policy.constraints.recipient,
      resourceUrl: policy.constraints.endpointUrl,
      provenance: "fresh-real",
      policy,
      explicitUserApproval: true,
      confirmedExactTerms: true,
    });
    expect(authA.payer.toLowerCase()).toBe(a.address.toLowerCase());
    expect(authA.liveNetworkPayment).toBe(true);

    expect(() =>
      assertPerHireAuthUsable({
        hireId: "ss-hire-a",
        quoteFingerprint: "qf-a",
        approvalFingerprint: "af-a",
        payer: b.address,
      }),
    ).toThrow(/PAYER_MISMATCH|payer/i);

    const authB = createPerHireManualAuthorization({
      hireId: "ss-hire-b",
      quoteFingerprint: "qf-b",
      approvalFingerprint: "af-b",
      payer: b.address,
      chainId: 8453,
      amountAtomic: "1000",
      asset: policy.constraints.asset,
      recipient: policy.constraints.recipient,
      resourceUrl: policy.constraints.endpointUrl,
      provenance: "fresh-real",
      policy,
      explicitUserApproval: true,
      confirmedExactTerms: true,
    });
    expect(authB.payer.toLowerCase()).toBe(b.address.toLowerCase());
    expect(authB.authorizationId).not.toBe(authA.authorizationId);
  });

  it("SS05–SS06: successive independent hires within aggregate without admin reset", () => {
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "self-service",
      AGENTHIRE_MVP_PAID_X402: "YES",
    });
    expect(policy.constraints.maxPaidAttemptsTotal).toBeGreaterThanOrEqual(2);
    expect(policy.constraints.maxPaidAttemptsPerHire).toBe(1);
    expect(BigInt(policy.constraints.aggregateBudgetAtomic)).toBeGreaterThan(
      BigInt(policy.constraints.perHireMaxAtomic),
    );
  });

  it("SS09–SS10: wrong amount / unsupported network denied; isolated-test never live", () => {
    resetPerHireManualAuthForTests();
    const a = synthWallet();
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "self-service",
      AGENTHIRE_MVP_PAID_X402: "YES",
    });
    expect(() =>
      createPerHireManualAuthorization({
        hireId: "ss-bad-amount",
        quoteFingerprint: "qf",
        approvalFingerprint: "af",
        payer: a.address,
        chainId: 8453,
        amountAtomic: "2000",
        asset: policy.constraints.asset,
        recipient: policy.constraints.recipient,
        resourceUrl: policy.constraints.endpointUrl,
        provenance: "fresh-real",
        policy,
        explicitUserApproval: true,
        confirmedExactTerms: true,
      }),
    ).toThrow(/amount|QUOTE_MISMATCH/i);

    expect(() =>
      createPerHireManualAuthorization({
        hireId: "ss-bad-chain",
        quoteFingerprint: "qf",
        approvalFingerprint: "af",
        payer: a.address,
        chainId: 84532,
        amountAtomic: "1000",
        asset: policy.constraints.asset,
        recipient: policy.constraints.recipient,
        resourceUrl: policy.constraints.endpointUrl,
        provenance: "fresh-real",
        policy,
        explicitUserApproval: true,
        confirmedExactTerms: true,
      }),
    ).toThrow(/8453|PAYER_MISMATCH|chain/i);

    const iso = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
      AGENTHIRE_MVP_PAID_X402: "YES",
    });
    expect(iso.liveNetworkPaymentEnabled).toBe(false);
  });
});

describe("D18.5-B3 autonomous ownership & ceilings (SS11–SS21)", () => {
  it("SS11–SS18: dynamic owner; ceiling preserved; cross-owner isolation", async () => {
    const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    const root = mkdtempSync(join(tmpdir(), "d185b3-auto-"));
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    const productA = mkdtempSync(join(tmpdir(), "d185b3-pa-"));
    const productB = mkdtempSync(join(tmpdir(), "d185b3-pb-"));
    try {
      const ownerA = synthWallet().address;
      const ownerB = synthWallet().address;
      enableMvpOfflineAutonomousSession({
        productDir: productA,
        ownerWalletAddress: ownerA,
        budgetAtomic: MVP_LIVE_SPEND_CEILING_ATOMIC,
        activationTtlSec: 30 * 60,
      });
      expect(
        getMvpPublicSessionView(productA).record.ownerWalletAddress?.toLowerCase(),
      ).toBe(ownerA.toLowerCase());

      enableMvpOfflineAutonomousSession({
        productDir: productB,
        ownerWalletAddress: ownerB,
        budgetAtomic: MVP_LIVE_SPEND_CEILING_ATOMIC,
      });
      expect(
        getMvpPublicSessionView(productB).record.ownerWalletAddress?.toLowerCase(),
      ).toBe(ownerB.toLowerCase());
      expect(
        getMvpPublicSessionView(productA).record.sessionAddress,
      ).not.toBe(getMvpPublicSessionView(productB).record.sessionAddress);

      // Live ceiling is 0.01 USDC
      expect(MVP_LIVE_SPEND_CEILING_ATOMIC).toBe(10000n);

      mockFundMvpOfflineSession({ productDir: productA });
      activateMvpOfflineSession({ productDir: productA });
      const hire = await runMvpOfflineFixtureHire({
        productDir: productA,
        hireId: "ss-auto-1",
        chargeAmountAtomic: 1000n,
      });
      expect(hire.ok).toBe(true);
      // SS19 completed cannot reuse
      const again = await runMvpOfflineFixtureHire({
        productDir: productA,
        hireId: "ss-auto-2",
      });
      expect(again.ok).toBe(false);
    } finally {
      if (prevReal == null) delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
      else process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = prevReal;
      if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
      else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
      rmSync(root, { recursive: true, force: true });
      rmSync(productA, { recursive: true, force: true });
      rmSync(productB, { recursive: true, force: true });
    }
  });

  it("SS20: second independent session needs no counter reset", () => {
    const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
    const root = mkdtempSync(join(tmpdir(), "d185b3-s2-"));
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    const dir = mkdtempSync(join(tmpdir(), "d185b3-s2p-"));
    try {
      enableMvpOfflineAutonomousSession({
        productDir: dir,
        activationTtlSec: 15 * 60,
      });
      const first = getMvpPublicSessionView(dir).record.sessionId!;
      enableMvpOfflineAutonomousSession({
        productDir: dir,
        forceDisableFirst: true,
        activationTtlSec: 30 * 60,
      });
      const second = getMvpPublicSessionView(dir).record.sessionId!;
      expect(second).not.toBe(first);
    } finally {
      if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
      else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
      rmSync(root, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("D18.5-B3 AI config & engineering separation (SS22–SS33)", () => {
  it("SS22–SS27: config can enable openai mode without Cursor reading key values", () => {
    const cfg = loadLlmConfig({
      AGENTHIRE_LLM_MODE: "openai",
      // Do not pass a real key — only presence boolean paths
      OPENAI_API_KEY: "",
    });
    expect(cfg.mode).toBe("openai");
    expect(cfg.apiKeyConfigured).toBe(false);
    expect(cfg.model.length).toBeGreaterThan(0);
    expect(
      isD152LiveAuthorized({ AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI: "YES" }),
    ).toBe(true);
    expect(isD152LiveAuthorized({})).toBe(false);
  });

  it("SS28–SS31: engineering default remains credential-free / unpaid", () => {
    const policy = resolveManualPaymentPolicy({});
    expect(policy.mode).toBe("off");
    expect(policy.liveNetworkPaymentEnabled).toBe(false);
    expect(process.env.AGENTHIRE_MVP_PAID_X402 === "YES").toBe(false);
    expect(process.env.AGENTHIRE_MVP_REAL_SESSION_OPS === "YES").toBe(false);
  });
});
