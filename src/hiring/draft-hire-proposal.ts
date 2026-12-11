/**
 * Draft hire proposal preparation (D9.4-B).
 *
 * User intent → capability match → validated request → unpaid/historical quote
 * → DRAFT_HIRE / NOT_AUTHORIZED / NO_SIGNING / NO_PAYMENT
 *
 * Reuses: adapters, HireJob create, quote-preview (parser + offer policy),
 * approval binding fingerprinting — without creating active payment approvals.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  constructJsonValidationRequest,
  JSON_VALIDATION_ADAPTER_ID,
  JSON_VALIDATION_CAPABILITY_ID,
  JSON_VALIDATION_PREFERRED_PAYMENT_NETWORK,
  JSON_VALIDATION_PROVIDER_KEY,
  JSON_VALIDATION_TASK_TYPE,
  JSON_VALIDATION_TASK_VERSION,
  validateJsonValidationInput,
  type ConstructedJsonValidationRequest,
  type JsonValidationInput,
} from "../adapters/agent402-json-validation.ts";
import {
  constructWalletFactsRequest,
  WALLET_FACTS_ADAPTER_ID,
  WALLET_FACTS_CAPABILITY_ID,
  WALLET_FACTS_PROVIDER_KEY,
  WALLET_FACTS_TASK_TYPE,
  WALLET_FACTS_TASK_VERSION,
  validateWalletFactsInput,
  type ConstructedWalletFactsRequest,
  type WalletFactsInput,
} from "../adapters/pga-wallet-facts.ts";
import {
  constructQuickIntelScanRequest,
  QUICKINTEL_SCAN_ADAPTER_ID,
  QUICKINTEL_SCAN_CAPABILITY_ID,
  QUICKINTEL_SCAN_PROVIDER_AGENT_ID,
  QUICKINTEL_SCAN_PROVIDER_KEY,
  QUICKINTEL_SCAN_REGISTRATION_NETWORK,
  QUICKINTEL_SCAN_TASK_TYPE,
  QUICKINTEL_SCAN_TASK_VERSION,
  validateQuickIntelScanInput,
  type ConstructedQuickIntelScanRequest,
  type QuickIntelScanInput,
} from "../adapters/quickintel-token-scan.ts";
import {
  constructSys84TradeSignalRequest,
  SYS84_SIGNAL_ADAPTER_ID,
  SYS84_SIGNAL_CAPABILITY_ID,
  SYS84_SIGNAL_PROVIDER_AGENT_ID,
  SYS84_SIGNAL_PROVIDER_KEY,
  SYS84_SIGNAL_REGISTRATION_NETWORK,
  SYS84_SIGNAL_TASK_TYPE,
  SYS84_SIGNAL_TASK_VERSION,
  validateSys84TradeSignalInput,
  type ConstructedSys84TradeSignalRequest,
  type Sys84TradeSignalInput,
} from "../adapters/sys84-trade-signal.ts";
import {
  constructAgentKoinNotarizeRequest,
  AGENTKOIN_NOTARIZE_ADAPTER_ID,
  AGENTKOIN_NOTARIZE_CAPABILITY_ID,
  AGENTKOIN_NOTARIZE_PROVIDER_AGENT_ID,
  AGENTKOIN_NOTARIZE_PROVIDER_KEY,
  AGENTKOIN_NOTARIZE_REGISTRATION_NETWORK,
  AGENTKOIN_NOTARIZE_TASK_TYPE,
  AGENTKOIN_NOTARIZE_TASK_VERSION,
  validateAgentKoinNotarizeInput,
  type AgentKoinNotarizeInput,
  type ConstructedAgentKoinNotarizeRequest,
} from "../adapters/agentkoin-notarize.ts";
import { createHireJob } from "../jobs/create-job.ts";
import type { HireJob } from "../jobs/types.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../payment/execution-prep/experimental-permission.ts";
import { parseHttp402Challenge } from "../x402/challenge-parser.ts";
import { evaluateOfferPolicy } from "../x402/offer-policy.ts";
import {
  APPROVED_X402_SCHEME,
  approvedUsdcForNetwork,
  type ParsedPaymentRequirement,
} from "../x402/challenge-types.ts";
import {
  buildApprovalBinding,
  type ApprovalBinding,
} from "./approval-policy.ts";
import {
  coordinateCapabilityRequest,
  type CoordinatorResult,
} from "./capability-coordinator.ts";
import {
  buildQuotePreviewFromChallenge,
  buildUnavailableQuotePreview,
} from "./quote-preview.ts";
import type { NormalizedQuotePreview } from "./quote-types.ts";

export const DRAFT_HIRE_LABEL =
  "DRAFT_HIRE / NOT_AUTHORIZED / NO_SIGNING / NO_PAYMENT" as const;

export const DRAFT_HIRE_MODE =
  "DAY9_CONTINUATION / MVP_CAPABILITY_INTEGRATION / READ_ONLY_PROVIDER_PROBES / OFFLINE_VALIDATION / NO_REAL_SIGNING / NO_PRIVATE_KEYS / NO_LIVE_PAYMENT / NO_REPLAY / NO_EXCEPTION_ACTIVATION / NO_DEPLOY / NO_PUSH / NO_MERGE" as const;

export const HISTORICAL_PGA_CHALLENGE_FIXTURE =
  "tests/fixtures/d94b/pga-wallet-facts-historical-challenge.json" as const;
export const HISTORICAL_AGENT402_CHALLENGE_FIXTURE =
  "tests/fixtures/d94b/agent402-jsonvalidate-historical-challenge.json" as const;
export const HISTORICAL_QUICKINTEL_CHALLENGE_FIXTURE =
  "tests/fixtures/d172c/quickintel-scan-historical-challenge.json" as const;
export const HISTORICAL_SYS84_CHALLENGE_FIXTURE =
  "tests/fixtures/d172c/sys84-trade-signal-historical-challenge.json" as const;
export const HISTORICAL_AGENTKOIN_CHALLENGE_FIXTURE =
  "tests/fixtures/d172c/agentkoin-notarize-historical-challenge.json" as const;

export type QuoteSourceKind =
  | "historical-challenge-fixture"
  | "fresh-unpaid-observation"
  | "unavailable";

export type DraftHireProposal = {
  readonly label: typeof DRAFT_HIRE_LABEL;
  readonly mode: typeof DRAFT_HIRE_MODE;
  readonly userRequest: string;
  readonly detectedCapabilityId: string;
  readonly selectedProviderKey: string;
  readonly registeredIdentity: {
    readonly providerKey: string;
    readonly agentId: string;
    readonly registrationNetwork: string;
  };
  readonly serviceOperation: {
    readonly method: string;
    readonly endpointUrl: string;
    readonly operationId: string | null;
  };
  readonly validatedStructuredInputs: unknown;
  readonly constructedRequest:
    | ConstructedWalletFactsRequest
    | ConstructedJsonValidationRequest
    | ConstructedQuickIntelScanRequest
    | ConstructedSys84TradeSignalRequest
    | ConstructedAgentKoinNotarizeRequest;
  readonly requestDigest: string;
  readonly quoteSource: QuoteSourceKind;
  readonly quoteObservedAt: string;
  readonly quote: NormalizedQuotePreview;
  readonly selectedOffer: {
    readonly scheme: string | null;
    readonly network: string | null;
    readonly asset: string | null;
    readonly amountAtomic: string | null;
    readonly payTo: string | null;
    readonly maxTimeoutSeconds: number | null;
    readonly selectionReason: string;
  };
  readonly structuralCompatibility: boolean | null;
  readonly serviceAdapterStatus: "implemented";
  readonly hireJob: HireJob;
  readonly approvalBinding: ApprovalBinding | null;
  readonly activeApprovalCreated: false;
  readonly authorizationBlockers: readonly string[];
  readonly safety: {
    readonly liveGateOpen: false;
    readonly optionBActive: false;
    readonly paymentReady: false;
    readonly signingPerformed: false;
    readonly paymentHeaderAttached: false;
    readonly paidRequestSent: false;
  };
  readonly coordinator: CoordinatorResult;
  readonly notes: readonly string[];
};

export type DraftHireFailure = {
  readonly ok: false;
  readonly label: typeof DRAFT_HIRE_LABEL;
  readonly code: string;
  readonly message: string;
  readonly coordinator: CoordinatorResult;
  readonly activeApprovalCreated: false;
};

export type DraftHireResult =
  | ({ readonly ok: true } & DraftHireProposal)
  | DraftHireFailure;

function loadChallengeBody(repoRoot: string, relativePath: string): unknown {
  const raw = readFileSync(join(repoRoot, relativePath), "utf8");
  return JSON.parse(raw) as unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCleanExactBaseOffer(a: ParsedPaymentRequirement): boolean {
  if (a.scheme !== APPROVED_X402_SCHEME) return false;
  if (a.network !== JSON_VALIDATION_PREFERRED_PAYMENT_NETWORK) return false;
  if (a.assetTransferMethod != null && a.assetTransferMethod !== "eip3009") {
    return false;
  }
  // Reject GatewayWalletBatched / verifyingContract variants.
  if (a.extraKeys.includes("verifyingContract")) return false;
  const expected = approvedUsdcForNetwork(a.network);
  if (!expected) return false;
  return a.asset.toLowerCase() === expected.toLowerCase();
}

/**
 * Among multi-accept offers, pin Base Mainnet exact + approved USDC.
 * Never select PoW / upto / alternate networks for hire prep.
 */
