/**
 * D14.1-C Stage A — acceptance→real transport wiring + fail-closed preflight.
 * NO_LIVE_SIGNING / NO_LIVE_PAYMENT during these tests (activation used only
 * in-process against temp dirs; no external paid transport invoked).
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activateD141cAcceptance,
  assertAcceptanceActiveForLive,
  closeD141cAcceptance,
  readAcceptanceActivation,
  resetAcceptanceActivationForTests,
  ACCEPTANCE_MAX_VALIDITY_MS,
} from "../src/payment/execution-prep/acceptance-activation.ts";
import {
  assertIsolatedTestNeverPaysLive,
  assertPolicyDoesNotActivateAcceptance,
  createD141cAcceptancePolicyProposal,
  policyAllowsLiveNetworkPayment,
  resolveManualPaymentPolicy,
} from "../src/payment/execution-prep/manual-payment-policy.ts";
import { resolveUnpaidQuotePolicy } from "../src/payment/execution-prep/unpaid-quote-policy.ts";
import {
  createPerHireManualAuthorization,
  resetPerHireManualAuthForTests,
  PerHireManualAuthError,
} from "../src/payment/execution-prep/per-hire-manual-authorization.ts";
import {
  prepareSelfServiceLiveSigning,
  runControlledSelfServiceOrchestration,
  runLiveSelfServiceOrchestration,
  resetSelfServiceLiveHarnessForTests,
  createControlledWalletDouble,
} from "../src/payment/execution-prep/self-service-paid-orchestration.ts";
import {
  assertEligibleForLiveExecution,
  QuoteProvenanceError,
} from "../src/payment/execution-prep/quote-provenance.ts";
import { APPROVED_USDC_BY_NETWORK } from "../src/x402/challenge-types.ts";

const PO_PAYER = "0xd388aB098ed3E84c0D808776440B48F685198498" as const;
const AGENT402_RECIPIENT =
  "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0" as const;

const panelSrc = readFileSync(
  join(process.cwd(), "components/BrowserWalletPaymentPanel.tsx"),
  "utf8",
);
const actionsSrc = readFileSync(
  join(process.cwd(), "src/ui/browser-x402-actions.ts"),
  "utf8",
);
const orchSrc = readFileSync(
  join(process.cwd(), "src/payment/execution-prep/self-service-paid-orchestration.ts"),
  "utf8",
);

describe("D14.1-C Stage A acceptance wiring", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "d141c-accept-"));
    resetAcceptanceActivationForTests();
    resetPerHireManualAuthForTests();
    resetSelfServiceLiveHarnessForTests();
  });

  afterEach(() => {
    resetAcceptanceActivationForTests();
    resetPerHireManualAuthForTests();
    resetSelfServiceLiveHarnessForTests();
  });

  it("default remains CLOSED / OFF", () => {
    const policy = resolveManualPaymentPolicy({}, { evidenceDir: dir });
    expect(policy.mode).toBe("off");
    expect(policy.liveNetworkPaymentEnabled).toBe(false);
    expect(policy.realAcceptanceActivated).toBe(false);
    expect(policy.authorizeUiAvailable).toBe(false);
    expect(policyAllowsLiveNetworkPayment(policy)).toBe(false);
  });

  it("isolated-test never enables live network payment", () => {
    const policy = resolveManualPaymentPolicy(
      { AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test" },
      { evidenceDir: dir },
    );
    expect(policy.mode).toBe("isolated-test");
    expect(policy.liveNetworkPaymentEnabled).toBe(false);
    expect(policy.realAcceptanceActivated).toBe(false);
    assertIsolatedTestNeverPaysLive(policy);
    assertPolicyDoesNotActivateAcceptance(policy);
    expect(policyAllowsLiveNetworkPayment(policy)).toBe(false);
  });

  it("acceptance env alone does NOT activate live (fail closed)", () => {
    const policy = resolveManualPaymentPolicy(
      { AGENTHIRE_MANUAL_PAYMENT_POLICY: "acceptance" },
      { evidenceDir: dir },
    );
    expect(policy.mode).toBe("acceptance");
    expect(policy.realAcceptanceActivated).toBe(false);
    expect(policy.liveNetworkPaymentEnabled).toBe(false);
    expect(policy.authorizeUiAvailable).toBe(false);
    expect(policyAllowsLiveNetworkPayment(policy)).toBe(false);
  });

  it("activated acceptance arms live transport; isolated-test still non-live", () => {
    const activation = activateD141cAcceptance({
      boundPayer: PO_PAYER,
      authorizedBy: "longfeiW",
      evidenceDir: dir,
      validityMs: 10 * 60 * 1000,
    });
    expect(activation.status).toBe("active");
    expect(activation.autoRenew).toBe(false);
    expect(activation.maxValidityMs).toBe(ACCEPTANCE_MAX_VALIDITY_MS);
    expect(activation.policyId.startsWith("d141c-")).toBe(true);

    const acceptance = resolveManualPaymentPolicy(
      { AGENTHIRE_MANUAL_PAYMENT_POLICY: "acceptance" },
      { evidenceDir: dir },
    );
    expect(acceptance.realAcceptanceActivated).toBe(true);
    expect(acceptance.liveNetworkPaymentEnabled).toBe(true);
    expect(acceptance.authorizeUiAvailable).toBe(true);
    expect(policyAllowsLiveNetworkPayment(acceptance)).toBe(true);

    const isolated = resolveManualPaymentPolicy(
      { AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test" },
      { evidenceDir: dir },
    );
    expect(isolated.liveNetworkPaymentEnabled).toBe(false);
    expect(isolated.realAcceptanceActivated).toBe(false);
  });

  it("expiry closes live without auto-renew", () => {
    activateD141cAcceptance({
      boundPayer: PO_PAYER,
      authorizedBy: "longfeiW",
      evidenceDir: dir,
      validityMs: 1,
      nowIso: new Date(Date.now() - 1000).toISOString(),
    });
    const expired = readAcceptanceActivation(dir, Date.now());
    expect(expired.status).toBe("expired");
    expect(expired.liveNetworkPaymentAuthorized).toBe(false);
    expect(() =>
      assertAcceptanceActiveForLive({ payer: PO_PAYER, evidenceDir: dir }),
    ).toThrow(/expired/i);
  });

  it("closure returns CLOSED and disables live + unpaid network", () => {
    activateD141cAcceptance({
      boundPayer: PO_PAYER,
      authorizedBy: "longfeiW",
      evidenceDir: dir,
    });
    const closed = closeD141cAcceptance({
      reason: "stage-a-test-close",
      evidenceDir: dir,
    });
    expect(closed.status).toBe("closed");
    expect(closed.liveNetworkPaymentAuthorized).toBe(false);
    expect(closed.unpaidNetworkAllowed).toBe(false);
    const policy = resolveManualPaymentPolicy(
      { AGENTHIRE_MANUAL_PAYMENT_POLICY: "acceptance" },
      { evidenceDir: dir },
    );
    expect(policy.realAcceptanceActivated).toBe(false);
    expect(policy.liveNetworkPaymentEnabled).toBe(false);
  });

  it("network unpaid requires active acceptance (env alone insufficient)", () => {
    const blocked = resolveUnpaidQuotePolicy(
      { AGENTHIRE_UNPAID_QUOTE_NETWORK: "1" },
      { evidenceDir: dir },
    );
    expect(blocked.allowNetworkUnpaidRequest).toBe(false);

    activateD141cAcceptance({
      boundPayer: PO_PAYER,
      authorizedBy: "longfeiW",
      evidenceDir: dir,
    });
    const allowed = resolveUnpaidQuotePolicy(
      { AGENTHIRE_UNPAID_QUOTE_NETWORK: "1" },
      { evidenceDir: dir },
    );
    expect(allowed.allowNetworkUnpaidRequest).toBe(true);
    expect(allowed.paidExecutionGateOpen).toBe(false);
  });

  it("per-hire auth under activated acceptance requires fresh-real", () => {
    activateD141cAcceptance({
      boundPayer: PO_PAYER,
      authorizedBy: "longfeiW",
      evidenceDir: dir,
    });
    const policy = resolveManualPaymentPolicy(
      { AGENTHIRE_MANUAL_PAYMENT_POLICY: "acceptance" },
      { evidenceDir: dir },
    );
    expect(() =>
      createPerHireManualAuthorization({
        hireId: "h-sim",
        quoteFingerprint: "q",
        approvalFingerprint: "a",
        payer: PO_PAYER,
        chainId: 8453,
        amountAtomic: "1000",
        asset: policy.constraints.asset,
        recipient: policy.constraints.recipient,
        resourceUrl: policy.constraints.endpointUrl,
        provenance: "simulated",
        policy,
        explicitUserApproval: true,
        confirmedExactTerms: true,
      }),
    ).toThrow(PerHireManualAuthError);

    const auth = createPerHireManualAuthorization({
      hireId: "h-live",
      quoteFingerprint: "q2",
      approvalFingerprint: "a2",
      payer: PO_PAYER,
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
    expect(auth.opensLiveGate).toBe(true);
    expect(auth.liveNetworkPayment).toBe(true);
  });

  it("controlled path refuses when acceptance is active; live helper refuses isolated-test", async () => {
    activateD141cAcceptance({
      boundPayer: PO_PAYER,
      authorizedBy: "longfeiW",
      evidenceDir: dir,
    });
    const acceptance = resolveManualPaymentPolicy(
      { AGENTHIRE_MANUAL_PAYMENT_POLICY: "acceptance" },
      { evidenceDir: dir },
    );
    const signer = createControlledWalletDouble();
    await expect(
      runControlledSelfServiceOrchestration({
        hireId: "nope",
        payer: signer.address,
        context: {
          provider: "Agent402",
          agentId: "94639",
          endpointUrl: acceptance.constraints.endpointUrl,
          method: "POST",
          connectedPayerRequired: signer.address,
          network: "eip155:8453",
          chainId: 8453,
          wireAsset: acceptance.constraints.asset,
          wirePayTo: acceptance.constraints.recipient,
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
          quoteSource: "network",
          simulated: false,
          provenance: "fresh-real",
          paidExecutionAuthorized: false,
          hireId: "nope",
          bindingId: "b",
          inputsDigest: "i",
          resourceUrl: acceptance.constraints.endpointUrl,
        },
        envelope: {
          x402Version: 2,
          error: "Payment required",
          accepts: [],
        },
        policy: acceptance,
        authorization: {
          version: "d141b-per-hire-manual-authorization@1",
          authorizationId: "x",
          hireId: "nope",
          quoteFingerprint: "q",
          approvalFingerprint: "a",
          payer: signer.address,
          chainId: 8453,
          amountAtomic: "1000",
          asset: acceptance.constraints.asset,
          recipient: acceptance.constraints.recipient,
          resourceUrl: acceptance.constraints.endpointUrl,
          provenance: "fresh-real",
          status: "authorized",
          authorizedAtIso: new Date().toISOString(),
          expiresAtIso: new Date(Date.now() + 60_000).toISOString(),
          consumedAtIso: null,
          policyMode: "acceptance",
          opensLiveGate: true,
          liveNetworkPayment: true,
          notes: [],
        },
        signer,
      }),
    ).rejects.toThrow(/isolated-test|forbids activated|never/i);

    const isolated = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
    });
    await expect(
      runLiveSelfServiceOrchestration({
        hireId: "iso",
        provenance: "fresh-real",
        policy: isolated,
      }),
    ).rejects.toThrow(/isolated-test must never/i);

    await expect(
      runLiveSelfServiceOrchestration({
        hireId: "sim",
        provenance: "simulated",
        policy: acceptance,
      }),
    ).rejects.toThrow(QuoteProvenanceError);
  });

  it("financial params match Agent402 Base Mainnet exact USDC 0.001", () => {
    const policy = resolveManualPaymentPolicy({});
    expect(policy.constraints.network).toBe("eip155:8453");
    expect(policy.constraints.scheme).toBe("exact");
    expect(policy.constraints.asset.toLowerCase()).toBe(
      APPROVED_USDC_BY_NETWORK["eip155:8453"].toLowerCase(),
    );
    expect(policy.constraints.recipient.toLowerCase()).toBe(
      AGENT402_RECIPIENT.toLowerCase(),
    );
    expect(policy.constraints.perHireMaxAtomic).toBe("1000");
    expect(policy.constraints.aggregateBudgetAtomic).toBe("2000");
    expect(policy.constraints.maxPaidAttemptsTotal).toBe(2);
    expect(policy.constraints.maxPaidAttemptsPerHire).toBe(1);
    expect(policy.constraints.automaticRetries).toBe(0);
    expect(policy.constraints.endpointUrl).toBe(
      "https://agent402.tools/api/json-validate",
    );
  });

  it("wires live prepare/complete + acceptance UI; keeps isolated-test controlled", () => {
    expect(actionsSrc).toContain("actionPrepareSelfServiceLiveSigning");
    expect(actionsSrc).toContain("actionCompleteSelfServiceLiveSigning");
    expect(actionsSrc).toContain("actionActivateD141cAcceptance");
    expect(actionsSrc).toContain("actionCloseD141cAcceptance");
    expect(panelSrc).toContain("acceptanceLiveAuthorize");
    expect(panelSrc).toContain("actionPrepareSelfServiceLiveSigning");
    expect(panelSrc).toContain("d141c-self-service-live-acceptance");
    expect(orchSrc).toContain("submitLivePaid");
    expect(orchSrc).toContain("isolated-test must never enter live");
    expect(() => assertEligibleForLiveExecution("fresh-real")).not.toThrow();
  });

  it("proposal mirrors activation state", () => {
    const before = createD141cAcceptancePolicyProposal({ evidenceDir: dir });
    expect(before.activated).toBe(false);
    expect(before.status).toBe("PROPOSED");
    activateD141cAcceptance({
      boundPayer: PO_PAYER,
      authorizedBy: "longfeiW",
      evidenceDir: dir,
    });
    const after = createD141cAcceptancePolicyProposal({ evidenceDir: dir });
    expect(after.status).toBe("ACTIVATED");
    expect(after.activated).toBe(true);
    expect(after.boundPayer?.toLowerCase()).toBe(PO_PAYER.toLowerCase());
  });
});
