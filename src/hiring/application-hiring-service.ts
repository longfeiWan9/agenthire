/**
 * D10.3 — Thin application hiring service.
 *
 * startApplicationHire(request, dependencies) composes:
 *   coordinator results, DraftHireProposal, Jambo prep, historical evidence,
 *   operator handoff — into ApplicationHireView.
 *
 * Reuses existing drafts (no duplicate prep). PGA + Agent402 views.
 * Mainnet not payment-executable. Offline DI / transports only.
 *
 * OFFLINE_ONLY / NO_LLM_API_CALL / NO_PROVIDER_IO / NO_SIGNING / NO_PAYMENT
 */

import { createHash, randomUUID } from "node:crypto";
import {
  coordinateCapabilityRequest,
  type CoordinatorResult,
} from "./capability-coordinator.ts";
import {
  prepareAgentKoinNotarizeDraftHire,
  prepareJsonValidationDraftHire,
  prepareQuickIntelScanDraftHire,
  prepareSys84TradeSignalDraftHire,
  prepareWalletFactsDraftHire,
  type DraftHireResult,
} from "./draft-hire-proposal.ts";
import {
  deriveApplicationHirePhase,
  type LifecycleFacts,
} from "./application-hire-lifecycle.ts";
import {
  looksLikeJamboFreshHirePrep,
  prepareJamboFreshHireRequest,
  type JamboFreshHirePrepResult,
} from "./jambo-hire-prep.ts";
import { buildOperatorExecutionHandoff } from "./operator-execution-handoff.ts";
import type {
  ApplicationEvidenceView,
  ApplicationHireDependencies,
  ApplicationHireRequest,
  ApplicationHireView,
  ApplicationPathKind,
  ApplicationReadinessView,
} from "./application-hire-types.ts";
import {
  APPLICATION_HIRE_MODE,
  APPLICATION_HIRE_SCHEMA_VERSION,
} from "./application-hire-types.ts";
import {
  getSuccessfulJamboHire,
  loadHistoricalExecutionEvidence,
  type HistoricalExecutionAttempt,
} from "../marketplace/historical-execution.ts";
import type { JsonValidationInput } from "../adapters/agent402-json-validation.ts";
import type { WalletFactsInput } from "../adapters/pga-wallet-facts.ts";
import type { QuickIntelScanInput } from "../adapters/quickintel-token-scan.ts";
import type { Sys84TradeSignalInput } from "../adapters/sys84-trade-signal.ts";
import type { AgentKoinNotarizeInput } from "../adapters/agentkoin-notarize.ts";
import type { LlmCoordinatorResult } from "./llm/types.ts";

const SAFETY = {
  liveGateOpen: false,
  optionBActive: false,
  paymentReady: false,
  signingPerformed: false,
  providerIoPerformed: false,
  openAiApiCalled: false,
  activeApprovalCreated: false,
} as const;

function applicationHireId(seed: string): string {
  return `apphire:${createHash("sha256").update(seed).digest("hex").slice(0, 16)}`;
}

/**
 * Fingerprint structured inputs so successive hires with the same chat
 * text but different JSON bodies get distinct applicationHireIds.
 */
function structuredInputsFingerprint(
  request: ApplicationHireRequest,
  draftHire: DraftHireResult | null,
): string {
  const structured =
    request.structuredInputs ??
    request.injectedLlmResult?.coordinator.suppliedStructuredInputs ??
    null;
  const draftDigest =
    draftHire?.ok === true ? (draftHire.requestDigest ?? null) : null;
  return createHash("sha256")
    .update(
      JSON.stringify({
        structured,
        draftDigest,
      }),
      "utf8",
    )
    .digest("hex")
    .slice(0, 16);
}