export function selectPreferredExactOffer(
  accepts: readonly ParsedPaymentRequirement[],
  preferredNetwork: string = JSON_VALIDATION_PREFERRED_PAYMENT_NETWORK,
): {
  readonly offer: ParsedPaymentRequirement | null;
  readonly index: number;
  readonly reason: string;
} {
  const index = accepts.findIndex((a) => {
    if (preferredNetwork === JSON_VALIDATION_PREFERRED_PAYMENT_NETWORK) {
      return isCleanExactBaseOffer(a);
    }
    return (
      a.scheme === APPROVED_X402_SCHEME &&
      a.network === preferredNetwork &&
      !a.extraKeys.includes("verifyingContract")
    );
  });
  if (index >= 0) {
    return {
      offer: accepts[index]!,
      index,
      reason: `Pinned exact ${preferredNetwork} approved USDC offer at accepts[${index}]; ignored ${accepts.length - 1} alternate accepts`,
    };
  }
  return {
    offer: null,
    index: -1,
    reason: `No exact ${preferredNetwork} offer found among ${accepts.length} accepts`,
  };
}

function rawAcceptAt(body: unknown, index: number): unknown | null {
  if (!isPlainObject(body)) return null;
  const accepts = body.accepts;
  if (!Array.isArray(accepts) || index < 0 || index >= accepts.length) return null;
  return accepts[index] ?? null;
}

