/**
 * D14.1 — Hire-scoped unpaid quote acquisition (self-service).
 *
 * Separates unpaid quote loading from paid-execution one-shot authorization.
 * Does not sign, paid-POST, open the live gate, or consume D13.5-B / D13.7-B
 * durable unsigned/signing/paid counters.
 *
 * Auto-acquire only when: prepared hire + supported path + wallet bound +
 * unpaid policy permits + no active valid bound quote.
 *
 * OFFLINE_FIXTURE_DEFAULT / NO_LIVE_SIGNING / NO_LIVE_PAYMENT / GATE_CLOSED
 */

import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddressEqual } from "viem";
import {
  DEMO_JSON_VALIDATION_INPUT,
  JSON_VALIDATION_ENDPOINT_URL,
} from "../../adapters/agent402-json-validation.ts";
import type { ApplicationHireView } from "../../hiring/application-hire-types.ts";
import type { PaymentRequiredEnvelope } from "../x402-buyer/types.ts";
import {
  createAgent402MainnetExperimentScope,
  type ExperimentScope,
} from "./experiment-scope.ts";
import { selectCompatibleOfferForScope } from "./select-compatible-offer.ts";
import {
  deriveQuoteProvenance,
  type QuoteProvenance,
} from "./quote-provenance.ts";
import {
  resolveUnpaidQuotePolicy,
  unpaidQuotePolicyBlocksRequest,
  type UnpaidQuotePolicy,
} from "./unpaid-quote-policy.ts";

export const SELF_SERVICE_UNPAID_QUOTE_MODE =
  "D14.1_SELF_SERVICE_UNPAID_QUOTE / HIRE_SCOPED / PAID_EXEC_DECOUPLED / GATE_CLOSED" as const;

const QUOTE_FRESHNESS_MS = 240_000;
const DEDUPE_WINDOW_MS = 2_000;

export type SelfServiceQuoteSource =
  | "fixture"
  | "injected"
  | "network"
  | "historical";

export type SelfServiceQuoteUiState =
  | "policy_disabled"
  | "inputs_incomplete"
  | "wallet_unavailable"
  | "unsupported_network"
  | "unsupported_provider"
  | "loading"
  | "quote_failed"
  | "quote_expired"
  | "quote_ready"
  | "execution_disabled"
  | "awaiting_auth"
  | "in_progress"
  | "completed"
  | "settlement_uncertain";

export type SelfServiceUnpaidQuoteContext = {
  readonly provider: "Agent402";
  readonly agentId: "94639";
  readonly endpointUrl: typeof JSON_VALIDATION_ENDPOINT_URL;
  readonly method: "POST";
  readonly connectedPayerRequired: `0x${string}`;
  readonly network: "eip155:8453";
  readonly chainId: 8453;
  readonly wireAsset: string;
  readonly wirePayTo: string;
  readonly amountAtomic: "1000";
  readonly amountHuman: "0.001 USDC";
  readonly maxTotalHuman: "0.001 USDC";
  readonly maxPaidAttempts: 1;
  readonly automaticRetries: 0;
  readonly quoteTimestampIso: string;
  readonly quoteTimestampCst: string;
  readonly quoteFreshUntilIso: string;
  readonly quoteFreshUntilCst: string;
  readonly maxSigningValidityNote: "expiresAt ≤ EIP-3009 validBefore (session TTL ≤ 120s)";
  readonly acceptedRiskSummary: string;
  readonly requestFingerprint: string;
  readonly quoteFingerprint: string;
  readonly approvalFingerprint: string;
  readonly x402Version: number | null;
  readonly scheme: "exact";
  readonly confirmationRequired: true;
  readonly executableSigningIssued: false;
  readonly requestBodyDigest: string;
  /** D14.1 markers — never present historical fixture as live network quote. */
  readonly quoteSource: SelfServiceQuoteSource;
  readonly simulated: boolean;
  /**
   * D14.1-B provenance — server-enforced.
   * Only fresh-real is eligible for live signing/exec; simulated/historical
   * cannot be promoted to live.
   */
  readonly provenance: QuoteProvenance;
  readonly paidExecutionAuthorized: false;
  readonly hireId: string;
  readonly bindingId: string;
  readonly inputsDigest: string;
  readonly resourceUrl: string;
};

