/**
 * D15.3-D4D-E — Constrained EIP-3009 session signing boundary (design + testable constraint layer).
 *
 * NO live custody. NO generic signMessage / arbitrary typed-data / arbitrary transfer.
 * Real session keys are generated only in a later authorized setup — not here.
 */

import { getAddress } from "viem";
import { APPROVED_USDC_BY_NETWORK } from "../../x402/challenge-types.ts";

export const EIP3009_SESSION_SIGNER_VERSION =
  "d153d4d-e-eip3009-session-signer@1" as const;

/**
 * Circle's Base Mainnet USDC domain name is "USD Coin".
 * The Base Sepolia fixture token uses "USDC".
 * A signature under the other name does not authorize that token.
 */
export function usdcEip712DomainName(input: {
  readonly chainId: number;
  readonly token: string;
}): "USDC" | "USD Coin" {
  try {
    if (
      input.chainId === 8453 &&
      getAddress(input.token) ===
        getAddress(APPROVED_USDC_BY_NETWORK["eip155:8453"])
    ) {
      return "USD Coin";
    }
  } catch {
    return "USDC";
  }
  return "USDC";
}

export type SessionPolicy = {
  readonly chainId: number;
  readonly token: `0x${string}`;
  readonly recipient: `0x${string}`;
  readonly maxAmount: bigint;
  readonly expiresAtUnix: number;
  readonly oneShot: true;
};

export type PaymentQuote = {
  readonly chainId: number;
  readonly token: `0x${string}`;
  readonly recipient: `0x${string}`;
  readonly amount: bigint;
  readonly validBeforeUnix: number;
  readonly nonce: `0x${string}`;
};

export type SessionState =
  | "active"
  | "consumed"
  | "submitted"
  | "completed"
  | "disabled_uncertain"
  | "expired"
  | "disabled";

export type ConsumeResult =
  | { readonly ok: true; readonly attemptId: string; readonly state: "consumed" }
  | { readonly ok: false; readonly reason: string; readonly state: SessionState };

export type SignAuthorizationInput = {
  readonly attemptId: string;
  readonly quote: PaymentQuote;
  readonly from: `0x${string}`;
  readonly validAfterUnix?: number;
};

/**
 * Minimal durable attempt ledger (in-memory for tests; production would use atomic durable store).
 * Consume MUST happen BEFORE payment submission.
 */
export class SessionAttemptLedger {
  #state: SessionState = "active";
  #attemptId: string | null = null;
  #consumedAt: number | null = null;
  readonly policy: SessionPolicy;

  constructor(policy: SessionPolicy) {
    this.policy = policy;
  }

  get state(): SessionState {
    if (
      this.#state === "active" &&
      Math.floor(Date.now() / 1000) > this.policy.expiresAtUnix
    ) {
      this.#state = "expired";
    }
    return this.#state;
  }