function challengeToQuoteInput(args: {
  readonly hireJobId: string;
  readonly capabilityId: string;
  readonly providerKey: string;
  readonly method: string;
  readonly endpointUrl: string;
  readonly capturedAt: string;
  readonly body: unknown;
}): Parameters<typeof buildQuotePreviewFromChallenge>[0] {
  return {
    hireJobId: args.hireJobId,
    capabilityId: args.capabilityId,
    providerKey: args.providerKey,
    method: args.method,
    endpointUrl: args.endpointUrl,
    capturedAt: args.capturedAt,
    fixtureKind: "captured",
    httpStatus: 402,
    headers: {
      "content-type": "application/json",
    },
    body: args.body,
  };
}

function labelHistoricalQuote(
  quote: NormalizedQuotePreview,
  quoteSource: QuoteSourceKind,
  extraNotes: readonly string[] = [],
): NormalizedQuotePreview {
  if (quoteSource === "historical-challenge-fixture") {
    return {
      ...quote,
      notes: [
        ...quote.notes,
        "QUOTE_SOURCE=historical-challenge-fixture — not a fresh live quote",
        ...extraNotes,
      ],
      warnings: [
        ...quote.warnings,
        "historical quote fallback — do not present as fresh unpaid observation",
      ],
    };
  }
  if (quoteSource === "fresh-unpaid-observation") {
    return {
      ...quote,
      notes: [
        ...quote.notes,
        "QUOTE_SOURCE=fresh-unpaid-observation",
        ...extraNotes,
      ],
    };
  }
  return quote;
}

export type PrepareDraftHireOptions = {
  readonly repoRoot?: string;
  readonly capturedAt?: string;
  /** Override challenge body (tests). */
  readonly challengeBody?: unknown;
  readonly quoteSource?: QuoteSourceKind;
};

