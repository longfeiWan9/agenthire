/**
 * D11.4-C — Presentation helpers for guided hiring conversation.
 *
 * Backend coordinator remains authoritative. Frontend only formats
 * follow-up questions and merges validated structured inputs.
 *
 * OFFLINE_ONLY / NO_PAYMENT / NO_SIGNING
 */

import type { ApplicationHireView } from "../hiring/application-hire-types.ts";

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
  readonly readyForProposal: boolean;
  readonly unsupported: boolean;
};

export function extractAddressCandidate(text: string): string | null {
  const match = text.match(ADDRESS_RE);
  return match ? match[0]! : null;
}

export function mergeStructuredInputs(args: {
  readonly existing: Record<string, unknown> | null | undefined;
  readonly followUpText: string;
  readonly missingRequiredInputs: readonly string[];
}): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...(args.existing ?? {}),
  };
  const address = extractAddressCandidate(args.followUpText);
  if (
    address &&
    (args.missingRequiredInputs.includes("address") || !next.address)
  ) {
    next.address = address;
  }

  // If follow-up looks like JSON for json-validation, accept it.
  const trimmed = args.followUpText.trim();
  if (
    (trimmed.startsWith("{") || trimmed.startsWith("[")) &&
    (args.missingRequiredInputs.includes("data") ||
      args.missingRequiredInputs.includes("schema") ||
      args.missingRequiredInputs.includes("data/schema"))
  ) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        if ("data" in parsed) next.data = parsed.data;
        if ("schema" in parsed) next.schema = parsed.schema;
        if (!("data" in parsed) && !("schema" in parsed)) {
          // Treat whole object as data only when schema already present.
          if (next.schema != null && next.data == null) next.data = parsed;
        }
      }
    } catch {
      // leave unchanged — invalid JSON is corrected on the next turn
    }
  }

  return next;
}

export function presentGuidedAssistantReply(
  view: ApplicationHireView,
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

  const recommendation = provider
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
    const askJson =
      missing.includes("data") ||
      missing.includes("schema") ||
      missing.includes("data/schema");
    const followUpQuestion = askAddress
      ? `${recommendation?.agent ?? "This agent"} can help with wallet information. Which wallet address would you like to look up?`
      : askJson
        ? `${recommendation?.agent ?? "This agent"} needs JSON data and a schema. Paste the JSON inputs to continue.`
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
      readyForProposal: false,
      unsupported: true,
    };
  }

  return {
    summary: recommendation
      ? `Prepared an offline hire proposal with ${recommendation.agent}.`
      : "Prepared an offline hire proposal.",
    followUpQuestion: null,
    missingRequiredInputs: [],
    recommendation,
    readyForProposal: true,
    unsupported: false,
  };
}
