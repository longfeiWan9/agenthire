/**
 * D12.3-B2 — Scoped one-time live UI execution session (Architecture A).
 *
 * Holds the fresh quote, PO confirmation binding, one-shot permission, and
 * scoped gate for exactly one browser Authorize → prep → sign → complete →
 * submitLivePaid attempt. Default posture is CLOSED / inactive.
 *
 * OPTION_B_INACTIVE · MAX_PAID_ATTEMPTS_1 · NO_OPERATOR_FALLBACK ·
 * NO_AUTONOMOUS_SIGNING · GATE recloses after terminal outcome.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, hashTypedData, isAddressEqual } from "viem";
import { createReadOnlyClient } from "../../config/rpc.ts";
import { BASE_SEPOLIA_CHAIN_ID } from "../../config/chains.ts";
import { pinExactEip3009Offer } from "../x402-buyer/offer-pin.ts";
import { parsePaymentResponseHeader } from "../x402-buyer/payment-response.ts";
import type {
  MockPaidRequestBinding,
  PaymentRequiredEnvelope,
} from "../x402-buyer/types.ts";
import {
  openAttemptLedger,
  type AttemptLedger,
  type AttemptRecord,
} from "./attempt-ledger.ts";
import {
  completeBrowserX402Signing,
  prepareBrowserX402Signing,
  FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS,
} from "./browser-x402-bridge.ts";
import {
  createProcessLocalBrowserSigningSessionStore,
  type BrowserSigningSessionStore,
} from "./browser-signing-session.ts";
import {
  createControlledPaidTransport,
} from "./controlled-paid-transport.ts";
import {
  openDurableAuthConsumptionStore,
  type DurableAuthConsumptionStore,
} from "./durable-auth-consumption.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  type LiveExecutionGate,
} from "./execution-gate.ts";
import {
  createActiveJamboExperimentalPermission,
  createInactiveJamboExperimentalPermission,
  deactivateExperimentalPermission,
  evaluateExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  type ScopedExperimentalPermission,
} from "./experimental-permission.ts";
import { createJamboSepoliaExperimentScope } from "./experiment-scope.ts";
import { serializeTypedDataForEip1193 } from "./browser-typed-data-signer.ts";
import { normalizeEip712TypedDataForVerify } from "./eip712-signature-verify.ts";
import { validateJamboDemoResponse } from "./jambo-response.ts";
import { validateLiveJamboQuoteForUi } from "./live-ui-path.ts";
import {
  verifySettlementLiveReadonly,
  type SettlementVerificationResult,
} from "./settlement-verifier.ts";
import type { TypedDataSignRequest } from "./guarded-signer-adapter.ts";

export const LIVE_UI_EXECUTION_MODE =
  "D12.3B2_LIVE_UI_EXECUTION / SCOPED_ONE_SHOT / OPTION_B_INACTIVE" as const;

export const APPROVED_LIVE_PAYER =
  "0xd388aB098ed3E84c0D808776440B48F685198498" as const;

export const APPROVED_LIVE_WIRE_ASSET =
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const;

export const APPROVED_LIVE_WIRE_PAYTO =
  "0x2B7B74C4d8d3B4f6c6f5F01b0c2d9b0b2b2d8C3A" as const;

export const QUOTE_FRESHNESS_MS = 240_000;

export type LiveAuthorizationContext = {
  readonly provider: "Jambo";
  readonly agentId: "368";
  readonly endpointUrl: string;
  readonly method: "GET";
  readonly connectedPayerRequired: typeof APPROVED_LIVE_PAYER;
  readonly network: "eip155:84532";
  readonly chainId: 84532;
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
};

export type LiveUiExecutionPhase =
  | "idle"
  | "quote_loaded"
  | "terms_confirmed"
  | "signing_prepared"
  | "paid_terminal"
  | "closed";

type LiveHarness = {
  store: BrowserSigningSessionStore;
  durableAuth: DurableAuthConsumptionStore;
  ledger: AttemptLedger;
  attempt: AttemptRecord;
  payer: `0x${string}`;
  consumptionKey: string;
  sessionId: string;
  typedData: TypedDataSignRequest;
  typedDataFingerprint: string;
  expiresAt: string;
  validBefore: string;
};

export type LiveUiExecutionResult = {
  readonly ok: boolean;
  readonly paidHttpStatus: number | null;
  readonly jamboOk: boolean;
  readonly serviceBody: unknown;
  readonly settlementVerified: boolean;
  readonly settlement: SettlementVerificationResult | null;
  readonly txHash: `0x${string}` | null;
  readonly explorerUrl: string | null;
  readonly signedAttempts: 0 | 1;
  readonly paidRequests: 0 | 1;
  readonly gateOpen: false;
  readonly experimentalActive: false;
  readonly notes: readonly string[];
};

type LiveUiExecutionState = {
  phase: LiveUiExecutionPhase;
  gate: LiveExecutionGate;
  experimental: ScopedExperimentalPermission;
  envelope: PaymentRequiredEnvelope | null;
  quoteTimestampIso: string | null;
  context: LiveAuthorizationContext | null;
  confirmedAtIso: string | null;
  harness: LiveHarness | null;
  result: LiveUiExecutionResult | null;
  unsignedChallenges: 0 | 1;
  /**
   * Milestone-wide count of executable signing requests issued to the browser
   * (incremented BEFORE typed-data return). Independent of crypto verify success.
   */
  executableSigningRequests: 0 | 1;
  /** Crypto-accepted signatures (after verify). */
  signedAttempts: 0 | 1;
  paidRequests: 0 | 1;
  evidenceDir: string;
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

function closedGate(reason: string): LiveExecutionGate {
  return {
    open: false,
    reason,
    optionBActive: false,
    realSigningAuthorized: false,
    livePaymentAuthorized: false,
  };
}

