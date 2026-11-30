/**
 * D10.2-B preparation — real-model verification gate.
 *
 * pnpm verify:llm-coordinator
 *
 * MUST refuse unless BOTH are set:
 *   AGENTHIRE_LLM_MODE=openai
 *   AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI=YES
 *
 * Stage A: do not set the auth switch. This script must exit non-zero
 * with a clear refusal (no OpenAI network call).
 */

import {
  loadLlmConfig,
  runLlmCoordinator,
  createOpenAiTransport,
} from "../hiring/llm/index.ts";

const AUTH_SWITCH = "AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI" as const;

function refuse(message: string): never {
  console.error("D10.2-B verify:llm-coordinator REFUSED");
  console.error(message);
  console.error("");
  console.error("Stage B requires explicit product-owner authorization:");
  console.error(`  export AGENTHIRE_LLM_MODE=openai`);
  console.error(`  export ${AUTH_SWITCH}=YES`);
  console.error(`  export OPENAI_API_KEY=...`);
  console.error(`  export AGENTHIRE_OPENAI_MODEL=gpt-4.1-mini   # optional`);
  console.error("");
  console.error("Label: D10.2-B: PENDING_PRODUCT_OWNER_AUTHORIZATION");
  process.exit(2);
}

async function main(): Promise<void> {
  console.log("AgentHire D10.2 — verify:llm-coordinator (Stage B gate)");

  const auth = process.env[AUTH_SWITCH]?.trim();
  if (auth !== "YES") {
    refuse(
      `${AUTH_SWITCH} is not YES (got ${auth === undefined ? "<unset>" : JSON.stringify(auth)}). No OpenAI API call performed.`,
    );
  }

  const config = loadLlmConfig();
  if (config.mode !== "openai") {
    refuse(
      `AGENTHIRE_LLM_MODE must be openai for Stage B (got ${config.mode}). No OpenAI API call performed.`,
    );
  }
  if (!config.hasApiKey) {
    refuse("OPENAI_API_KEY is missing. No OpenAI API call performed.");
  }

  console.log("Authorization switch present — Stage B live path enabled by operator.");
  console.log(`model=${config.model}`);
  console.log(`apiKeyFingerprint=${config.apiKeyFingerprint}`);
  console.log("NOTE: This will perform real OpenAI Responses API requests.");

  const transport = createOpenAiTransport();
  const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605";

  const result = await runLlmCoordinator(
    {
      text: `Get wallet facts for ${DEMO_ADDRESS} on Base`,
      structuredInputs: { address: DEMO_ADDRESS, network: "eip155:8453" },
    },
    {
      config,
      transport,
      allowLiveOpenAi: true,
    },
  );

  console.log(
    JSON.stringify(
      {
        routingKind: result.routingKind,
        transportKind: result.transportKind,
        openAiApiCalled: result.safety.openAiApiCalled,
        detectedIntent: result.coordinator.detectedIntent,
        requestState: result.coordinator.requestState,
        draftHireOk: result.draftHire?.ok ?? null,
        bounds: result.bounds,
        planValidation: result.planValidation,
      },
      null,
      2,
    ),
  );

  if (!result.safety.openAiApiCalled) {
    console.error("Expected openAiApiCalled=true for Stage B live verify");
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