export function prepareWalletFactsDraftHire(
  args: {
    readonly userRequest: string;
    readonly input: WalletFactsInput;
  } & PrepareDraftHireOptions,
): DraftHireResult {
  const repoRoot = args.repoRoot ?? process.cwd();
  const capturedAt = args.capturedAt ?? "2026-11-27T08:38:04.000Z";
  const coordinator = coordinateCapabilityRequest(
    {
      text: args.userRequest,
      structuredInputs: {
        address: args.input.address,
        network: args.input.network ?? "eip155:8453",
      },
    },
    { repoRoot },
  );

  const validated = validateWalletFactsInput(args.input);
  if (!validated.ok) {
    return {
      ok: false,
      label: DRAFT_HIRE_LABEL,
      code: validated.code,
      message: validated.message,
      coordinator,
      activeApprovalCreated: false,
    };
  }

  const constructed = constructWalletFactsRequest(validated.value);
  const hireJob = createHireJob({
    hireJobId: `hirejob:draft:wallet-facts:${constructed.requestDigest.slice(0, 12)}`,
    capabilityId: WALLET_FACTS_CAPABILITY_ID,
    adapterId: WALLET_FACTS_ADAPTER_ID,
    taskType: WALLET_FACTS_TASK_TYPE,
    taskVersion: WALLET_FACTS_TASK_VERSION,
    rawInput: validated.value,
    createdAt: capturedAt,
  });

  const quoteSource: QuoteSourceKind =
    args.quoteSource ?? "historical-challenge-fixture";
  const body =
    args.challengeBody ??
    loadChallengeBody(repoRoot, HISTORICAL_PGA_CHALLENGE_FIXTURE);

  const parseResult = parseHttp402Challenge({
    fixtureKind: "captured",
    httpStatus: 402,
    headers: { "content-type": "application/json" },
    body,
  });
  if (parseResult.ok) {
    evaluateOfferPolicy(parseResult, { paymentApprovalGranted: false });
  }
  const selected = parseResult.ok
    ? selectPreferredExactOffer(parseResult.challenge.accepts, "eip155:8453")
    : { offer: null, index: -1, reason: "challenge parse failed" };

  const quote = buildQuotePreviewFromChallenge(
    challengeToQuoteInput({
      hireJobId: hireJob.hireJobId,
      capabilityId: WALLET_FACTS_CAPABILITY_ID,
      providerKey: WALLET_FACTS_PROVIDER_KEY,
      method: constructed.method,
      endpointUrl: constructed.endpointUrl,
      capturedAt,
      body,
    }),
  );
  const labeledQuote = labelHistoricalQuote(quote, quoteSource, [selected.reason]);

  const optionB = createInactiveJamboExperimentalPermission();
  const binding = buildApprovalBinding({
    hireJobId: hireJob.hireJobId,
    capabilityId: WALLET_FACTS_CAPABILITY_ID,
    providerKey: WALLET_FACTS_PROVIDER_KEY,
    rawInput: validated.value,
    quote: labeledQuote,
  });

  return {
    ok: true,
    label: DRAFT_HIRE_LABEL,
    mode: DRAFT_HIRE_MODE,
    userRequest: args.userRequest,
    detectedCapabilityId: WALLET_FACTS_CAPABILITY_ID,
    selectedProviderKey: WALLET_FACTS_PROVIDER_KEY,
    registeredIdentity: {
      providerKey: WALLET_FACTS_PROVIDER_KEY,
      agentId: "97015",
      registrationNetwork: "eip155:8453",
    },
    serviceOperation: {
      method: constructed.method,
      endpointUrl: constructed.endpointUrl,
      operationId: constructed.operationId,
    },
    validatedStructuredInputs: validated.value,
    constructedRequest: constructed,
    requestDigest: constructed.requestDigest,
    quoteSource,
    quoteObservedAt: capturedAt,
    quote: labeledQuote,
    selectedOffer: {
      scheme: selected.offer?.scheme ?? labeledQuote.scheme,
      network: selected.offer?.network ?? labeledQuote.network,
      asset: selected.offer?.asset ?? labeledQuote.asset,
      amountAtomic: selected.offer?.amount ?? labeledQuote.amount.atomicAmount,
      payTo: selected.offer?.payTo ?? labeledQuote.recipient,
      maxTimeoutSeconds:
        selected.offer?.maxTimeoutSeconds ??
        labeledQuote.freshness.maxTimeoutSeconds,
      selectionReason: selected.reason,
    },
    structuralCompatibility: labeledQuote.structurallyCompatible,
    serviceAdapterStatus: "implemented",
    hireJob,
    approvalBinding: binding,
    activeApprovalCreated: false,
    authorizationBlockers: [
      "live_execution_gate_closed",
      "option_b_inactive",
      "paymentReady_false",
      "mainnet_payment_unauthorized",
      "human_authorization_required",
      "no_active_approval_session",
      `gate_reason=${CLOSED_LIVE_EXECUTION_GATE.reason}`,
      `optionB_active=${optionB.active}`,
    ],
    safety: {
      liveGateOpen: false,
      optionBActive: false,
      paymentReady: false,
      signingPerformed: false,
      paymentHeaderAttached: false,
      paidRequestSent: false,
    },
    coordinator,
    notes: [
      DRAFT_HIRE_LABEL,
      "PGA wallet-facts@1.0 draft hire — unpaid quotation only",
      `quoteSource=${quoteSource}`,
    ],
  };
}

