/**
 * D14.1-B/C — Self-service paid orchestration joining D14.1-A unpaid quotes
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
 *   isolated-test ONLY — must never hit real payments.
 * - live: fresh-real provenance + activated acceptance → real EIP-1193 +
 *   submitLivePaid. Env alone is insufficient.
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
import {
  assertAcceptanceActiveForLive,
  type AcceptanceActivationRecord,
} from "./acceptance-activation.ts";
import type { ManualPaymentPolicy } from "./manual-payment-policy.ts";
import {
  assertAcceptanceArmedForLive,
  assertIsolatedTestNeverPaysLive,
  assertLiveManualPaymentArmed,
  isSelfServiceProductMode,
  assertPolicyDoesNotActivateAcceptance,
  policyAllowsAuthorizeUi,
  policyAllowsLiveNetworkPayment,
} from "./manual-payment-policy.ts";
import { createReadOnlyClient } from "../../config/rpc.ts";
import { parsePaymentResponseHeader } from "../x402-buyer/payment-response.ts";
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
  readonly livePayment: boolean;
  readonly liveGateOpen: boolean;
  readonly realAcceptanceActivated: boolean;
  readonly usedOfflineDemoShortcut: false;
  readonly usedProductionOrchestration: true;
  readonly sessionId: string;
  readonly attemptId: string;
  readonly typedDataFingerprint: string;
  readonly cryptoVerified: boolean;
  readonly paymentHeaderEncoded: boolean;
  readonly paidHttpStatus: number | null;
  readonly serviceOk: boolean;
  /** Paid Agent402 response body. Null when no paid response was received. */
  readonly serviceBody: unknown;
  readonly settlementVerified: boolean;
  readonly settlement: SettlementVerificationResult | null;
  readonly txHash: `0x${string}` | null;
  readonly explorerUrl: string | null;
  readonly authorizationId: string;
  readonly notes: readonly string[];
};

export type SelfServiceLivePrepResult = {
  readonly ok: true;
  readonly sessionId: string;
  readonly attemptId: string;
  readonly typedData: TypedDataSignRequest;
  readonly typedDataFingerprint: string;
  readonly hireId: string;
  readonly payer: `0x${string}`;
  readonly authorizationId: string;
  readonly policyId: string;
  readonly expiresAt: string;
  readonly livePayment: true;
  readonly gateOpen: true;
};

type LiveHarness = {
  store: ReturnType<typeof createProcessLocalBrowserSigningSessionStore>;
  durableAuth: ReturnType<typeof openDurableAuthConsumptionStore>;
  ledger: ReturnType<typeof openAttemptLedger>;
  attempt: Awaited<ReturnType<typeof prepareBrowserX402Signing>>["attempt"];
  payer: `0x${string}`;
  sessionId: string;
  typedData: TypedDataSignRequest;
  typedDataFingerprint: string;
  hireId: string;
  authorization: PerHireManualAuthorization;
  context: SelfServiceUnpaidQuoteContext;
  envelope: PaymentRequiredEnvelope;
  policy: ManualPaymentPolicy;
  /** Present for engineering acceptance mode; null in product self-service. */
  activation: AcceptanceActivationRecord | null;
  /** policyId for evidence notes (activation.policyId or "self-service"). */
  policyId: string;
  evidenceDir: string;
  /** Shared acceptance durable limits (aggregate across hires). */
  limitsEvidenceDir: string;
  gate: LiveExecutionGate;
};

function liveHarnessMap(): Map<string, LiveHarness> {
  const g = globalThis as typeof globalThis & {
    __d141cLiveHarness?: Map<string, LiveHarness>;
  };
  if (!g.__d141cLiveHarness) g.__d141cLiveHarness = new Map();
  return g.__d141cLiveHarness;
}

export function resetSelfServiceLiveHarnessForTests(): void {
  liveHarnessMap().clear();
}

function defaultEvidenceDir(): string {
  return join(process.cwd(), "docs/day14/evidence/d141c/orchestration");
}

