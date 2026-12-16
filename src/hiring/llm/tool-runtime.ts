/**
 * D10.2-C — Bounded tool runtime over Day 9 modules.
 * Offline catalog / adapters / draft-hire / historical inspect only.
 */

import {
  DEMO_JSON_VALIDATION_INPUT,
  validateJsonValidationInput,
  type JsonValidationInput,
} from "../../adapters/agent402-json-validation.ts";
import {
  validateWalletFactsInput,
  type WalletFactsInput,
} from "../../adapters/pga-wallet-facts.ts";
import {
  validateQuickIntelScanInput,
  type QuickIntelScanInput,
} from "../../adapters/quickintel-token-scan.ts";
import {
  validateSys84TradeSignalInput,
  type Sys84TradeSignalInput,
} from "../../adapters/sys84-trade-signal.ts";
import {
  validateAgentKoinNotarizeInput,
  type AgentKoinNotarizeInput,
} from "../../adapters/agentkoin-notarize.ts";
import {
  coordinateCapabilityRequest,
  type DetectedIntentKind,
} from "../capability-coordinator.ts";
import {
  prepareAgentKoinNotarizeDraftHire,
  prepareJsonValidationDraftHire,
  prepareQuickIntelScanDraftHire,
  prepareSys84TradeSignalDraftHire,
  prepareWalletFactsDraftHire,
  type DraftHireResult,
} from "../draft-hire-proposal.ts";

const HIRE_PREP_CAPABILITIES = [
  "wallet-facts",
  "json-validation",
  "token-security-scan",
  "trade-signal",
  "notarize",
] as const;
type HirePrepCapability = (typeof HIRE_PREP_CAPABILITIES)[number];

function isHirePrepCapability(value: unknown): value is HirePrepCapability {
  return (
    typeof value === "string" &&
    (HIRE_PREP_CAPABILITIES as readonly string[]).includes(value)
  );
}
import {
  buildDay9ProviderCatalog,
  type Day9InventoryProvider,
} from "../../marketplace/day9-provider-catalog.ts";
import {
  getSuccessfulJamboHire,
  loadHistoricalExecutionEvidence,
} from "../../marketplace/historical-execution.ts";
import {
  looksLikeCapabilityIdentifier,
  matchCapabilityVocabulary,
  normalizeCapabilityToken,
} from "./capability-vocabulary.ts";
import type { AllowedToolName } from "./types.ts";
import { assertAllowedToolName } from "./tool-defs.ts";
import { safeJsonForModel, sanitizeForModel } from "./sanitize.ts";
import { intentHintedRequestText } from "./plan-validation.ts";

export type ToolRuntimeContext = {
  readonly repoRoot: string;
  readonly maxDraftHires: number;
  /** Authoritative caller-supplied structured inputs for this invocation. */
  readonly requestStructuredInputs: Record<string, unknown> | null;
  /**
   * Network the user confirmed. Discovery and hire prep stay on this network
   * even when a tool call omits or contradicts it.
   */
  readonly requiredNetwork: string | null;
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
      "address-format-check",
      "json-validation",
      "smart-contract-security",
      "search-research",
      "market-intelligence",
      "notarization-escrow",
      "historical-verified-hire-inspect",
      "protocol-demo",
      "unknown",
      "ambiguous",
    ].includes(value)
  );
}

function providerMatchesCapability(
  provider: Day9InventoryProvider,
  rawCapability: string,
): boolean {
  const vocab = matchCapabilityVocabulary(rawCapability);
  const tokens = new Set<string>();
  tokens.add(normalizeCapabilityToken(rawCapability));
  if (vocab) {
    for (const alias of vocab.aliases) {
      tokens.add(normalizeCapabilityToken(alias));
    }
  }

  for (const id of provider.canonicalCapabilityIds) {
    if (tokens.has(normalizeCapabilityToken(id))) return true;
    const vocabHit = matchCapabilityVocabulary(id);
    if (vocab && vocabHit && vocab.capabilityId === vocabHit.capabilityId) {
      return true;
    }
  }
  for (const m of provider.rawCapabilityMetadata) {
    if (tokens.has(normalizeCapabilityToken(m))) return true;
  }
  if (vocab) {
    if (
      vocab.taskType === "json-validation" &&
      (provider.agentId === "94639" ||
        provider.rawCapabilityMetadata.some((m) =>
          /jsonvalidate|json-valid/i.test(m),
        ))
    ) {
      return true;
    }
    if (
      vocab.taskType === "wallet-facts" &&
      (provider.agentId === "97015" ||
        provider.serviceCategory === "wallet-intelligence")
    ) {
      return true;
    }
    if (
      vocab.taskType === "protocol-demo" &&
      (provider.agentId === "368" ||
        provider.serviceCategory === "protocol-demonstration" ||
        /jambo/i.test(provider.displayName))
    ) {
      return true;
    }
  }
  return false;
}

