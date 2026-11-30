/**
 * D10.3 — Derive application hire lifecycle phases from validated domain facts.
 *
 * Does not mutate HireJob. Historical inspection ≠ live hire completion.
 * Historical quote ≠ active approval. Handoff ≠ authorization.
 */

import type { CoordinatorResult } from "./capability-coordinator.ts";
import type { DraftHireResult } from "./draft-hire-proposal.ts";
import type { JamboFreshHirePrepResult } from "./jambo-hire-prep.ts";
import type { OperatorExecutionHandoff } from "./operator-execution-handoff.ts";
import type {
  ApplicationHirePhase,
  ApplicationPathKind,
} from "./application-hire-types.ts";
import type { HistoricalExecutionAttempt } from "../marketplace/historical-execution.ts";

export type LifecycleFacts = {
  readonly pathKind: ApplicationPathKind;
  readonly coordinator: CoordinatorResult | null;
  readonly draftHire: DraftHireResult | null;
  readonly jamboFreshPrep: JamboFreshHirePrepResult | null;
  readonly historicalAttempt: HistoricalExecutionAttempt | null;
  readonly operatorHandoff: OperatorExecutionHandoff | null;
  readonly budgetRejected?: boolean;
  readonly networkRejected?: boolean;
};

export type LifecycleDerivation = {
  readonly phase: ApplicationHirePhase;
  readonly reason: string;
};

/**
 * Documented transition matrix (conceptual — derived, not driven by events).
 *
 * TASK_RECEIVED
 *   → INPUT_REQUIRED (coordinator incomplete)
 *   → NO_SUPPORTED_PROVIDER (unsupported / unknown / unintegrated empty)
 *   → CANDIDATES_READY (providers matched, hire not drafted)
 *   → HISTORICAL_EXECUTION_AVAILABLE (jambo historical inspect)
 *   → HIRE_DRAFTED (PGA/Agent402 draft ok)
 *   → FRESH_QUOTE_REQUIRED (jambo prep without fixture quote)
 *   → EXECUTION_BLOCKED (budget/network rejection or mainnet non-executable)
 *
 * HIRE_DRAFTED
 *   → QUOTE_VALIDATED (quote present; historical fixture labeled)
 *   → AWAITING_HUMAN_APPROVAL (binding display ready; activeApproval=false)
 *   → EXECUTION_BLOCKED (mainnet payment not executable)
 *
 * FRESH_QUOTE_REQUIRED
 *   → OPERATOR_HANDOFF_READY (handoff built; still unauthorized)
 *   → BLOCKED via handoff state BLOCKED_LIVE_EXECUTION when fixture quote present
 *
 * HISTORICAL_EXECUTION_AVAILABLE
 *   → COMPLETED_VERIFIED / EXECUTION_FAILED / SETTLEMENT_UNVERIFIED
 *     (projection of historical attempt only — never upgrades to live success)
 */
export const APPLICATION_HIRE_TRANSITION_MATRIX = {
  TASK_RECEIVED: [
    "INPUT_REQUIRED",
    "NO_SUPPORTED_PROVIDER",
    "CANDIDATES_READY",
    "HISTORICAL_EXECUTION_AVAILABLE",
    "HIRE_DRAFTED",
    "FRESH_QUOTE_REQUIRED",
    "EXECUTION_BLOCKED",
  ],
  HIRE_DRAFTED: [
    "QUOTE_VALIDATED",
    "AWAITING_HUMAN_APPROVAL",
    "EXECUTION_BLOCKED",
  ],
  FRESH_QUOTE_REQUIRED: ["OPERATOR_HANDOFF_READY", "EXECUTION_BLOCKED"],
  HISTORICAL_EXECUTION_AVAILABLE: [
    "COMPLETED_VERIFIED",
    "EXECUTION_FAILED",
    "SETTLEMENT_UNVERIFIED",
  ],
} as const;

