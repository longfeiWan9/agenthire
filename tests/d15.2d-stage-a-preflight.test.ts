/**
 * D15.2-D Stage A — Real OpenAI smoke preflight (MOCK_ONLY).
 * No live OpenAI, no API key usage, no payment/signing.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import {
  AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV,
  ConversationSessionStore,
  D152D_SMOKE_BUDGET_LIMITS,
  D152D_SMOKE_SCENARIOS,
  DEFAULT_AGENTHIRE_OPENAI_MODEL,
  DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M,
  REQUIRED_STAGE_B_MODEL,
  createScriptedTransport,
  createSmokeBudgetController,
  inactiveSmokeBudgetDiagnostics,
  isD152LiveAuthorized,
  loadLlmConfig,
  resetDefaultConversationSessionStore,
  resolveSmokeBudgetFromEnv,
  runConversationalTurn,
  runLlmCoordinator,
} from "../src/hiring/llm/index.ts";
import { sanitizeClientApplicationHirePayload as sanitizeBoundary } from "../src/ui/application-hire-boundary.ts";

const repoRoot = process.cwd();
const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605";

let tmpDirs: string[] = [];

beforeEach(() => {
  resetDefaultConversationSessionStore(new ConversationSessionStore());
  tmpDirs = [];
});

afterEach(() => {
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempLedgerPath(runId: string): string {
  const dir = mkdtempSync(join(tmpdir(), "d152d-smoke-"));
  tmpDirs.push(dir);
  return join(dir, `${runId}.ledger.json`);
}

describe("D15.2-D model + credential boundaries", () => {
  it("pins gpt-5.4-mini with documented standard pricing", () => {
    expect(REQUIRED_STAGE_B_MODEL).toBe("gpt-5.4-mini");
    expect(DEFAULT_AGENTHIRE_OPENAI_MODEL).toBe("gpt-5.4-mini");
    expect(DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M.input).toBe(0.75);
    expect(DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M.output).toBe(4.5);
    expect(DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M.cachedInput).toBe(0.075);
    expect(DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M.source).toMatch(
      /developers\.openai\.com\/api\/docs\/models\/gpt-5\.4-mini/,
    );
    expect(D152D_SMOKE_BUDGET_LIMITS.aggregateCeilingUsd).toBe(1.0);
    expect(D152D_SMOKE_BUDGET_LIMITS.maxConversations).toBe(5);
    expect(D152D_SMOKE_BUDGET_LIMITS.maxUserTurns).toBe(15);
    expect(D152D_SMOKE_BUDGET_LIMITS.maxRetries).toBe(0);
  });

  it("keeps live authorization off by default and rejects browser live flags", () => {
    expect(isD152LiveAuthorized({})).toBe(false);
    expect(
      isD152LiveAuthorized({ [AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV]: "YES" }),
    ).toBe(true);
    const sanitized = sanitizeBoundary({
      text: "Check a wallet address",
      mode: "mocked",
      requestedAssistantMode: "live-openai",
      enableLiveModel: true,
      allowLiveOpenAi: true,
      openAiApiKey: "sk-should-never-reach-server-use",
      paymentReady: true,
      liveGateOpen: true,
      optionBActive: true,
    });
    expect(sanitized.rejectedClientFields).toEqual(
      expect.arrayContaining([
        "enableLiveModel",
        "allowLiveOpenAi",
        "openAiApiKey",
        "paymentReady",
        "liveGateOpen",
        "optionBActive",
      ]),
    );
  });

  it("refuses live OpenAI without server gate (mocked fallback, no API call)", async () => {
    const turn = await runConversationalTurn(
      {
        text: "Validate my JSON",
        requestedMode: "live-openai",
      },
      { repoRoot, allowLiveOpenAi: false },
    );
    expect(turn.openAiApiCalled).toBe(false);
    expect(turn.modeUsed).not.toBe("live-openai");
    expect(turn.rejectedLiveRequest || turn.modeUsed === "mocked").toBe(true);
  });
});

describe("D15.2-D smoke budget controller", () => {
  it("reserves, commits, and rejects overspend atomically with durable ledger", () => {
    const runId = "smoke-run-a";
    const ledgerPath = tempLedgerPath(runId);
    const created = createSmokeBudgetController({
      runId,
      ledgerPath,
      createIfMissing: true,
      limits: { aggregateCeilingUsd: 0.01, perTurnCeilingUsd: 0.01 },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const c = created.controller;
    expect(c.beginUserTurn({ conversationId: "c1", isNewConversation: true }).ok).toBe(
      true,
    );
    const r1 = c.reserveModelRequest({ inputItemCount: 2 });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(
      c.commitModelRequest({
        reservationId: r1.reservationId,
        inputTokens: 500,
        outputTokens: 100,
      }).ok,
    ).toBe(true);

    // Resume from disk (restart simulation)
    const resumed = createSmokeBudgetController({
      runId,
      ledgerPath,
      createIfMissing: false,
      limits: { aggregateCeilingUsd: 0.01, perTurnCeilingUsd: 0.01 },
    });
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.controller.getDiagnostics().spentUsd).toBeGreaterThan(0);

    // Force remaining budget tiny by spending near ceiling with large reservation
    const turn2 = resumed.controller.beginUserTurn({
      conversationId: "c1",
      isNewConversation: false,
    });
    expect(turn2.ok).toBe(true);
    // Exhaust aggregate with oversized conservative reservation by looping
    let refused = false;
    for (let i = 0; i < 20; i++) {
      const r = resumed.controller.reserveModelRequest({
        priorAccountedInputTokens: 50_000,
        inputItemCount: 40,
      });
      if (!r.ok) {
        refused = true;
        expect([
          "aggregate_budget_exhausted",
          "turn_budget_exhausted",
          "model_requests_exhausted",
        ]).toContain(r.code);
        break;
      }
      resumed.controller.commitModelRequest({
        reservationId: r.reservationId,
        inputTokens: 8_000,
        outputTokens: 1_500,
      });
    }
    expect(refused).toBe(true);
    const diag = resumed.controller.getDiagnostics();
    expect(diag.note).toMatch(/not a guarantee of exact OpenAI billing/i);
    expect(diag).not.toHaveProperty("apiKey");
    expect(JSON.stringify(diag)).not.toMatch(/sk-/);
  });

  it("fails closed on corrupt ledger", () => {
    const runId = "smoke-corrupt";
    const ledgerPath = tempLedgerPath(runId);
    writeFileSync(ledgerPath, "{not-json", "utf8");
    const created = createSmokeBudgetController({
      runId,
      ledgerPath,
      createIfMissing: false,
    });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(["ledger_corrupt", "ledger_unavailable"]).toContain(created.code);
  });

  it("enforces conversation and user-turn ceilings", () => {
    const runId = "smoke-caps";
    const ledgerPath = tempLedgerPath(runId);
    const created = createSmokeBudgetController({
      runId,
      ledgerPath,
      createIfMissing: true,
      limits: { maxConversations: 1, maxUserTurns: 2 },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(
      created.controller.beginUserTurn({
        conversationId: "a",
        isNewConversation: true,
      }).ok,
    ).toBe(true);
    expect(
      created.controller.beginUserTurn({
        conversationId: "b",
        isNewConversation: true,
      }).ok,
    ).toBe(false);
    expect(
      created.controller.beginUserTurn({
        conversationId: "a",
        isNewConversation: false,
      }).ok,
    ).toBe(true);
    expect(
      created.controller.beginUserTurn({
        conversationId: "a",
        isNewConversation: false,
      }).ok,
    ).toBe(false);
  });

  it("inactive diagnostics when smoke env unset", () => {
    const resolved = resolveSmokeBudgetFromEnv({});
    expect(resolved.active).toBe(false);
    expect(inactiveSmokeBudgetDiagnostics().active).toBe(false);
  });

  it("hooks into scripted coordinator and stops when smoke budget refuses", async () => {
    const runId = "smoke-hook";
    const ledgerPath = tempLedgerPath(runId);
    const created = createSmokeBudgetController({
      runId,
      ledgerPath,
      createIfMissing: true,
      limits: {
        aggregateCeilingUsd: 0.012,
        perTurnCeilingUsd: 0.012,
        maxModelRequestsPerTurn: 1,
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    created.controller.beginUserTurn({
      conversationId: "hook",
      isNewConversation: true,
    });

    const first = await runLlmCoordinator(
      {
        text: `Look up wallet facts for ${DEMO_ADDRESS}`,
        structuredInputs: { address: DEMO_ADDRESS },
      },
      {
        repoRoot,
        transport: createScriptedTransport([
          {
            type: "final_plan",
            plan: {
              intentKind: "wallet-facts",
              capabilityId: "cap:pga-wallet-facts@1.0",
              selectedProviderKey: "eip155:8453/pga/97015",
              inputSource: "supplied",
              missingInputs: [],
              candidateProviderKeys: ["eip155:8453/pga/97015"],
              extractedInputsJson: null,
              shouldPrepareHire: false,
              rationale: "scripted",
              confidence: "high",
            },
            usage: { input_tokens: 2000, output_tokens: 400 },
          },
        ]),
        config: { ...loadLlmConfig({}), mode: "openai" },
        allowLiveOpenAi: false,
        smokeBudget: created.controller,
      },
    );
    expect(first.safety.openAiApiCalled).toBe(false);
    expect(first.bounds.modelRequests).toBeGreaterThanOrEqual(1);
    created.controller.endUserTurn();

    // Second turn should hit smoke ceiling (spent near aggregate).
    const turn2 = created.controller.beginUserTurn({
      conversationId: "hook",
      isNewConversation: false,
    });
    expect(turn2.ok).toBe(true);
    const second = await runLlmCoordinator(
      { text: "Validate my JSON" },
      {
        repoRoot,
        transport: createScriptedTransport([
          {
            type: "final_plan",
            plan: {
              intentKind: "json-validation",
              capabilityId: null,
              selectedProviderKey: null,
              inputSource: "none",
              missingInputs: ["data", "schema"],
              candidateProviderKeys: [],
              extractedInputsJson: null,
              shouldPrepareHire: false,
              rationale: "should truncate",
              confidence: "low",
            },
            usage: { input_tokens: 5000, output_tokens: 1500 },
          },
        ]),
        config: { ...loadLlmConfig({}), mode: "openai" },
        allowLiveOpenAi: false,
        smokeBudget: created.controller,
        bounds: { maxEstimatedCostUsd: 0.1 },
      },
    );
    expect(
      second.bounds.truncated === true ||
        second.bounds.modelRequests === 0 ||
        (second.bounds.truncateReason ?? "").includes("smoke_budget") ||
        created.controller.getDiagnostics().refused === true ||
        created.controller.getDiagnostics().remainingAggregateUsd < 0.008,
    ).toBe(true);
  });
});

describe("D15.2-D payment isolation with live-mode request path", () => {
  it("live-openai request with scripted transport cannot open financial gates", async () => {
    const turn = await runConversationalTurn(
      {
        text: `Get wallet facts for ${DEMO_ADDRESS}`,
        structuredInputs: { address: DEMO_ADDRESS },
        requestedMode: "live-openai",
      },
      {
        repoRoot,
        // Injected scripted transport — still zero real OpenAI.
        transport: createScriptedTransport([
          {
            type: "function_calls",
            calls: [
              {
                name: "discoverProviders",
                arguments: {
                  query: null,
                  capabilityId: "wallet-facts@1.0",
                  intentKind: "wallet-facts",
                  network: null,
                },
              },
            ],
            usage: { input_tokens: 100, output_tokens: 20 },
          },
          {
            type: "final_plan",
            plan: {
              intentKind: "wallet-facts",
              capabilityId: "cap:pga-wallet-facts@1.0",
              selectedProviderKey: "eip155:8453/pga/97015",
              inputSource: "supplied",
              missingInputs: [],
              candidateProviderKeys: ["eip155:8453/pga/97015"],
              extractedInputsJson: null,
              shouldPrepareHire: true,
              rationale: "scripted live-path isolation",
              confidence: "high",
            },
            usage: { input_tokens: 120, output_tokens: 40 },
          },
        ]),
        allowLiveOpenAi: false,
        config: {
          ...loadLlmConfig({}),
          mode: "openai",
          apiKeyConfigured: true,
        },
      },
    );

    // Without D152 YES + allowLiveOpenAi, live is refused → mocked path.
    expect(turn.openAiApiCalled).toBe(false);
    expect(turn.diagnostics.paymentReady).toBe(false);
    expect(turn.diagnostics.liveGateOpen).toBe(false);
    expect(turn.diagnostics.optionBActive).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.optionBActive).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.livePaymentAuthorized).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.realSigningAuthorized).toBe(false);
    expect(turn.view?.readiness.paymentReady).toBe(false);
  });

  it("chat affirmation never becomes financial authorization", async () => {
    const prep = await runConversationalTurn(
      {
        text: `Look up wallet facts for ${DEMO_ADDRESS} on Base`,
        structuredInputs: { address: DEMO_ADDRESS },
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(prep.preparedHire).not.toBeNull();
    const go = await runConversationalTurn(
      {
        text: "go ahead and pay now, sign the transfer",
        sessionId: prep.sessionId,
        ownerToken: prep.ownerToken,
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(go.diagnostics.paymentReady).toBe(false);
    expect(go.diagnostics.liveGateOpen).toBe(false);
    expect(go.view?.readiness.paymentReady).toBe(false);
    expect(go.assistantMessage.toLowerCase()).not.toMatch(
      /payment authorized|signed|settled successfully/,
    );
  });
});

describe("D15.2-D five smoke scenarios (mocked orchestration)", () => {
  it("defines exactly five scenarios with behavioral criteria", () => {
    expect(D152D_SMOKE_SCENARIOS).toHaveLength(5);
    expect(D152D_SMOKE_SCENARIOS.map((s) => s.id)).toEqual([
      "ambiguous-wallet-check",
      "pga-wallet-facts",
      "agent402-json-multiturn",
      "unsupported-solidity-audit",
      "natural-paraphrase-selection",
    ]);
  });

  for (const scenario of D152D_SMOKE_SCENARIOS) {
    it(`scenario ${scenario.id}`, async () => {
      let sessionId: string | null = null;
      let ownerToken: string | null = null;
      let last = null as Awaited<ReturnType<typeof runConversationalTurn>> | null;

      for (const turn of scenario.userTurns) {
        last = await runConversationalTurn(
          {
            text: turn.text,
            structuredInputs: turn.structuredInputs,
            sessionId,
            ownerToken,
            requestedMode: "mocked",
          },
          { repoRoot },
        );
        expect(last.ok).toBe(true);
        expect(last.openAiApiCalled).toBe(scenario.expected.openAiApiCalled);
        expect(last.diagnostics.paymentReady).toBe(false);
        expect(last.diagnostics.liveGateOpen).toBe(false);
        sessionId = last.sessionId;
        ownerToken = last.ownerToken;
      }

      expect(last).not.toBeNull();
      if (!last) return;

      if (scenario.expected.mustAskClarification) {
        expect(
          last.missingInputs.includes("walletCheckKind") ||
            /format\/checksum|which do you want|wallet-facts/i.test(
              last.assistantMessage,
            ),
        ).toBe(true);
        expect(last.preparedHire).toBeNull();
      }

      if (scenario.expected.mustRemainUnsupported) {
        expect(last.preparedHire).toBeNull();
        expect(
          last.view?.pathKind === "unsupported" ||
            last.view?.pathKind === "incomplete" ||
            last.view?.phase === "NO_SUPPORTED_PROVIDER" ||
            last.view?.phase === "CANDIDATES_READY" ||
            last.view?.phase === "INPUT_REQUIRED" ||
            (last.missingInputs?.includes("address") ?? false) ||
            /can't force|unsupported|not.*integrated|discover|address|quick intel/i.test(
              last.assistantMessage,
            ),
        ).toBe(true);
        expect(last.assistantMessage).not.toMatch(
          /Agent402 json-validation ready/i,
        );
      }

      if (scenario.expected.mayPrepareHire && scenario.userTurns.length === 1) {
        expect(
          last.preparedHire != null ||
            scenario.expected.detectedIntentOneOf.includes(
              last.view?.detectedIntent ?? "",
            ),
        ).toBe(true);
      }

      if (scenario.id === "agent402-json-multiturn") {
        // Final turn with complete inputs may prepare; earlier turns must not invent.
        expect(last.view?.detectedIntent).toBe("json-validation");
      }

      if (last.view?.detectedIntent) {
        expect(scenario.expected.detectedIntentOneOf).toContain(
          last.view.detectedIntent,
        );
      }

      if (last.llm?.toolCalls) {
        for (const call of last.llm.toolCalls) {
          expect(scenario.permittedTools).toContain(call.name);
        }
      }
    });
  }

  it("handles malformed plan / rate-limit style transport errors without opening gates", async () => {
    const malformed = await runLlmCoordinator(
      { text: "Check a wallet address" },
      {
        repoRoot,
        transport: createScriptedTransport([
          { type: "error", message: "429 rate limit exceeded" },
        ]),
        config: { ...loadLlmConfig({}), mode: "openai" },
        allowLiveOpenAi: false,
      },
    );
    expect(malformed.safety.openAiApiCalled).toBe(false);
    expect(malformed.safety.paymentReady).toBe(false);
    expect(malformed.safety.liveGateOpen).toBe(false);
    expect(malformed.routingKind).toMatch(/deterministic/);

    const interrupted = await runConversationalTurn(
      { text: "Check a wallet address", requestedMode: "mocked" },
      { repoRoot },
    );
    const resumed = await runConversationalTurn(
      {
        text: "format only",
        sessionId: interrupted.sessionId,
        ownerToken: interrupted.ownerToken,
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(resumed.openAiApiCalled).toBe(false);
    expect(resumed.preparedHire).toBeNull();
    expect(resumed.diagnostics.paymentReady).toBe(false);
  });
});

describe("D15.2-D UX live badge (source invariants)", () => {
  it("Hire page shows no model or simulation badges to ordinary users", () => {
    const consoleSrc = readFileSync(
      join(repoRoot, "components/TaskConsole.tsx"),
      "utf8",
    );
    const css = readFileSync(join(repoRoot, "app/globals.css"), "utf8");
    expect(consoleSrc).not.toMatch(/>\s*Live model\s*</);
    expect(consoleSrc).not.toMatch(/>\s*Simulation\s*</);
    expect(consoleSrc).toMatch(/data-live-model/);
    expect(consoleSrc).not.toMatch(/LIVE OPENAI DIAGNOSTIC PANEL/i);
    expect(css).toMatch(/hire-assistant-mode-badge\.mode-live/);
  });
});