export function prepareJsonValidationDraftHire(
  args: {
    readonly userRequest: string;
    readonly input: JsonValidationInput;
  } & PrepareDraftHireOptions,
): DraftHireResult {
  const repoRoot = args.repoRoot ?? process.cwd();
  const capturedAt = args.capturedAt ?? "2026-11-27T08:38:06.000Z";
  const coordinator = coordinateCapabilityRequest(
    {
      text: args.userRequest,
      structuredInputs: {
        data: args.input.data,
        schema: args.input.schema,
      },
    },
    { repoRoot },
  );

  const validated = validateJsonValidationInput(args.input);
  if (!validated.ok) {
    return {
      ok: false,
      label: DRAFT_HIRE_LABEL,
      code: validated.code,
      message: validated.message,
      coordinator,
      activeApprovalCreated: false,
    };
  }

  const constructed = constructJsonValidationRequest(validated.value);
  const hireJob = createHireJob({
    hireJobId: `hirejob:draft:json-validation:${constructed.requestDigest.slice(0, 12)}`,
    capabilityId: JSON_VALIDATION_CAPABILITY_ID,
    adapterId: JSON_VALIDATION_ADAPTER_ID,
    taskType: JSON_VALIDATION_TASK_TYPE,
    taskVersion: JSON_VALIDATION_TASK_VERSION,
    rawInput: validated.value,
    createdAt: capturedAt,
  });

  const quoteSource: QuoteSourceKind =
    args.quoteSource ?? "historical-challenge-fixture";
  const body =
    args.challengeBody ??
    loadChallengeBody(repoRoot, HISTORICAL_AGENT402_CHALLENGE_FIXTURE);

  const parseResult = parseHttp402Challenge({
    fixtureKind: "captured",
    httpStatus: 402,
    headers: { "content-type": "application/json" },
    body,
  });
  if (parseResult.ok) {
    evaluateOfferPolicy(parseResult, { paymentApprovalGranted: false });
  }
  const selected = parseResult.ok
    ? selectPreferredExactOffer(parseResult.challenge.accepts)
    : { offer: null, index: -1, reason: "challenge parse failed" };

  const pinnedRaw = selected.index >= 0 ? rawAcceptAt(body, selected.index) : null;
  const quoteBody =
    pinnedRaw && isPlainObject(body)
      ? { ...body, accepts: [pinnedRaw] }
      : body;

  const quote = buildQuotePreviewFromChallenge(
    challengeToQuoteInput({
      hireJobId: hireJob.hireJobId,
      capabilityId: JSON_VALIDATION_CAPABILITY_ID,
      providerKey: JSON_VALIDATION_PROVIDER_KEY,
      method: constructed.method,
      endpointUrl: constructed.endpointUrl,
      capturedAt,
      body: quoteBody,
    }),
  );

  const labeledQuote = labelHistoricalQuote(quote, quoteSource, [
    selected.reason,
    "Agent402 advertised multiple accepts; Base Mainnet exact USDC pinned",
  ]);

  if (
    labeledQuote.network &&
    labeledQuote.network !== JSON_VALIDATION_PREFERRED_PAYMENT_NETWORK
  ) {
    return {
      ok: false,
      label: DRAFT_HIRE_LABEL,
      code: "unintendedOfferSelection",
      message: `Refusing draft hire: selected network ${labeledQuote.network} ≠ ${JSON_VALIDATION_PREFERRED_PAYMENT_NETWORK}`,
      coordinator,
      activeApprovalCreated: false,
    };
  }
  if (labeledQuote.scheme && labeledQuote.scheme !== APPROVED_X402_SCHEME) {
    return {
      ok: false,
      label: DRAFT_HIRE_LABEL,
      code: "unintendedSchemeSelection",
      message: `Refusing draft hire: selected scheme ${labeledQuote.scheme} ≠ ${APPROVED_X402_SCHEME}`,
      coordinator,
      activeApprovalCreated: false,
    };
  }

  const optionB = createInactiveJamboExperimentalPermission();
  const binding = buildApprovalBinding({
    hireJobId: hireJob.hireJobId,
    capabilityId: JSON_VALIDATION_CAPABILITY_ID,
    providerKey: JSON_VALIDATION_PROVIDER_KEY,
    rawInput: validated.value,
    quote: labeledQuote,
  });

  return {
    ok: true,
    label: DRAFT_HIRE_LABEL,
    mode: DRAFT_HIRE_MODE,
    userRequest: args.userRequest,
    detectedCapabilityId: JSON_VALIDATION_CAPABILITY_ID,
    selectedProviderKey: JSON_VALIDATION_PROVIDER_KEY,
    registeredIdentity: {
      providerKey: JSON_VALIDATION_PROVIDER_KEY,
      agentId: "94639",
      registrationNetwork: "eip155:8453",
    },
    serviceOperation: {
      method: constructed.method,
      endpointUrl: constructed.endpointUrl,
      operationId: null,
    },
    validatedStructuredInputs: validated.value,
    constructedRequest: constructed,
    requestDigest: constructed.requestDigest,
    quoteSource,
    quoteObservedAt: capturedAt,
    quote: labeledQuote,
    selectedOffer: {
      scheme: selected.offer?.scheme ?? labeledQuote.scheme,
      network: selected.offer?.network ?? labeledQuote.network,
      asset: selected.offer?.asset ?? labeledQuote.asset,
      amountAtomic: selected.offer?.amount ?? labeledQuote.amount.atomicAmount,
      payTo: selected.offer?.payTo ?? labeledQuote.recipient,
      maxTimeoutSeconds:
        selected.offer?.maxTimeoutSeconds ??
        labeledQuote.freshness.maxTimeoutSeconds,
      selectionReason: selected.reason,
    },
    structuralCompatibility: labeledQuote.structurallyCompatible,
    serviceAdapterStatus: "implemented",
    hireJob,
    approvalBinding: binding,
    activeApprovalCreated: false,
    authorizationBlockers: [
      "live_execution_gate_closed",
      "option_b_inactive",
      "paymentReady_false",
      "mainnet_payment_unauthorized",
      "human_authorization_required",
      "no_active_approval_session",
      `gate_reason=${CLOSED_LIVE_EXECUTION_GATE.reason}`,
      `optionB_active=${optionB.active}`,
    ],
    safety: {
      liveGateOpen: false,
      optionBActive: false,
      paymentReady: false,
      signingPerformed: false,
      paymentHeaderAttached: false,
      paidRequestSent: false,
    },
    coordinator,
    notes: [
      DRAFT_HIRE_LABEL,
      "Agent402 json-validation@1.0 draft hire — unpaid quotation only",
      `quoteSource=${quoteSource}`,
    ],
  };
}

