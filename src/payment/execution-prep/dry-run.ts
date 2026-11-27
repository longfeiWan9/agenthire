/**
 * D9.2-C C5 — Offline dry-run assembly for Jambo smoke prep.
 *
 * Exercises mock signer + ledger + mock transport. Never live-pays.
 */

import { join } from "node:path";
import {
  pinExactEip3009Offer,
  prepareMockPaymentPayload,
  mergeGate,
  type PaymentRequiredEnvelope,
} from "../x402-buyer/index.ts";
import {
  openAttemptLedger,
  resetAttemptLedgerForTests,
  type AttemptLedger,
} from "./attempt-ledger.ts";
import { createControlledPaidTransport } from "./controlled-paid-transport.ts";
import {
  assertExperimentalInactiveForD92C,
  createInactiveJamboExperimentalPermission,
  evaluateExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
} from "./experimental-permission.ts";
import { buildDraftJamboExecutionProposal } from "./execution-proposal.ts";
import { createMockGuardedSignerAdapter } from "./guarded-signer-adapter.ts";
import { validateJamboDemoResponse } from "./jambo-response.ts";
import {
  inspectPaymentResponseWithoutClaim,
  verifySettlementFixture,
} from "./settlement-verifier.ts";

export type JamboDryRunResult = {
  readonly label: "DRY_RUN / NO SIGNING LIVE / NO PAYMENT";
  readonly experimentalAllowed: false;
  readonly proposalAuthorized: false;
  readonly payerStatus: "PAYER_DESIGNATION_PENDING" | "DESIGNATED_PUBLIC";
  readonly mockPayloadPrepared: boolean;
  readonly attemptReserved: boolean;
  readonly mockTransportSubmitted: boolean;
  readonly settlementClaimed: false;
  readonly jamboResponseValidationOk: boolean;
  readonly notes: readonly string[];
};

export async function runJamboExecutionDryRun(input: {
  readonly envelope: PaymentRequiredEnvelope;
  readonly ledgerPath?: string;
  readonly cwd?: string;
}): Promise<JamboDryRunResult> {
  const permission = createInactiveJamboExperimentalPermission();
  assertExperimentalInactiveForD92C(permission);
  const experimental = evaluateExperimentalPermission(permission);
  const proposal = buildDraftJamboExecutionProposal();

  const resourceUrl =
    typeof input.envelope.resource?.url === "string"
      ? input.envelope.resource.url
      : JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl;
  const pinned = pinExactEip3009Offer({
    offer: input.envelope.accepts[0]!,
    resourceUrl,
  });

  const prepared = await prepareMockPaymentPayload({
    envelope: input.envelope,
    pinnedOffer: pinned,
    gate: mergeGate({ mockPathArmed: true, sdkInstalled: true }),
  });

  // Ensure guarded adapter validates the same pin shape (offline).
  const adapter = createMockGuardedSignerAdapter({ pinned });
  void adapter;

  const ledgerPath =
    input.ledgerPath ??
    join(input.cwd ?? process.cwd(), ".agenthire", "d92c-dry-run-ledger.json");
  resetAttemptLedgerForTests(ledgerPath);
  const ledger: AttemptLedger = openAttemptLedger(ledgerPath);
  const record = ledger.reserve({
    attemptId: "d92c-dry-run-attempt-1",
    approvalFingerprint: "d92c-dry-run-approval-fingerprint",
    providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
    method: JAMBO_SEPOLIA_SMOKE_SCOPE.method,
    endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    network: pinned.network,
    asset: pinned.asset,
    amountAtomic: pinned.amount,
    payTo: pinned.payTo,
    notes: ["D9.2-C/D9.3-A dry-run only"],
  });

  const binding = {
    method: JAMBO_SEPOLIA_SMOKE_SCOPE.method,
    url: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    body: null,
    timeoutMs: 10_000,
    attemptId: record.attemptId,
    authorizationFingerprint: "d92c-dry-run",
    paymentHeaderName: "PAYMENT-SIGNATURE" as const,
  };
  const transport = createControlledPaidTransport({
    ledger,
    allowedBinding: binding,
  });
  const transportResult = transport.submitMockPaid({
    record,
    binding,
    paymentSignatureHeader: prepared.paymentSignatureHeader,
    responseFixture: {
      status: 200,
      headers: {},
      body: { demo: true, message: "synthetic jambo demo fixture" },
      networkIssued: false,
      synthetic: true,
    },
  });
  ledger.complete(record.attemptId, "mock paid submit recorded");

  const jambo = validateJamboDemoResponse({
    httpStatus: transportResult.status,
    body: transportResult.body,
  });
  const paymentResponse = inspectPaymentResponseWithoutClaim(
    transportResult.headers,
  );
  const settlement = verifySettlementFixture(
    {
      network: "eip155:84532",
      txHash:
        "0x1111111111111111111111111111111111111111111111111111111111111111",
      status: "not_found",
    },
    {
      network: "eip155:84532",
      asset: pinned.asset,
      payTo: pinned.payTo,
      amountAtomic: pinned.amount,
    },
  );

  return {
    label: "DRY_RUN / NO SIGNING LIVE / NO PAYMENT",
    experimentalAllowed: false,
    proposalAuthorized: false,
    payerStatus: proposal.payer.status,
    mockPayloadPrepared: prepared.settlementEligible === false,
    attemptReserved: true,
    mockTransportSubmitted: true,
    settlementClaimed: false,
    jamboResponseValidationOk: jambo.ok,
    notes: [
      `experimental.allowed=${experimental.allowed}`,
      `paymentResponse.present=${paymentResponse.present}`,
      `settlement.verified=${settlement.verified} (expected false on not_found fixture)`,
      "livePaidEnabled=false",
      "NO_EXCEPTION_ACTIVATION",
    ],
  };
}
