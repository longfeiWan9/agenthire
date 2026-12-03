/**
 * D12.2-B — Guarded live browser buyer compatibility (INACTIVE by default).
 *
 * Wires Architecture A browser continuation into the existing live buyer
 * surface without activating it. CLOSED gate / inactive experimental
 * permission / missing approval / synthetic≠live transport all fail closed.
 *
 * Does NOT open CLOSED_LIVE_EXECUTION_GATE. Does NOT perform live IO.
 * OPTION_B_INACTIVE / NO_LIVE_PAYMENT / NO_REAL_WALLET_SIGNING.
 */

import { getAddress } from "viem";
import { SYNTHETIC_EIP3009_SIGNATURE } from "../x402-buyer/mock-signer.ts";
import type {
  PaymentRequiredEnvelope,
  PinnedPaymentOffer,
} from "../x402-buyer/types.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  type LiveExecutionGate,
} from "./execution-gate.ts";
import {
  createInactiveJamboExperimentalPermission,
  evaluateExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  type ScopedExperimentalPermission,
} from "./experimental-permission.ts";
import type { GuardedSignerAdapter } from "./guarded-signer-adapter.ts";
import {
  LivePaymentError,
  prepareLivePaymentPayload,
} from "./live-payment.ts";

export const GUARDED_LIVE_BROWSER_BUYER_MODE =
  "D12.2B_GUARDED_LIVE_BROWSER_BUYER / INACTIVE_DEFAULT / GATE_CLOSED" as const;

export class GuardedLiveBrowserBuyerError extends Error {
  readonly code:
    | "GATE_CLOSED"
    | "EXPERIMENTAL_INACTIVE"
    | "SCOPE_INVALID"
    | "APPROVAL_MISSING"
    | "SYNTHETIC_NEQ_LIVE_TRANSPORT"
    | "LIVE_NOT_AUTHORIZED";
  constructor(code: GuardedLiveBrowserBuyerError["code"], message: string) {
    super(message);
    this.name = "GuardedLiveBrowserBuyerError";
    this.code = code;
  }
}

export type GuardedLiveBrowserBuyerReadiness = {
  readonly mode: typeof GUARDED_LIVE_BROWSER_BUYER_MODE;
  readonly ready: false;
  readonly livePayment: false;
  readonly gateOpen: boolean;
  readonly experimentalActive: boolean;
  readonly reasons: readonly string[];
};

/**
 * Assess whether the guarded live browser buyer path may activate.
 * Always returns ready:false while product gate stays closed.
 */
export function assessGuardedLiveBrowserBuyerReadiness(input: {
  readonly gate?: LiveExecutionGate;
  readonly experimental?: ScopedExperimentalPermission;
  readonly approvalFingerprint?: string | null;
  readonly scopeNetwork?: string;
  readonly scopeEndpointUrl?: string;
  readonly scopeAmountAtomic?: string;
}): GuardedLiveBrowserBuyerReadiness {
  const gate = input.gate ?? CLOSED_LIVE_EXECUTION_GATE;
  const experimental =
    input.experimental ?? createInactiveJamboExperimentalPermission();
  const reasons: string[] = [];

  if (!gate.open || !gate.realSigningAuthorized || !gate.livePaymentAuthorized) {
    reasons.push("CLOSED_LIVE_EXECUTION_GATE");
  }
  const exp = evaluateExperimentalPermission(experimental);
  if (!exp.allowed) {
    reasons.push("EXPERIMENTAL_INACTIVE_OR_DENIED");
  }
  if (!input.approvalFingerprint || input.approvalFingerprint.length < 8) {
    reasons.push("APPROVAL_MISSING");
  }
  if (
    input.scopeNetwork != null &&
    input.scopeNetwork !== JAMBO_SEPOLIA_SMOKE_SCOPE.network
  ) {
    reasons.push("SCOPE_NETWORK_INVALID");
  }
  if (
    input.scopeEndpointUrl != null &&
    input.scopeEndpointUrl !== JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl
  ) {
    reasons.push("SCOPE_ENDPOINT_INVALID");
  }
  if (
    input.scopeAmountAtomic != null &&
    input.scopeAmountAtomic !== JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic
  ) {
    reasons.push("SCOPE_AMOUNT_INVALID");
  }

  return {
    mode: GUARDED_LIVE_BROWSER_BUYER_MODE,
    ready: false,
    livePayment: false,
    gateOpen: gate.open === true,
    experimentalActive: experimental.active === true,
    reasons,
  };
}

