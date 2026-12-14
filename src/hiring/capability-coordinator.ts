/**
 * Deterministic capability coordinator (D9.4-B).
 *
 * Matches user intent → capability → Day 9 catalog providers.
 * NOT an LLM router — keyword / structured rules only.
 *
 * Preserves general-purpose discovery: unknown / unintegrated providers
 * remain visible; matching ≠ execution eligibility.
 */

import {
  createCapabilityAdapterRegistry,
  type CapabilityAdapterRegistry,
} from "../adapters/registry.ts";
import { quantJourneySecIdentityAdapter } from "../adapters/quantjourney-sec-identity.ts";
import {
  agent402JsonValidationAdapter,
  JSON_VALIDATION_CAPABILITY_ID,
  JSON_VALIDATION_PROVIDER_KEY,
  JSON_VALIDATION_TASK_ID,
  JSON_VALIDATION_TASK_TYPE,
  JSON_VALIDATION_TASK_VERSION,
  DEMO_JSON_VALIDATION_INPUT,
  validateJsonValidationInput,
  type JsonValidationInput,
} from "../adapters/agent402-json-validation.ts";
import {
  extractEvmAddressCandidate,
  validateEvmAddress,
} from "../adapters/evm-address.ts";
import {
  pgaWalletFactsAdapter,
  WALLET_FACTS_CAPABILITY_ID,
  WALLET_FACTS_PROVIDER_KEY,
  WALLET_FACTS_TASK_ID,
  WALLET_FACTS_TASK_TYPE,
  WALLET_FACTS_TASK_VERSION,
  type WalletFactsInput,
} from "../adapters/pga-wallet-facts.ts";
import {
  agentKoinNotarizeAdapter,
  AGENTKOIN_NOTARIZE_CAPABILITY_ID,
  AGENTKOIN_NOTARIZE_PROVIDER_AGENT_ID,
  AGENTKOIN_NOTARIZE_TASK_ID,
  AGENTKOIN_NOTARIZE_TASK_TYPE,
  AGENTKOIN_NOTARIZE_TASK_VERSION,
  validateAgentKoinNotarizeInput,
} from "../adapters/agentkoin-notarize.ts";
import {
  quickIntelTokenScanAdapter,
  QUICKINTEL_SCAN_CAPABILITY_ID,
  QUICKINTEL_SCAN_PROVIDER_AGENT_ID,
  QUICKINTEL_SCAN_TASK_ID,
  QUICKINTEL_SCAN_TASK_TYPE,
  QUICKINTEL_SCAN_TASK_VERSION,
  validateQuickIntelScanInput,
} from "../adapters/quickintel-token-scan.ts";
import {
  sys84TradeSignalAdapter,
  SYS84_SIGNAL_CAPABILITY_ID,
  SYS84_SIGNAL_PROVIDER_AGENT_ID,
  SYS84_SIGNAL_TASK_ID,
  SYS84_SIGNAL_TASK_TYPE,
  SYS84_SIGNAL_TASK_VERSION,
  validateSys84TradeSignalInput,
} from "../adapters/sys84-trade-signal.ts";
import { classifyWalletRequest } from "./wallet-request-kind.ts";
import {
  buildDay9ProviderCatalog,
  type Day9ProviderCatalogEntry,
  type Day9ProviderCatalogDocument,
} from "../marketplace/day9-provider-catalog.ts";
import {
  getSuccessfulJamboHire,
  loadHistoricalExecutionEvidence,
} from "../marketplace/historical-execution.ts";

export const COORDINATOR_MODE =
  "DETERMINISTIC_INTENT_MATCHING / NO_LLM / NO_SIGNING / NO_LIVE_PAYMENT" as const;

export const COORDINATOR_SCHEMA_VERSION = "d94b-capability-coordinator@1" as const;

export type DetectedIntentKind =
  | "wallet-facts"
  | "address-format-check"
  | "json-validation"
  | "smart-contract-security"
  | "search-research"
  | "market-intelligence"
  | "notarization-escrow"
  | "historical-verified-hire-inspect"
  | "protocol-demo"
  | "unknown"
  | "ambiguous";

export type CoordinatorRequest = {
  readonly text: string;
  /** Optional structured inputs supplied alongside the NL request. */
  readonly structuredInputs?: Record<string, unknown>;
};

export type MatchedProviderView = {
  readonly identityKey: string;
  readonly providerKey: string;
  readonly displayName: string;
  readonly agentId: string;
  readonly serviceCategory: string;
  readonly advertisedDescription: string;
  readonly matchReason: string;
  readonly intentMatch: true;
  readonly advertisedServiceRelevance: true;
  readonly adapterImplemented: boolean;
  readonly hirePreparationSupported: boolean;
  readonly historicalVerifiedHire: boolean;
  readonly paymentReady: false;
  readonly eligibilityBlockers: readonly string[];
  readonly selectedOperation: Day9ProviderCatalogEntry["selectedOperation"];
  readonly historicalQuote: Day9ProviderCatalogEntry["historicalQuote"];
  readonly rawCapabilityMetadata: readonly string[];
  readonly canonicalCapabilityIds: readonly string[];
};

export type CoordinatorResult = {
  readonly schemaVersion: typeof COORDINATOR_SCHEMA_VERSION;
  readonly mode: typeof COORDINATOR_MODE;
  readonly routingKind: "deterministic";
  readonly userRequest: string;
  readonly detectedIntent: DetectedIntentKind;
  readonly detectedCapabilityId: string | null;
  readonly taskType: string | null;
  readonly taskVersion: string | null;
  readonly requiredInputs: readonly string[];
  readonly suppliedStructuredInputs: Record<string, unknown> | null;
  readonly missingRequiredInputs: readonly string[];
  readonly requestState:
    | "ready"
    | "incomplete"
    | "unintegrated"
    | "unsupported"
    | "ambiguous";
  readonly relevantProviders: readonly MatchedProviderView[];
  readonly adapterAvailable: boolean;
  readonly hirePreparationSupported: boolean;
  readonly blockers: readonly string[];
  readonly notes: readonly string[];
  /**
   * Deterministic input validation issues (adapter-boundary codes).
   * Present when a candidate was supplied but rejected — never yields ready hire.
   */
  readonly inputIssues?: readonly {
    readonly field: string;
    readonly code: string;
    readonly message: string;
  }[];
  readonly jamboHistoricalInspect: {
    readonly available: boolean;
    readonly attemptId: string | null;
    readonly classification: string | null;
    readonly createsPaymentAuthorization: false;
  };
};

