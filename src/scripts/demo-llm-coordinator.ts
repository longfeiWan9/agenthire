/**
 * D10.2-A — Offline LLM coordinator demo (scripted transport).
 *
 * pnpm demo:llm-coordinator
 * pnpm demo:llm-coordinator -- --scenario all
 * pnpm demo:llm-coordinator -- --scenario wallet-facts
 * pnpm demo:llm-coordinator -- --scenario paraphrase-wallet
 * pnpm demo:llm-coordinator -- --scenario json-validation
 * pnpm demo:llm-coordinator -- --scenario unintegrated
 * pnpm demo:llm-coordinator -- --scenario jambo
 * pnpm demo:llm-coordinator -- --scenario fallback
 *
 * SCRIPTED_OFFLINE_TRANSPORT — zero real OpenAI API requests.
 * NO_SIGNING / NO_LIVE_PAYMENT / NO_PROVIDER_IO / NO_RPC
 */

import {
  createOfflineDemoTransport,
  loadLlmConfig,
  runLlmCoordinator,
  type LlmCoordinatorResult,
} from "../hiring/llm/index.ts";

const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605" as const;

type Scenario =
  | "all"
  | "wallet-facts"
  | "paraphrase-wallet"
  | "json-validation"
  | "unintegrated"
  | "jambo"
  | "fallback";

function parseArgs(argv: string[]): { scenario: Scenario; json: boolean } {
  let scenario: Scenario = "all";
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--scenario") {
      scenario = (argv[++i] ?? "all") as Scenario;
    } else if (a.startsWith("--scenario=")) {
      scenario = a.slice("--scenario=".length) as Scenario;
    } else if (a === "--json") {
      json = true;
    }
  }
  return { scenario, json };
}

function section(title: string): void {
  console.log("");
  console.log(`=== ${title} ===`);
}

function summarize(result: LlmCoordinatorResult): Record<string, unknown> {
  return {
    routingKind: result.routingKind,
    transportKind: result.transportKind,
    model: result.model,
    detectedIntent: result.coordinator.detectedIntent,
    requestState: result.coordinator.requestState,
    planAccepted: result.planValidation.accepted,
    toolCalls: result.toolCalls.map((t) => `${t.name}:${t.ok ? "ok" : t.errorCode}`),
    draftHireOk: result.draftHire?.ok ?? null,
    activeApprovalCreated:
      result.draftHire && "activeApprovalCreated" in result.draftHire
        ? result.draftHire.activeApprovalCreated
        : null,
    safety: result.safety,
    bounds: result.bounds,
    fallbackReason: result.fallbackReason,
    openAiApiCalled: result.safety.openAiApiCalled,
  };
}

async function runScenario(
  name: Exclude<Scenario, "all">,
  repoRoot: string,
): Promise<LlmCoordinatorResult> {
  if (name === "fallback") {
    // Deterministic mode — no transport
    return runLlmCoordinator(
      { text: `Get wallet facts for ${DEMO_ADDRESS}` },
      {
        repoRoot,
        config: { ...loadLlmConfig(), mode: "deterministic" },
        allowLiveOpenAi: false,
      },
    );
  }

  const transport = createOfflineDemoTransport(name);

  const text =
    name === "paraphrase-wallet"
      ? `Could you look up ETH and USDC holdings plus account facts for ${DEMO_ADDRESS} on Base mainnet?`
      : name === "wallet-facts"
        ? `Get wallet facts for ${DEMO_ADDRESS}`
        : name === "json-validation"
          ? "Validate this JSON instance against the provided schema"
          : name === "unintegrated"
            ? "Analyze this smart contract for security risks"
            : "Show me the historical verified Jambo hire settlement";

  const structuredInputs =
    name === "json-validation"
      ? {
          data: { name: "Ada", age: 36 },
          schema: {
            type: "object",
            properties: {
              name: { type: "string" },
              age: { type: "number" },
            },
            required: ["name", "age"],
          },
        }
      : name === "wallet-facts" || name === "paraphrase-wallet"
        ? { address: DEMO_ADDRESS, network: "eip155:8453" }
        : undefined;

  return runLlmCoordinator(
    { text, structuredInputs },
    {
      repoRoot,
      transport,
      config: {
        ...loadLlmConfig(),
        mode: "openai",
        hasApiKey: false,
        apiKeyPresent: false,
        apiKeyFingerprint: null,
      },
      allowLiveOpenAi: false,
    },
  );
}

async function main(): Promise<void> {
  const { scenario, json } = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();

  console.log("AgentHire D10.2-A — demo:llm-coordinator");
  console.log("TRANSPORT=SCRIPTED_OFFLINE_TRANSPORT (labeled)");
  console.log("openAiApiCalled must remain false");
  console.log(`scenario=${scenario}`);

  const names: Exclude<Scenario, "all">[] =
    scenario === "all"
      ? [
          "wallet-facts",
          "paraphrase-wallet",
          "json-validation",
          "unintegrated",
          "jambo",
          "fallback",
        ]
      : [scenario];

  const results: { scenario: string; summary: Record<string, unknown> }[] = [];

  for (const name of names) {
    section(name);
    const result = await runScenario(name, repoRoot);
    const summary = summarize(result);
    results.push({ scenario: name, summary });
    if (json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(`routingKind=${summary.routingKind}`);
      console.log(`transportKind=${summary.transportKind}`);
      console.log(`intent=${summary.detectedIntent} state=${summary.requestState}`);
      console.log(`tools=${(summary.toolCalls as string[]).join(", ") || "(none)"}`);
      console.log(`draftHireOk=${summary.draftHireOk}`);
      console.log(`openAiApiCalled=${summary.openAiApiCalled}`);
      console.log(`fallbackReason=${summary.fallbackReason}`);
      if (result.safety.openAiApiCalled) {
        throw new Error("FATAL: demo contacted OpenAI — Stage A violation");
      }
      console.log("PASS");
    }
  }

  section("SUMMARY");
  console.log(
    JSON.stringify(
      {
        label: "D10.2-A SCRIPTED_OFFLINE_TRANSPORT",
        openAiApiCalled: false,
        scenarios: results,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