/**
 * Attempt the live buyer path through prepareLivePaymentPayload.
 * Fail-closed under closed gate / inactive experimental / bad scope.
 * Synthetic sentinel signatures are never accepted as live transport auth.
 */
export async function attemptGuardedLiveBrowserBuyer(input: {
  readonly envelope: PaymentRequiredEnvelope;
  readonly pinnedOffer: PinnedPaymentOffer;
  readonly adapter: GuardedSignerAdapter;
  readonly expectedPayer: `0x${string}`;
  readonly gate?: LiveExecutionGate;
  readonly experimental?: ScopedExperimentalPermission;
  readonly approvalFingerprint?: string | null;
  readonly proposedPaymentSignatureHeader?: string | null;
  readonly syntheticSignature?: `0x${string}` | null;
}): Promise<never> {
  const gate = input.gate ?? CLOSED_LIVE_EXECUTION_GATE;
  const experimental =
    input.experimental ?? createInactiveJamboExperimentalPermission();

  const readiness = assessGuardedLiveBrowserBuyerReadiness({
    gate,
    experimental,
    approvalFingerprint: input.approvalFingerprint,
    scopeNetwork: input.pinnedOffer.network,
    scopeEndpointUrl:
      input.pinnedOffer.resourceUrl ?? JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    scopeAmountAtomic: input.pinnedOffer.amount,
  });

  if (readiness.reasons.includes("CLOSED_LIVE_EXECUTION_GATE")) {
    throw new GuardedLiveBrowserBuyerError(
      "GATE_CLOSED",
      "guarded live browser buyer refuses — CLOSED_LIVE_EXECUTION_GATE",
    );
  }
  if (readiness.reasons.includes("EXPERIMENTAL_INACTIVE_OR_DENIED")) {
    throw new GuardedLiveBrowserBuyerError(
      "EXPERIMENTAL_INACTIVE",
      "guarded live browser buyer refuses — experimental permission inactive",
    );
  }
  if (readiness.reasons.includes("APPROVAL_MISSING")) {
    throw new GuardedLiveBrowserBuyerError(
      "APPROVAL_MISSING",
      "guarded live browser buyer refuses — approval fingerprint missing",
    );
  }
  if (
    readiness.reasons.some((r) => r.startsWith("SCOPE_"))
  ) {
    throw new GuardedLiveBrowserBuyerError(
      "SCOPE_INVALID",
      `guarded live browser buyer refuses — scope invalid: ${readiness.reasons.join(", ")}`,
    );
  }

  if (
    input.syntheticSignature === SYNTHETIC_EIP3009_SIGNATURE ||
    input.proposedPaymentSignatureHeader?.includes("MOCK_X402")
  ) {
    throw new GuardedLiveBrowserBuyerError(
      "SYNTHETIC_NEQ_LIVE_TRANSPORT",
      "synthetic sentinel / mock header ≠ live transport authorization",
    );
  }

  // Compatibility: if somehow readiness cleared, still go through live prep
  // which independently enforces gate + experimental.
  try {
    await prepareLivePaymentPayload({
      envelope: input.envelope,
      pinnedOffer: input.pinnedOffer,
      adapter: input.adapter,
      expectedPayer: getAddress(input.expectedPayer) as `0x${string}`,
      gate,
      experimental,
    });
  } catch (err) {
    if (err instanceof LivePaymentError) {
      throw new GuardedLiveBrowserBuyerError(
        "LIVE_NOT_AUTHORIZED",
        `prepareLivePaymentPayload refused: ${err.code}`,
      );
    }
    throw err;
  }

  throw new GuardedLiveBrowserBuyerError(
    "LIVE_NOT_AUTHORIZED",
    "guarded live browser buyer must not activate in D12.2-B",
  );
}