export function createDay9CapabilityRegistry(): CapabilityAdapterRegistry {
  const registry = createCapabilityAdapterRegistry();
  for (const adapter of [
    quantJourneySecIdentityAdapter,
    pgaWalletFactsAdapter,
    agent402JsonValidationAdapter,
    quickIntelTokenScanAdapter,
    sys84TradeSignalAdapter,
    agentKoinNotarizeAdapter,
  ]) {
    const result = registry.register(
      adapter as Parameters<CapabilityAdapterRegistry["register"]>[0],
    );
    if (!result.ok) {
      throw new Error(`failed to register ${adapter.meta.adapterId}: ${result.message}`);
    }
  }
  return registry;
}

function normalizeText(text: string): string {
  return text.trim().toLowerCase();
}

/** Strip LLM validation hints so keyword classification uses the user wording. */
function stripCoordinatorIntentHint(text: string): string {
  return text.replace(/\n\[coordinator-intent:[^\]]*\]/gi, "").trim();
}

export function detectIntentKind(text: string): DetectedIntentKind {
  // Keep coordinator-intent hints for LLM validation re-checks (json/etc.).
  // Wallet kind uses the stripped user wording so hints like "wallet facts
  // balances" cannot erase an ambiguous "check a wallet address" ask.
  const t = normalizeText(text);
  if (!t) return "unknown";

  const walletKind = classifyWalletRequest(stripCoordinatorIntentHint(text));
  // Ambiguous wallet checks stay on the wallet-facts capability family but
  // incomplete until the user chooses format-only vs chargeable facts.
  const walletFacts =
    walletKind === "wallet-facts" ||
    walletKind === "ambiguous-wallet" ||
    (walletKind === null &&
      (/\b(wallet\s*facts?|base\s+wallet|eth\s+and\s+usdc|balances?\s+and\s+(general\s+)?(account\s+)?facts?|facts?\s+and\s+balances?|account\s+facts?)\b/.test(
        t,
      ) ||
        (/\b(wallet|address)\b/.test(t) &&
          /\b(information|info|look\s*up|lookup|details?|balance|balances|facts?|eth|usdc)\b/.test(
            t,
          ) &&
          !/\b(activity\s+summary|block\s*range|fromBlock|toBlock)\b/.test(t))));

  const addressFormatCheck = walletKind === "address-format";

  const jsonValidation =
    /\b(json[-\s]?schema|validate\s+(this\s+|my\s+|some\s+|a\s+|the\s+)?json|json\s+validat\w*|schema\s+validat\w*|check\s+(this\s+|my\s+|some\s+|a\s+|the\s+)?json\b|against\s+(my\s+|the\s+|a\s+|an\s+)?(json\s+)?schema)\b/.test(
      t,
    );

  const security =
    /\b(smart\s+contract|solidity|contract\s+security|security\s+(scan|risk|audit)|audit\s+.{0,40}contract|analyze\s+.{0,40}contract|reentrancy|quick\s*intel|token\s+security|honeypot|scan\s+(a\s+|the\s+|base\s+)?token|scan\s+base\s+token)\b/.test(
      t,
    );

  const research =
    /\b(search\s+and\s+research|web\s+research|liquid\s+agent|research\s+this)\b/.test(
      t,
    );

  const market =
    /\b(market\s+intel|sys84|market\s+intelligence|trade\s+signal|trading\s+signal)\b/.test(
      t,
    );

  const escrow =
    /\b(notarize|notarization|notarising|escrow|agentkoin)\b/.test(t);

  const jamboFreshPrep =
    (/\bjambo\b/.test(t) || /\bprotocol[-\s]?demo\b/.test(t)) &&
    /\b(fresh\s+hire|prepare|prep|request[-\s]?prep|hire\s+prep|smoke\s+test|demo\s+hire|protocol[-\s]?demo)\b/.test(
      t,
    ) &&
    !/\b(historical|past\s+settlement|verified\s+external\s+hire|inspect)\b/.test(
      t,
    );

  const jamboInspect =
    !jamboFreshPrep &&
    /\b(jambo|historical\s+verified|verified\s+external\s+hire|past\s+settlement)\b/.test(
      t,
    );

  const hits: DetectedIntentKind[] = [];
  if (addressFormatCheck) hits.push("address-format-check");
  if (walletFacts) hits.push("wallet-facts");
  if (jsonValidation) hits.push("json-validation");
  if (security) hits.push("smart-contract-security");
  if (research) hits.push("search-research");
  if (market) hits.push("market-intelligence");
  if (escrow) hits.push("notarization-escrow");
  if (jamboFreshPrep) hits.push("protocol-demo");
  if (jamboInspect) hits.push("historical-verified-hire-inspect");

  if (hits.length === 0) return "unknown";
  if (hits.length > 1) {
    // Prefer explicit capability examples over broader categories.
    if (hits.includes("address-format-check")) return "address-format-check";
    if (hits.includes("wallet-facts") && hits.includes("json-validation")) {
      return "ambiguous";
    }
    if (hits.includes("json-validation")) return "json-validation";
    if (hits.includes("wallet-facts")) return "wallet-facts";
    if (hits.includes("protocol-demo")) return "protocol-demo";
    if (hits.includes("historical-verified-hire-inspect")) {
      return "historical-verified-hire-inspect";
    }
    return "ambiguous";
  }
  return hits[0]!;
}