function openScopedGate(reason: string): LiveExecutionGate {
  return {
    open: true,
    reason,
    optionBActive: false, // OPTION_B_INACTIVE — scoped experimental ≠ Option B
    realSigningAuthorized: true,
    livePaymentAuthorized: true,
  };
}

function writeEvidence(dir: string, name: string, value: unknown): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `${JSON.stringify(value, null, 2)}\n`);
}

function defaultEvidenceDir(): string {
  return join(process.cwd(), "docs/day12/evidence/d123b");
}

function defaultState(): LiveUiExecutionState {
  return {
    phase: "idle",
    gate: CLOSED_LIVE_EXECUTION_GATE,
    experimental: createInactiveJamboExperimentalPermission(),
    envelope: null,
    quoteTimestampIso: null,
    context: null,
    confirmedAtIso: null,
    harness: null,
    result: null,
    unsignedChallenges: 0,
    executableSigningRequests: 0,
    signedAttempts: 0,
    paidRequests: 0,
    evidenceDir: defaultEvidenceDir(),
  };
}

function liveMap(): { current: LiveUiExecutionState } {
  const g = globalThis as typeof globalThis & {
    __d123b2LiveUi?: { current: LiveUiExecutionState };
  };
  if (!g.__d123b2LiveUi) g.__d123b2LiveUi = { current: defaultState() };
  return g.__d123b2LiveUi;
}

export function getLiveUiExecutionSnapshot(): {
  readonly mode: typeof LIVE_UI_EXECUTION_MODE;
  readonly phase: LiveUiExecutionPhase;
  readonly gateOpen: boolean;
  readonly optionBActive: false;
  readonly experimentalActive: boolean;
  readonly unsignedChallenges: 0 | 1;
  readonly executableSigningRequests: 0 | 1;
  readonly signedAttempts: 0 | 1;
  readonly paidRequests: 0 | 1;
  readonly context: LiveAuthorizationContext | null;
  /**
   * Active PO confirmation only (gate still open). Failed/closed
   * `paid_terminal` must NOT look like “already confirmed” in the UI.
   */
  readonly confirmed: boolean;
  readonly authorizeReady: boolean;
  /** Unpaid failed terminal — recoverable with a PO-authorized refresh. */
  readonly recoverableUnpaidFailure: boolean;
  readonly result: LiveUiExecutionResult | null;
} {
  const s = liveMap().current;
  const gateOpen = s.gate.open === true;
  const recoverableUnpaidFailure =
    s.phase === "paid_terminal" &&
    s.paidRequests === 0 &&
    (s.result == null || s.result.ok === false);
  return {
    mode: LIVE_UI_EXECUTION_MODE,
    phase: s.phase,
    gateOpen,
    optionBActive: false,
    experimentalActive: s.experimental.active === true,
    unsignedChallenges: s.unsignedChallenges,
    executableSigningRequests: s.executableSigningRequests,
    signedAttempts: s.signedAttempts,
    paidRequests: s.paidRequests,
    context: s.context,
    confirmed:
      gateOpen &&
      (s.phase === "terms_confirmed" || s.phase === "signing_prepared"),
    authorizeReady:
      s.phase === "terms_confirmed" &&
      gateOpen &&
      s.experimental.active === true &&
      s.paidRequests === 0 &&
      s.executableSigningRequests === 0,
    recoverableUnpaidFailure,
    result: s.result,
  };
}

export function resetLiveUiExecutionForTests(): void {
  liveMap().current = defaultState();
}

function buildApprovalFingerprint(input: {
  readonly amountAtomic: string;
  readonly wirePayTo: string;
  readonly wireAsset: string;
  readonly quoteTimestampIso: string;
}): string {
  const fp = createHash("sha256")
    .update(
      JSON.stringify({
        label: "D12.3-B2-LIVE-ONE-SHOT",
        endpoint: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
        amount: input.amountAtomic,
        wirePayTo: input.wirePayTo,
        wireAsset: input.wireAsset,
        timestampIso: input.quoteTimestampIso,
        maxAttempts: 1,
        payer: APPROVED_LIVE_PAYER,
      }),
      "utf8",
    )
    .digest("hex");
  for (const banned of FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS) {
    if (fp.toLowerCase().startsWith(banned.toLowerCase())) {
      throw new Error(`approval fingerprint collided with forbidden ${banned}`);
    }
  }
  return fp;
}

function buildAuthorizationContext(input: {
  readonly envelope: PaymentRequiredEnvelope;
  readonly quote: ReturnType<typeof validateLiveJamboQuoteForUi>;
  readonly quoteTimestampIso: string;
  readonly quoteTimestampCst: string;
}): LiveAuthorizationContext {
  const freshUntil = new Date(
    Date.parse(input.quoteTimestampIso) + QUOTE_FRESHNESS_MS,
  );
  const approvalFingerprint = buildApprovalFingerprint({
    amountAtomic: input.quote.amountAtomic!,
    wirePayTo: input.quote.wirePayTo!,
    wireAsset: input.quote.wireAsset!,
    quoteTimestampIso: input.quoteTimestampIso,
  });
  const requestFingerprint = createHash("sha256")
    .update(
      `${JAMBO_SEPOLIA_SMOKE_SCOPE.method}:${JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl}`,
      "utf8",
    )
    .digest("hex");
  const quoteFingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        amount: input.quote.amountAtomic,
        wirePayTo: input.quote.wirePayTo,
        wireAsset: input.quote.wireAsset,
        network: JAMBO_SEPOLIA_SMOKE_SCOPE.network,
        timestampIso: input.quoteTimestampIso,
      }),
      "utf8",
    )
    .digest("hex");

  return {
    provider: "Jambo",
    agentId: "368",
    endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    method: "GET",
    connectedPayerRequired: APPROVED_LIVE_PAYER,
    network: "eip155:84532",
    chainId: 84532,
    wireAsset: input.quote.wireAsset!,
    wirePayTo: input.quote.wirePayTo!,
    amountAtomic: "1000",
    amountHuman: "0.001 USDC",
    maxTotalHuman: "0.001 USDC",
    maxPaidAttempts: 1,
    automaticRetries: 0,
    quoteTimestampIso: input.quoteTimestampIso,
    quoteTimestampCst: input.quoteTimestampCst,
    quoteFreshUntilIso: freshUntil.toISOString(),
    quoteFreshUntilCst: formatCst(freshUntil),
    maxSigningValidityNote:
      "expiresAt ≤ EIP-3009 validBefore (session TTL ≤ 120s)",
    acceptedRiskSummary:
      "Facilitator identity and Jambo↔recipient relationship remain uncertain; settlement may succeed while service delivery fails. Max one paid attempt; no retries; Base Sepolia only; no operator fallback.",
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
  };
}

