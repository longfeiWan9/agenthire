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
import {
  isFactsClarification,
  isFormatClarification,
} from "../hiring/wallet-request-kind.ts";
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

  if (
    (missing.includes("walletCheckKind") || next.walletCheckKind == null) &&
    next.walletCheckKind !== "format" &&
    next.walletCheckKind !== "facts"
  ) {
    if (isFormatClarification(args.followUpText)) {
      next.walletCheckKind = "format";
    } else if (isFactsClarification(args.followUpText)) {
      next.walletCheckKind = "facts";
    }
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
      if ("chain" in obj && missing.includes("chain") && typeof obj.chain === "string") {
        next.chain = obj.chain;
      }
      if (
        "symbol" in obj &&
        missing.includes("symbol") &&
        typeof obj.symbol === "string"
      ) {
        next.symbol = obj.symbol;
      }
      if (
        "sha256" in obj &&
        missing.includes("sha256") &&
        typeof obj.sha256 === "string"
      ) {
        next.sha256 = obj.sha256;
      }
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

  const trimmed = args.followUpText.trim();
  // Prefer symbol capture over chain aliases when both are missing — "ETH"
  // is a ticker, not a chain id. Accept only unambiguous chain tokens here.
  if (
    missing.includes("symbol") &&
    next.symbol == null &&
    /^[A-Za-z][A-Za-z0-9./_-]{0,31}$/.test(trimmed) &&
    !/^0x/i.test(trimmed) &&
    !/^(base|ethereum|eip155:\d+)$/i.test(trimmed)
  ) {
    next.symbol = trimmed.toUpperCase();
  }
  if (
    missing.includes("chain") &&
    next.chain == null &&
    /^(base|ethereum|eip155:\d+)$/i.test(trimmed)
  ) {
    next.chain = trimmed.toLowerCase();
  }
  if (
    missing.includes("sha256") &&
    next.sha256 == null &&
    /^0x[0-9a-fA-F]{64}$/.test(trimmed)
  ) {
    next.sha256 = trimmed.toLowerCase();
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
    const blockers = view.coordinator?.blockers ?? [];
    const localFormatOnly =
      view.detectedIntent === "address-format-check" ||
      blockers.includes("local_address_format_check_only");

    if (missing.includes("walletCheckKind")) {
      return {
        summary:
          "That wallet request is ambiguous — format check and wallet-facts are different.",
        followUpQuestion:
          "Do you want only a free local format/checksum check, or chargeable wallet facts (balances/activity on a network)?",
        missingRequiredInputs: missing,
        recommendation: null,
        stage: "missing-input",
        readyForProposal: false,
        unsupported: false,
      };
    }

    if (localFormatOnly) {
      const addressIssue = view.coordinator?.inputIssues?.find(
        (i) => i.field === "address",
      );
      if (addressIssue || missing.includes("address")) {
        return {
          summary: "Local address format/checksum check (free, no hire).",
          followUpQuestion: addressIssue
            ? `${addressIssue.message} Paste a corrected 0x EVM address if you want to retry.`
            : "Paste the 0x EVM address to validate format/checksum.",
          missingRequiredInputs: missing,
          recommendation: null,
          stage: "missing-input",
          readyForProposal: false,
          unsupported: false,
        };
      }
      const normalized =
        typeof view.coordinator?.suppliedStructuredInputs?.address === "string"
          ? view.coordinator.suppliedStructuredInputs.address
          : null;
      return {
        summary: normalized
          ? `Local address check OK (normalized ${normalized}). Free — no hire prepared.`
          : "Local address check OK. Free — no hire prepared.",
        followUpQuestion: null,
        missingRequiredInputs: [],
        recommendation: null,
        stage: "recommendation",
        readyForProposal: false,
        unsupported: false,
      };
    }

    const askAddress = missing.includes("address");
    const askChain = missing.includes("chain") && !askAddress;
    const askSymbol = missing.includes("symbol");
    const askSha256 = missing.includes("sha256");
    const askData = missing.includes("data");
    const askSchema = missing.includes("schema") && !askData;
    const followUpQuestion = askAddress
      ? view.detectedIntent === "smart-contract-security"
        ? `${recommendation?.agent ?? "This agent"} can run a token security scan. Which contract/token address should I scan?`
        : `${recommendation?.agent ?? "This agent"} can help with wallet information. Which wallet address would you like to look up?`
      : askChain
        ? "Which chain should I use? (for example: base)"
        : askSymbol
          ? `${recommendation?.agent ?? "This agent"} needs a trading symbol. Which symbol (for example: ETH)?`
          : askSha256
            ? `${recommendation?.agent ?? "This agent"} needs a content hash. Paste a 0x-prefixed 64-hex sha256.`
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
        "Try asking for the latest Base Sepolia block, a wallet lookup, or JSON validation.",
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
        : askAddress && context.hireServiceKind === "token-security-scan"
          ? `Which Base token address should ${context.displayName} scan? (Findings are not a safety guarantee.)`
          : askAddress
            ? `Which wallet address should ${context.displayName} look up?`
            : askData
              ? `Paste the JSON data you want ${context.displayName} to validate.`
              : missing.includes("symbol")
                ? `Which token symbol should ${context.displayName} signal? (Signal only — AgentHire does not trade.)`
                : missing.includes("sha256")
                  ? `Provide the 0x-prefixed sha256 content hash for ${context.displayName} to notarize.`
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