type AddressExtraction =
  | { readonly ok: true; readonly address: `0x${string}` }
  | {
      readonly ok: false;
      readonly candidate: string | null;
      readonly code: string;
      readonly message: string;
    }
  | { readonly ok: false; readonly candidate: null; readonly missing: true };

/**
 * Extract + validate an EVM address. Invalid / ENS candidates never count as supplied.
 */
function extractAddress(
  text: string,
  structured?: Record<string, unknown>,
): AddressExtraction {
  const fromStructured =
    structured && typeof structured.address === "string"
      ? structured.address.trim()
      : null;
  const candidate = fromStructured ?? extractEvmAddressCandidate(text);
  if (!candidate) {
    return { ok: false, candidate: null, missing: true };
  }
  const validated = validateEvmAddress(candidate);
  if (!validated.ok) {
    return {
      ok: false,
      candidate,
      code: validated.code,
      message: validated.message,
    };
  }
  return { ok: true, address: validated.value };
}

function extractJsonInputs(
  structured?: Record<string, unknown>,
): { data?: unknown; schema?: unknown } {
  if (!structured) return {};
  return {
    data: structured.data,
    schema: structured.schema,
  };
}

function providerMatchReason(
  intent: DetectedIntentKind,
  entry: Day9ProviderCatalogEntry,
): string {
  switch (intent) {
    case "wallet-facts":
      return `Advertised Base wallet-facts operation (${entry.selectedOperation.label}) matches wallet-facts@1.0 semantics`;
    case "json-validation":
      return `Advertised JSON validation operation (${entry.selectedOperation.label}) matches json-validation@1.0`;
    case "smart-contract-security":
      return `Catalog category smart-contract-security / advertised security scanning`;
    case "search-research":
      return `Catalog category search-research`;
    case "market-intelligence":
      return `Catalog category market-intelligence`;
    case "notarization-escrow":
      return `Catalog category notarization-escrow`;
    case "historical-verified-hire-inspect":
      return `Historical verified external hire evidence present`;
    case "protocol-demo":
      return `Documented protocol-demonstration operation (${entry.selectedOperation.label}) — smoke path only`;
    default:
      return `Advertised service relevance for intent=${intent}`;
  }
}

function selectProviders(
  intent: DetectedIntentKind,
  catalog: Day9ProviderCatalogDocument,
): Day9ProviderCatalogEntry[] {
  switch (intent) {
    case "wallet-facts":
      return catalog.providers.filter(
        (p) =>
          p.providerKey === WALLET_FACTS_PROVIDER_KEY ||
          p.agentId === "97015" ||
          p.serviceCategory === "wallet-intelligence",
      );
    case "json-validation":
      return catalog.providers.filter(
        (p) =>
          p.providerKey === JSON_VALIDATION_PROVIDER_KEY ||
          p.agentId === "94639" ||
          (p.serviceCategory === "general-purpose-utilities" &&
            p.rawCapabilityMetadata.some((m) =>
              /jsonvalidate|json-valid/i.test(m),
            )),
      );
    case "smart-contract-security":
      return catalog.providers.filter(
        (p) => p.serviceCategory === "smart-contract-security",
      );
    case "search-research":
      return catalog.providers.filter(
        (p) => p.serviceCategory === "search-research",
      );
    case "market-intelligence":
      return catalog.providers.filter(
        (p) => p.serviceCategory === "market-intelligence",
      );
    case "notarization-escrow":
      return catalog.providers.filter(
        (p) => p.serviceCategory === "notarization-escrow",
      );
    case "historical-verified-hire-inspect":
      return catalog.providers.filter((p) => p.historicalVerifiedHire);
    case "protocol-demo":
      return catalog.providers.filter(
        (p) =>
          p.serviceCategory === "protocol-demonstration" ||
          p.agentId === "368" ||
          p.providerKey === "eip155:84532/jambo/368",
      );
    default:
      return [];
  }
}

function toProviderView(
  intent: DetectedIntentKind,
  entry: Day9ProviderCatalogEntry,
  adapterImplementedOverride?: boolean,
): MatchedProviderView {
  const adapterImplemented =
    adapterImplementedOverride ?? entry.adapterImplemented;
  return {
    identityKey: entry.identityKey,
    providerKey: entry.providerKey,
    displayName: entry.displayName,
    agentId: entry.agentId,
    serviceCategory: entry.serviceCategory,
    advertisedDescription: entry.advertisedDescription,
    matchReason: providerMatchReason(intent, entry),
    intentMatch: true,
    advertisedServiceRelevance: true,
    adapterImplemented,
    hirePreparationSupported: adapterImplemented,
    historicalVerifiedHire: entry.historicalVerifiedHire,
    paymentReady: false,
    eligibilityBlockers: entry.currentExecutionEligibility.blockers,
    selectedOperation: entry.selectedOperation,
    historicalQuote: entry.historicalQuote,
    rawCapabilityMetadata: entry.rawCapabilityMetadata,
    canonicalCapabilityIds: entry.canonicalCapabilityIds,
  };
}

export type CoordinateOptions = {
  readonly catalog?: Day9ProviderCatalogDocument;
  readonly registry?: CapabilityAdapterRegistry;
  readonly repoRoot?: string;
};

/**
 * Deterministic coordinator entry point.
 */