export type SelfServiceQuoteBinding = {
  readonly bindingId: string;
  readonly hireId: string;
  readonly payer: `0x${string}`;
  readonly chainId: 8453;
  readonly providerKey: string;
  readonly serviceId: string;
  readonly inputsDigest: string;
  readonly resourceUrl: string;
  readonly network: "eip155:8453";
  readonly asset: string;
  readonly amountAtomic: string;
  readonly recipient: string;
  readonly quoteFingerprint: string;
  readonly acquiredAtIso: string;
  readonly freshUntilIso: string;
  readonly source: SelfServiceQuoteSource;
  readonly simulated: boolean;
  readonly provenance: QuoteProvenance;
  readonly consumed: boolean;
  readonly expired: boolean;
};

type StoredQuote = {
  readonly binding: SelfServiceQuoteBinding;
  readonly context: SelfServiceUnpaidQuoteContext;
  readonly envelope: PaymentRequiredEnvelope;
};

type DedupeEntry = {
  readonly key: string;
  readonly atMs: number;
  readonly inflight: Promise<AcquireSelfServiceUnpaidQuoteResult>;
};

export type AcquireSelfServiceUnpaidQuoteInput = {
  readonly hireView: Pick<
    ApplicationHireView,
    | "applicationHireId"
    | "pathKind"
    | "phase"
    | "selectedProviderKey"
    | "userRequest"
    | "coordinator"
    | "draftHire"
  >;
  readonly payer: `0x${string}`;
  readonly chainId: number;
  readonly walletConnected: boolean;
  readonly boundNetworkReady: boolean;
  /** Optional precomputed seed for inputs digest (server-action slim path). */
  readonly inputsDigestSeed?: string;
  /** Test injection — skips fixture/network when provided. */
  readonly envelope?: PaymentRequiredEnvelope;
  readonly nowIso?: string;
  readonly policy?: UnpaidQuotePolicy;
  readonly evidenceDir?: string;
  readonly forceRefresh?: boolean;
};

export type AcquireSelfServiceUnpaidQuoteResult =
  | {
      readonly ok: true;
      readonly mode: typeof SELF_SERVICE_UNPAID_QUOTE_MODE;
      readonly context: SelfServiceUnpaidQuoteContext;
      readonly binding: SelfServiceQuoteBinding;
      readonly uiState: "quote_ready";
      readonly gateOpen: false;
      readonly paidExecutionAuthorized: false;
      readonly reusedExisting: boolean;
      readonly source: SelfServiceQuoteSource;
      readonly policy: UnpaidQuotePolicy;
    }
  | {
      readonly ok: false;
      readonly mode: typeof SELF_SERVICE_UNPAID_QUOTE_MODE;
      readonly error: string;
      readonly uiState: SelfServiceQuoteUiState;
      readonly gateOpen: false;
      readonly paidExecutionAuthorized: false;
      readonly policy: UnpaidQuotePolicy;
    };

