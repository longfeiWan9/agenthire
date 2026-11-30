/**
 * D10.2-B — Hard bounds for the OpenAI LLM coordinator.
 * Enforced in application code (not trusted to the model).
 *
 * Pricing source (docs only; no model-list API):
 * https://developers.openai.com/api/docs/pricing
 * https://developers.openai.com/api/docs/models/gpt-4.1-mini
 * Standard: gpt-4.1-mini $0.40 / $1.60 per 1M input/output tokens (2026-11-30).
 */

export const LLM_COORDINATOR_BOUNDS = {
  /** Max Responses API create calls per coordinator invocation. */
  maxModelRequests: 4,
  /** Max allowlisted tool executions per invocation. */
  maxToolCalls: 6,
  /** Max unauthorized draft hires per invocation. */
  maxDraftHires: 1,
  /** Per-request max_output_tokens sent to the API. */
  maxOutputTokens: 1500,
  /** Max NL user text characters before reject. */
  maxNaturalLanguageChars: 4000,
  /** Cumulative billed input tokens across all API attempts (system+tools+turns). */
  maxCumulativeInputTokens: 20_000,
  /** Cumulative billed output tokens across all API attempts. */
  maxCumulativeOutputTokens: 6_000,
  /** Estimated USD ceiling (standard gpt-4.1-mini rates). */
  maxEstimatedCostUsd: 0.1,
  /** Wall-clock overall deadline for one invocation. */
  overallTimeoutMs: 45_000,
  /**
   * Soft per-request timeout ceiling. Actual timeout is
   * min(requestTimeoutMs, remaining overall deadline).
   */
  requestTimeoutMs: 15_000,
  /** App-level retries — always 0 (SDK maxRetries also pinned to 0). */
  maxRetries: 0,
} as const;

export type LlmCoordinatorBounds = typeof LLM_COORDINATOR_BOUNDS;

/**
 * Official standard pricing for gpt-4.1-mini (USD per 1M tokens).
 * Used only for pre-flight / cumulative estimate — never for billing claims.
 */
export const GPT_41_MINI_STANDARD_PRICING_USD_PER_1M = {
  input: 0.4,
  cachedInput: 0.1,
  output: 1.6,
  modelId: "gpt-4.1-mini",
  source:
    "https://developers.openai.com/api/docs/pricing (standard table, verified 2026-11-30)",
} as const;

export const REQUIRED_STAGE_B_MODEL = "gpt-4.1-mini" as const;

export const LLM_COORDINATOR_SCHEMA_VERSION =
  "d102c-openai-llm-coordinator@1" as const;

export const LLM_COORDINATOR_MODE_LABEL =
  "BOUNDED_OPENAI_RESPONSES / DETERMINISTIC_VALIDATION / NO_SIGNING / NO_LIVE_PAYMENT / NO_PROVIDER_IO" as const;

/** Estimate USD cost from cumulative token usage at standard rates. */
export function estimateGpt41MiniCostUsd(args: {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens?: number;
}): number {
  const cached = Math.max(0, args.cachedInputTokens ?? 0);
  const uncachedInput = Math.max(0, args.inputTokens - cached);
  const inputCost =
    (uncachedInput / 1_000_000) * GPT_41_MINI_STANDARD_PRICING_USD_PER_1M.input +
    (cached / 1_000_000) * GPT_41_MINI_STANDARD_PRICING_USD_PER_1M.cachedInput;
  const outputCost =
    (Math.max(0, args.outputTokens) / 1_000_000) *
    GPT_41_MINI_STANDARD_PRICING_USD_PER_1M.output;
  return inputCost + outputCost;
}

/**
 * Conservative pre-dispatch reservation when actual usage is unknown.
 * Failed/timed-out attempts retain this reservation (Task K).
 */
export function estimateConservativeReservation(args: {
  readonly priorAccountedInputTokens: number;
  readonly inputItemCount: number;
  readonly maxOutputTokens: number;
}): { readonly inputTokens: number; readonly outputTokens: number } {
  // Growing context floor: base + prior accounted + rough item overhead.
  const inputTokens = Math.max(
    800,
    Math.min(
      8_000,
      1_200 +
        Math.floor(args.priorAccountedInputTokens * 0.15) +
        args.inputItemCount * 180,
    ),
  );
  return {
    inputTokens,
    outputTokens: Math.max(1, args.maxOutputTokens),
  };
}
