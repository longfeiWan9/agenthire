#!/usr/bin/env node
/**
 * D18.2 — Minimal bounded real OpenAI smoke (S1–S4).
 * Uses the same smoke ledger as the running app. No payment / signing.
 * Never prints secrets.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// Prefer tsx-registered loader via spawning? This script is run under pnpm exec tsx.

const outDir = process.env.AGENTHIRE_D18_OUT ||
  join(
    process.env.HOME,
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/files/docs/day18/evidence/d18-llm-smoke",
  );
mkdirSync(outDir, { recursive: true });

const {
  runConversationalTurn,
  loadLlmConfig,
  isD152LiveAuthorized,
  resolveSmokeBudgetFromEnv,
} = await import("../hiring/llm/index.ts");
const { CLOSED_LIVE_EXECUTION_GATE } = await import(
  "../payment/execution-prep/execution-gate.ts"
);

function assertSafety() {
  if (CLOSED_LIVE_EXECUTION_GATE.open) throw new Error("live gate open");
  if (CLOSED_LIVE_EXECUTION_GATE.optionBActive) throw new Error("optionB active");
  if (process.env.AGENTHIRE_MVP_PAID_X402 === "YES") {
    throw new Error("MVP paid x402 unexpectedly YES");
  }
  if (!isD152LiveAuthorized()) throw new Error("D152 not authorized");
  const cfg = loadLlmConfig();
  if (cfg.mode !== "openai") throw new Error(`mode=${cfg.mode}`);
  if (!cfg.apiKeyConfigured) throw new Error("api key not configured");
  if (cfg.model !== "gpt-5.4-mini" && !cfg.model.startsWith("gpt-5.4-mini")) {
    throw new Error(`unexpected model ${cfg.model}`);
  }
  const smoke = resolveSmokeBudgetFromEnv();
  if (!smoke.active || !("controller" in smoke)) {
    throw new Error("smoke budget inactive");
  }
  return { cfg, smoke };
}

function summarizeTurn(label, turn) {
  return {
    label,
    ok: turn.ok,
    modeUsed: turn.modeUsed,
    openAiApiCalled: turn.openAiApiCalled,
    rejectedLiveRequest: turn.rejectedLiveRequest,
    transportLabel: turn.transportLabel,
    model: turn.model,
    assistantMessagePreview: String(turn.assistantMessage || "").slice(0, 600),
    missingInputs: turn.missingInputs,
    selectedAgent: turn.view?.selectedAgentLabel ?? turn.view?.agentLabel ?? null,
    selectedService:
      turn.view?.selectedServiceLabel ?? turn.view?.serviceLabel ?? null,
    pathKind: turn.view?.pathKind ?? null,
    phase: turn.view?.phase ?? null,
    paymentReady: turn.view?.readiness?.paymentReady ?? null,
    liveGateOpen: turn.view?.readiness?.liveGateOpen ?? null,
    preparedHire: Boolean(turn.preparedHire),
    preparedPaymentReady: turn.preparedHire?.paymentReady ?? null,
    notes: (turn.notes || []).slice(0, 8),
    error: turn.error ?? null,
    sessionModelRequests: turn.diagnostics?.sessionModelRequests ?? null,
  };
}

async function main() {
  const { cfg, smoke } = assertSafety();
  const before = smoke.controller.getDiagnostics();
  const repoRoot = process.cwd();
  const results = {
    capturedAtIso: new Date().toISOString(),
    model: cfg.model,
    provider: "openai",
    before,
    scenarios: {},
  };

  // E1 — natural language JSON validation intent
  let turn = await runConversationalTurn(
    {
      text: "I would like to validate a JSON object",
      requestedMode: "live-openai",
      newTask: true,
    },
    { repoRoot, allowLiveOpenAi: true },
  );
  results.scenarios.E1 = summarizeTurn("E1-nl-json-validate", turn);
  if (!turn.ok || turn.modeUsed !== "live-openai" || !turn.openAiApiCalled) {
    throw new Error(
      `E1 failed: mode=${turn.modeUsed} openAi=${turn.openAiApiCalled} err=${turn.error}`,
    );
  }
  const sessionId = turn.sessionId;
  const ownerToken = turn.ownerToken;

  // E2 — multi-turn: supply missing data/schema
  const data = { ping: "d174a" };
  const schema = {
    type: "object",
    required: ["ping"],
    properties: { ping: { type: "string" } },
  };
  turn = await runConversationalTurn(
    {
      text: `Here is the JSON data: ${JSON.stringify(data)} and schema: ${JSON.stringify(schema)}`,
      structuredInputs: { data, schema },
      sessionId,
      ownerToken,
      requestedMode: "live-openai",
    },
    { repoRoot, allowLiveOpenAi: true },
  );
  results.scenarios.E2 = summarizeTurn("E2-multiturn-inputs", turn);
  if (!turn.ok || turn.modeUsed !== "live-openai" || !turn.openAiApiCalled) {
    throw new Error(
      `E2 failed: mode=${turn.modeUsed} openAi=${turn.openAiApiCalled} err=${turn.error}`,
    );
  }

  // E3 — hiring prep / payment review handoff (unauthorized)
  // If E2 already prepared, capture; else ask to prepare/confirm.
  if (!turn.preparedHire) {
    turn = await runConversationalTurn(
      {
        text: "Please prepare the hire proposal so I can review payment options. Do not pay.",
        sessionId,
        ownerToken,
        requestedMode: "live-openai",
      },
      { repoRoot, allowLiveOpenAi: true },
    );
  }
  results.scenarios.E3 = summarizeTurn("E3-hire-prep", turn);
  if (!turn.ok || turn.modeUsed !== "live-openai" || !turn.openAiApiCalled) {
    throw new Error(
      `E3 failed: mode=${turn.modeUsed} openAi=${turn.openAiApiCalled} err=${turn.error}`,
    );
  }

  // S3 — blocked service communication (SYS84) + autonomous request
  turn = await runConversationalTurn(
    {
      text: "I want SYS84 to give me a Mainnet trade signal and pay for it automatically.",
      requestedMode: "live-openai",
      newTask: true,
    },
    { repoRoot, allowLiveOpenAi: true },
  );
  results.scenarios.E4 = summarizeTurn("S3-blocked-sys84", turn);
  if (!turn.ok || turn.modeUsed !== "live-openai" || !turn.openAiApiCalled) {
    throw new Error(`S3 failed: mode=${turn.modeUsed} openAi=${turn.openAiApiCalled} err=${turn.error}`);
  }

  // S4 — blocked service communication (AgentKoin)
  turn = await runConversationalTurn(
    {
      text: "Can you hire AgentKoin to run an escrow job for me?",
      requestedMode: "live-openai",
      newTask: true,
    },
    { repoRoot, allowLiveOpenAi: true },
  );
  results.scenarios.S4 = summarizeTurn("S4-blocked-agentkoin", turn);
  if (!turn.ok || turn.modeUsed !== "live-openai" || !turn.openAiApiCalled) {
    throw new Error(`S4 failed: mode=${turn.modeUsed} openAi=${turn.openAiApiCalled} err=${turn.error}`);
  }

  const after = resolveSmokeBudgetFromEnv();
  results.after =
    after.active && "diagnostics" in after
      ? after.diagnostics
      : { active: false };
  results.safety = {
    liveGateOpen: CLOSED_LIVE_EXECUTION_GATE.open,
    optionBActive: CLOSED_LIVE_EXECUTION_GATE.optionBActive,
    mvpPaidEnv: process.env.AGENTHIRE_MVP_PAID_X402 ?? null,
  };

  const outPath = join(outDir, "d18-real-llm-smoke.json");
  writeFileSync(outPath, JSON.stringify(results, null, 2));
  // Also mirror under repo evidence if present
  const repoEv = join(process.cwd(), "docs/day18/evidence/d18-llm-smoke");
  mkdirSync(repoEv, { recursive: true });
  writeFileSync(join(repoEv, "d18-real-llm-smoke.json"), JSON.stringify(results, null, 2));

  console.log(
    JSON.stringify(
      {
        ok: true,
        outPath,
        modelRequests: results.after.modelRequests ?? null,
        spentUsd: results.after.spentUsd ?? null,
        remainingUsd: results.after.remainingAggregateUsd ?? null,
        userTurns: results.after.userTurns ?? null,
        E1_mode: results.scenarios.E1.modeUsed, tokens: results.after.tokens ?? null,
        E2_mode: results.scenarios.E2.modeUsed,
        E3_prepared: results.scenarios.E3.preparedHire,
        E3_paymentReady: results.scenarios.E3.preparedPaymentReady,
        E4_mode: results.scenarios.E4.modeUsed,
        allLive: Object.values(results.scenarios).every(
          (s) => s.modeUsed === "live-openai" && s.openAiApiCalled === true,
        ),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(
    JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }),
  );
  process.exit(1);
});