function assertQuoteStillFresh(timestampIso: string): void {
  const age = Date.now() - Date.parse(timestampIso);
  if (!Number.isFinite(age) || age > QUOTE_FRESHNESS_MS) {
    throw new Error(
      `quote stale (ageMs=${age}); stop — request authorization for another bounded refresh`,
    );
  }
}

function assertApprovedScope(quote: {
  amountAtomic: string | null;
  wirePayTo: string | null;
  wireAsset: string | null;
}): void {
  if (quote.amountAtomic !== "1000") {
    throw new Error(`amount ${quote.amountAtomic} ≠ approved 1000`);
  }
  if (quote.wireAsset !== APPROVED_LIVE_WIRE_ASSET) {
    throw new Error(`wireAsset mismatch vs approved scope`);
  }
  if (quote.wirePayTo !== APPROVED_LIVE_WIRE_PAYTO) {
    throw new Error(`wirePayTo mismatch vs approved scope`);
  }
}

const B2_SPENT_CHALLENGE_MARKER = "b2-unsigned-challenge.spent.json";
/** R1 milestone-wide: one executable signing request, independent of verify success. */
const B2_R1_SIGNING_REQUEST_MARKER = "b2-r1-signing-request.spent.json";
const B2_R1_SIGNING_DIAGNOSTICS = "b2-r1-signing-diagnostics.json";
const OFFLINE_QUOTE_FIXTURE_REL =
  "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json";

function b2NetworkChallengeSpentOnDisk(evidenceDir: string): boolean {
  return (
    existsSync(join(evidenceDir, B2_SPENT_CHALLENGE_MARKER)) ||
    existsSync(join(evidenceDir, "b2-final-quote.json"))
  );
}

function b2ExecutableSigningSpentOnDisk(evidenceDir: string): boolean {
  return existsSync(join(evidenceDir, B2_R1_SIGNING_REQUEST_MARKER));
}

function computeCanonicalSigningDigests(typedData: TypedDataSignRequest): {
  readonly digestA: `0x${string}`;
  readonly digestB: `0x${string}`;
  readonly digestC: `0x${string}`;
  readonly digestD: `0x${string}`;
  readonly digestsEqual: boolean;
} {
  // A/D: server-authoritative typed data. B: RSC bigint→string round-trip.
  // C: wallet JSON after serializeTypedDataForEip1193 (normalize strips EIP712Domain).
  const digestA = hashTypedData(normalizeEip712TypedDataForVerify(typedData));
  const browserReceived = JSON.parse(
    JSON.stringify(typedData, (_k, v) =>
      typeof v === "bigint" ? v.toString() : v,
    ),
  ) as TypedDataSignRequest;
  const digestB = hashTypedData(
    normalizeEip712TypedDataForVerify(browserReceived),
  );
  const walletJson = serializeTypedDataForEip1193(browserReceived);
  const digestC = hashTypedData(
    normalizeEip712TypedDataForVerify(
      JSON.parse(walletJson) as TypedDataSignRequest,
    ),
  );
  const digestD = hashTypedData(normalizeEip712TypedDataForVerify(typedData));
  return {
    digestA,
    digestB,
    digestC,
    digestD,
    digestsEqual:
      digestA === digestB && digestB === digestC && digestC === digestD,
  };
}

function refreshAuthorized(): boolean {
  return process.env.AGENTHIRE_D123B2_REFRESH_AUTHORIZED === "1";
}

function offlineSurfaceEnabled(): boolean {
  return process.env.AGENTHIRE_D123B2_OFFLINE_SURFACE === "1";
}

function loadOfflineQuoteFixture(): PaymentRequiredEnvelope {
  const path = join(process.cwd(), OFFLINE_QUOTE_FIXTURE_REL);
  return JSON.parse(readFileSync(path, "utf8")) as PaymentRequiredEnvelope;
}

/**
 * Task F — obtain at most one unsigned Jambo challenge and build confirmation context.
 * Does NOT issue executable signing data. Does NOT open the gate.
 *
 * Network challenges are durable-gated: after the first on-disk B2 quote, another
 * live fetch requires AGENTHIRE_D123B2_REFRESH_AUTHORIZED=1. Offline surface proof
 * uses AGENTHIRE_D123B2_OFFLINE_SURFACE=1 + fixture (no provider call).
 */
