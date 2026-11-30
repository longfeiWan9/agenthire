/**
 * D10.4 — Adapt ApplicationHireView into existing LifecycleStrip / EvidenceViewer props.
 * Historical ≠ new hire. Live authorization flags always false.
 */

import type {
  ApplicationEvidenceView,
  ApplicationHirePhase,
  ApplicationHireView,
  ApplicationPathKind,
} from "../hiring/application-hire-types.ts";
import type { EvidenceLadderView } from "../marketplace/evidence-ladder.ts";
import {
  type ExecutionLifecycleView,
  type MarketplacePhase,
} from "../marketplace/execution-lifecycle.ts";
import type { SanitizedEvidenceView } from "./evidence-sanitizer.ts";
import { SIMULATION_RESULT_BANNER } from "./trust-labels.ts";

export function marketplacePhaseForApplication(
  phase: ApplicationHirePhase,
  pathKind: ApplicationPathKind,
): MarketplacePhase {
  switch (phase) {
    case "TASK_RECEIVED":
    case "INPUT_REQUIRED":
    case "NO_SUPPORTED_PROVIDER":
    case "CANDIDATES_READY":
      return pathKind === "incomplete" || pathKind === "unsupported"
        ? "evaluate"
        : "discover";
    case "HIRE_DRAFTED":
    case "FRESH_QUOTE_REQUIRED":
    case "QUOTE_VALIDATED":
      return "hire";
    case "AWAITING_HUMAN_APPROVAL":
    case "OPERATOR_HANDOFF_READY":
      return "authorize";
    case "EXECUTION_BLOCKED":
    case "EXECUTION_PENDING":
    case "EXECUTION_FAILED":
      return "execute";
    case "SETTLEMENT_UNVERIFIED":
    case "COMPLETED_VERIFIED":
    case "HISTORICAL_EXECUTION_AVAILABLE":
      return "verify";
    default:
      return "discover";
  }
}

export function applicationHireToLifecycle(
  view: Pick<
    ApplicationHireView,
    "phase" | "pathKind" | "phaseReason" | "safety" | "evidence"
  >,
): ExecutionLifecycleView {
  const phase = marketplacePhaseForApplication(view.phase, view.pathKind);
  const historical = view.evidence.historical;

  return {
    schemaVersion: "1.0",
    mode: "STRICTLY_OFFLINE / NO_PROVIDER_NETWORK / NO_SIGNING / NO_PAYMENT",
    phase,
    status: historical
      ? "verifiedSimulated"
      : view.phase === "AWAITING_HUMAN_APPROVAL"
        ? "awaitingSimulationAuth"
        : view.phase === "EXECUTION_BLOCKED" ||
            view.phase === "FRESH_QUOTE_REQUIRED"
          ? "blocked"
          : view.phase === "HIRE_DRAFTED" || view.phase === "QUOTE_VALIDATED"
            ? "quotePreviewed"
            : view.phase === "INPUT_REQUIRED"
              ? "inputsPending"
              : "idle",
    evidenceLadder: historical ? "L4" : "L0",
    liveExecutionAuthorized: false,
    livePaymentAuthorized: false,
    simulationOnly: true,
    notes: [
      `applicationPhase=${view.phase}`,
      `pathKind=${view.pathKind}`,
      view.phaseReason,
      historical
        ? "HISTORICAL_INSPECTION_NOT_NEW_HIRE"
        : "NEW_OR_PREP_PATH_NOT_LIVE",
      "liveExecutionAuthorized=false",
      "livePaymentAuthorized=false",
      `paymentReady=${view.safety.paymentReady}`,
      `activeApprovalCreated=${view.safety.activeApprovalCreated}`,
    ],
  };
}

const APPLICATION_LADDER: EvidenceLadderView = {
  current: "L0",
  rungs: [
    {
      level: "L0",
      title: "Advertised / discovery only",
      meaning: "Day 9 tracked catalog / application hire view.",
      reached: true,
    },
    {
      level: "L1",
      title: "Documented interface",
      meaning: "Reached only when draft/prep documents an operation.",
      reached: false,
    },
    {
      level: "L2",
      title: "Reachability observed",
      meaning: "Not live in D10.4 offline UI.",
      reached: false,
    },
    {
      level: "L3",
      title: "Authorized gated attempt",
      meaning: "Not authorized — gate closed.",
      reached: false,
    },
    {
      level: "L4",
      title: "Provider-verified hire outcome",
      meaning:
        "Historical verified hire may display L4 as historical evidence only — not a new payment.",
      reached: false,
    },
  ],
  simulationUpgradesLadder: false,
  notes: [
    "ApplicationHireView adapter — offline only",
    "Historical L4 display ≠ new hire authorization",
  ],
};

export function applicationHireToEvidenceProps(view: {
  readonly evidence: ApplicationEvidenceView;
  readonly pathKind: ApplicationPathKind;
  readonly phase: ApplicationHirePhase;
  readonly historicalAttempt: unknown;
  readonly jamboFreshPrep: unknown;
  readonly draftHire: unknown;
  readonly operatorHandoff: unknown;
}): {
  readonly ladder: EvidenceLadderView;
  readonly evidence: SanitizedEvidenceView;
  readonly evidenceJson: string;
  readonly fixtureKind: string | null;
  readonly fixtureOk: boolean | null;
} {
  const historical = view.evidence.historical;
  const ladder: EvidenceLadderView = {
    ...APPLICATION_LADDER,
    current: historical ? "L4" : view.evidence.kind === "draft-hire" ? "L1" : "L0",
    rungs: APPLICATION_LADDER.rungs.map((r) => {
      if (r.level === "L0") return { ...r, reached: true };
      if (r.level === "L1" && view.evidence.kind !== "none") {
        return { ...r, reached: true };
      }
      if (r.level === "L4" && historical) {
        return {
          ...r,
          reached: true,
          meaning:
            "Historical verified hire evidence (tracked fixtures) — not a new payment authorization",
        };
      }
      return r;
    }),
    notes: [
      ...APPLICATION_LADDER.notes,
      `evidence.kind=${view.evidence.kind}`,
      `evidence.historical=${historical}`,
      `createsPaymentAuthorization=${view.evidence.createsPaymentAuthorization}`,
    ],
  };

  const payload = {
    kind: view.evidence.kind,
    label: view.evidence.label,
    historical: view.evidence.historical,
    createsPaymentAuthorization: view.evidence.createsPaymentAuthorization,
    attemptRecordId: view.evidence.attemptRecordId,
    classification: view.evidence.classification,
    settlementTxHash: view.evidence.settlementTxHash,
    pathKind: view.pathKind,
    phase: view.phase,
    notes: view.evidence.notes,
  };

  // SanitizedEvidenceView keeps simulated:true / providerExecutionVerified:false
  // as type invariants; historical distinction is in banner + payload.historical.
  const evidence: SanitizedEvidenceView = {
    simulated: true,
    providerExecutionVerified: false,
    secretsRedacted: 0,
    payload,
    banner: historical
      ? "HISTORICAL EVIDENCE — NOT A NEW HIRE; NO PAYMENT AUTHORIZATION CREATED."
      : SIMULATION_RESULT_BANNER,
  };

  const evidenceJson = JSON.stringify(payload, null, 2);

  return {
    ladder,
    evidence,
    evidenceJson,
    fixtureKind:
      view.pathKind === "jambo-historical-inspect"
        ? "historical-jambo"
        : view.pathKind === "jambo-fresh-hire-prep"
          ? "jambo-fresh-hire-prep"
          : view.pathKind,
    fixtureOk: view.evidence.kind === "none" ? null : true,
  };
}
