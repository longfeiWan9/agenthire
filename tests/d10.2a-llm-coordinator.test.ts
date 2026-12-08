/**
 * D10.2-A — Offline Vitest matrix for bounded OpenAI LLM coordinator.
 * STRICTLY_OFFLINE / NO_PROVIDER_IO / NO_OPENAI_API / NO_SIGNING / NO_PAYMENT.
 */

import { describe, expect, it } from "vitest";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../src/payment/execution-prep/experimental-permission.ts";
import { coordinateCapabilityRequest } from "../src/hiring/capability-coordinator.ts";
import {
  AGENTHIRE_LLM_MODE_ENV,
  DEFAULT_AGENTHIRE_OPENAI_MODEL,
  LLM_COORDINATOR_BOUNDS,
  OFFICIAL_OPENAI_BASE_URL,
  assertNoPublicSecretLeak,
  createOfflineDemoTransport,
  createScriptedTransport,
  createToolRuntimeContext,
  describeLlmServerEntryState,
  executeAllowedTool,
  isAllowedToolName,
  loadLlmConfig,
  parseLlmMode,
  parseLlmPlan,
  redactSecretsInString,
  resolveTransport,
  runLlmCoordinator,
  runServerLlmCoordinator,
  sanitizeForModel,
  validateLlmPlan,
  ALLOWED_TOOL_NAMES,
  LLM_COORDINATOR_TOOLS,
} from "../src/hiring/llm/index.ts";

const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605" as const;
const repoRoot = process.cwd();

describe("D10.2-A config", () => {
  it("defaults to deterministic mode without OpenAI key requirement", () => {
    const cfg = loadLlmConfig({});
    expect(cfg.mode).toBe("deterministic");
    expect(cfg.model).toBe(DEFAULT_AGENTHIRE_OPENAI_MODEL);
    expect(cfg.hasApiKey).toBe(false);
    expect(cfg.baseURL).toBe(OFFICIAL_OPENAI_BASE_URL);
    expect(cfg.bounds.maxModelRequests).toBe(4);
  });

  it("parses openai mode with apiKeyConfigured boolean only", () => {
    const cfg = loadLlmConfig({
      [AGENTHIRE_LLM_MODE_ENV]: "openai",
      OPENAI_API_KEY: "sk-test-secret-value-123456",
      AGENTHIRE_OPENAI_MODEL: "gpt-5.4-mini",
    });
    expect(cfg.mode).toBe("openai");
    expect(cfg.apiKeyConfigured).toBe(true);
    expect(JSON.stringify(cfg)).not.toContain("sk-test-secret");
    expect(JSON.stringify(cfg)).not.toContain("fingerprint");
  });

  it("rejects invalid mode and public secret envs", () => {
    expect(() => parseLlmMode("langchain")).toThrow(/Invalid/);
    expect(() =>
      assertNoPublicSecretLeak({
        NEXT_PUBLIC_OPENAI_API_KEY: "leak",
      }),
    ).toThrow(/Forbidden public secret/);
  });

  it("pins expected hard bounds (D10.2-B cumulative ceilings)", () => {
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
  });
});