function providerMatchesNetwork(
  provider: Pick<Day9InventoryProvider, "providerKey" | "registrationNetwork">,
  network: string,
): boolean {
  const n = network.trim().toLowerCase();
  if (!n) return true;
  const key = provider.providerKey.toLowerCase();
  if (key.startsWith(`${n}/`)) return true;
  if (provider.registrationNetwork.trim().toLowerCase() === n) return true;
  // Reject unknown filter shapes rather than silently ignoring
  if (n.startsWith("eip155:")) {
    return false;
  }
  return false;
}

function confirmedSearchNetwork(
  callNetwork: string | null,
  requiredNetwork: string | null,
): { readonly network: string | null; readonly forced: boolean } {
  const required = requiredNetwork?.trim() || null;
  if (required) {
    return {
      network: required.toLowerCase() === "base" ? "eip155:8453" : required,
      forced: callNetwork != null && callNetwork !== required,
    };
  }
  if (!callNetwork) return { network: null, forced: false };
  return {
    network: callNetwork.toLowerCase() === "base" ? "eip155:8453" : callNetwork,
    forced: false,
  };
}

export function createToolRuntimeContext(
  repoRoot: string,
  maxDraftHires: number,
  requestStructuredInputs: Record<string, unknown> | null = null,
  requiredNetwork: string | null = null,
): ToolRuntimeContext {
  return {
    repoRoot,
    maxDraftHires,
    requestStructuredInputs,
    requiredNetwork,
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
    case "validateServiceInput":
      return validateServiceInput(args.callArgs, args.ctx);
    case "prepareHire":
      return prepareHire(args.callArgs, args.ctx);
    case "inspectJamboHistorical":
      return inspectJamboHistorical(args.ctx);
  }
}

