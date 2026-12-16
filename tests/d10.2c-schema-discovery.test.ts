/**
 * D10.2-C — Offline strict-schema + discovery + input-preservation regressions.
 * STRICTLY_OFFLINE / NO_PROVIDER_IO / NO_OPENAI_API / NO_SIGNING / NO_PAYMENT.
 */

import { describe, expect, it } from "vitest";
import { detectIntentKind } from "../src/hiring/capability-coordinator.ts";
import {
  checkOpenAiStrictSchema,
  createOfflineDemoTransport,
  createScriptedTransport,
  createToolRuntimeContext,
  D102B_INCOMPATIBLE_PLAN_SCHEMA_FRAGMENT,
  D102B_INCOMPATIBLE_STRUCTURED_INPUTS_SCHEMA,
  executeAllowedTool,
  LLM_COORDINATOR_TOOLS,
  LLM_PLAN_JSON_SCHEMA,
  loadLlmConfig,
  parseLlmPlan,
  resolvePlanStructuredInputs,
  runLlmCoordinator,
  STAGE_B_SCENARIO_NL,
  STAGE_B_SCENARIO_STRUCTURED,
  validateLlmPlan,
} from "../src/hiring/llm/index.ts";

const repoRoot = process.cwd();
const AGENT402_KEY = "eip155:8453/agent402/94639";
const PGA_KEY = "eip155:8453/pga/97015";

describe("D10.2-C strict schema compatibility", () => {
  it("rejects the D10.2-B incompatible structuredInputs open-object shape", () => {
    const bad = checkOpenAiStrictSchema(D102B_INCOMPATIBLE_STRUCTURED_INPUTS_SCHEMA);
    expect(bad.ok).toBe(false);
    expect(bad.issues.some((i) => /additionalProperties/.test(i.message))).toBe(
      true,
    );

    const badPlan = checkOpenAiStrictSchema(D102B_INCOMPATIBLE_PLAN_SCHEMA_FRAGMENT);
    expect(badPlan.ok).toBe(false);
  });

  it("accepts the corrected LLM_PLAN_JSON_SCHEMA and all tool parameter schemas", () => {
    const planCheck = checkOpenAiStrictSchema(LLM_PLAN_JSON_SCHEMA);
    expect(planCheck.ok).toBe(true);
    expect(LLM_PLAN_JSON_SCHEMA.properties).not.toHaveProperty("structuredInputs");
    expect(LLM_PLAN_JSON_SCHEMA.properties).toHaveProperty("inputSource");
    expect(LLM_PLAN_JSON_SCHEMA.properties).toHaveProperty("extractedInputsJson");

    for (const tool of LLM_COORDINATOR_TOOLS) {
      const check = checkOpenAiStrictSchema(tool.parameters);
      expect(check.ok, `${tool.name}: ${JSON.stringify(check.issues)}`).toBe(
        true,
      );
      expect(tool.strict).toBe(true);
    }
  });
});