export function deriveApplicationHirePhase(
  facts: LifecycleFacts,
): LifecycleDerivation {
  if (facts.budgetRejected || facts.networkRejected) {
    return {
      phase: "EXECUTION_BLOCKED",
      reason: facts.budgetRejected
        ? "Budget rejection — offline policy block (no payment)"
        : "Network rejection — offline policy block (no payment)",
    };
  }

  if (facts.pathKind === "jambo-historical-inspect") {
    const attempt = facts.historicalAttempt;
    if (!attempt) {
      return {
        phase: "HISTORICAL_EXECUTION_AVAILABLE",
        reason: "Historical inspect path — evidence loader available",
      };
    }
    if (
      attempt.kind === "successful" &&
      attempt.classification === "VERIFIED_EXTERNAL_HIRE"
    ) {
      return {
        phase: "COMPLETED_VERIFIED",
        reason:
          "Historical VERIFIED_EXTERNAL_HIRE projection — not a new live hire",
      };
    }
    if (attempt.kind === "failed") {
      return {
        phase: "EXECUTION_FAILED",
        reason: `Historical failed attempt projection (${attempt.classification})`,
      };
    }
    return {
      phase: "SETTLEMENT_UNVERIFIED",
      reason: "Historical attempt without verified settlement claim",
    };
  }

  if (facts.pathKind === "jambo-fresh-hire-prep") {
    const prep = facts.jamboFreshPrep;
    if (prep && !prep.ok) {
      return {
        phase: "EXECUTION_BLOCKED",
        reason: `Jambo prep rejected: ${prep.code}`,
      };
    }
    if (facts.operatorHandoff) {
      if (facts.operatorHandoff.state === "BLOCKED_LIVE_EXECUTION") {
        return {
          phase: "OPERATOR_HANDOFF_READY",
          reason:
            "Operator handoff ready with fixture quote; live execution blocked",
        };
      }
      if (facts.operatorHandoff.state === "FRESH_QUOTE_REQUIRED") {
        return {
          phase: "FRESH_QUOTE_REQUIRED",
          reason: facts.operatorHandoff.stateReason,
        };
      }
      return {
        phase: "OPERATOR_HANDOFF_READY",
        reason: facts.operatorHandoff.stateReason,
      };
    }
    if (prep?.ok && prep.freshQuoteRequired && !prep.freshQuoteAvailable) {
      return {
        phase: "FRESH_QUOTE_REQUIRED",
        reason: "Jambo request prepared; fresh quote required",
      };
    }
    return {
      phase: "FRESH_QUOTE_REQUIRED",
      reason: "Jambo fresh-hire prep path",
    };
  }

  if (facts.pathKind === "incomplete") {
    return {
      phase: "INPUT_REQUIRED",
      reason: "Coordinator requestState=incomplete — required inputs missing",
    };
  }

  if (facts.pathKind === "unsupported" || facts.pathKind === "rejection") {
    const coord = facts.coordinator;
    if (coord && coord.relevantProviders.length > 0) {
      return {
        phase: "CANDIDATES_READY",
        reason:
          "Providers discoverable but hire preparation unsupported / rejected",
      };
    }
    return {
      phase: "NO_SUPPORTED_PROVIDER",
      reason: coord?.blockers.join(",") || "No supported execution capability",
    };
  }

  // PGA / Agent402 draft paths
  const draft = facts.draftHire;
  if (draft?.ok) {
    const mainnet =
      draft.registeredIdentity.registrationNetwork === "eip155:8453";
    if (mainnet) {
      // Draft + quote present, but Mainnet is never payment-executable here.
      if (draft.approvalBinding) {
        return {
          phase: "AWAITING_HUMAN_APPROVAL",
          reason:
            "Draft hire + approval binding display ready; Mainnet not payment-executable; activeApproval=false",
        };
      }
      return {
        phase: "QUOTE_VALIDATED",
        reason:
          "Draft hire quote validated from historical fixture; Mainnet not payment-executable",
      };
    }
    return {
      phase: "HIRE_DRAFTED",
      reason: "Draft hire prepared (unauthorized)",
    };
  }

  if (draft && !draft.ok) {
    return {
      phase: "EXECUTION_BLOCKED",
      reason: `Draft hire failed: ${draft.code}`,
    };
  }

  const coord = facts.coordinator;
  if (coord?.requestState === "incomplete") {
    return {
      phase: "INPUT_REQUIRED",
      reason: "Missing required structured inputs",
    };
  }
  if (coord && coord.relevantProviders.length > 0) {
    return {
      phase: "CANDIDATES_READY",
      reason: "Candidates matched; hire not drafted in this view",
    };
  }
  if (
    coord?.requestState === "unsupported" ||
    coord?.requestState === "unintegrated"
  ) {
    return {
      phase:
        coord.relevantProviders.length > 0
          ? "CANDIDATES_READY"
          : "NO_SUPPORTED_PROVIDER",
      reason: `requestState=${coord.requestState}`,
    };
  }

  return {
    phase: "TASK_RECEIVED",
    reason: "Application hire started — awaiting coordination",
  };
}
