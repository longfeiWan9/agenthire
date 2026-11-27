/**
 * D9.2-A2 — Generic x402 buyer client types (offline / mock-only).
 *
 * StructurallyCompatible ≠ facilitator verified ≠ authorization ≠ settlement.
 * MOCK_SIGNER / MOCK_TRANSPORT only. No real signing. No live payment.
 */

import type {
  ApprovedPaymentNetwork,
} from "../../x402/challenge-types.ts";

export const X402_BUYER_CLIENT_VERSION = "1.0" as const;

export const BUYER_SUPPORTED_NETWORKS = [
  "eip155:8453",
  "eip155:84532",
] as const satisfies readonly ApprovedPaymentNetwork[];

export type BuyerSupportedNetwork = (typeof BUYER_SUPPORTED_NETWORKS)[number];

/** Explicit transfer method vs SDK exact/EVM default. */
export type Eip3009TransferMode =
  | { readonly kind: "explicit"; readonly value: "eip3009" }
  | { readonly kind: "sdkDefaultAbsent"; readonly value: "eip3009" };

export type PinnedPaymentOffer = {
  readonly scheme: "exact";
  readonly network: BuyerSupportedNetwork;
  /** Checksummed (viem) — for local validation / EIP-3009 domain. */
  readonly asset: `0x${string}`;
  readonly amount: string;
  /** Checksummed (viem) — for local validation / typed-data. */
  readonly payTo: `0x${string}`;
  /**
   * Exact wire strings from the unpaid challenge accepts[].
   * Must be echoed into PAYMENT-SIGNATURE.accepted — @x402/core server
   * matches via deepEqual (case-sensitive) and emits
   * "No matching payment requirements" on checksum-only drift (D9.3-C).
   */
  readonly wireAsset: string;
  readonly wirePayTo: string;
  readonly maxTimeoutSeconds: number;
  readonly extra: Readonly<Record<string, unknown>>;
  readonly eip3009TransferMode: Eip3009TransferMode;
  /** Optional resource URL binding from PaymentRequired.resource.url */
  readonly resourceUrl: string | null;
};

export type PaymentRequiredEnvelope = {
  readonly x402Version: number;
  readonly error?: string;
  readonly resource?: {
    readonly url?: string;
    readonly description?: string;
    readonly mimeType?: string;
    readonly [key: string]: unknown;
  };
  readonly accepts: readonly Record<string, unknown>[];
  readonly extensions?: Record<string, unknown>;
};

/**
 * Final execution gate inputs. Every real-authorization flag stays false in A2.
 * Offline mock arm never implies live paymentExecutionAuthorization.
 */
export type BuyerAuthorizationGate = {
  readonly structurallyCompatible: boolean;
  readonly policyPass: boolean;
  readonly preflightReadyForAuthorizationReview: boolean;
  readonly cliInvoked: boolean;
  readonly testnetFundsPresent: boolean;
  readonly sdkInstalled: boolean;
  readonly mockPathArmed: boolean;
  /** D5.3 / D9.2-A: always false for live payment in A2. */
  readonly paymentExecutionAuthorization: false;
  readonly executionAuthorization: false;
  readonly experimentalExceptionActive: false;
  readonly optionBActive: false;
};

export const DEFAULT_DENY_GATE: BuyerAuthorizationGate = {
  structurallyCompatible: false,
  policyPass: false,
  preflightReadyForAuthorizationReview: false,
  cliInvoked: false,
  testnetFundsPresent: false,
  sdkInstalled: true,
  mockPathArmed: false,
  paymentExecutionAuthorization: false,
  executionAuthorization: false,
  experimentalExceptionActive: false,
  optionBActive: false,
};

export type MockSignerMode = "REJECT_ALL" | "OFFLINE_SYNTHETIC_ONLY";

export type MockSignerCallRecord = {
  readonly primaryType: string;
  readonly domain: Record<string, unknown>;
  readonly message: Record<string, unknown>;
  readonly at: string;
};

export type MockPaymentPayload = {
  readonly x402Version: number;
  readonly accepted: PinnedPaymentOffer;
  readonly payload: Record<string, unknown>;
  readonly resource?: Record<string, unknown>;
  readonly extensions?: Record<string, unknown>;
  readonly synthetic: true;
  readonly executable: false;
  readonly settlementEligible: false;
};

export type MockPaidRequestBinding = {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
  readonly timeoutMs: number;
  readonly attemptId: string;
  readonly authorizationFingerprint: string | null;
  readonly paymentHeaderName: "PAYMENT-SIGNATURE";
};

export type MockTransportResult = {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly networkIssued: false;
  readonly synthetic: true;
};

export type PaymentOutcomeClass =
  | "MOCK_PAYLOAD_PREPARED"
  | "MOCK_PAID_REQUEST_RECORDED"
  | "PAYMENT_REQUIRED_UNCHANGED"
  | "AMBIGUOUS_OUTCOME"
  | "TRANSPORT_REJECTED"
  | "SIGNER_REJECTED"
  | "OFFER_PIN_MISMATCH"
  | "UNSUPPORTED_OFFER"
  | "AUTHORIZATION_DENIED"
  | "SETTLEMENT_NOT_CLAIMED";

export type PaymentOutcome = {
  readonly classification: PaymentOutcomeClass;
  readonly success: false;
  readonly settlementClaimed: false;
  readonly facilitatorVerified: false;
  readonly notes: readonly string[];
};

export type BuyerClientErrorCode =
  | "AUTHORIZATION_DENIED"
  | "UNSUPPORTED_SCHEME"
  | "UNSUPPORTED_NETWORK"
  | "UNSUPPORTED_ASSET"
  | "UNSUPPORTED_TRANSFER_METHOD"
  | "UNSUPPORTED_X402_VERSION"
  | "UNSUPPORTED_OFFER"
  | "OFFER_NOT_IN_ACCEPTS"
  | "OFFER_PIN_MISMATCH"
  | "SIGNER_REJECTED"
  | "SIGNER_NOT_ARMED"
  | "TRANSPORT_NETWORK_ISOLATED"
  | "TRANSPORT_BINDING_MISMATCH"
  | "TRANSPORT_REDIRECT_DENIED"
  | "PAYLOAD_VALIDATION_FAILED"
  | "TYPED_DATA_VALIDATION_FAILED"
  | "SDK_ERROR_FAIL_CLOSED";
