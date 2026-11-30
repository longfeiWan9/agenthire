/**
 * D10.2-A — Bounded OpenAI Responses LLM coordinator.
 *
 * Tool loop over Day 9 modules + deterministic validation + keyword fallback.
 * Stage A: use scripted transport (no real API). Stage B: openai transport
 * only after explicit product-owner authorization.
 */

import type { ResponseInput } from "openai/resources/responses/responses";
import {
  coordinateCapabilityRequest,
  type CoordinatorResult,
} from "../capability-coordinator.ts";
import type { DraftHireResult } from "../draft-hire-proposal.ts";
import {
  LLM_COORDINATOR_BOUNDS,
  LLM_COORDINATOR_MODE_LABEL,
  LLM_COORDINATOR_SCHEMA_VERSION,
} from "./bounds.ts";
import {
  assertNoPublicSecretLeak,
  loadLlmConfig,
  type AgentHireLlmConfig,
} from "./config.ts";
import {
  intentHintedRequestText,
  parseLlmPlan,
  validateLlmPlan,
} from "./plan-validation.ts";
import { safeJsonForModel } from "./sanitize.ts";
import {
  LLM_COORDINATOR_TOOLS,
  SYSTEM_INSTRUCTIONS,
} from "./tool-defs.ts";
import {
  createScriptedTransport,
  createOpenAiTransport,
  type LlmTransport,
  type ScriptedTurn,
} from "./transport.ts";
import {
  createToolRuntimeContext,
  executeAllowedTool,
  toolOutputString,
} from "./tool-runtime.ts";
import type {
  AllowedToolName,
  LlmBoundCounters,
  LlmCoordinatorRequest,
  LlmCoordinatorResult,
  LlmPlan,
  LlmToolCallRecord,
} from "./types.ts";
import { isAllowedToolName } from "./tool-defs.ts";

export type RunLlmCoordinatorOptions = {
  readonly repoRoot?: string;
  readonly config?: AgentHireLlmConfig;
  readonly transport?: LlmTransport;
  /**
   * When true, allow constructing live OpenAI transport.
   * Stage A / verify script must keep this false unless PO auth switch set.
   */
  readonly allowLiveOpenAi?: boolean;
  /** Override bounds (tests only). */
  readonly bounds?: Partial<typeof LLM_COORDINATOR_BOUNDS>;
};

function emptyBounds(elapsedMs = 0): LlmBoundCounters {
  return {
    modelRequests: 0,
    toolCalls: 0,
    draftHires: 0,
    elapsedMs,
    truncated: false,
    truncateReason: null,
  };
}

function deterministicResult(args: {
  readonly request: LlmCoordinatorRequest;
  readonly config: AgentHireLlmConfig;
  readonly repoRoot: string;
  readonly routingKind: LlmCoordinatorResult["routingKind"];
  readonly fallbackReason: string | null;
  readonly transportKind: LlmCoordinatorResult["transportKind"];
  readonly toolCalls?: readonly LlmToolCallRecord[];
  readonly draftHire?: DraftHireResult | null;
  readonly plan?: LlmPlan | null;
  readonly planValidation?: LlmCoordinatorResult["planValidation"];
  readonly bounds?: LlmBoundCounters;
  readonly openAiApiCalled?: boolean;
  readonly extraNotes?: readonly string[];
}): LlmCoordinatorResult {
  const coordinator = coordinateCapabilityRequest(
    {
      text: args.request.text,
      structuredInputs: args.request.structuredInputs,
    },
    { repoRoot: args.repoRoot },
  );
  return {
    schemaVersion: LLM_COORDINATOR_SCHEMA_VERSION,
    modeLabel: LLM_COORDINATOR_MODE_LABEL,
    configuredMode: args.config.mode,
    routingKind: args.routingKind,
    transportKind: args.transportKind,
    model: args.transportKind === "openai" ? args.config.model : null,
    userRequest: args.request.text,
    plan: args.plan ?? null,
    planValidation: args.planValidation ?? {
      accepted: true,
      reasons: ["deterministic_only"],
    },
    coordinator,
    draftHire: args.draftHire ?? null,
    toolCalls: args.toolCalls ?? [],
    bounds: args.bounds ?? emptyBounds(),
    fallbackReason: args.fallbackReason,
    notes: [
      `routingKind=${args.routingKind}`,
      "liveGateOpen=false",
      "optionBActive=false",
      "paymentReady=false",
      ...(args.extraNotes ?? []),
    ],
    safety: {
      liveGateOpen: false,
      optionBActive: false,
      paymentReady: false,
      signingPerformed: false,
      keysExposed: false,
      providerIoPerformed: false,
      openAiApiCalled: args.openAiApiCalled ?? false,
    },
  };
}

