/**
 * D10.2-C — Deterministic validation of LLM plans.
 * Keyword/path coordinator remains authoritative for safety.
 */

import {
  coordinateCapabilityRequest,
  type CoordinatorResult,
  type DetectedIntentKind,
} from "../capability-coordinator.ts";
import type { LlmPlan, LlmPlanInputSource } from "./types.ts";

const HIREABLE_INTENTS: readonly DetectedIntentKind[] = [
  "wallet-facts",
  "json-validation",
];

const MAX_EXTRACTED_JSON_CHARS = 8_000;

export type PlanValidationResult = {
  readonly accepted: boolean;
  readonly reasons: readonly string[];
  readonly coordinator: CoordinatorResult;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInputSource(value: unknown): value is LlmPlanInputSource {
  return value === "supplied" || value === "extracted" || value === "none";
}

function parseStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    out.push(item);
  }
  return out;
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
  if (!isInputSource(raw.inputSource)) return null;

  const missingInputs = parseStringArray(raw.missingInputs);
  if (missingInputs === null) return null;
  const candidateProviderKeys = parseStringArray(raw.candidateProviderKeys);
  if (candidateProviderKeys === null) return null;

  const extractedInputsJson =
    raw.extractedInputsJson === null
      ? null
      : typeof raw.extractedInputsJson === "string"
        ? raw.extractedInputsJson
        : null;
  if (raw.extractedInputsJson !== null && extractedInputsJson === null) {
    return null;
  }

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
    inputSource: raw.inputSource,
    missingInputs,
    candidateProviderKeys,
    extractedInputsJson,
    shouldPrepareHire: raw.shouldPrepareHire,
    rationale: raw.rationale,
    confidence,
  };
}

/**
 * Resolve authoritative structured inputs for validation / adapters.
 * Supplied request inputs always win over model-extracted JSON.
 */
export function resolvePlanStructuredInputs(args: {
  readonly plan: LlmPlan;
  readonly requestStructuredInputs?: Record<string, unknown> | null;
}):
  | { ok: true; value: Record<string, unknown> | null; source: LlmPlanInputSource }
  | { ok: false; reason: string } {
  const requestInputs = args.requestStructuredInputs ?? null;

  if (args.plan.inputSource === "supplied") {
    if (!requestInputs || !isPlainObject(requestInputs)) {
      return { ok: false, reason: "inputSource_supplied_but_request_inputs_missing" };
    }
    return { ok: true, value: requestInputs, source: "supplied" };
  }

  if (args.plan.inputSource === "none") {
    // Still prefer request inputs when present for safety validation of hire prep
    if (requestInputs && isPlainObject(requestInputs)) {
      return { ok: true, value: requestInputs, source: "supplied" };
    }
    return { ok: true, value: null, source: "none" };
  }

  // extracted — but never override authoritative supplied request inputs
  if (requestInputs && isPlainObject(requestInputs)) {
    return { ok: true, value: requestInputs, source: "supplied" };
  }

  const raw = args.plan.extractedInputsJson;
  if (raw === null || raw === "") {
    return { ok: false, reason: "extractedInputsJson_required" };
  }
  if (raw.length > MAX_EXTRACTED_JSON_CHARS) {
    return { ok: false, reason: "extractedInputsJson_too_large" };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return { ok: false, reason: "extractedInputsJson_not_object" };
    }
    return { ok: true, value: parsed, source: "extracted" };
  } catch {
    return { ok: false, reason: "extractedInputsJson_invalid_json" };
  }
}

/**
 * Re-run deterministic coordinator and accept LLM plan only when safe.
 */
export function validateLlmPlan(args: {
  readonly userText: string;
  readonly plan: LlmPlan;
  readonly repoRoot?: string;
  readonly priorCoordinator?: CoordinatorResult;
  readonly requestStructuredInputs?: Record<string, unknown> | null;
}): PlanValidationResult {
  const reasons: string[] = [];
  const resolved = resolvePlanStructuredInputs({
    plan: args.plan,
    requestStructuredInputs: args.requestStructuredInputs,
  });
  if (!resolved.ok) {
    reasons.push(resolved.reason);
  }
  const structuredInputs = resolved.ok ? resolved.value ?? undefined : undefined;

  const coordinator =
    args.priorCoordinator ??
    coordinateCapabilityRequest(
      {
        text: args.userText,
        structuredInputs,
      },
      args.repoRoot !== undefined ? { repoRoot: args.repoRoot } : undefined,
    );

  if (args.plan.shouldPrepareHire) {
    if (!HIREABLE_INTENTS.includes(args.plan.intentKind)) {
      reasons.push("shouldPrepareHire_requires_hireable_intent");
    }
    if (
      coordinator.requestState === "unsupported" ||
      coordinator.requestState === "unintegrated" ||
      coordinator.requestState === "ambiguous"
    ) {
      const recheck = coordinateCapabilityRequest(
        {
          text: args.userText,
          structuredInputs: {
            ...(structuredInputs ?? {}),
            __llmIntentHint: args.plan.intentKind,
          },
        },
        args.repoRoot !== undefined ? { repoRoot: args.repoRoot } : undefined,
      );
      if (
        args.plan.intentKind === "wallet-facts" ||
        args.plan.intentKind === "json-validation"
      ) {
        if (
          args.plan.intentKind === "wallet-facts" &&
          !(structuredInputs && typeof structuredInputs.address === "string")
        ) {
          reasons.push("wallet_facts_missing_address");
        }
        if (args.plan.intentKind === "json-validation") {
          if (
            !structuredInputs ||
            structuredInputs.data === undefined ||
            structuredInputs.schema === undefined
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

  if (
    args.plan.selectedProviderKey &&
    !coordinator.relevantProviders.some(
      (p) => p.providerKey === args.plan.selectedProviderKey,
    ) &&
    args.plan.intentKind !== "unknown" &&
    args.plan.intentKind !== "ambiguous"
  ) {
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
    case "protocol-demo":
      return `${original}\n[coordinator-intent: jambo protocol-demo fresh hire prep]`;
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
