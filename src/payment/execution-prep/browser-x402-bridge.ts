/**
 * D12.2 / D12.2-B — Architecture A browser↔server x402 buyer bridge (offline).
 *
 * Resolves the async signing boundary against installed @x402 2.32 by holding
 * ONE ExactEvmScheme / x402Client.createPaymentPayload invocation open across
 * prep → browser signature → complete (deferred signer continuation).
 *
 * D12.2-B: server-side viem EIP-712 crypto verify (sentinel ≠ crypto verify),
 * durable file-backed one-shot consumption (restart-safe), guarded live buyer
 * compatibility kept inactive.
 *
 * Does NOT invent SDK APIs or fork ExactEvmScheme. Does NOT open the live gate.
 * INJECTED_OFFLINE_TRANSPORT_ONLY / NO_REAL_WALLET_SIGNING / NO_LIVE_PAYMENT /
 * CLOSED_LIVE_EXECUTION_GATE preserved.
 */

import { ExactEvmScheme } from "@x402/evm";
import { x402Client } from "@x402/core/client";
import { x402HTTPClient } from "@x402/core/http";
import { getAddress, isAddressEqual } from "viem";
import {
  assertAddressesEqual,
  assertSamePinnedOffer,
  createPinnedPaymentRequirementsSelector,
  pinExactEip3009Offer,
  toSdkPaymentRequirements,
} from "../x402-buyer/offer-pin.ts";
import { buildPinnedPaymentRequired } from "../x402-buyer/protocol-adapter.ts";
import { SYNTHETIC_EIP3009_SIGNATURE } from "../x402-buyer/mock-signer.ts";
import type {
  MockPaidRequestBinding,
  MockTransportResult,
  PaymentRequiredEnvelope,
  PinnedPaymentOffer,
} from "../x402-buyer/types.ts";
import {
  openAttemptLedger,
  resetAttemptLedgerForTests,
  type AttemptLedger,
  type AttemptRecord,
} from "./attempt-ledger.ts";
import {
  createControlledPaidTransport,
  type ControlledPaidTransport,
} from "./controlled-paid-transport.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  type LiveExecutionGate,
} from "./execution-gate.ts";
import { JAMBO_SEPOLIA_SMOKE_SCOPE } from "./experimental-permission.ts";
import {
  validateEip3009TypedDataForPin,
  type TypedDataSignRequest,
} from "./guarded-signer-adapter.ts";
import {
  verifySettlementFixture,
  type SettlementFixture,
  type SettlementVerificationResult,
} from "./settlement-verifier.ts";
import {
  BrowserSigningSessionError,
  assertBrowserSigningSessionNotExpired,
  computeBrowserSigningSessionExpiresAt,
  fingerprintQuoteTerms,
  fingerprintTypedData,
  getDefaultBrowserSigningSessionStore,
  type BrowserSigningSessionBinding,
  type BrowserSigningSessionRecord,
  type BrowserSigningSessionStore,
} from "./browser-signing-session.ts";
import {
  defaultDurableAuthConsumptionPath,
  durableAuthConsumptionKey,
  openDurableAuthConsumptionStore,
  type DurableAuthConsumptionStore,
} from "./durable-auth-consumption.ts";
import {
  assertEip712MatchesPinTerms,
  verifyEip712PaymentSignature,
  Eip712SignatureVerifyError,
} from "./eip712-signature-verify.ts";

export const BROWSER_X402_BRIDGE_MODE =
  "D12.2B_ARCHITECTURE_A_OFFLINE / EIP712_CRYPTO_VERIFY / INJECTED_OFFLINE_TRANSPORT_ONLY / GATE_CLOSED" as const;

export type BrowserX402SignatureVerificationMode =
  | "eip712-crypto"
  | "synthetic-sentinel-harness";

export class BrowserX402BridgeError extends Error {
  readonly code:
    | "GATE_MUST_STAY_CLOSED_FOR_LIVE"
    | "SCOPE_MISMATCH"
    | "SDK_ERROR"
    | "PAYLOAD_INVALID"
    | "TYPED_DATA_TIMEOUT"
    | "SIGNATURE_REJECTED"
    | "WIRE_CASING_DRIFT"
    | "ONE_SHOT"
    | "HISTORICAL_FINGERPRINT_FORBIDDEN"
    | "UNTRUSTED_CLIENT_FLAG";
  constructor(code: BrowserX402BridgeError["code"], message: string) {
    super(message);
    this.name = "BrowserX402BridgeError";
    this.code = code;
  }
}

/** Historical fingerprints that must never authorize a fresh attempt. */
export const FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS = [
  "5d17feec",
  "af3512af",
] as const;

