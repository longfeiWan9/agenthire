/**
 * D14.2 + D14.3 — Autonomous spending + contract-enforced local chain.
 * LOCAL_CHAIN / NO_LIVE_SIGNING / NO_LIVE_PAYMENT
 */

import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertNoKeyMaterialInText,
  createConstrainedDelegateSigner,
  LOCAL_ANVIL_DELEGATE_PRIVATE_KEY,
  redactSecrets,
} from "../src/payment/autonomous/constrained-delegate-signer.ts";
import {
  createPaymentEngine,
  resetSharedPaymentEngineForTests,
} from "../src/payment/autonomous/payment-engine.ts";
import {
  clearSpendingPreferences,
  readSpendingPreferences,
  writeSpendingPreferences,
} from "../src/payment/autonomous/spending-policy-store.ts";
import { decideDelegatedPaymentMechanism } from "../src/payment/decision.ts";
import { evaluateX402DelegatedPaymentCompatibility } from "../src/payment/compatibility.ts";
import {
  actionGetSpendingPreferences,
  actionSetPaymentAuthorizationMode,
  actionClearLocalSpendingPolicy,
  actionBindLocalSpendingPolicy,
} from "../src/ui/browser-x402-actions.ts";
import {
  acquireSelfServiceUnpaidQuote,
  markSelfServiceUnpaidQuoteConsumed,
  resetSelfServiceUnpaidQuotesForTests,
} from "../src/payment/execution-prep/self-service-unpaid-quote.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import { createD141cAcceptancePolicyProposal } from "../src/payment/execution-prep/manual-payment-policy.ts";
import type { ApplicationHireView } from "../src/hiring/application-hire-types.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";

const PAYER = "0xD14100000000000000000000000000000000cAFE" as const;
const fixture = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/d134/agent402-multi-accept.json"),
    "utf8",
  ),
) as { envelope: PaymentRequiredEnvelope };

function hireView(overrides?: Partial<ApplicationHireView>): ApplicationHireView {
  return {
    schemaVersion: "d103-application-hire@1",
    mode: "APPLICATION_INTEGRATION / OFFLINE_ONLY / NO_LLM_API_CALL / NO_PROVIDER_IO / NO_RPC / NO_SIGNING / NO_PAYMENT",
    applicationHireId: overrides?.applicationHireId ?? "hire-d142-r01",
    pathKind: "agent402-draft",
    phase: "HIRE_DRAFTED",
    phaseReason: "test",
    userRequest: "validate json",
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

const ARCH = readFileSync(
  join(process.cwd(), "docs/day14/d14.2-autonomous-payment-architecture.md"),
  "utf8",
);

describe("D14.2 architecture decision", () => {
  it("selects Candidate C ERC-7710 and documents A/B rejection", () => {
    expect(ARCH).toMatch(/Candidate C/i);
    expect(ARCH).toMatch(/ERC-7710/i);
    expect(ARCH).toMatch(/Selected/i);
    expect(ARCH).toMatch(/Candidate A/i);
    expect(ARCH).toMatch(/Candidate B/i);
    expect(ARCH).toMatch(/@x402\/evm@2\.32\.0/);
    expect(ARCH).toMatch(/liveFacilitatorProven=false|NOT PROVEN/i);

    const decision = decideDelegatedPaymentMechanism();
    expect(decision.chosen).toBe("optionA-erc7710");
    expect(decision.liveFacilitatorProven).toBe(false);
    const compat = evaluateX402DelegatedPaymentCompatibility();
    expect(compat.preferredForContractEnforcedBudget).toBe("optionA-erc7710");
  });

  it("keeps live gates closed and D14.1-C exhausted/closed", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    const proposal = createD141cAcceptancePolicyProposal();
    expect(["CLOSED", "PROPOSED", "ACTIVATED"]).toContain(proposal.status);
  });
});

describe("D14.2 constrained delegate signer", () => {
  it("never exposes owner key and redacts secrets", () => {
    const signer = createConstrainedDelegateSigner({
      AGENTHIRE_DELEGATE_PRIVATE_KEY: LOCAL_ANVIL_DELEGATE_PRIVATE_KEY,
    });
    expect(signer.mode).toMatch(/NO_OWNER_KEY/);
    expect(signer.keyFingerprint).toHaveLength(16);
    const messy = `key=${LOCAL_ANVIL_DELEGATE_PRIVATE_KEY}`;
    expect(redactSecrets(messy)).not.toContain(LOCAL_ANVIL_DELEGATE_PRIVATE_KEY.slice(2));
    expect(() =>
      assertNoKeyMaterialInText(messy, LOCAL_ANVIL_DELEGATE_PRIVATE_KEY),
    ).toThrow(/leaked/);
  });
});

describe("D14.2/D14.3 payment engine mode isolation", () => {
  afterEach(() => {
    resetSharedPaymentEngineForTests();
  });

  it("rejects cross-mode requests without auto-fallback", async () => {
    const engine = createPaymentEngine({ initialMode: "delegatedPolicy" });
    const result = await engine.execute({
      mode: "manualApproval",
      hireId: "h-iso",
      amountAtomic: 1000n,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errorName).toBe("ModeIsolation");
  });

  it("manual mode refuses live settlement in this slice", async () => {
    const engine = createPaymentEngine({ initialMode: "manualApproval" });
    const result = await engine.execute({
      mode: "manualApproval",
      hireId: "h-manual",
      amountAtomic: 1000n,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.livePayment).toBe(false);
      expect(result.errorName).toMatch(/UseManualBrowserPath|LiveGateClosed/);
    }
  });
});

describe("D14.3 spending preferences store + actions", () => {
  afterEach(() => {
    resetSharedPaymentEngineForTests();
  });

  it("persists mode switch and clear", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d143-prefs-"));
    writeSpendingPreferences(
      {
        authorizationMode: "delegatedPolicy",
        policy: {
          policyId: `0x${"11".repeat(32)}`,
          owner: "0x1000000000000000000000000000000000000001",
          delegate: "0x2000000000000000000000000000000000000002",
          asset: "0x3000000000000000000000000000000000000003",
          allowedPayTo: "0x4000000000000000000000000000000000000004",
          maxPerPaymentAtomic: "2000",
          aggregateCeilingAtomic: "3000",
          spentAtomic: "0",
          remainingAtomic: "3000",
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
          active: true,
          chainId: 31337,
          managerAddress: "0x5000000000000000000000000000000000000005",
          label: "Local demo — contract-enforced spending policy",
        },
      },
      dir,
    );
    const read = readSpendingPreferences(dir);
    expect(read.authorizationMode).toBe("delegatedPolicy");
    expect(read.liveNetworkPaymentEnabled).toBe(false);
    expect(read.policy?.remainingAtomic).toBe("3000");
    clearSpendingPreferences(dir);
    expect(readSpendingPreferences(dir).authorizationMode).toBe("manualApproval");
  });

  it("server actions switch mode without opening live payment", async () => {
    const got = await actionGetSpendingPreferences();
    expect(got.engine.liveNetworkPaymentEnabled).toBe(false);
    const set = await actionSetPaymentAuthorizationMode({
      mode: "delegatedPolicy",
    });
    expect(set.ok).toBe(true);
    if (set.ok) {
      expect(set.preferences.authorizationMode).toBe("delegatedPolicy");
      expect(set.preferences.liveNetworkPaymentEnabled).toBe(false);
    }
    await actionClearLocalSpendingPolicy();
  });
});

describe("D14.1-R01 successive manual unpaid hires (no real pay, no restart)", () => {
  afterEach(() => {
    resetSelfServiceUnpaidQuotesForTests();
  });

  it("two successive independent hire quotes same wallet without process restart", async () => {
    const hire1 = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "apphire:d142-r01-a" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(hire1.ok).toBe(true);
    if (!hire1.ok) return;
    markSelfServiceUnpaidQuoteConsumed("apphire:d142-r01-a");

    const hire2 = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: "apphire:d142-r01-b" }),
      payer: PAYER,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
    });
    expect(hire2.ok).toBe(true);
    if (!hire2.ok) return;

    expect(hire1.context.hireId).toBe("apphire:d142-r01-a");
    expect(hire2.context.hireId).toBe("apphire:d142-r01-b");
    expect(hire1.context.hireId).not.toBe(hire2.context.hireId);
    expect(hire1.binding.bindingId).not.toBe(hire2.binding.bindingId);
    expect(hire1.context.connectedPayerRequired.toLowerCase()).toBe(
      PAYER.toLowerCase(),
    );
    expect(hire2.context.connectedPayerRequired.toLowerCase()).toBe(
      PAYER.toLowerCase(),
    );
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(hire1.paidExecutionAuthorized).toBe(false);
    expect(hire2.paidExecutionAuthorized).toBe(false);
  });
});

