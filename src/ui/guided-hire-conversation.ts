/**
 * D11.4-C4 — Presentation helpers for guided hiring conversation.
 *
 * Backend coordinator remains authoritative. Frontend only formats
 * follow-up questions and merges validated structured inputs.
 *
 * OFFLINE_ONLY / NO_PAYMENT / NO_SIGNING
 */

import {
  extractEvmAddressCandidate,
  validateEvmAddress,
} from "../adapters/evm-address.ts";
import type { ApplicationHireView } from "../hiring/application-hire-types.ts";
import type { ValidatedHireContext } from "./hire-context.ts";

export type GuidedAssistantReply = {
  readonly summary: string;
  readonly followUpQuestion: string | null;
  readonly missingRequiredInputs: readonly string[];
  readonly recommendation: {
    readonly agent: string;
    readonly service: string;
    readonly reason: string;
  } | null;
  readonly stage:
    | "recommendation"
    | "missing-input"
    | "hire-prep"
    | "unsupported";
  readonly readyForProposal: boolean;
  readonly unsupported: boolean;
};

export function extractAddressCandidate(text: string): string | null {
  const candidate = extractEvmAddressCandidate(text);
  if (!candidate) return null;
  const validated = validateEvmAddress(candidate);
  return validated.ok ? validated.value : null;
}

export type MergeStructuredInputsResult = {
  readonly inputs: Record<string, unknown>;
  readonly parseError: string | null;
  readonly addressError: string | null;
};

function tryParseJson(
  text: string,
): { ok: true; value: unknown } | { ok: false; message: string } | null {
  const trimmed = text.trim();
  if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) return null;
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `That JSON could not be parsed (${err.message}). Please paste valid JSON.`
          : "That JSON could not be parsed. Please paste valid JSON.",
    };
  }
}

/**
 * Merge conversational follow-ups into structured inputs.
 * JSON validation is sequential: collect data first, then schema.
 * Invalid addresses / malformed JSON are reported without inventing values.
 */
export function mergeStructuredInputs(args: {
  readonly existing: Record<string, unknown> | null | undefined;
  readonly followUpText: string;
  readonly missingRequiredInputs: readonly string[];
}): MergeStructuredInputsResult {
  const next: Record<string, unknown> = {
    ...(args.existing ?? {}),
  };
  const missing = args.missingRequiredInputs;
  let addressError: string | null = null;
  let parseError: string | null = null;

  const rawAddress = extractEvmAddressCandidate(args.followUpText);
  if (rawAddress && (missing.includes("address") || !next.address)) {
    const validated = validateEvmAddress(rawAddress);
    if (validated.ok) {
      next.address = validated.value;
    } else {
      addressError = validated.message;
    }
  } else if (
    missing.includes("address") &&
    /^0x/i.test(args.followUpText.trim())
  ) {
    const validated = validateEvmAddress(args.followUpText.trim());
    if (!validated.ok) addressError = validated.message;
  }

  const parsed = tryParseJson(args.followUpText);
  if (parsed && !parsed.ok) {
    parseError = parsed.message;
  } else if (parsed && parsed.ok) {
    const value = parsed.value;
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const obj = value as Record<string, unknown>;
      if ("data" in obj && missing.includes("data")) next.data = obj.data;
      if ("schema" in obj && missing.includes("schema")) next.schema = obj.schema;
      if (!("data" in obj) && !("schema" in obj)) {
        if (missing.includes("data") && next.data == null) {
          next.data = obj;
        } else if (
          missing.includes("schema") &&
          next.data != null &&
          next.schema == null
        ) {
          next.schema = obj;
        }
      }
    } else if (Array.isArray(value)) {
      if (missing.includes("data") && next.data == null) {
        next.data = value;
      }
    }
  }

  return { inputs: next, parseError, addressError };
}