export type PreparedBrowserX402Signing = {
  readonly mode: typeof BROWSER_X402_BRIDGE_MODE;
  readonly session: BrowserSigningSessionRecord;
  readonly attempt: AttemptRecord;
  readonly typedData: TypedDataSignRequest;
  readonly typedDataFingerprint: string;
  readonly consumptionKey: string;
  readonly synthetic: false;
  readonly livePayment: boolean;
  readonly liveGateOpen: boolean;
  readonly paymentReady: false;
  readonly durableAcrossRestart: true;
};

export type CompletedBrowserX402Signing = {
  readonly mode: typeof BROWSER_X402_BRIDGE_MODE;
  readonly session: BrowserSigningSessionRecord;
  readonly paymentSignatureHeader: string;
  readonly sdkAccepted: Record<string, unknown>;
  readonly sdkPayload: Record<string, unknown>;
  readonly signerCalls: 1;
  readonly cryptoVerified: boolean;
  /** Safe metadata only — never the raw signature. */
  readonly recoveredAddress: `0x${string}` | null;
  readonly signatureHexLength: number;
  readonly signatureVerification: BrowserX402SignatureVerificationMode;
  readonly synthetic: boolean;
  readonly livePayment: false;
  readonly wirePayTo: string;
  readonly wireAsset: string;
  readonly durableConsumed: true;
};

export type BrowserX402OfflineJourneyResult = {
  readonly mode: typeof BROWSER_X402_BRIDGE_MODE;
  readonly labeledOffline: true;
  readonly liveVerified: false;
  readonly liveGateOpen: false;
  readonly paymentReady: false;
  readonly optionBActive: false;
  readonly cryptoVerified: boolean;
  readonly session: BrowserSigningSessionRecord;
  readonly attempt: AttemptRecord;
  readonly typedDataFingerprint: string;
  readonly paymentSignatureHeader: string;
  readonly transportResult: MockTransportResult;
  readonly settlement: SettlementVerificationResult;
  readonly notes: readonly string[];
};

function assertOfflineGateClosed(gate: LiveExecutionGate): void {
  // Offline synthetic bridge requires the *default product* live gate closed.
  // Tests may pass CLOSED_LIVE_EXECUTION_GATE explicitly.
  if (gate.livePaymentAuthorized === true && gate.open === true) {
    throw new BrowserX402BridgeError(
      "GATE_MUST_STAY_CLOSED_FOR_LIVE",
      "D12.2 offline bridge refuses when live payment is authorized — use D12.3 path later",
    );
  }
}

function assertLiveExecutionGateOpen(gate: LiveExecutionGate): void {
  if (
    !gate.open ||
    gate.realSigningAuthorized !== true ||
    gate.livePaymentAuthorized !== true
  ) {
    throw new BrowserX402BridgeError(
      "GATE_MUST_STAY_CLOSED_FOR_LIVE",
      "D12.3-B2 live bridge requires scoped open gate with realSigning+livePayment authorized",
    );
  }
  if (gate.optionBActive === true) {
    throw new BrowserX402BridgeError(
      "SCOPE_MISMATCH",
      "D12.3-B2 Architecture A requires OPTION_B_INACTIVE",
    );
  }
}

function assertJamboSmokeScope(pinned: PinnedPaymentOffer, endpointUrl: string, method: string): void {
  if (pinned.network !== JAMBO_SEPOLIA_SMOKE_SCOPE.network) {
    throw new BrowserX402BridgeError(
      "SCOPE_MISMATCH",
      "D12.2 offline bridge scoped to eip155:84532 only",
    );
  }
  if (pinned.amount !== JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic) {
    throw new BrowserX402BridgeError(
      "SCOPE_MISMATCH",
      "amount must be 1000 atomic USDC for Jambo smoke scope",
    );
  }
  if (method !== JAMBO_SEPOLIA_SMOKE_SCOPE.method) {
    throw new BrowserX402BridgeError("SCOPE_MISMATCH", "method must be GET");
  }
  if (endpointUrl !== JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl) {
    throw new BrowserX402BridgeError(
      "SCOPE_MISMATCH",
      "endpoint must be Jambo demo URL",
    );
  }
  if (
    !isAddressEqual(
      getAddress(pinned.asset),
      getAddress(JAMBO_SEPOLIA_SMOKE_SCOPE.asset),
    )
  ) {
    throw new BrowserX402BridgeError(
      "SCOPE_MISMATCH",
      "asset ≠ Jambo Sepolia USDC",
    );
  }
}

