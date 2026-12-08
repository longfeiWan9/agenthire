/**
 * D10.2-C — LLM coordinator result types.
 */

import type { DraftHireResult } from "../draft-hire-proposal.ts";
import type {
  CoordinatorResult,
  DetectedIntentKind,
} from "../capability-coordinator.ts";
import type {
  LLM_COORDINATOR_MODE_LABEL,
  LLM_COORDINATOR_SCHEMA_VERSION,
} from "./bounds.ts";
import type { AgentHireLlmMode } from "./config.ts";

export const ALLOWED_TOOL_NAMES = [
  "discoverProviders",
  "getProviderCapabilities",
  "evaluateCandidates",
  "validateServiceInput",
  "prepareHire",
  "inspectJamboHistorical",
] as const;

export type AllowedToolName = (typeof ALLOWED_TOOL_NAMES)[number];

export type LlmRoutingKind = "llm" | "deterministic" | "deterministic_fallback";

export type LlmPlanInputSource = "supplied" | "extracted" | "none";

export type LlmPlan = {
  readonly intentKind: DetectedIntentKind;
  readonly capabilityId: string | null;
  readonly selectedProviderKey: string | null;
  /** How structured service inputs should be resolved. */
  readonly inputSource: LlmPlanInputSource;
  readonly missingInputs: readonly string[];
  readonly candidateProviderKeys: readonly string[];
  /** Bounded JSON string when inputSource=extracted; otherwise null. */
  readonly extractedInputsJson: string | null;
  readonly shouldPrepareHire: boolean;
  readonly rationale: string;
  readonly confidence: "high" | "medium" | "low";
};

export type LlmToolCallRecord = {
  readonly name: AllowedToolName;
  readonly callId: string;
  readonly arguments: Record<string, unknown>;
  readonly ok: boolean;
  readonly errorCode?: string;
  readonly summary: string;
};

export type LlmRequestUsageRecord = {
  readonly attempt: number;
  readonly status: "success" | "failed" | "timeout";
  readonly reportedInputTokens: number | null;
  readonly reportedOutputTokens: number | null;
  readonly reportedCachedInputTokens: number | null;
  readonly reservedInputTokens: number;
  readonly reservedOutputTokens: number;
  /** Accounted input for ceilings: reported when available, else retained reservation. */
  readonly accountedInputTokens: number;
  readonly accountedOutputTokens: number;
  readonly errorMessage?: string;
};

export type LlmUsageAccounting = {
  readonly requests: readonly LlmRequestUsageRecord[];
  readonly cumulativeReportedInputTokens: number;
  readonly cumulativeReportedOutputTokens: number;
  readonly cumulativeReportedCachedInputTokens: number;
  readonly cumulativeAccountedInputTokens: number;
  readonly cumulativeAccountedOutputTokens: number;
  readonly retainedReservationInputTokens: number;
  readonly retainedReservationOutputTokens: number;
  readonly estimatedReportedCostUsd: number;
  readonly estimatedConservativeCostUsd: number;
};

export type LlmBoundCounters = {
  readonly modelRequests: number;
  readonly toolCalls: number;
  readonly draftHires: number;
  readonly elapsedMs: number;
  readonly truncated: boolean;
  readonly truncateReason: string | null;
  /** Cumulative reported input tokens (successful responses with usage). */
  readonly cumulativeInputTokens: number;
  /** Cumulative reported output tokens. */
  readonly cumulativeOutputTokens: number;
  /** Cached input tokens when reported by the API. */
  readonly cumulativeCachedInputTokens: number;
  /** Cumulative accounted input (reported + retained reservations). */
  readonly cumulativeAccountedInputTokens: number;
  /** Cumulative accounted output (reported + retained reservations). */
  readonly cumulativeAccountedOutputTokens: number;
  /** Estimated USD from reported usage at default model rates. */
  readonly estimatedCostUsd: number;
  /** Estimated USD from conservative accounted usage. */
  readonly estimatedConservativeCostUsd: number;
};

export type LlmCoordinatorResult = {
  readonly schemaVersion: typeof LLM_COORDINATOR_SCHEMA_VERSION;
  readonly modeLabel: typeof LLM_COORDINATOR_MODE_LABEL;
  readonly configuredMode: AgentHireLlmMode;
  readonly routingKind: LlmRoutingKind;
  readonly transportKind: "openai" | "scripted" | "none";
  readonly model: string | null;
  readonly userRequest: string;
  readonly plan: LlmPlan | null;
  readonly planValidation: {
    readonly accepted: boolean;
    readonly reasons: readonly string[];
  };
  readonly coordinator: CoordinatorResult;
  readonly draftHire: DraftHireResult | null;
  readonly toolCalls: readonly LlmToolCallRecord[];
  readonly bounds: LlmBoundCounters;
  readonly usageAccounting: LlmUsageAccounting;
  readonly fallbackReason: string | null;
  readonly notes: readonly string[];
  readonly safety: {
    readonly liveGateOpen: false;
    readonly optionBActive: false;
    readonly paymentReady: false;
    readonly signingPerformed: false;
    readonly keysExposed: false;
    readonly providerIoPerformed: false;
    readonly openAiApiCalled: boolean;
  };
};

export type LlmCoordinatorRequest = {
  readonly text: string;
  readonly structuredInputs?: Record<string, unknown>;
};

/** Canonical D10.2 semantic JSON-validation scenario identity (B/C shared). */
export const STAGE_B_SCENARIO_ID = "json-validation-semantic" as const;

export const STAGE_B_SCENARIO_NL =
  "I have a payload that an application is about to send to its backend. I need someone to check whether its structure conforms to the contract I've supplied. Find a suitable service and prepare the request. My maximum budget is 0.01 USDC." as const;

export const STAGE_B_SCENARIO_STRUCTURED = {
  data: { age: 30 },
  schema: {
    type: "object",
    properties: {
      age: { type: "integer" },
    },
    required: ["age"],
  },
} as const;

/** 0.01 USDC = 10000 atomic (6 decimals). */
export const STAGE_B_BUDGET_USDC = "0.01" as const;
export const STAGE_B_BUDGET_ATOMIC = 10_000 as const;