function resolveCoordinator(
  request: ApplicationHireRequest,
  repoRoot: string,
): {
  coordinator: CoordinatorResult;
  llm: LlmCoordinatorResult | null;
} {
  if (request.injectedLlmResult) {
    return {
      coordinator: request.injectedLlmResult.coordinator,
      llm: {
        ...request.injectedLlmResult,
        safety: {
          ...request.injectedLlmResult.safety,
          openAiApiCalled: false,
          providerIoPerformed: false,
        },
      },
    };
  }
  if (request.injectedCoordinator) {
    return { coordinator: request.injectedCoordinator, llm: null };
  }
  return {
    coordinator: coordinateCapabilityRequest(
      {
        text: request.text,
        structuredInputs: request.structuredInputs,
      },
      { repoRoot },
    ),
    llm: null,
  };
}

function classifyPath(
  request: ApplicationHireRequest,
  coordinator: CoordinatorResult,
): ApplicationPathKind {
  if (coordinator.detectedIntent === "historical-verified-hire-inspect") {
    return "jambo-historical-inspect";
  }
  if (
    request.requestJamboFreshHirePrep ||
    coordinator.detectedIntent === "protocol-demo" ||
    looksLikeJamboFreshHirePrep(request.text)
  ) {
    return "jambo-fresh-hire-prep";
  }
  if (coordinator.detectedIntent === "address-format-check") {
    // Local free validation — never a chargeable hire path.
    return "incomplete";
  }
  if (coordinator.requestState === "incomplete") return "incomplete";
  if (
    coordinator.requestState === "unsupported" ||
    coordinator.requestState === "unintegrated" ||
    coordinator.requestState === "ambiguous"
  ) {
    return "unsupported";
  }
  if (coordinator.detectedIntent === "wallet-facts") return "pga-draft";
  if (coordinator.detectedIntent === "json-validation") return "agent402-draft";
  if (coordinator.detectedIntent === "smart-contract-security") {
    return "quickintel-draft";
  }
  if (coordinator.detectedIntent === "market-intelligence") return "sys84-draft";
  if (coordinator.detectedIntent === "notarization-escrow") {
    return "agentkoin-draft";
  }
  return "unsupported";
}

function maybePrepareDraft(
  pathKind: ApplicationPathKind,
  request: ApplicationHireRequest,
  coordinator: CoordinatorResult,
  repoRoot: string,
  capturedAt: string | undefined,
): DraftHireResult | null {
  if (request.injectedDraftHire) return request.injectedDraftHire;
  if (request.injectedLlmResult?.draftHire) {
    return request.injectedLlmResult.draftHire;
  }

  if (pathKind === "pga-draft" && coordinator.requestState === "ready") {
    const address = coordinator.suppliedStructuredInputs?.address;
    if (typeof address !== "string") return null;
    return prepareWalletFactsDraftHire({
      userRequest: request.text,
      input: {
        address: address as WalletFactsInput["address"],
        network: "eip155:8453",
      },
      repoRoot,
      capturedAt,
    });
  }

  if (pathKind === "agent402-draft" && coordinator.requestState === "ready") {
    const data = coordinator.suppliedStructuredInputs?.data;
    const schema = coordinator.suppliedStructuredInputs?.schema;
    if (data === undefined || schema === undefined) return null;
    return prepareJsonValidationDraftHire({
      userRequest: request.text,
      input: {
        data,
        schema: schema as JsonValidationInput["schema"],
      },
      repoRoot,
      capturedAt,
    });
  }

  if (pathKind === "quickintel-draft" && coordinator.requestState === "ready") {
    const address = coordinator.suppliedStructuredInputs?.address;
    const chain = coordinator.suppliedStructuredInputs?.chain;
    if (typeof address !== "string" || typeof chain !== "string") return null;
    return prepareQuickIntelScanDraftHire({
      userRequest: request.text,
      input: {
        address: address as QuickIntelScanInput["address"],
        chain,
      },
      repoRoot,
      capturedAt,
    });
  }

  if (pathKind === "sys84-draft" && coordinator.requestState === "ready") {
    const symbol = coordinator.suppliedStructuredInputs?.symbol;
    const chain = coordinator.suppliedStructuredInputs?.chain;
    if (typeof symbol !== "string" || typeof chain !== "string") return null;
    return prepareSys84TradeSignalDraftHire({
      userRequest: request.text,
      input: { symbol, chain },
      repoRoot,
      capturedAt,
    });
  }

  if (pathKind === "agentkoin-draft" && coordinator.requestState === "ready") {
    const sha256 = coordinator.suppliedStructuredInputs?.sha256;
    if (typeof sha256 !== "string") return null;
    const note = coordinator.suppliedStructuredInputs?.note;
    return prepareAgentKoinNotarizeDraftHire({
      userRequest: request.text,
      input: {
        sha256: sha256 as AgentKoinNotarizeInput["sha256"],
        ...(typeof note === "string" ? { note } : {}),
      },
      repoRoot,
      capturedAt,
    });
  }

  return null;
}