function assertFreshApprovalFingerprint(fp: string): void {
  const lower = fp.toLowerCase();
  for (const banned of FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS) {
    if (lower.startsWith(banned.toLowerCase())) {
      throw new BrowserX402BridgeError(
        "HISTORICAL_FINGERPRINT_FORBIDDEN",
        `historical approval fingerprint prefix ${banned}… is consumed — never reuse`,
      );
    }
  }
  if (!fp || fp.length < 8) {
    throw new BrowserX402BridgeError(
      "SCOPE_MISMATCH",
      "approvalFingerprint required",
    );
  }
}

function bigintishToString(value: unknown): string {
  if (typeof value === "bigint") return value.toString();
  return String(value ?? "");
}

/**
 * Stage 1 — pin offer, reserve attempt, start ExactEvmScheme.createPaymentPayload
 * with a deferred signer. Returns the exact typed-data the SDK requested.
 * The SDK call remains suspended until completeBrowserX402Signing.
 */
export async function prepareBrowserX402Signing(input: {
  readonly envelope: PaymentRequiredEnvelope;
  readonly pinnedOffer?: PinnedPaymentOffer;
  readonly payer: `0x${string}`;
  readonly approvalFingerprint: string;
  readonly hireId?: string | null;
  readonly ledger: AttemptLedger;
  readonly sessionStore?: BrowserSigningSessionStore;
  readonly durableAuthStore?: DurableAuthConsumptionStore;
  readonly gate?: LiveExecutionGate;
  readonly typedDataReadyTimeoutMs?: number;
  readonly sessionTtlMs?: number;
  /**
   * D12.3-B2 — when true, requires scoped open gate (OPTION_B_INACTIVE) instead
   * of refusing live authorization. Offline default remains closed-gate only.
   */
  readonly liveExecution?: boolean;
}): Promise<PreparedBrowserX402Signing> {
  const gate = input.gate ?? CLOSED_LIVE_EXECUTION_GATE;
  if (input.liveExecution === true) {
    assertLiveExecutionGateOpen(gate);
  } else {
    assertOfflineGateClosed(gate);
  }
  assertFreshApprovalFingerprint(input.approvalFingerprint);

  const resourceUrl =
    typeof input.envelope.resource?.url === "string"
      ? input.envelope.resource.url
      : JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl;

  const pinned =
    input.pinnedOffer ??
    pinExactEip3009Offer({
      offer: input.envelope.accepts[0]!,
      resourceUrl,
    });

  const rePin = pinExactEip3009Offer({
    offer: toSdkPaymentRequirements(pinned),
    resourceUrl: pinned.resourceUrl ?? resourceUrl,
  });
  assertSamePinnedOffer(pinned, rePin, "d12.2-pre-bridge");

  const endpointUrl = pinned.resourceUrl ?? resourceUrl;
  const method = JAMBO_SEPOLIA_SMOKE_SCOPE.method;
  assertJamboSmokeScope(pinned, endpointUrl, method);

  if (!pinned.wireAsset || !pinned.wirePayTo) {
    throw new BrowserX402BridgeError(
      "WIRE_CASING_DRIFT",
      "pinned offer missing wireAsset/wirePayTo — refuse before SDK",
    );
  }

  const quoteFingerprint = fingerprintQuoteTerms({
    pinned,
    approvalFingerprint: input.approvalFingerprint,
    payer: getAddress(input.payer) as `0x${string}`,
    endpointUrl,
    method,
  });

  const consumptionKey = durableAuthConsumptionKey({
    approvalFingerprint: input.approvalFingerprint,
    quoteFingerprint,
    payer: getAddress(input.payer) as `0x${string}`,
    network: pinned.network,
    asset: pinned.asset,
    amountAtomic: pinned.amount,
    payTo: pinned.payTo,
  });
  const durableAuth =
    input.durableAuthStore ??
    openDurableAuthConsumptionStore(defaultDurableAuthConsumptionPath());
  // Fail closed before SDK / typed-data issuance if already reserved or consumed.
  durableAuth.assertAvailableForPrep(consumptionKey);

  const attempt = input.ledger.reserve({
    approvalFingerprint: input.approvalFingerprint,
    providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
    method,
    endpointUrl,
    network: pinned.network,
    asset: pinned.asset,
    amountAtomic: pinned.amount,
    payTo: pinned.payTo,
    notes: [
      "d12.3a1-browser-x402-bridge-offline",
      "durable-pre-sign-reservation-required",
    ],
  });

  const store = input.sessionStore ?? getDefaultBrowserSigningSessionStore();
  const binding: BrowserSigningSessionBinding = {
    hireId: input.hireId ?? null,
    agentId: JAMBO_SEPOLIA_SMOKE_SCOPE.agentId,
    providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
    serviceEndpointUrl: endpointUrl,
    requestMethod: method,
    approvalFingerprint: input.approvalFingerprint,
    quoteFingerprint,
    payer: getAddress(input.payer) as `0x${string}`,
    network: pinned.network,
    asset: pinned.asset,
    wireAsset: pinned.wireAsset,
    payTo: pinned.payTo,
    wirePayTo: pinned.wirePayTo,
    amountAtomic: pinned.amount,
    scheme: "exact",
    eip712Name: String(pinned.extra.name),
    eip712Version: String(pinned.extra.version),
    attemptId: attempt.attemptId,
  };

  const session = store.create({
    binding,
    pinnedOffer: pinned,
    synthetic: false,
    notes: [
      "Architecture A deferred ExactEvmScheme continuation",
      `durableConsumptionKey=${consumptionKey.slice(0, 12)}…`,
    ],
  });

  let resolveTypedData!: (td: TypedDataSignRequest) => void;
  let rejectTypedData!: (err: Error) => void;
  const typedDataReady = new Promise<TypedDataSignRequest>((resolve, reject) => {
    resolveTypedData = resolve;
    rejectTypedData = reject;
  });

  let resolveSign!: (sig: `0x${string}`) => void;
  let rejectSign!: (err: Error) => void;
  const deferredSignature = new Promise<`0x${string}`>((resolve, reject) => {
    resolveSign = resolve;
    rejectSign = reject;
  });

  let signerCalls = 0;
  const deferredSigner = {
    get address() {
      return getAddress(input.payer) as `0x${string}`;
    },
    async signTypedData(params: TypedDataSignRequest) {
      signerCalls += 1;
      if (signerCalls > 1) {
        throw new BrowserX402BridgeError(
          "ONE_SHOT",
          "ExactEvmScheme requested more than one signTypedData call",
        );
      }
      validateEip3009TypedDataForPin(pinned, params);
      if (params.message.from != null) {
        if (
          !isAddressEqual(
            getAddress(String(params.message.from)),
            getAddress(input.payer),
          )
        ) {
          throw new BrowserX402BridgeError(
            "SIGNATURE_REJECTED",
            "SDK typed-data message.from ≠ session payer",
          );
        }
      }
      resolveTypedData(params);
      return deferredSignature;
    },
  };

  const scheme = new ExactEvmScheme(deferredSigner);
  const selector = createPinnedPaymentRequirementsSelector(pinned);
  const client = new x402Client(
    selector as unknown as ConstructorParameters<typeof x402Client>[0],
  );
  client.register(pinned.network, scheme);
  client.setSpendControls(false);

  const pinnedRequired = buildPinnedPaymentRequired(input.envelope, pinned);

  // Outer promise exists before SDK awaits signTypedData (avoids TDZ on const).
  let resolvePayload!: (value: unknown) => void;
  let rejectPayload!: (err: unknown) => void;
  const payloadPromise = new Promise<unknown>((resolve, reject) => {
    resolvePayload = resolve;
    rejectPayload = reject;
  });

  void client
    .createPaymentPayload(pinnedRequired as never)
    .then(resolvePayload, (err) => {
      rejectTypedData(
        err instanceof Error
          ? err
          : new BrowserX402BridgeError("SDK_ERROR", String(err)),
      );
      rejectPayload(err);
    });

  const timeoutMs = input.typedDataReadyTimeoutMs ?? 5_000;
  let typedData: TypedDataSignRequest;
  try {
    typedData = await Promise.race([
      typedDataReady,
      new Promise<never>((_, reject) => {
        setTimeout(() => {
          reject(
            new BrowserX402BridgeError(
              "TYPED_DATA_TIMEOUT",
              `SDK did not request signTypedData within ${timeoutMs}ms`,
            ),
          );
        }, timeoutMs);
      }),
    ]);
  } catch (err) {
    store.updatePhase(session.sessionId, "FAILED", {
      notes: [
        `prep failed: ${err instanceof Error ? err.message : String(err)}`,
      ],
    });
    try {
      input.ledger.fail(attempt.attemptId, "d12.2-prep-failed");
    } catch {
      /* ignore */
    }
    throw err;
  }

  const validBefore = bigintishToString(typedData.message.validBefore);
  const expiresAt = computeBrowserSigningSessionExpiresAt({
    validBeforeSec: validBefore,
    ttlMs: input.sessionTtlMs,
  });

  // Durable pre-sign reservation BEFORE issuing typed-data to the client and
  // before any paid transport. Concurrent prep / restart cannot reopen.
  durableAuth.reserve({
    consumptionKey,
    approvalFingerprint: input.approvalFingerprint,
    quoteFingerprint,
    attemptId: attempt.attemptId,
    sessionId: session.sessionId,
    payer: getAddress(input.payer) as `0x${string}`,
    nonce: String(typedData.message.nonce ?? ""),
    notes: [
      "d12.3a1-durable-pre-sign-reservation",
      "before-typed-data-issue",
      "before-paid-transport",
    ],
  });

  store.setContinuation(
    session.sessionId,
    { resolve: resolveSign, reject: rejectSign },
    payloadPromise,
  );
  store.updatePhase(session.sessionId, "TYPED_DATA_READY", {
    typedData,
    typedDataFingerprint: fingerprintTypedData(typedData),
    nonce: String(typedData.message.nonce ?? ""),
    validAfter: bigintishToString(typedData.message.validAfter),
    validBefore,
    expiresAt,
  });
  store.updatePhase(session.sessionId, "AWAITING_SIGNATURE");

  const latest = store.get(session.sessionId);
  const live = input.liveExecution === true;
  return {
    mode: BROWSER_X402_BRIDGE_MODE,
    session: latest,
    attempt,
    typedData,
    typedDataFingerprint: latest.typedDataFingerprint!,
    consumptionKey,
    synthetic: false,
    livePayment: live,
    liveGateOpen: live ? gate.open === true : false,
    paymentReady: false,
    durableAcrossRestart: true,
  };
}

