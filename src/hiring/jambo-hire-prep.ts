/**
 * D10.3 — Jambo documented protocol-demo fresh-hire request-preparation bridge.
 *
 * Distinct from historical inspection. Reuses:
 *   buildDraftJamboExecutionProposal, validateJamboDemoResponse,
 *   JAMBO_SEPOLIA_SMOKE_SCOPE, CLOSED_LIVE_EXECUTION_GATE.
 *
 * Unauthorized prep only. Fresh quote required. paymentReady false.
 * Not a second x402 client. No fabricated analytics endpoints.
 *
 * OFFLINE_ONLY / NO_SIGNING / NO_PAYMENT / NO_PROVIDER_IO
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CLOSED_LIVE_EXECUTION_GATE } from "../payment/execution-prep/execution-gate.ts";
import {
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  createInactiveJamboExperimentalPermission,
} from "../payment/execution-prep/experimental-permission.ts";
import {
  buildDraftJamboExecutionProposal,
  type DraftExecutionProposal,
} from "../payment/execution-prep/execution-proposal.ts";
import { validateJamboDemoResponse } from "../payment/execution-prep/jambo-response.ts";
import { pinExactEip3009Offer } from "../payment/x402-buyer/offer-pin.ts";
import type {
  PaymentRequiredEnvelope,
  PinnedPaymentOffer,
} from "../payment/x402-buyer/types.ts";

export const PROTOCOL_DEMO_TASK_TYPE = "protocol-demo" as const;
export const PROTOCOL_DEMO_TASK_VERSION = "1.0" as const;
export const PROTOCOL_DEMO_TASK_ID = "protocol-demo@1.0" as const;
export const PROTOCOL_DEMO_CAPABILITY_ID = "cap:protocol-demo" as const;

export const JAMBO_PROVIDER_KEY = JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey;
export const JAMBO_AGENT_ID = JAMBO_SEPOLIA_SMOKE_SCOPE.agentId;
export const JAMBO_REGISTRATION_NETWORK = "eip155:84532" as const;
export const JAMBO_ENDPOINT_URL = JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl;
export const JAMBO_METHOD = JAMBO_SEPOLIA_SMOKE_SCOPE.method;
export const JAMBO_HISTORICAL_AMOUNT_ATOMIC = "1000" as const;
export const JAMBO_DOCUMENTED_SETTLEMENT_TX =
  "0x2f7d97d05138b6db2e1b538a8499dff0a57b4b12cfd7e78dc3def9d0127171bc" as const;
export const JAMBO_DOCUMENTED_SETTLEMENT_BLOCK = 64256905 as const;

export const DEFAULT_JAMBO_CHALLENGE_FIXTURE =
  "tests/fixtures/d103/jambo-unpaid-challenge.json" as const;

export const JAMBO_FRESH_HIRE_PREP_LABEL =
  "JAMBO_FRESH_HIRE_PREP / UNAUTHORIZED / FRESH_QUOTE_REQUIRED / NO_SIGNING / NO_PAYMENT" as const;

export type JamboPrepRejectionCode =
  | "unsupported_analytics"
  | "network_mismatch"
  | "not_jambo_protocol_demo"
  | "challenge_parse_failed"
  | "wire_integrity_failed";

export type JamboFreshHirePrepResult =
  | {
      readonly ok: true;
      readonly label: typeof JAMBO_FRESH_HIRE_PREP_LABEL;
      readonly capabilityId: typeof PROTOCOL_DEMO_CAPABILITY_ID;
      readonly taskType: typeof PROTOCOL_DEMO_TASK_TYPE;
      readonly taskVersion: typeof PROTOCOL_DEMO_TASK_VERSION;
      readonly providerKey: typeof JAMBO_PROVIDER_KEY;
      readonly agentId: typeof JAMBO_AGENT_ID;
      readonly registrationNetwork: typeof JAMBO_REGISTRATION_NETWORK;
      readonly serviceOperation: {
        readonly method: typeof JAMBO_METHOD;
        readonly endpointUrl: typeof JAMBO_ENDPOINT_URL;
        readonly operationLabel: "GET /api/demo";
        readonly semantics: "protocol-demonstration-smoke";
      };
      readonly proposal: DraftExecutionProposal;
      readonly requestDigest: string;
      readonly freshQuoteRequired: true;
      readonly freshQuoteAvailable: boolean;
      readonly quoteProvenance:
        | "none"
        | "fixture-unpaid-challenge"
        | "historical-reference-only";
      readonly pinnedOffer: {
        readonly scheme: string;
        readonly network: string;
        readonly amountAtomic: string;
        readonly wireAsset: string;
        readonly wirePayTo: string;
        readonly checksumAsset: string;
        readonly checksumPayTo: string;
        readonly maxTimeoutSeconds: number;
      } | null;
      readonly historicalSettlementReference: {
        readonly txHash: typeof JAMBO_DOCUMENTED_SETTLEMENT_TX;
        readonly block: typeof JAMBO_DOCUMENTED_SETTLEMENT_BLOCK;
        readonly amountAtomic: typeof JAMBO_HISTORICAL_AMOUNT_ATOMIC;
        readonly reusableAsAuthorization: false;
        readonly attachesToThisHire: false;
      };
      readonly responseValidationContract: {
        readonly validator: "validateJamboDemoResponse";
        readonly provesSettlement: false;
        readonly demoSemantics: "static-json-claimed";
      };
      readonly authorized: false;
      readonly activeApprovalCreated: false;
      readonly paymentReady: false;
      readonly liveGateOpen: false;
      readonly optionBActive: false;
      readonly notes: readonly string[];
    }
  | {
      readonly ok: false;
      readonly label: typeof JAMBO_FRESH_HIRE_PREP_LABEL;
      readonly code: JamboPrepRejectionCode;
      readonly message: string;
      readonly authorized: false;
      readonly activeApprovalCreated: false;
      readonly paymentReady: false;
    };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function loadChallengeBody(repoRoot: string, relativePath: string): unknown {
  const raw = readFileSync(join(repoRoot, relativePath), "utf8");
  return JSON.parse(raw) as unknown;
}

function asEnvelope(body: unknown): PaymentRequiredEnvelope | null {
  if (!isPlainObject(body)) return null;
  if (!Array.isArray(body.accepts) || body.accepts.length === 0) return null;
  return body as unknown as PaymentRequiredEnvelope;
}

/**
 * Detect unsupported fabricated analytics requests for Jambo.
 * Protocol-demo is GET /api/demo only — not wallet analytics.
 */
