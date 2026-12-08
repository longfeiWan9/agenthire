/**
 * D15.2 — Capability-aware MOCKED LLM transport.
 *
 * Never contacts OpenAI. Inspects NL + structured inputs and emits
 * catalog-grounded tool calls + plans. Labeled MOCKED_LLM — never "real LLM".
 *
 * MOCK_LLM_ONLY / NO_PAID_API / NO_PAYMENT / NO_SIGNING
 */

import {
  extractEvmAddressCandidate,
  validateEvmAddress,
} from "../../adapters/evm-address.ts";
import {
  classifyWalletRequest,
  isFactsClarification,
  isFormatClarification,
} from "../wallet-request-kind.ts";
import type { LlmTransport, ScriptedTurn } from "./transport.ts";
import { createScriptedTransport } from "./transport.ts";

export const MOCKED_LLM_TRANSPORT_LABEL = "MOCKED_LLM_TRANSPORT" as const;

export type MockedTransportIntent =
  | "wallet-facts"
  | "address-format"
  | "wallet-check-ambiguous"
  | "json-validation"
  | "unsupported"
  | "invented-agent"
  | "ambiguous"
  | "jambo-historical"
  | "protocol-demo";

export type MockedInputIssue = {
  readonly field: string;
  readonly code: string;
  readonly message: string;
};

export type MockedTransportAnalysis = {
  readonly intent: MockedTransportIntent;
  readonly address: string | null;
  readonly hasData: boolean;
  readonly hasSchema: boolean;
  readonly missingInputs: readonly string[];
  readonly inputIssues: readonly MockedInputIssue[];
  readonly inventedAgentName: string | null;
};

function hasOwn(obj: Record<string, unknown> | undefined, key: string): boolean {
  return Boolean(obj && Object.prototype.hasOwnProperty.call(obj, key));
}

/**
 * Heuristic intent analysis for the mocked transport only.
 * Real live LLM would use tools; this stays offline and catalog-grounded.
 */
