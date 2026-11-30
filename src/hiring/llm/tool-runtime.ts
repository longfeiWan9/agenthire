/**
 * D10.2-A — Bounded tool runtime over Day 9 modules.
 * Offline catalog / adapters / draft-hire / historical inspect only.
 */

import {
  DEMO_JSON_VALIDATION_INPUT,
  type JsonValidationInput,
} from "../../adapters/agent402-json-validation.ts";
import type { WalletFactsInput } from "../../adapters/pga-wallet-facts.ts";
import {
  coordinateCapabilityRequest,
  type DetectedIntentKind,
} from "../capability-coordinator.ts";
import {
  prepareJsonValidationDraftHire,
  prepareWalletFactsDraftHire,
  type DraftHireResult,
} from "../draft-hire-proposal.ts";
import { buildDay9ProviderCatalog } from "../../marketplace/day9-provider-catalog.ts";
import {
  getSuccessfulJamboHire,
  loadHistoricalExecutionEvidence,
} from "../../marketplace/historical-execution.ts";
import type { AllowedToolName } from "./types.ts";
import { assertAllowedToolName } from "./tool-defs.ts";
import { safeJsonForModel, sanitizeForModel } from "./sanitize.ts";
import { intentHintedRequestText } from "./plan-validation.ts";

export type ToolRuntimeContext = {
  readonly repoRoot: string;
  readonly maxDraftHires: number;
  draftHireCount: number;
  lastDraftHire: DraftHireResult | null;
  lastCoordinatorText: string | null;
};

export type ToolExecutionResult = {
  readonly name: AllowedToolName;
  readonly ok: boolean;
  readonly errorCode?: string;
  readonly summary: string;
  /** Sanitized payload returned to the model. */
  readonly output: unknown;
  readonly draftHire?: DraftHireResult;
};

function parseJsonObject(
  raw: string | null | undefined,
): { ok: true; value: Record<string, unknown> | null } | { ok: false; message: string } {
  if (raw === null || raw === undefined || raw === "") {
    return { ok: true, value: null };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null) return { ok: true, value: null };
    if (typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, message: "structuredInputsJson must be a JSON object" };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "invalid JSON",
    };
  }
}

function isIntentKind(value: unknown): value is DetectedIntentKind {
  return (
    typeof value === "string" &&
    [
      "wallet-facts",
      "json-validation",
      "smart-contract-security",
      "search-research",
      "market-intelligence",
      "notarization-escrow",
      "historical-verified-hire-inspect",
      "unknown",
      "ambiguous",
    ].includes(value)
  );
}

export function createToolRuntimeContext(
  repoRoot: string,
  maxDraftHires: number,
): ToolRuntimeContext {
  return {
    repoRoot,
    maxDraftHires,
    draftHireCount: 0,
    lastDraftHire: null,
    lastCoordinatorText: null,
  };
}

export function executeAllowedTool(args: {
  readonly name: string;
  readonly callArgs: Record<string, unknown>;
  readonly ctx: ToolRuntimeContext;
}): ToolExecutionResult {
  const name = assertAllowedToolName(args.name);

  switch (name) {
    case "discoverProviders":
      return discoverProviders(args.callArgs, args.ctx);
    case "getProviderCapabilities":
      return getProviderCapabilities(args.callArgs, args.ctx);
    case "evaluateCandidates":
      return evaluateCandidates(args.callArgs, args.ctx);
    case "prepareHire":
      return prepareHire(args.callArgs, args.ctx);
    case "inspectJamboHistorical":
      return inspectJamboHistorical(args.ctx);
  }
}