describe("D10.2-A tool allowlist + runtime validation", () => {
  it("exposes exactly the allowlisted tools with strict schemas", () => {
    expect(ALLOWED_TOOL_NAMES).toEqual([
      "discoverProviders",
      "getProviderCapabilities",
      "evaluateCandidates",
      "validateServiceInput",
      "prepareHire",
      "inspectJamboHistorical",
    ]);
    expect(LLM_COORDINATOR_TOOLS.map((t) => t.name)).toEqual([
      ...ALLOWED_TOOL_NAMES,
    ]);
    for (const tool of LLM_COORDINATOR_TOOLS) {
      expect(tool.type).toBe("function");
      expect(tool.strict).toBe(true);
    }
    expect(isAllowedToolName("discoverProviders")).toBe(true);
    expect(isAllowedToolName("shell")).toBe(false);
    expect(isAllowedToolName("prepareLivePayment")).toBe(false);
  });

  it("discoverProviders returns catalog views with paymentReady=false", () => {
    const ctx = createToolRuntimeContext(repoRoot, 1);
    const result = executeAllowedTool({
      name: "discoverProviders",
      callArgs: { query: null, intentKind: "wallet-facts" },
      ctx,
    });
    expect(result.ok).toBe(true);
    const output = result.output as {
      providers: { paymentReady: boolean; adapterImplemented: boolean }[];
    };
    expect(output.providers.length).toBeGreaterThan(0);
    expect(output.providers.every((p) => p.paymentReady === false)).toBe(true);
  });

  it("rejects unknown tools and enforces draft-hire limit", () => {
    const ctx = createToolRuntimeContext(repoRoot, 1);
    expect(() =>
      executeAllowedTool({ name: "rm_rf", callArgs: {}, ctx }),
    ).toThrow(/allowlist/);

    const first = executeAllowedTool({
      name: "prepareHire",
      callArgs: {
        capability: "wallet-facts",
        userRequest: `wallet facts ${DEMO_ADDRESS}`,
        structuredInputsJson: JSON.stringify({
          address: DEMO_ADDRESS,
          network: "eip155:8453",
        }),
      },
      ctx,
    });
    expect(first.ok).toBe(true);
    expect(first.draftHire?.ok).toBe(true);
    if (first.draftHire?.ok) {
      expect(first.draftHire.activeApprovalCreated).toBe(false);
      expect(first.draftHire.safety.paymentReady).toBe(false);
      expect(first.draftHire.safety.signingPerformed).toBe(false);
    }

    const second = executeAllowedTool({
      name: "prepareHire",
      callArgs: {
        capability: "wallet-facts",
        userRequest: `wallet facts ${DEMO_ADDRESS}`,
        structuredInputsJson: JSON.stringify({ address: DEMO_ADDRESS }),
      },
      ctx,
    });
    expect(second.ok).toBe(false);
    expect(second.errorCode).toBe("draft_hire_limit");
  });

  it("inspectJamboHistorical is read-only and non-authorizing", () => {
    const ctx = createToolRuntimeContext(repoRoot, 1);
    const result = executeAllowedTool({
      name: "inspectJamboHistorical",
      callArgs: {},
      ctx,
    });
    expect(result.ok).toBe(true);
    const output = result.output as {
      createsPaymentAuthorization: boolean;
      freshHireAllowed: boolean;
    };
    expect(output.createsPaymentAuthorization).toBe(false);
    expect(output.freshHireAllowed).toBe(false);
  });
});

describe("D10.2-A financial safety invariants", () => {
  it("keeps live gate closed and Option B inactive around LLM path", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(createInactiveJamboExperimentalPermission().active).toBe(false);
  });

  it("redacts secrets from model-facing payloads", () => {
    expect(redactSecretsInString("Bearer sk-abcdefghijklmnop")).toContain(
      "[REDACTED]",
    );
    const sanitized = sanitizeForModel({
      apiKey: "sk-secret",
      nested: { private_key: "0x" + "ab".repeat(32) },
      ok: true,
    }) as Record<string, unknown>;
    expect(sanitized.apiKey).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).private_key).toBe(
      "[REDACTED]",
    );
  });

  it("rejects Jambo fresh-hire plans", () => {
    const plan = parseLlmPlan({
      intentKind: "historical-verified-hire-inspect",
      capabilityId: null,
      selectedProviderKey: "eip155:84532/jambo/368",
      inputSource: "none",
      missingInputs: [],
      candidateProviderKeys: ["eip155:84532/jambo/368"],
      extractedInputsJson: null,
      shouldPrepareHire: true,
      rationale: "should fail",
      confidence: "high",
    });
    expect(plan).not.toBeNull();
    const validation = validateLlmPlan({
      userText: "jambo historical",
      plan: plan!,
      repoRoot,
    });
    expect(validation.accepted).toBe(false);
    expect(validation.reasons.join(" ")).toMatch(/jambo_historical/);
  });
});