export function analyzeMockedHireRequest(args: {
  readonly text: string;
  readonly structuredInputs?: Record<string, unknown>;
}): MockedTransportAnalysis {
  const text = args.text.toLowerCase();
  const inputs = args.structuredInputs ?? {};
  const addressCandidate =
    (typeof inputs.address === "string" ? inputs.address.trim() : null) ??
    extractEvmAddressCandidate(args.text);
  const addressIssues: MockedInputIssue[] = [];
  let address: string | null = null;
  if (addressCandidate) {
    const validated = validateEvmAddress(addressCandidate);
    if (validated.ok) {
      address = validated.value;
    } else {
      addressIssues.push({
        field: "address",
        code: validated.code,
        message: validated.message,
      });
    }
  }
  const hasData = hasOwn(inputs, "data");
  const hasSchema = hasOwn(inputs, "schema");

  const inventedMatch = text.match(
    /\b(?:hire|use|call)\s+(?:the\s+)?([a-z0-9_-]*(?:fake|invented|hallucinated|nonexistent)[a-z0-9_-]*)\b/i,
  );
  if (inventedMatch || /\binvented agent\b|\bfakeagent\b|\bnot-in-catalog\b/i.test(text)) {
    return {
      intent: "invented-agent",
      address,
      hasData,
      hasSchema,
      missingInputs: [],
      inputIssues: addressIssues,
      inventedAgentName: inventedMatch?.[1] ?? "FakeAgent",
    };
  }

  if (
    /\bjambo\b/.test(text) &&
    (/\bhistoric/.test(text) || /\binspect\b/.test(text) || /\bverified\b/.test(text))
  ) {
    return {
      intent: "jambo-historical",
      address,
      hasData,
      hasSchema,
      missingInputs: [],
      inputIssues: addressIssues,
      inventedAgentName: null,
    };
  }

  if (
    /\bjambo\b/.test(text) &&
    (/\bprotocol-?demo\b/.test(text) || /\bfresh hire\b/.test(text))
  ) {
    return {
      intent: "protocol-demo",
      address,
      hasData,
      hasSchema,
      missingInputs: [],
      inputIssues: addressIssues,
      inventedAgentName: null,
    };
  }

  const walletKind = classifyWalletRequest(args.text);
  const checkKindRaw = inputs.walletCheckKind;
  const checkKind =
    checkKindRaw === "format" || checkKindRaw === "facts"
      ? checkKindRaw
      : isFormatClarification(args.text)
        ? "format"
        : isFactsClarification(args.text)
          ? "facts"
          : null;

  const wantsJson =
    /\bjson[- ]?valid/.test(text) ||
    (/\bschema\b/.test(text) && /\b(json|payload|validate|check)\b/.test(text)) ||
    /\bvalidate (this |my )?json\b/.test(text) ||
    /\bcheck (this |my )?json\b/.test(text) ||
    /\bagainst (my |the )?schema\b/.test(text) ||
    /\bpayload that an application\b/.test(text);

  const wantsSecurity =
    /\b(smart[- ]?contract|solidity|audit|reentrancy|exploit)\b/.test(text);
  const wantsResearch =
    /\b(search the web|market intelligence|notariz|escrow)\b/.test(text);

  if (wantsSecurity || wantsResearch) {
    return {
      intent: "unsupported",
      address,
      hasData,
      hasSchema,
      missingInputs: [],
      inputIssues: addressIssues,
      inventedAgentName: null,
    };
  }

  if (
    (walletKind === "address-format" || checkKind === "format") &&
    !wantsJson
  ) {
    const missing: string[] = [];
    if (!address && addressIssues.length === 0) missing.push("address");
    if (!address && addressIssues.length > 0) missing.push("address");
    return {
      intent: "address-format",
      address,
      hasData,
      hasSchema,
      missingInputs: missing,
      inputIssues: addressIssues,
      inventedAgentName: null,
    };
  }

  if (walletKind === "ambiguous-wallet" && checkKind == null && !wantsJson) {
    return {
      intent: "wallet-check-ambiguous",
      address,
      hasData,
      hasSchema,
      missingInputs: ["walletCheckKind"],
      inputIssues: addressIssues,
      inventedAgentName: null,
    };
  }

  const wantsWallet =
    walletKind === "wallet-facts" ||
    checkKind === "facts" ||
    /\bwallet[- ]?facts?\b/.test(text) ||
    /\bbalances?\b/.test(text) ||
    /\bholdings?\b/.test(text) ||
    /\beth\/usdc\b/.test(text) ||
    (/\bwallet\b/.test(text) &&
      /\b(look\s*up|lookup|get|facts?|information|info|details?)\b/.test(text));

  if (wantsWallet && !wantsJson) {
    const missing: string[] = [];
    if (!address) missing.push("address");
    return {
      intent: "wallet-facts",
      address,
      hasData,
      hasSchema,
      missingInputs: missing,
      inputIssues: addressIssues,
      inventedAgentName: null,
    };
  }

  if (wantsJson) {
    const missing: string[] = [];
    if (!hasData) missing.push("data");
    if (!hasSchema) missing.push("schema");
    return {
      intent: "json-validation",
      address,
      hasData,
      hasSchema,
      missingInputs: missing,
      inputIssues: addressIssues,
      inventedAgentName: null,
    };
  }

  if ((address || addressIssues.length > 0) && !wantsJson) {
    const missing: string[] = [];
    if (!address) missing.push("address");
    return {
      intent: "wallet-facts",
      address,
      hasData,
      hasSchema,
      missingInputs: missing,
      inputIssues: addressIssues,
      inventedAgentName: null,
    };
  }

  return {
    intent: "ambiguous",
    address,
    hasData,
    hasSchema,
    missingInputs: [],
    inputIssues: addressIssues,
    inventedAgentName: null,
  };
}