function discoverProviders(
  callArgs: Record<string, unknown>,
  ctx: ToolRuntimeContext,
): ToolExecutionResult {
  const catalog = buildDay9ProviderCatalog({ repoRoot: ctx.repoRoot });
  const query =
    typeof callArgs.query === "string" ? callArgs.query.toLowerCase() : null;
  const intentKind = isIntentKind(callArgs.intentKind)
    ? callArgs.intentKind
    : null;

  let providers = catalog.providers;
  if (intentKind) {
    const coord = coordinateCapabilityRequest(
      { text: intentHintedRequestText(intentKind, intentKind) },
      { repoRoot: ctx.repoRoot, catalog },
    );
    const keys = new Set(coord.relevantProviders.map((p) => p.providerKey));
    if (keys.size > 0) {
      providers = providers.filter((p) => keys.has(p.providerKey));
    } else if (
      intentKind === "smart-contract-security" ||
      intentKind === "search-research" ||
      intentKind === "market-intelligence" ||
      intentKind === "notarization-escrow" ||
      intentKind === "wallet-facts" ||
      intentKind === "json-validation" ||
      intentKind === "historical-verified-hire-inspect"
    ) {
      // Fall through to category filter via coordinator already applied;
      // if empty, keep category-oriented filter on catalog fields.
      providers = providers.filter((p) => {
        if (intentKind === "wallet-facts") {
          return p.serviceCategory === "wallet-intelligence" || p.agentId === "97015";
        }
        if (intentKind === "json-validation") {
          return (
            p.agentId === "94639" ||
            p.rawCapabilityMetadata.some((m) => /jsonvalidate|json-valid/i.test(m))
          );
        }
        if (intentKind === "historical-verified-hire-inspect") {
          return p.historicalVerifiedHire;
        }
        return p.serviceCategory === intentKind ||
          (intentKind === "smart-contract-security" &&
            p.serviceCategory === "smart-contract-security") ||
          (intentKind === "search-research" &&
            p.serviceCategory === "search-research") ||
          (intentKind === "market-intelligence" &&
            p.serviceCategory === "market-intelligence") ||
          (intentKind === "notarization-escrow" &&
            p.serviceCategory === "notarization-escrow");
      });
    }
  }

  if (query) {
    providers = providers.filter(
      (p) =>
        p.displayName.toLowerCase().includes(query) ||
        p.advertisedDescription.toLowerCase().includes(query) ||
        p.providerKey.toLowerCase().includes(query) ||
        p.rawCapabilityMetadata.some((m) => m.toLowerCase().includes(query)),
    );
  }

  const views = providers.map((p) => ({
    providerKey: p.providerKey,
    displayName: p.displayName,
    agentId: p.agentId,
    serviceCategory: p.serviceCategory,
    advertisedDescription: p.advertisedDescription.slice(0, 280),
    adapterImplemented: p.adapterImplemented,
    hirePreparationSupported: p.adapterImplemented,
    historicalVerifiedHire: p.historicalVerifiedHire,
    paymentReady: false as const,
    eligibilityBlockers: p.currentExecutionEligibility.blockers,
    selectedOperation: p.selectedOperation,
    historicalQuote: p.historicalQuote,
  }));

  return {
    name: "discoverProviders",
    ok: true,
    summary: `Found ${views.length} providers (catalog-only, paymentReady=false)`,
    output: sanitizeForModel({
      count: views.length,
      providers: views,
      liveGateOpen: false,
      optionBActive: false,
    }),
  };
}

function getProviderCapabilities(
  callArgs: Record<string, unknown>,
  ctx: ToolRuntimeContext,
): ToolExecutionResult {
  const providerKey = callArgs.providerKey;
  if (typeof providerKey !== "string" || !providerKey.trim()) {
    return {
      name: "getProviderCapabilities",
      ok: false,
      errorCode: "invalid_provider_key",
      summary: "providerKey required",
      output: { error: "invalid_provider_key" },
    };
  }
  const catalog = buildDay9ProviderCatalog({ repoRoot: ctx.repoRoot });
  const entry = catalog.providers.find((p) => p.providerKey === providerKey);
  if (!entry) {
    return {
      name: "getProviderCapabilities",
      ok: false,
      errorCode: "provider_not_found",
      summary: `No catalog entry for ${providerKey}`,
      output: { error: "provider_not_found", providerKey },
    };
  }
  return {
    name: "getProviderCapabilities",
    ok: true,
    summary: `Capabilities for ${entry.displayName}`,
    output: sanitizeForModel({
      providerKey: entry.providerKey,
      displayName: entry.displayName,
      agentId: entry.agentId,
      serviceCategory: entry.serviceCategory,
      advertisedDescription: entry.advertisedDescription,
      selectedOperation: entry.selectedOperation,
      adapterImplemented: entry.adapterImplemented,
      canonicalCapabilityIds: entry.canonicalCapabilityIds,
      rawCapabilityMetadata: entry.rawCapabilityMetadata,
      historicalVerifiedHire: entry.historicalVerifiedHire,
      historicalQuote: entry.historicalQuote,
      paymentReady: false,
      eligibilityBlockers: entry.currentExecutionEligibility.blockers,
      proofLevel: entry.executionProofLevel,
    }),
  };
}