function formatCst(now: Date): string {
  return (
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(now) + " CST (Asia/Shanghai, UTC+8)"
  );
}

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableJson(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(",")}}`;
}

function storeMap(): Map<string, StoredQuote> {
  const g = globalThis as typeof globalThis & {
    __d141SelfServiceQuotes?: Map<string, StoredQuote>;
  };
  if (!g.__d141SelfServiceQuotes) g.__d141SelfServiceQuotes = new Map();
  return g.__d141SelfServiceQuotes;
}

function dedupeMap(): Map<string, DedupeEntry> {
  const g = globalThis as typeof globalThis & {
    __d141SelfServiceQuoteDedupe?: Map<string, DedupeEntry>;
  };
  if (!g.__d141SelfServiceQuoteDedupe) {
    g.__d141SelfServiceQuoteDedupe = new Map();
  }
  return g.__d141SelfServiceQuoteDedupe;
}

export function resetSelfServiceUnpaidQuotesForTests(): void {
  storeMap().clear();
  dedupeMap().clear();
}

function defaultEvidenceDir(): string {
  return join(process.cwd(), "docs/day14/evidence/d141/quotes");
}

function loadFixtureEnvelope(repoRoot = process.cwd()): PaymentRequiredEnvelope {
  const path = join(repoRoot, "tests/fixtures/d134/agent402-multi-accept.json");
  const fixture = JSON.parse(readFileSync(path, "utf8")) as {
    envelope: PaymentRequiredEnvelope;
  };
  return fixture.envelope;
}

function computeInputsDigest(
  hireView: AcquireSelfServiceUnpaidQuoteInput["hireView"],
  inputsDigestSeed?: string,
): string {
  if (inputsDigestSeed && inputsDigestSeed.length > 0) {
    return digest(
      stableJson({
        hireId: hireView.applicationHireId,
        userRequest: hireView.userRequest,
        seed: inputsDigestSeed,
        demoBody: DEMO_JSON_VALIDATION_INPUT,
      }),
    );
  }
  const structured = hireView.coordinator?.suppliedStructuredInputs ?? null;
  const draftOk = hireView.draftHire?.ok === true ? hireView.draftHire : null;
  return digest(
    stableJson({
      hireId: hireView.applicationHireId,
      userRequest: hireView.userRequest,
      structured,
      draftCapabilityId: draftOk?.detectedCapabilityId ?? null,
      draftProviderKey: draftOk?.selectedProviderKey ?? null,
      draftRequestDigest: draftOk?.requestDigest ?? null,
      demoBody: DEMO_JSON_VALIDATION_INPUT,
    }),
  );
}

function isHirePreparedForQuote(
  hireView: AcquireSelfServiceUnpaidQuoteInput["hireView"],
): { ok: true } | { ok: false; uiState: SelfServiceQuoteUiState; error: string } {
  if (hireView.pathKind !== "agent402-draft") {
    return {
      ok: false,
      uiState: "unsupported_provider",
      error: "Self-service unpaid quote supports Agent402 draft hires only",
    };
  }
  if (hireView.phase === "INPUT_REQUIRED" || hireView.phase === "TASK_RECEIVED") {
    return {
      ok: false,
      uiState: "inputs_incomplete",
      error: "Hire inputs are incomplete — quote is not requested yet",
    };
  }
  if (
    hireView.phase === "NO_SUPPORTED_PROVIDER" ||
    hireView.phase === "EXECUTION_BLOCKED"
  ) {
    return {
      ok: false,
      uiState: "unsupported_provider",
      error: `Hire is not prepared for quote (phase=${hireView.phase})`,
    };
  }
  if (!hireView.applicationHireId) {
    return {
      ok: false,
      uiState: "inputs_incomplete",
      error: "Missing prepared hire id",
    };
  }
  return { ok: true };
}

function bindingStillValid(
  stored: StoredQuote,
  input: AcquireSelfServiceUnpaidQuoteInput,
  inputsDigest: string,
  nowMs: number,
): boolean {
  const b = stored.binding;
  if (b.consumed) return false;
  if (b.hireId !== input.hireView.applicationHireId) return false;
  if (b.inputsDigest !== inputsDigest) return false;
  if (b.chainId !== 8453) return false;
  if (!isAddressEqual(b.payer, getAddress(input.payer))) return false;
  if (Date.parse(b.freshUntilIso) <= nowMs) return false;
  return true;
}

function buildContext(input: {
  readonly envelope: PaymentRequiredEnvelope;
  readonly scope: ExperimentScope;
  readonly payer: `0x${string}`;
  readonly hireId: string;
  readonly bindingId: string;
  readonly inputsDigest: string;
  readonly source: SelfServiceQuoteSource;
  readonly now: Date;
}): {
  readonly context: SelfServiceUnpaidQuoteContext;
  readonly binding: SelfServiceQuoteBinding;
} {
  const selected = selectCompatibleOfferForScope({
    envelope: input.envelope,
    scope: input.scope,
  });
  const timestampIso = input.now.toISOString();
  const timestampCst = formatCst(input.now);
  const freshUntil = new Date(input.now.getTime() + QUOTE_FRESHNESS_MS);
  const requestBody = DEMO_JSON_VALIDATION_INPUT;
  const requestBodyDigest = digest(stableJson(requestBody));
  const quoteFingerprint = digest(
    stableJson({
      hireId: input.hireId,
      payer: input.payer,
      amount: selected.pinned.amount,
      asset: selected.pinned.wireAsset,
      payTo: selected.pinned.wirePayTo,
      network: selected.pinned.network,
      resource: input.scope.endpointUrl,
      inputsDigest: input.inputsDigest,
      source: input.source,
      timestampIso,
    }),
  );
  const approvalFingerprint = digest(`d141-approval:${quoteFingerprint}`);
  const requestFingerprint = digest(`d141-request:${input.hireId}:${requestBodyDigest}`);
  const provenance = deriveQuoteProvenance(input.source);

  const context: SelfServiceUnpaidQuoteContext = {
    provider: "Agent402",
    agentId: "94639",
    endpointUrl: JSON_VALIDATION_ENDPOINT_URL,
    method: "POST",
    connectedPayerRequired: input.payer,
    network: "eip155:8453",
    chainId: 8453,
    wireAsset: selected.pinned.wireAsset,
    wirePayTo: selected.pinned.wirePayTo,
    amountAtomic: "1000",
    amountHuman: "0.001 USDC",
    maxTotalHuman: "0.001 USDC",
    maxPaidAttempts: 1,
    automaticRetries: 0,
    quoteTimestampIso: timestampIso,
    quoteTimestampCst: timestampCst,
    quoteFreshUntilIso: freshUntil.toISOString(),
    quoteFreshUntilCst: formatCst(freshUntil),
    maxSigningValidityNote:
      "expiresAt ≤ EIP-3009 validBefore (session TTL ≤ 120s)",
    acceptedRiskSummary:
      provenance === "fresh-real"
        ? "Fresh Agent402 quote bound to this hire. Nothing is paid until the user confirms these exact terms in their wallet."
        : provenance === "historical"
          ? "Historical unpaid quote marker — not reusable for live signing/execution."
          : "Simulated unpaid Agent402 quote (controlled fixture) bound to this hire — not a live network challenge. Paid execution remains closed.",
    requestFingerprint,
    quoteFingerprint,
    approvalFingerprint,
    x402Version:
      typeof input.envelope.x402Version === "number"
        ? input.envelope.x402Version
        : null,
    scheme: "exact",
    confirmationRequired: true,
    executableSigningIssued: false,
    requestBodyDigest,
    quoteSource: input.source,
    simulated: provenance !== "fresh-real",
    provenance,
    paidExecutionAuthorized: false,
    hireId: input.hireId,
    bindingId: input.bindingId,
    inputsDigest: input.inputsDigest,
    resourceUrl: input.scope.endpointUrl,
  };

  const binding: SelfServiceQuoteBinding = {
    bindingId: input.bindingId,
    hireId: input.hireId,
    payer: input.payer,
    chainId: 8453,
    providerKey: input.scope.providerKey,
    serviceId: input.scope.serviceId,
    inputsDigest: input.inputsDigest,
    resourceUrl: input.scope.endpointUrl,
    network: "eip155:8453",
    asset: selected.pinned.wireAsset,
    amountAtomic: selected.pinned.amount,
    recipient: selected.pinned.wirePayTo,
    quoteFingerprint,
    acquiredAtIso: timestampIso,
    freshUntilIso: freshUntil.toISOString(),
    source: input.source,
    simulated: provenance !== "fresh-real",
    provenance,
    consumed: false,
    expired: false,
  };

  return { context, binding };
}

function envelopeFromUnpaidBody(body: unknown): PaymentRequiredEnvelope {
  if (!body || typeof body !== "object") {
    throw new Error("Agent402 response body missing");
  }
  const rec = body as Record<string, unknown>;
  if (!Array.isArray(rec.accepts) || rec.accepts.length === 0) {
    throw new Error("Agent402 response missing accepts[]");
  }
  return {
    x402Version: typeof rec.x402Version === "number" ? rec.x402Version : 2,
    error: typeof rec.error === "string" ? rec.error : "Payment required",
    resource:
      rec.resource && typeof rec.resource === "object"
        ? (rec.resource as PaymentRequiredEnvelope["resource"])
        : { url: JSON_VALIDATION_ENDPOINT_URL },
    accepts: rec.accepts as PaymentRequiredEnvelope["accepts"],
    extensions:
      rec.extensions && typeof rec.extensions === "object"
        ? (rec.extensions as Record<string, unknown>)
        : undefined,
  };
}

/**
 * Optional network unpaid path — only when policy.allowNetworkUnpaidRequest.
 * D14.1 default validation keeps this OFF and uses fixtures.
 * Does not consume paid-execution durable slots and does not sign/pay.
 */
async function fetchNetworkUnpaidEnvelope(): Promise<PaymentRequiredEnvelope> {
  const res = await fetch(JSON_VALIDATION_ENDPOINT_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(DEMO_JSON_VALIDATION_INPUT),
    signal: AbortSignal.timeout(20_000),
    redirect: "error",
  });
  const text = await res.text();
  if (res.status !== 402) {
    throw new Error(`expected HTTP 402 Payment Required, got ${res.status}`);
  }
  let bodyJson: unknown;
  try {
    bodyJson = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Agent402 unpaid response not JSON (http ${res.status})`);
  }
  return envelopeFromUnpaidBody(bodyJson);
}

