/**
 * D10.3 — Offline unauthorized operator execution handoff contract.
 *
 * Serializes the facts an operator script would need for Day 11 live prep,
 * with integrity binding. Approval is display-only; activeApproval remains false.
 * Fixtures never appear as newly verified live executions.
 *
 * OFFLINE_ONLY / NO_SIGNING / NO_PAYMENT / NO_RPC
 */

import { createHash } from "node:crypto";
import { CLOSED_LIVE_EXECUTION_GATE } from "../payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../payment/execution-prep/experimental-permission.ts";
import { canonicalSerialize } from "./approval-policy.ts";
import {
  JAMBO_DOCUMENTED_SETTLEMENT_TX,
  JAMBO_ENDPOINT_URL,
  JAMBO_METHOD,
  JAMBO_PROVIDER_KEY,
  prepareJamboFreshHireRequest,
  type JamboFreshHirePrepResult,
} from "./jambo-hire-prep.ts";

export const OPERATOR_HANDOFF_SCHEMA_VERSION =
  "d103-operator-execution-handoff@1" as const;

export const OPERATOR_HANDOFF_LABEL =
  "OPERATOR_HANDOFF / UNAUTHORIZED / DISPLAY_ONLY_APPROVAL / GATE_CLOSED" as const;

export type OperatorHandoffState =
  | "REQUEST_PREPARED"
  | "FRESH_QUOTE_REQUIRED"
  | "FRESH_QUOTE_AVAILABLE"
  | "AWAITING_HUMAN_APPROVAL"
  | "OPERATOR_PREFLIGHT_REQUIRED"
  | "BLOCKED_LIVE_EXECUTION";

export type OperatorExecutionHandoff = {
  readonly schemaVersion: typeof OPERATOR_HANDOFF_SCHEMA_VERSION;
  readonly label: typeof OPERATOR_HANDOFF_LABEL;
  readonly state: OperatorHandoffState;
  readonly stateReason: string;
  readonly authorized: false;
  readonly activeApprovalCreated: false;
  readonly approvalDisplayOnly: true;
  readonly paymentReady: false;
  readonly liveGateOpen: false;
  readonly optionBActive: false;
  readonly signingAuthorized: false;
  readonly providerKey: string;
  readonly method: string;
  readonly endpointUrl: string;
  readonly network: string;
  readonly amountAtomic: string | null;
  /** Exact challenge wire strings — must not be checksum-normalized away. */
  readonly wireAsset: string | null;
  readonly wirePayTo: string | null;
  readonly checksumAsset: string | null;
  readonly checksumPayTo: string | null;
  readonly maxTimeoutSeconds: number | null;
  readonly quoteProvenance:
    | "none"
    | "fixture-unpaid-challenge"
    | "historical-reference-only";
  readonly requestDigest: string | null;
  readonly integrityFingerprint: string;
  readonly historicalSettlementMustNotAttach: true;
  readonly documentedHistoricalTxRef: typeof JAMBO_DOCUMENTED_SETTLEMENT_TX;
  readonly newlyVerifiedLiveExecution: false;
  readonly prerequisites: readonly string[];
  readonly notes: readonly string[];
};

function deriveHandoffState(
  prep: Extract<JamboFreshHirePrepResult, { ok: true }>,
): { state: OperatorHandoffState; reason: string } {
  if (!prep.freshQuoteAvailable) {
    return {
      state: "FRESH_QUOTE_REQUIRED",
      reason: "Request prepared offline; fresh unpaid quote not yet available",
    };
  }
  // Fixture quote present — still blocked for live execution.
  return {
    state: "BLOCKED_LIVE_EXECUTION",
    reason:
      "Fixture quote available for wire validation; live gate closed; Option B inactive; activeApproval=false",
  };
}

/**
 * Build unauthorized operator handoff from a successful Jambo fresh-hire prep.
 */
