/**
 * D14.1 — Automatic fresh quote acquisition & repeatable self-service hiring.
 * OFFLINE_FIXTURE / GATE_CLOSED / NO_LIVE_SIGNING / NO_LIVE_PAYMENT
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { ApplicationHireView } from "../src/hiring/application-hire-types.ts";
import {
  acquireSelfServiceUnpaidQuote,
  getSelfServiceUnpaidQuoteSnapshot,
  invalidateSelfServiceUnpaidQuote,
  markSelfServiceUnpaidQuoteConsumed,
  resetSelfServiceUnpaidQuotesForTests,
} from "../src/payment/execution-prep/self-service-unpaid-quote.ts";
import {
  resolveUnpaidQuotePolicy,
  unpaidQuotePolicyBlocksRequest,
} from "../src/payment/execution-prep/unpaid-quote-policy.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";

const PAYER = "0xd388aB098ed3E84c0D808776440B48F685198498" as const;
const PAYER2 = "0x1111111111111111111111111111111111111111" as const;

const fixture = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/d134/agent402-multi-accept.json"),
    "utf8",
  ),
) as { envelope: PaymentRequiredEnvelope };

const paymentPanelSrc = readFileSync(
  join(process.cwd(), "components/BrowserWalletPaymentPanel.tsx"),
  "utf8",
);
const actionsSrc = readFileSync(
  join(process.cwd(), "src/ui/browser-x402-actions.ts"),
  "utf8",
);
const reviewSrc = readFileSync(
  join(process.cwd(), "src/ui/payment-review-display.ts"),
  "utf8",
);

function hireView(overrides?: Partial<ApplicationHireView>): ApplicationHireView {
  return {
    schemaVersion: "d103-application-hire@1",
    mode: "APPLICATION_INTEGRATION / OFFLINE_ONLY / NO_LLM_API_CALL / NO_PROVIDER_IO / NO_RPC / NO_SIGNING / NO_PAYMENT",
    applicationHireId: overrides?.applicationHireId ?? "hire-d141-1",
    pathKind: overrides?.pathKind ?? "agent402-draft",
    phase: overrides?.phase ?? "HIRE_DRAFTED",
    phaseReason: "test",
    userRequest: overrides?.userRequest ?? "validate json",
    detectedIntent: "json-validation",
    detectedCapabilityId: "json-validation",
    selectedProviderKey: "eip155:8453/agent402/94639",
    registrationNetwork: "eip155:8453",
    coordinator: null,
    llmCoordinator: null,
    draftHire: null,
    historicalAttempt: null,
    jamboFreshPrep: null,
    operatorHandoff: null,
    evidence: {
      kind: "none",
      label: "none",
      historical: false,
      createsPaymentAuthorization: false,
      attemptRecordId: null,
      classification: null,
      settlementTxHash: null,
      notes: [],
    },
    readiness: {
      paymentReady: false,
      liveGateOpen: false,
      optionBActive: false,
      activeApprovalCreated: false,
      freshQuoteAvailable: false,
      freshQuoteRequired: true,
      humanApprovalDisplayReady: false,
      operatorHandoffReady: false,
      mainnetPaymentExecutable: false,
      blockers: [],
    },
    safety: {
      liveGateOpen: false,
      optionBActive: false,
      paymentReady: false,
      signingPerformed: false,
      providerIoPerformed: false,
      openAiApiCalled: false,
      activeApprovalCreated: false,
    },
    notes: [],
    ...overrides,
  } as ApplicationHireView;
}

describe("D14.1 unpaid quote policy", () => {
  it("defaults to acquisition enabled, network unpaid off, paid gate closed", () => {
    const policy = resolveUnpaidQuotePolicy({});
    expect(policy.acquisitionEnabled).toBe(true);
    expect(policy.allowNetworkUnpaidRequest).toBe(false);
    expect(policy.paidExecutionGateOpen).toBe(false);
    expect(policy.optionBActive).toBe(false);
    expect(policy.consumesPaidExecutionUnsignedSlot).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });

  it("disabled policy blocks requests without becoming paid-exec permissive", () => {
    const policy = resolveUnpaidQuotePolicy({
      AGENTHIRE_UNPAID_QUOTE_ACQUISITION: "disabled",
      AGENTHIRE_UNPAID_QUOTE_NETWORK: "1",
    });
    expect(policy.acquisitionEnabled).toBe(false);
    expect(policy.allowNetworkUnpaidRequest).toBe(false);
    expect(unpaidQuotePolicyBlocksRequest(policy)).toBe(true);
    expect(policy.paidExecutionGateOpen).toBe(false);
  });
});

describe("D14.1 self-service unpaid quote acquisition", () => {
  beforeEach(() => {
    resetSelfServiceUnpaidQuotesForTests();
  });

  it("A — already-connected wallet → simulated quote ready; paid exec closed", async () => {
    const result = await acquireSelfServiceUnpaidQuote({
      hireView: hireView(),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
      policy: resolveUnpaidQuotePolicy({}),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.uiState).toBe("quote_ready");
    expect(result.gateOpen).toBe(false);
    expect(result.paidExecutionAuthorized).toBe(false);
    expect(result.context.simulated).toBe(true);
    expect(result.context.amountAtomic).toBe("1000");
    expect(result.context.hireId).toBe("hire-d141-1");
    expect(result.context.connectedPayerRequired.toLowerCase()).toBe(
      PAYER.toLowerCase(),
    );
  });

  it("B — two successive independent hires get independent quotes", async () => {
    const first = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "hire-a" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    markSelfServiceUnpaidQuoteConsumed("hire-a");

    const second = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "hire-b" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.context.hireId).toBe("hire-b");
    expect(second.context.quoteFingerprint).not.toBe(
      first.context.quoteFingerprint,
    );
    expect(second.binding.bindingId).not.toBe(first.binding.bindingId);
    expect(getSelfServiceUnpaidQuoteSnapshot("hire-a").binding?.consumed).toBe(
      true,
    );
  });

  it("D — closed paid-exec gate with unpaid quote available", async () => {
    const result = await acquireSelfServiceUnpaidQuote({
      hireView: hireView(),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.gateOpen).toBe(false);
    expect(result.paidExecutionAuthorized).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });

  it("E — disabled unpaid quote policy: no acquisition, clear state", async () => {
    const result = await acquireSelfServiceUnpaidQuote({
      hireView: hireView(),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
      policy: resolveUnpaidQuotePolicy({
        AGENTHIRE_UNPAID_QUOTE_ACQUISITION: "disabled",
      }),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.uiState).toBe("policy_disabled");
    expect(result.error).toMatch(/disabled/i);
  });

  it("negative — wallet without connected intent / incomplete inputs", async () => {
    const noWallet = await acquireSelfServiceUnpaidQuote({
      hireView: hireView(),
      payer: PAYER,
      chainId: 8453,
      walletConnected: false,
      boundNetworkReady: false,
      envelope: fixture.envelope,
    });
    expect(noWallet.ok).toBe(false);
    if (!noWallet.ok) expect(noWallet.uiState).toBe("wallet_unavailable");

    const incomplete = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ phase: "INPUT_REQUIRED" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(incomplete.ok).toBe(false);
    if (!incomplete.ok) expect(incomplete.uiState).toBe("inputs_incomplete");
  });

  it("negative — unsupported provider / network", async () => {
    const pga = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ pathKind: "pga-draft" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(pga.ok).toBe(false);
    if (!pga.ok) expect(pga.uiState).toBe("unsupported_provider");

    const wrongNet = await acquireSelfServiceUnpaidQuote({
      hireView: hireView(),
      payer: PAYER,
      chainId: 84532,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(wrongNet.ok).toBe(false);
    if (!wrongNet.ok) expect(wrongNet.uiState).toBe("unsupported_network");
  });

  it("negative — account change invalidates; input change requires new quote", async () => {
    const first = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "hire-bind" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(first.ok).toBe(true);
    invalidateSelfServiceUnpaidQuote("hire-bind");
    expect(getSelfServiceUnpaidQuoteSnapshot("hire-bind").present).toBe(false);

    const a = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({
        applicationHireId: "hire-input",
        userRequest: "validate A",
      }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    const b = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({
        applicationHireId: "hire-input",
        userRequest: "validate B",
      }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.reusedExisting).toBe(false);
    expect(b.context.quoteFingerprint).not.toBe(a.context.quoteFingerprint);
  });

  it("negative — dedupe reuses in-flight / valid bound quote; expired not reused", async () => {
    const now = "2026-12-07T02:00:00.000Z";
    const first = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "hire-dedupe" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
      nowIso: now,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const reuse = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "hire-dedupe" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
      nowIso: now,
    });
    expect(reuse.ok).toBe(true);
    if (!reuse.ok) return;
    expect(reuse.reusedExisting).toBe(true);
    expect(reuse.binding.bindingId).toBe(first.binding.bindingId);

    const expired = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "hire-dedupe" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
      nowIso: "2026-12-07T03:00:00.000Z", // > 240s later
    });
    expect(expired.ok).toBe(true);
    if (!expired.ok) return;
    expect(expired.reusedExisting).toBe(false);
    expect(expired.binding.bindingId).not.toBe(first.binding.bindingId);
  });

  it("negative — consumed quote not presented as live; payer mismatch forces new bind path", async () => {
    const first = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "hire-consume" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(first.ok).toBe(true);
    markSelfServiceUnpaidQuoteConsumed("hire-consume");
    const snap = getSelfServiceUnpaidQuoteSnapshot("hire-consume");
    expect(snap.fresh).toBe(false);
    expect(snap.binding?.consumed).toBe(true);

    const otherPayer = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "hire-consume" }),
      payer: PAYER2,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(otherPayer.ok).toBe(true);
    if (!otherPayer.ok) return;
    expect(otherPayer.reusedExisting).toBe(false);
    expect(otherPayer.context.connectedPayerRequired.toLowerCase()).toBe(
      PAYER2.toLowerCase(),
    );
  });

  it("does not depend on exhausted D13.7-B durable unsigned markers", async () => {
    // Acquire succeeds with injected envelope even while historical d137b
    // evidence dir remains spent on disk — unpaid path is hire-scoped.
    const result = await acquireSelfServiceUnpaidQuote({
      hireView: hireView(),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
      evidenceDir: join(process.cwd(), "docs/day13/evidence/d137b"),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.paidExecutionAuthorized).toBe(false);
  });
});

describe("D14.1 UI / action wiring contracts", () => {
  it("wires self-service unpaid quote actions into payment panel", () => {
    expect(actionsSrc).toContain("actionAcquireSelfServiceUnpaidQuote");
    expect(actionsSrc).toContain("actionGetUnpaidQuotePolicy");
    expect(paymentPanelSrc).toContain("actionAcquireSelfServiceUnpaidQuote");
    expect(paymentPanelSrc).toContain("d141-self-service-unpaid-quote");
    expect(paymentPanelSrc).toContain("Loading your payment quote");
    expect(paymentPanelSrc).toContain("Payment is currently unavailable.");
    expect(paymentPanelSrc).toMatch(/paidExecutionAuthorized/);
    expect(paymentPanelSrc).toContain(
      "data-mainnet-authorize-executable={String(liveManualArmed)}",
    );
    expect(reviewSrc).toMatch(/confirm a fresh quote in your wallet/i);
  });

  it("does not auto-Authorize and keeps offline demo available", () => {
    expect(paymentPanelSrc).toContain("No auto-Authorize");
    expect(paymentPanelSrc).toContain("browser-wallet-offline-demo");
    expect(paymentPanelSrc).toContain("actionMarkSelfServiceUnpaidQuoteConsumed");
  });
});