function writeQuoteEvidence(
  evidenceDir: string,
  binding: SelfServiceQuoteBinding,
  context: SelfServiceUnpaidQuoteContext,
): void {
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(
    join(evidenceDir, `quote-${binding.hireId}.json`),
    `${JSON.stringify(
      {
        mode: SELF_SERVICE_UNPAID_QUOTE_MODE,
        binding,
        context: {
          ...context,
          // no reusable secrets
        },
        paidExecutionAuthorized: false,
        consumesPaidExecutionUnsignedSlot: false,
      },
      null,
      2,
    )}\n`,
  );
}

/**
 * Acquire (or reuse) a hire-scoped unpaid quote. Never opens paid gate.
 * Never consumes D13.7-B experiment durable unsigned slots.
 */
export async function acquireSelfServiceUnpaidQuote(
  input: AcquireSelfServiceUnpaidQuoteInput,
): Promise<AcquireSelfServiceUnpaidQuoteResult> {
  const policy = input.policy ?? resolveUnpaidQuotePolicy();
  const prepared = isHirePreparedForQuote(input.hireView);
  if (!prepared.ok) {
    return {
      ok: false,
      mode: SELF_SERVICE_UNPAID_QUOTE_MODE,
      error: prepared.error,
      uiState: prepared.uiState,
      gateOpen: false,
      paidExecutionAuthorized: false,
      policy,
    };
  }

  if (unpaidQuotePolicyBlocksRequest(policy)) {
    return {
      ok: false,
      mode: SELF_SERVICE_UNPAID_QUOTE_MODE,
      error: "Unpaid quote acquisition is disabled by policy",
      uiState: "policy_disabled",
      gateOpen: false,
      paidExecutionAuthorized: false,
      policy,
    };
  }

  if (!input.walletConnected || !input.payer) {
    return {
      ok: false,
      mode: SELF_SERVICE_UNPAID_QUOTE_MODE,
      error: "Connect a wallet before loading a quote",
      uiState: "wallet_unavailable",
      gateOpen: false,
      paidExecutionAuthorized: false,
      policy,
    };
  }

  if (input.chainId !== 8453 || !input.boundNetworkReady) {
    return {
      ok: false,
      mode: SELF_SERVICE_UNPAID_QUOTE_MODE,
      error: "Switch to Base Mainnet (8453) before loading an Agent402 quote",
      uiState: "unsupported_network",
      gateOpen: false,
      paidExecutionAuthorized: false,
      policy,
    };
  }

  if (!/^0x[0-9a-fA-F]{40}$/.test(input.payer)) {
    return {
      ok: false,
      mode: SELF_SERVICE_UNPAID_QUOTE_MODE,
      error: "Invalid payer address",
      uiState: "wallet_unavailable",
      gateOpen: false,
      paidExecutionAuthorized: false,
      policy,
    };
  }

  const payer = getAddress(input.payer) as `0x${string}`;
  const hireId = input.hireView.applicationHireId;
  const inputsDigest = computeInputsDigest(
    input.hireView,
    input.inputsDigestSeed,
  );
  const now = input.nowIso ? new Date(input.nowIso) : new Date();
  const nowMs = now.getTime();
  const store = storeMap();
  const existing = store.get(hireId);

  if (
    existing &&
    !input.forceRefresh &&
    bindingStillValid(existing, { ...input, payer }, inputsDigest, nowMs)
  ) {
    return {
      ok: true,
      mode: SELF_SERVICE_UNPAID_QUOTE_MODE,
      context: existing.context,
      binding: existing.binding,
      uiState: "quote_ready",
      gateOpen: false,
      paidExecutionAuthorized: false,
      reusedExisting: true,
      source: existing.binding.source,
      policy,
    };
  }

  if (existing && Date.parse(existing.binding.freshUntilIso) <= nowMs) {
    store.set(hireId, {
      ...existing,
      binding: { ...existing.binding, expired: true },
    });
  }

  const dedupeKey = `${hireId}|${payer.toLowerCase()}|${inputsDigest}|${input.forceRefresh ? "refresh" : "auto"}`;
  const dedupe = dedupeMap();
  const prior = dedupe.get(dedupeKey);
  if (prior && nowMs - prior.atMs < DEDUPE_WINDOW_MS) {
    return prior.inflight;
  }

  let resolveInflight!: (
    value: AcquireSelfServiceUnpaidQuoteResult,
  ) => void;
  const inflight = new Promise<AcquireSelfServiceUnpaidQuoteResult>((resolve) => {
    resolveInflight = resolve;
  });
  dedupe.set(dedupeKey, { key: dedupeKey, atMs: nowMs, inflight });

  void (async () => {
    try {
      let envelope = input.envelope ?? null;
      let source: SelfServiceQuoteSource = input.envelope
        ? "injected"
        : "fixture";

      if (!envelope) {
        if (policy.allowNetworkUnpaidRequest) {
          envelope = await fetchNetworkUnpaidEnvelope();
          source = "network";
        } else {
          envelope = loadFixtureEnvelope();
          source = "fixture";
        }
      }

      const scope = createAgent402MainnetExperimentScope({
        expectedPayer: payer,
        approvedRequestBody: DEMO_JSON_VALIDATION_INPUT,
      });
      const bindingId = randomUUID();
      const built = buildContext({
        envelope,
        scope,
        payer,
        hireId,
        bindingId,
        inputsDigest,
        source,
        now,
      });

      const stored: StoredQuote = {
        binding: built.binding,
        context: built.context,
        envelope,
      };
      store.set(hireId, stored);

      const evidenceDir = input.evidenceDir ?? defaultEvidenceDir();
      try {
        writeQuoteEvidence(evidenceDir, built.binding, built.context);
      } catch {
        /* evidence is best-effort; quote still valid in-memory */
      }

      resolveInflight({
        ok: true,
        mode: SELF_SERVICE_UNPAID_QUOTE_MODE,
        context: built.context,
        binding: built.binding,
        uiState: "quote_ready",
        gateOpen: false,
        paidExecutionAuthorized: false,
        reusedExisting: false,
        source,
        policy,
      });
    } catch (err) {
      resolveInflight({
        ok: false,
        mode: SELF_SERVICE_UNPAID_QUOTE_MODE,
        error: err instanceof Error ? err.message : String(err),
        uiState: "quote_failed",
        gateOpen: false,
        paidExecutionAuthorized: false,
        policy,
      });
    }
  })();

  return inflight;
}

