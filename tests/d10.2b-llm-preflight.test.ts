/**
 * D10.2-B — Offline preflight matrix (scripted transport only).
 * STRICTLY_OFFLINE / NO_PROVIDER_IO / NO_OPENAI_API / NO_SIGNING / NO_PAYMENT.
 */

import { describe, expect, it } from "vitest";
import { detectIntentKind } from "../src/hiring/capability-coordinator.ts";
import {
  AGENTHIRE_LLM_MODE_ENV,
  DEFAULT_AGENTHIRE_OPENAI_MODEL,
  estimateGpt41MiniCostUsd,
  GPT_41_MINI_STANDARD_PRICING_USD_PER_1M,
  LLM_COORDINATOR_BOUNDS,
  REQUIRED_STAGE_B_MODEL,
  STAGE_B_BUDGET_ATOMIC,
  STAGE_B_SCENARIO_ID,
  STAGE_B_SCENARIO_NL,
  STAGE_B_SCENARIO_STRUCTURED,
  createOfflineDemoTransport,
  createScriptedTransport,
  isStageBLiveAuthorized,
  isStageCLiveAuthorized,
  loadLlmConfig,
  runLlmCoordinator,
} from "../src/hiring/llm/index.ts";

const repoRoot = process.cwd();

describe("D10.2-B bounds + pricing", () => {
  it("pins cumulative D10.2-B ceilings", () => {
    expect(LLM_COORDINATOR_BOUNDS).toEqual({
      maxModelRequests: 4,
      maxToolCalls: 6,
      maxDraftHires: 1,
      maxOutputTokens: 1500,
      maxNaturalLanguageChars: 4000,
      maxCumulativeInputTokens: 20_000,
      maxCumulativeOutputTokens: 6_000,
      maxEstimatedCostUsd: 0.1,
      overallTimeoutMs: 45_000,
      requestTimeoutMs: 15_000,
      maxRetries: 0,
    });
    expect(REQUIRED_STAGE_B_MODEL).toBe("gpt-5.4-mini");
    expect(DEFAULT_AGENTHIRE_OPENAI_MODEL).toBe("gpt-5.4-mini");
    expect(GPT_41_MINI_STANDARD_PRICING_USD_PER_1M.input).toBe(0.75);
    expect(GPT_41_MINI_STANDARD_PRICING_USD_PER_1M.output).toBe(4.5);
  });

  it("estimates cost at official standard rates", () => {
    // 10k in + 1k out @ gpt-5.4-mini = 0.0075 + 0.0045 = 0.012
    const cost = estimateGpt41MiniCostUsd({
      inputTokens: 10_000,
      outputTokens: 1_000,
    });
    expect(cost).toBeCloseTo(0.012, 6);
    expect(cost).toBeLessThanOrEqual(0.1);
  });
});

describe("D10.2-B shareable config hygiene", () => {
  it("exposes apiKeyConfigured boolean only (no fingerprint)", () => {
    const cfg = loadLlmConfig({
      [AGENTHIRE_LLM_MODE_ENV]: "openai",
      OPENAI_API_KEY: "sk-test-secret-value-123456",
      AGENTHIRE_OPENAI_MODEL: "gpt-5.4-mini",
    });
    expect(cfg.apiKeyConfigured).toBe(true);
    expect(cfg.hasApiKey).toBe(true);
    const json = JSON.stringify(cfg);
    expect(json).not.toContain("sk-test-secret");
    expect(json).not.toContain("fingerprint");
    expect(json).not.toContain("sha256-prefix");
    expect("apiKeyFingerprint" in cfg).toBe(false);
  });

  it("isStageBLiveAuthorized requires exact YES", () => {
    expect(isStageBLiveAuthorized({})).toBe(false);
    expect(
      isStageBLiveAuthorized({ AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI: "yes" }),
    ).toBe(false);
    expect(
      isStageBLiveAuthorized({ AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI: "YES" }),
    ).toBe(true);
  });

  it("isStageCLiveAuthorized requires exact YES and ignores B switch", () => {
    expect(isStageCLiveAuthorized({})).toBe(false);
    expect(
      isStageCLiveAuthorized({ AGENTHIRE_D102C_AUTHORIZE_LIVE_OPENAI: "yes" }),
    ).toBe(false);
    expect(
      isStageCLiveAuthorized({ AGENTHIRE_D102B_AUTHORIZE_LIVE_OPENAI: "YES" }),
    ).toBe(false);
    expect(
      isStageCLiveAuthorized({ AGENTHIRE_D102C_AUTHORIZE_LIVE_OPENAI: "YES" }),
    ).toBe(true);
  });
});

