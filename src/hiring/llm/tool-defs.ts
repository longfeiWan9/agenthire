/**
 * D10.2-A — Bounded OpenAI Responses function-tool definitions.
 * Strict JSON Schema + allowlist. No shell / FS / RPC / payment tools.
 */

import type { FunctionTool } from "openai/resources/responses/responses";
import { ALLOWED_TOOL_NAMES, type AllowedToolName } from "./types.ts";

const emptyObjectParams = {
  type: "object",
  properties: {},
  additionalProperties: false,
  required: [] as string[],
} as const;

export const LLM_COORDINATOR_TOOLS: readonly FunctionTool[] = [
  {
    type: "function",
    name: "discoverProviders",
    description:
      "Discover Day 9 catalog providers optionally filtered by intent category or free-text query. Returns catalog views only — no network I/O.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: ["string", "null"],
          description: "Optional free-text filter against display name / description / metadata",
        },
        intentKind: {
          type: ["string", "null"],
          description:
            "Optional intent filter: wallet-facts | json-validation | smart-contract-security | search-research | market-intelligence | notarization-escrow | historical-verified-hire-inspect",
        },
      },
      required: ["query", "intentKind"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: "function",
    name: "getProviderCapabilities",
    description:
      "Return a single catalog provider entry by providerKey, including advertised operations and eligibility blockers.",
    parameters: {
      type: "object",
      properties: {
        providerKey: {
          type: "string",
          description: "Exact Day 9 providerKey, e.g. eip155:8453/pga/97015",
        },
      },
      required: ["providerKey"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: "function",
    name: "evaluateCandidates",
    description:
      "Run the deterministic Day 9 capability coordinator against NL text + optional structured inputs. Use to validate routing before hire prep.",
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Natural-language hire request",
        },
        structuredInputsJson: {
          type: ["string", "null"],
          description:
            "Optional JSON object string with structured inputs (address, data, schema, network). Null if none.",
        },
      },
      required: ["text", "structuredInputsJson"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: "function",
    name: "prepareHire",
    description:
      "Prepare an UNAUTHORIZED draft hire for PGA wallet-facts or Agent402 json-validation only. Never signs, pays, or opens the live gate. At most one call per session.",
    parameters: {
      type: "object",
      properties: {
        capability: {
          type: "string",
          enum: ["wallet-facts", "json-validation"],
          description: "Which implemented hire-prep capability to draft",
        },
        userRequest: {
          type: "string",
          description: "Original or clarified user request text",
        },
        structuredInputsJson: {
          type: "string",
          description:
            "JSON object: wallet-facts needs {address, network?}; json-validation needs {data, schema}",
        },
      },
      required: ["capability", "userRequest", "structuredInputsJson"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: "function",
    name: "inspectJamboHistorical",
    description:
      "Read-only inspection of the historical verified Jambo hire evidence. Does NOT authorize payment or create a fresh hire (D10.3).",
    parameters: emptyObjectParams,
    strict: true,
  },
] as const;

export function isAllowedToolName(name: string): name is AllowedToolName {
  return (ALLOWED_TOOL_NAMES as readonly string[]).includes(name);
}

export function assertAllowedToolName(name: string): AllowedToolName {
  if (!isAllowedToolName(name)) {
    throw new Error(`Tool "${name}" is not on the D10.2 allowlist`);
  }
  return name;
}

/** Final structured plan schema for Responses text.format (json_schema). */
export const LLM_PLAN_JSON_SCHEMA = {
  type: "object",
  properties: {
    intentKind: {
      type: "string",
      enum: [
        "wallet-facts",
        "json-validation",
        "smart-contract-security",
        "search-research",
        "market-intelligence",
        "notarization-escrow",
        "historical-verified-hire-inspect",
        "unknown",
        "ambiguous",
      ],
    },
    capabilityId: { type: ["string", "null"] },
    selectedProviderKey: { type: ["string", "null"] },
    structuredInputs: {
      type: ["object", "null"],
      additionalProperties: true,
    },
    shouldPrepareHire: { type: "boolean" },
    rationale: { type: "string" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
  },
  required: [
    "intentKind",
    "capabilityId",
    "selectedProviderKey",
    "structuredInputs",
    "shouldPrepareHire",
    "rationale",
    "confidence",
  ],
  additionalProperties: false,
} as const;

export const SYSTEM_INSTRUCTIONS = `You are AgentHire's bounded hiring coordinator planner.

Rules:
- Use ONLY the provided tools. Never invent providers, quotes, adapters, or payments.
- Prefer discoverProviders → getProviderCapabilities → evaluateCandidates before prepareHire.
- prepareHire is allowed at most once and ONLY for wallet-facts or json-validation with validated inputs.
- Jambo is historical inspect-only via inspectJamboHistorical — never prepare a fresh Jambo hire.
- Unsupported / unintegrated providers may be listed but must NOT be treated as executable.
- Never request private keys, signers, approvals, payment headers, shell, filesystem, or arbitrary URLs.
- Budget, network, and live gate are immutable and closed.
- After tools, return a final JSON plan matching the schema (intentKind, capabilityId, selectedProviderKey, structuredInputs, shouldPrepareHire, rationale, confidence).
- If inputs are missing, set shouldPrepareHire=false and list missing fields in rationale.
`;
