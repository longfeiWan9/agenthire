/**
 * D9.4-A — Provider proof / readiness dimensions.
 *
 * Maps evidence dimensions onto existing fields where practical.
 * Does not replace marketplace evidence ladder or paymentReady policy.
 * Historical verified hire ≠ current execution eligibility.
 */

import type { HistoricalExecutionAttempt } from "./historical-execution.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
} from "../payment/execution-prep/execution-gate.ts";
import {
  createInactiveJamboExperimentalPermission,
} from "../payment/execution-prep/experimental-permission.ts";

export type ProofDimensionId =
  | "registeredIdentity"
  | "serviceDiscovery"
  | "reachability"
  | "paymentAdvertised"
  | "paymentChallengeObserved"
  | "structuralCompatibility"
  | "capabilitySupport"
  | "currentExecutionEligibility"
  | "providerSettlementClaim"
  | "independentSettlementVerification"
  | "serviceDeliveryValidation"
  | "historicalVerifiedHire";

export type ProofDimensionState =
  | "yes"
  | "no"
  | "partial"
  | "unknown"
  | "historical_only"
  | "not_applicable";

export type ProofDimensionView = {
  readonly id: ProofDimensionId;
  readonly meaning: string;
  readonly state: ProofDimensionState;
  readonly applicationFields: readonly string[];
  readonly note: string;
};

export type ProviderProofStateView = {
  readonly identityKey: string;
  readonly dimensions: readonly ProofDimensionView[];
  readonly settlementClaimedByAgentHire: false;
  readonly settlementClaimedByAgentHireMeaning: string;
  readonly paymentReady: false;
  readonly liveGateOpen: false;
  readonly optionBActive: false;
  readonly historicalHireReusableAsAuthorization: false;
};

export const SETTLEMENT_CLAIMED_BY_AGENTHIRE_MEANING =
  "settlementClaimedByAgentHire=false means AgentHire did not initiate or claim facilitator settlement. Independent receipt verification can still be true." as const;

const DIMENSION_MEANINGS: Record<ProofDimensionId, string> = {
  registeredIdentity: "ERC-8004 identity observed or verified",
  serviceDiscovery: "Service metadata and endpoint identified",
  reachability: "Service responded during a documented observation",
  paymentAdvertised: "Provider claims or advertises x402 support",
  paymentChallengeObserved: "Actual unpaid HTTP 402 requirements retrieved",
  structuralCompatibility:
    "AgentHire can represent and construct a candidate payment",
  capabilitySupport:
    "AgentHire has a suitable service adapter or execution contract",
  currentExecutionEligibility:
    "Current policy and prerequisites permit proceeding toward authorization",
  providerSettlementClaim: "External provider reports payment success",
  independentSettlementVerification:
    "Blockchain evidence verifies the payment",
  serviceDeliveryValidation: "Actual external service output was validated",
  historicalVerifiedHire:
    "A previous specific execution achieved payment and service validation",
};

export type CatalogProviderProofInput = {
  readonly identityKey: string;
  readonly x402Advertised: boolean | null;
  readonly historicalChallengeObserved: boolean;
  readonly structuralCompatibility:
    | "structurally_compatible"
    | "incomplete_evidence"
    | "ineligible"
    | "unknown";
  readonly adapterImplemented: boolean;
  readonly historicalAttempts?: readonly HistoricalExecutionAttempt[];
};

function successfulHire(
  attempts: readonly HistoricalExecutionAttempt[] | undefined,
): HistoricalExecutionAttempt | null {
  return (
    attempts?.find(
      (a) =>
        a.kind === "successful" &&
        a.classification === "VERIFIED_EXTERNAL_HIRE",
    ) ?? null
  );
}