function prepareExactOfflineDraftHire(args: {
  readonly userRequest: string;
  readonly coordinator: CoordinatorResult;
  readonly validatedInput: unknown;
  readonly constructed: DraftHireProposal["constructedRequest"];
  readonly capabilityId: string;
  readonly adapterId: string;
  readonly taskType: string;
  readonly taskVersion: string;
  readonly providerKey: string;
  readonly agentId: string;
  readonly registrationNetwork: string;
  readonly preferredPaymentNetwork: string;
  readonly challengeFixture: string;
  readonly repoRoot: string;
  readonly capturedAt: string;
  readonly quoteSource: QuoteSourceKind;
  readonly challengeBody?: unknown;
  readonly serviceNotes: readonly string[];
  readonly authorizationExtraBlockers?: readonly string[];
}): DraftHireResult {
  const hireJob = createHireJob({
    hireJobId: `hirejob:draft:${args.taskType}:${args.constructed.requestDigest.slice(0, 12)}`,
    capabilityId: args.capabilityId,
    adapterId: args.adapterId,
    taskType: args.taskType,
    taskVersion: args.taskVersion,
    rawInput: args.validatedInput,
    createdAt: args.capturedAt,
  });

  const body =
    args.challengeBody ??
    loadChallengeBody(args.repoRoot, args.challengeFixture);

  const parseResult = parseHttp402Challenge({
    fixtureKind: "captured",
    httpStatus: 402,
    headers: { "content-type": "application/json" },
    body,
  });
  if (parseResult.ok) {
    evaluateOfferPolicy(parseResult, { paymentApprovalGranted: false });
  }
  const selected = parseResult.ok
    ? selectPreferredExactOffer(
        parseResult.challenge.accepts,
        args.preferredPaymentNetwork,
      )
    : { offer: null, index: -1, reason: "challenge parse failed" };

  const quote = buildQuotePreviewFromChallenge(
    challengeToQuoteInput({
      hireJobId: hireJob.hireJobId,
      capabilityId: args.capabilityId,
      providerKey: args.providerKey,
      method: args.constructed.method,
      endpointUrl: args.constructed.endpointUrl,
      capturedAt: args.capturedAt,
      body,
    }),
  );
  const labeledQuote = labelHistoricalQuote(quote, args.quoteSource, [
    selected.reason,
    ...args.serviceNotes,
  ]);

  const optionB = createInactiveJamboExperimentalPermission();
  const binding = buildApprovalBinding({
    hireJobId: hireJob.hireJobId,
    capabilityId: args.capabilityId,
    providerKey: args.providerKey,
    rawInput: args.validatedInput,
    quote: labeledQuote,
  });

  const mainnetUnauthorized =
    args.preferredPaymentNetwork === "eip155:8453"
      ? (["mainnet_payment_unauthorized"] as const)
      : ([] as const);

  return {
    ok: true,
    label: DRAFT_HIRE_LABEL,
    mode: DRAFT_HIRE_MODE,
    userRequest: args.userRequest,
    detectedCapabilityId: args.capabilityId,
    selectedProviderKey: args.providerKey,
    registeredIdentity: {
      providerKey: args.providerKey,
      agentId: args.agentId,
      registrationNetwork: args.registrationNetwork,
    },
    serviceOperation: {
      method: args.constructed.method,
      endpointUrl: args.constructed.endpointUrl,
      operationId:
        "operationId" in args.constructed
          ? (args.constructed.operationId as string | null)
          : null,
    },
    validatedStructuredInputs: args.validatedInput,
    constructedRequest: args.constructed,
    requestDigest: args.constructed.requestDigest,
    quoteSource: args.quoteSource,
    quoteObservedAt: args.capturedAt,
    quote: labeledQuote,
    selectedOffer: {
      scheme: selected.offer?.scheme ?? labeledQuote.scheme,
      network: selected.offer?.network ?? labeledQuote.network,
      asset: selected.offer?.asset ?? labeledQuote.asset,
      amountAtomic: selected.offer?.amount ?? labeledQuote.amount.atomicAmount,
      payTo: selected.offer?.payTo ?? labeledQuote.recipient,
      maxTimeoutSeconds:
        selected.offer?.maxTimeoutSeconds ??
        labeledQuote.freshness.maxTimeoutSeconds,
      selectionReason: selected.reason,
    },
    structuralCompatibility: labeledQuote.structurallyCompatible,
    serviceAdapterStatus: "implemented",
    hireJob,
    approvalBinding: binding,
    activeApprovalCreated: false,
    authorizationBlockers: [
      "live_execution_gate_closed",
      "option_b_inactive",
      "paymentReady_false",
      ...mainnetUnauthorized,
      "human_authorization_required",
      "no_active_approval_session",
      ...(args.authorizationExtraBlockers ?? []),
      `gate_reason=${CLOSED_LIVE_EXECUTION_GATE.reason}`,
      `optionB_active=${optionB.active}`,
    ],
    safety: {
      liveGateOpen: false,
      optionBActive: false,
      paymentReady: false,
      signingPerformed: false,
      paymentHeaderAttached: false,
      paidRequestSent: false,
    },
    coordinator: args.coordinator,
    notes: [DRAFT_HIRE_LABEL, ...args.serviceNotes, `quoteSource=${args.quoteSource}`],
  };
}