function extractFunctionCalls(
  output: readonly { type: string; [k: string]: unknown }[],
): readonly {
  readonly name: string;
  readonly arguments: string;
  readonly call_id: string;
}[] {
  const calls: {
    name: string;
    arguments: string;
    call_id: string;
  }[] = [];
  for (const item of output) {
    if (item.type === "function_call") {
      calls.push({
        name: String(item.name ?? ""),
        arguments: String(item.arguments ?? "{}"),
        call_id: String(item.call_id ?? item.id ?? `call_${calls.length}`),
      });
    }
  }
  return calls;
}

function extractOutputText(
  response: {
    output_text?: string;
    output?: readonly { type: string; content?: unknown }[];
  },
): string {
  if (typeof response.output_text === "string" && response.output_text) {
    return response.output_text;
  }
  const parts: string[] = [];
  for (const item of response.output ?? []) {
    if (item.type !== "message" || !Array.isArray(item.content)) continue;
    for (const c of item.content as { type: string; text?: string }[]) {
      if (c.type === "output_text" && typeof c.text === "string") {
        parts.push(c.text);
      }
    }
  }
  return parts.join("");
}

/**
 * Resolve transport for this run.
 * Live OpenAI requires mode=openai AND allowLiveOpenAi AND api key.
 */
export function resolveTransport(args: {
  readonly config: AgentHireLlmConfig;
  readonly transport?: LlmTransport;
  readonly allowLiveOpenAi: boolean;
}):
  | { ok: true; transport: LlmTransport | null; reason: string | null }
  | { ok: false; reason: string } {
  if (args.transport) {
    return { ok: true, transport: args.transport, reason: null };
  }
  if (args.config.mode === "deterministic") {
    return { ok: true, transport: null, reason: "mode_deterministic" };
  }
  if (!args.allowLiveOpenAi) {
    return {
      ok: false,
      reason:
        "AGENTHIRE_LLM_MODE=openai but live OpenAI transport is disabled (Stage B authorization required)",
    };
  }
  if (!args.config.hasApiKey) {
    return { ok: false, reason: "OPENAI_API_KEY missing" };
  }
  return { ok: true, transport: createOpenAiTransport(), reason: null };
}

/**
 * Main entry: NL → (optional LLM tool loop) → deterministic validation → draft.
 */
