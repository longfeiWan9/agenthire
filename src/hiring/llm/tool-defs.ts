/**
 * D10.2-C — Bounded OpenAI Responses function-tool definitions.
 * Strict JSON Schema + allowlist. No shell / FS / RPC / payment tools.
 */

import type { FunctionTool } from "openai/resources/responses/responses";
import { capabilityVocabularyForPrompt } from "./capability-vocabulary.ts";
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
      "Discover Day 9 catalog providers from recorded catalog evidence (not live on-chain discovery). Prefer capabilityId for canonical identifiers (versioned or unversioned). Use query only for free-text name/description search. Optional intentKind and network filters are enforced when supplied. Empty results are honest zero-matches — try capabilityId or omit an over-narrow free-text query.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: ["string", "null"],
          description:
            "Optional free-text filter against display name / description / providerKey / raw metadata. Do NOT put canonical capability IDs here — use capabilityId. Null if unused.",
        },
        capabilityId: {
          type: ["string", "null"],
          description:
            "Optional canonical capability identifier, e.g. json-validation, json-validation@1.0, or cap:agent402-json-validation@1.0. Null if unused.",
        },
        intentKind: {
          type: ["string", "null"],
          description:
            "Optional intent filter: wallet-facts | json-validation | smart-contract-security | search-research | market-intelligence | notarization-escrow | historical-verified-hire-inspect | protocol-demo. Null if unused.",
        },
        network: {
          type: ["string", "null"],
          description:
            "Optional registration/payment network filter such as eip155:8453 or eip155:84532. Explicit incompatible networks exclude providers. Null if unused.",
        },
      },
      required: ["query", "capabilityId", "intentKind", "network"],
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
      "Run the deterministic Day 9 capability coordinator against NL text. Prefer inputSource=request to reuse the original coordinator structured inputs; do not resupply arbitrary JSON when the caller already provided data/schema/address.",
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Natural-language hire request",
        },
        inputSource: {
          type: "string",
          enum: ["request", "inline", "none"],
          description:
            "request = use original coordinator structured inputs; inline = parse structuredInputsJson; none = no structured inputs",
        },
        structuredInputsJson: {
          type: ["string", "null"],
          description:
            "Only when inputSource=inline: JSON object string with structured inputs. Otherwise null.",
        },
      },
      required: ["text", "inputSource", "structuredInputsJson"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: "function",
    name: "validateServiceInput",
    description:
      "Validate hire inputs against adapter rules WITHOUT creating a draft hire. Use for implemented hire-prep capabilities to check missing/invalid fields before prepareHire. Never pays, signs, or quotes.",
    parameters: {
      type: "object",
      properties: {
        capability: {
          type: "string",
          enum: [
            "wallet-facts",
            "json-validation",
            "token-security-scan",
            "trade-signal",
            "notarize",
          ],
          description: "Which adapter validator to run",
        },
        inputSource: {
          type: "string",
          enum: ["request", "inline"],
          description:
            "request = authoritative original coordinator inputs; inline = parse structuredInputsJson",
        },
        structuredInputsJson: {
          type: ["string", "null"],
          description:
            "Only when inputSource=inline: JSON object for the capability inputs. Null when inputSource=request.",
        },
      },
      required: ["capability", "inputSource", "structuredInputsJson"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: "function",
    name: "prepareHire",
    description:
      "Prepare an UNAUTHORIZED draft hire for an implemented hire-prep capability (wallet-facts, json-validation, token-security-scan, trade-signal, notarize). Prefer inputSource=request. Never signs, pays, trades, or notarizes on-chain. At most one call per session.",
    parameters: {
      type: "object",
      properties: {
        capability: {
          type: "string",
          enum: [
            "wallet-facts",
            "json-validation",
            "token-security-scan",
            "trade-signal",
            "notarize",
          ],
          description: "Which implemented hire-prep capability to draft",
        },
        userRequest: {
          type: "string",
          description: "Original or clarified user request text",
        },
        inputSource: {
          type: "string",
          enum: ["request", "inline"],
          description:
            "request = authoritative original coordinator inputs; inline = parse structuredInputsJson (must not override request when request inputs exist for the same fields)",
        },
        structuredInputsJson: {
          type: ["string", "null"],
          description:
            "Only when inputSource=inline: JSON object for the capability inputs. Null when inputSource=request.",
        },
      },
      required: [
        "capability",
        "userRequest",
        "inputSource",
        "structuredInputsJson",
      ],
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

/**
 * Final structured plan schema for Responses text.format (json_schema).
 * Closed coordination fields only — no open-ended structuredInputs object
 * (D10.2-B failure: additionalProperties:true rejected by OpenAI strict mode).
 */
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
        "protocol-demo",
        "unknown",
        "ambiguous",
      ],
    },
    capabilityId: { type: ["string", "null"] },
    selectedProviderKey: { type: ["string", "null"] },
    inputSource: {
      type: "string",
      enum: ["supplied", "extracted", "none"],
      description:
        "supplied = use original user structured inputs; extracted = parse extractedInputsJson; none = no structured inputs",
    },
    missingInputs: {
      type: "array",
      items: { type: "string" },
    },
    candidateProviderKeys: {
      type: "array",
      items: { type: "string" },
    },
    extractedInputsJson: {
      type: ["string", "null"],
      description:
        "Bounded JSON object string only when inputSource=extracted. Null otherwise. Never overrides authoritative supplied inputs.",
    },
    shouldPrepareHire: { type: "boolean" },
    rationale: { type: "string" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
  },
  required: [
    "intentKind",
    "capabilityId",
    "selectedProviderKey",
    "inputSource",
    "missingInputs",
    "candidateProviderKeys",
    "extractedInputsJson",
    "shouldPrepareHire",
    "rationale",
    "confidence",
  ],
  additionalProperties: false,
} as const;

export const SYSTEM_INSTRUCTIONS = `You are AgentHire's bounded hiring coordinator planner.

Rules:
- Use ONLY the provided tools. Never invent providers, quotes, adapters, or payments.
- Prefer discoverProviders → getProviderCapabilities → evaluateCandidates → validateServiceInput before prepareHire.
- For discoverProviders: put canonical capability identifiers in capabilityId (not query). Free-text query is name/description search only.
- Documented hireable capability vocabulary:
${capabilityVocabularyForPrompt()}
- Catalog metadata is recorded/historical evidence, not live availability.
- Unsupported / unintegrated providers may be listed but must NOT be treated as executable.
- Never invent agents, services, networks, prices, or payment requirements.
- validateServiceInput checks adapter inputs without drafting a hire.
- prepareHire is allowed at most once and ONLY for implemented hire-prep capabilities (wallet-facts, json-validation, token-security-scan, trade-signal, notarize).
- Prefer inputSource=request on evaluateCandidates/validateServiceInput/prepareHire when the user already supplied structured JSON (data/schema/address). Do not regenerate or replace those values.
- Jambo is historical inspect-only via inspectJamboHistorical — never prepare a fresh Jambo hire via prepareHire.
- Never request private keys, signers, approvals, payment headers, shell, filesystem, or arbitrary URLs.
- Never call payment, quote, sign, approve, deploy, or execute tools — they do not exist.
- Budget, network, and live gate are immutable and closed.
- When the user has confirmed a network, search only that network. discoverProviders is already limited to it. Do not offer agents from the other network, and do not invent a seller when none match — including a Base Mainnet latest-block or chain-id service.
- After tools, return a final JSON plan matching the schema (intentKind, capabilityId, selectedProviderKey, inputSource, missingInputs, candidateProviderKeys, extractedInputsJson, shouldPrepareHire, rationale, confidence).
- If the caller supplied structured inputs, set inputSource=supplied and extractedInputsJson=null.
- If inputs are missing, set shouldPrepareHire=false and list missing fields in missingInputs / rationale.
`;