function evaluateCandidates(
  callArgs: Record<string, unknown>,
  ctx: ToolRuntimeContext,
): ToolExecutionResult {
  const text = callArgs.text;
  if (typeof text !== "string" || !text.trim()) {
    return {
      name: "evaluateCandidates",
      ok: false,
      errorCode: "invalid_text",
      summary: "text required",
      output: { error: "invalid_text" },
    };
  }
  const parsed = parseJsonObject(
    typeof callArgs.structuredInputsJson === "string" ||
      callArgs.structuredInputsJson === null
      ? (callArgs.structuredInputsJson as string | null)
      : undefined,
  );
  if (!parsed.ok) {
    return {
      name: "evaluateCandidates",
      ok: false,
      errorCode: "invalid_structured_inputs",
      summary: parsed.message,
      output: { error: "invalid_structured_inputs", message: parsed.message },
    };
  }

  ctx.lastCoordinatorText = text;
  const result = coordinateCapabilityRequest(
    {
      text,
      structuredInputs: parsed.value ?? undefined,
    },
    { repoRoot: ctx.repoRoot },
  );

  return {
    name: "evaluateCandidates",
    ok: true,
    summary: `intent=${result.detectedIntent} state=${result.requestState} providers=${result.relevantProviders.length}`,
    output: sanitizeForModel({
      detectedIntent: result.detectedIntent,
      requestState: result.requestState,
      detectedCapabilityId: result.detectedCapabilityId,
      taskType: result.taskType,
      requiredInputs: result.requiredInputs,
      missingRequiredInputs: result.missingRequiredInputs,
      hirePreparationSupported: result.hirePreparationSupported,
      adapterAvailable: result.adapterAvailable,
      blockers: result.blockers,
      relevantProviders: result.relevantProviders.map((p) => ({
        providerKey: p.providerKey,
        displayName: p.displayName,
        adapterImplemented: p.adapterImplemented,
        hirePreparationSupported: p.hirePreparationSupported,
        historicalVerifiedHire: p.historicalVerifiedHire,
        paymentReady: false,
        eligibilityBlockers: p.eligibilityBlockers,
      })),
      jamboHistoricalInspect: result.jamboHistoricalInspect,
      notes: result.notes,
    }),
  };
}