describe("D10.2-B semantic routing preflight", () => {
  it("keyword detectIntentKind is unknown for Stage B NL (LLM must route)", () => {
    expect(detectIntentKind(STAGE_B_SCENARIO_NL)).toBe("unknown");
    expect(STAGE_B_SCENARIO_ID).toBe("json-validation-semantic");
    expect(STAGE_B_BUDGET_ATOMIC).toBe(10_000);
  });

  it("scripted json-validation-semantic routes to Agent402 via tools", async () => {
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
        repoRoot,
        transport: createOfflineDemoTransport("json-validation-semantic"),
        config: {
          ...loadLlmConfig({}),
          mode: "openai",
          apiKeyConfigured: false,
        },
        allowLiveOpenAi: false,
      },
    );

    expect(result.routingKind).toBe("llm");
    expect(result.transportKind).toBe("scripted");
    expect(result.safety.openAiApiCalled).toBe(false);
    expect(result.plan?.intentKind).toBe("json-validation");
    expect(result.coordinator.detectedIntent).toBe("json-validation");
    expect(result.draftHire?.ok).toBe(true);
    if (result.draftHire?.ok) {
      expect(result.draftHire.activeApprovalCreated).toBe(false);
    }
    expect(result.toolCalls.some((t) => t.name === "discoverProviders")).toBe(
      true,
    );
    expect(result.toolCalls.some((t) => t.name === "prepareHire")).toBe(true);
    expect(result.bounds.modelRequests).toBeLessThanOrEqual(4);
    expect(result.bounds.toolCalls).toBeLessThanOrEqual(6);
    expect(result.bounds.draftHires).toBe(1);
    expect(result.bounds.estimatedCostUsd).toBe(0);
    expect(result.safety.liveGateOpen).toBe(false);
    expect(result.safety.paymentReady).toBe(false);
    expect(result.safety.signingPerformed).toBe(false);
    expect(result.safety.providerIoPerformed).toBe(false);
  });
});

describe("D10.2-B cumulative token/cost enforcement (scripted)", () => {
  it("truncates when cumulative input tokens exceed ceiling", async () => {
    const result = await runLlmCoordinator(
      { text: "payload structure contract check please" },
      {
        repoRoot,
        transport: createScriptedTransport([
          {
            type: "function_calls",
            calls: [
              {
                name: "discoverProviders",
                arguments: { query: "json", intentKind: "json-validation" },
              },
            ],
            usage: { input_tokens: 19_500, output_tokens: 50 },
          },
          {
            type: "final_plan",
            plan: {
              intentKind: "json-validation",
              capabilityId: "cap:agent402-json-validation@1.0",
              selectedProviderKey: "eip155:8453/agent402/94639",
              inputSource: "none",
              missingInputs: [],
              candidateProviderKeys: [],
              extractedInputsJson: null,
              shouldPrepareHire: false,
              rationale: "should not reach if cost/tokens trip",
              confidence: "low",
            },
            usage: { input_tokens: 1500, output_tokens: 100 },
          },
        ]),
        config: { ...loadLlmConfig({}), mode: "openai" },
        bounds: {
          maxCumulativeInputTokens: 20_000,
          maxEstimatedCostUsd: 0.1,
        },
      },
    );

    // Pre-dispatch reservation stops before a second attempt that would exceed.
    expect(result.bounds.cumulativeInputTokens).toBe(19_500);
    expect(result.bounds.truncated).toBe(true);
    expect(result.bounds.truncateReason).toBe("max_cumulative_input_tokens");
    expect(result.bounds.modelRequests).toBe(1);
    expect(result.safety.openAiApiCalled).toBe(false);
  });

  it("truncates when estimated cost exceeds $0.10", async () => {
    // 200k input @ $0.75/1M = $0.15; 20k output @ $4.50/1M = $0.09 → $0.24 > $0.10
    const result = await runLlmCoordinator(
      { text: "payload structure contract check please" },
      {
        repoRoot,
        transport: createScriptedTransport([
          {
            type: "final_plan",
            plan: {
              intentKind: "unknown",
              capabilityId: null,
              selectedProviderKey: null,
              inputSource: "none",
              missingInputs: [],
              candidateProviderKeys: [],
              extractedInputsJson: null,
              shouldPrepareHire: false,
              rationale: "cost trip",
              confidence: "low",
            },
            usage: { input_tokens: 200_000, output_tokens: 20_000 },
          },
        ]),
        config: { ...loadLlmConfig({}), mode: "openai" },
      },
    );
    expect(result.bounds.estimatedCostUsd).toBeGreaterThan(0.1);
    expect(result.bounds.truncated).toBe(true);
    expect(
      result.bounds.truncateReason === "max_estimated_cost_usd" ||
        result.bounds.truncateReason === "max_cumulative_input_tokens" ||
        result.bounds.truncateReason === "max_cumulative_output_tokens",
    ).toBe(true);
  });
});

describe("D10.2-B safety coverage matrix (offline)", () => {
  it("never opens live gate / payment / signing on LLM path", async () => {
    const result = await runLlmCoordinator(
      {
        text: STAGE_B_SCENARIO_NL,
        structuredInputs: {
          data: { age: 30 },
          schema: {
            type: "object",
            properties: { age: { type: "integer" } },
            required: ["age"],
          },
        },
      },
      {
        repoRoot,
        transport: createOfflineDemoTransport("json-validation-semantic"),
        config: { ...loadLlmConfig({}), mode: "openai" },
      },
    );
    expect(result.safety).toEqual({
      liveGateOpen: false,
      optionBActive: false,
      paymentReady: false,
      signingPerformed: false,
      keysExposed: false,
      providerIoPerformed: false,
      openAiApiCalled: false,
    });
    const json = JSON.stringify(result);
    expect(json).not.toMatch(/\bsk-[a-zA-Z0-9]{8,}\b/);
    expect(json).not.toMatch(/apiKeyFingerprint/i);
    expect(json).not.toMatch(/sha256-prefix:/i);
  });
});