export function coordinateCapabilityRequest(
  request: CoordinatorRequest,
  options: CoordinateOptions = {},
): CoordinatorResult {
  const catalog =
    options.catalog ??
    buildDay9ProviderCatalog(
      options.repoRoot !== undefined ? { repoRoot: options.repoRoot } : undefined,
    );
  const registry = options.registry ?? createDay9CapabilityRegistry();
  const intent = detectIntentKind(request.text);
  const notes: string[] = [
    "routingKind=deterministic — not LLM-based",
    "Matching is task-specific; general discovery remains capability-agnostic",
    "paymentReady remains false; live gate closed; Option B inactive",
  ];
  const blockers: string[] = [];
  const historical = loadHistoricalExecutionEvidence(
    options.repoRoot ?? process.cwd(),
  );
  const jambo = getSuccessfulJamboHire(historical);

  const jamboHistoricalInspect = {
    available: jambo !== null,
    attemptId: jambo?.attempt.attemptId ?? null,
    classification: jambo?.classification ?? null,
    createsPaymentAuthorization: false as const,
  };

  if (intent === "historical-verified-hire-inspect") {
    const providers = selectProviders(intent, catalog).map((p) =>
      toProviderView(intent, p),
    );
    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: null,
      taskType: null,
      taskVersion: null,
      requiredInputs: [],
      suppliedStructuredInputs: request.structuredInputs ?? null,
      missingRequiredInputs: [],
      requestState: "ready",
      relevantProviders: providers,
      adapterAvailable: false,
      hirePreparationSupported: false,
      blockers: [
        "historical_inspect_only",
        "createsPaymentAuthorization=false",
        "live_execution_gate_closed",
      ],
      notes: [
        ...notes,
        "Historical Jambo verified hire is inspect-only — viewing does not authorize payment",
      ],
      jamboHistoricalInspect,
    };
  }

  if (intent === "protocol-demo") {
    const providers = selectProviders(intent, catalog).map((p) =>
      toProviderView(intent, p, false),
    );
    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: "cap:protocol-demo",
      taskType: "protocol-demo",
      taskVersion: "1.0",
      requiredInputs: [],
      suppliedStructuredInputs: request.structuredInputs ?? null,
      missingRequiredInputs: [],
      requestState: "ready",
      relevantProviders: providers,
      adapterAvailable: false,
      hirePreparationSupported: true,
      blockers: [
        "fresh_quote_required",
        "live_execution_gate_closed",
        "option_b_inactive",
        "paymentReady_false",
        "jambo_fresh_hire_unauthorized",
      ],
      notes: [
        ...notes,
        "Protocol-demo fresh-hire preparation is unauthorized and distinct from historical inspect",
        "Application layer owns Jambo request-prep bridge (D10.3) — not a product analytics adapter",
        "Capability-agnostic catalog: protocol-demo is not hard-coded for every testnet request",
      ],
      jamboHistoricalInspect,
    };
  }

  if (intent === "ambiguous") {
    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: null,
      taskType: null,
      taskVersion: null,
      requiredInputs: [],
      suppliedStructuredInputs: request.structuredInputs ?? null,
      missingRequiredInputs: [],
      requestState: "ambiguous",
      relevantProviders: [],
      adapterAvailable: false,
      hirePreparationSupported: false,
      blockers: ["ambiguous_intent"],
      notes: [
        ...notes,
        "Request matched multiple distinct intents — clarify capability before hire preparation",
      ],
      jamboHistoricalInspect,
    };
  }

  if (intent === "unknown") {
    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: null,
      taskType: null,
      taskVersion: null,
      requiredInputs: [],
      suppliedStructuredInputs: request.structuredInputs ?? null,
      missingRequiredInputs: [],
      requestState: "unsupported",
      relevantProviders: [],
      adapterAvailable: false,
      hirePreparationSupported: false,
      blockers: ["no_supported_execution_capability_identified"],
      notes: [
        ...notes,
        "No supported execution capability identified; providers remain discoverable via general catalog",
      ],
      jamboHistoricalInspect,
    };
  }

  // Remaining unintegrated catalog category (Liquid / search)
  if (intent === "search-research") {
    const providers = selectProviders(intent, catalog).map((p) =>
      toProviderView(intent, p, false),
    );
    blockers.push("adapter_not_implemented");
    blockers.push("no_fabricated_service_request");
    blockers.push("live_execution_gate_closed");
    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: null,
      taskType: null,
      taskVersion: null,
      requiredInputs: [],
      suppliedStructuredInputs: request.structuredInputs ?? null,
      missingRequiredInputs: [],
      requestState: "unintegrated",
      relevantProviders: providers,
      adapterAvailable: false,
      hirePreparationSupported: false,
      blockers,
      notes: [
        ...notes,
        "Relevant advertised providers retained; service invocation not integrated",
        "Do not fabricate adapters or paid requests for unintegrated capabilities",
      ],
      jamboHistoricalInspect,
    };
  }

  if (intent === "smart-contract-security") {
    const resolved = registry.resolve({
      by: "task",
      taskType: QUICKINTEL_SCAN_TASK_TYPE,
      taskVersion: QUICKINTEL_SCAN_TASK_VERSION,
    });
    const adapterAvailable = resolved.ok;
    const providers = selectProviders(intent, catalog).map((p) =>
      toProviderView(
        intent,
        p,
        adapterAvailable && p.agentId === QUICKINTEL_SCAN_PROVIDER_AGENT_ID,
      ),
    );
    const structuredRaw = request.structuredInputs ?? {};
    const addressResult = extractAddress(request.text, request.structuredInputs);
    const chainRaw =
      typeof structuredRaw.chain === "string" ? structuredRaw.chain : "base";
    const candidateInput = {
      chain: chainRaw,
      ...(addressResult.ok ? { address: addressResult.address } : {}),
    };
    const missing: string[] = [];
    if (!addressResult.ok) missing.push("address");
    if (typeof structuredRaw.chain !== "string" && !request.text) {
      /* chain defaults to base */
    }
    const validated =
      missing.length === 0
        ? validateQuickIntelScanInput(candidateInput)
        : null;
    if (validated && !validated.ok) {
      return {
        schemaVersion: COORDINATOR_SCHEMA_VERSION,
        mode: COORDINATOR_MODE,
        routingKind: "deterministic",
        userRequest: request.text,
        detectedIntent: intent,
        detectedCapabilityId: QUICKINTEL_SCAN_CAPABILITY_ID,
        taskType: QUICKINTEL_SCAN_TASK_TYPE,
        taskVersion: QUICKINTEL_SCAN_TASK_VERSION,
        requiredInputs: ["address", "chain"],
        suppliedStructuredInputs: candidateInput,
        missingRequiredInputs: [],
        requestState: "incomplete",
        relevantProviders: providers,
        adapterAvailable,
        hirePreparationSupported: false,
        blockers: [`invalid_input:${validated.code}`],
        notes: [...notes, validated.message, `Detected ${QUICKINTEL_SCAN_TASK_ID}`],
        jamboHistoricalInspect,
      };
    }
    if (missing.length > 0) {
      return {
        schemaVersion: COORDINATOR_SCHEMA_VERSION,
        mode: COORDINATOR_MODE,
        routingKind: "deterministic",
        userRequest: request.text,
        detectedIntent: intent,
        detectedCapabilityId: QUICKINTEL_SCAN_CAPABILITY_ID,
        taskType: QUICKINTEL_SCAN_TASK_TYPE,
        taskVersion: QUICKINTEL_SCAN_TASK_VERSION,
        requiredInputs: ["address", "chain"],
        suppliedStructuredInputs: {
          chain: chainRaw,
          ...(addressResult.ok ? { address: addressResult.address } : {}),
        },
        missingRequiredInputs: missing,
        requestState: "incomplete",
        relevantProviders: providers,
        adapterAvailable,
        hirePreparationSupported: false,
        blockers: [
          "missing_required_inputs",
          ...missing.map((m) => `missing:${m}`),
        ],
        notes: [
          ...notes,
          `Detected ${QUICKINTEL_SCAN_TASK_ID}`,
          "Token security scan findings are not a safety guarantee",
        ],
        jamboHistoricalInspect,
      };
    }
    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: QUICKINTEL_SCAN_CAPABILITY_ID,
      taskType: QUICKINTEL_SCAN_TASK_TYPE,
      taskVersion: QUICKINTEL_SCAN_TASK_VERSION,
      requiredInputs: ["address", "chain"],
      suppliedStructuredInputs: validated!.value,
      missingRequiredInputs: [],
      requestState: "ready",
      relevantProviders: providers,
      adapterAvailable,
      hirePreparationSupported: adapterAvailable,
      blockers: [
        "live_execution_gate_closed",
        "option_b_inactive",
        "paymentReady_false",
        "mainnet_payment_unauthorized",
        "human_authorization_required",
      ],
      notes: [
        ...notes,
        `Detected ${QUICKINTEL_SCAN_TASK_ID}`,
        "Hire preparation supported; payment execution is not",
        "Scan findings are not a safety guarantee",
      ],
      jamboHistoricalInspect,
    };
  }

  if (intent === "market-intelligence") {
    const resolved = registry.resolve({
      by: "task",
      taskType: SYS84_SIGNAL_TASK_TYPE,
      taskVersion: SYS84_SIGNAL_TASK_VERSION,
    });
    const adapterAvailable = resolved.ok;
    const providers = selectProviders(intent, catalog).map((p) =>
      toProviderView(
        intent,
        p,
        adapterAvailable && p.agentId === SYS84_SIGNAL_PROVIDER_AGENT_ID,
      ),
    );
    const structuredRaw = request.structuredInputs ?? {};
    const symbolFromStructured =
      typeof structuredRaw.symbol === "string" ? structuredRaw.symbol : null;
    const symbolMatch = request.text.match(
      /\b(?:symbol|ticker)\s*[:=]?\s*([A-Za-z0-9.$_-]{1,32})\b/i,
    );
    const symbol = symbolFromStructured ?? symbolMatch?.[1] ?? null;
    const chainRaw =
      typeof structuredRaw.chain === "string" ? structuredRaw.chain : "base";
    const missing: string[] = [];
    if (!symbol) missing.push("symbol");
    const candidate = { symbol: symbol ?? "", chain: chainRaw };
    const validated =
      missing.length === 0 ? validateSys84TradeSignalInput(candidate) : null;
    if (validated && !validated.ok) {
      return {
        schemaVersion: COORDINATOR_SCHEMA_VERSION,
        mode: COORDINATOR_MODE,
        routingKind: "deterministic",
        userRequest: request.text,
        detectedIntent: intent,
        detectedCapabilityId: SYS84_SIGNAL_CAPABILITY_ID,
        taskType: SYS84_SIGNAL_TASK_TYPE,
        taskVersion: SYS84_SIGNAL_TASK_VERSION,
        requiredInputs: ["symbol", "chain"],
        suppliedStructuredInputs: candidate,
        missingRequiredInputs: [],
        requestState: "incomplete",
        relevantProviders: providers,
        adapterAvailable,
        hirePreparationSupported: false,
        blockers: [`invalid_input:${validated.code}`],
        notes: [
          ...notes,
          validated.message,
          `Detected ${SYS84_SIGNAL_TASK_ID}`,
          "Signal only — AgentHire does not trade",
        ],
        jamboHistoricalInspect,
      };
    }
    if (missing.length > 0) {
      return {
        schemaVersion: COORDINATOR_SCHEMA_VERSION,
        mode: COORDINATOR_MODE,
        routingKind: "deterministic",
        userRequest: request.text,
        detectedIntent: intent,
        detectedCapabilityId: SYS84_SIGNAL_CAPABILITY_ID,
        taskType: SYS84_SIGNAL_TASK_TYPE,
        taskVersion: SYS84_SIGNAL_TASK_VERSION,
        requiredInputs: ["symbol", "chain"],
        suppliedStructuredInputs: { chain: chainRaw },
        missingRequiredInputs: missing,
        requestState: "incomplete",
        relevantProviders: providers,
        adapterAvailable,
        hirePreparationSupported: false,
        blockers: [
          "missing_required_inputs",
          ...missing.map((m) => `missing:${m}`),
        ],
        notes: [
          ...notes,
          `Detected ${SYS84_SIGNAL_TASK_ID}`,
          "Signal only — AgentHire does not trade",
        ],
        jamboHistoricalInspect,
      };
    }
    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: SYS84_SIGNAL_CAPABILITY_ID,
      taskType: SYS84_SIGNAL_TASK_TYPE,
      taskVersion: SYS84_SIGNAL_TASK_VERSION,
      requiredInputs: ["symbol", "chain"],
      suppliedStructuredInputs: validated!.value,
      missingRequiredInputs: [],
      requestState: "ready",
      relevantProviders: providers,
      adapterAvailable,
      hirePreparationSupported: adapterAvailable,
      blockers: [
        "live_execution_gate_closed",
        "option_b_inactive",
        "paymentReady_false",
        "mainnet_payment_unauthorized",
        "human_authorization_required",
      ],
      notes: [
        ...notes,
        `Detected ${SYS84_SIGNAL_TASK_ID}`,
        "Hire preparation supported; payment execution is not",
        "Signal only — AgentHire does not trade",
      ],
      jamboHistoricalInspect,
    };
  }

  if (intent === "notarization-escrow") {
    const resolved = registry.resolve({
      by: "task",
      taskType: AGENTKOIN_NOTARIZE_TASK_TYPE,
      taskVersion: AGENTKOIN_NOTARIZE_TASK_VERSION,
    });
    const adapterAvailable = resolved.ok;
    const providers = selectProviders(intent, catalog).map((p) =>
      toProviderView(
        intent,
        p,
        adapterAvailable && p.agentId === AGENTKOIN_NOTARIZE_PROVIDER_AGENT_ID,
      ),
    );
    const structuredRaw = request.structuredInputs ?? {};
    const shaFromStructured =
      typeof structuredRaw.sha256 === "string" ? structuredRaw.sha256 : null;
    const shaMatch = request.text.match(/\b(0x[0-9a-fA-F]{64})\b/);
    const sha256 = shaFromStructured ?? shaMatch?.[1] ?? null;
    const note =
      typeof structuredRaw.note === "string" ? structuredRaw.note : undefined;
    const missing: string[] = [];
    if (!sha256) missing.push("sha256");
    const candidate = {
      sha256: sha256 ?? "",
      ...(note !== undefined ? { note } : {}),
    };
    const validated =
      missing.length === 0 ? validateAgentKoinNotarizeInput(candidate) : null;
    if (validated && !validated.ok) {
      return {
        schemaVersion: COORDINATOR_SCHEMA_VERSION,
        mode: COORDINATOR_MODE,
        routingKind: "deterministic",
        userRequest: request.text,
        detectedIntent: intent,
        detectedCapabilityId: AGENTKOIN_NOTARIZE_CAPABILITY_ID,
        taskType: AGENTKOIN_NOTARIZE_TASK_TYPE,
        taskVersion: AGENTKOIN_NOTARIZE_TASK_VERSION,
        requiredInputs: ["sha256"],
        suppliedStructuredInputs: candidate,
        missingRequiredInputs: [],
        requestState: "incomplete",
        relevantProviders: providers,
        adapterAvailable,
        hirePreparationSupported: false,
        blockers: [`invalid_input:${validated.code}`],
        notes: [
          ...notes,
          validated.message,
          `Detected ${AGENTKOIN_NOTARIZE_TASK_ID}`,
          "Paid notarize opens escrow — offline prep only; autonomous deferred",
        ],
        jamboHistoricalInspect,
      };
    }
    if (missing.length > 0) {
      return {
        schemaVersion: COORDINATOR_SCHEMA_VERSION,
        mode: COORDINATOR_MODE,
        routingKind: "deterministic",
        userRequest: request.text,
        detectedIntent: intent,
        detectedCapabilityId: AGENTKOIN_NOTARIZE_CAPABILITY_ID,
        taskType: AGENTKOIN_NOTARIZE_TASK_TYPE,
        taskVersion: AGENTKOIN_NOTARIZE_TASK_VERSION,
        requiredInputs: ["sha256"],
        suppliedStructuredInputs: note !== undefined ? { note } : {},
        missingRequiredInputs: missing,
        requestState: "incomplete",
        relevantProviders: providers,
        adapterAvailable,
        hirePreparationSupported: false,
        blockers: [
          "missing_required_inputs",
          ...missing.map((m) => `missing:${m}`),
        ],
        notes: [
          ...notes,
          `Detected ${AGENTKOIN_NOTARIZE_TASK_ID}`,
          "Do not invent notarization hashes",
        ],
        jamboHistoricalInspect,
      };
    }
    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: AGENTKOIN_NOTARIZE_CAPABILITY_ID,
      taskType: AGENTKOIN_NOTARIZE_TASK_TYPE,
      taskVersion: AGENTKOIN_NOTARIZE_TASK_VERSION,
      requiredInputs: ["sha256"],
      suppliedStructuredInputs: validated!.value,
      missingRequiredInputs: [],
      requestState: "ready",
      relevantProviders: providers,
      adapterAvailable,
      hirePreparationSupported: adapterAvailable,
      blockers: [
        "live_execution_gate_closed",
        "option_b_inactive",
        "paymentReady_false",
        "autonomous_deferred_for_service",
        "human_authorization_required",
      ],
      notes: [
        ...notes,
        `Detected ${AGENTKOIN_NOTARIZE_TASK_ID}`,
        "Hire preparation supported; payment execution is not",
        "Acknowledgement ≠ verified notarization; escrow side effects on paid path",
        "Autonomous payment deferred for AgentKoin",
      ],
      jamboHistoricalInspect,
    };
  }

  if (intent === "address-format-check") {
    const addressResult = extractAddress(
      request.text,
      request.structuredInputs,
    );
    const missing: string[] = [];
    if (!addressResult.ok) missing.push("address");
    const structured: Record<string, unknown> = {
      ...(addressResult.ok ? { address: addressResult.address } : {}),
      walletCheckKind: "format",
    };
    const inputIssues =
      !addressResult.ok &&
      "code" in addressResult &&
      addressResult.candidate != null
        ? [
            {
              field: "address",
              code: addressResult.code,
              message: addressResult.message,
            },
          ]
        : undefined;
    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: null,
      taskType: null,
      taskVersion: null,
      requiredInputs: ["address"],
      suppliedStructuredInputs: structured,
      missingRequiredInputs: missing,
      requestState: missing.length > 0 ? "incomplete" : "ready",
      relevantProviders: [],
      adapterAvailable: false,
      hirePreparationSupported: false,
      blockers: [
        "local_address_format_check_only",
        "no_chargeable_hire",
        ...(missing.length > 0
          ? ["missing_required_inputs", ...missing.map((m) => `missing:${m}`)]
          : []),
        ...(inputIssues
          ? [`invalid_input:address:${inputIssues[0]!.code}`]
          : []),
      ],
      notes: [
        ...notes,
        "Local deterministic EVM address format/checksum check — free, no hire",
        "Syntactic validity ≠ active wallet; ENS is not resolved",
        ...(inputIssues
          ? [
              `Address rejected (${inputIssues[0]!.code}): ${inputIssues[0]!.message}`,
            ]
          : addressResult.ok
            ? [`Address format OK (normalized ${addressResult.address})`]
            : []),
      ],
      ...(inputIssues ? { inputIssues } : {}),
      jamboHistoricalInspect,
    };
  }

  if (intent === "wallet-facts") {
    const resolved = registry.resolve({
      by: "task",
      taskType: WALLET_FACTS_TASK_TYPE,
      taskVersion: WALLET_FACTS_TASK_VERSION,
    });
    const adapterAvailable = resolved.ok;
    const providers = selectProviders(intent, catalog).map((p) =>
      toProviderView(intent, p, adapterAvailable && p.agentId === "97015"),
    );
    const walletKind = classifyWalletRequest(
      stripCoordinatorIntentHint(request.text),
    );
    const checkKindRaw = request.structuredInputs?.walletCheckKind;
    const checkKind =
      checkKindRaw === "format" || checkKindRaw === "facts"
        ? checkKindRaw
        : null;
    const needsWalletKindClarification =
      walletKind === "ambiguous-wallet" && checkKind == null;

    if (needsWalletKindClarification) {
      return {
        schemaVersion: COORDINATOR_SCHEMA_VERSION,
        mode: COORDINATOR_MODE,
        routingKind: "deterministic",
        userRequest: request.text,
        detectedIntent: intent,
        detectedCapabilityId: WALLET_FACTS_CAPABILITY_ID,
        taskType: WALLET_FACTS_TASK_TYPE,
        taskVersion: WALLET_FACTS_TASK_VERSION,
        requiredInputs: ["walletCheckKind"],
        suppliedStructuredInputs: request.structuredInputs ?? null,
        missingRequiredInputs: ["walletCheckKind"],
        requestState: "incomplete",
        relevantProviders: providers,
        adapterAvailable,
        hirePreparationSupported: false,
        blockers: [
          "missing_required_inputs",
          "missing:walletCheckKind",
          "ambiguous_wallet_check",
        ],
        notes: [
          ...notes,
          `Detected capability ${WALLET_FACTS_TASK_ID} as a candidate`,
          "Ambiguous wallet check — clarify local format/checksum vs chargeable wallet-facts",
          "Do not invent a hire until the user chooses a check kind",
        ],
        jamboHistoricalInspect,
      };
    }

    if (checkKind === "format") {
      // User clarified local format check — route as address-format-check semantics.
      const addressResult = extractAddress(
        request.text,
        request.structuredInputs,
      );
      const missing: string[] = [];
      if (!addressResult.ok) missing.push("address");
      return {
        schemaVersion: COORDINATOR_SCHEMA_VERSION,
        mode: COORDINATOR_MODE,
        routingKind: "deterministic",
        userRequest: request.text,
        detectedIntent: "address-format-check",
        detectedCapabilityId: null,
        taskType: null,
        taskVersion: null,
        requiredInputs: ["address"],
        suppliedStructuredInputs: {
          ...(addressResult.ok ? { address: addressResult.address } : {}),
          walletCheckKind: "format",
        },
        missingRequiredInputs: missing,
        requestState: missing.length > 0 ? "incomplete" : "ready",
        relevantProviders: [],
        adapterAvailable: false,
        hirePreparationSupported: false,
        blockers: [
          "local_address_format_check_only",
          "no_chargeable_hire",
          ...(missing.length > 0
            ? ["missing_required_inputs", ...missing.map((m) => `missing:${m}`)]
            : []),
        ],
        notes: [
          ...notes,
          "User chose local format/checksum check — no PGA hire",
        ],
        jamboHistoricalInspect,
      };
    }

    const addressResult = extractAddress(
      request.text,
      request.structuredInputs,
    );
    const missing: string[] = [];
    if (!addressResult.ok) missing.push("address");

    const structured: Record<string, unknown> = {
      ...(addressResult.ok ? { address: addressResult.address } : {}),
      network:
        (request.structuredInputs?.network as string | undefined) ??
        "eip155:8453",
      ...(checkKind === "facts" ? { walletCheckKind: "facts" } : {}),
    };

    if (missing.length > 0) {
      const inputIssues =
        !addressResult.ok &&
        "code" in addressResult &&
        addressResult.candidate != null
          ? [
              {
                field: "address",
                code: addressResult.code,
                message: addressResult.message,
              },
            ]
          : undefined;
      return {
        schemaVersion: COORDINATOR_SCHEMA_VERSION,
        mode: COORDINATOR_MODE,
        routingKind: "deterministic",
        userRequest: request.text,
        detectedIntent: intent,
        detectedCapabilityId: WALLET_FACTS_CAPABILITY_ID,
        taskType: WALLET_FACTS_TASK_TYPE,
        taskVersion: WALLET_FACTS_TASK_VERSION,
        requiredInputs: ["address"],
        suppliedStructuredInputs: structured,
        missingRequiredInputs: missing,
        requestState: "incomplete",
        relevantProviders: providers,
        adapterAvailable,
        hirePreparationSupported: false,
        blockers: [
          inputIssues
            ? `invalid_input:address:${inputIssues[0]!.code}`
            : "missing_required_inputs",
          ...missing.map((m) => `missing:${m}`),
        ],
        notes: [
          ...notes,
          `Detected capability ${WALLET_FACTS_TASK_ID}`,
          "Do not fabricate wallet address inputs",
          ...(inputIssues
            ? [
                `Address rejected (${inputIssues[0]!.code}): ${inputIssues[0]!.message}`,
                "Syntactic address validity ≠ active wallet; ENS is not resolved",
              ]
            : []),
        ],
        ...(inputIssues ? { inputIssues } : {}),
        jamboHistoricalInspect,
      };
    }

    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: WALLET_FACTS_CAPABILITY_ID,
      taskType: WALLET_FACTS_TASK_TYPE,
      taskVersion: WALLET_FACTS_TASK_VERSION,
      requiredInputs: ["address"],
      suppliedStructuredInputs: structured,
      missingRequiredInputs: [],
      requestState: "ready",
      relevantProviders: providers,
      adapterAvailable,
      hirePreparationSupported: adapterAvailable,
      blockers: [
        "live_execution_gate_closed",
        "option_b_inactive",
        "paymentReady_false",
        "mainnet_payment_unauthorized",
        "human_authorization_required",
      ],
      notes: [
        ...notes,
        `Detected capability ${WALLET_FACTS_TASK_ID}`,
        "Hire preparation supported; payment execution is not",
        "Validated address format only — not proof the wallet is active",
      ],
      jamboHistoricalInspect,
    };
  }

  // json-validation
  const resolved = registry.resolve({
    by: "task",
    taskType: JSON_VALIDATION_TASK_TYPE,
    taskVersion: JSON_VALIDATION_TASK_VERSION,
  });
  const adapterAvailable = resolved.ok;
  const providers = selectProviders(intent, catalog).map((p) =>
    toProviderView(intent, p, adapterAvailable && p.agentId === "94639"),
  );
  const extracted = extractJsonInputs(request.structuredInputs);
  const missing: string[] = [];
  if (extracted.data === undefined) missing.push("data");
  if (extracted.schema === undefined) missing.push("schema");

  const structured: Record<string, unknown> | null =
    missing.length === 0
      ? { data: extracted.data, schema: extracted.schema }
      : request.structuredInputs ?? null;

  const jsonIssues: {
    readonly field: string;
    readonly code: string;
    readonly message: string;
  }[] = [];
  if (missing.length === 0 && structured) {
    const validated = validateJsonValidationInput(structured);
    if (!validated.ok) {
      jsonIssues.push({
        field: validated.code === "invalidSchema" ? "schema" : "data",
        code: validated.code,
        message: validated.message,
      });
      if (validated.code === "invalidSchema") missing.push("schema");
      else missing.push("data");
    }
  }

  if (missing.length > 0) {
    return {
      schemaVersion: COORDINATOR_SCHEMA_VERSION,
      mode: COORDINATOR_MODE,
      routingKind: "deterministic",
      userRequest: request.text,
      detectedIntent: intent,
      detectedCapabilityId: JSON_VALIDATION_CAPABILITY_ID,
      taskType: JSON_VALIDATION_TASK_TYPE,
      taskVersion: JSON_VALIDATION_TASK_VERSION,
      requiredInputs: ["data", "schema"],
      suppliedStructuredInputs: structured,
      missingRequiredInputs: [...new Set(missing)],
      requestState: "incomplete",
      relevantProviders: providers,
      adapterAvailable,
      hirePreparationSupported: false,
      blockers: [
        jsonIssues.length > 0
          ? `invalid_input:${jsonIssues[0]!.field}:${jsonIssues[0]!.code}`
          : "missing_required_inputs",
        ...[...new Set(missing)].map((m) => `missing:${m}`),
      ],
      notes: [
        ...notes,
        `Detected capability ${JSON_VALIDATION_TASK_ID}`,
        "Do not fabricate JSON instance or schema",
        ...(jsonIssues.length > 0
          ? [`JSON input rejected (${jsonIssues[0]!.code}): ${jsonIssues[0]!.message}`]
          : []),
      ],
      ...(jsonIssues.length > 0 ? { inputIssues: jsonIssues } : {}),
      jamboHistoricalInspect,
    };
  }

  return {
    schemaVersion: COORDINATOR_SCHEMA_VERSION,
    mode: COORDINATOR_MODE,
    routingKind: "deterministic",
    userRequest: request.text,
    detectedIntent: intent,
    detectedCapabilityId: JSON_VALIDATION_CAPABILITY_ID,
    taskType: JSON_VALIDATION_TASK_TYPE,
    taskVersion: JSON_VALIDATION_TASK_VERSION,
    requiredInputs: ["data", "schema"],
    suppliedStructuredInputs: structured,
    missingRequiredInputs: [],
    requestState: "ready",
    relevantProviders: providers,
    adapterAvailable,
    hirePreparationSupported: adapterAvailable,
    blockers: [
      "live_execution_gate_closed",
      "option_b_inactive",
      "paymentReady_false",
      "mainnet_payment_unauthorized",
      "human_authorization_required",
    ],
    notes: [
      ...notes,
      `Detected capability ${JSON_VALIDATION_TASK_ID}`,
      "Hire preparation supported; payment execution is not",
      "Prefer Base Mainnet exact USDC among Agent402 multi-accept offers",
    ],
    jamboHistoricalInspect,
  };
}

/** Helpers for demo structured inputs. */
export function demoWalletFactsStructuredInput(
  address: `0x${string}`,
): WalletFactsInput {
  return { address, network: "eip155:8453" };
}

export function demoJsonValidationStructuredInput(): JsonValidationInput {
  return DEMO_JSON_VALIDATION_INPUT;
}