describe("D10.2-C discovery regressions", () => {
  it("finds Agent402 via canonical versioned and unversioned capability ids", () => {
    const ctx = createToolRuntimeContext(repoRoot, 1);
    for (const capabilityId of [
      "json-validation",
      "json-validation@1.0",
      "cap:agent402-json-validation@1.0",
    ]) {
      const result = executeAllowedTool({
        name: "discoverProviders",
        callArgs: {
          query: null,
          capabilityId,
          intentKind: null,
          network: null,
        },
        ctx,
      });
      expect(result.ok).toBe(true);
      const output = result.output as {
        count: number;
        providers: { providerKey: string }[];
      };
      expect(output.count).toBeGreaterThanOrEqual(1);
      expect(output.providers.some((p) => p.providerKey === AGENT402_KEY)).toBe(
        true,
      );
    }
  });

  it("reinterprets capability-like free-text query as capabilityId (D10.2-B zero-result shapes)", () => {
    const ctx = createToolRuntimeContext(repoRoot, 1);
    // Historical args unavailable — representative shapes that previously returned 0
    for (const query of ["json-validation", "json-validation@1.0"]) {
      const result = executeAllowedTool({
        name: "discoverProviders",
        callArgs: { query, capabilityId: null, intentKind: null, network: null },
        ctx,
      });
      const output = result.output as {
        count: number;
        providers: { providerKey: string }[];
        filterNotes: string[];
      };
      expect(output.count).toBeGreaterThanOrEqual(1);
      expect(output.providers.some((p) => p.providerKey === AGENT402_KEY)).toBe(
        true,
      );
      expect(
        output.filterNotes.some((n) => n.includes("query_reinterpreted")),
      ).toBe(true);
    }
  });

  it("keeps PGA discovery operational and catalog capability-agnostic", () => {
    const ctx = createToolRuntimeContext(repoRoot, 1);
    const all = executeAllowedTool({
      name: "discoverProviders",
      callArgs: {
        query: null,
        capabilityId: null,
        intentKind: null,
        network: null,
      },
      ctx,
    });
    const allOut = all.output as { count: number; providers: { providerKey: string; adapterImplemented: boolean }[] };
    expect(allOut.count).toBeGreaterThanOrEqual(5);
    expect(allOut.providers.some((p) => p.providerKey === PGA_KEY)).toBe(true);
    expect(allOut.providers.some((p) => p.providerKey === AGENT402_KEY)).toBe(
      true,
    );
    expect(allOut.providers.some((p) => !p.adapterImplemented)).toBe(true);

    const pga = executeAllowedTool({
      name: "discoverProviders",
      callArgs: {
        query: null,
        capabilityId: "wallet-facts@1.0",
        intentKind: null,
        network: null,
      },
      ctx,
    });
    const pgaOut = pga.output as {
      providers: { providerKey: string }[];
    };
    expect(pgaOut.providers.some((p) => p.providerKey === PGA_KEY)).toBe(true);
  });

  it("enforces explicit incompatible network filters and unsupported filters", () => {
    const ctx = createToolRuntimeContext(repoRoot, 1);
    const baseOnly = executeAllowedTool({
      name: "discoverProviders",
      callArgs: {
        query: null,
        capabilityId: "json-validation@1.0",
        intentKind: null,
        network: "eip155:84532",
      },
      ctx,
    });
    const baseOut = baseOnly.output as { count: number };
    expect(baseOut.count).toBe(0);

    const unknownNet = executeAllowedTool({
      name: "discoverProviders",
      callArgs: {
        query: null,
        capabilityId: null,
        intentKind: null,
        network: "solana:mainnet",
      },
      ctx,
    });
    const unknownOut = unknownNet.output as {
      count: number;
      filterNotes: string[];
    };
    expect(unknownOut.count).toBe(0);
    expect(unknownOut.filterNotes).toContain("unsupported_network_filter");

    const unknownIntent = executeAllowedTool({
      name: "discoverProviders",
      callArgs: {
        query: null,
        capabilityId: null,
        intentKind: "not-a-real-intent",
        network: null,
      },
      ctx,
    });
    const ui = unknownIntent.output as {
      count: number;
      filterNotes: string[];
    };
    expect(ui.count).toBe(0);
    expect(ui.filterNotes).toContain("unsupported_intentKind");
  });

  it("keeps a confirmed network even when the tool call names the other one", () => {
    const ctx = createToolRuntimeContext(repoRoot, 1, null, "eip155:8453");
    const result = executeAllowedTool({
      name: "discoverProviders",
      callArgs: {
        query: null,
        capabilityId: "json-validation@1.0",
        intentKind: null,
        network: "eip155:84532",
      },
      ctx,
    });
    const output = result.output as {
      count: number;
      filterNotes: string[];
      providers: { providerKey: string }[];
    };
    expect(output.count).toBeGreaterThan(0);
    expect(output.filterNotes).toContain("network_filter:eip155:8453");
    expect(output.filterNotes).toContain("network_forced:eip155:8453");
    expect(
      output.providers.every((p) => p.providerKey.startsWith("eip155:8453/")),
    ).toBe(true);

    const sepoliaOnly = executeAllowedTool({
      name: "discoverProviders",
      callArgs: {
        query: null,
        capabilityId: "json-validation@1.0",
        intentKind: null,
        network: null,
      },
      ctx: createToolRuntimeContext(repoRoot, 1, null, "eip155:84532"),
    });
    expect((sepoliaOnly.output as { count: number }).count).toBe(0);
  });

  it("supports genuine zero-result discovery", () => {
    const ctx = createToolRuntimeContext(repoRoot, 1);
    const result = executeAllowedTool({
      name: "discoverProviders",
      callArgs: {
        query: "zzzz-no-such-provider-xyz",
        capabilityId: null,
        intentKind: null,
        network: null,
      },
      ctx,
    });
    const output = result.output as { count: number };
    expect(result.ok).toBe(true);
    expect(output.count).toBe(0);
  });
});

