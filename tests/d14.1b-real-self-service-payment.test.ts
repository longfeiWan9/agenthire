/**
 * D14.1-B — Real self-service payment integration (offline / controlled doubles).
 * GATE_CLOSED / NO_LIVE_SIGNING / NO_LIVE_PAYMENT / ACCEPTANCE_NOT_ACTIVATED
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { ApplicationHireView } from "../src/hiring/application-hire-types.ts";
import {
  acquireSelfServiceUnpaidQuote,
  resetSelfServiceUnpaidQuotesForTests,
  getSelfServiceUnpaidQuoteEnvelope,
} from "../src/payment/execution-prep/self-service-unpaid-quote.ts";
import {
  resolveUnpaidQuotePolicy,
} from "../src/payment/execution-prep/unpaid-quote-policy.ts";
import {
  assertEligibleForLiveExecution,
  deriveQuoteProvenance,
  QuoteProvenanceError,
} from "../src/payment/execution-prep/quote-provenance.ts";
import {
  createD141cAcceptancePolicyProposal,
  resolveManualPaymentPolicy,
  assertPolicyDoesNotActivateAcceptance,
  policyAllowsAuthorizeUi,
  policyAllowsLiveNetworkPayment,
} from "../src/payment/execution-prep/manual-payment-policy.ts";
import {
  createPerHireManualAuthorization,
  resetPerHireManualAuthForTests,
  consumePerHireManualAuthorization,
  getPerHireManualAuthorization,
  PerHireManualAuthError,
} from "../src/payment/execution-prep/per-hire-manual-authorization.ts";
import {
  readAggregateBudget,
  reserveHireScopedPaid,
  resetHireScopedDurableLimitsForTests,
  HireScopedDurableLimitError,
} from "../src/payment/execution-prep/hire-scoped-durable-limits.ts";
import {
  createControlledWalletDouble,
  runControlledSelfServiceOrchestration,
  runLiveSelfServiceOrchestration,
  orchestrationStepsId,
} from "../src/payment/execution-prep/self-service-paid-orchestration.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";

const fixture = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/d134/agent402-multi-accept.json"),
    "utf8",
  ),
) as { envelope: PaymentRequiredEnvelope };

const panelSrc = readFileSync(
  join(process.cwd(), "components/BrowserWalletPaymentPanel.tsx"),
  "utf8",
);
const actionsSrc = readFileSync(
  join(process.cwd(), "src/ui/browser-x402-actions.ts"),
  "utf8",
);
const envExample = readFileSync(
  join(process.cwd(), ".env.example"),
  "utf8",
);

function hireView(overrides?: Partial<ApplicationHireView>): ApplicationHireView {
  return {
    schemaVersion: "d103-application-hire@1",
    mode: "APPLICATION_INTEGRATION / OFFLINE_ONLY / NO_LLM_API_CALL / NO_PROVIDER_IO / NO_RPC / NO_SIGNING / NO_PAYMENT",
    applicationHireId: overrides?.applicationHireId ?? "hire-d141b-1",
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

describe("D14.1-B provenance", () => {
  it("derives simulated from fixture/injected and fresh-real from network", () => {
    expect(deriveQuoteProvenance("fixture")).toBe("simulated");
    expect(deriveQuoteProvenance("injected")).toBe("simulated");
    expect(deriveQuoteProvenance("network")).toBe("fresh-real");
    expect(deriveQuoteProvenance("historical")).toBe("historical");
  });

  it("refuses live eligibility for simulated and historical", () => {
    expect(() => assertEligibleForLiveExecution("simulated")).toThrow(
      QuoteProvenanceError,
    );
    expect(() => assertEligibleForLiveExecution("historical")).toThrow(
      QuoteProvenanceError,
    );
    expect(() => assertEligibleForLiveExecution("fresh-real")).not.toThrow();
  });
});

describe("D14.1-B manual payment policy", () => {
  it("defaults to off — Authorize unavailable, live payment off", () => {
    const policy = resolveManualPaymentPolicy({});
    expect(policy.mode).toBe("off");
    expect(policy.executionEnabled).toBe(false);
    expect(policy.authorizeUiAvailable).toBe(false);
    expect(policy.liveNetworkPaymentEnabled).toBe(false);
    expect(policy.realAcceptanceActivated).toBe(false);
    expect(policy.optionBActive).toBe(false);
    expect(policy.policyAloneIsNotWalletSpend).toBe(true);
    expect(policyAllowsAuthorizeUi(policy)).toBe(false);
    expect(policyAllowsLiveNetworkPayment(policy)).toBe(false);
    assertPolicyDoesNotActivateAcceptance(policy);
  });

  it("isolated-test enables Authorize UI without live network payment", () => {
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
    });
    expect(policy.mode).toBe("isolated-test");
    expect(policy.authorizeUiAvailable).toBe(true);
    expect(policy.executionEnabled).toBe(true);
    expect(policy.liveNetworkPaymentEnabled).toBe(false);
    expect(policy.realAcceptanceActivated).toBe(false);
  });

  it("acceptance env stays NOT activated without durable activation (fail closed)", () => {
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "acceptance",
    });
    // D14.1-C: mode may report acceptance requested, but live flags stay false
    // until durable activation. Env alone never opens live payment.
    expect(policy.realAcceptanceActivated).toBe(false);
    expect(policy.liveNetworkPaymentEnabled).toBe(false);
    expect(policy.authorizeUiAvailable).toBe(false);
    expect(policyAllowsLiveNetworkPayment(policy)).toBe(false);
  });

  it("D14.1-C acceptance proposal reflects durable status (CLOSED after D14.1-C exhaustion)", () => {
    const proposal = createD141cAcceptancePolicyProposal();
    // After D14.1-C Stage D close, default evidence dir is CLOSED/EXHAUSTED.
    // Fresh dirs still report PROPOSED — see d14.1c-live-acceptance-preflight.
    expect(["PROPOSED", "CLOSED", "ACTIVATED"]).toContain(proposal.status);
    if (proposal.status === "CLOSED") {
      expect(proposal.activated).toBe(false);
      expect(proposal.authorized).toBe(true);
      expect(proposal.executed).toBe(true);
    }
    expect(proposal.hiresPlanned).toBe(2);
    expect(proposal.perHireUsdc).toBe("0.001");
    expect(proposal.aggregateUsdc).toBe("0.002");
    expect(proposal.maxAttempts).toBe(2);
  });

  it("documents policy knobs in .env.example", () => {
    expect(envExample).toContain("AGENTHIRE_MANUAL_PAYMENT_POLICY");
    expect(envExample).toContain("isolated-test");
  });
});

describe("D14.1-B per-hire manual authorization", () => {
  beforeEach(() => {
    resetPerHireManualAuthForTests();
    resetSelfServiceUnpaidQuotesForTests();
  });

  it("requires explicit user approval of exact terms", () => {
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
    });
    expect(() =>
      createPerHireManualAuthorization({
        hireId: "h1",
        quoteFingerprint: "q",
        approvalFingerprint: "a",
        payer: "0xd388aB098ed3E84c0D808776440B48F685198498",
        chainId: 8453,
        amountAtomic: "1000",
        asset: policy.constraints.asset,
        recipient: policy.constraints.recipient,
        resourceUrl: policy.constraints.endpointUrl,
        provenance: "simulated",
        policy,
        // @ts-expect-error intentional
        explicitUserApproval: false,
        confirmedExactTerms: true,
      }),
    ).toThrow();
  });

  it("creates independent per-hire auth without opening live gate", () => {
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
    });
    const auth = createPerHireManualAuthorization({
      hireId: "hire-auth-1",
      quoteFingerprint: "qf1",
      approvalFingerprint: "af1",
      payer: "0xd388aB098ed3E84c0D808776440B48F685198498",
      chainId: 8453,
      amountAtomic: "1000",
      asset: policy.constraints.asset,
      recipient: policy.constraints.recipient,
      resourceUrl: policy.constraints.endpointUrl,
      provenance: "simulated",
      policy,
      explicitUserApproval: true,
      confirmedExactTerms: true,
    });
    expect(auth.status).toBe("authorized");
    expect(auth.opensLiveGate).toBe(false);
    expect(auth.liveNetworkPayment).toBe(false);
    expect(getPerHireManualAuthorization("hire-auth-1")?.authorizationId).toBe(
      auth.authorizationId,
    );
  });

  it("consumes once — no second spend", () => {
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
    });
    createPerHireManualAuthorization({
      hireId: "hire-consume",
      quoteFingerprint: "qf",
      approvalFingerprint: "af",
      payer: "0xd388aB098ed3E84c0D808776440B48F685198498",
      chainId: 8453,
      amountAtomic: "1000",
      asset: policy.constraints.asset,
      recipient: policy.constraints.recipient,
      resourceUrl: policy.constraints.endpointUrl,
      provenance: "simulated",
      policy,
      explicitUserApproval: true,
      confirmedExactTerms: true,
    });
    consumePerHireManualAuthorization("hire-consume");
    expect(() => consumePerHireManualAuthorization("hire-consume")).toThrow(
      PerHireManualAuthError,
    );
  });
});

describe("D14.1-B hire-scoped durable limits", () => {
  it("enforces aggregate attempts and refuses historical experiment dirs", () => {
    const dir = mkdtempSync(join(tmpdir(), "d141b-durable-"));
    resetHireScopedDurableLimitsForTests(dir);
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
    });

    reserveHireScopedPaid({
      evidenceDir: dir,
      hireId: "h1",
      amountAtomic: "1000",
      constraints: policy.constraints,
    });
    reserveHireScopedPaid({
      evidenceDir: dir,
      hireId: "h2",
      amountAtomic: "1000",
      constraints: policy.constraints,
    });
    expect(() =>
      reserveHireScopedPaid({
        evidenceDir: dir,
        hireId: "h3",
        amountAtomic: "1000",
        constraints: policy.constraints,
      }),
    ).toThrow(HireScopedDurableLimitError);

    const agg = readAggregateBudget(dir);
    expect(agg.paidAttemptsUsed).toBe(2);
    expect(agg.amountAtomicUsed).toBe("2000");

    expect(() =>
      reserveHireScopedPaid({
        evidenceDir: join(process.cwd(), "docs/day13/evidence/d137b"),
        hireId: "bad",
        amountAtomic: "1000",
        constraints: policy.constraints,
      }),
    ).toThrow(/historical experiment dir/i);
  });
});

describe("D14.1-B controlled-double production orchestration", () => {
  beforeEach(() => {
    resetSelfServiceUnpaidQuotesForTests();
    resetPerHireManualAuthForTests();
  });

  it("A: unpaid quote + per-hire auth + controlled orchestration succeeds", async () => {
    const evidenceDir = mkdtempSync(join(tmpdir(), "d141b-orch-a-"));
    const signer = createControlledWalletDouble();
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
    });

    const quote = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "hire-orch-a" }),
      payer: signer.address,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
      evidenceDir,
    });
    expect(quote.ok).toBe(true);
    if (!quote.ok) return;
    expect(quote.context.provenance).toBe("simulated");
    expect(quote.gateOpen).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);

    const authorization = createPerHireManualAuthorization({
      hireId: "hire-orch-a",
      quoteFingerprint: quote.context.quoteFingerprint,
      approvalFingerprint: quote.context.approvalFingerprint,
      payer: signer.address,
      chainId: 8453,
      amountAtomic: quote.context.amountAtomic,
      asset: quote.context.wireAsset,
      recipient: quote.context.wirePayTo,
      resourceUrl: quote.context.resourceUrl,
      provenance: quote.context.provenance,
      policy,
      explicitUserApproval: true,
      confirmedExactTerms: true,
    });

    const envelope = getSelfServiceUnpaidQuoteEnvelope("hire-orch-a");
    expect(envelope).not.toBeNull();

    const result = await runControlledSelfServiceOrchestration({
      hireId: "hire-orch-a",
      payer: signer.address,
      context: quote.context,
      envelope: envelope!,
      policy,
      authorization,
      signer,
      evidenceDir,
    });

    expect(result.ok).toBe(true);
    expect(result.usedProductionOrchestration).toBe(true);
    expect(result.usedOfflineDemoShortcut).toBe(false);
    expect(result.livePayment).toBe(false);
    expect(result.liveGateOpen).toBe(false);
    expect(result.realAcceptanceActivated).toBe(false);
    expect(result.cryptoVerified).toBe(true);
    expect(result.settlementVerified).toBe(true);
    expect(result.kind).toBe("controlled-double");
  });

  it("B: two successive independent hires same wallet/policy without developer", async () => {
    const evidenceDir = mkdtempSync(join(tmpdir(), "d141b-orch-b-"));
    resetHireScopedDurableLimitsForTests(evidenceDir);
    const signer = createControlledWalletDouble();
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
    });

    for (const hireId of ["hire-succ-1", "hire-succ-2"] as const) {
      resetPerHireManualAuthForTests();
      const quote = await acquireSelfServiceUnpaidQuote({
        hireView: hireView({ applicationHireId: hireId }),
        payer: signer.address,
        chainId: 8453,
        walletConnected: true,
        boundNetworkReady: true,
        envelope: fixture.envelope,
        evidenceDir,
        forceRefresh: true,
      });
      expect(quote.ok).toBe(true);
      if (!quote.ok) return;

      const authorization = createPerHireManualAuthorization({
        hireId,
        quoteFingerprint: quote.context.quoteFingerprint,
        approvalFingerprint: quote.context.approvalFingerprint,
        payer: signer.address,
        chainId: 8453,
        amountAtomic: quote.context.amountAtomic,
        asset: quote.context.wireAsset,
        recipient: quote.context.wirePayTo,
        resourceUrl: quote.context.resourceUrl,
        provenance: quote.context.provenance,
        policy,
        explicitUserApproval: true,
        confirmedExactTerms: true,
      });

      const result = await runControlledSelfServiceOrchestration({
        hireId,
        payer: signer.address,
        context: quote.context,
        envelope: getSelfServiceUnpaidQuoteEnvelope(hireId)!,
        policy,
        authorization,
        signer,
        evidenceDir,
      });
      expect(result.ok).toBe(true);
      expect(result.usedOfflineDemoShortcut).toBe(false);
    }

    const agg = readAggregateBudget(evidenceDir);
    expect(agg.paidAttemptsUsed).toBe(2);
  });

  it("C: closed gate / policy off refuses orchestration", async () => {
    const policy = resolveManualPaymentPolicy({});
    expect(policy.mode).toBe("off");
    const signer = createControlledWalletDouble();
    await expect(
      runControlledSelfServiceOrchestration({
        hireId: "x",
        payer: signer.address,
        context: {
          provider: "Agent402",
          agentId: "94639",
          endpointUrl: policy.constraints.endpointUrl,
          method: "POST",
          connectedPayerRequired: signer.address,
          network: "eip155:8453",
          chainId: 8453,
          wireAsset: policy.constraints.asset,
          wirePayTo: policy.constraints.recipient,
          amountAtomic: "1000",
          amountHuman: "0.001 USDC",
          maxTotalHuman: "0.001 USDC",
          maxPaidAttempts: 1,
          automaticRetries: 0,
          quoteTimestampIso: new Date().toISOString(),
          quoteTimestampCst: "x",
          quoteFreshUntilIso: new Date(Date.now() + 60_000).toISOString(),
          quoteFreshUntilCst: "x",
          maxSigningValidityNote:
            "expiresAt ≤ EIP-3009 validBefore (session TTL ≤ 120s)",
          acceptedRiskSummary: "t",
          requestFingerprint: "r",
          quoteFingerprint: "q",
          approvalFingerprint: "a",
          x402Version: 2,
          scheme: "exact",
          confirmationRequired: true,
          executableSigningIssued: false,
          requestBodyDigest: "d",
          quoteSource: "fixture",
          simulated: true,
          provenance: "simulated",
          paidExecutionAuthorized: false,
          hireId: "x",
          bindingId: "b",
          inputsDigest: "i",
          resourceUrl: policy.constraints.endpointUrl,
        },
        envelope: fixture.envelope,
        policy,
        authorization: {
          version: "d141b-per-hire-manual-authorization@1",
          authorizationId: "nope",
          hireId: "x",
          quoteFingerprint: "q",
          approvalFingerprint: "a",
          payer: signer.address,
          chainId: 8453,
          amountAtomic: "1000",
          asset: policy.constraints.asset,
          recipient: policy.constraints.recipient,
          resourceUrl: policy.constraints.endpointUrl,
          provenance: "simulated",
          status: "authorized",
          authorizedAtIso: new Date().toISOString(),
          expiresAtIso: new Date(Date.now() + 60_000).toISOString(),
          consumedAtIso: null,
          policyMode: "off",
          opensLiveGate: false,
          liveNetworkPayment: false,
          notes: [],
        },
        signer,
      }),
    ).rejects.toThrow(/isolated-test/i);
  });

  it("D: live orchestration hard-refused; simulated cannot become live", async () => {
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
    });
    await expect(
      runLiveSelfServiceOrchestration({
        hireId: "live-refuse",
        provenance: "fresh-real",
        policy,
      }),
    ).rejects.toThrow(
      /acceptance not activated|must not execute|isolated-test must never/i,
    );

    await expect(
      runLiveSelfServiceOrchestration({
        hireId: "live-sim",
        provenance: "simulated",
        policy,
      }),
    ).rejects.toThrow(QuoteProvenanceError);
  });

  it("E: unpaid quote policy remains independent of paid policy", () => {
    const unpaid = resolveUnpaidQuotePolicy({});
    expect(unpaid.acquisitionEnabled).toBe(true);
    expect(unpaid.allowNetworkUnpaidRequest).toBe(false);
    expect(unpaid.paidExecutionGateOpen).toBe(false);
    const paid = resolveManualPaymentPolicy({});
    expect(paid.mode).toBe("off");
  });

  it("lists production orchestration steps (not offline demo)", () => {
    const steps = orchestrationStepsId();
    expect(steps).toContain("prepare_browser_x402_signing");
    expect(steps).toContain("controlled_paid_transport");
    expect(steps).not.toContain("offline_demo_shortcut");
  });
});

describe("D14.1-B UI / action wiring (source contracts)", () => {
  it("wires per-hire auth + controlled orchestration; preserves D14.1-A path", () => {
    expect(panelSrc).toContain("actionConfirmPerHireManualAuthorization");
    expect(panelSrc).toContain(
      "actionRunControlledSelfServiceOrchestrationWithDouble",
    );
    expect(panelSrc).toContain("d141-self-service-unpaid-quote");
    expect(panelSrc).toContain("data-real-acceptance-activated");
    expect(panelSrc).toContain("data-manual-payment-policy");
    expect(actionsSrc).toContain("actionConfirmPerHireManualAuthorization");
    expect(actionsSrc).toContain(
      "actionRunControlledSelfServiceOrchestrationWithDouble",
    );
    expect(actionsSrc).toContain("createD141cAcceptancePolicyProposal");
  });

  it("does not revive experiment UX as ordinary Authorize path under default policy", () => {
    // Default confirm path for self-service still keeps liveGateOpen false.
    expect(panelSrc).toContain("Paid execution remains disabled while the live gate is closed");
  });
});
