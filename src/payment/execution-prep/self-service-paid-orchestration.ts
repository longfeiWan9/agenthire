/**
 * D14.1-B — Self-service paid orchestration joining D14.1-A unpaid quotes
 * with the validated Agent402 / x402 buyer path.
 *
 * Reuses existing prepareBrowserX402Signing / completeBrowserX402Signing /
 * controlled paid transport / durable auth / settlement verifier.
 * Does NOT revive Day 13 experiment UX as the ordinary product path.
 * Does NOT fork a new buyer.
 *
 * Modes:
 * - controlled-double: production orchestration with wallet/provider/
 *   facilitator/chain doubles (offline validation). Not the offline demo shortcut.
 * - live: only with fresh-real provenance + activated acceptance (FORBIDDEN in B).
 *
 * GATE_CLOSED / NO_LIVE_SIGNING / NO_LIVE_PAYMENT / ACCEPTANCE_NOT_ACTIVATED
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  isAddressEqual,
  parseAbiItem,
  type Hex,
  type Log,
} from "viem";
import {
  DEMO_JSON_VALIDATION_INPUT,
  JSON_VALIDATION_ADAPTER_ID,
} from "../../adapters/agent402-json-validation.ts";
import type {
  MockPaidRequestBinding,
  MockTransportResult,
  PaymentRequiredEnvelope,
} from "../x402-buyer/types.ts";
import { openAttemptLedger } from "./attempt-ledger.ts";
import {
  completeBrowserX402Signing,
  prepareBrowserX402Signing,
} from "./browser-x402-bridge.ts";
import { createProcessLocalBrowserSigningSessionStore } from "./browser-signing-session.ts";
import { createControlledPaidTransport } from "./controlled-paid-transport.ts";
import { openDurableAuthConsumptionStore } from "./durable-auth-consumption.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  type LiveExecutionGate,
} from "./execution-gate.ts";
import { createAgent402MainnetExperimentScope } from "./experiment-scope.ts";
import {
  markHireScopedPaidCompleted,
  markHireScopedPaidUncertain,
  reserveHireScopedPaid,
  reserveHireScopedSigning,
} from "./hire-scoped-durable-limits.ts";
import {
  createIsolatedTestSigner,
  type IsolatedTestSigner,
} from "./isolated-test-signer.ts";
import type { ManualPaymentPolicy } from "./manual-payment-policy.ts";
import {
  assertPolicyDoesNotActivateAcceptance,
  policyAllowsAuthorizeUi,
  policyAllowsLiveNetworkPayment,
} from "./manual-payment-policy.ts";
import {
  assertPerHireAuthUsable,
  consumePerHireManualAuthorization,
  type PerHireManualAuthorization,
} from "./per-hire-manual-authorization.ts";
import {
  assertEligibleForLiveExecution,
  type QuoteProvenance,
} from "./quote-provenance.ts";
import { selectCompatibleOfferForScope } from "./select-compatible-offer.ts";
import {
  classifyLayeredExecution,
  dispatchServiceResponse,
} from "./service-response-dispatch.ts";
import type { SelfServiceUnpaidQuoteContext } from "./self-service-unpaid-quote.ts";
import { markSelfServiceUnpaidQuoteConsumed } from "./self-service-unpaid-quote.ts";
import {
  verifySettlementLiveReadonly,
  type ReadOnlyReceiptClient,
  type SettlementVerificationResult,
} from "./settlement-verifier.ts";
import type { TypedDataSignRequest } from "./guarded-signer-adapter.ts";

export const SELF_SERVICE_PAID_ORCHESTRATION_MODE =
  "D14.1B_SELF_SERVICE_PAID_ORCHESTRATION / PRODUCT_POLICY / PER_HIRE_AUTH / GATE_CLOSED" as const;

export type OrchestrationKind = "controlled-double" | "live";

export type SelfServicePaidOrchestrationResult = {
  readonly mode: typeof SELF_SERVICE_PAID_ORCHESTRATION_MODE;
  readonly kind: OrchestrationKind;
  readonly ok: boolean;
  readonly hireId: string;
  readonly provenance: QuoteProvenance;
  readonly livePayment: false;
  readonly liveGateOpen: false;
  readonly realAcceptanceActivated: false;
  readonly usedOfflineDemoShortcut: false;
  readonly usedProductionOrchestration: true;
  readonly sessionId: string;
  readonly attemptId: string;
  readonly typedDataFingerprint: string;
  readonly cryptoVerified: boolean;
  readonly paymentHeaderEncoded: boolean;
  readonly paidHttpStatus: number | null;
  readonly serviceOk: boolean;
  readonly settlementVerified: boolean;
  readonly settlement: SettlementVerificationResult | null;
  readonly txHash: `0x${string}` | null;
  readonly explorerUrl: string | null;
  readonly authorizationId: string;
  readonly notes: readonly string[];
};

function defaultEvidenceDir(): string {
  return join(process.cwd(), "docs/day14/evidence/d141b/orchestration");
}

function writeEvidence(dir: string, name: string, value: unknown): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `${JSON.stringify(value, null, 2)}\n`);
}

function fingerprint(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function createInjectedSettlementClient(input: {
  readonly chainId: number;
  readonly asset: `0x${string}`;
  readonly from: `0x${string}`;
  readonly to: `0x${string}`;
  readonly amountAtomic: string;
  readonly txHash: `0x${string}`;
}): ReadOnlyReceiptClient {
  const transferTopic = encodeEventTopics({
    abi: [
      parseAbiItem(
        "event Transfer(address indexed from, address indexed to, uint256 value)",
      ),
    ],
  })[0]!;
  const log: Log = {
    address: input.asset,
    topics: [
      transferTopic as Hex,
      `0x${input.from.slice(2).padStart(64, "0")}` as Hex,
      `0x${input.to.slice(2).padStart(64, "0")}` as Hex,
    ],
    data: encodeAbiParameters(
      [{ type: "uint256" }],
      [BigInt(input.amountAtomic)],
    ),
    blockHash: ("0x" + "11".repeat(32)) as Hex,
    blockNumber: 1n,
    logIndex: 0,
    transactionHash: input.txHash,
    transactionIndex: 0,
    removed: false,
  };
  return {
    async getChainId() {
      return input.chainId;
    },
    async getTransactionReceipt() {
      return { status: "success", logs: [log] };
    },
  };
}

export type RunControlledSelfServiceOrchestrationInput = {
  readonly hireId: string;
  readonly payer: `0x${string}`;
  readonly context: SelfServiceUnpaidQuoteContext;
  readonly envelope: PaymentRequiredEnvelope;
  readonly policy: ManualPaymentPolicy;
  readonly authorization: PerHireManualAuthorization;
  readonly evidenceDir?: string;
  readonly serviceBody?: unknown;
  readonly paidHttpStatus?: number;
  readonly settlementClient?: ReadOnlyReceiptClient;
  readonly settlementTxHash?: `0x${string}`;
  /**
   * Wallet double. Must match `payer` (and per-hire auth payer).
   * Defaults to a fresh isolated test signer — caller must align payer/auth.
   */
  readonly signer?: IsolatedTestSigner;
  /** Browser EIP-1193 sign callback (alternative to isolated signer). */
  readonly signTypedData?: (
    typedData: TypedDataSignRequest,
  ) => Promise<`0x${string}`>;
};

