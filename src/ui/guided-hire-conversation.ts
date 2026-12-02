/**
 * D11.4-C4 — Presentation helpers for guided hiring conversation.
 *
 * Backend coordinator remains authoritative. Frontend only formats
 * follow-up questions and merges validated structured inputs.
 *
 * OFFLINE_ONLY / NO_PAYMENT / NO_SIGNING
 */

import type { ApplicationHireView } from "../hiring/application-hire-types.ts";
import type { ValidatedHireContext } from "./hire-context.ts";

const ADDRESS_RE = /0x[0-9a-fA-F]{40}/;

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
  const match = text.match(ADDRESS_RE);
  return match ? match[0]! : null;
}

function tryParseJson(text: string): unknown | null {
  const trimmed = text.trim();
  if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

/**
 * Merge conversational follow-ups into structured inputs.
 * JSON validation is sequential: collect data first, then schema.
 */
export function mergeStructuredInputs(args: {
  readonly existing: Record<string, unknown> | null | undefined;
  readonly followUpText: string;
  readonly missingRequiredInputs: readonly string[];
}): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...(args.existing ?? {}),
  };
  const missing = args.missingRequiredInputs;
  const address = extractAddressCandidate(args.followUpText);
  if (address && (missing.includes("address") || !next.address)) {
    next.address = address;
  }

  const parsed = tryParseJson(args.followUpText);
  if (parsed != null) {
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      const obj = parsed as Record<string, unknown>;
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
    } else if (Array.isArray(parsed)) {
      if (missing.includes("data") && next.data == null) {
        next.data = parsed;
      }
    }
  }

  return next;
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