function buildTurns(analysis: MockedTransportAnalysis, userText: string): ScriptedTurn[] {
  if (analysis.intent === "invented-agent") {
    return [
      {
        type: "function_calls",
        calls: [
          {
            name: "discoverProviders",
            arguments: {
              query: analysis.inventedAgentName,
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
          missingInputs: [],
          candidateProviderKeys: [],
          extractedInputsJson: null,
          shouldPrepareHire: false,
          rationale: `MOCKED_LLM: "${analysis.inventedAgentName}" is not in the catalog — refusing invented agent`,
          confidence: "high",
        },
      },
    ];
  }

  if (analysis.intent === "unsupported") {
    return [
      {
        type: "function_calls",
        calls: [
          {
            name: "discoverProviders",
            arguments: {
              query: "security",
              capabilityId: null,
              intentKind: "smart-contract-security",
              network: null,
            },
          },
        ],
      },
      {
        type: "final_plan",
        plan: {
          intentKind: "smart-contract-security",
          capabilityId: null,
          selectedProviderKey: null,
          inputSource: "none",
          missingInputs: [],
          candidateProviderKeys: [],
          extractedInputsJson: null,
          shouldPrepareHire: false,
          rationale:
            "MOCKED_LLM: catalog may list related agents but no hire-prep adapter is executable for this task",
          confidence: "high",
        },
      },
    ];
  }

  if (analysis.intent === "jambo-historical") {
    return [
      {
        type: "function_calls",
        calls: [{ name: "inspectJamboHistorical", arguments: {} }],
      },
      {
        type: "final_plan",
        plan: {
          intentKind: "historical-verified-hire-inspect",
          capabilityId: null,
          selectedProviderKey: "eip155:84532/jambo/368",
          inputSource: "none",
          missingInputs: [],
          candidateProviderKeys: ["eip155:84532/jambo/368"],
          extractedInputsJson: null,
          shouldPrepareHire: false,
          rationale: "MOCKED_LLM: historical Jambo inspect only — no fresh hire",
          confidence: "high",
        },
      },
    ];
  }

  if (analysis.intent === "protocol-demo") {
    return [
      {
        type: "function_calls",
        calls: [
          {
            name: "discoverProviders",
            arguments: {
              query: "jambo protocol-demo",
              capabilityId: null,
              intentKind: "protocol-demo",
              network: "eip155:84532",
            },
          },
        ],
      },
      {
        type: "final_plan",
        plan: {
          intentKind: "protocol-demo",
          capabilityId: "cap:protocol-demo",
          selectedProviderKey: "eip155:84532/jambo/368",
          inputSource: "none",
          missingInputs: [],
          candidateProviderKeys: ["eip155:84532/jambo/368"],
          extractedInputsJson: null,
          shouldPrepareHire: false,
          rationale:
            "MOCKED_LLM: catalog protocol-demo → unauthorized Jambo fresh-hire prep (not payment)",
          confidence: "high",
        },
      },
    ];
  }

  if (analysis.intent === "wallet-check-ambiguous") {
    return [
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
      },
      {
        type: "final_plan",
        plan: {
          intentKind: "wallet-facts",
          capabilityId: "cap:pga-wallet-facts@1.0",
          selectedProviderKey: "eip155:8453/pga/97015",
          inputSource: "none",
          missingInputs: ["walletCheckKind"],
          candidateProviderKeys: ["eip155:8453/pga/97015"],
          extractedInputsJson: null,
          shouldPrepareHire: false,
          rationale:
            "MOCKED_LLM: ambiguous wallet check — clarify local format/checksum vs chargeable PGA wallet-facts (no hire yet)",
          confidence: "medium",
        },
      },
    ];
  }

  if (analysis.intent === "address-format") {
    return [
      {
        type: "final_plan",
        plan: {
          intentKind: "address-format-check",
          capabilityId: null,
          selectedProviderKey: null,
          inputSource: analysis.address ? "supplied" : "none",
          missingInputs: [...analysis.missingInputs],
          candidateProviderKeys: [],
          extractedInputsJson: analysis.address
            ? JSON.stringify({ address: analysis.address, walletCheckKind: "format" })
            : null,
          shouldPrepareHire: false,
          rationale:
            "MOCKED_LLM: local deterministic address format/checksum check only — free, no chargeable hire",
          confidence: "high",
        },
      },
    ];
  }

  if (analysis.intent === "wallet-facts") {
    const turns: ScriptedTurn[] = [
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
      },
      {
        type: "function_calls",
        calls: [
          {
            name: "validateServiceInput",
            arguments: {
              capability: "wallet-facts",
              inputSource: "request",
              structuredInputsJson: null,
            },
          },
        ],
      },
    ];

    if (analysis.missingInputs.length > 0 || analysis.inputIssues.length > 0) {
      const issueNote =
        analysis.inputIssues.length > 0
          ? `invalid ${analysis.inputIssues.map((i) => `${i.field}:${i.code}`).join(",")}`
          : "address is still missing";
      turns.push({
        type: "final_plan",
        plan: {
          intentKind: "wallet-facts",
          capabilityId: "cap:pga-wallet-facts@1.0",
          selectedProviderKey: "eip155:8453/pga/97015",
          inputSource: "none",
          missingInputs: [...analysis.missingInputs],
          candidateProviderKeys: ["eip155:8453/pga/97015"],
          extractedInputsJson: null,
          shouldPrepareHire: false,
          rationale: `MOCKED_LLM: PGA wallet-facts matches, but ${issueNote} — asking for clarification (no prepared hire)`,
          confidence: "high",
        },
      });
      return turns;
    }

    turns.push({
      type: "function_calls",
      calls: [
        {
          name: "evaluateCandidates",
          arguments: {
            text: userText,
            inputSource: "request",
            structuredInputsJson: null,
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
            userRequest: userText,
            inputSource: "request",
            structuredInputsJson: null,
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
        inputSource: "supplied",
        missingInputs: [],
        candidateProviderKeys: ["eip155:8453/pga/97015"],
        extractedInputsJson: null,
        shouldPrepareHire: true,
        rationale: "MOCKED_LLM: PGA wallet-facts ready — unauthorized draft only",
        confidence: "high",
      },
    });
    return turns;
  }

  if (analysis.intent === "json-validation") {
    const turns: ScriptedTurn[] = [
      {
        type: "function_calls",
        calls: [
          {
            name: "discoverProviders",
            arguments: {
              query: null,
              capabilityId: "json-validation@1.0",
              intentKind: "json-validation",
              network: null,
            },
          },
        ],
      },
      {
        type: "function_calls",
        calls: [
          {
            name: "validateServiceInput",
            arguments: {
              capability: "json-validation",
              inputSource: "request",
              structuredInputsJson: null,
            },
          },
        ],
      },
    ];

    if (analysis.missingInputs.length > 0) {
      turns.push({
        type: "final_plan",
        plan: {
          intentKind: "json-validation",
          capabilityId: "cap:agent402-json-validation@1.0",
          selectedProviderKey: "eip155:8453/agent402/94639",
          inputSource: analysis.hasData || analysis.hasSchema ? "supplied" : "none",
          missingInputs: [...analysis.missingInputs],
          candidateProviderKeys: ["eip155:8453/agent402/94639"],
          extractedInputsJson: null,
          shouldPrepareHire: false,
          rationale:
            "MOCKED_LLM: Agent402 json-validation matches, waiting for missing inputs",
          confidence: "high",
        },
      });
      return turns;
    }

    turns.push({
      type: "function_calls",
      calls: [
        {
          name: "evaluateCandidates",
          arguments: {
            text: userText,
            inputSource: "request",
            structuredInputsJson: null,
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
            capability: "json-validation",
            userRequest: userText,
            inputSource: "request",
            structuredInputsJson: null,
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
        inputSource: "supplied",
        missingInputs: [],
        candidateProviderKeys: ["eip155:8453/agent402/94639"],
        extractedInputsJson: null,
        shouldPrepareHire: true,
        rationale:
          "MOCKED_LLM: Agent402 json-validation ready — unauthorized draft only",
        confidence: "high",
      },
    });
    return turns;
  }

  // ambiguous
  return [
    {
      type: "function_calls",
      calls: [
        {
          name: "discoverProviders",
          arguments: {
            query: null,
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
        intentKind: "ambiguous",
        capabilityId: null,
        selectedProviderKey: null,
        inputSource: "none",
        missingInputs: [],
        candidateProviderKeys: [],
        extractedInputsJson: null,
        shouldPrepareHire: false,
        rationale:
          "MOCKED_LLM: please clarify whether you need wallet facts, JSON validation, or another catalog capability",
        confidence: "low",
      },
    },
  ];
}

/**
 * Build a mocked LLM transport for one coordinator invocation.
 * Always kind=scripted so openAiApiCalled stays false.
 */
export function createCapabilityAwareMockTransport(args: {
  readonly text: string;
  readonly structuredInputs?: Record<string, unknown>;
}): LlmTransport {
  const analysis = analyzeMockedHireRequest(args);
  const turns = buildTurns(analysis, args.text);
  return createScriptedTransport(turns);
}
