/**
 * D10.2-B — Server-only LLM configuration.
 *
 * Lazy reads only. No import-time OpenAI client.
 * Never expose via NEXT_PUBLIC_*.
 * Shareable output: apiKeyConfigured boolean only (no fingerprints).
 */

import {
  LLM_COORDINATOR_BOUNDS,
  REQUIRED_STAGE_B_MODEL,
} from "./bounds.ts";

export const OPENAI_API_KEY_ENV = "OPENAI_API_KEY" as const;
export const AGENTHIRE_OPENAI_MODEL_ENV = "AGENTHIRE_OPENAI_MODEL" as const;
export const AGENTHIRE_LLM_MODE_ENV = "AGENTHIRE_LLM_MODE" as const;
/** Consumed D10.2-B authorization switch — retained for refuse messaging only. */
export const AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI_ENV =
  "AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI" as const;

/** D10.2-C2 live authorization — required for the corrected single invocation. */
export const AGENTHIRE_D102C_AUTHORIZE_LIVE_OPENAI_ENV =
  "AGENTHIRE_D102C_AUTHORIZE_LIVE_OPENAI" as const;

/**
 * D15.2 product conversational live authorization.
 * Must be exactly YES on the server. Browser/query/body cannot enable live mode.
 */
export const AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV =
  "AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI" as const;

/** Official OpenAI API base — no custom/proxy endpoints. */
export const OFFICIAL_OPENAI_BASE_URL = "https://api.openai.com/v1" as const;

/**
 * Default model (D15.2): gpt-5.4-mini
 * Docs (2026-12-08): currently supported Responses model with function calling
 * + structured outputs. gpt-4.1-mini is Deprecated and is not the default.
 * Pricing: $0.75 / $0.075 cached / $4.50 per 1M in/out.
 */
export const DEFAULT_AGENTHIRE_OPENAI_MODEL = REQUIRED_STAGE_B_MODEL;

export type AgentHireLlmMode = "deterministic" | "openai";

export type AgentHireLlmConfig = {
  readonly mode: AgentHireLlmMode;
  readonly model: string;
  readonly hasApiKey: boolean;
  readonly apiKeyPresent: boolean;
  /** Shareable boolean only — never a fingerprint or key material. */
  readonly apiKeyConfigured: boolean;
  readonly baseURL: typeof OFFICIAL_OPENAI_BASE_URL;
  readonly bounds: typeof LLM_COORDINATOR_BOUNDS;
};

function readEnvFrom(
  env: NodeJS.ProcessEnv,
  name: string,
): string | undefined {
  const value = env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function parseLlmMode(raw: string | undefined): AgentHireLlmMode {
  if (raw === undefined || raw === "") return "deterministic";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "openai") return "openai";
  if (normalized === "deterministic") return "deterministic";
  throw new Error(
    `Invalid ${AGENTHIRE_LLM_MODE_ENV}="${raw}". Allowed: deterministic | openai`,
  );
}

/**
 * Load config from process.env. Safe to call repeatedly.
 * Does NOT construct an OpenAI client.
 */
export function loadLlmConfig(
  env: NodeJS.ProcessEnv = process.env,
): AgentHireLlmConfig {
  const mode = parseLlmMode(env[AGENTHIRE_LLM_MODE_ENV]);
  const model =
    readEnvFrom(env, AGENTHIRE_OPENAI_MODEL_ENV) ??
    DEFAULT_AGENTHIRE_OPENAI_MODEL;
  const apiKey = readEnvFrom(env, OPENAI_API_KEY_ENV);
  const configured = Boolean(apiKey);
  return {
    mode,
    model,
    hasApiKey: configured,
    apiKeyPresent: configured,
    apiKeyConfigured: configured,
    baseURL: OFFICIAL_OPENAI_BASE_URL,
    bounds: LLM_COORDINATOR_BOUNDS,
  };
}

/**
 * Resolve the API key only when a live OpenAI transport is constructed.
 * Never log the return value.
 */
export function resolveOpenAiApiKey(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const key = readEnvFrom(env, OPENAI_API_KEY_ENV);
  if (!key) {
    throw new Error(
      `${OPENAI_API_KEY_ENV} is required when AGENTHIRE_LLM_MODE=openai and live transport is used`,
    );
  }
  return key;
}

export function assertNoPublicSecretLeak(env: NodeJS.ProcessEnv = process.env): void {
  const forbidden = [
    "NEXT_PUBLIC_OPENAI_API_KEY",
    "NEXT_PUBLIC_AGENTHIRE_OPENAI_API_KEY",
    "NEXT_PUBLIC_OPENAI_KEY",
  ];
  for (const name of forbidden) {
    if (env[name]) {
      throw new Error(
        `Forbidden public secret env ${name} is set — OpenAI credentials must remain server-only`,
      );
    }
  }
}

/** Stage B live authorization must be exactly YES (consumed — do not reuse for C2). */
export function isStageBLiveAuthorized(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env[AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI_ENV]?.trim() === "YES";
}

/** D10.2-C2 live authorization must be exactly YES. */
export function isStageCLiveAuthorized(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env[AGENTHIRE_D102C_AUTHORIZE_LIVE_OPENAI_ENV]?.trim() === "YES";
}

/** D15.2 conversational live authorization must be exactly YES. */
export function isD152LiveAuthorized(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env[AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV]?.trim() === "YES";
}