function defaultLiveEvidenceDir(): string {
  return join(process.cwd(), "docs/day14/evidence/d141c");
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
  assertIsolatedTestNeverPaysLive(input.policy);
  assertPolicyDoesNotActivateAcceptance(input.policy);
  if (input.policy.mode !== "isolated-test") {
    throw new Error(
      "controlled orchestration requires isolated-test policy (never live)",
    );
  }
  if (!policyAllowsAuthorizeUi(input.policy)) {
    throw new Error(
      "controlled orchestration requires isolated-test policy (Authorize UI)",
    );
  }
  if (policyAllowsLiveNetworkPayment(input.policy)) {
    throw new Error(
      "INVARIANT: isolated-test / controlled path must never enable live network payment",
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
    serviceBody: mockPaid.body,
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

function openAcceptanceLiveGate(reason: string): LiveExecutionGate {
  return {
    open: true,
    reason,
    optionBActive: false,
    realSigningAuthorized: true,
    livePaymentAuthorized: true,
  };
}

/**
 * Prepare live self-service signing under activated acceptance.
 * Does not sign; PO must approve eth_signTypedData_v4 in the browser.
 * Isolated-test must never reach this path.
 */
export async function prepareSelfServiceLiveSigning(input: {
  readonly hireId: string;
  readonly payer: `0x${string}`;
  readonly context: SelfServiceUnpaidQuoteContext;
  readonly envelope: PaymentRequiredEnvelope;
  readonly policy: ManualPaymentPolicy;
  readonly authorization: PerHireManualAuthorization;
  /** Per-hire evidence (prep/ledger/settlement artifacts). */
  readonly evidenceDir?: string;
  /**
   * Shared acceptance durable limits dir (aggregate budget across hires).
   * Defaults to docs/day14/evidence/d141c/durable — must NOT be per-hire.
   */
  readonly limitsEvidenceDir?: string;
}): Promise<SelfServiceLivePrepResult> {
  assertIsolatedTestNeverPaysLive(input.policy);
  if (input.policy.mode === "isolated-test") {
    throw new Error(
      "INVARIANT: isolated-test must never enter live self-service signing",
    );
  }
  assertLiveManualPaymentArmed(input.policy);
  assertEligibleForLiveExecution(input.context.provenance);
  if (input.context.provenance !== "fresh-real") {
    throw new Error("live signing requires fresh-real provenance");
  }

  const selfService = isSelfServiceProductMode(input.policy);
  let activation: AcceptanceActivationRecord | null = null;
  let activationPolicyId = "self-service";
  if (!selfService) {
    const activationDir = join(defaultLiveEvidenceDir(), "durable");
    activation = assertAcceptanceActiveForLive({
      payer: input.payer,
      evidenceDir: activationDir,
    });
    const policyActivation = input.policy.acceptanceActivation;
    if (
      policyActivation &&
      policyActivation.policyId !== activation.policyId
    ) {
      throw new Error(
        "acceptance policyId mismatch between policy and durable store",
      );
    }
    if (!isAddressEqual(activation.boundPayer, getAddress(input.payer))) {
      throw new Error("payer ≠ acceptance bound payer");
    }
    activationPolicyId = activation.policyId;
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
  if (!auth.liveNetworkPayment || !auth.opensLiveGate) {
    throw new Error("per-hire auth is not live-armed");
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
  const evidenceDir = input.evidenceDir ?? defaultLiveEvidenceDir();
  const limitsEvidenceDir =
    input.limitsEvidenceDir ??
    (selfService
      ? join(process.cwd(), "docs/day18/evidence/d185b3/durable/self-service")
      : join(defaultLiveEvidenceDir(), "durable"));
  mkdirSync(evidenceDir, { recursive: true });
  mkdirSync(limitsEvidenceDir, { recursive: true });

  const scope = createAgent402MainnetExperimentScope({
    expectedPayer: payer,
    approvedRequestBody: DEMO_JSON_VALIDATION_INPUT,
  });
  const selection = selectCompatibleOfferForScope({
    envelope: input.envelope,
    scope,
  });
  if (selection.pinned.amount !== input.policy.constraints.perHireMaxAtomic) {
    throw new Error(
      `pinned amount ${selection.pinned.amount} ≠ policy ${input.policy.constraints.perHireMaxAtomic}`,
    );
  }
  if (
    getAddress(selection.pinned.wireAsset) !== input.policy.constraints.asset ||
    getAddress(selection.pinned.wirePayTo) !==
      input.policy.constraints.recipient
  ) {
    throw new Error("pinned asset/recipient outside operational constraints");
  }

  // Aggregate + per-hire counters: acceptance durable dir OR self-service product dir.
  reserveHireScopedSigning({
    evidenceDir: limitsEvidenceDir,
    hireId: input.hireId,
  });

  const ledger = openAttemptLedger(join(evidenceDir, "attempt-ledger.json"));
  const durableAuth = openDurableAuthConsumptionStore(
    join(evidenceDir, "durable-auth.json"),
  );
  const sessionStore = createProcessLocalBrowserSigningSessionStore();
  const gate = openAcceptanceLiveGate(
    selfService
      ? `self-service product live signing payer=${payer}`
      : `D14.1-C acceptance ${activationPolicyId} live signing`,
  );

  const prepared = await prepareBrowserX402Signing({
    envelope: input.envelope,
    pinnedOffer: selection.pinned,
    payer,
    approvalFingerprint: input.context.approvalFingerprint,
    hireId: input.hireId,
    ledger,
    sessionStore,
    durableAuthStore: durableAuth,
    gate,
    liveExecution: true,
    experimentScope: scope,
  });

  const harness: LiveHarness = {
    store: sessionStore,
    durableAuth,
    ledger,
    attempt: prepared.attempt,
    payer,
    sessionId: prepared.session.sessionId,
    typedData: prepared.typedData as TypedDataSignRequest,
    typedDataFingerprint: prepared.typedDataFingerprint,
    hireId: input.hireId,
    authorization: auth,
    context: input.context,
    envelope: input.envelope,
    policy: input.policy,
    activation,
    policyId: activationPolicyId,
    evidenceDir,
    limitsEvidenceDir,
    gate,
  };
  liveHarnessMap().set(prepared.session.sessionId, harness);

  writeEvidence(evidenceDir, `live-prep-${input.hireId}.json`, {
    sessionId: prepared.session.sessionId,
    attemptId: prepared.attempt.attemptId,
    hireId: input.hireId,
    payer,
    policyId: activationPolicyId,
    typedDataFingerprint: prepared.typedDataFingerprint,
    provenance: input.context.provenance,
    livePayment: true,
    note: "Prepared for PO wallet signature — agent must not Authorize",
  });

  return {
    ok: true,
    sessionId: prepared.session.sessionId,
    attemptId: prepared.attempt.attemptId,
    typedData: prepared.typedData as TypedDataSignRequest,
    typedDataFingerprint: prepared.typedDataFingerprint,
    hireId: input.hireId,
    payer,
    authorizationId: auth.authorizationId,
    policyId: activationPolicyId,
    expiresAt:
      prepared.session.validBefore ??
      activation?.expiresAtIso ??
      new Date(Date.now() + 120_000).toISOString(),
    livePayment: true,
    gateOpen: true,
  };
}

/**
 * Complete live self-service after PO wallet signature: verify → one live
 * paid POST → settlement verify. Uncertain settlement does not auto-retry.
 */
export async function completeSelfServiceLiveSigning(input: {
  readonly sessionId: string;
  readonly signature: `0x${string}`;
}): Promise<SelfServicePaidOrchestrationResult> {
  const harness = liveHarnessMap().get(input.sessionId);
  if (!harness) {
    throw new Error("no live self-service signing harness for session");
  }
  assertIsolatedTestNeverPaysLive(harness.policy);
  assertLiveManualPaymentArmed(harness.policy);
  if (!isSelfServiceProductMode(harness.policy)) {
    assertAcceptanceActiveForLive({
      payer: harness.payer,
      evidenceDir: join(defaultLiveEvidenceDir(), "durable"),
    });
  }

  const fail = async (
    notes: string[],
    partial?: Partial<SelfServicePaidOrchestrationResult>,
  ): Promise<SelfServicePaidOrchestrationResult> => {
    liveHarnessMap().delete(input.sessionId);
    const result: SelfServicePaidOrchestrationResult = {
      mode: SELF_SERVICE_PAID_ORCHESTRATION_MODE,
      kind: "live",
      ok: false,
      hireId: harness.hireId,
      provenance: harness.context.provenance,
      livePayment: true,
      liveGateOpen: false,
      realAcceptanceActivated: true,
      usedOfflineDemoShortcut: false,
      usedProductionOrchestration: true,
      sessionId: harness.sessionId,
      attemptId: harness.attempt.attemptId,
      typedDataFingerprint: harness.typedDataFingerprint,
      cryptoVerified: false,
      paymentHeaderEncoded: false,
      paidHttpStatus: null,
      serviceOk: false,
      serviceBody: null,
      settlementVerified: false,
      settlement: null,
      txHash: null,
      explorerUrl: null,
      authorizationId: harness.authorization.authorizationId,
      notes,
      ...partial,
    };
    writeEvidence(
      harness.evidenceDir,
      `live-orchestration-${harness.hireId}.json`,
      result,
    );
    return result;
  };

  let completed;
  try {
    completed = await completeBrowserX402Signing({
      sessionId: input.sessionId,
      signature: input.signature,
      sessionStore: harness.store,
      durableAuthStore: harness.durableAuth,
      signatureVerification: "eip712-crypto",
    });
  } catch (err) {
    return fail([
      `signature verify failed: ${err instanceof Error ? err.message : String(err)}`,
    ]);
  }

  if (
    completed.recoveredAddress != null &&
    !isAddressEqual(completed.recoveredAddress, harness.payer)
  ) {
    return fail([
      `recovered signer ${completed.recoveredAddress} ≠ expected payer ${harness.payer}`,
    ]);
  }

  try {
    reserveHireScopedPaid({
      evidenceDir: harness.limitsEvidenceDir,
      hireId: harness.hireId,
      amountAtomic: harness.context.amountAtomic,
      constraints: harness.policy.constraints,
    });
  } catch (err) {
    return fail([
      `paid reservation refused: ${err instanceof Error ? err.message : String(err)}`,
    ]);
  }

  const binding: MockPaidRequestBinding = {
    method: harness.attempt.method,
    url: harness.attempt.endpointUrl,
    body: DEMO_JSON_VALIDATION_INPUT,
    timeoutMs: 30_000,
    attemptId: harness.attempt.attemptId,
    authorizationFingerprint: harness.context.approvalFingerprint,
    paymentHeaderName: "PAYMENT-SIGNATURE",
  };

  const transport = createControlledPaidTransport({
    ledger: harness.ledger,
    allowedBinding: binding,
    gate: harness.gate,
  });

  let paid;
  try {
    paid = await transport.submitLivePaid({
      record: harness.attempt,
      binding,
      paymentSignatureHeader: completed.paymentSignatureHeader,
    });
    harness.ledger.complete(
      harness.attempt.attemptId,
      "d141c-live-self-service-transport",
    );
  } catch (err) {
    try {
      harness.ledger.fail(
        harness.attempt.attemptId,
        "live paid failed",
      );
    } catch {
      /* ignore */
    }
    markHireScopedPaidUncertain({
      evidenceDir: harness.limitsEvidenceDir,
      hireId: harness.hireId,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail([
      `live paid failed: ${err instanceof Error ? err.message : String(err)}`,
    ]);
  }

  const redactedHeaders = { ...paid.headers };
  delete redactedHeaders["PAYMENT-SIGNATURE"];
  delete redactedHeaders["payment-signature"];
  writeEvidence(harness.evidenceDir, `live-paid-${harness.hireId}.json`, {
    status: paid.status,
    headers: redactedHeaders,
    body: paid.body,
    networkIssued: paid.networkIssued,
    attemptId: paid.attemptId,
  });

  const service = dispatchServiceResponse({
    adapterId: JSON_VALIDATION_ADAPTER_ID,
    httpStatus: paid.status,
    body: paid.body,
  });

  const parsed = parsePaymentResponseHeader((name) => {
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(paid.headers)) {
      if (k.toLowerCase() === lower) return v;
    }
    return null;
  });
  const txHash =
    parsed.settle?.transaction &&
    /^0x[0-9a-fA-F]{64}$/.test(parsed.settle.transaction)
      ? (parsed.settle.transaction as `0x${string}`)
      : null;

  if (!txHash) {
    markHireScopedPaidUncertain({
      evidenceDir: harness.limitsEvidenceDir,
      hireId: harness.hireId,
      error: "missing settlement tx hash — uncertain; no auto-retry",
    });
    return fail(
      ["uncertain settlement — missing tx hash; reconcile manually; no auto-retry"],
      {
        cryptoVerified: completed.cryptoVerified,
        paymentHeaderEncoded: Boolean(completed.paymentSignatureHeader),
        paidHttpStatus: paid.status,
        serviceOk:
          service.kind === "service_ok" ||
          service.kind === "service_business_negative",
        serviceBody: paid.body,
      },
    );
  }

  const asset = getAddress(completed.wireAsset) as `0x${string}`;
  const payTo = getAddress(completed.wirePayTo) as `0x${string}`;
  let settlement: SettlementVerificationResult;
  try {
    const client = createReadOnlyClient(8453);
    settlement = await verifySettlementLiveReadonly({
      client,
      txHash,
      expected: {
        network: "eip155:8453",
        asset,
        payTo,
        amountAtomic: harness.context.amountAtomic,
        payer: harness.payer,
        attemptId: harness.attempt.attemptId,
      },
    });
  } catch (err) {
    markHireScopedPaidUncertain({
      evidenceDir: harness.limitsEvidenceDir,
      hireId: harness.hireId,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail(
      [
        `settlement verify failed/uncertain: ${err instanceof Error ? err.message : String(err)}`,
      ],
      {
        cryptoVerified: completed.cryptoVerified,
        paymentHeaderEncoded: Boolean(completed.paymentSignatureHeader),
        paidHttpStatus: paid.status,
        txHash,
        explorerUrl: `https://basescan.org/tx/${txHash}`,
        serviceBody: paid.body,
      },
    );
  }

  const serviceOk =
    service.kind === "service_ok" ||
    service.kind === "service_business_negative";
  const ok =
    completed.cryptoVerified &&
    serviceOk &&
    settlement.verified === true &&
    paid.networkIssued === true;

  if (ok) {
    markHireScopedPaidCompleted({
      evidenceDir: harness.limitsEvidenceDir,
      hireId: harness.hireId,
    });
    consumePerHireManualAuthorization(
      harness.hireId,
      join(harness.evidenceDir, "auth"),
    );
    markSelfServiceUnpaidQuoteConsumed(harness.hireId);
  } else {
    markHireScopedPaidUncertain({
      evidenceDir: harness.limitsEvidenceDir,
      hireId: harness.hireId,
      error: "live orchestration incomplete / uncertain",
    });
  }

  liveHarnessMap().delete(input.sessionId);

  const result: SelfServicePaidOrchestrationResult = {
    mode: SELF_SERVICE_PAID_ORCHESTRATION_MODE,
    kind: "live",
    ok,
    hireId: harness.hireId,
    provenance: harness.context.provenance,
    livePayment: true,
    liveGateOpen: false,
    realAcceptanceActivated: true,
    usedOfflineDemoShortcut: false,
    usedProductionOrchestration: true,
    sessionId: harness.sessionId,
    attemptId: harness.attempt.attemptId,
    typedDataFingerprint: harness.typedDataFingerprint,
    cryptoVerified: completed.cryptoVerified,
    paymentHeaderEncoded: Boolean(completed.paymentSignatureHeader),
    paidHttpStatus: paid.status,
    serviceOk,
    serviceBody: paid.body,
    settlementVerified: settlement.verified === true,
    settlement,
    txHash,
    explorerUrl: `https://basescan.org/tx/${txHash}`,
    authorizationId: harness.authorization.authorizationId,
    notes: [
      harness.activation
        ? "Live self-service orchestration under activated D14.1-C acceptance"
        : "Live self-service product orchestration (dynamic payer; no bound-payer window)",
      `policyId=${harness.policyId}`,
      `provenance=${harness.context.provenance}`,
      ok ? "settlement verified" : "incomplete / uncertain — no auto-retry",
    ],
  };
  writeEvidence(
    harness.evidenceDir,
    `live-orchestration-${harness.hireId}.json`,
    result,
  );
  writeEvidence(harness.evidenceDir, `settlement-${harness.hireId}.json`, settlement);
  return result;
}

/**
 * Guard used by tests / callers that attempt live without prep.
 * Refuses unless acceptance is armed; isolated-test always refused.
 */
export async function runLiveSelfServiceOrchestration(input: {
  readonly hireId: string;
  readonly provenance: QuoteProvenance;
  readonly policy: ManualPaymentPolicy;
}): Promise<never> {
  // Provenance first so simulated/historical keep QuoteProvenanceError.
  assertEligibleForLiveExecution(input.provenance);
  assertIsolatedTestNeverPaysLive(input.policy);
  if (input.policy.mode === "isolated-test") {
    throw new Error(
      "INVARIANT: isolated-test must never execute live self-service orchestration",
    );
  }
  if (!policyAllowsLiveNetworkPayment(input.policy)) {
    throw new Error(
      "live self-service orchestration refused — acceptance not activated",
    );
  }
  throw new Error(
    "use prepareSelfServiceLiveSigning + completeSelfServiceLiveSigning (PO EIP-1193)",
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
