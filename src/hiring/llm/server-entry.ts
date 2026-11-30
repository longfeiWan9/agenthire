/**
 * D10.2-A — Thin server entry for the LLM coordinator.
 *
 * Live model path is DISABLED by default.
 * No UI redesign / HireConsole rewrite — this is a server-callable facade only.
 */

import {
  loadLlmConfig,
  type AgentHireLlmConfig,
} from "./config.ts";
import {
  runLlmCoordinator,
  type RunLlmCoordinatorOptions,
} from "./llm-coordinator.ts";
import type {
  LlmCoordinatorRequest,
  LlmCoordinatorResult,
} from "./types.ts";

export const LLM_SERVER_ENTRY_LIVE_DEFAULT = false as const;

export type LlmServerEntryOptions = RunLlmCoordinatorOptions & {
  /**
   * Must be explicitly true AND Stage B auth to hit live OpenAI.
   * Default false — Stage A / production default stays offline-safe.
   */
  readonly enableLiveModel?: boolean;
};

/**
 * Server-only coordinator entry.
 * Defaults to deterministic or injected/scripted transport.
 * Never constructs a live OpenAI client unless enableLiveModel=true
 * and AGENTHIRE_LLM_MODE=openai with key present + allowLiveOpenAi.
 */
export async function runServerLlmCoordinator(
  request: LlmCoordinatorRequest,
  options: LlmServerEntryOptions = {},
): Promise<LlmCoordinatorResult> {
  const config: AgentHireLlmConfig = options.config ?? loadLlmConfig();
  const enableLive = options.enableLiveModel === true;

  return runLlmCoordinator(request, {
    ...options,
    config,
    // Live OpenAI remains off unless caller opts in AND mode=openai
    allowLiveOpenAi: enableLive && options.allowLiveOpenAi === true,
  });
}

/**
 * Describe whether the live model path would be attempted.
 * Useful for UI badges without exposing secrets.
 */
export function describeLlmServerEntryState(
  config: AgentHireLlmConfig = loadLlmConfig(),
): {
  readonly liveModelEnabledByDefault: false;
  readonly configuredMode: AgentHireLlmConfig["mode"];
  readonly model: string;
  readonly apiKeyPresent: boolean;
  readonly wouldCallOpenAiIfAuthorized: boolean;
} {
  return {
    liveModelEnabledByDefault: false,
    configuredMode: config.mode,
    model: config.model,
    apiKeyPresent: config.apiKeyPresent,
    wouldCallOpenAiIfAuthorized:
      config.mode === "openai" && config.apiKeyPresent,
  };
}