export function prepareQuickIntelScanDraftHire(
  args: {
    readonly userRequest: string;
    readonly input: QuickIntelScanInput;
  } & PrepareDraftHireOptions,
): DraftHireResult {
  const repoRoot = args.repoRoot ?? process.cwd();
  const capturedAt = args.capturedAt ?? "2026-12-11T09:04:49.436Z";
  const coordinator = coordinateCapabilityRequest(
    {
      text: args.userRequest,
      structuredInputs: {
        address: args.input.address,
        chain: args.input.chain,
      },
    },
    { repoRoot },
  );
  const validated = validateQuickIntelScanInput(args.input);
  if (!validated.ok) {
    return {
      ok: false,
      label: DRAFT_HIRE_LABEL,
      code: validated.code,
      message: validated.message,
      coordinator,
      activeApprovalCreated: false,
    };
  }
  const constructed = constructQuickIntelScanRequest(validated.value);
  return prepareExactOfflineDraftHire({
    userRequest: args.userRequest,
    coordinator,
    validatedInput: validated.value,
    constructed,
    capabilityId: QUICKINTEL_SCAN_CAPABILITY_ID,
    adapterId: QUICKINTEL_SCAN_ADAPTER_ID,
    taskType: QUICKINTEL_SCAN_TASK_TYPE,
    taskVersion: QUICKINTEL_SCAN_TASK_VERSION,
    providerKey: QUICKINTEL_SCAN_PROVIDER_KEY,
    agentId: QUICKINTEL_SCAN_PROVIDER_AGENT_ID,
    registrationNetwork: QUICKINTEL_SCAN_REGISTRATION_NETWORK,
    preferredPaymentNetwork: "eip155:8453",
    challengeFixture: HISTORICAL_QUICKINTEL_CHALLENGE_FIXTURE,
    repoRoot,
    capturedAt,
    quoteSource: args.quoteSource ?? "historical-challenge-fixture",
    challengeBody: args.challengeBody,
    serviceNotes: [
      "Quick Intel token-security-scan@1.0 draft hire — unpaid quotation only",
      "Findings are not a safety guarantee",
    ],
  });
}

