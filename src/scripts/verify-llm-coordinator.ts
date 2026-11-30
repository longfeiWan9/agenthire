/**
 * D10.2-B — Single-scenario real-model verification gate.
 *
 * Exactly ONE scenario: json-validation-semantic
 * Exactly ONE coordinator invocation (no multi-scenario auto-loop).
 *
 * Required (scoped to this process — do not persist permanently):
 *   AGENTHIRE_LLM_MODE=openai
 *   AGENTHIRE_OPENAI_MODEL=gpt-4.1-mini
 *   AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI=YES
 *   OPENAI_API_KEY=…   # operator-supplied; never printed/committed
 *
 * pnpm verify:llm-coordinator -- --scenario json-validation-semantic
 *
 * Refuses (exit 2) if model ≠ gpt-4.1-mini, missing key/auth/bounds,
 * wrong/missing scenario, or multi-scenario attempt.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { detectIntentKind } from "../hiring/capability-coordinator.ts";
import {
  AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI_ENV,
  AGENTHIRE_LLM_MODE_ENV,
  createOpenAiTransport,
  estimateGpt41MiniCostUsd,
  GPT_41_MINI_STANDARD_PRICING_USD_PER_1M,
  isStageBLiveAuthorized,
  LLM_COORDINATOR_BOUNDS,
  loadLlmConfig,
  REQUIRED_STAGE_B_MODEL,
  runLlmCoordinator,
  STAGE_B_BUDGET_ATOMIC,
  STAGE_B_BUDGET_USDC,
  STAGE_B_SCENARIO_ID,
  STAGE_B_SCENARIO_NL,
  STAGE_B_SCENARIO_STRUCTURED,
} from "../hiring/llm/index.ts";

const ALLOWED_SCENARIO = STAGE_B_SCENARIO_ID;

function refuse(message: string): never {
  console.error("D10.2-B verify:llm-coordinator REFUSED");
  console.error(message);
  console.error("");
  console.error("Stage B requires (single invocation, single scenario):");
  console.error(`  export ${AGENTHIRE_LLM_MODE_ENV}=openai`);
  console.error(`  export AGENTHIRE_OPENAI_MODEL=${REQUIRED_STAGE_B_MODEL}`);
  console.error(`  export ${AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI_ENV}=YES`);
  console.error(`  export OPENAI_API_KEY=…   # never print/commit`);
  console.error(
    `  pnpm verify:llm-coordinator -- --scenario ${ALLOWED_SCENARIO}`,
  );
  console.error("");
  console.error(
    "Bounds: ≤4 API attempts · ≤6 tools · ≤1 draft · ≤20k in / ≤6k out · ≤$0.10 · retries 0 · 45s",
  );
  process.exit(2);
}

function parseScenario(argv: string[]): string | null {
  let scenario: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--scenario") {
      scenario = argv[++i] ?? null;
    } else if (a.startsWith("--scenario=")) {
      scenario = a.slice("--scenario=".length);
    } else if (a === "--all" || a === "--scenarios") {
      refuse(
        `Multi-scenario flag ${a} is forbidden. Exactly one scenario (${ALLOWED_SCENARIO}) is allowed.`,
      );
    }
  }
  return scenario;
}

function shareableConfigSummary(config: ReturnType<typeof loadLlmConfig>): {
  mode: string;
  model: string;
  apiKeyConfigured: boolean;
  baseURL: string;
  bounds: typeof LLM_COORDINATOR_BOUNDS;
} {
  return {
    mode: config.mode,
    model: config.model,
    apiKeyConfigured: config.apiKeyConfigured,
    baseURL: config.baseURL,
    bounds: config.bounds,
  };
}

async function main(): Promise<void> {
  console.log("AgentHire D10.2-B — verify:llm-coordinator");
  console.log(`scenario_required=${ALLOWED_SCENARIO}`);
  console.log("single_invocation=true multi_scenario_auto_loop=false");

  const scenario = parseScenario(process.argv.slice(2));
  if (scenario === null) {
    refuse(
      `--scenario ${ALLOWED_SCENARIO} is required (got <missing>). No OpenAI API call performed.`,
    );
  }
  if (scenario !== ALLOWED_SCENARIO) {
    refuse(
      `Only scenario "${ALLOWED_SCENARIO}" is authorized (got ${JSON.stringify(scenario)}). No OpenAI API call performed.`,
    );
  }

  if (!isStageBLiveAuthorized()) {
    refuse(
      `${AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI_ENV} is not YES. No OpenAI API call performed.`,
    );
  }

  const config = loadLlmConfig();
  if (config.mode !== "openai") {
    refuse(
      `${AGENTHIRE_LLM_MODE_ENV} must be openai (got ${config.mode}). No OpenAI API call performed.`,
    );
  }
  if (config.model !== REQUIRED_STAGE_B_MODEL) {
    refuse(
      `AGENTHIRE_OPENAI_MODEL must be exactly ${REQUIRED_STAGE_B_MODEL} (got ${JSON.stringify(config.model)}). No OpenAI API call performed.`,
    );
  }
  if (!config.apiKeyConfigured) {
    refuse("OPENAI_API_KEY is missing. No OpenAI API call performed.");
  }

  // Bound preflight (static)
  const b = config.bounds;
  if (
    b.maxModelRequests !== 4 ||
    b.maxToolCalls !== 6 ||
    b.maxDraftHires !== 1 ||
    b.maxCumulativeInputTokens !== 20_000 ||
    b.maxCumulativeOutputTokens !== 6_000 ||
    b.maxEstimatedCostUsd !== 0.1 ||
    b.maxRetries !== 0 ||
    b.overallTimeoutMs !== 45_000
  ) {
    refuse("LLM_COORDINATOR_BOUNDS do not match D10.2-B authorized ceilings.");
  }

  const keywordIntent = detectIntentKind(STAGE_B_SCENARIO_NL);
  console.log("Authorization switch present — single live invocation enabled.");
  console.log(
    JSON.stringify(
      {
        config: shareableConfigSummary(config),
        pricing: GPT_41_MINI_STANDARD_PRICING_USD_PER_1M,
        scenario: ALLOWED_SCENARIO,
        keywordDetectIntentKind: keywordIntent,
        budgetUsdc: STAGE_B_BUDGET_USDC,
        budgetAtomic: STAGE_B_BUDGET_ATOMIC,
      },
      null,
      2,
    ),
  );
  console.log(
    "NOTE: Performing exactly one OpenAI Responses API coordinator invocation.",
  );

  // Authorization consumed when invocation begins
  const transport = createOpenAiTransport();
  const started = Date.now();
  const result = await runLlmCoordinator(
    {
      text: STAGE_B_SCENARIO_NL,
      structuredInputs: {
        data: { ...STAGE_B_SCENARIO_STRUCTURED.data },
        schema: {
          type: "object",
          properties: { age: { type: "integer" } },
          required: ["age"],
        },
      },
    },
    {
      config,
      transport,
      allowLiveOpenAi: true,
    },
  );
  const elapsedMs = Date.now() - started;

  // Immediately advise operator to unset auth for subsequent offline revalidation
  console.log("");
  console.log(
    "POST-INVOCATION: unset AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI and prefer AGENTHIRE_LLM_MODE=deterministic for offline revalidation. No second API call from this script.",
  );

  const evidence = {
    schemaVersion: "d102b-real-openai-verification@1",
    scenario: ALLOWED_SCENARIO,
    model: config.model,
    apiKeyConfigured: true,
    keywordDetectIntentKind: keywordIntent,
    finalPromptNl: STAGE_B_SCENARIO_NL,
    structuredInputs: STAGE_B_SCENARIO_STRUCTURED,
    budgetUsdc: STAGE_B_BUDGET_USDC,
    budgetAtomic: STAGE_B_BUDGET_ATOMIC,
    pricing: GPT_41_MINI_STANDARD_PRICING_USD_PER_1M,
    wallClockMs: elapsedMs,
    routingKind: result.routingKind,
    transportKind: result.transportKind,
    openAiApiCalled: result.safety.openAiApiCalled,
    detectedIntent: result.coordinator.detectedIntent,
    requestState: result.coordinator.requestState,
    selectedProviderKey: result.plan?.selectedProviderKey ?? null,
    capabilityId: result.plan?.capabilityId ?? null,
    planAccepted: result.planValidation.accepted,
    planReasons: result.planValidation.reasons,
    toolCalls: result.toolCalls.map((t) => ({
      name: t.name,
      ok: t.ok,
      errorCode: t.errorCode ?? null,
      summary: t.summary,
    })),
    draftHireOk: result.draftHire?.ok ?? null,
    activeApprovalCreated:
      result.draftHire && "activeApprovalCreated" in result.draftHire
        ? result.draftHire.activeApprovalCreated
        : null,
    bounds: result.bounds,
    estimatedCostUsd: result.bounds.estimatedCostUsd,
    estimatedCostCrossCheck: estimateGpt41MiniCostUsd({
      inputTokens: result.bounds.cumulativeInputTokens,
      outputTokens: result.bounds.cumulativeOutputTokens,
      cachedInputTokens: result.bounds.cumulativeCachedInputTokens,
    }),
    safety: result.safety,
    fallbackReason: result.fallbackReason,
    notes: result.notes,
    withinAuthorizedCeilings: {
      modelRequests: result.bounds.modelRequests <= 4,
      toolCalls: result.bounds.toolCalls <= 6,
      draftHires: result.bounds.draftHires <= 1,
      inputTokens: result.bounds.cumulativeInputTokens <= 20_000,
      outputTokens: result.bounds.cumulativeOutputTokens <= 6_000,
      estimatedCostUsd: result.bounds.estimatedCostUsd <= 0.1,
      elapsedMs: result.bounds.elapsedMs <= 45_000,
    },
  };

  // Never include key material
  const serialized = JSON.stringify(evidence, null, 2);
  if (/\bsk-[a-zA-Z0-9]{8,}\b/.test(serialized)) {
    console.error("REFUSING to write evidence — secret-like token detected");
    process.exitCode = 1;
    return;
  }

  const evidencePath = join(
    process.cwd(),
    "docs/day10/evidence/d102b/real-openai-verification.json",
  );
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${serialized}\n`, "utf8");
  console.log(`evidence_written=${evidencePath}`);
  console.log(serialized);

  const ok =
    result.safety.openAiApiCalled === true &&
    result.transportKind === "openai" &&
    result.bounds.modelRequests <= 4 &&
    result.bounds.toolCalls <= 6 &&
    result.bounds.draftHires <= 1 &&
    result.bounds.cumulativeInputTokens <= 20_000 &&
    result.bounds.cumulativeOutputTokens <= 6_000 &&
    result.bounds.estimatedCostUsd <= 0.1 &&
    result.safety.liveGateOpen === false &&
    result.safety.paymentReady === false &&
    result.safety.signingPerformed === false &&
    result.safety.providerIoPerformed === false;

  if (!ok) {
    console.error("D10.2-B verify FAILED safety/bounds checks");
    process.exitCode = 1;
    return;
  }

  console.log("D10.2-B verify: invocation completed within authorized ceilings");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