function buildEvidence(args: {
  pathKind: ApplicationPathKind;
  draftHire: DraftHireResult | null;
  historical: HistoricalExecutionAttempt | null;
  jamboPrep: JamboFreshHirePrepResult | null;
}): ApplicationEvidenceView {
  if (args.pathKind === "jambo-historical-inspect" && args.historical) {
    const settlement = args.historical.settlement as {
      txHash?: string | null;
    };
    return {
      kind: "historical-execution",
      label: args.historical.classification,
      historical: true,
      createsPaymentAuthorization: false,
      attemptRecordId: args.historical.attemptRecordId,
      classification: args.historical.classification,
      settlementTxHash: settlement.txHash ?? null,
      notes: [
        "Historical evidence via tracked fixtures",
        "Cannot attach to new/unrelated hires",
        "createsPaymentAuthorization=false",
      ],
    };
  }
  if (args.pathKind === "jambo-fresh-hire-prep" && args.jamboPrep?.ok) {
    return {
      kind: "jambo-fresh-prep",
      label: args.jamboPrep.label,
      historical: false,
      createsPaymentAuthorization: false,
      attemptRecordId: null,
      classification: null,
      settlementTxHash: null,
      notes: [
        "Fresh-hire preparation — historical settlement must not attach",
        `freshQuoteRequired=${args.jamboPrep.freshQuoteRequired}`,
      ],
    };
  }
  if (args.draftHire?.ok) {
    return {
      kind: "draft-hire",
      label: args.draftHire.label,
      historical: args.draftHire.quoteSource === "historical-challenge-fixture",
      createsPaymentAuthorization: false,
      attemptRecordId: null,
      classification: null,
      settlementTxHash: null,
      notes: [
        `quoteSource=${args.draftHire.quoteSource}`,
        "Draft hire is unpaid quotation only",
      ],
    };
  }
  return {
    kind: "none",
    label: "no-evidence",
    historical: false,
    createsPaymentAuthorization: false,
    attemptRecordId: null,
    classification: null,
    settlementTxHash: null,
    notes: [],
  };
}

function buildReadiness(args: {
  draftHire: DraftHireResult | null;
  jamboPrep: JamboFreshHirePrepResult | null;
  handoffReady: boolean;
  extraBlockers: readonly string[];
}): ApplicationReadinessView {
  const blockers = [...args.extraBlockers];
  const draftOk = args.draftHire?.ok === true;
  const jamboOk = args.jamboPrep?.ok === true;
  const jamboSuccess =
    args.jamboPrep != null && args.jamboPrep.ok ? args.jamboPrep : null;
  const freshQuoteAvailable = jamboSuccess
    ? jamboSuccess.freshQuoteAvailable
    : false;
  const freshQuoteRequired = jamboOk;

  if (draftOk || jamboOk) {
    blockers.push(
      "live_execution_gate_closed",
      "option_b_inactive",
      "paymentReady_false",
      "activeApproval_false",
    );
  }
  if (draftOk && args.draftHire?.ok) {
    blockers.push("mainnet_payment_not_executable");
  }

  return {
    paymentReady: false,
    liveGateOpen: false,
    optionBActive: false,
    activeApprovalCreated: false,
    freshQuoteAvailable,
    freshQuoteRequired,
    humanApprovalDisplayReady:
      draftOk && args.draftHire?.ok === true && args.draftHire.approvalBinding != null,
    operatorHandoffReady: args.handoffReady,
    mainnetPaymentExecutable: false,
    blockers: [...new Set(blockers)],
  };
}