export async function loadFinalFreshLiveQuote(input?: {
  readonly evidenceDir?: string;
  /** Test injection — skips network when provided. */
  readonly envelope?: PaymentRequiredEnvelope;
  readonly nowIso?: string;
}): Promise<{
  readonly ok: true;
  readonly context: LiveAuthorizationContext;
  readonly unsignedChallenges: 1;
  readonly gateOpen: false;
  readonly executableSigningIssued: false;
  readonly source: "network" | "fixture" | "injected";
} | {
  readonly ok: false;
  readonly error: string;
  readonly gateOpen: false;
}> {
  const state = liveMap().current;
  // Unpaid failed terminal (e.g. INVALID_SIGNATURE before pay) must not trap
  // the hire path — allow a PO-authorized refresh to start a new quote cycle.
  if (
    state.phase === "paid_terminal" &&
    state.paidRequests === 0 &&
    (state.result == null || state.result.ok === false) &&
    (refreshAuthorized() || offlineSurfaceEnabled() || input?.envelope)
  ) {
    state.phase = "closed";
    state.harness = null;
    state.result = null;
    state.gate = closedGate(
      "recovered unpaid failed terminal — awaiting fresh quote",
    );
    state.experimental = createInactiveJamboExperimentalPermission();
    state.confirmedAtIso = null;
  }
  if (
    state.unsignedChallenges >= 1 &&
    !input?.envelope &&
    !offlineSurfaceEnabled() &&
    !refreshAuthorized()
  ) {
    return {
      ok: false,
      error: "unsigned Jambo challenge already used for B2 — no automatic retry",
      gateOpen: false,
    };
  }
  if (state.phase !== "idle" && state.phase !== "closed" && state.phase !== "quote_loaded") {
    return {
      ok: false,
      error: `cannot load quote in phase ${state.phase}`,
      gateOpen: false,
    };
  }

  const evidenceDir =
    input?.evidenceDir ??
    (offlineSurfaceEnabled()
      ? join(defaultEvidenceDir(), "offline-surface")
      : defaultEvidenceDir());
  state.evidenceDir = evidenceDir;
  mkdirSync(evidenceDir, { recursive: true });

  if (
    state.executableSigningRequests >= 1 ||
    b2ExecutableSigningSpentOnDisk(evidenceDir)
  ) {
    return {
      ok: false,
      error:
        "executable signing request already issued for this milestone — refuse further quote load",
      gateOpen: false,
    };
  }

  const now = input?.nowIso ? new Date(input.nowIso) : new Date();
  let timestampIso = now.toISOString();
  let timestampCst = formatCst(now);

  let envelope: PaymentRequiredEnvelope | null = input?.envelope ?? null;
  let httpStatus: number | null = null;
  let source: "network" | "fixture" | "injected" = input?.envelope
    ? "injected"
    : "network";

  if (!envelope && offlineSurfaceEnabled()) {
    envelope = loadOfflineQuoteFixture();
    source = "fixture";
    httpStatus = 402;
  }

  // Rehydrate the already-fetched fresh quote from evidence (NO new network
  // challenge). Used after restart to preserve an in-window quote.
  if (!envelope) {
    const savedPath = join(evidenceDir, "b2-final-quote.json");
    if (existsSync(savedPath)) {
      try {
        const saved = JSON.parse(readFileSync(savedPath, "utf8")) as {
          envelope?: PaymentRequiredEnvelope;
          timestampIso?: string;
          timestampCst?: string;
          httpStatus?: number;
          signed?: boolean;
          paid?: boolean;
        };
        if (
          saved.envelope &&
          saved.timestampIso &&
          saved.signed !== true &&
          saved.paid !== true
        ) {
          const age = Date.now() - Date.parse(saved.timestampIso);
          if (Number.isFinite(age) && age >= 0 && age <= QUOTE_FRESHNESS_MS) {
            envelope = saved.envelope;
            source = "injected";
            httpStatus = saved.httpStatus ?? 402;
            timestampIso = saved.timestampIso;
            timestampCst =
              saved.timestampCst ?? formatCst(new Date(saved.timestampIso));
          }
        }
      } catch {
        /* fall through to network / refuse */
      }
    }
  }

  if (!envelope) {
    if (b2NetworkChallengeSpentOnDisk(evidenceDir) && !refreshAuthorized()) {
      return {
        ok: false,
        error:
          "B2 unsigned challenge already spent on disk — awaiting Product Owner authorization for one additional bounded unsigned refresh (set AGENTHIRE_D123B2_REFRESH_AUTHORIZED=1 only after PO auth)",
        gateOpen: false,
      };
    }
    try {
      const res = await fetch(JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
        redirect: "manual",
      });
      httpStatus = res.status;
      writeFileSync(
        join(evidenceDir, "b2-jambo-unpaid.headers.txt"),
        [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n") +
          "\n",
      );
      writeFileSync(
        join(evidenceDir, "b2-jambo-unpaid.body.bin"),
        Buffer.from(await res.arrayBuffer()),
      );
      const pr =
        res.headers.get("PAYMENT-REQUIRED") ??
        res.headers.get("payment-required");
      if (!pr) {
        return {
          ok: false,
          error: `no PAYMENT-REQUIRED (http ${res.status})`,
          gateOpen: false,
        };
      }
      const pad = "=".repeat((4 - (pr.length % 4)) % 4);
      const json = Buffer.from(
        pr.replace(/-/g, "+").replace(/_/g, "/") + pad,
        "base64",
      ).toString("utf8");
      envelope = JSON.parse(json) as PaymentRequiredEnvelope;
      state.unsignedChallenges = 1;
      source = "network";
      writeEvidence(evidenceDir, B2_SPENT_CHALLENGE_MARKER, {
        spentAtIso: timestampIso,
        spentAtCst: timestampCst,
        httpStatus,
        source: "network",
        note: "B2 one-shot unsigned challenge consumed; further network refresh requires PO auth",
      });
    } catch (err) {
      return {
        ok: false,
        error: `quote fetch failed: ${err instanceof Error ? err.message : String(err)}`,
        gateOpen: false,
      };
    }
  } else {
    state.unsignedChallenges = 1;
  }

  const quote = validateLiveJamboQuoteForUi(envelope);
  writeEvidence(evidenceDir, "b2-final-quote.json", {
    httpStatus,
    timestampIso,
    timestampCst,
    envelope,
    quote,
    signed: false,
    paid: false,
  });

  if (!quote.ok || quote.stop) {
    return {
      ok: false,
      error: `quote validation failed: ${quote.notes.join("; ")}`,
      gateOpen: false,
    };
  }
  try {
    assertApprovedScope(quote);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      gateOpen: false,
    };
  }

  const context = buildAuthorizationContext({
    envelope,
    quote,
    quoteTimestampIso: timestampIso,
    quoteTimestampCst: timestampCst,
  });

  state.phase = "quote_loaded";
  state.envelope = envelope;
  state.quoteTimestampIso = timestampIso;
  state.context = context;
  state.gate = closedGate("fresh quote loaded — awaiting PO confirmation");
  state.experimental = createInactiveJamboExperimentalPermission();
  state.confirmedAtIso = null;
  state.harness = null;
  state.result = null;

  writeEvidence(evidenceDir, "b2-authorization-context.json", context);
  if (source === "fixture") {
    writeEvidence(evidenceDir, "b2-offline-surface-quote.json", {
      source: "fixture",
      timestampIso,
      timestampCst,
      note: "Offline confirm-surface proof only — not a live provider challenge",
      fixture: OFFLINE_QUOTE_FIXTURE_REL,
    });
  }

  return {
    ok: true,
    context,
    unsignedChallenges: 1,
    gateOpen: false,
    executableSigningIssued: false,
    source,
  };
}

