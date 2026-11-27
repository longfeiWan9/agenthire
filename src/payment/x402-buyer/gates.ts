/**
 * D9.2-A2 — Fail-closed authorization gates for buyer payload prep.
 *
 * StructurallyCompatible / policyPass / preflight / CLI / testnet / SDK /
 * mock alone are NOT authorization to pay.
 */

import type { BuyerAuthorizationGate, BuyerClientErrorCode } from "./types.ts";
import { DEFAULT_DENY_GATE } from "./types.ts";

export class AuthorizationGateError extends Error {
  readonly code: BuyerClientErrorCode;
  constructor(code: BuyerClientErrorCode, message: string) {
    super(message);
    this.name = "AuthorizationGateError";
    this.code = code;
  }
}

export type OfflineMockPrepPermission =
  | {
      readonly allowed: true;
      readonly purpose: "OFFLINE_SDK_EXERCISE_ONLY";
      readonly livePayment: false;
      readonly settlementEligible: false;
    }
  | {
      readonly allowed: false;
      readonly reasons: readonly string[];
    };

/**
 * Live payment is always denied in D9.2-A2.
 */
export function assertLivePaymentDenied(gate: BuyerAuthorizationGate): void {
  if (gate.paymentExecutionAuthorization !== false) {
    throw new AuthorizationGateError(
      "AUTHORIZATION_DENIED",
      "paymentExecutionAuthorization must remain false in D9.2-A2",
    );
  }
  if (gate.executionAuthorization !== false) {
    throw new AuthorizationGateError(
      "AUTHORIZATION_DENIED",
      "executionAuthorization must remain false in D9.2-A2",
    );
  }
  if (gate.experimentalExceptionActive !== false || gate.optionBActive !== false) {
    throw new AuthorizationGateError(
      "AUTHORIZATION_DENIED",
      "Option B / experimental exception must not be active",
    );
  }
}

/**
 * Offline mock payload prep is allowed only when explicitly armed for mock
 * SDK exercise. It never grants live payment.
 */
export function evaluateOfflineMockPrepPermission(
  gate: BuyerAuthorizationGate,
): OfflineMockPrepPermission {
  assertLivePaymentDenied(gate);

  const reasons: string[] = [];
  if (!gate.mockPathArmed) {
    reasons.push("mockPathArmed=false");
  }
  if (!gate.sdkInstalled) {
    reasons.push("sdkInstalled=false");
  }
  // Positive signals alone never authorize live payment — recorded for honesty.
  const nonAuthSignals = [
    gate.structurallyCompatible && "structurallyCompatible",
    gate.policyPass && "policyPass",
    gate.preflightReadyForAuthorizationReview &&
      "preflightReadyForAuthorizationReview",
    gate.cliInvoked && "cliInvoked",
    gate.testnetFundsPresent && "testnetFundsPresent",
  ].filter(Boolean);

  if (reasons.length > 0) {
    return {
      allowed: false,
      reasons: [
        ...reasons,
        ...(nonAuthSignals.length
          ? [
              `non-authorizing signals present: ${nonAuthSignals.join(",")}`,
            ]
          : []),
      ],
    };
  }

  return {
    allowed: true,
    purpose: "OFFLINE_SDK_EXERCISE_ONLY",
    livePayment: false,
    settlementEligible: false,
  };
}

export function requireOfflineMockPrep(gate: BuyerAuthorizationGate): void {
  const decision = evaluateOfflineMockPrepPermission(gate);
  if (!decision.allowed) {
    throw new AuthorizationGateError(
      "AUTHORIZATION_DENIED",
      `offline mock prep denied: ${decision.reasons.join("; ")}`,
    );
  }
}

export function mergeGate(
  overrides: Partial<BuyerAuthorizationGate>,
): BuyerAuthorizationGate {
  return {
    ...DEFAULT_DENY_GATE,
    ...overrides,
    paymentExecutionAuthorization: false,
    executionAuthorization: false,
    experimentalExceptionActive: false,
    optionBActive: false,
  };
}