export function getSelfServiceUnpaidQuoteSnapshot(hireId: string): {
  readonly present: boolean;
  readonly binding: SelfServiceQuoteBinding | null;
  readonly context: SelfServiceUnpaidQuoteContext | null;
  readonly fresh: boolean;
  readonly gateOpen: false;
  readonly paidExecutionAuthorized: false;
} {
  const stored = storeMap().get(hireId) ?? null;
  if (!stored) {
    return {
      present: false,
      binding: null,
      context: null,
      fresh: false,
      gateOpen: false,
      paidExecutionAuthorized: false,
    };
  }
  const fresh =
    !stored.binding.consumed &&
    !stored.binding.expired &&
    Date.parse(stored.binding.freshUntilIso) > Date.now();
  return {
    present: true,
    binding: {
      ...stored.binding,
      expired: !fresh && !stored.binding.consumed ? true : stored.binding.expired,
    },
    context: stored.context,
    fresh,
    gateOpen: false,
    paidExecutionAuthorized: false,
  };
}

/** Invalidate quote for a hire (wallet/account/network/input change). */
export function invalidateSelfServiceUnpaidQuote(hireId: string): void {
  storeMap().delete(hireId);
}

/** Mark quote consumed after a completed hire (no signature reuse). */
export function markSelfServiceUnpaidQuoteConsumed(hireId: string): void {
  const map = storeMap();
  const stored = map.get(hireId);
  if (!stored) return;
  map.set(hireId, {
    ...stored,
    binding: { ...stored.binding, consumed: true },
  });
}

export function listSelfServiceUnpaidQuoteHireIds(): readonly string[] {
  return [...storeMap().keys()];
}

/** Return the hire-scoped unpaid envelope for orchestration (server-only). */
export function getSelfServiceUnpaidQuoteEnvelope(
  hireId: string,
): PaymentRequiredEnvelope | null {
  return storeMap().get(hireId)?.envelope ?? null;
}

export function fixtureEnvelopeExists(repoRoot = process.cwd()): boolean {
  return existsSync(
    join(repoRoot, "tests/fixtures/d134/agent402-multi-accept.json"),
  );
}