  /**
   * Atomically consume the one-shot attempt. Concurrent second callers fail.
   */
  consume(nowUnix = Math.floor(Date.now() / 1000)): ConsumeResult {
    if (nowUnix > this.policy.expiresAtUnix) {
      this.#state = "expired";
      return { ok: false, reason: "session_expired", state: this.#state };
    }
    if (this.#state !== "active") {
      return {
        ok: false,
        reason: `session_not_active:${this.#state}`,
        state: this.#state,
      };
    }
    // Mark consumed BEFORE returning — crash after this ⇒ no retry/refill
    const attemptId = `attempt_${nowUnix}_${Math.random().toString(16).slice(2)}`;
    this.#attemptId = attemptId;
    this.#consumedAt = nowUnix;
    this.#state = "consumed";
    return { ok: true, attemptId, state: "consumed" };
  }

  markSubmitted(attemptId: string): ConsumeResult {
    if (this.#state !== "consumed" || this.#attemptId !== attemptId) {
      return {
        ok: false,
        reason: "invalid_attempt_for_submit",
        state: this.#state,
      };
    }
    this.#state = "submitted";
    return { ok: true, attemptId, state: "consumed" };
  }

  markCompleted(attemptId: string): void {
    if (this.#attemptId === attemptId) this.#state = "completed";
  }

  /**
   * Uncertain outcome (timeout / crash after submit): disable — no automatic retry.
   */
  markUncertainAndDisable(attemptId: string): void {
    if (this.#attemptId === attemptId || this.#state === "submitted") {
      this.#state = "disabled_uncertain";
    }
  }

  disable(): void {
    this.#state = "disabled";
  }

  get attemptId(): string | null {
    return this.#attemptId;
  }

  get consumedAt(): number | null {
    return this.#consumedAt;
  }
}

export type QuoteValidationFailure =
  | "chain_mismatch"
  | "token_mismatch"
  | "recipient_mismatch"
  | "amount_exceeds_max"
  | "amount_non_positive"
  | "quote_expired"
  | "session_expired"
  | "clock_skew_valid_before";

export function validateQuoteAgainstPolicy(
  policy: SessionPolicy,
  quote: PaymentQuote,
  nowUnix = Math.floor(Date.now() / 1000),
  maxClockSkewSec = 120,
): { ok: true } | { ok: false; reason: QuoteValidationFailure } {
  if (nowUnix > policy.expiresAtUnix) return { ok: false, reason: "session_expired" };
  if (quote.chainId !== policy.chainId)
    return { ok: false, reason: "chain_mismatch" };
  if (quote.token.toLowerCase() !== policy.token.toLowerCase())
    return { ok: false, reason: "token_mismatch" };
  if (quote.recipient.toLowerCase() !== policy.recipient.toLowerCase())
    return { ok: false, reason: "recipient_mismatch" };
  if (quote.amount <= 0n) return { ok: false, reason: "amount_non_positive" };
  if (quote.amount > policy.maxAmount)
    return { ok: false, reason: "amount_exceeds_max" };
  if (quote.validBeforeUnix + maxClockSkewSec < nowUnix)
    return { ok: false, reason: "quote_expired" };
  if (quote.validBeforeUnix > nowUnix + 3600 + maxClockSkewSec)
    return { ok: false, reason: "clock_skew_valid_before" };
  return { ok: true };
}

/**
 * Constrained signing interface — the ONLY allowed operation.
 * Implementations with a test key may sign EIP-3009 TransferWithAuthorization ONLY.
 * MUST NOT expose signMessage, arbitrary typedData, or arbitrary transfers.
 */
export type ConstrainedEip3009Signer = {
  readonly interfaceVersion: typeof EIP3009_SESSION_SIGNER_VERSION;
  readonly exposedMethods: readonly ["signTransferWithAuthorization"];
  signTransferWithAuthorization(
    input: SignAuthorizationInput,
  ): Promise<
    | {
        readonly ok: true;
        readonly signature: `0x${string}`;
        readonly authorization: {
          readonly from: `0x${string}`;
          readonly to: `0x${string}`;
          readonly value: string;
          readonly validAfter: string;
          readonly validBefore: string;
          readonly nonce: `0x${string}`;
        };
      }
    | { readonly ok: false; readonly reason: string }
  >;
};

export const SPENDING_CONTROL_CLASSIFICATION = {
  hardTokenBalanceExposure:
    "Compromise of session EOA private key can drain the entire USDC balance held by that EOA",
  applicationEnforcedAmountRecipientChecks:
    "SessionPolicy + validateQuoteAgainstPolicy — NOT contract-enforced aggregates",
  sessionSigningControls:
    "Constrained interface: only TransferWithAuthorization for approved chain/token/recipient/amount; one-shot ledger",
  eip3009NonceReplayProtection:
    "Token authorizationState(nonce) — cryptographic/token-contract layer",
  compromiseRisks: [
    "Runtime key exfiltration ⇒ full balance theft until balance empty",
    "Crash after consume before submit ⇒ attempt burned, no automatic retry (fail-closed)",
    "Concurrent double-consume ⇒ second rejected by ledger",
  ],
  absenceOfErc7710PeriodicContractEnforcement:
    "No Hybrid parent-period ceiling; do not reuse Hybrid-periodic policy UI language without relabeling as operational controls",
  operationalVsContract: {
    operational: [
      "maxAmount policy",
      "recipient allowlist",
      "one-shot consume ledger",
      "expiration",
      "disable after uncertain outcome",
    ],
    contractEnforced: [
      "EIP-3009 signature validity (from must hold/sign)",
      "authorization nonce replay protection",
      "token transfer accounting",
    ],
    notContractEnforced: [
      "periodic aggregate spending ceilings",
      "Hybrid ERC-7710 caveats",
    ],
  },
  keepHybridErc7710Intact: true,
} as const;

export function buildPublicSessionAuthorizationPackageNotAuthorized(input: {
  readonly chainId: number;
  readonly token: `0x${string}`;
  readonly sellerPayTo: `0x${string}`;
  readonly maxAmount: string;
  readonly expiresAtUnix: number;
  readonly sellerEndpoint: string;
}): {
  readonly status: "NOT_AUTHORIZED";
  readonly package: unknown;
} {
  return {
    status: "NOT_AUTHORIZED",
    package: {
      architecture: "B_eip3009_session_eoa",
      mode: "one_shot_public_autonomous_payment",
      policy: {
        chainId: input.chainId,
        token: input.token,
        recipient: input.sellerPayTo,
        maxAmount: input.maxAmount,
        expiresAtUnix: input.expiresAtUnix,
        oneShot: true,
      },
      sellerEndpoint: input.sellerEndpoint,
      controlsLabel: "OPERATIONAL_PLUS_EIP3009_TOKEN_CRYPTO — NOT ERC-7710_PERIODIC",
      realSessionKeyGeneration: "FORBIDDEN_in_this_mission",
      funding: "FORBIDDEN_until_separate_Gate",
      liveX402: "FORBIDDEN_until_separate_Gate",
    },
  };
}