export function buildProviderProofStateView(
  input: CatalogProviderProofInput,
): ProviderProofStateView {
  const hire = successfulHire(input.historicalAttempts);
  const gate = CLOSED_LIVE_EXECUTION_GATE;
  const experimental = createInactiveJamboExperimentalPermission();

  const dimensions: ProofDimensionView[] = [
    {
      id: "registeredIdentity",
      meaning: DIMENSION_MEANINGS.registeredIdentity,
      state: "yes",
      applicationFields: ["identityKey", "registrationNetwork", "agentId"],
      note: "Canonical identity = chain + registry + agentId",
    },
    {
      id: "serviceDiscovery",
      meaning: DIMENSION_MEANINGS.serviceDiscovery,
      state: input.historicalChallengeObserved || hire ? "yes" : "partial",
      applicationFields: ["selectedOperation", "advertisedDescription"],
      note: "Discovery ≠ reachability or payment readiness",
    },
    {
      id: "reachability",
      meaning: DIMENSION_MEANINGS.reachability,
      state: input.historicalChallengeObserved || hire ? "historical_only" : "unknown",
      applicationFields: ["historicalChallenge.status"],
      note: "Historical observation only unless freshly revalidated",
    },
    {
      id: "paymentAdvertised",
      meaning: DIMENSION_MEANINGS.paymentAdvertised,
      state:
        input.x402Advertised === true
          ? "yes"
          : input.x402Advertised === false
            ? "no"
            : "unknown",
      applicationFields: ["x402Advertised", "paymentAdvertised"],
      note: "Advertisement ≠ runtime compatibility",
    },
    {
      id: "paymentChallengeObserved",
      meaning: DIMENSION_MEANINGS.paymentChallengeObserved,
      state: input.historicalChallengeObserved ? "historical_only" : "no",
      applicationFields: ["historicalChallenge", "x402Challenge"],
      note: "HTTP 402 alone ≠ payment interoperability",
    },
    {
      id: "structuralCompatibility",
      meaning: DIMENSION_MEANINGS.structuralCompatibility,
      state:
        input.structuralCompatibility === "structurally_compatible"
          ? "yes"
          : input.structuralCompatibility === "incomplete_evidence"
            ? "partial"
            : input.structuralCompatibility === "ineligible"
              ? "no"
              : "unknown",
      applicationFields: ["structuralCompatibility", "policyEvaluation"],
      note: "Offline construction ≠ external settlement",
    },
    {
      id: "capabilitySupport",
      meaning: DIMENSION_MEANINGS.capabilitySupport,
      state: input.adapterImplemented ? "yes" : "no",
      applicationFields: ["adapterImplemented", "capabilityIntegration"],
      note: "Discoverable without adapter; executable only with adapter + policy",
    },
    {
      id: "currentExecutionEligibility",
      meaning: DIMENSION_MEANINGS.currentExecutionEligibility,
      state: "no",
      applicationFields: [
        "paymentReady",
        "liveExecutionGate.open",
        "optionBActive",
      ],
      note: `Gate closed (${gate.reason}); Option B inactive (${experimental.active === false})`,
    },
    {
      id: "providerSettlementClaim",
      meaning: DIMENSION_MEANINGS.providerSettlementClaim,
      state: hire?.settlement?.providerClaimed === true ? "historical_only" : "no",
      applicationFields: ["PAYMENT-RESPONSE", "providerClaimed"],
      note: "Provider claim ≠ independent verification",
    },
    {
      id: "independentSettlementVerification",
      meaning: DIMENSION_MEANINGS.independentSettlementVerification,
      state:
        hire?.settlement?.independentlyVerified === true
          ? "historical_only"
          : "no",
      applicationFields: [
        "settlement.verified",
        "settlementClaimedByAgentHire",
        "txHash",
      ],
      note: SETTLEMENT_CLAIMED_BY_AGENTHIRE_MEANING,
    },
    {
      id: "serviceDeliveryValidation",
      meaning: DIMENSION_MEANINGS.serviceDeliveryValidation,
      state:
        (hire?.http as { serviceValidation?: { ok?: boolean } } | undefined)
          ?.serviceValidation?.ok === true
          ? "historical_only"
          : "no",
      applicationFields: ["serviceValidation", "http.status"],
      note: "HTTP 200 alone ≠ settlement; transfer alone ≠ delivery",
    },
    {
      id: "historicalVerifiedHire",
      meaning: DIMENSION_MEANINGS.historicalVerifiedHire,
      state: hire ? "historical_only" : "no",
      applicationFields: [
        "classification",
        "historicalExecutionAttempts",
        "evidenceLadder L4 (display only when evidenced)",
      ],
      note: "Does not establish future authorization or current availability",
    },
  ];

  return {
    identityKey: input.identityKey,
    dimensions,
    settlementClaimedByAgentHire: false,
    settlementClaimedByAgentHireMeaning: SETTLEMENT_CLAIMED_BY_AGENTHIRE_MEANING,
    paymentReady: false,
    liveGateOpen: false,
    optionBActive: false,
    historicalHireReusableAsAuthorization: false,
  };
}

export function summarizeProofStates(
  view: ProviderProofStateView,
): Record<ProofDimensionId, ProofDimensionState> {
  const out = {} as Record<ProofDimensionId, ProofDimensionState>;
  for (const d of view.dimensions) {
    out[d.id] = d.state;
  }
  return out;
}
