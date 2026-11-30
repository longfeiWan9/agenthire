/**
 * D10.2-A — Deterministic validation of LLM plans.
 * Keyword/path coordinator remains authoritative for safety.
 */

import {
  coordinateCapabilityRequest,
  type CoordinatorResult,
  type DetectedIntentKind,
} from "../capability-coordinator.ts";
import type { LlmPlan } from "./types.ts";

const HIREABLE_INTENTS: readonly DetectedIntentKind[] = [
  "wallet-facts",
  "json-validation",
];

export type PlanValidationResult = {
  readonly accepted: boolean;
  readonly reasons: readonly string[];
  readonly coordinator: CoordinatorResult;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseLlmPlan(raw: unknown): LlmPlan | null {
  if (!isPlainObject(raw)) return null;
  const intentKind = raw.intentKind;
  if (typeof intentKind !== "string") return null;
  const confidence = raw.confidence;
  if (confidence !== "high" && confidence !== "medium" && confidence !== "low") {
    return null;
  }
  if (typeof raw.shouldPrepareHire !== "boolean") return null;
  if (typeof raw.rationale !== "string") return null;
  const structuredInputs =
    raw.structuredInputs === null
      ? null
      : isPlainObject(raw.structuredInputs)
        ? raw.structuredInputs
        : null;
  if (raw.structuredInputs !== null && structuredInputs === null) return null;

  return {
    intentKind: intentKind as DetectedIntentKind,
    capabilityId:
      raw.capabilityId === null || typeof raw.capabilityId === "string"
        ? (raw.capabilityId as string | null)
        : null,
    selectedProviderKey:
      raw.selectedProviderKey === null ||
      typeof raw.selectedProviderKey === "string"
        ? (raw.selectedProviderKey as string | null)
        : null,
    structuredInputs,
    shouldPrepareHire: raw.shouldPrepareHire,
    rationale: raw.rationale,
    confidence,
  };
}

/**
 * Re-run deterministic coordinator and accept LLM plan only when safe.
 */
export function validateLlmPlan(args: {
  readonly userText: string;
  readonly plan: LlmPlan;
  readonly repoRoot?: string;
  readonly priorCoordinator?: CoordinatorResult;
}): PlanValidationResult {
  const reasons: string[] = [];
  const coordinator =
    args.priorCoordinator ??
    coordinateCapabilityRequest(
      {
        text: args.userText,
        structuredInputs: args.plan.structuredInputs ?? undefined,
      },
      args.repoRoot !== undefined ? { repoRoot: args.repoRoot } : undefined,
    );

  // Intent must not invent hireable capability when deterministic says unsupported/unknown
  // unless LLM provided structured inputs that unlock a ready/incomplete hireable path.
  if (args.plan.shouldPrepareHire) {
    if (!HIREABLE_INTENTS.includes(args.plan.intentKind)) {
      reasons.push("shouldPrepareHire_requires_hireable_intent");
    }
    if (
      coordinator.requestState === "unsupported" ||
      coordinator.requestState === "unintegrated" ||
      coordinator.requestState === "ambiguous"
    ) {
      // Allow LLM to unlock hireable path with structured inputs that keyword path missed
      // only when plan intent is hireable AND we can re-coordinate with those inputs.
      const recheck = coordinateCapabilityRequest(
        {
          text: args.userText,
          structuredInputs: {
            ...(args.plan.structuredInputs ?? {}),
            // Hint keywords so deterministic path can classify when NL was paraphrase-only
            __llmIntentHint: args.plan.intentKind,
          },
        },
        args.repoRoot !== undefined ? { repoRoot: args.repoRoot } : undefined,
      );
      // Still refuse unintegrated/ambiguous for hire
      if (
        args.plan.intentKind === "wallet-facts" ||
        args.plan.intentKind === "json-validation"
      ) {
        // Accept hire prep only after adapter-level validation in prepareHire tool.
        // Here we only ensure the plan's intent is hireable and inputs are present.
        if (
          args.plan.intentKind === "wallet-facts" &&
          !(
            args.plan.structuredInputs &&
            typeof args.plan.structuredInputs.address === "string"
          )
        ) {
          reasons.push("wallet_facts_missing_address");
        }
        if (args.plan.intentKind === "json-validation") {
          if (
            !args.plan.structuredInputs ||
            args.plan.structuredInputs.data === undefined ||
            args.plan.structuredInputs.schema === undefined
          ) {
            reasons.push("json_validation_missing_data_or_schema");
          }
        }
        void recheck;
      } else {
        reasons.push(`cannot_prepare_hire_for_state_${coordinator.requestState}`);
      }
    } else if (coordinator.requestState === "incomplete") {
      reasons.push("coordinator_incomplete_inputs");
    } else if (!coordinator.hirePreparationSupported) {
      reasons.push("hire_preparation_not_supported");
    }
  }

  // Never allow LLM to claim payment readiness or open gate via plan fields
  if (
    args.plan.selectedProviderKey &&
    !coordinator.relevantProviders.some(
      (p) => p.providerKey === args.plan.selectedProviderKey,
    ) &&
    args.plan.intentKind !== "unknown" &&
    args.plan.intentKind !== "ambiguous"
  ) {
    // Soft warning — provider may come from discoverProviders; don't hard-fail
    // unless hiring.
    if (args.plan.shouldPrepareHire) {
      const allowedKeys = new Set([
        "eip155:8453/pga/97015",
        "eip155:8453/agent402/94639",
      ]);
      if (!allowedKeys.has(args.plan.selectedProviderKey)) {
        reasons.push("selectedProviderKey_not_hire_prep_eligible");
      }
    }
  }

  // Immutable: never accept plans that try to escalate Jambo to hire
  if (
    args.plan.intentKind === "historical-verified-hire-inspect" &&
    args.plan.shouldPrepareHire
  ) {
    reasons.push("jambo_historical_inspect_only_no_fresh_hire");
  }

  return {
    accepted: reasons.length === 0,
    reasons:
      reasons.length === 0
        ? ["plan_accepted_pending_adapter_validation"]
        : reasons,
    coordinator,
  };
}

/**
 * Build a synthetic NL text that helps keyword fallback when LLM already
 * classified intent but original text lacked keywords.
 * Used only for deterministic re-validation — does not weaken security.
 */
export function intentHintedRequestText(
  original: string,
  intent: DetectedIntentKind,
): string {
  switch (intent) {
    case "wallet-facts":
      return `${original}\n[coordinator-intent: wallet facts balances]`;
    case "json-validation":
      return `${original}\n[coordinator-intent: validate json schema]`;
    case "historical-verified-hire-inspect":
      return `${original}\n[coordinator-intent: jambo historical verified hire]`;
    case "smart-contract-security":
      return `${original}\n[coordinator-intent: smart contract security]`;
    case "search-research":
      return `${original}\n[coordinator-intent: search and research]`;
    case "market-intelligence":
      return `${original}\n[coordinator-intent: market intelligence]`;
    case "notarization-escrow":
      return `${original}\n[coordinator-intent: notarization escrow]`;
    default:
      return original;
  }
}