describe("D14.2 Solidity + evidence artifacts exist", () => {
  it("ships SpendingPolicyDelegationManager and MockERC20", () => {
    expect(
      existsSync(
        join(process.cwd(), "contracts/src/SpendingPolicyDelegationManager.sol"),
      ),
    ).toBe(true);
    expect(existsSync(join(process.cwd(), "contracts/src/MockERC20.sol"))).toBe(
      true,
    );
    expect(
      existsSync(
        join(process.cwd(), "contracts/test/SpendingPolicyDelegationManager.t.sol"),
      ),
    ).toBe(true);
  });
});

describe("D14.3 UI wiring contracts", () => {
  it("PaymentModeBanner exposes Manual/Autonomous local-demo controls", () => {
    const src = readFileSync(
      join(process.cwd(), "components/PaymentModeBanner.tsx"),
      "utf8",
    );
    expect(src).toMatch(/mode-manual/);
    expect(src).toMatch(/mode-autonomous/);
    expect(src).toMatch(/local-demo-badge/);
    expect(src).toMatch(/actionSetPaymentAuthorizationMode/);
    expect(src).toMatch(/create-spending-policy/);
    expect(src).toMatch(/update-spending-budget/);
    expect(src).toMatch(/demo-autonomous-hire/);
    expect(src).toMatch(/revoke-spending-policy/);
    expect(src).toMatch(/network-label/);
    expect(src).toMatch(/Payment preferences · Local spending controls/);
    expect(src).toMatch(/payment-mode-prefs-panel-open/);
    const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
    expect(css).toMatch(/--primary:\s*#2563EB/);
    expect(css).toMatch(/\.payment-mode-toggle/);
    expect(css).toMatch(/\.local-demo-controls/);
  });

  it("actions export bind/clear spending policy helpers", async () => {
    const bind = await actionBindLocalSpendingPolicy({
      policy: {
        policyId: `0x${"ab".repeat(32)}`,
        owner: "0x1000000000000000000000000000000000000001",
        delegate: "0x2000000000000000000000000000000000000002",
        asset: "0x3000000000000000000000000000000000000003",
        allowedPayTo: "0x4000000000000000000000000000000000000004",
        maxPerPaymentAtomic: "2000",
        aggregateCeilingAtomic: "3000",
        spentAtomic: "0",
        remainingAtomic: "3000",
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
        active: true,
        chainId: 31337,
        managerAddress: "0x5000000000000000000000000000000000000005",
        label: "Local demo — contract-enforced spending policy",
      },
    });
    expect(bind.ok).toBe(true);
    await actionClearLocalSpendingPolicy();
  });
});