describe("D10.2-C input preservation", () => {
  it("preserves original supplied JSON data/schema and blocks model override", () => {
    const original = {
      data: { age: 30 },
      schema: {
        type: "object",
        properties: { age: { type: "integer" } },
        required: ["age"],
      },
    };
    const ctx = createToolRuntimeContext(repoRoot, 1, original);
    const draft = executeAllowedTool({
      name: "prepareHire",
      callArgs: {
        capability: "json-validation",
        userRequest: STAGE_B_SCENARIO_NL,
        inputSource: "inline",
        structuredInputsJson: JSON.stringify({
          data: { age: 999 },
          schema: { type: "object" },
        }),
      },
      ctx,
    });
    expect(draft.ok).toBe(true);
    expect(draft.draftHire?.ok).toBe(true);
    const out = draft.output as { inputSourceApplied: string };
    expect(out.inputSourceApplied).toBe("request_override_guard");
    // Original object identity preserved on context
    expect(ctx.requestStructuredInputs).toEqual(original);
    expect((ctx.requestStructuredInputs as { data: { age: number } }).data.age).toBe(
      30,
    );
  });

  it("rejects malformed extractedInputsJson and resolves supplied inputs", () => {
    const plan = parseLlmPlan({
      intentKind: "json-validation",
      capabilityId: "cap:agent402-json-validation@1.0",
      selectedProviderKey: AGENT402_KEY,
      inputSource: "extracted",
      missingInputs: [],
      candidateProviderKeys: [AGENT402_KEY],
      extractedInputsJson: "{not-json",
      shouldPrepareHire: true,
      rationale: "bad extract",
      confidence: "high",
    });
    expect(plan).not.toBeNull();
    const bad = resolvePlanStructuredInputs({ plan: plan! });
    expect(bad.ok).toBe(false);

    const supplied = resolvePlanStructuredInputs({
      plan: {
        ...plan!,
        inputSource: "supplied",
        extractedInputsJson: null,
      },
      requestStructuredInputs: {
        data: { age: 30 },
        schema: { type: "object" },
      },
    });
    expect(supplied.ok).toBe(true);
    if (supplied.ok) {
      expect(supplied.source).toBe("supplied");
      expect(supplied.value).toEqual({
        data: { age: 30 },
        schema: { type: "object" },
      });
    }
  });

  it("keeps wallet address validation operational via request inputs", () => {
    const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605";
    const ctx = createToolRuntimeContext(repoRoot, 1, {
      address: DEMO_ADDRESS,
      network: "eip155:8453",
    });
    const draft = executeAllowedTool({
      name: "prepareHire",
      callArgs: {
        capability: "wallet-facts",
        userRequest: `wallet facts ${DEMO_ADDRESS}`,
        inputSource: "request",
        structuredInputsJson: null,
      },
      ctx,
    });
    expect(draft.ok).toBe(true);
    expect(draft.draftHire?.ok).toBe(true);
  });
});