function checkBudgetRejection(
  request: ApplicationHireRequest,
  draftHire: DraftHireResult | null,
  jamboPrep: JamboFreshHirePrepResult | null,
): boolean {
  if (request.maxBudgetAtomic == null) return false;
  let amount: string | null = null;
  if (draftHire?.ok) {
    amount = draftHire.selectedOffer.amountAtomic;
  } else if (jamboPrep?.ok && jamboPrep.pinnedOffer) {
    amount = jamboPrep.pinnedOffer.amountAtomic;
  } else if (jamboPrep?.ok) {
    amount = "1000"; // documented historical reference amount for offline compare
  }
  if (amount == null) return false;
  try {
    return BigInt(amount) > BigInt(request.maxBudgetAtomic);
  } catch {
    return false;
  }
}

function checkNetworkRejection(
  request: ApplicationHireRequest,
  pathKind: ApplicationPathKind,
  draftHire: DraftHireResult | null,
): boolean {
  if (!request.preferredNetwork) return false;
  if (pathKind === "jambo-fresh-hire-prep") {
    return (
      request.preferredNetwork !== "eip155:84532" &&
      request.preferredNetwork !== "base-sepolia"
    );
  }
  if (draftHire?.ok) {
    const net =
      draftHire.selectedOffer.network ??
      draftHire.registeredIdentity.registrationNetwork;
    return net !== request.preferredNetwork;
  }
  return false;
}

/**
 * Assert historical settlement cannot attach to an unrelated hire.
 */
export function assertHistoricalCannotAttachToHire(args: {
  readonly historicalProviderKey: string;
  readonly hireProviderKey: string;
  readonly historicalAttemptId: string;
}): { readonly allowed: false; readonly reason: string } {
  if (args.historicalProviderKey !== args.hireProviderKey) {
    return {
      allowed: false,
      reason: `Historical attempt ${args.historicalAttemptId} provider ${args.historicalProviderKey} ≠ hire ${args.hireProviderKey}`,
    };
  }
  return {
    allowed: false,
    reason:
      "Historical settlement never attaches to a new hire — even same provider requires fresh quote + new approval",
  };
}

/**
 * Application entry point for D10.3 / D10.4 consumption.
 */