export function isUnsupportedJamboAnalyticsRequest(text: string): boolean {
  const t = text.trim().toLowerCase();
  return (
    /\bjambo\b/.test(t) &&
    /\b(analytics|wallet\s+analytics|trading\s+signals?|market\s+data|portfolio)\b/.test(
      t,
    )
  );
}

/**
 * Fresh-hire prep keywords (distinct from historical inspection).
 */
export function looksLikeJamboFreshHirePrep(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (!/\bjambo\b/.test(t) && !/\bprotocol[-\s]?demo\b/.test(t)) return false;
  if (
    /\b(historical|past\s+settlement|verified\s+external\s+hire|inspect)\b/.test(
      t,
    )
  ) {
    return false;
  }
  // Require prep/fresh/demo keywords — bare "jambo" remains historical inspect.
  return /\b(fresh\s+hire|prepare|prep|request[-\s]?prep|hire\s+prep|protocol[-\s]?demo|smoke\s+test|demo\s+hire)\b/.test(
    t,
  );
}

export function prepareJamboFreshHireRequest(options: {
  readonly repoRoot?: string;
  readonly userRequest?: string;
  readonly preferredNetwork?: string;
  readonly challengeBody?: unknown;
  readonly challengeFixtureRelativePath?: string;
  readonly includeFixtureQuote?: boolean;
  readonly capturedAt?: string;
}): JamboFreshHirePrepResult {
  const repoRoot = options.repoRoot ?? process.cwd();
  const text = options.userRequest ?? "";

  if (isUnsupportedJamboAnalyticsRequest(text)) {
    return {
      ok: false,
      label: JAMBO_FRESH_HIRE_PREP_LABEL,
      code: "unsupported_analytics",
      message:
        "Jambo protocol-demo does not provide analytics endpoints — refuse fabricated product claims",
      authorized: false,
      activeApprovalCreated: false,
      paymentReady: false,
    };
  }

  if (
    options.preferredNetwork != null &&
    options.preferredNetwork !== JAMBO_REGISTRATION_NETWORK &&
    options.preferredNetwork !== "eip155:84532" &&
    options.preferredNetwork !== "base-sepolia"
  ) {
    return {
      ok: false,
      label: JAMBO_FRESH_HIRE_PREP_LABEL,
      code: "network_mismatch",
      message: `Jambo protocol-demo is Base Sepolia only; preferredNetwork=${options.preferredNetwork} rejected`,
      authorized: false,
      activeApprovalCreated: false,
      paymentReady: false,
    };
  }

  const proposal = buildDraftJamboExecutionProposal();
  const optionB = createInactiveJamboExperimentalPermission();
  const gate = CLOSED_LIVE_EXECUTION_GATE;

  const requestDigest = createHash("sha256")
    .update(
      JSON.stringify({
        providerKey: JAMBO_PROVIDER_KEY,
        method: JAMBO_METHOD,
        endpointUrl: JAMBO_ENDPOINT_URL,
        capabilityId: PROTOCOL_DEMO_CAPABILITY_ID,
        amountAtomic: JAMBO_HISTORICAL_AMOUNT_ATOMIC,
        network: JAMBO_REGISTRATION_NETWORK,
        authorized: false,
      }),
    )
    .digest("hex");

  // Validate response contract stays available offline (no body → structural probe).
  void validateJamboDemoResponse;

  let pinned: PinnedPaymentOffer | null = null;
  let freshQuoteAvailable = false;
  let quoteProvenance: "none" | "fixture-unpaid-challenge" | "historical-reference-only" =
    "none";

  if (options.includeFixtureQuote) {
    const body =
      options.challengeBody ??
      loadChallengeBody(
        repoRoot,
        options.challengeFixtureRelativePath ?? DEFAULT_JAMBO_CHALLENGE_FIXTURE,
      );
    const envelope = asEnvelope(body);
    if (!envelope) {
      return {
        ok: false,
        label: JAMBO_FRESH_HIRE_PREP_LABEL,
        code: "challenge_parse_failed",
        message: "Jambo challenge fixture missing or invalid accepts[]",
        authorized: false,
        activeApprovalCreated: false,
        paymentReady: false,
      };
    }
    try {
      pinned = pinExactEip3009Offer({
        offer: envelope.accepts[0] as unknown as Record<string, unknown>,
        resourceUrl: JAMBO_ENDPOINT_URL,
      });
      // Wire integrity: exact challenge casing must survive pin.
      const rawAccept = envelope.accepts[0] as Record<string, unknown>;
      if (
        pinned.wirePayTo !== String(rawAccept.payTo) ||
        pinned.wireAsset !== String(rawAccept.asset)
      ) {
        return {
          ok: false,
          label: JAMBO_FRESH_HIRE_PREP_LABEL,
          code: "wire_integrity_failed",
          message: "wirePayTo/wireAsset must echo challenge casing exactly",
          authorized: false,
          activeApprovalCreated: false,
          paymentReady: false,
        };
      }
      freshQuoteAvailable = true;
      quoteProvenance = "fixture-unpaid-challenge";
    } catch (err) {
      return {
        ok: false,
        label: JAMBO_FRESH_HIRE_PREP_LABEL,
        code: "challenge_parse_failed",
        message: err instanceof Error ? err.message : String(err),
        authorized: false,
        activeApprovalCreated: false,
        paymentReady: false,
      };
    }
  }

  return {
    ok: true,
    label: JAMBO_FRESH_HIRE_PREP_LABEL,
    capabilityId: PROTOCOL_DEMO_CAPABILITY_ID,
    taskType: PROTOCOL_DEMO_TASK_TYPE,
    taskVersion: PROTOCOL_DEMO_TASK_VERSION,
    providerKey: JAMBO_PROVIDER_KEY,
    agentId: JAMBO_AGENT_ID,
    registrationNetwork: JAMBO_REGISTRATION_NETWORK,
    serviceOperation: {
      method: JAMBO_METHOD,
      endpointUrl: JAMBO_ENDPOINT_URL,
      operationLabel: "GET /api/demo",
      semantics: "protocol-demonstration-smoke",
    },
    proposal,
    requestDigest,
    freshQuoteRequired: true,
    freshQuoteAvailable,
    quoteProvenance: freshQuoteAvailable
      ? quoteProvenance
      : "historical-reference-only",
    pinnedOffer: pinned
      ? {
          scheme: pinned.scheme,
          network: pinned.network,
          amountAtomic: pinned.amount,
          wireAsset: pinned.wireAsset,
          wirePayTo: pinned.wirePayTo,
          checksumAsset: pinned.asset,
          checksumPayTo: pinned.payTo,
          maxTimeoutSeconds: pinned.maxTimeoutSeconds,
        }
      : null,
    historicalSettlementReference: {
      txHash: JAMBO_DOCUMENTED_SETTLEMENT_TX,
      block: JAMBO_DOCUMENTED_SETTLEMENT_BLOCK,
      amountAtomic: JAMBO_HISTORICAL_AMOUNT_ATOMIC,
      reusableAsAuthorization: false,
      attachesToThisHire: false,
    },
    responseValidationContract: {
      validator: "validateJamboDemoResponse",
      provesSettlement: false,
      demoSemantics: "static-json-claimed",
    },
    authorized: false,
    activeApprovalCreated: false,
    paymentReady: false,
    liveGateOpen: false,
    optionBActive: false,
    notes: [
      JAMBO_FRESH_HIRE_PREP_LABEL,
      "Distinct from historical Jambo inspection",
      "Fresh quote required before any approval display",
      `gate_open=${gate.open}`,
      `optionB_active=${optionB.active}`,
      `proposal.authorized=${proposal.authorized}`,
      freshQuoteAvailable
        ? "Fixture unpaid challenge pinned offline — not a live quote"
        : "No fresh quote attached — FRESH_QUOTE_REQUIRED",
      "Historical settlement reference must not attach to this fresh hire",
      options.capturedAt
        ? `capturedAt=${options.capturedAt}`
        : "capturedAt=offline",
    ],
  };
}
