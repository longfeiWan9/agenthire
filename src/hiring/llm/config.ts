/**
 * D10.2-A — Server-only LLM configuration.
 *
 * Lazy reads only. No import-time OpenAI client.
 * Never expose via NEXT_PUBLIC_*.
 */

import { LLM_COORDINATOR_BOUNDS } from "./bounds.ts";

export const OPENAI_API_KEY_ENV = "OPENAI_API_KEY" as const;
export const AGENTHIRE_OPENAI_MODEL_ENV = "AGENTHIRE_OPENAI_MODEL" as const;
export const AGENTHIRE_LLM_MODE_ENV = "AGENTHIRE_LLM_MODE" as const;

/** Official OpenAI API base — no custom/proxy endpoints. */
export const OFFICIAL_OPENAI_BASE_URL = "https://api.openai.com/v1" as const;

/**
 * Default Stage-B model: gpt-4.1-mini
 * Docs (2026-11): Responses API + function calling + structured outputs;
 * no reasoning-token surcharge; $0.40 / $1.60 per 1M in/out.
 */
export const DEFAULT_AGENTHIRE_OPENAI_MODEL = "gpt-4.1-mini" as const;

export type AgentHireLlmMode = "deterministic" | "openai";

export type AgentHireLlmConfig = {
  readonly mode: AgentHireLlmMode;
  readonly model: string;
  readonly hasApiKey: boolean;
  readonly apiKeyPresent: boolean;
  readonly baseURL: typeof OFFICIAL_OPENAI_BASE_URL;
  readonly bounds: typeof LLM_COORDINATOR_BOUNDS;
  /** Never serialize the raw key — redacted fingerprint only. */
  readonly apiKeyFingerprint: string | null;
};

function readEnv(name: string): string | undefined {
  const value = process.env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function fingerprintSecret(secret: string): string {
  // Non-cryptographic presence marker for logs — never the key itself.
  return `sha256-prefix:${secret.length}:${secret.slice(0, 2)}…${secret.slice(-2)}`;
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
  return {
    mode,
    model,
    hasApiKey: Boolean(apiKey),
    apiKeyPresent: Boolean(apiKey),
    baseURL: OFFICIAL_OPENAI_BASE_URL,
    bounds: LLM_COORDINATOR_BOUNDS,
    apiKeyFingerprint: apiKey ? fingerprintSecret(apiKey) : null,
  };
}

function readEnvFrom(
  env: NodeJS.ProcessEnv,
  name: string,
): string | undefined {
  const value = env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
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