export function buildOperatorExecutionHandoff(
  prep: JamboFreshHirePrepResult,
): OperatorExecutionHandoff | null {
  if (!prep.ok) return null;

  const gate = CLOSED_LIVE_EXECUTION_GATE;
  const optionB = createInactiveJamboExperimentalPermission();
  const { state, reason } = deriveHandoffState(prep);

  const binding = {
    schemaVersion: OPERATOR_HANDOFF_SCHEMA_VERSION,
    providerKey: prep.providerKey,
    method: prep.serviceOperation.method,
    endpointUrl: prep.serviceOperation.endpointUrl,
    network: prep.registrationNetwork,
    amountAtomic: prep.pinnedOffer?.amountAtomic ?? null,
    wireAsset: prep.pinnedOffer?.wireAsset ?? null,
    wirePayTo: prep.pinnedOffer?.wirePayTo ?? null,
    requestDigest: prep.requestDigest,
    authorized: false,
    activeApprovalCreated: false,
    liveGateOpen: gate.open,
    optionBActive: optionB.active,
    quoteProvenance: prep.quoteProvenance,
  };

  const integrityFingerprint = createHash("sha256")
    .update(canonicalSerialize(binding))
    .digest("hex");

  const prerequisites = [
    ...prep.proposal.prerequisites,
    "fresh unpaid quote observation (not historical fixture alone)",
    "human approval of binding fingerprint (display ≠ authorization)",
    "open live execution gate only after explicit Day 11 authorization",
    "do not attach historical settlement tx to this hire",
  ];

  return {
    schemaVersion: OPERATOR_HANDOFF_SCHEMA_VERSION,
    label: OPERATOR_HANDOFF_LABEL,
    state,
    stateReason: reason,
    authorized: false,
    activeApprovalCreated: false,
    approvalDisplayOnly: true,
    paymentReady: false,
    liveGateOpen: false,
    optionBActive: false,
    signingAuthorized: false,
    providerKey: prep.providerKey,
    method: prep.serviceOperation.method,
    endpointUrl: prep.serviceOperation.endpointUrl,
    network: prep.registrationNetwork,
    amountAtomic: prep.pinnedOffer?.amountAtomic ?? null,
    wireAsset: prep.pinnedOffer?.wireAsset ?? null,
    wirePayTo: prep.pinnedOffer?.wirePayTo ?? null,
    checksumAsset: prep.pinnedOffer?.checksumAsset ?? null,
    checksumPayTo: prep.pinnedOffer?.checksumPayTo ?? null,
    maxTimeoutSeconds: prep.pinnedOffer?.maxTimeoutSeconds ?? null,
    quoteProvenance: prep.quoteProvenance,
    requestDigest: prep.requestDigest,
    integrityFingerprint,
    historicalSettlementMustNotAttach: true,
    documentedHistoricalTxRef: JAMBO_DOCUMENTED_SETTLEMENT_TX,
    newlyVerifiedLiveExecution: false,
    prerequisites,
    notes: [
      OPERATOR_HANDOFF_LABEL,
      `state=${state}`,
      `providerKey=${JAMBO_PROVIDER_KEY}`,
      `method=${JAMBO_METHOD}`,
      `endpoint=${JAMBO_ENDPOINT_URL}`,
      "Approval display only — activeApprovalCreated remains false",
      "Fixture outcomes are not newly verified live executions",
    ],
  };
}

/**
 * Default Jambo path handoff: request prepared, fresh quote required.
 */
export function buildDefaultJamboHandoff(options?: {
  readonly repoRoot?: string;
  readonly userRequest?: string;
}): OperatorExecutionHandoff {
  const prep = prepareJamboFreshHireRequest({
    repoRoot: options?.repoRoot,
    userRequest:
      options?.userRequest ?? "Prepare Jambo protocol-demo fresh hire",
    includeFixtureQuote: false,
  });
  const handoff = buildOperatorExecutionHandoff(prep);
  if (!handoff) {
    throw new Error("default Jambo handoff requires successful prep");
  }
  return handoff;
}
