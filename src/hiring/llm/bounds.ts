/**
 * D10.2-B / D15.2 — Hard bounds for the OpenAI LLM coordinator.
 * Enforced in application code (not trusted to the model).
 *
 * Default model (D15.2): gpt-5.4-mini — currently supported Responses model
 * (official docs 2026-12-08). gpt-4.1-mini is Deprecated and must not be the
 * hard-coded default. Override via AGENTHIRE_OPENAI_MODEL.
 *
 * Pricing source (docs only; no model-list API):
 * https://developers.openai.com/api/docs/models/gpt-5.4-mini
 * Standard: gpt-5.4-mini $0.75 / $0.075 cached / $4.50 per 1M in/out (2026-12-08).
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
  /** Estimated USD ceiling (app policy — not a provider hard cap). */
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
 * Official standard pricing for the default D15.2 model (USD per 1M tokens).
 * Used only for pre-flight / cumulative estimate — never for billing claims.
 */
export const DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M = {
  input: 0.75,
  cachedInput: 0.075,
  output: 4.5,
  modelId: "gpt-5.4-mini",
  source:
    "https://developers.openai.com/api/docs/models/gpt-5.4-mini (verified 2026-12-08)",
} as const;

/**
 * @deprecated Alias retained for D10.2 test/import compatibility.
 * Rates now track the D15.2 default model, not gpt-4.1-mini.
 */
export const GPT_41_MINI_STANDARD_PRICING_USD_PER_1M =
  DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M;

/** Currently supported default Responses model (not a deprecated pin). */
export const REQUIRED_STAGE_B_MODEL = "gpt-5.4-mini" as const;

export const LLM_COORDINATOR_SCHEMA_VERSION =
  "d102c-openai-llm-coordinator@1" as const;

export const LLM_COORDINATOR_MODE_LABEL =
  "BOUNDED_OPENAI_RESPONSES / DETERMINISTIC_VALIDATION / NO_SIGNING / NO_LIVE_PAYMENT / NO_PROVIDER_IO" as const;

/** Estimate USD cost from cumulative token usage at standard default-model rates. */
export function estimateDefaultModelCostUsd(args: {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens?: number;
}): number {
  const cached = Math.max(0, args.cachedInputTokens ?? 0);
  const uncachedInput = Math.max(0, args.inputTokens - cached);
  const inputCost =
    (uncachedInput / 1_000_000) * DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M.input +
    (cached / 1_000_000) * DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M.cachedInput;
  const outputCost =
    (Math.max(0, args.outputTokens) / 1_000_000) *
    DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M.output;
  return inputCost + outputCost;
}

/**
 * @deprecated Alias — estimates at the D15.2 default model rates.
 */
export const estimateGpt41MiniCostUsd = estimateDefaultModelCostUsd;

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
