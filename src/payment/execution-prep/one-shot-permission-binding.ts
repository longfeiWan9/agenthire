/**
 * D12.3-B Stage B1 — Prepare one-shot permission binding (gate stays CLOSED).
 *
 * Builds the draft approval fingerprint + scoped experimental record for the
 * single Jambo Sepolia smoke attempt. Does NOT activate experimental permission,
 * does NOT open CLOSED_LIVE_EXECUTION_GATE, and does NOT authorize signing/pay.
 *
 * GATE_CLOSED / OPTION_B_INACTIVE / NO_EXECUTABLE_LIVE_PAYMENT_AUTHORIZATION
 */

import { createHash } from "node:crypto";
import {
  assertLiveExecutionClosed,
  CLOSED_LIVE_EXECUTION_GATE,
  type LiveExecutionGate,
} from "./execution-gate.ts";
import {
  createInactiveJamboExperimentalPermission,
  evaluateExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  type ScopedExperimentalPermission,
} from "./experimental-permission.ts";
import { FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS } from "./browser-x402-bridge.ts";

export const ONE_SHOT_PERMISSION_BINDING_MODE =
  "D12.3B_B1_ONE_SHOT_PERMISSION_BINDING / PREPARED_INACTIVE / GATE_CLOSED" as const;

export type PreparedOneShotPermissionBinding = {
  readonly mode: typeof ONE_SHOT_PERMISSION_BINDING_MODE;
  readonly prepared: true;
  readonly active: false;
  readonly gateOpen: false;
  readonly optionBActive: false;
  readonly experimentalActive: false;
  readonly experimentalAllowed: false;
  readonly paymentReady: false;
  readonly activateRequires: "STAGE_B2_PO_AUTH";
  readonly draftApprovalFingerprint: string;
  readonly historicalFingerprintsForbidden: readonly string[];
  readonly scope: {
    readonly providerKey: typeof JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey;
    readonly network: typeof JAMBO_SEPOLIA_SMOKE_SCOPE.network;
    readonly method: typeof JAMBO_SEPOLIA_SMOKE_SCOPE.method;
    readonly endpointUrl: typeof JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl;
    readonly amountAtomic: typeof JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic;
    readonly maxAttempts: 1;
  };
  readonly experimental: ScopedExperimentalPermission;
  readonly experimentalReasons: readonly string[];
  readonly notes: readonly string[];
};

/**
 * Prepare (but do not activate) the one-shot permission binding for Stage B2.
 */
export function prepareOneShotPermissionBinding(input: {
  readonly quoteAmountAtomic: string;
  readonly wirePayTo: string;
  readonly wireAsset: string;
  readonly quoteTimestampIso: string;
  readonly gate?: LiveExecutionGate;
}): PreparedOneShotPermissionBinding {
  const gate = input.gate ?? CLOSED_LIVE_EXECUTION_GATE;
  assertLiveExecutionClosed(gate);

  if (input.quoteAmountAtomic !== JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic) {
    throw new Error(
      `one-shot binding refuses amount ${input.quoteAmountAtomic} ≠ ${JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic}`,
    );
  }

  const draftApprovalFingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        label: "D12.3-B1-DRAFT-NOT-AUTHORIZED",
        endpoint: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
        amount: input.quoteAmountAtomic,
        wirePayTo: input.wirePayTo,
        wireAsset: input.wireAsset,
        timestampIso: input.quoteTimestampIso,
        gateOpen: false,
        maxAttempts: 1,
      }),
      "utf8",
    )
    .digest("hex");

  for (const forbidden of FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS) {
    if (
      draftApprovalFingerprint
        .toLowerCase()
        .startsWith(forbidden.toLowerCase())
    ) {
      throw new Error(
        `draft approval fingerprint collided with forbidden historical prefix ${forbidden}`,
      );
    }
  }

  const experimental = createInactiveJamboExperimentalPermission();
  const experimentalEval = evaluateExperimentalPermission(experimental);
  if (experimentalEval.allowed) {
    throw new Error("experimental permission must remain denied in B1");
  }

  return {
    mode: ONE_SHOT_PERMISSION_BINDING_MODE,
    prepared: true,
    active: false,
    gateOpen: false,
    optionBActive: false,
    experimentalActive: false,
    experimentalAllowed: false,
    paymentReady: false,
    activateRequires: "STAGE_B2_PO_AUTH",
    draftApprovalFingerprint,
    historicalFingerprintsForbidden: [
      ...FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS,
    ],
    scope: {
      providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
      network: JAMBO_SEPOLIA_SMOKE_SCOPE.network,
      method: JAMBO_SEPOLIA_SMOKE_SCOPE.method,
      endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      amountAtomic: JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic,
      maxAttempts: 1,
    },
    experimental,
    experimentalReasons:
      "reasons" in experimentalEval ? experimentalEval.reasons : [],
    notes: [
      "One-shot permission binding prepared for Stage B2",
      "experimental.active=false; evaluateExperimentalPermission.allowed=false",
      "CLOSED_LIVE_EXECUTION_GATE.open=false; Option B inactive",
      "Draft fingerprint is NOT authorization — B2 PO auth required to activate",
    ],
  };
}