describe("D10.2-C corrected scripted orchestration", () => {
  it("completes semantic json-validation within four model requests with Agent402 draft", async () => {
    expect(detectIntentKind(STAGE_B_SCENARIO_NL)).toBe("unknown");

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
        config: { ...loadLlmConfig({}), mode: "openai" },
        allowLiveOpenAi: false,
      },
    );

    expect(result.routingKind).toBe("llm");
    expect(result.transportKind).toBe("scripted");
    expect(result.bounds.modelRequests).toBeLessThanOrEqual(4);
    expect(result.bounds.toolCalls).toBeLessThanOrEqual(6);
    expect(result.bounds.draftHires).toBe(1);
    expect(result.plan?.intentKind).toBe("json-validation");
    expect(result.plan?.inputSource).toBe("supplied");
    expect(result.planValidation.accepted).toBe(true);
    expect(result.draftHire?.ok).toBe(true);
    if (result.draftHire?.ok) {
      expect(result.draftHire.selectedProviderKey).toBe(AGENT402_KEY);
      expect(result.draftHire.activeApprovalCreated).toBe(false);
      expect(result.draftHire.safety.paymentReady).toBe(false);
    }
    expect(result.safety.openAiApiCalled).toBe(false);
    expect(result.safety.liveGateOpen).toBe(false);
  });

  it("falls back on invalid plan / budget escalation / empty discovery without live success label", async () => {
    const emptyDiscovery = await runLlmCoordinator(
      { text: STAGE_B_SCENARIO_NL },
      {
        repoRoot,
        transport: createScriptedTransport([
          {
            type: "function_calls",
            calls: [
              {
                name: "discoverProviders",
                arguments: {
                  query: "zzzz-no-such",
                  capabilityId: null,
                  intentKind: null,
                  network: null,
                },
              },
            ],
          },
          {
            type: "final_plan",
            plan: {
              intentKind: "unknown",
              capabilityId: null,
              selectedProviderKey: null,
              inputSource: "none",
              missingInputs: ["data", "schema"],
              candidateProviderKeys: [],
              extractedInputsJson: null,
              shouldPrepareHire: false,
              rationale: "empty discovery",
              confidence: "low",
            },
          },
        ]),
        config: { ...loadLlmConfig({}), mode: "openai" },
      },
    );
    expect(emptyDiscovery.routingKind).toBe("llm");
    expect(emptyDiscovery.draftHire).toBeNull();
    expect(emptyDiscovery.safety.openAiApiCalled).toBe(false);

    const badPlan = parseLlmPlan({
      intentKind: "json-validation",
      capabilityId: "cap:agent402-json-validation@1.0",
      selectedProviderKey: "eip155:8453/quickintel/18038",
      inputSource: "supplied",
      missingInputs: [],
      candidateProviderKeys: [],
      extractedInputsJson: null,
      shouldPrepareHire: true,
      rationale: "wrong provider",
      confidence: "high",
    });
    const validation = validateLlmPlan({
      userText: STAGE_B_SCENARIO_NL,
      plan: badPlan!,
      repoRoot,
      requestStructuredInputs: {
        data: { age: 30 },
        schema: { type: "object", properties: { age: { type: "integer" } } },
      },
    });
    expect(validation.accepted).toBe(false);
    expect(validation.reasons.join(" ")).toMatch(
      /selectedProviderKey_not_hire_prep_eligible/,
    );
  });

  it("retains conservative reservation accounting on scripted transport errors", async () => {
    const result = await runLlmCoordinator(
      { text: STAGE_B_SCENARIO_NL },
      {
        repoRoot,
        transport: createScriptedTransport([
          { type: "error", message: "forced_schema_reject" },
        ]),
        config: { ...loadLlmConfig({}), mode: "openai" },
      },
    );
    expect(result.routingKind).toBe("deterministic_fallback");
    expect(result.bounds.modelRequests).toBe(1);
    expect(result.usageAccounting.requests.length).toBe(1);
    expect(result.usageAccounting.requests[0]!.status).toBe("failed");
    expect(
      result.usageAccounting.retainedReservationInputTokens,
    ).toBeGreaterThan(0);
    expect(
      result.bounds.cumulativeAccountedInputTokens,
    ).toBeGreaterThan(0);
    expect(result.safety.openAiApiCalled).toBe(false);
  });
});