function prepareHire(
  callArgs: Record<string, unknown>,
  ctx: ToolRuntimeContext,
): ToolExecutionResult {
  if (ctx.draftHireCount >= ctx.maxDraftHires) {
    return {
      name: "prepareHire",
      ok: false,
      errorCode: "draft_hire_limit",
      summary: `Max draft hires (${ctx.maxDraftHires}) already reached`,
      output: { error: "draft_hire_limit" },
    };
  }

  const capability = callArgs.capability;
  const userRequest = callArgs.userRequest;
  if (capability !== "wallet-facts" && capability !== "json-validation") {
    return {
      name: "prepareHire",
      ok: false,
      errorCode: "unsupported_capability",
      summary: "Only wallet-facts and json-validation draft hires are allowed",
      output: { error: "unsupported_capability" },
    };
  }
  if (typeof userRequest !== "string" || !userRequest.trim()) {
    return {
      name: "prepareHire",
      ok: false,
      errorCode: "invalid_user_request",
      summary: "userRequest required",
      output: { error: "invalid_user_request" },
    };
  }

  const parsed = parseJsonObject(
    typeof callArgs.structuredInputsJson === "string"
      ? callArgs.structuredInputsJson
      : undefined,
  );
  if (!parsed.ok || !parsed.value) {
    return {
      name: "prepareHire",
      ok: false,
      errorCode: "invalid_structured_inputs",
      summary: parsed.ok ? "structuredInputsJson required" : parsed.message,
      output: { error: "invalid_structured_inputs" },
    };
  }

  let draft: DraftHireResult;
  if (capability === "wallet-facts") {
    const address = parsed.value.address;
    if (typeof address !== "string") {
      return {
        name: "prepareHire",
        ok: false,
        errorCode: "missing_address",
        summary: "wallet-facts requires address",
        output: { error: "missing_address" },
      };
    }
    const input: WalletFactsInput = {
      address: address as `0x${string}`,
      network:
        parsed.value.network === "base" || parsed.value.network === "eip155:8453"
          ? (parsed.value.network as WalletFactsInput["network"])
          : "eip155:8453",
    };
    draft = prepareWalletFactsDraftHire({
      userRequest,
      input,
      repoRoot: ctx.repoRoot,
    });
  } else {
    if (parsed.value.data === undefined || parsed.value.schema === undefined) {
      return {
        name: "prepareHire",
        ok: false,
        errorCode: "missing_data_or_schema",
        summary: "json-validation requires data and schema",
        output: { error: "missing_data_or_schema" },
      };
    }
    const input: JsonValidationInput = {
      data: parsed.value.data,
      schema: parsed.value.schema as JsonValidationInput["schema"],
    };
    // Soft-check: allow DEMO shape or arbitrary validated shape via adapter
    void DEMO_JSON_VALIDATION_INPUT;
    draft = prepareJsonValidationDraftHire({
      userRequest,
      input,
      repoRoot: ctx.repoRoot,
    });
  }

  ctx.draftHireCount += 1;
  ctx.lastDraftHire = draft;

  const summary = draft.ok
    ? `Draft hire prepared for ${capability}; activeApprovalCreated=false; paymentReady=false`
    : `Draft hire failed: ${draft.code}`;

  return {
    name: "prepareHire",
    ok: draft.ok,
    errorCode: draft.ok ? undefined : draft.code,
    summary,
    draftHire: draft,
    output: sanitizeForModel(
      draft.ok
        ? {
            ok: true,
            label: draft.label,
            detectedCapabilityId: draft.detectedCapabilityId,
            selectedProviderKey: draft.selectedProviderKey,
            quoteSource: draft.quoteSource,
            selectedOffer: {
              network: draft.selectedOffer.network,
              amountAtomic: draft.selectedOffer.amountAtomic,
              scheme: draft.selectedOffer.scheme,
            },
            activeApprovalCreated: false,
            safety: draft.safety,
            authorizationBlockers: draft.authorizationBlockers,
            hireJobId: draft.hireJob.hireJobId,
            hireJobStatus: draft.hireJob.status,
          }
        : {
            ok: false,
            code: draft.code,
            message: draft.message,
            activeApprovalCreated: false,
          },
    ),
  };
}

function inspectJamboHistorical(ctx: ToolRuntimeContext): ToolExecutionResult {
  const historical = loadHistoricalExecutionEvidence(ctx.repoRoot);
  const jambo = getSuccessfulJamboHire(historical);
  if (!jambo) {
    return {
      name: "inspectJamboHistorical",
      ok: false,
      errorCode: "jambo_not_found",
      summary: "No successful historical Jambo hire in fixtures",
      output: { error: "jambo_not_found", createsPaymentAuthorization: false },
    };
  }
  return {
    name: "inspectJamboHistorical",
    ok: true,
    summary: `Historical Jambo inspect-only: ${jambo.classification}`,
    output: sanitizeForModel({
      available: true,
      createsPaymentAuthorization: false,
      freshHireAllowed: false,
      note: "D10.3 owns fresh Jambo hire — this tool is historical inspection only",
      attemptId: jambo.attempt.attemptId,
      classification: jambo.classification,
      provider: jambo.provider,
      service: jambo.service,
      payment: {
        paymentNetwork: jambo.payment.paymentNetwork,
        asset: jambo.payment.asset,
        amountAtomic: jambo.payment.amountAtomic,
        amountHuman: jambo.payment.amountHuman,
        scheme: jambo.payment.scheme,
      },
      attempt: {
        executedAt: jambo.attempt.executedAt,
        consumed: jambo.attempt.consumed,
        createsPaymentAuthorization: false,
        ledgerStatus: jambo.attempt.ledgerStatus,
      },
      settlement: jambo.settlement,
    }),
  };
}

/** Helper for tests / demos to stringify tool output for Responses API. */
export function toolOutputString(result: ToolExecutionResult): string {
  return safeJsonForModel(result.output);
}