/**
 * PO confirms the exact fresh authorization context in-UI.
 * Activates one-shot experimental permission + opens scoped gate (Option B still inactive).
 * Still does NOT issue typed-data until Authorize prep.
 */
export function confirmFreshLiveAuthorizationTerms(input: {
  readonly approvalFingerprint: string;
  readonly confirmedBy: "product-owner";
}): {
  readonly ok: true;
  readonly phase: "terms_confirmed";
  readonly gateOpen: true;
  readonly optionBActive: false;
  readonly experimentalActive: true;
  readonly executableSigningIssued: false;
} | {
  readonly ok: false;
  readonly error: string;
  readonly gateOpen: boolean;
} {
  const state = liveMap().current;
  if (state.phase !== "quote_loaded" || !state.context || !state.quoteTimestampIso) {
    return {
      ok: false,
      error: "no fresh quote loaded for confirmation",
      gateOpen: state.gate.open,
    };
  }
  if (input.confirmedBy !== "product-owner") {
    return { ok: false, error: "confirmation must be product-owner", gateOpen: false };
  }
  if (input.approvalFingerprint !== state.context.approvalFingerprint) {
    return {
      ok: false,
      error: "approvalFingerprint mismatch vs presented context",
      gateOpen: false,
    };
  }
  try {
    assertQuoteStillFresh(state.quoteTimestampIso);
  } catch (err) {
    state.phase = "closed";
    state.gate = closedGate("quote stale before confirmation");
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      gateOpen: false,
    };
  }

  const experimental = createActiveJamboExperimentalPermission({
    humanApprovalRef: "D12.3-B2-PO-fresh-terms-confirm",
    approvalFingerprint: state.context.approvalFingerprint,
  });
  const decision = evaluateExperimentalPermission(experimental);
  if (!decision.allowed) {
    return {
      ok: false,
      error: `experimental denied: ${"reasons" in decision ? decision.reasons.join("; ") : ""}`,
      gateOpen: false,
    };
  }

  state.experimental = experimental;
  state.gate = openScopedGate(
    "D12.3-B2 PO confirmed fresh terms — scoped one-shot only",
  );
  state.phase = "terms_confirmed";
  state.confirmedAtIso = new Date().toISOString();

  writeEvidence(state.evidenceDir, "b2-po-confirmation.json", {
    confirmedBy: "product-owner",
    confirmedAtIso: state.confirmedAtIso,
    approvalFingerprint: state.context.approvalFingerprint,
    quoteTimestampIso: state.quoteTimestampIso,
    gateOpen: true,
    optionBActive: false,
    experimentalActive: true,
    executableSigningIssued: false,
  });

  return {
    ok: true,
    phase: "terms_confirmed",
    gateOpen: true,
    optionBActive: false,
    experimentalActive: true,
    executableSigningIssued: false,
  };
}

/**
 * After PO confirm — prepare live signing (returns typed-data for real wallet).
 */