export function prepareSys84TradeSignalDraftHire(
  args: {
    readonly userRequest: string;
    readonly input: Sys84TradeSignalInput;
  } & PrepareDraftHireOptions,
): DraftHireResult {
  const repoRoot = args.repoRoot ?? process.cwd();
  const capturedAt = args.capturedAt ?? "2026-12-11T09:04:49.436Z";
  const coordinator = coordinateCapabilityRequest(
    {
      text: args.userRequest,
      structuredInputs: {
        symbol: args.input.symbol,
        chain: args.input.chain,
      },
    },
    { repoRoot },
  );
  const validated = validateSys84TradeSignalInput(args.input);
  if (!validated.ok) {
    return {
      ok: false,
      label: DRAFT_HIRE_LABEL,
      code: validated.code,
      message: validated.message,
      coordinator,
      activeApprovalCreated: false,
    };
  }
  const constructed = constructSys84TradeSignalRequest(validated.value);
  return prepareExactOfflineDraftHire({
    userRequest: args.userRequest,
    coordinator,
    validatedInput: validated.value,
    constructed,
    capabilityId: SYS84_SIGNAL_CAPABILITY_ID,
    adapterId: SYS84_SIGNAL_ADAPTER_ID,
    taskType: SYS84_SIGNAL_TASK_TYPE,
    taskVersion: SYS84_SIGNAL_TASK_VERSION,
    providerKey: SYS84_SIGNAL_PROVIDER_KEY,
    agentId: SYS84_SIGNAL_PROVIDER_AGENT_ID,
    registrationNetwork: SYS84_SIGNAL_REGISTRATION_NETWORK,
    preferredPaymentNetwork: "eip155:8453",
    challengeFixture: HISTORICAL_SYS84_CHALLENGE_FIXTURE,
    repoRoot,
    capturedAt,
    quoteSource: args.quoteSource ?? "historical-challenge-fixture",
    challengeBody: args.challengeBody,
    serviceNotes: [
      "SYS84 trade-signal@1.0 draft hire — unpaid quotation only",
      "Signal only — AgentHire does not trade",
    ],
  });
}

export function prepareAgentKoinNotarizeDraftHire(
  args: {
    readonly userRequest: string;
    readonly input: AgentKoinNotarizeInput;
  } & PrepareDraftHireOptions,
): DraftHireResult {
  const repoRoot = args.repoRoot ?? process.cwd();
  const capturedAt = args.capturedAt ?? "2026-11-27T07:16:31.424613+00:00";
  const coordinator = coordinateCapabilityRequest(
    {
      text: args.userRequest,
      structuredInputs: {
        sha256: args.input.sha256,
        ...(args.input.note !== undefined ? { note: args.input.note } : {}),
      },
    },
    { repoRoot },
  );
  const validated = validateAgentKoinNotarizeInput(args.input);
  if (!validated.ok) {
    return {
      ok: false,
      label: DRAFT_HIRE_LABEL,
      code: validated.code,
      message: validated.message,
      coordinator,
      activeApprovalCreated: false,
    };
  }
  const constructed = constructAgentKoinNotarizeRequest(validated.value);
  return prepareExactOfflineDraftHire({
    userRequest: args.userRequest,
    coordinator,
    validatedInput: validated.value,
    constructed,
    capabilityId: AGENTKOIN_NOTARIZE_CAPABILITY_ID,
    adapterId: AGENTKOIN_NOTARIZE_ADAPTER_ID,
    taskType: AGENTKOIN_NOTARIZE_TASK_TYPE,
    taskVersion: AGENTKOIN_NOTARIZE_TASK_VERSION,
    providerKey: AGENTKOIN_NOTARIZE_PROVIDER_KEY,
    agentId: AGENTKOIN_NOTARIZE_PROVIDER_AGENT_ID,
    registrationNetwork: AGENTKOIN_NOTARIZE_REGISTRATION_NETWORK,
    preferredPaymentNetwork: "eip155:84532",
    challengeFixture: HISTORICAL_AGENTKOIN_CHALLENGE_FIXTURE,
    repoRoot,
    capturedAt,
    quoteSource: args.quoteSource ?? "historical-challenge-fixture",
    challengeBody: args.challengeBody,
    serviceNotes: [
      "AgentKoin notarize@1.0 draft hire — unpaid quotation only",
      "Acknowledgement ≠ verified notarization; escrow side effects on paid path",
      "Autonomous payment deferred for this service",
    ],
    authorizationExtraBlockers: ["autonomous_deferred_for_service"],
  });
}

export function prepareUnavailableDraftForUnintegrated(
  coordinator: CoordinatorResult,
): DraftHireFailure {
  return {
    ok: false,
    label: DRAFT_HIRE_LABEL,
    code: "adapter_not_implemented",
    message:
      "Advertised capability is discoverable but no service adapter is implemented — no fabricated request",
    coordinator,
    activeApprovalCreated: false,
  };
}

export function unavailableQuoteForProvider(args: {
  readonly hireJobId: string;
  readonly capabilityId: string;
  readonly providerKey: string;
  readonly method: string | null;
  readonly endpointUrl: string | null;
  readonly capturedAt: string;
  readonly reason: string;
}): NormalizedQuotePreview {
  return buildUnavailableQuotePreview(args);
}

export function requestDigestSha256(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