/**
 * Stage 2 — supply browser (or isolated-test) signature into the suspended
 * ExactEvmScheme.createPaymentPayload continuation and encode PAYMENT-SIGNATURE.
 *
 * Default verification is EIP-712 crypto (viem). Synthetic sentinel equality
 * is NOT cryptographic verification — use signatureVerification:
 * "synthetic-sentinel-harness" only for explicitly labeled harness paths.
 */
export async function completeBrowserX402Signing(input: {
  readonly sessionId: string;
  readonly signature: `0x${string}`;
  readonly sessionStore?: BrowserSigningSessionStore;
  readonly durableAuthStore?: DurableAuthConsumptionStore;
  /**
   * @deprecated Prefer signatureVerification. Legacy D12.2 expectSynthetic=true
   * maps to synthetic-sentinel-harness (cryptoVerified=false).
   */
  readonly expectSynthetic?: boolean;
  readonly signatureVerification?: BrowserX402SignatureVerificationMode;
}): Promise<CompletedBrowserX402Signing> {
  const store = input.sessionStore ?? getDefaultBrowserSigningSessionStore();
  const session = store.get(input.sessionId);
  if (!session.typedData || !session.typedDataFingerprint) {
    throw new BrowserSigningSessionError(
      "TYPED_DATA_MISSING",
      "session has no typed-data to verify against",
    );
  }

  // Bounded deferred Promise: reject late signatures; never auto-reconstruct.
  assertBrowserSigningSessionNotExpired(session);

  validateEip3009TypedDataForPin(session.pinnedOffer, session.typedData);

  if (fingerprintTypedData(session.typedData) !== session.typedDataFingerprint) {
    throw new BrowserSigningSessionError(
      "SIGNATURE_MISMATCH",
      "typed-data fingerprint drift before complete",
    );
  }

  const verificationMode: BrowserX402SignatureVerificationMode =
    input.signatureVerification ??
    (input.expectSynthetic === true
      ? "synthetic-sentinel-harness"
      : "eip712-crypto");

  let cryptoVerified = false;
  let verifiedNonce: string | null = null;
  let recoveredAddress: `0x${string}` | null = null;

  if (verificationMode === "synthetic-sentinel-harness") {
    if (input.signature !== SYNTHETIC_EIP3009_SIGNATURE) {
      throw new BrowserX402BridgeError(
        "SIGNATURE_REJECTED",
        "synthetic-sentinel-harness expects SYNTHETIC_EIP3009_SIGNATURE only (not crypto verify)",
      );
    }
    cryptoVerified = false;
  } else {
    assertEip712MatchesPinTerms({
      typedData: session.typedData,
      amountAtomic: session.binding.amountAtomic,
      eip712Name: session.binding.eip712Name,
      eip712Version: session.binding.eip712Version,
      chainId: Number(session.binding.network.split(":")[1]),
      verifyingContract: session.binding.asset,
      payTo: session.binding.payTo,
    });
    const durableAuth =
      input.durableAuthStore ??
      openDurableAuthConsumptionStore(defaultDurableAuthConsumptionPath());
    // Only terminal records count as replay — pre-sign reservation stores the
    // in-flight nonce but must not trip REPLAY_NONCE on the first complete.
    const consumedNonces = new Set(
      durableAuth
        .list()
        .filter((r) => r.status === "consumed" || r.status === "abandoned")
        .map((r) => r.nonce?.toLowerCase())
        .filter((n): n is string => typeof n === "string"),
    );
    try {
      const verified = await verifyEip712PaymentSignature({
        typedData: session.typedData,
        signature: input.signature,
        expectedPayer: session.binding.payer,
        expectedTypedDataFingerprint: session.typedDataFingerprint,
        consumedNonces,
      });
      cryptoVerified = verified.cryptoVerified;
      verifiedNonce = verified.nonce;
      recoveredAddress = verified.recoveredAddress;
    } catch (err) {
      const code =
        err instanceof Eip712SignatureVerifyError
          ? err.code
          : "SIGNATURE_REJECTED";
      throw new BrowserX402BridgeError(
        "SIGNATURE_REJECTED",
        `EIP-712 crypto verify failed (${code}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Take continuation first so CANCELLED / ONE_SHOT / concurrent paths fail
  // before durable consumption is recorded.
  const { continuation, payloadPromise } = store.takeContinuation(
    input.sessionId,
  );

  const consumptionKey = durableAuthConsumptionKey({
    approvalFingerprint: session.binding.approvalFingerprint,
    quoteFingerprint: session.binding.quoteFingerprint,
    payer: session.binding.payer,
    network: session.binding.network,
    asset: session.binding.asset,
    amountAtomic: session.binding.amountAtomic,
    payTo: session.binding.payTo,
  });
  const durableAuth =
    input.durableAuthStore ??
    openDurableAuthConsumptionStore(defaultDurableAuthConsumptionPath());
  try {
    durableAuth.consume({
      consumptionKey,
      approvalFingerprint: session.binding.approvalFingerprint,
      quoteFingerprint: session.binding.quoteFingerprint,
      attemptId: session.binding.attemptId,
      sessionId: session.sessionId,
      payer: session.binding.payer,
      nonce: verifiedNonce ?? session.nonce,
      notes: [
        `signatureVerification=${verificationMode}`,
        `cryptoVerified=${cryptoVerified}`,
      ],
    });
  } catch (err) {
    continuation.reject(
      err instanceof Error
        ? err
        : new BrowserX402BridgeError("ONE_SHOT", String(err)),
    );
    throw err;
  }

  store.updatePhase(input.sessionId, "SIGNATURE_RECEIVED", {
    signature: input.signature,
    notes: [
      `signatureVerification=${verificationMode}`,
      `cryptoVerified=${cryptoVerified}`,
    ],
  });

  continuation.resolve(input.signature);

  let sdkPayload: {
    x402Version: number;
    accepted: Record<string, unknown>;
    payload: Record<string, unknown>;
    resource?: Record<string, unknown>;
    extensions?: Record<string, unknown>;
  };
  try {
    sdkPayload = (await payloadPromise) as typeof sdkPayload;
  } catch (err) {
    store.updatePhase(input.sessionId, "FAILED", {
      notes: [
        `SDK continuation failed: ${err instanceof Error ? err.message : String(err)}`,
      ],
      oneShotConsumed: true,
    });
    throw new BrowserX402BridgeError(
      "SDK_ERROR",
      `createPaymentPayload continuation failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  assertAddressesEqual(
    session.pinnedOffer.payTo,
    String(sdkPayload.accepted.payTo),
    "accepted.payTo",
  );
  assertAddressesEqual(
    session.pinnedOffer.asset,
    String(sdkPayload.accepted.asset),
    "accepted.asset",
  );

  // Wire-casing protection: accepted must echo challenge wire strings.
  if (String(sdkPayload.accepted.payTo) !== session.pinnedOffer.wirePayTo) {
    store.updatePhase(input.sessionId, "FAILED", {
      notes: ["wirePayTo drift in SDK accepted"],
      oneShotConsumed: true,
    });
    throw new BrowserX402BridgeError(
      "WIRE_CASING_DRIFT",
      "accepted.payTo ≠ pinned.wirePayTo (CONFIRMED_CLIENT_ACCEPTED_WIRE_CASING_MISMATCH guard)",
    );
  }
  if (String(sdkPayload.accepted.asset) !== session.pinnedOffer.wireAsset) {
    store.updatePhase(input.sessionId, "FAILED", {
      notes: ["wireAsset drift in SDK accepted"],
      oneShotConsumed: true,
    });
    throw new BrowserX402BridgeError(
      "WIRE_CASING_DRIFT",
      "accepted.asset ≠ pinned.wireAsset (CONFIRMED_CLIENT_ACCEPTED_WIRE_CASING_MISMATCH guard)",
    );
  }
  if (String(sdkPayload.accepted.amount) !== session.pinnedOffer.amount) {
    throw new BrowserX402BridgeError(
      "PAYLOAD_INVALID",
      "accepted.amount drifted from pin",
    );
  }

  const scheme = new ExactEvmScheme({
    address: session.binding.payer,
    async signTypedData() {
      throw new BrowserX402BridgeError(
        "ONE_SHOT",
        "encode-only client must not re-sign",
      );
    },
  });
  const selector = createPinnedPaymentRequirementsSelector(session.pinnedOffer);
  const client = new x402Client(
    selector as unknown as ConstructorParameters<typeof x402Client>[0],
  );
  client.register(session.pinnedOffer.network, scheme);
  client.setSpendControls(false);
  const http = new x402HTTPClient(client);
  const headers = http.encodePaymentSignatureHeader(sdkPayload as never);
  const paymentSignatureHeader = headers["PAYMENT-SIGNATURE"];
  if (!paymentSignatureHeader) {
    throw new BrowserX402BridgeError(
      "PAYLOAD_INVALID",
      "SDK did not encode PAYMENT-SIGNATURE",
    );
  }

  const updated = store.updatePhase(input.sessionId, "PAYLOAD_READY", {
    paymentSignatureHeader,
    oneShotConsumed: true,
  });

  return {
    mode: BROWSER_X402_BRIDGE_MODE,
    session: updated,
    paymentSignatureHeader,
    sdkAccepted: sdkPayload.accepted,
    sdkPayload: sdkPayload.payload,
    signerCalls: 1,
    cryptoVerified,
    recoveredAddress,
    signatureHexLength: input.signature.length,
    signatureVerification: verificationMode,
    synthetic: verificationMode === "synthetic-sentinel-harness",
    livePayment: false,
    wirePayTo: session.pinnedOffer.wirePayTo,
    wireAsset: session.pinnedOffer.wireAsset,
    durableConsumed: true,
  };
}

export async function submitBrowserX402OfflineTransport(input: {
  readonly sessionId: string;
  readonly attempt: AttemptRecord;
  readonly ledger: AttemptLedger;
  readonly paymentSignatureHeader: string;
  readonly transport?: ControlledPaidTransport;
  readonly responseFixture?: MockTransportResult;
  readonly sessionStore?: BrowserSigningSessionStore;
  readonly gate?: LiveExecutionGate;
}): Promise<{
  readonly transportResult: MockTransportResult;
  readonly session: BrowserSigningSessionRecord;
}> {
  const gate = input.gate ?? CLOSED_LIVE_EXECUTION_GATE;
  assertOfflineGateClosed(gate);
  const store = input.sessionStore ?? getDefaultBrowserSigningSessionStore();
  const session = store.get(input.sessionId);
  if (session.phase !== "PAYLOAD_READY") {
    throw new BrowserSigningSessionError(
      "INVALID_PHASE",
      `transport requires PAYLOAD_READY, got ${session.phase}`,
    );
  }

  const binding: MockPaidRequestBinding = {
    method: session.binding.requestMethod,
    url: session.binding.serviceEndpointUrl,
    body: null,
    timeoutMs: 10_000,
    attemptId: session.binding.attemptId,
    authorizationFingerprint: session.binding.approvalFingerprint,
    paymentHeaderName: "PAYMENT-SIGNATURE",
  };

  const transport =
    input.transport ??
    createControlledPaidTransport({
      ledger: input.ledger,
      allowedBinding: binding,
      gate,
    });

  const transportResult = transport.submitMockPaid({
    record: input.attempt,
    binding,
    paymentSignatureHeader: input.paymentSignatureHeader,
    responseFixture: input.responseFixture,
  });

  input.ledger.complete(input.attempt.attemptId, "d12.2-offline-injected-transport");
  const updated = store.updatePhase(input.sessionId, "TRANSPORT_SUBMITTED", {
    notes: ["injected offline transport submitted once"],
  });

  return { transportResult, session: updated };
}

/**
 * Full offline Architecture A journey (fixture-only). Never claims live verified.
 */
export async function runBrowserX402OfflineJourney(input: {
  readonly envelope: PaymentRequiredEnvelope;
  readonly payer: `0x${string}`;
  readonly approvalFingerprint: string;
  readonly hireId?: string | null;
  readonly ledgerPath: string;
  readonly durableAuthPath?: string;
  readonly signTypedData: (typedData: TypedDataSignRequest) => Promise<`0x${string}`>;
  readonly settlementFixture: SettlementFixture;
  readonly responseFixture?: MockTransportResult;
  readonly sessionStore?: BrowserSigningSessionStore;
  readonly signatureVerification?: BrowserX402SignatureVerificationMode;
}): Promise<BrowserX402OfflineJourneyResult> {
  resetAttemptLedgerForTests(input.ledgerPath);
  const ledger = openAttemptLedger(input.ledgerPath);
  const store = input.sessionStore ?? getDefaultBrowserSigningSessionStore();
  const durableAuth = openDurableAuthConsumptionStore(
    input.durableAuthPath ?? `${input.ledgerPath}.durable-auth.json`,
  );
  const signatureVerification =
    input.signatureVerification ?? "eip712-crypto";

  const prepared = await prepareBrowserX402Signing({
    envelope: input.envelope,
    payer: input.payer,
    approvalFingerprint: input.approvalFingerprint,
    hireId: input.hireId,
    ledger,
    sessionStore: store,
    durableAuthStore: durableAuth,
    gate: CLOSED_LIVE_EXECUTION_GATE,
  });

  const signature = await input.signTypedData(prepared.typedData);
  const completed = await completeBrowserX402Signing({
    sessionId: prepared.session.sessionId,
    signature,
    sessionStore: store,
    durableAuthStore: durableAuth,
    signatureVerification,
  });

  const submitted = await submitBrowserX402OfflineTransport({
    sessionId: prepared.session.sessionId,
    attempt: prepared.attempt,
    ledger,
    paymentSignatureHeader: completed.paymentSignatureHeader,
    responseFixture: input.responseFixture ?? {
      status: 200,
      headers: { "PAYMENT-RESPONSE": "d12.2-offline-fixture-not-live" },
      body: { mock: true, demo: true, settlementClaimed: false },
      networkIssued: false,
      synthetic: true,
    },
    sessionStore: store,
    gate: CLOSED_LIVE_EXECUTION_GATE,
  });

  const settlement = verifySettlementFixture(input.settlementFixture, {
    network: "eip155:84532",
    asset: prepared.session.pinnedOffer.asset,
    payTo: prepared.session.pinnedOffer.payTo,
    amountAtomic: prepared.session.pinnedOffer.amount,
    payer: getAddress(input.payer) as `0x${string}`,
    attemptId: prepared.attempt.attemptId,
  });

  const finalSession = store.updatePhase(
    prepared.session.sessionId,
    settlement.verified ? "SETTLED_FIXTURE" : "FAILED",
    {
      notes: settlement.verified
        ? ["fixture settlement verified (not live)"]
        : [`fixture settlement failed: ${settlement.reasons.join("; ")}`],
    },
  );

  return {
    mode: BROWSER_X402_BRIDGE_MODE,
    labeledOffline: true,
    liveVerified: false,
    liveGateOpen: false,
    paymentReady: false,
    optionBActive: false,
    cryptoVerified: completed.cryptoVerified,
    session: finalSession,
    attempt: ledger.list().find((r) => r.attemptId === prepared.attempt.attemptId)!,
    typedDataFingerprint: prepared.typedDataFingerprint,
    paymentSignatureHeader: completed.paymentSignatureHeader,
    transportResult: submitted.transportResult,
    settlement,
    notes: [
      "Architecture A offline journey complete",
      "NOT live verified",
      "CLOSED_LIVE_EXECUTION_GATE preserved",
      `signatureVerification=${completed.signatureVerification}`,
      `cryptoVerified=${completed.cryptoVerified}`,
      `wirePayTo=${completed.wirePayTo}`,
      `wireAsset=${completed.wireAsset}`,
    ],
  };
}

/** Reject untrusted client trust/payment flags at the bridge boundary. */
export function rejectUntrustedBrowserX402ClientFlags(
  payload: Record<string, unknown>,
): readonly string[] {
  const banned = [
    "paymentReady",
    "liveGateOpen",
    "optionBActive",
    "enableLiveModel",
    "allowLiveOpenAi",
    "openAiApiKey",
    "privateKey",
    "operatorPrivateKey",
  ] as const;
  const found: string[] = [];
  for (const key of banned) {
    if (key in payload && payload[key] != null) {
      found.push(key);
    }
  }
  if (found.length > 0) {
    throw new BrowserX402BridgeError(
      "UNTRUSTED_CLIENT_FLAG",
      `untrusted client flags rejected: ${found.join(", ")}`,
    );
  }
  return found;
}
