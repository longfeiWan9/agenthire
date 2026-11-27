/**
 * D9.2-C C1 — Scoped experimental permission for one-shot Sepolia smoke.
 *
 * Inactive by default. Does not upgrade global paymentReady / proof levels.
 * Facilitator risk and recipient risk are accepted separately.
 * NO_EXCEPTION_ACTIVATION in D9.2-C — records stay inactive.
 */

export const EXPERIMENTAL_PERMISSION_VERSION = "1.0" as const;

export const JAMBO_SEPOLIA_SMOKE_SCOPE = {
  providerKey: "eip155:84532/jambo/368",
  agentId: "368",
  registryAddress: "0x8004A818BFB912233c491871b3d84c89A494BD9e",
  network: "eip155:84532",
  method: "GET",
  endpointUrl: "https://jambo-worker-api.jamboapi.workers.dev/api/demo",
  scheme: "exact",
  asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  payTo: "0x2b7B74C4D8d3b4f6C6f5F01B0c2D9B0b2b2d8c3A",
  maxAmountAtomic: "1000",
  maxAttempts: 1,
  purpose: "protocol_smoke_test_not_product_boundary",
} as const;

export type FacilitatorRiskAcceptance = {
  readonly accepted: boolean;
  readonly note: string;
};

export type RecipientRiskAcceptance = {
  readonly accepted: boolean;
  readonly note: string;
};

/**
 * Explicit scoped exception record. Activation requires human decision outside
 * D9.2-C. Default factory returns inactive.
 */
export type ScopedExperimentalPermission = {
  readonly version: typeof EXPERIMENTAL_PERMISSION_VERSION;
  readonly scope: typeof JAMBO_SEPOLIA_SMOKE_SCOPE;
  /** Master arm — must remain false in D9.2-C. */
  readonly active: false | true;
  readonly facilitatorRisk: FacilitatorRiskAcceptance;
  readonly recipientRisk: RecipientRiskAcceptance;
  readonly humanApprovalRef: string | null;
  readonly expiresAt: string | null;
  /** Hard guarantees — never promoted by this module alone. */
  readonly paymentReady: false;
  readonly proofLevelUpgrade: false;
  readonly optionBLabel: "scoped-sepolia-smoke" | "inactive";
};

export function createInactiveJamboExperimentalPermission(): ScopedExperimentalPermission {
  return {
    version: EXPERIMENTAL_PERMISSION_VERSION,
    scope: JAMBO_SEPOLIA_SMOKE_SCOPE,
    active: false,
    facilitatorRisk: {
      accepted: false,
      note: "Facilitator remains FACILITATOR_UNVERIFIED — acceptance not granted in D9.2-C",
    },
    recipientRisk: {
      accepted: false,
      note: "payTo differs from owner/agentWallet and is undocumented — acceptance not granted in D9.2-C",
    },
    humanApprovalRef: null,
    expiresAt: null,
    paymentReady: false,
    proofLevelUpgrade: false,
    optionBLabel: "inactive",
  };
}

/**
 * D9.3-B Stage 2 — activate scoped permission for one authorized attempt only.
 * Never upgrades paymentReady / proofLevel. Caller must deactivate after attempt.
 */
export function createActiveJamboExperimentalPermission(input: {
  readonly humanApprovalRef: string;
  readonly approvalFingerprint: string;
  readonly expiresAt?: string | null;
}): ScopedExperimentalPermission {
  return {
    version: EXPERIMENTAL_PERMISSION_VERSION,
    scope: JAMBO_SEPOLIA_SMOKE_SCOPE,
    active: true,
    facilitatorRisk: {
      accepted: true,
      note: "Operator accepted unidentified facilitator risk for this one-shot only",
    },
    recipientRisk: {
      accepted: true,
      note: "Operator separately accepted undocumented payTo risk for this one-shot only",
    },
    humanApprovalRef: `${input.humanApprovalRef}|fp:${input.approvalFingerprint}`,
    expiresAt: input.expiresAt ?? null,
    paymentReady: false,
    proofLevelUpgrade: false,
    optionBLabel: "scoped-sepolia-smoke",
  };
}

export function deactivateExperimentalPermission(
  _permission: ScopedExperimentalPermission,
): ScopedExperimentalPermission {
  return createInactiveJamboExperimentalPermission();
}

export type ExperimentalGateDecision =
  | {
      readonly allowed: false;
      readonly reasons: readonly string[];
      readonly paymentReady: false;
    }
  | {
      readonly allowed: true;
      readonly paymentReady: false;
      readonly note: "scoped experimental path only — not global paymentReady";
    };

/**
 * Live experimental path remains denied while inactive.
 * Even if somehow active, this helper still never sets paymentReady true.
 */
export function evaluateExperimentalPermission(
  permission: ScopedExperimentalPermission,
): ExperimentalGateDecision {
  const reasons: string[] = [];
  if (!permission.active) {
    reasons.push("experimental permission inactive (default)");
  }
  if (!permission.facilitatorRisk.accepted) {
    reasons.push("facilitator risk not accepted");
  }
  if (!permission.recipientRisk.accepted) {
    reasons.push("recipient risk not accepted");
  }
  if (!permission.humanApprovalRef) {
    reasons.push("humanApprovalRef missing");
  }
  if (reasons.length > 0) {
    return { allowed: false, reasons, paymentReady: false };
  }
  return {
    allowed: true,
    paymentReady: false,
    note: "scoped experimental path only — not global paymentReady",
  };
}

export function assertExperimentalInactiveForD92C(
  permission: ScopedExperimentalPermission,
): void {
  if (permission.active) {
    throw new Error(
      "D9.2-C forbids activating experimental permission (NO_EXCEPTION_ACTIVATION)",
    );
  }
  if (permission.paymentReady !== false || permission.proofLevelUpgrade !== false) {
    throw new Error("experimental permission must not upgrade paymentReady/proof");
  }
}
