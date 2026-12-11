/**
 * D10.3 — Thin application-facing hiring contract.
 *
 * Composes existing domain facts into JSON-serializable DTOs for D10.4.
 * Not a second payment state machine — HireJob safety semantics preserved.
 *
 * OFFLINE_ONLY / NO_SIGNING / NO_PAYMENT / NO_PROVIDER_IO
 */

import type { DraftHireResult } from "./draft-hire-proposal.ts";
import type { CoordinatorResult } from "./capability-coordinator.ts";
import type { LlmCoordinatorResult } from "./llm/types.ts";
import type { HistoricalExecutionAttempt } from "../marketplace/historical-execution.ts";
import type { OperatorExecutionHandoff } from "./operator-execution-handoff.ts";
import type { JamboFreshHirePrepResult } from "./jambo-hire-prep.ts";

export const APPLICATION_HIRE_SCHEMA_VERSION =
  "d103-application-hire@1" as const;

export const APPLICATION_HIRE_MODE =
  "APPLICATION_INTEGRATION / OFFLINE_ONLY / NO_LLM_API_CALL / NO_PROVIDER_IO / NO_RPC / NO_SIGNING / NO_PAYMENT" as const;

/**
 * Application-level lifecycle phases derived from validated domain facts.
 * Distinct from HireJob statuses and from live payment authorization.
 */
export type ApplicationHirePhase =
  | "TASK_RECEIVED"
  | "INPUT_REQUIRED"
  | "NO_SUPPORTED_PROVIDER"
  | "CANDIDATES_READY"
  | "HIRE_DRAFTED"
  | "FRESH_QUOTE_REQUIRED"
  | "QUOTE_VALIDATED"
  | "AWAITING_HUMAN_APPROVAL"
  | "EXECUTION_BLOCKED"
  | "OPERATOR_HANDOFF_READY"
  | "EXECUTION_PENDING"
  | "EXECUTION_FAILED"
  | "SETTLEMENT_UNVERIFIED"
  | "COMPLETED_VERIFIED"
  | "HISTORICAL_EXECUTION_AVAILABLE";

export type ApplicationPathKind =
  | "agent402-draft"
  | "pga-draft"
  | "quickintel-draft"
  | "sys84-draft"
  | "agentkoin-draft"
  | "jambo-historical-inspect"
  | "jambo-fresh-hire-prep"
  | "unsupported"
  | "incomplete"
  | "rejection";

export type ApplicationHireRequest = {
  readonly text: string;
  readonly structuredInputs?: Record<string, unknown>;
  /**
   * Optional max budget in atomic USDC units (string decimal integer).
   * Used for offline rejection scenarios only — never authorizes payment.
   */
  readonly maxBudgetAtomic?: string;
  /** Preferred payment / registration network hint (offline validation). */
  readonly preferredNetwork?: string;
  /**
   * When true, attempt Jambo fresh-hire preparation bridge
   * (still unauthorized; fresh quote required).
   */
  readonly requestJamboFreshHirePrep?: boolean;
  /**
   * Injected coordinator / LLM result for offline reuse (no model call).
   * When absent, deterministic coordinator runs locally.
   */
  readonly injectedLlmResult?: LlmCoordinatorResult;
  readonly injectedCoordinator?: CoordinatorResult;
  readonly injectedDraftHire?: DraftHireResult;
};

export type ApplicationEvidenceView = {
  readonly kind:
    | "none"
    | "draft-hire"
    | "historical-execution"
    | "jambo-fresh-prep"
    | "operator-handoff";
  readonly label: string;
  readonly historical: boolean;
  readonly createsPaymentAuthorization: false;
  readonly attemptRecordId: string | null;
  readonly classification: string | null;
  readonly settlementTxHash: string | null;
  readonly notes: readonly string[];
};

export type ApplicationReadinessView = {
  readonly paymentReady: false;
  readonly liveGateOpen: false;
  readonly optionBActive: false;
  readonly activeApprovalCreated: false;
  readonly freshQuoteAvailable: boolean;
  readonly freshQuoteRequired: boolean;
  readonly humanApprovalDisplayReady: boolean;
  readonly operatorHandoffReady: boolean;
  readonly mainnetPaymentExecutable: false;
  readonly blockers: readonly string[];
};

export type ApplicationHireView = {
  readonly schemaVersion: typeof APPLICATION_HIRE_SCHEMA_VERSION;
  readonly mode: typeof APPLICATION_HIRE_MODE;
  readonly applicationHireId: string;
  readonly pathKind: ApplicationPathKind;
  readonly phase: ApplicationHirePhase;
  readonly phaseReason: string;
  readonly userRequest: string;
  readonly detectedIntent: string | null;
  readonly detectedCapabilityId: string | null;
  readonly selectedProviderKey: string | null;
  readonly registrationNetwork: string | null;
  readonly coordinator: CoordinatorResult | null;
  readonly llmCoordinator: LlmCoordinatorResult | null;
  readonly draftHire: DraftHireResult | null;
  readonly jamboFreshPrep: JamboFreshHirePrepResult | null;
  readonly historicalAttempt: HistoricalExecutionAttempt | null;
  readonly operatorHandoff: OperatorExecutionHandoff | null;
  readonly evidence: ApplicationEvidenceView;
  readonly readiness: ApplicationReadinessView;
  readonly safety: {
    readonly liveGateOpen: false;
    readonly optionBActive: false;
    readonly paymentReady: false;
    readonly signingPerformed: false;
    readonly providerIoPerformed: false;
    readonly openAiApiCalled: false;
    readonly activeApprovalCreated: false;
  };
  readonly notes: readonly string[];
};

export type ApplicationHireDependencies = {
  readonly repoRoot?: string;
  /** Fixture-relative path for Jambo unpaid challenge (wire-field preservation). */
  readonly jamboChallengeFixtureRelativePath?: string;
  /** Injected challenge body (tests) — never fetched live in D10.3. */
  readonly jamboChallengeBody?: unknown;
  readonly capturedAt?: string;
  /** When true, build operator handoff from fixture quote (still unauthorized). */
  readonly includeFixtureQuoteHandoff?: boolean;
};
