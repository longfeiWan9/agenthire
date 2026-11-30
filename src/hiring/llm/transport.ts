/**
 * D10.2-A — OpenAI Responses transport abstraction.
 *
 * - `scripted`: offline labeled fake turns (Stage A demos/tests)
 * - `openai`: real SDK client (Stage B only — not invoked in Stage A)
 *
 * No import-time client construction.
 */

import OpenAI from "openai";
import type {
  Response as OpenAIResponse,
  ResponseInput,
  Tool,
} from "openai/resources/responses/responses";
import {
  DEFAULT_AGENTHIRE_OPENAI_MODEL,
  OFFICIAL_OPENAI_BASE_URL,
  resolveOpenAiApiKey,
} from "./config.ts";
import { LLM_COORDINATOR_BOUNDS } from "./bounds.ts";
import {
  LLM_COORDINATOR_TOOLS,
  LLM_PLAN_JSON_SCHEMA,
  SYSTEM_INSTRUCTIONS,
} from "./tool-defs.ts";

export type ResponsesCreateParams = {
  readonly model: string;
  readonly input: ResponseInput;
  readonly tools: readonly Tool[];
  readonly instructions: string;
  readonly maxOutputTokens: number;
  readonly timeoutMs: number;
  /** When true, request structured JSON plan as final text format. */
  readonly structuredPlan?: boolean;
};

export type LlmTransport = {
  readonly kind: "openai" | "scripted";
  createResponse(params: ResponsesCreateParams): Promise<OpenAIResponse>;
};

export type ScriptedUsage = {
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly cached_tokens?: number;
};

export type ScriptedTurn =
  | {
      readonly type: "function_calls";
      readonly calls: readonly {
        readonly name: string;
        readonly arguments: Record<string, unknown>;
        readonly callId?: string;
      }[];
      readonly usage?: ScriptedUsage;
    }
  | {
      readonly type: "final_plan";
      readonly plan: Record<string, unknown>;
      readonly text?: string;
      readonly usage?: ScriptedUsage;
    }
  | {
      readonly type: "error";
      readonly message: string;
    };

function makeFunctionCallItem(
  name: string,
  args: Record<string, unknown>,
  callId: string,
): OpenAIResponse["output"][number] {
  return {
    type: "function_call",
    id: `fc_${callId}`,
    call_id: callId,
    name,
    arguments: JSON.stringify(args),
    status: "completed",
  } as OpenAIResponse["output"][number];
}

function makeMessageItem(text: string): OpenAIResponse["output"][number] {
  return {
    type: "message",
    id: `msg_${Math.random().toString(36).slice(2, 10)}`,
    role: "assistant",
    status: "completed",
    content: [
      {
        type: "output_text",
        text,
        annotations: [],
      },
    ],
  } as OpenAIResponse["output"][number];
}

function wrapResponse(
  output: OpenAIResponse["output"],
  idSuffix: string,
  usage?: ScriptedUsage,
): OpenAIResponse {
  const outputText = output
    .filter((o) => o.type === "message")
    .map((o) => {
      if (o.type !== "message") return "";
      return o.content
        .map((c) => (c.type === "output_text" ? c.text : ""))
        .join("");
    })
    .join("");

  const inputTokens = usage?.input_tokens ?? 0;
  const outputTokens = usage?.output_tokens ?? 0;
  const cachedTokens = usage?.cached_tokens ?? 0;

  return {
    id: `resp_scripted_${idSuffix}`,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: "completed",
    error: null,
    incomplete_details: null,
    instructions: SYSTEM_INSTRUCTIONS,
    max_output_tokens: LLM_COORDINATOR_BOUNDS.maxOutputTokens,
    model: "scripted-offline",
    output,
    parallel_tool_calls: true,
    previous_response_id: null,
    reasoning: null,
    temperature: null,
    tool_choice: "auto",
    tools: [...LLM_COORDINATOR_TOOLS],
    top_p: null,
    truncation: null,
    usage: {
      input_tokens: inputTokens,
      input_tokens_details: { cached_tokens: cachedTokens },
      output_tokens: outputTokens,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: inputTokens + outputTokens,
    },
    user: null,
    metadata: { transport: "scripted", label: "SCRIPTED_OFFLINE_TRANSPORT" },
    output_text: outputText,
  } as unknown as OpenAIResponse;
}