/**
 * Controlled-double path: exercises production orchestration
 * (prep → sign → durable consume → controlled paid transport →
 * service dispatch → settlement verify) without live Mainnet payment and
 * without the offline "Complete demo hire" shortcut.
 *
 * Simulated/historical provenance cannot authorize live execution; this path
 * is explicitly non-live (`livePayment: false`).
 */
export async function runControlledSelfServiceOrchestration(
  input: RunControlledSelfServiceOrchestrationInput,
): Promise<SelfServicePaidOrchestrationResult> {
  assertPolicyDoesNotActivateAcceptance(input.policy);
  if (!policyAllowsAuthorizeUi(input.policy)) {
    throw new Error(
      "controlled orchestration requires isolated-test policy (Authorize UI)",
    );
  }
  if (policyAllowsLiveNetworkPayment(input.policy)) {
    throw new Error(
      "D14.1-B refuses live network payment even when policy claims otherwise",
    );
  }

  // Prove simulated/historical cannot become live.
  if (
    input.context.provenance === "simulated" ||
    input.context.provenance === "historical"
  ) {
    let refused = false;
    try {
      assertEligibleForLiveExecution(input.context.provenance);
    } catch {
      refused = true;
    }
    if (!refused) {
      throw new Error(
        "provenance enforcement failed — simulated/historical must refuse live",
      );
    }
  }

  const auth = assertPerHireAuthUsable({
    hireId: input.hireId,
    quoteFingerprint: input.context.quoteFingerprint,
    approvalFingerprint: input.context.approvalFingerprint,
    payer: input.payer,
  });
  if (auth.authorizationId !== input.authorization.authorizationId) {
    throw new Error("authorization id mismatch");
  }
  if (
    !isAddressEqual(auth.payer, getAddress(input.payer)) ||
    !isAddressEqual(
      auth.payer,
      getAddress(input.context.connectedPayerRequired),
    )
  ) {
    throw new Error("payer binding mismatch");
  }

  const payer = getAddress(input.payer) as `0x${string}`;
  const signer = input.signer ?? null;
  if (signer && !isAddressEqual(signer.address, payer)) {
    throw new Error(
      `wallet double ${signer.address} ≠ payer ${payer} — align quote/auth/signer`,
    );
  }
  if (!signer && !input.signTypedData) {
    throw new Error(
      "controlled orchestration requires signer or signTypedData wallet double",
    );
  }

  const evidenceDir = input.evidenceDir ?? defaultEvidenceDir();
  mkdirSync(evidenceDir, { recursive: true });

  const scope = createAgent402MainnetExperimentScope({
    expectedPayer: payer,
    approvedRequestBody: DEMO_JSON_VALIDATION_INPUT,
  });
  const selection = selectCompatibleOfferForScope({
    envelope: input.envelope,
    scope,
  });

  reserveHireScopedSigning({ evidenceDir, hireId: input.hireId });

  const ledger = openAttemptLedger(join(evidenceDir, "attempt-ledger.json"));
  const durableAuth = openDurableAuthConsumptionStore(
    join(evidenceDir, "durable-auth.json"),
  );
  const sessionStore = createProcessLocalBrowserSigningSessionStore();
  const closedGate: LiveExecutionGate = CLOSED_LIVE_EXECUTION_GATE;

  const prepared = await prepareBrowserX402Signing({
    envelope: input.envelope,
    pinnedOffer: selection.pinned,
    payer,
    approvalFingerprint: input.context.approvalFingerprint,
    hireId: input.hireId,
    ledger,
    sessionStore,
    durableAuthStore: durableAuth,
    gate: closedGate,
    liveExecution: false,
    experimentScope: scope,
  });

  const signature = signer
    ? await signer.signTypedData(prepared.typedData as TypedDataSignRequest)
    : await input.signTypedData!(prepared.typedData as TypedDataSignRequest);

  // Durable paid reservation BEFORE outbound paid (concurrency-safe).
  reserveHireScopedPaid({
    evidenceDir,
    hireId: input.hireId,
    amountAtomic: input.context.amountAtomic,
    constraints: input.policy.constraints,
  });

  const completed = await completeBrowserX402Signing({
    sessionId: prepared.session.sessionId,
    signature,
    sessionStore,
    durableAuthStore: durableAuth,
    signatureVerification: "eip712-crypto",
  });

  const binding: MockPaidRequestBinding = {
    method: prepared.attempt.method,
    url: prepared.attempt.endpointUrl,
    body: DEMO_JSON_VALIDATION_INPUT,
    timeoutMs: 10_000,
    attemptId: prepared.attempt.attemptId,
    authorizationFingerprint: input.context.approvalFingerprint,
    paymentHeaderName: "PAYMENT-SIGNATURE",
  };

  // Facilitator / provider double — mock branch of production controlled transport.
  const transport = createControlledPaidTransport({
    ledger,
    allowedBinding: binding,
    gate: closedGate,
  });

  const paidHttpStatus = input.paidHttpStatus ?? 200;
  const serviceBody = input.serviceBody ?? { valid: true, errors: [] };
  const responseFixture: MockTransportResult = {
    status: paidHttpStatus,
    headers: {
      "payment-response": Buffer.from(
        JSON.stringify({
          success: true,
          transaction:
            input.settlementTxHash ?? (`0x${"ab".repeat(32)}` as const),
          network: "eip155:8453",
        }),
        "utf8",
      ).toString("base64"),
    },
    body: serviceBody,
    networkIssued: false,
    synthetic: true,
  };

  const mockPaid = transport.submitMockPaid({
    record: prepared.attempt,
    binding,
    paymentSignatureHeader: completed.paymentSignatureHeader,
    responseFixture,
  });
  ledger.complete(prepared.attempt.attemptId, "d141b-controlled-double-transport");

  const service = dispatchServiceResponse({
    adapterId: scope.adapterId || JSON_VALIDATION_ADAPTER_ID,
    httpStatus: mockPaid.status,
    body: mockPaid.body,
  });

  const asset = getAddress(selection.pinned.wireAsset) as `0x${string}`;
  const payTo = getAddress(selection.pinned.wirePayTo) as `0x${string}`;
  const txHash =
    input.settlementTxHash ??
    (`0x${"cd".repeat(32)}` as `0x${string}`);

  // Chain double — injected read-only receipt client.
  const settlementClient =
    input.settlementClient ??
    createInjectedSettlementClient({
      chainId: 8453,
      asset,
      from: payer,
      to: payTo,
      amountAtomic: input.context.amountAtomic,
      txHash,
    });

  let settlement: SettlementVerificationResult;
  try {
    settlement = await verifySettlementLiveReadonly({
      client: settlementClient,
      txHash,
      expected: {
        network: "eip155:8453",
        asset,
        payTo,
        amountAtomic: input.context.amountAtomic,
        payer,
        attemptId: prepared.attempt.attemptId,
      },
    });
  } catch (err) {
    markHireScopedPaidUncertain({
      evidenceDir,
      hireId: input.hireId,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }

  const layered = classifyLayeredExecution({
    authorizationOk: true,
    paidHttpStatus: mockPaid.status,
    adapterId: scope.adapterId || JSON_VALIDATION_ADAPTER_ID,
    serviceBody: mockPaid.body,
    settlementVerified: settlement.verified,
    txHash,
    providerClaimedSettlement: true,
  });

  const serviceOk =
    service.kind === "service_ok" ||
    service.kind === "service_business_negative";
  const ok =
    completed.cryptoVerified && serviceOk && settlement.verified === true;

  if (ok) {
    markHireScopedPaidCompleted({ evidenceDir, hireId: input.hireId });
    consumePerHireManualAuthorization(input.hireId, evidenceDir);
    markSelfServiceUnpaidQuoteConsumed(input.hireId);
  } else {
    markHireScopedPaidUncertain({
      evidenceDir,
      hireId: input.hireId,
      error: layered.notes.join("; ") || "controlled orchestration uncertain",
    });
  }

  const result: SelfServicePaidOrchestrationResult = {
    mode: SELF_SERVICE_PAID_ORCHESTRATION_MODE,
    kind: "controlled-double",
    ok,
    hireId: input.hireId,
    provenance: input.context.provenance,
    livePayment: false,
    liveGateOpen: false,
    realAcceptanceActivated: false,
    usedOfflineDemoShortcut: false,
    usedProductionOrchestration: true,
    sessionId: prepared.session.sessionId,
    attemptId: prepared.attempt.attemptId,
    typedDataFingerprint: prepared.typedDataFingerprint,
    cryptoVerified: completed.cryptoVerified,
    paymentHeaderEncoded: Boolean(completed.paymentSignatureHeader),
    paidHttpStatus: mockPaid.status,
    serviceOk,
    settlementVerified: settlement.verified,
    settlement,
    txHash,
    explorerUrl: `https://basescan.org/tx/${txHash}`,
    authorizationId: auth.authorizationId,
    notes: [
      "Controlled-double production orchestration (not offline demo shortcut)",
      `provenance=${input.context.provenance} (not promoted to live)`,
      "live gate CLOSED; real acceptance NOT activated",
      ...layered.notes,
    ],
  };

  writeEvidence(evidenceDir, `orchestration-${input.hireId}.json`, {
    ...result,
    authorizationFingerprint: fingerprint(auth.authorizationId),
    steps: orchestrationStepsId(),
  });

  return result;
}

/**
 * Convenience: create isolated wallet double + run controlled orchestration
 * when payer already matches a provided signer, or build signer-aligned flow
 * helpers for tests.
 */
export function createControlledWalletDouble(): IsolatedTestSigner {
  return createIsolatedTestSigner();
}

/**
 * Live paid orchestration — hard-refused in D14.1-B.
 */
export async function runLiveSelfServiceOrchestration(_input: {
  readonly hireId: string;
  readonly provenance: QuoteProvenance;
  readonly policy: ManualPaymentPolicy;
}): Promise<never> {
  assertPolicyDoesNotActivateAcceptance(_input.policy);
  assertEligibleForLiveExecution(_input.provenance);
  if (!policyAllowsLiveNetworkPayment(_input.policy)) {
    throw new Error(
      "live self-service orchestration refused — acceptance not activated (D14.1-B)",
    );
  }
  throw new Error(
    "D14.1-B STOP: live self-service orchestration must not execute (NO_LIVE_PAYMENT)",
  );
}

export function assertCannotPromoteSimulatedToLive(input: {
  readonly provenance: QuoteProvenance;
  readonly attemptingLive: boolean;
}): void {
  if (
    input.attemptingLive &&
    (input.provenance === "simulated" || input.provenance === "historical")
  ) {
    assertEligibleForLiveExecution(input.provenance);
  }
}

export function orchestrationStepsId(): readonly string[] {
  return [
    "resolve_manual_payment_policy",
    "acquire_hire_scoped_unpaid_quote",
    "enforce_quote_provenance",
    "create_per_hire_manual_authorization",
    "reserve_hire_scoped_signing",
    "prepare_browser_x402_signing",
    "wallet_double_or_eip1193_sign",
    "reserve_hire_scoped_paid",
    "complete_browser_x402_signing",
    "controlled_paid_transport",
    "dispatch_service_response",
    "verify_settlement",
    "consume_per_hire_auth_and_quote",
  ] as const;
}
