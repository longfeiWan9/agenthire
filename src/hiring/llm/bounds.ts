/**
 * D10.2-A — Hard bounds for the OpenAI LLM coordinator.
 * Enforced in application code (not trusted to the model).
 */

export const LLM_COORDINATOR_BOUNDS = {
  maxModelRequests: 4,
  maxToolCalls: 6,
  maxDraftHires: 1,
  maxOutputTokens: 1500,
  maxNaturalLanguageChars: 4000,
  overallTimeoutMs: 45_000,
  requestTimeoutMs: 15_000,
  maxRetries: 0,
} as const;

export type LlmCoordinatorBounds = typeof LLM_COORDINATOR_BOUNDS;

export const LLM_COORDINATOR_SCHEMA_VERSION =
  "d102a-openai-llm-coordinator@1" as const;

export const LLM_COORDINATOR_MODE_LABEL =
  "BOUNDED_OPENAI_RESPONSES / DETERMINISTIC_VALIDATION / NO_SIGNING / NO_LIVE_PAYMENT / NO_PROVIDER_IO" as const;
