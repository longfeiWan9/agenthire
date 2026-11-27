/**
 * D9.2-C — Minimal external execution preparation offline tests.
 * NO_REAL_SIGNING / NO_LIVE_PAYMENT / NO_EXCEPTION_ACTIVATION.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  assertExperimentalInactiveForD92C,
  bindingKeyFor,
  buildDraftJamboExecutionProposal,
  createControlledPaidTransport,
  createInactiveJamboExperimentalPermission,
  createMockGuardedSignerAdapter,
  createRejectingGuardedSignerAdapter,
  createUnwiredFutureRealSignerAdapter,
  evaluateExperimentalPermission,
  openAttemptLedger,
  resetAttemptLedgerForTests,
  runJamboExecutionDryRun,
  validateEip3009TypedDataForPin,
  validateJamboDemoResponse,
  verifySettlementFixture,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
} from "../src/payment/execution-prep/index.ts";
import {
  pinExactEip3009Offer,
  SYNTHETIC_EIP3009_SIGNATURE,
} from "../src/payment/x402-buyer/index.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";

const envelope = JSON.parse(
  readFileSync(
    join(
      process.cwd(),
      "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
    ),
    "utf8",
  ),
) as PaymentRequiredEnvelope;

const pinned = pinExactEip3009Offer({
  offer: envelope.accepts[0]!,
  resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
});

describe("D9.2-C C1 experimental permission", () => {
  it("defaults inactive and never upgrades paymentReady", () => {
    const p = createInactiveJamboExperimentalPermission();
    expect(p.active).toBe(false);
    expect(p.paymentReady).toBe(false);
    expect(p.proofLevelUpgrade).toBe(false);
    expect(p.optionBLabel).toBe("inactive");
    expect(p.facilitatorRisk.accepted).toBe(false);
    expect(p.recipientRisk.accepted).toBe(false);
    assertExperimentalInactiveForD92C(p);
    const d = evaluateExperimentalPermission(p);
    expect(d.allowed).toBe(false);
    expect(d.paymentReady).toBe(false);
  });

  it("scopes only Jambo Sepolia smoke limits", () => {
    expect(JAMBO_SEPOLIA_SMOKE_SCOPE.agentId).toBe("368");
    expect(JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic).toBe("1000");
    expect(JAMBO_SEPOLIA_SMOKE_SCOPE.maxAttempts).toBe(1);
  });
});

describe("D9.2-C C2 guarded signer adapter", () => {
  it("rejecting adapter never signs", async () => {
    const s = createRejectingGuardedSignerAdapter();
    expect(s.realSigningEnabled).toBe(false);
    await expect(
      s.signTypedData({
        domain: {},
        types: {},
        primaryType: "TransferWithAuthorization",
        message: {},
      }),
    ).rejects.toThrow(/Real signing is disabled/);
  });

  it("mock adapter validates typed-data then returns synthetic signature", async () => {
    const adapter = createMockGuardedSignerAdapter({ pinned });
    const sig = await adapter.signTypedData({
      domain: {
        name: "USDC",
        version: "2",
        chainId: 84532,
        verifyingContract: pinned.asset,
      },
      types: {},
      primaryType: "TransferWithAuthorization",
      message: {
        to: pinned.payTo,
        value: pinned.amount,
      },
    });
    expect(sig).toBe(SYNTHETIC_EIP3009_SIGNATURE);
    expect(adapter.settlementEligible).toBe(false);
  });

  it("typed-data validation fails closed on payTo mismatch", () => {
    expect(() =>
      validateEip3009TypedDataForPin(pinned, {
        domain: {
          name: "USDC",
          version: "2",
          chainId: 84532,
          verifyingContract: pinned.asset,
        },
        types: {},
        primaryType: "TransferWithAuthorization",
        message: {
          to: "0x0000000000000000000000000000000000000001",
          value: pinned.amount,
        },
      }),
    ).toThrow(/payTo|to/);
  });

  it("future real signer remains unwired", async () => {
    const s = createUnwiredFutureRealSignerAdapter(
      "0x2222222222222222222222222222222222222222",
    );
    await expect(
      s.signTypedData({
        domain: {},
        types: {},
        primaryType: "TransferWithAuthorization",
        message: {},
      }),
    ).rejects.toThrow(/unwired|disabled/i);
  });
});

describe("D9.2-C C3 attempt ledger + controlled transport", () => {
  it("reserves atomically and rejects duplicate / open binding", () => {
    const dir = mkdtempSync(join(tmpdir(), "d92c-ledger-"));
    const path = join(dir, "ledger.json");
    resetAttemptLedgerForTests(path);
    const ledger = openAttemptLedger(path);
    const a = ledger.reserve({
      attemptId: "a1",
      approvalFingerprint: "d92c-test-approval-fp",
      providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
      method: "GET",
      endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      network: pinned.network,
      asset: pinned.asset,
      amountAtomic: pinned.amount,
      payTo: pinned.payTo,
    });
    expect(a.status).toBe("reserved");
    expect(() =>
      ledger.reserve({
        attemptId: "a1",
        approvalFingerprint: "d92c-test-approval-fp",
        providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
        method: "GET",
        endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
        network: pinned.network,
        asset: pinned.asset,
        amountAtomic: pinned.amount,
        payTo: pinned.payTo,
      }),
    ).toThrow(/APPROVAL_LOCK_HELD|already exists|BINDING/);
    expect(() =>
      ledger.reserve({
        attemptId: "a2",
        approvalFingerprint: "d92c-test-approval-fp",
        providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
        method: "GET",
        endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
        network: pinned.network,
        asset: pinned.asset,
        amountAtomic: pinned.amount,
        payTo: pinned.payTo,
      }),
    ).toThrow(/APPROVAL_LOCK_HELD|BINDING_ALREADY_OPEN|already has reserved/);
    ledger.complete("a1");
    expect(ledger.list()[0]!.status).toBe("completed");
  });

  it("binding keys are stable", () => {
    const k1 = bindingKeyFor({
      approvalFingerprint: "fp-stable",
      providerKey: "p",
      method: "GET",
      endpointUrl: "https://example.test",
      network: "eip155:84532",
      asset: pinned.asset,
      amountAtomic: "1000",
      payTo: pinned.payTo,
    });
    const k2 = bindingKeyFor({
      approvalFingerprint: "fp-stable",
      providerKey: "p",
      method: "GET",
      endpointUrl: "https://example.test",
      network: "eip155:84532",
      asset: pinned.asset.toLowerCase(),
      amountAtomic: "1000",
      payTo: pinned.payTo.toLowerCase(),
    });
    expect(k1).toBe(k2);
  });

  it("live paid transport stays closed; mock path requires reserved attempt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d92c-transport-"));
    const path = join(dir, "ledger.json");
    const ledger = openAttemptLedger(path);
    const record = ledger.reserve({
      attemptId: "t1",
      approvalFingerprint: "d92c-transport-fp",
      providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
      method: "GET",
      endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      network: pinned.network,
      asset: pinned.asset,
      amountAtomic: pinned.amount,
      payTo: pinned.payTo,
    });
    const binding = {
      method: "GET",
      url: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      body: null,
      timeoutMs: 1000,
      attemptId: "t1",
      authorizationFingerprint: "test",
      paymentHeaderName: "PAYMENT-SIGNATURE" as const,
    };
    const transport = createControlledPaidTransport({ ledger, allowedBinding: binding });
    expect(transport.livePaidEnabled).toBe(false);
    await expect(
      transport.submitLivePaid({
        record,
        binding,
        paymentSignatureHeader: "sig",
      }),
    ).rejects.toThrow(/disabled|closed|GATE|Real fetch|NO_LIVE/i);
    const result = transport.submitMockPaid({
      record,
      binding,
      paymentSignatureHeader: "mock-header-value",
      responseFixture: {
        status: 200,
        headers: {},
        body: { demo: true },
        networkIssued: false,
        synthetic: true,
      },
    });
    expect(result.networkIssued).toBe(false);
  });
});

describe("D9.2-C C4 settlement + jambo response", () => {
  it("settlement fixture verifier does not claim AgentHire settlement", () => {
    const ok = verifySettlementFixture(
      {
        network: "eip155:84532",
        txHash:
          "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        status: "success",
        transfer: {
          asset: pinned.asset,
          from: "0x1111111111111111111111111111111111111111",
          to: pinned.payTo,
          amountAtomic: "1000",
        },
      },
      {
        network: "eip155:84532",
        asset: pinned.asset,
        payTo: pinned.payTo,
        amountAtomic: "1000",
      },
    );
    expect(ok.verified).toBe(true);
    expect(ok.settlementClaimedByAgentHire).toBe(false);
  });

  it("validates jambo demo JSON object without proving settlement", () => {
    const v = validateJamboDemoResponse({
      httpStatus: 200,
      body: { demo: true },
    });
    expect(v.ok).toBe(true);
    expect(v.provesSettlement).toBe(false);
    expect(
      validateJamboDemoResponse({ httpStatus: 402, body: { demo: true } }).ok,
    ).toBe(false);
  });
});

describe("D9.2-C C5 draft proposal + dry-run", () => {
  it("draft proposal is unauthorized with payer pending", () => {
    const p = buildDraftJamboExecutionProposal();
    expect(p.label).toContain("NOT AUTHORIZED");
    expect(p.label).toContain("OPTION B INACTIVE");
    expect(p.authorized).toBe(false);
    expect(p.signingAuthorized).toBe(false);
    expect(p.livePaymentAuthorized).toBe(false);
    expect(p.optionBActive).toBe(false);
    expect(p.payer.status).toBe("PAYER_DESIGNATION_PENDING");
    expect(p.experimentalPermission.active).toBe(false);
    expect(p.risks.facilitator).toBe("FACILITATOR_UNVERIFIED");
  });

  it("dry-run assembles mock path without live payment", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d92c-dry-"));
    const result = await runJamboExecutionDryRun({
      envelope,
      ledgerPath: join(dir, "ledger.json"),
    });
    expect(result.experimentalAllowed).toBe(false);
    expect(result.proposalAuthorized).toBe(false);
    expect(result.settlementClaimed).toBe(false);
    expect(result.mockPayloadPrepared).toBe(true);
    expect(result.mockTransportSubmitted).toBe(true);
    expect(result.jamboResponseValidationOk).toBe(true);
  });
});