export function presentGuidedAssistantReply(
  view: ApplicationHireView,
  context?: ValidatedHireContext | null,
): GuidedAssistantReply {
  const missing = view.coordinator?.missingRequiredInputs ?? [];
  const provider =
    view.coordinator?.relevantProviders?.[0] ??
    (view.selectedProviderKey
      ? {
          displayName: view.selectedProviderKey,
          selectedOperation: { label: view.detectedCapabilityId ?? "service" },
          matchReason: view.phaseReason,
        }
      : null);

  const recommendation = context
    ? {
        agent: context.displayName,
        service: context.serviceName,
        reason: `Selected from Discover · ${context.networkLabel}`,
      }
    : provider
      ? {
          agent: String(
            (provider as { displayName?: string }).displayName ??
              view.selectedProviderKey,
          ),
          service: String(
            (provider as { selectedOperation?: { label?: string } })
              .selectedOperation?.label ??
              view.detectedCapabilityId ??
              "Matched service",
          ),
          reason: String(
            (provider as { matchReason?: string }).matchReason ??
              view.phaseReason,
          ),
        }
      : null;

  if (view.phase === "INPUT_REQUIRED" || view.pathKind === "incomplete") {
    const askAddress = missing.includes("address");
    const askData = missing.includes("data");
    const askSchema = missing.includes("schema") && !askData;
    const followUpQuestion = askAddress
      ? `${recommendation?.agent ?? "This agent"} can help with wallet information. Which wallet address would you like to look up?`
      : askData
        ? `${recommendation?.agent ?? "This agent"} will validate JSON. Paste the JSON data you want checked.`
        : askSchema
          ? "Thanks — I have the data. Now paste the JSON Schema to validate against."
          : missing.length > 0
            ? `I still need: ${missing.join(", ")}.`
            : "I need a bit more information to prepare this hire.";

    return {
      summary: recommendation
        ? `Matched ${recommendation.agent} for ${recommendation.service}.`
        : "I found a matching capability, but some inputs are still missing.",
      followUpQuestion,
      missingRequiredInputs: missing,
      recommendation,
      stage: "missing-input",
      readyForProposal: false,
      unsupported: false,
    };
  }

  if (
    view.phase === "NO_SUPPORTED_PROVIDER" ||
    view.pathKind === "unsupported" ||
    view.pathKind === "rejection"
  ) {
    return {
      summary:
        "I could not confidently match that request to a supported hire-preparation path in this demo.",
      followUpQuestion:
        "Try a wallet lookup, JSON validation, Jambo testnet prep, or historical Jambo inspect example.",
      missingRequiredInputs: [],
      recommendation: null,
      stage: "unsupported",
      readyForProposal: false,
      unsupported: true,
    };
  }

  return {
    summary: recommendation
      ? `Prepared an offline hire proposal with ${recommendation.agent} for ${recommendation.service}.`
      : "Prepared an offline hire proposal.",
    followUpQuestion: null,
    missingRequiredInputs: [],
    recommendation,
    stage: "hire-prep",
    readyForProposal: true,
    unsupported: false,
  };
}

/** Opening assistant line when Discover deep-links a validated service. */
export function presentContextualHireOpening(
  context: ValidatedHireContext,
): GuidedAssistantReply {
  const missing = context.requiredInputs;
  const askAddress = missing.includes("address");
  const askData = missing.includes("data");
  const followUpQuestion =
    context.hireServiceKind === "jambo-historical"
      ? null
      : context.hireServiceKind === "protocol-demo"
        ? null
        : askAddress
          ? `Which wallet address should ${context.displayName} look up?`
          : askData
            ? `Paste the JSON data you want ${context.displayName} to validate.`
            : missing.length > 0
              ? `I still need: ${missing.join(", ")}.`
              : null;

  return {
    summary: `You selected ${context.displayName} · ${context.serviceName} on ${context.networkLabel}. I'll keep that agent and service for this hire.`,
    followUpQuestion,
    missingRequiredInputs: missing,
    recommendation: {
      agent: context.displayName,
      service: context.serviceName,
      reason: `Selected from Discover · adapter ${context.adapterId ?? "n/a"}`,
    },
    stage: followUpQuestion ? "missing-input" : "recommendation",
    readyForProposal: followUpQuestion == null,
    unsupported: false,
  };
}