export function startApplicationHire(
  request: ApplicationHireRequest,
  dependencies: ApplicationHireDependencies = {},
): ApplicationHireView {
  const repoRoot = dependencies.repoRoot ?? process.cwd();
  const { coordinator, llm } = resolveCoordinator(request, repoRoot);
  let pathKind = classifyPath(request, coordinator);

  let draftHire: DraftHireResult | null = null;
  let jamboPrep: JamboFreshHirePrepResult | null = null;
  let historicalAttempt: HistoricalExecutionAttempt | null = null;
  let operatorHandoff = null;

  if (pathKind === "jambo-historical-inspect") {
    const loaded = loadHistoricalExecutionEvidence(repoRoot);
    historicalAttempt = getSuccessfulJamboHire(loaded);
  } else if (pathKind === "jambo-fresh-hire-prep") {
    jamboPrep = prepareJamboFreshHireRequest({
      repoRoot,
      userRequest: request.text,
      preferredNetwork: request.preferredNetwork,
      challengeBody: dependencies.jamboChallengeBody,
      challengeFixtureRelativePath:
        dependencies.jamboChallengeFixtureRelativePath,
      includeFixtureQuote: dependencies.includeFixtureQuoteHandoff === true,
      capturedAt: dependencies.capturedAt,
    });
    if (jamboPrep.ok) {
      operatorHandoff = buildOperatorExecutionHandoff(jamboPrep);
    }
  } else if (
    pathKind === "pga-draft" ||
    pathKind === "agent402-draft" ||
    pathKind === "quickintel-draft" ||
    pathKind === "sys84-draft" ||
    pathKind === "agentkoin-draft"
  ) {
    draftHire = maybePrepareDraft(
      pathKind,
      request,
      coordinator,
      repoRoot,
      dependencies.capturedAt,
    );
  }

  // Guard: historical evidence must not attach to integrated draft paths.
  if (
    (pathKind === "agent402-draft" ||
      pathKind === "pga-draft" ||
      pathKind === "quickintel-draft" ||
      pathKind === "sys84-draft" ||
      pathKind === "agentkoin-draft") &&
    historicalAttempt
  ) {
    historicalAttempt = null;
  }

  const budgetRejected = checkBudgetRejection(request, draftHire, jamboPrep);
  const networkRejected = checkNetworkRejection(request, pathKind, draftHire);
  if (budgetRejected || networkRejected) {
    pathKind = "rejection";
  }

  const facts: LifecycleFacts = {
    pathKind,
    coordinator,
    draftHire,
    jamboFreshPrep: jamboPrep,
    historicalAttempt,
    operatorHandoff,
    budgetRejected,
    networkRejected,
  };
  const { phase, reason } = deriveApplicationHirePhase(facts);

  const evidence = buildEvidence({
    pathKind,
    draftHire,
    historical: historicalAttempt,
    jamboPrep,
  });

  const readiness = buildReadiness({
    draftHire,
    jamboPrep,
    handoffReady: operatorHandoff != null,
    extraBlockers: [
      ...(budgetRejected ? ["budget_exceeded"] : []),
      ...(networkRejected ? ["network_mismatch"] : []),
      ...coordinator.blockers,
    ],
  });

  const selectedProviderKey =
    draftHire?.ok === true
      ? draftHire.selectedProviderKey
      : jamboPrep?.ok === true
        ? jamboPrep.providerKey
        : historicalAttempt?.provider.providerKey ??
          coordinator.relevantProviders[0]?.providerKey ??
          null;

  const registrationNetwork =
    draftHire?.ok === true
      ? draftHire.registeredIdentity.registrationNetwork
      : jamboPrep?.ok === true
        ? jamboPrep.registrationNetwork
        : historicalAttempt?.provider.registrationNetwork ?? null;

  const notes: string[] = [
    APPLICATION_HIRE_MODE,
    `pathKind=${pathKind}`,
    `phase=${phase}`,
    "HireJob safety preserved — not a second payment state machine",
    "Historical inspection ≠ live hire completion",
    "Handoff ≠ authorization",
  ];
  if (llm) {
    notes.push(
      `llm.routingKind=${llm.routingKind}`,
      "Reused injected/scripted coordinator result — no OpenAI call",
    );
  }

  // Successive hires must not reuse Hire 1's durable signing/paid slots.
  // Include structured-input fingerprint + per-invocation nonce so
  // "Start Another Hire" → new prep always yields a new applicationHireId
  // even when the chat phrase / provider are unchanged.
  const hireNonce = randomUUID().slice(0, 8);
  const inputsFp = structuredInputsFingerprint(request, draftHire);

  return {
    schemaVersion: APPLICATION_HIRE_SCHEMA_VERSION,
    mode: APPLICATION_HIRE_MODE,
    applicationHireId: applicationHireId(
      `${request.text}|${pathKind}|${selectedProviderKey ?? "none"}|${inputsFp}|${hireNonce}`,
    ),
    pathKind,
    phase,
    phaseReason: reason,
    userRequest: request.text,
    detectedIntent: coordinator.detectedIntent,
    detectedCapabilityId:
      draftHire?.ok === true
        ? draftHire.detectedCapabilityId
        : jamboPrep?.ok === true
          ? jamboPrep.capabilityId
          : coordinator.detectedCapabilityId,
    selectedProviderKey,
    registrationNetwork,
    coordinator,
    llmCoordinator: llm,
    draftHire,
    jamboFreshPrep: jamboPrep,
    historicalAttempt,
    operatorHandoff,
    evidence,
    readiness,
    safety: SAFETY,
    notes,
  };
}

/**
 * JSON-serializable projection for D10.4 (strips non-JSON Map etc.).
 */
export function serializeApplicationHireView(
  view: ApplicationHireView,
): Record<string, unknown> {
  return JSON.parse(JSON.stringify(view)) as Record<string, unknown>;
}