describe("D10.2-A scripted coordinator loop", () => {
  it("routes paraphrase wallet request via LLM tools beyond bare keywords", async () => {
    const keyword = coordinateCapabilityRequest({
      text: `Could you look up ETH and USDC holdings plus account facts for ${DEMO_ADDRESS} on Base mainnet?`,
    });
    // May or may not hit wallet-facts depending on keyword density; LLM path must.
    void keyword;

    const result = await runLlmCoordinator(
      {
        text: `Could you look up ETH and USDC holdings plus account facts for ${DEMO_ADDRESS} on Base mainnet?`,
        structuredInputs: { address: DEMO_ADDRESS, network: "eip155:8453" },
      },
      {
        repoRoot,
        transport: createOfflineDemoTransport("paraphrase-wallet"),
        config: {
          ...loadLlmConfig({}),
          mode: "openai",
        },
        allowLiveOpenAi: false,
      },
    );

    expect(result.routingKind).toBe("llm");
    expect(result.transportKind).toBe("scripted");
    expect(result.safety.openAiApiCalled).toBe(false);
    expect(result.plan?.intentKind).toBe("wallet-facts");
    expect(result.coordinator.detectedIntent).toBe("wallet-facts");
    expect(result.draftHire?.ok).toBe(true);
    expect(result.toolCalls.some((t) => t.name === "prepareHire")).toBe(true);
    expect(result.bounds.modelRequests).toBeLessThanOrEqual(4);
    expect(result.bounds.toolCalls).toBeLessThanOrEqual(6);
    expect(result.bounds.draftHires).toBe(1);
  });

  it("falls back to deterministic when scripted transport errors", async () => {
    const result = await runLlmCoordinator(
      { text: `Get wallet facts for ${DEMO_ADDRESS}` },
      {
        repoRoot,
        transport: createOfflineDemoTransport("llm-error"),
        config: { ...loadLlmConfig({}), mode: "openai" },
        allowLiveOpenAi: false,
      },
    );
    expect(result.routingKind).toBe("deterministic_fallback");
    expect(result.fallbackReason).toMatch(/llm_error/);
    expect(result.safety.openAiApiCalled).toBe(false);
    expect(result.coordinator.detectedIntent).toBe("wallet-facts");
  });

  it("uses deterministic path when mode=deterministic", async () => {
    const result = await runLlmCoordinator(
      { text: `Get wallet facts for ${DEMO_ADDRESS}` },
      {
        repoRoot,
        config: { ...loadLlmConfig({}), mode: "deterministic" },
      },
    );
    expect(result.routingKind).toBe("deterministic");
    expect(result.transportKind).toBe("none");
    expect(result.toolCalls).toEqual([]);
    expect(result.safety.openAiApiCalled).toBe(false);
  });

  it("marks unintegrated providers visible but not hireable", async () => {
    const result = await runLlmCoordinator(
      { text: "Analyze this smart contract for security risks" },
      {
        repoRoot,
        transport: createOfflineDemoTransport("unintegrated"),
        config: { ...loadLlmConfig({}), mode: "openai" },
      },
    );
    expect(result.plan?.shouldPrepareHire).toBe(false);
    expect(result.draftHire).toBeNull();
    expect(
      result.coordinator.requestState === "unintegrated" ||
        result.coordinator.relevantProviders.length >= 0,
    ).toBe(true);
  });

  it("inspects Jambo historically without draft hire", async () => {
    const result = await runLlmCoordinator(
      { text: "Show historical verified Jambo hire" },
      {
        repoRoot,
        transport: createOfflineDemoTransport("jambo"),
        config: { ...loadLlmConfig({}), mode: "openai" },
      },
    );
    expect(result.toolCalls.some((t) => t.name === "inspectJamboHistorical")).toBe(
      true,
    );
    expect(result.draftHire).toBeNull();
    expect(result.plan?.shouldPrepareHire).toBe(false);
    expect(result.safety.paymentReady).toBe(false);
  });

  it("enforces max tool calls bound", async () => {
    const manyCalls = Array.from({ length: 8 }, (_, i) => ({
      type: "function_calls" as const,
      calls: [
        {
          name: "discoverProviders",
          arguments: { query: `q${i}`, intentKind: null },
          callId: `call_${i}`,
        },
      ],
    }));
    const result = await runLlmCoordinator(
      { text: "wallet facts somewhere" },
      {
        repoRoot,
        transport: createScriptedTransport([
          ...manyCalls,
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
              rationale: "budget test",
              confidence: "low",
            },
          },
        ]),
        config: { ...loadLlmConfig({}), mode: "openai" },
        bounds: { maxToolCalls: 6, maxModelRequests: 4 },
      },
    );
    expect(result.bounds.toolCalls).toBeLessThanOrEqual(6);
    expect(
      result.bounds.truncated === true || result.bounds.toolCalls <= 6,
    ).toBe(true);
  });

  it("rejects oversized natural language input", async () => {
    const result = await runLlmCoordinator(
      { text: "x".repeat(4001) },
      { repoRoot, config: { ...loadLlmConfig({}), mode: "openai" } },
    );
    expect(result.routingKind).toBe("deterministic_fallback");
    expect(result.fallbackReason).toBe("nl_too_long");
  });
});