/**
 * Offline scripted transport. Labeled SCRIPTED_OFFLINE_TRANSPORT.
 * Never contacts api.openai.com.
 */
export function createScriptedTransport(
  turns: readonly ScriptedTurn[],
): LlmTransport {
  let index = 0;
  return {
    kind: "scripted",
    async createResponse(_params: ResponsesCreateParams): Promise<OpenAIResponse> {
      if (index >= turns.length) {
        // Default: empty final plan if script exhausted
        return wrapResponse(
          [
            makeMessageItem(
              JSON.stringify({
                intentKind: "unknown",
                capabilityId: null,
                selectedProviderKey: null,
                inputSource: "none",
                missingInputs: [],
                candidateProviderKeys: [],
                extractedInputsJson: null,
                shouldPrepareHire: false,
                rationale: "script exhausted",
                confidence: "low",
              }),
            ),
          ],
          `exhausted_${index}`,
        );
      }
      const turn = turns[index]!;
      index += 1;
      if (turn.type === "error") {
        throw new Error(`SCRIPTED_TRANSPORT_ERROR: ${turn.message}`);
      }
      if (turn.type === "function_calls") {
        const output = turn.calls.map((c, i) =>
          makeFunctionCallItem(
            c.name,
            c.arguments,
            c.callId ?? `call_scripted_${index}_${i}`,
          ),
        );
        return wrapResponse(output, `tools_${index}`, turn.usage);
      }
      const text = turn.text ?? JSON.stringify(turn.plan);
      return wrapResponse([makeMessageItem(text)], `plan_${index}`, turn.usage);
    },
  };
}

/**
 * Live OpenAI transport. Constructs the client lazily on first call.
 * Stage A MUST NOT invoke this without PO authorization.
 */
export function createOpenAiTransport(options?: {
  readonly apiKey?: string;
  readonly baseURL?: string;
}): LlmTransport {
  let client: OpenAI | null = null;

  function getClient(): OpenAI {
    if (client) return client;
    const apiKey = options?.apiKey ?? resolveOpenAiApiKey();
    const baseURL = options?.baseURL ?? OFFICIAL_OPENAI_BASE_URL;
    if (baseURL !== OFFICIAL_OPENAI_BASE_URL) {
      throw new Error(
        `Refusing non-official OpenAI base URL: ${baseURL}. Only ${OFFICIAL_OPENAI_BASE_URL} is allowed.`,
      );
    }
    client = new OpenAI({
      apiKey,
      baseURL: OFFICIAL_OPENAI_BASE_URL,
      maxRetries: LLM_COORDINATOR_BOUNDS.maxRetries,
      timeout: LLM_COORDINATOR_BOUNDS.requestTimeoutMs,
    });
    return client;
  }

  return {
    kind: "openai",
    async createResponse(params: ResponsesCreateParams): Promise<OpenAIResponse> {
      const openai = getClient();
      const body: OpenAI.Responses.ResponseCreateParamsNonStreaming = {
        model: params.model || DEFAULT_AGENTHIRE_OPENAI_MODEL,
        input: params.input,
        tools: [...params.tools],
        instructions: params.instructions,
        max_output_tokens: params.maxOutputTokens,
        store: false,
      };
      if (params.structuredPlan) {
        body.text = {
          format: {
            type: "json_schema",
            name: "agenthire_llm_plan",
            strict: true,
            schema: LLM_PLAN_JSON_SCHEMA as unknown as Record<string, unknown>,
          },
        };
      }
      return await openai.responses.create(body, {
        timeout: params.timeoutMs,
        maxRetries: LLM_COORDINATOR_BOUNDS.maxRetries,
      });
    },
  };
}

export { SYSTEM_INSTRUCTIONS, LLM_COORDINATOR_TOOLS };