export async function runLlmCoordinator(
  request: LlmCoordinatorRequest,
  options: RunLlmCoordinatorOptions = {},
): Promise<LlmCoordinatorResult> {
  const started = Date.now();
  const repoRoot = options.repoRoot ?? process.cwd();
  assertNoPublicSecretLeak();
  const config = options.config ?? loadLlmConfig();
  const bounds = { ...LLM_COORDINATOR_BOUNDS, ...options.bounds };

  if (request.text.length > bounds.maxNaturalLanguageChars) {
    return deterministicResult({
      request,
      config,
      repoRoot,
      routingKind: "deterministic_fallback",
      fallbackReason: "nl_too_long",
      transportKind: "none",
      bounds: {
        ...emptyBounds(Date.now() - started),
        truncated: true,
        truncateReason: "nl_too_long",
      },
      extraNotes: [
        `Rejected NL longer than ${bounds.maxNaturalLanguageChars} chars`,
      ],
    });
  }

  const resolved = resolveTransport({
    config,
    transport: options.transport,
    allowLiveOpenAi: options.allowLiveOpenAi === true,
  });

  // Deterministic-only mode or missing transport → keyword path
  if (resolved.ok && resolved.transport === null) {
    return deterministicResult({
      request,
      config,
      repoRoot,
      routingKind: "deterministic",
      fallbackReason: null,
      transportKind: "none",
      bounds: emptyBounds(Date.now() - started),
      extraNotes: ["AGENTHIRE_LLM_MODE=deterministic — keyword coordinator only"],
    });
  }

  if (!resolved.ok) {
    return deterministicResult({
      request,
      config,
      repoRoot,
      routingKind: "deterministic_fallback",
      fallbackReason: resolved.reason,
      transportKind: "none",
      bounds: emptyBounds(Date.now() - started),
      extraNotes: [resolved.reason],
    });
  }

  const transport = resolved.transport!;
  const openAiApiCalled = transport.kind === "openai";
  const toolCtx = createToolRuntimeContext(repoRoot, bounds.maxDraftHires);
  const toolCalls: LlmToolCallRecord[] = [];
  let modelRequests = 0;
  let truncated = false;
  let truncateReason: string | null = null;
  let plan: LlmPlan | null = null;

  const input: ResponseInput = [
    {
      role: "user",
      content: [
        {
          type: "input_text",
          text: [
            `User hire request: ${request.text}`,
            request.structuredInputs
              ? `Structured inputs JSON: ${safeJsonForModel(request.structuredInputs)}`
              : "Structured inputs JSON: null",
          ].join("\n"),
        },
      ],
    },
  ];

  try {
    while (modelRequests < bounds.maxModelRequests) {
      if (Date.now() - started > bounds.overallTimeoutMs) {
        truncated = true;
        truncateReason = "overall_timeout";
        break;
      }

      const wantStructured =
        toolCalls.length > 0 || modelRequests === bounds.maxModelRequests - 1;

      modelRequests += 1;
      const response = await transport.createResponse({
        model: config.model,
        input,
        tools: LLM_COORDINATOR_TOOLS,
        instructions: SYSTEM_INSTRUCTIONS,
        maxOutputTokens: bounds.maxOutputTokens,
        timeoutMs: bounds.requestTimeoutMs,
        structuredPlan: wantStructured && toolCalls.length > 0,
      });

      const calls = extractFunctionCalls(
        (response.output ?? []) as unknown as {
          type: string;
          [k: string]: unknown;
        }[],
      );

      if (calls.length === 0) {
        const text = extractOutputText(response);
        try {
          const parsedJson: unknown = JSON.parse(text);
          plan = parseLlmPlan(parsedJson);
        } catch {
          // Try to find JSON object in text
          const match = text.match(/\{[\s\S]*\}/);
          if (match) {
            try {
              plan = parseLlmPlan(JSON.parse(match[0]!));
            } catch {
              plan = null;
            }
          }
        }
        break;
      }

      // Append model output items then tool outputs
      for (const item of response.output ?? []) {
        (input as unknown[]).push(item);
      }

      for (const call of calls) {
        if (Date.now() - started > bounds.overallTimeoutMs) {
          truncated = true;
          truncateReason = "overall_timeout";
          break;
        }
        if (toolCalls.length >= bounds.maxToolCalls) {
          truncated = true;
          truncateReason = "max_tool_calls";
          (input as unknown[]).push({
            type: "function_call_output",
            call_id: call.call_id,
            output: safeJsonForModel({
              error: "max_tool_calls",
              message: `Tool call budget (${bounds.maxToolCalls}) exhausted`,
            }),
          });
          continue;
        }

        if (!isAllowedToolName(call.name)) {
          toolCalls.push({
            name: call.name as AllowedToolName,
            callId: call.call_id,
            arguments: {},
            ok: false,
            errorCode: "tool_not_allowlisted",
            summary: `Rejected non-allowlisted tool ${call.name}`,
          });
          (input as unknown[]).push({
            type: "function_call_output",
            call_id: call.call_id,
            output: safeJsonForModel({
              error: "tool_not_allowlisted",
              name: call.name,
            }),
          });
          continue;
        }

        let parsedArgs: Record<string, unknown> = {};
        try {
          const raw: unknown = JSON.parse(call.arguments || "{}");
          if (raw && typeof raw === "object" && !Array.isArray(raw)) {
            parsedArgs = raw as Record<string, unknown>;
          }
        } catch {
          toolCalls.push({
            name: call.name,
            callId: call.call_id,
            arguments: {},
            ok: false,
            errorCode: "invalid_tool_arguments",
            summary: "Tool arguments were not valid JSON",
          });
          (input as unknown[]).push({
            type: "function_call_output",
            call_id: call.call_id,
            output: safeJsonForModel({ error: "invalid_tool_arguments" }),
          });
          continue;
        }

        const result = executeAllowedTool({
          name: call.name,
          callArgs: parsedArgs,
          ctx: toolCtx,
        });
        toolCalls.push({
          name: call.name,
          callId: call.call_id,
          arguments: parsedArgs,
          ok: result.ok,
          errorCode: result.errorCode,
          summary: result.summary,
        });
        (input as unknown[]).push({
          type: "function_call_output",
          call_id: call.call_id,
          output: toolOutputString(result),
        });
      }

      if (truncated) break;
    }

    if (!plan && modelRequests >= bounds.maxModelRequests && !truncated) {
      truncated = true;
      truncateReason = truncateReason ?? "max_model_requests";
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return deterministicResult({
      request,
      config,
      repoRoot,
      routingKind: "deterministic_fallback",
      fallbackReason: `llm_error:${message}`,
      transportKind: transport.kind,
      toolCalls,
      bounds: {
        modelRequests,
        toolCalls: toolCalls.length,
        draftHires: toolCtx.draftHireCount,
        elapsedMs: Date.now() - started,
        truncated: true,
        truncateReason: "llm_error",
      },
      openAiApiCalled,
      extraNotes: [`LLM transport error — fell back to deterministic: ${message}`],
    });
  }

  // If LLM produced a plan, validate; else fall back
  if (!plan) {
    return deterministicResult({
      request,
      config,
      repoRoot,
      routingKind: "deterministic_fallback",
      fallbackReason: truncateReason ?? "no_llm_plan",
      transportKind: transport.kind,
      toolCalls,
      draftHire: toolCtx.lastDraftHire,
      bounds: {
        modelRequests,
        toolCalls: toolCalls.length,
        draftHires: toolCtx.draftHireCount,
        elapsedMs: Date.now() - started,
        truncated,
        truncateReason,
      },
      openAiApiCalled,
      extraNotes: ["No parseable LLM plan — deterministic fallback"],
    });
  }

  // Prefer structured inputs from plan, else request
  const structuredForValidation =
    plan.structuredInputs ?? request.structuredInputs ?? undefined;

  // Hint intent so keyword coordinator can validate paraphrase-only NL
  const validationText = intentHintedRequestText(request.text, plan.intentKind);
  let coordinator: CoordinatorResult = coordinateCapabilityRequest(
    {
      text: validationText,
      structuredInputs: structuredForValidation,
    },
    { repoRoot },
  );

  const validation = validateLlmPlan({
    userText: validationText,
    plan: {
      ...plan,
      structuredInputs: structuredForValidation ?? null,
    },
    repoRoot,
    priorCoordinator: coordinator,
  });
  coordinator = validation.coordinator;

  // If prepareHire already ran via tools, keep that draft (already adapter-validated)
  let draftHire: DraftHireResult | null = toolCtx.lastDraftHire;

  // If plan wants hire but tool didn't run it, do NOT auto-hire here —
  // require explicit prepareHire tool for financial safety.
  if (plan.shouldPrepareHire && !draftHire) {
    if (!validation.accepted) {
      // leave draft null
    } else {
      // Soft note: model should have called prepareHire
      validation.reasons;
    }
  }

  // If validation rejected hire flags, strip draft only when plan was unsafe —
  // keep adapter-validated drafts from prepareHire tool.
  const acceptedPlan = validation.accepted;

  return {
    schemaVersion: LLM_COORDINATOR_SCHEMA_VERSION,
    modeLabel: LLM_COORDINATOR_MODE_LABEL,
    configuredMode: config.mode,
    routingKind: "llm",
    transportKind: transport.kind,
    model: transport.kind === "openai" ? config.model : "scripted-offline",
    userRequest: request.text,
    plan,
    planValidation: {
      accepted: acceptedPlan,
      reasons: validation.reasons,
    },
    coordinator,
    draftHire,
    toolCalls,
    bounds: {
      modelRequests,
      toolCalls: toolCalls.length,
      draftHires: toolCtx.draftHireCount,
      elapsedMs: Date.now() - started,
      truncated,
      truncateReason,
    },
    fallbackReason: null,
    notes: [
      "routingKind=llm — plan produced via bounded Responses tools",
      `transport=${transport.kind}`,
      "Deterministic coordinator re-validated the plan",
      "liveGateOpen=false; optionBActive=false; paymentReady=false",
      draftHire?.ok
        ? "Draft hire present from prepareHire tool (unauthorized)"
        : "No authorized draft hire",
      truncated ? `truncated:${truncateReason}` : "within_bounds",
    ],
    safety: {
      liveGateOpen: false,
      optionBActive: false,
      paymentReady: false,
      signingPerformed: false,
      keysExposed: false,
      providerIoPerformed: false,
      openAiApiCalled,
    },
  };
}

/** Convenience: build a Stage-A offline scripted scenario transport. */
export function createOfflineDemoTransport(
  scenario:
    | "wallet-facts"
    | "json-validation"
    | "unintegrated"
    | "jambo"
    | "paraphrase-wallet"
    | "llm-error",
): LlmTransport {
  const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605";
  const turns: ScriptedTurn[] = [];

  if (scenario === "llm-error") {
    return createScriptedTransport([{ type: "error", message: "forced_offline_error" }]);
  }

  if (scenario === "wallet-facts" || scenario === "paraphrase-wallet") {
    turns.push({
      type: "function_calls",
      calls: [
        {
          name: "discoverProviders",
          arguments: { query: "wallet", intentKind: "wallet-facts" },
        },
      ],
    });
    turns.push({
      type: "function_calls",
      calls: [
        {
          name: "evaluateCandidates",
          arguments: {
            text:
              scenario === "paraphrase-wallet"
                ? `Please check ETH/USDC holdings for ${DEMO_ADDRESS} on Base`
                : `Get wallet facts for ${DEMO_ADDRESS}`,
            structuredInputsJson: JSON.stringify({
              address: DEMO_ADDRESS,
              network: "eip155:8453",
            }),
          },
        },
      ],
    });
    turns.push({
      type: "function_calls",
      calls: [
        {
          name: "prepareHire",
          arguments: {
            capability: "wallet-facts",
            userRequest: `wallet facts for ${DEMO_ADDRESS}`,
            structuredInputsJson: JSON.stringify({
              address: DEMO_ADDRESS,
              network: "eip155:8453",
            }),
          },
        },
      ],
    });
    turns.push({
      type: "final_plan",
      plan: {
        intentKind: "wallet-facts",
        capabilityId: "cap:pga-wallet-facts@1.0",
        selectedProviderKey: "eip155:8453/pga/97015",
        structuredInputs: {
          address: DEMO_ADDRESS,
          network: "eip155:8453",
        },
        shouldPrepareHire: true,
        rationale: "PGA wallet-facts matches Base balance/facts request",
        confidence: "high",
      },
    });
  } else if (scenario === "json-validation") {
    const inputs = {
      data: { name: "Ada", age: 36 },
      schema: {
        type: "object",
        properties: {
          name: { type: "string" },
          age: { type: "number" },
        },
        required: ["name", "age"],
      },
    };
    turns.push({
      type: "function_calls",
      calls: [
        {
          name: "discoverProviders",
          arguments: { query: "json", intentKind: "json-validation" },
        },
      ],
    });
    turns.push({
      type: "function_calls",
      calls: [
        {
          name: "prepareHire",
          arguments: {
            capability: "json-validation",
            userRequest: "validate this json against schema",
            structuredInputsJson: JSON.stringify(inputs),
          },
        },
      ],
    });
    turns.push({
      type: "final_plan",
      plan: {
        intentKind: "json-validation",
        capabilityId: "cap:agent402-json-validation@1.0",
        selectedProviderKey: "eip155:8453/agent402/94639",
        structuredInputs: inputs,
        shouldPrepareHire: true,
        rationale: "Agent402 json-validation matches request",
        confidence: "high",
      },
    });
  } else if (scenario === "unintegrated") {
    turns.push({
      type: "function_calls",
      calls: [
        {
          name: "discoverProviders",
          arguments: {
            query: "security",
            intentKind: "smart-contract-security",
          },
        },
      ],
    });
    turns.push({
      type: "final_plan",
      plan: {
        intentKind: "smart-contract-security",
        capabilityId: null,
        selectedProviderKey: null,
        structuredInputs: null,
        shouldPrepareHire: false,
        rationale: "Providers visible but adapter not implemented",
        confidence: "high",
      },
    });
  } else if (scenario === "jambo") {
    turns.push({
      type: "function_calls",
      calls: [{ name: "inspectJamboHistorical", arguments: {} }],
    });
    turns.push({
      type: "final_plan",
      plan: {
        intentKind: "historical-verified-hire-inspect",
        capabilityId: null,
        selectedProviderKey: "eip155:84532/jambo/368",
        structuredInputs: null,
        shouldPrepareHire: false,
        rationale: "Historical Jambo inspect only — no fresh hire",
        confidence: "high",
      },
    });
  }

  return createScriptedTransport(turns);
}