export async function prepareLiveBrowserUiSigning(input: {
  readonly payer: `0x${string}`;
  readonly hireId?: string | null;
}): Promise<{
  readonly ok: true;
  readonly sessionId: string;
  readonly typedData: TypedDataSignRequest;
  readonly typedDataFingerprint: string;
  readonly expiresAt: string;
  readonly validBefore: string;
  readonly approvalFingerprint: string;
  readonly livePayment: true;
  readonly gateOpen: true;
} | {
  readonly ok: false;
  readonly error: string;
}> {
  const state = liveMap().current;
  if (state.phase !== "terms_confirmed" || !state.context || !state.envelope) {
    return { ok: false, error: "terms not confirmed — refuse live prep" };
  }
  if (!state.gate.open || !state.experimental.active) {
    return { ok: false, error: "scoped live permission not active" };
  }
  if (
    state.paidRequests >= 1 ||
    state.signedAttempts >= 1 ||
    state.executableSigningRequests >= 1 ||
    b2ExecutableSigningSpentOnDisk(state.evidenceDir)
  ) {
    return {
      ok: false,
      error:
        "executable signing request already issued for this milestone — no second signing",
    };
  }
  try {
    assertQuoteStillFresh(state.quoteTimestampIso!);
  } catch (err) {
    closeLiveUiExecutionPermission("quote stale before signing prep");
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const payer = getAddress(input.payer) as `0x${string}`;
  if (!isAddressEqual(payer, getAddress(APPROVED_LIVE_PAYER))) {
    return {
      ok: false,
      error: `payer ${payer} ≠ approved ${APPROVED_LIVE_PAYER}`,
    };
  }

  const exp = evaluateExperimentalPermission(state.experimental);
  if (!exp.allowed) {
    return { ok: false, error: "experimental permission denied" };
  }

  const dir = join(state.evidenceDir, "b2-live-harness");
  mkdirSync(dir, { recursive: true });
  const ledgerPath = join(dir, "attempt-ledger.json");
  if (existsSync(ledgerPath)) {
    const prior = JSON.parse(readFileSync(ledgerPath, "utf8")) as {
      records?: Array<{
        approvalFingerprint?: string;
        status?: string;
      }>;
    };
    const records = Array.isArray(prior.records) ? prior.records : [];
    if (records.length > 0) {
      const currentFp = state.context.approvalFingerprint;
      const blocksCurrentQuote = records.some(
        (r) =>
          r.approvalFingerprint === currentFp &&
          (r.status === "submitted" ||
            r.status === "paid" ||
            r.status === "reserved" ||
            r.status === "consumed"),
      );
      const anyPaidOrSubmitted = records.some(
        (r) => r.status === "submitted" || r.status === "paid" || r.status === "consumed",
      );
      // Leftover unpaid reserved rows from a *prior* quote fingerprint
      // (e.g. INVALID_SIGNATURE before pay) must not kill a fresh confirmed quote.
      if (blocksCurrentQuote || anyPaidOrSubmitted) {
        closeLiveUiExecutionPermission("prior attempt ledger present — NO_RETRY");
        return { ok: false, error: "prior attempt ledger present — NO_RETRY" };
      }
      const archiveDir = join(
        state.evidenceDir,
        `archive-stale-unpaid-ledger-${Date.now()}`,
      );
      mkdirSync(archiveDir, { recursive: true });
      const archived = join(archiveDir, "attempt-ledger.json");
      writeFileSync(archived, readFileSync(ledgerPath));
      writeFileSync(
        join(archiveDir, "archive-meta.json"),
        `${JSON.stringify(
          {
            reason:
              "archived unpaid prior-fingerprint ledger so current confirmed quote can prep",
            currentApprovalFingerprint: currentFp,
            archivedAt: new Date().toISOString(),
          },
          null,
          2,
        )}\n`,
      );
      // Replace with empty ledger file for a clean prep.
      writeFileSync(
        ledgerPath,
        `${JSON.stringify({ version: "1.1", records: [] }, null, 2)}\n`,
      );
    }
  }

  const ledger = openAttemptLedger(ledgerPath);
  const durableAuth = openDurableAuthConsumptionStore(
    join(dir, "durable-auth.json"),
  );
  const store = createProcessLocalBrowserSigningSessionStore();

  try {
    const prepared = await prepareBrowserX402Signing({
      envelope: state.envelope,
      payer,
      approvalFingerprint: state.context.approvalFingerprint,
      hireId: input.hireId ?? null,
      ledger,
      sessionStore: store,
      durableAuthStore: durableAuth,
      gate: state.gate,
      liveExecution: true,
      // Explicit Jambo Sepolia scope — never silent-default for live prep.
      experimentScope: createJamboSepoliaExperimentScope(),
    });

    if (!prepared.session.expiresAt || !prepared.session.validBefore) {
      return { ok: false, error: "prep missing expiresAt/validBefore" };
    }

    const digests = computeCanonicalSigningDigests(prepared.typedData);
    if (!digests.digestsEqual) {
      closeLiveUiExecutionPermission("signing digests A≠B≠C≠D — refuse issue");
      return {
        ok: false,
        error: "canonical signing digests unequal — refuse executable issue",
      };
    }

    // Count BEFORE returning typed-data to the browser (R1 cap independent of verify).
    state.executableSigningRequests = 1;
    writeEvidence(state.evidenceDir, B2_R1_SIGNING_REQUEST_MARKER, {
      spentAtIso: new Date().toISOString(),
      spentAtCst: formatCst(new Date()),
      sessionId: prepared.session.sessionId,
      attemptId: prepared.attempt.attemptId,
      approvalFingerprint: state.context.approvalFingerprint,
      expectedPayer: payer,
      note: "R1 one-shot executable signing request issued; no second signing even on verify failure",
    });
    writeEvidence(state.evidenceDir, B2_R1_SIGNING_DIAGNOSTICS, {
      phase: "signing_prepared",
      expectedPayer: payer,
      ethSignTypedDataAccount: payer,
      chainId: 84532,
      sessionId: prepared.session.sessionId,
      attemptId: prepared.attempt.attemptId,
      typedDataFingerprint: prepared.typedDataFingerprint,
      digests,
      recoveredSigner: null,
      signatureHexLength: null,
      cryptoVerified: null,
      note: "No raw signature retained. Digests computed server-side for A/B/C/D.",
    });

    state.harness = {
      store,
      durableAuth,
      ledger,
      attempt: prepared.attempt,
      payer,
      consumptionKey: prepared.consumptionKey,
      sessionId: prepared.session.sessionId,
      typedData: prepared.typedData,
      typedDataFingerprint: prepared.typedDataFingerprint,
      expiresAt: prepared.session.expiresAt,
      validBefore: prepared.session.validBefore,
    };
    state.phase = "signing_prepared";

    writeEvidence(state.evidenceDir, "b2-signing-prepared.json", {
      sessionId: prepared.session.sessionId,
      typedDataFingerprint: prepared.typedDataFingerprint,
      expiresAt: prepared.session.expiresAt,
      validBefore: prepared.session.validBefore,
      attemptId: prepared.attempt.attemptId,
      livePayment: true,
      executableSigningRequests: 1,
      // never persist typed-data message secrets beyond fingerprint
    });

    return {
      ok: true,
      sessionId: prepared.session.sessionId,
      typedData: prepared.typedData,
      typedDataFingerprint: prepared.typedDataFingerprint,
      expiresAt: prepared.session.expiresAt,
      validBefore: prepared.session.validBefore,
      approvalFingerprint: state.context.approvalFingerprint,
      livePayment: true,
      gateOpen: true,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Complete after PO wallet signature: crypto verify → SDK resume → one live pay →
 * validate service → independent settlement → close permission.
 */
export async function completeLiveBrowserUiSigning(input: {
  readonly sessionId: string;
  readonly signature: `0x${string}`;
}): Promise<LiveUiExecutionResult> {
  const state = liveMap().current;
  const failClose = (notes: string[]): LiveUiExecutionResult => {
    closeLiveUiExecutionPermission(notes.join("; "));
    const result: LiveUiExecutionResult = {
      ok: false,
      paidHttpStatus: null,
      jamboOk: false,
      serviceBody: null,
      settlementVerified: false,
      settlement: null,
      txHash: null,
      explorerUrl: null,
      signedAttempts: state.signedAttempts,
      paidRequests: state.paidRequests,
      gateOpen: false,
      experimentalActive: false,
      notes,
    };
    state.result = result;
    state.phase = "paid_terminal";
    writeEvidence(state.evidenceDir, "b2-attempt-summary.json", result);
    return result;
  };

  if (!state.harness || !state.context || state.phase !== "signing_prepared") {
    return failClose(["no prepared live signing session"]);
  }
  if (input.sessionId !== state.harness.sessionId) {
    return failClose(["sessionId mismatch"]);
  }
  if (!state.gate.open || state.paidRequests >= 1) {
    return failClose(["gate closed or paid attempt already used"]);
  }

  // Re-check digests before accepting a payment submission path.
  const preCompleteDigests = computeCanonicalSigningDigests(
    state.harness.typedData,
  );
  if (!preCompleteDigests.digestsEqual) {
    return failClose([
      "canonical signing digests unequal before complete — refuse payment",
    ]);
  }

  let completed;
  try {
    completed = await completeBrowserX402Signing({
      sessionId: input.sessionId,
      signature: input.signature,
      sessionStore: state.harness.store,
      durableAuthStore: state.harness.durableAuth,
    });
    state.signedAttempts = 1;
  } catch (err) {
    writeEvidence(state.evidenceDir, B2_R1_SIGNING_DIAGNOSTICS, {
      phase: "complete_failed",
      expectedPayer: state.harness.payer,
      ethSignTypedDataAccount: state.harness.payer,
      chainId: 84532,
      sessionId: state.harness.sessionId,
      attemptId: state.harness.attempt.attemptId,
      typedDataFingerprint: state.harness.typedDataFingerprint,
      digests: preCompleteDigests,
      recoveredSigner: null,
      signatureHexLength: input.signature.length,
      cryptoVerified: false,
      error: err instanceof Error ? err.message : String(err),
      note: "No raw signature retained. Verify failed before paid transport.",
    });
    return failClose([
      `complete failed: ${err instanceof Error ? err.message : String(err)}`,
    ]);
  }

  if (
    completed.recoveredAddress != null &&
    !isAddressEqual(completed.recoveredAddress, state.harness.payer)
  ) {
    return failClose([
      `recovered signer ${completed.recoveredAddress} ≠ expected payer ${state.harness.payer} — refuse payment`,
    ]);
  }

  // Do not persist raw signature / payment header.
  writeEvidence(state.evidenceDir, "b2-complete-meta.json", {
    cryptoVerified: completed.cryptoVerified,
    sdkAcceptedPresent: Boolean(completed.sdkAccepted),
    paymentSignatureHeaderLength: completed.paymentSignatureHeader.length,
    wirePayTo: completed.wirePayTo,
    wireAsset: completed.wireAsset,
    durableConsumed: completed.durableConsumed,
    recoveredAddress: completed.recoveredAddress,
    signatureHexLength: completed.signatureHexLength,
  });
  writeEvidence(state.evidenceDir, B2_R1_SIGNING_DIAGNOSTICS, {
    phase: "complete_verified",
    expectedPayer: state.harness.payer,
    ethSignTypedDataAccount: state.harness.payer,
    chainId: 84532,
    sessionId: state.harness.sessionId,
    attemptId: state.harness.attempt.attemptId,
    typedDataFingerprint: state.harness.typedDataFingerprint,
    digests: preCompleteDigests,
    recoveredSigner: completed.recoveredAddress,
    signatureHexLength: completed.signatureHexLength,
    cryptoVerified: completed.cryptoVerified,
    note: "No raw signature retained.",
  });

  const binding: MockPaidRequestBinding = {
    method: state.harness.attempt.method,
    url: state.harness.attempt.endpointUrl,
    body: null,
    timeoutMs: 30_000,
    attemptId: state.harness.attempt.attemptId,
    authorizationFingerprint: state.context.approvalFingerprint,
    paymentHeaderName: "PAYMENT-SIGNATURE",
  };
  const transport = createControlledPaidTransport({
    ledger: state.harness.ledger,
    allowedBinding: binding,
    gate: state.gate,
  });

  let paid;
  try {
    paid = await transport.submitLivePaid({
      record: state.harness.attempt,
      binding,
      paymentSignatureHeader: completed.paymentSignatureHeader,
    });
    state.paidRequests = 1;
  } catch (err) {
    try {
      state.harness.ledger.fail(
        state.harness.attempt.attemptId,
        "live paid failed",
      );
    } catch {
      /* ignore */
    }
    return failClose([
      `live paid failed: ${err instanceof Error ? err.message : String(err)}`,
    ]);
  }

  const redactedHeaders = { ...paid.headers };
  delete redactedHeaders["PAYMENT-SIGNATURE"];
  delete redactedHeaders["payment-signature"];
  // Keep PAYMENT-RESPONSE for settlement parse but strip from broad dumps if huge
  writeEvidence(state.evidenceDir, "b2-provider-response-redacted.json", {
    status: paid.status,
    headers: redactedHeaders,
    body: paid.body,
    networkIssued: paid.networkIssued,
    attemptId: paid.attemptId,
  });

  const jambo = validateJamboDemoResponse({
    httpStatus: paid.status,
    body: paid.body,
    contentType: paid.headers["content-type"] ?? paid.headers["Content-Type"],
  });

  const parsed = parsePaymentResponseHeader((name) => {
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(paid.headers)) {
      if (k.toLowerCase() === lower) return v;
    }
    return null;
  });

  let txHash: `0x${string}` | null = null;
  const cand = parsed.settle?.transaction;
  if (typeof cand === "string" && /^0x[0-9a-fA-F]{64}$/.test(cand)) {
    txHash = cand as `0x${string}`;
  }

  let settlement: SettlementVerificationResult | null = null;
  if (txHash) {
    try {
      const client = createReadOnlyClient(BASE_SEPOLIA_CHAIN_ID);
      settlement = await verifySettlementLiveReadonly({
        client: {
          getChainId: () => client.getChainId(),
          getTransactionReceipt: (args) => client.getTransactionReceipt(args),
        },
        txHash,
        expected: {
          network: "eip155:84532",
          asset: JAMBO_SEPOLIA_SMOKE_SCOPE.asset,
          payTo: APPROVED_LIVE_WIRE_PAYTO,
          amountAtomic: "1000",
          payer: state.harness.payer,
          attemptId: state.harness.attempt.attemptId,
        },
      });
    } catch (err) {
      settlement = {
        verified: false,
        settlementClaimedByAgentHire: false,
        reasons: [
          `settlement rpc error: ${err instanceof Error ? err.message : String(err)}`,
        ],
        fixtureStatus: null,
        source: "live-readonly",
        attemptId: state.harness.attempt.attemptId,
        networkMatched: null,
      };
    }
  } else {
    settlement = {
      verified: false,
      settlementClaimedByAgentHire: false,
      reasons: ["no txHash available from PAYMENT-RESPONSE"],
      fixtureStatus: null,
      source: "live-readonly",
      attemptId: state.harness.attempt.attemptId,
      networkMatched: null,
    };
  }

  writeEvidence(state.evidenceDir, "b2-settlement-verification.json", {
    txHash,
    settlement,
    paymentResponsePresent: parsed.present,
    settleSuccessFlag: parsed.settle?.success ?? null,
    settlementClaimedByAgentHire: false,
  });

  const ok =
    paid.status === 200 &&
    jambo.ok === true &&
    settlement?.verified === true;

  try {
    if (ok) {
      state.harness.ledger.complete(
        state.harness.attempt.attemptId,
        "d123b2 live success",
      );
    } else {
      state.harness.ledger.fail(
        state.harness.attempt.attemptId,
        `incomplete status=${paid.status} jambo=${jambo.ok} settle=${settlement?.verified ?? false}`,
      );
    }
  } catch {
    /* ignore */
  }

  const explorerUrl = txHash
    ? `https://sepolia.basescan.org/tx/${txHash}`
    : null;

  const result: LiveUiExecutionResult = {
    ok,
    paidHttpStatus: paid.status,
    jamboOk: jambo.ok,
    serviceBody: paid.body,
    settlementVerified: settlement?.verified === true,
    settlement,
    txHash,
    explorerUrl,
    signedAttempts: 1,
    paidRequests: 1,
    gateOpen: false,
    experimentalActive: false,
    notes: [
      ok ? "live hire success" : "live hire completed with issues",
      ...jambo.reasons,
      ...(settlement?.reasons ?? []),
    ],
  };

  closeLiveUiExecutionPermission(
    ok
      ? "D12.3-B2 one-shot complete — gate closed"
      : "D12.3-B2 terminal with issues — gate closed",
  );
  state.result = result;
  state.phase = "paid_terminal";
  writeEvidence(state.evidenceDir, "b2-attempt-summary.json", {
    ...result,
    approvalFingerprint: state.context.approvalFingerprint,
    provider: "Jambo",
    amountHuman: "0.001 USDC",
  });
  return result;
}

export function closeLiveUiExecutionPermission(reason: string): {
  readonly gateOpen: false;
  readonly experimentalActive: false;
  readonly optionBActive: false;
} {
  const state = liveMap().current;
  state.gate = closedGate(reason);
  state.experimental = deactivateExperimentalPermission(state.experimental);
  if (state.phase !== "paid_terminal") {
    state.phase = "closed";
  }
  state.harness = null;
  writeEvidence(state.evidenceDir, "b2-gate-closure.json", {
    reason,
    gateOpen: false,
    experimentalActive: false,
    optionBActive: false,
    at: new Date().toISOString(),
  });
  return {
    gateOpen: false,
    experimentalActive: false,
    optionBActive: false,
  };
}