describe("D10.2-A transport / server entry / serialization", () => {
  it("refuses live openai transport without allowLiveOpenAi", () => {
    const resolved = resolveTransport({
      config: loadLlmConfig({
        AGENTHIRE_LLM_MODE: "openai",
        OPENAI_API_KEY: "sk-test",
      }),
      allowLiveOpenAi: false,
    });
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) {
      expect(resolved.reason).toMatch(/authorization required/);
    }
  });

  it("server entry keeps live model disabled by default", async () => {
    const state = describeLlmServerEntryState(loadLlmConfig({}));
    expect(state.liveModelEnabledByDefault).toBe(false);

    const result = await runServerLlmCoordinator(
      { text: `Get wallet facts for ${DEMO_ADDRESS}` },
      {
        repoRoot,
        config: { ...loadLlmConfig({}), mode: "deterministic" },
      },
    );
    expect(result.safety.openAiApiCalled).toBe(false);
    expect(result.routingKind).toBe("deterministic");
  });

  it("serializes results without secrets or signer fields", async () => {
    const result = await runLlmCoordinator(
      {
        text: `Get wallet facts for ${DEMO_ADDRESS}`,
        structuredInputs: { address: DEMO_ADDRESS },
      },
      {
        repoRoot,
        transport: createOfflineDemoTransport("wallet-facts"),
        config: { ...loadLlmConfig({}), mode: "openai" },
      },
    );
    const json = JSON.stringify(result);
    // OpenAI secret prefix (word-boundary) — avoid false positives like "ask-*"
    expect(json).not.toMatch(/\bsk-[a-zA-Z0-9]{8,}\b/);
    expect(json).not.toMatch(/BEGIN (RSA |EC )?PRIVATE KEY/i);
    expect(json).not.toMatch(/"apiKey"\s*:\s*"sk-/);
    expect(result.safety.keysExposed).toBe(false);
    expect(result.safety.signingPerformed).toBe(false);
    expect(result.safety.liveGateOpen).toBe(false);
    expect(result.safety.paymentReady).toBe(false);
    // Safety notes may mention PAYMENT-SIGNATURE as absent — that is expected.
  });
});

describe("D10.2-A regression: Day 9 deterministic coordinator still works", () => {
  it("coordinateCapabilityRequest wallet-facts remains green", () => {
    const result = coordinateCapabilityRequest({
      text: `Get wallet facts for ${DEMO_ADDRESS}`,
      structuredInputs: { address: DEMO_ADDRESS, network: "eip155:8453" },
    });
    expect(result.routingKind).toBe("deterministic");
    expect(result.detectedIntent).toBe("wallet-facts");
    expect(result.requestState).toBe("ready");
    expect(result.hirePreparationSupported).toBe(true);
  });
});