function validateServiceInput(
  callArgs: Record<string, unknown>,
  ctx: ToolRuntimeContext,
): ToolExecutionResult {
  const capability = callArgs.capability;
  if (!isHirePrepCapability(capability)) {
    return {
      name: "validateServiceInput",
      ok: false,
      errorCode: "unsupported_capability",
      summary:
        "Only implemented hire-prep capability validators are allowed",
      output: {
        error: "unsupported_capability",
        createsDraftHire: false,
        paymentReady: false,
      },
    };
  }

  // Validate-only: missing request inputs are treated as empty (ask for clarification),
  // not as a hard tool failure — unlike prepareHire which requires inputs.
  let inputs: Record<string, unknown> = {};
  let source = "none";
  const inputSource = callArgs.inputSource;
  if (inputSource === "request") {
    if (ctx.requestStructuredInputs) {
      inputs = { ...ctx.requestStructuredInputs };
      source = "request";
    } else {
      inputs = {};
      source = "request-empty";
    }
  } else if (inputSource === "inline") {
    const resolved = resolveToolStructuredInputs(callArgs, ctx, {
      allowNone: false,
    });
    if (!resolved.ok) {
      return {
        name: "validateServiceInput",
        ok: false,
        errorCode: resolved.errorCode,
        summary: resolved.message,
        output: {
          error: resolved.errorCode,
          message: resolved.message,
          createsDraftHire: false,
          paymentReady: false,
        },
      };
    }
    inputs = resolved.value ?? {};
    source = resolved.source;
  } else if (inputSource === "none" || inputSource == null) {
    inputs = {};
    source = "none";
  } else {
    return {
      name: "validateServiceInput",
      ok: false,
      errorCode: "invalid_input_source",
      summary: "inputSource must be request | inline | none",
      output: {
        error: "invalid_input_source",
        createsDraftHire: false,
        paymentReady: false,
      },
    };
  }

  const missing: string[] = [];

  if (capability === "wallet-facts") {
    if (typeof inputs.address !== "string") missing.push("address");
    if (missing.length > 0) {
      return {
        name: "validateServiceInput",
        ok: true,
        summary: `wallet-facts inputs incomplete: missing ${missing.join(",")}`,
        output: sanitizeForModel({
          capability,
          valid: false,
          missingInputs: missing,
          createsDraftHire: false,
          paymentReady: false,
          inputSourceApplied: source,
        }),
      };
    }
    const validated = validateWalletFactsInput(inputs);
    return {
      name: "validateServiceInput",
      ok: validated.ok,
      errorCode: validated.ok ? undefined : validated.code,
      summary: validated.ok
        ? "wallet-facts inputs valid (validate-only; no draft)"
        : `wallet-facts invalid: ${validated.code}`,
      output: sanitizeForModel({
        capability,
        valid: validated.ok,
        missingInputs: [],
        createsDraftHire: false,
        paymentReady: false,
        inputSourceApplied: source,
        ...(validated.ok
          ? { normalized: validated.value }
          : { error: validated.code, message: validated.message }),
      }),
    };
  }

  if (capability === "json-validation") {
    if (!("data" in inputs)) missing.push("data");
    if (!("schema" in inputs)) missing.push("schema");
    if (missing.length > 0) {
      return {
        name: "validateServiceInput",
        ok: true,
        summary: `json-validation inputs incomplete: missing ${missing.join(",")}`,
        output: sanitizeForModel({
          capability,
          valid: false,
          missingInputs: missing,
          createsDraftHire: false,
          paymentReady: false,
          inputSourceApplied: source,
        }),
      };
    }

    const validated = validateJsonValidationInput(inputs);
    return {
      name: "validateServiceInput",
      ok: validated.ok,
      errorCode: validated.ok ? undefined : validated.code,
      summary: validated.ok
        ? "json-validation inputs valid (validate-only; no draft)"
        : `json-validation invalid: ${validated.code}`,
      output: sanitizeForModel({
        capability,
        valid: validated.ok,
        missingInputs: [],
        createsDraftHire: false,
        paymentReady: false,
        inputSourceApplied: source,
        ...(validated.ok
          ? { normalized: { hasData: true, hasSchema: true } }
          : { error: validated.code, message: validated.message }),
      }),
    };
  }

  if (capability === "token-security-scan") {
    if (typeof inputs.address !== "string") missing.push("address");
    if (typeof inputs.chain !== "string") missing.push("chain");
    if (missing.length > 0) {
      return {
        name: "validateServiceInput",
        ok: true,
        summary: `token-security-scan inputs incomplete: missing ${missing.join(",")}`,
        output: sanitizeForModel({
          capability,
          valid: false,
          missingInputs: missing,
          createsDraftHire: false,
          paymentReady: false,
          inputSourceApplied: source,
        }),
      };
    }
    const validated = validateQuickIntelScanInput(inputs);
    return {
      name: "validateServiceInput",
      ok: validated.ok,
      errorCode: validated.ok ? undefined : validated.code,
      summary: validated.ok
        ? "token-security-scan inputs valid (validate-only; no draft)"
        : `token-security-scan invalid: ${validated.code}`,
      output: sanitizeForModel({
        capability,
        valid: validated.ok,
        missingInputs: [],
        createsDraftHire: false,
        paymentReady: false,
        inputSourceApplied: source,
        ...(validated.ok
          ? { normalized: validated.value }
          : { error: validated.code, message: validated.message }),
      }),
    };
  }

  if (capability === "trade-signal") {
    if (typeof inputs.symbol !== "string") missing.push("symbol");
    if (typeof inputs.chain !== "string") missing.push("chain");
    if (missing.length > 0) {
      return {
        name: "validateServiceInput",
        ok: true,
        summary: `trade-signal inputs incomplete: missing ${missing.join(",")}`,
        output: sanitizeForModel({
          capability,
          valid: false,
          missingInputs: missing,
          createsDraftHire: false,
          paymentReady: false,
          inputSourceApplied: source,
        }),
      };
    }
    const validated = validateSys84TradeSignalInput(inputs);
    return {
      name: "validateServiceInput",
      ok: validated.ok,
      errorCode: validated.ok ? undefined : validated.code,
      summary: validated.ok
        ? "trade-signal inputs valid (validate-only; no draft)"
        : `trade-signal invalid: ${validated.code}`,
      output: sanitizeForModel({
        capability,
        valid: validated.ok,
        missingInputs: [],
        createsDraftHire: false,
        paymentReady: false,
        inputSourceApplied: source,
        ...(validated.ok
          ? { normalized: validated.value }
          : { error: validated.code, message: validated.message }),
      }),
    };
  }

  // notarize
  if (typeof inputs.sha256 !== "string") missing.push("sha256");
  if (missing.length > 0) {
    return {
      name: "validateServiceInput",
      ok: true,
      summary: `notarize inputs incomplete: missing ${missing.join(",")}`,
      output: sanitizeForModel({
        capability,
        valid: false,
        missingInputs: missing,
        createsDraftHire: false,
        paymentReady: false,
        inputSourceApplied: source,
      }),
    };
  }
  const notarizeValidated = validateAgentKoinNotarizeInput(inputs);
  return {
    name: "validateServiceInput",
    ok: notarizeValidated.ok,
    errorCode: notarizeValidated.ok ? undefined : notarizeValidated.code,
    summary: notarizeValidated.ok
      ? "notarize inputs valid (validate-only; no draft)"
      : `notarize invalid: ${notarizeValidated.code}`,
    output: sanitizeForModel({
      capability,
      valid: notarizeValidated.ok,
      missingInputs: [],
      createsDraftHire: false,
      paymentReady: false,
      inputSourceApplied: source,
      ...(notarizeValidated.ok
        ? { normalized: notarizeValidated.value }
        : {
            error: notarizeValidated.code,
            message: notarizeValidated.message,
          }),
    }),
  };
}

