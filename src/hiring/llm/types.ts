/**
 * D10.2-A — LLM coordinator result types.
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
  "prepareHire",
  "inspectJamboHistorical",
] as const;

export type AllowedToolName = (typeof ALLOWED_TOOL_NAMES)[number];

export type LlmRoutingKind = "llm" | "deterministic" | "deterministic_fallback";

export type LlmPlan = {
  readonly intentKind: DetectedIntentKind;
  readonly capabilityId: string | null;
  readonly selectedProviderKey: string | null;
  readonly structuredInputs: Record<string, unknown> | null;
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

export type LlmBoundCounters = {
  readonly modelRequests: number;
  readonly toolCalls: number;
  readonly draftHires: number;
  readonly elapsedMs: number;
  readonly truncated: boolean;
  readonly truncateReason: string | null;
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