function discoverProviders(
  callArgs: Record<string, unknown>,
  ctx: ToolRuntimeContext,
): ToolExecutionResult {
  const catalog = buildDay9ProviderCatalog({ repoRoot: ctx.repoRoot });
  const queryRaw =
    typeof callArgs.query === "string" ? callArgs.query.trim() : null;
  const capabilityIdRaw =
    typeof callArgs.capabilityId === "string"
      ? callArgs.capabilityId.trim()
      : null;
  const intentKind = isIntentKind(callArgs.intentKind)
    ? callArgs.intentKind
    : null;
  const networkRaw =
    typeof callArgs.network === "string" ? callArgs.network.trim() : null;

  // Unknown non-null intentKind is an explicit unsupported filter — do not ignore
  if (
    callArgs.intentKind !== null &&
    callArgs.intentKind !== undefined &&
    !isIntentKind(callArgs.intentKind)
  ) {
    return {
      name: "discoverProviders",
      ok: true,
      summary:
        "Found 0 providers (unsupported intentKind filter; catalog-only, paymentReady=false)",
      output: sanitizeForModel({
        count: 0,
        providers: [],
        filterNotes: ["unsupported_intentKind"],
        liveGateOpen: false,
        optionBActive: false,
      }),
    };
  }

  // Unknown network that does not look like eip155:* — refuse silent ignore
  if (
    networkRaw &&
    !networkRaw.toLowerCase().startsWith("eip155:") &&
    networkRaw.toLowerCase() !== "base"
  ) {
    return {
      name: "discoverProviders",
      ok: true,
      summary:
        "Found 0 providers (unsupported network filter; catalog-only, paymentReady=false)",
      output: sanitizeForModel({
        count: 0,
        providers: [],
        filterNotes: ["unsupported_network_filter"],
        liveGateOpen: false,
        optionBActive: false,
      }),
    };
  }

  let providers = catalog.providers;
  const filterNotes: string[] = [];

  // Capability filter (preferred path for model-selected capability IDs)
  let capabilityToken = capabilityIdRaw;
  if (
    !capabilityToken &&
    queryRaw &&
    looksLikeCapabilityIdentifier(queryRaw)
  ) {
    capabilityToken = queryRaw;
    filterNotes.push("query_reinterpreted_as_capabilityId");
  }

  if (capabilityToken) {
    const before = providers.length;
    providers = providers.filter((p) =>
      providerMatchesCapability(p, capabilityToken!),
    );
    filterNotes.push(
      `capabilityId_filter:${capabilityToken}:matched=${providers.length}/${before}`,
    );
  }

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
      intentKind === "historical-verified-hire-inspect" ||
      intentKind === "protocol-demo"
    ) {
      providers = providers.filter((p) => {
        if (intentKind === "wallet-facts") {
          return (
            p.serviceCategory === "wallet-intelligence" || p.agentId === "97015"
          );
        }
        if (intentKind === "json-validation") {
          return (
            p.agentId === "94639" ||
            p.rawCapabilityMetadata.some((m) =>
              /jsonvalidate|json-valid/i.test(m),
            )
          );
        }
        if (intentKind === "historical-verified-hire-inspect") {
          return p.historicalVerifiedHire;
        }
        if (intentKind === "protocol-demo") {
          return (
            p.serviceCategory === "protocol-demonstration" ||
            p.agentId === "368" ||
            /jambo/i.test(p.displayName)
          );
        }
        return (
          p.serviceCategory === intentKind ||
          (intentKind === "smart-contract-security" &&
            p.serviceCategory === "smart-contract-security") ||
          (intentKind === "search-research" &&
            p.serviceCategory === "search-research") ||
          (intentKind === "market-intelligence" &&
            p.serviceCategory === "market-intelligence") ||
          (intentKind === "notarization-escrow" &&
            p.serviceCategory === "notarization-escrow")
        );
      });
    }
  }

  const searchNetwork = confirmedSearchNetwork(networkRaw, ctx.requiredNetwork);
  if (searchNetwork.network) {
    providers = providers.filter((p) =>
      providerMatchesNetwork(p, searchNetwork.network!),
    );
    filterNotes.push(`network_filter:${searchNetwork.network}`);
    if (searchNetwork.forced) {
      filterNotes.push(`network_forced:${searchNetwork.network}`);
    }
  }

  // Free-text query — skip when already reinterpreted as capabilityId
  if (
    queryRaw &&
    !(capabilityToken && normalizeCapabilityToken(queryRaw) === normalizeCapabilityToken(capabilityToken))
  ) {
    const q = queryRaw.toLowerCase();
    providers = providers.filter(
      (p) =>
        p.displayName.toLowerCase().includes(q) ||
        p.advertisedDescription.toLowerCase().includes(q) ||
        p.providerKey.toLowerCase().includes(q) ||
        p.rawCapabilityMetadata.some((m) => m.toLowerCase().includes(q)) ||
        p.canonicalCapabilityIds.some((id) =>
          id.toLowerCase().includes(q),
        ),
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
    canonicalCapabilityIds: p.canonicalCapabilityIds,
    historicalQuote: p.historicalQuote,
  }));

  return {
    name: "discoverProviders",
    ok: true,
    summary: `Found ${views.length} providers (catalog-only, paymentReady=false)`,
    output: sanitizeForModel({
      count: views.length,
      providers: views,
      filterNotes,
      appliedArgs: {
        query: queryRaw,
        capabilityId: capabilityIdRaw,
        intentKind,
        network: networkRaw,
      },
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
  if (
    ctx.requiredNetwork &&
    !providerMatchesNetwork(entry, ctx.requiredNetwork)
  ) {
    return {
      name: "getProviderCapabilities",
      ok: false,
      errorCode: "network_mismatch",
      summary: `${entry.displayName} is not on the confirmed network ${ctx.requiredNetwork}`,
      output: {
        error: "network_mismatch",
        providerKey,
        confirmedNetwork: ctx.requiredNetwork,
      },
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

function resolveToolStructuredInputs(
  callArgs: Record<string, unknown>,
  ctx: ToolRuntimeContext,
  options: { readonly allowNone: boolean },
):
  | { ok: true; value: Record<string, unknown> | null; source: string }
  | { ok: false; message: string; errorCode: string } {
  const inputSource = callArgs.inputSource;
  if (
    inputSource !== "request" &&
    inputSource !== "inline" &&
    inputSource !== "none"
  ) {
    return {
      ok: false,
      message: "inputSource must be request | inline | none",
      errorCode: "invalid_input_source",
    };
  }

  if (inputSource === "none") {
    if (!options.allowNone) {
      return {
        ok: false,
        message: "inputSource=none not allowed here",
        errorCode: "invalid_input_source",
      };
    }
    return { ok: true, value: null, source: "none" };
  }

  if (inputSource === "request") {
    if (!ctx.requestStructuredInputs) {
      return {
        ok: false,
        message: "request structured inputs unavailable",
        errorCode: "request_inputs_missing",
      };
    }
    // Deep-ish shallow copy — preserve originals; never mutate
    return {
      ok: true,
      value: { ...ctx.requestStructuredInputs },
      source: "request",
    };
  }

  // inline — but refuse to override authoritative request inputs when present
  const parsed = parseJsonObject(
    typeof callArgs.structuredInputsJson === "string" ||
      callArgs.structuredInputsJson === null
      ? (callArgs.structuredInputsJson as string | null)
      : undefined,
  );
  if (!parsed.ok) {
    return {
      ok: false,
      message: parsed.message,
      errorCode: "invalid_structured_inputs",
    };
  }
  if (ctx.requestStructuredInputs) {
    // Model cannot override supplied inputs — use request copy
    return {
      ok: true,
      value: { ...ctx.requestStructuredInputs },
      source: "request_override_guard",
    };
  }
  return { ok: true, value: parsed.value, source: "inline" };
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

  // Backward-compatible: if inputSource omitted but structuredInputsJson present
  const callArgsNormalized =
    callArgs.inputSource === undefined &&
    (typeof callArgs.structuredInputsJson === "string" ||
      callArgs.structuredInputsJson === null)
      ? {
          ...callArgs,
          inputSource: ctx.requestStructuredInputs ? "request" : "inline",
        }
      : callArgs.inputSource === undefined && ctx.requestStructuredInputs
        ? { ...callArgs, inputSource: "request", structuredInputsJson: null }
        : callArgs;

  const resolved = resolveToolStructuredInputs(callArgsNormalized, ctx, {
    allowNone: true,
  });
  if (!resolved.ok) {
    return {
      name: "evaluateCandidates",
      ok: false,
      errorCode: resolved.errorCode,
      summary: resolved.message,
      output: { error: resolved.errorCode, message: resolved.message },
    };
  }

  ctx.lastCoordinatorText = text;
  const result = coordinateCapabilityRequest(
    {
      text,
      structuredInputs: resolved.value ?? undefined,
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
      inputSourceApplied: resolved.source,
      relevantProviders: result.relevantProviders
        .filter(
          (p) =>
            !ctx.requiredNetwork ||
            p.providerKey.toLowerCase().startsWith(
              `${ctx.requiredNetwork.toLowerCase()}/`,
            ),
        )
        .map((p) => ({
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
  if (!isHirePrepCapability(capability)) {
    return {
      name: "prepareHire",
      ok: false,
      errorCode: "unsupported_capability",
      summary: "Only implemented hire-prep draft hires are allowed",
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

  // Backward-compatible: legacy structuredInputsJson-only calls
  const callArgsNormalized =
    callArgs.inputSource === undefined &&
    typeof callArgs.structuredInputsJson === "string"
      ? {
          ...callArgs,
          inputSource: ctx.requestStructuredInputs ? "request" : "inline",
        }
      : callArgs.inputSource === undefined && ctx.requestStructuredInputs
        ? { ...callArgs, inputSource: "request", structuredInputsJson: null }
        : callArgs;

  const resolved = resolveToolStructuredInputs(callArgsNormalized, ctx, {
    allowNone: false,
  });
  if (!resolved.ok || !resolved.value) {
    return {
      name: "prepareHire",
      ok: false,
      errorCode: resolved.ok ? "invalid_structured_inputs" : resolved.errorCode,
      summary: resolved.ok
        ? "structured inputs required"
        : resolved.message,
      output: { error: "invalid_structured_inputs" },
    };
  }

  const inputs = resolved.value;
  let draft: DraftHireResult;
  if (capability === "wallet-facts") {
    const address = inputs.address;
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
        inputs.network === "base" || inputs.network === "eip155:8453"
          ? (inputs.network as WalletFactsInput["network"])
          : "eip155:8453",
    };
    draft = prepareWalletFactsDraftHire({
      userRequest,
      input,
      repoRoot: ctx.repoRoot,
    });
  } else if (capability === "json-validation") {
    if (inputs.data === undefined || inputs.schema === undefined) {
      return {
        name: "prepareHire",
        ok: false,
        errorCode: "missing_data_or_schema",
        summary: "json-validation requires data and schema",
        output: { error: "missing_data_or_schema" },
      };
    }
    const input: JsonValidationInput = {
      data: inputs.data,
      schema: inputs.schema as JsonValidationInput["schema"],
    };
    void DEMO_JSON_VALIDATION_INPUT;
    draft = prepareJsonValidationDraftHire({
      userRequest,
      input,
      repoRoot: ctx.repoRoot,
    });
  } else if (capability === "token-security-scan") {
    if (typeof inputs.address !== "string") {
      return {
        name: "prepareHire",
        ok: false,
        errorCode: "missing_address",
        summary: "token-security-scan requires address",
        output: { error: "missing_address" },
      };
    }
    const input: QuickIntelScanInput = {
      address: inputs.address as QuickIntelScanInput["address"],
      chain: typeof inputs.chain === "string" ? inputs.chain : "base",
    };
    draft = prepareQuickIntelScanDraftHire({
      userRequest,
      input,
      repoRoot: ctx.repoRoot,
    });
  } else if (capability === "trade-signal") {
    if (typeof inputs.symbol !== "string") {
      return {
        name: "prepareHire",
        ok: false,
        errorCode: "missing_symbol",
        summary: "trade-signal requires symbol",
        output: { error: "missing_symbol" },
      };
    }
    const input: Sys84TradeSignalInput = {
      symbol: inputs.symbol,
      chain: typeof inputs.chain === "string" ? inputs.chain : "base",
    };
    draft = prepareSys84TradeSignalDraftHire({
      userRequest,
      input,
      repoRoot: ctx.repoRoot,
    });
  } else {
    if (typeof inputs.sha256 !== "string") {
      return {
        name: "prepareHire",
        ok: false,
        errorCode: "missing_sha256",
        summary: "notarize requires sha256",
        output: { error: "missing_sha256" },
      };
    }
    const input: AgentKoinNotarizeInput = {
      sha256: inputs.sha256 as AgentKoinNotarizeInput["sha256"],
      ...(typeof inputs.note === "string" ? { note: inputs.note } : {}),
    };
    draft = prepareAgentKoinNotarizeDraftHire({
      userRequest,
      input,
      repoRoot: ctx.repoRoot,
    });
  }

  if (
    draft.ok &&
    ctx.requiredNetwork &&
    draft.registeredIdentity.registrationNetwork !== ctx.requiredNetwork &&
    draft.selectedOffer.network !== ctx.requiredNetwork
  ) {
    return {
      name: "prepareHire",
      ok: false,
      errorCode: "network_mismatch",
      summary: `That agent is on ${draft.registeredIdentity.registrationNetwork}, not the confirmed network ${ctx.requiredNetwork}.`,
      output: {
        error: "network_mismatch",
        confirmedNetwork: ctx.requiredNetwork,
        registrationNetwork: draft.registeredIdentity.registrationNetwork,
      },
    };
  }

  ctx.draftHireCount += 1;
  ctx.lastDraftHire = draft;

  const summary = draft.ok
    ? `Draft hire prepared for ${capability}; activeApprovalCreated=false; paymentReady=false; inputSource=${resolved.source}`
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
            inputSourceApplied: resolved.source,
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
