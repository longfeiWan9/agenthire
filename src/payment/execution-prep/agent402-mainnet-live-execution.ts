/**
 * D13.7-B — Agent402 Base Mainnet one-shot live UI execution (post D13.7-A UX).
 *
 * New scoped experiment — NEVER reuses exhausted D13.5-B evidence or limits.
 * Exactly one fresh unsigned quote, one executable signing request, one paid
 * POST. Automatic retries = 0. Fail closed. Uncertain paid → reconcile, not retry.
 * Historical B2/R1 and D13.5-B markers are never reused.
 *
 * OPTION_B_INACTIVE · OPTION_C_DEFERRED · NO_OPERATOR_FALLBACK · NO_PUSH
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  getAddress,
  hashTypedData,
  isAddressEqual,
  parseAbi,
  formatEther,
  formatUnits,
} from "viem";
import {
  DEMO_JSON_VALIDATION_INPUT,
  JSON_VALIDATION_ENDPOINT_URL,
} from "../../adapters/agent402-json-validation.ts";
import { createReadOnlyClient } from "../../config/rpc.ts";
import { BASE_MAINNET_CHAIN_ID } from "../../config/chains.ts";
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
import { serializeTypedDataForEip1193 } from "./browser-typed-data-signer.ts";
import { createControlledPaidTransport } from "./controlled-paid-transport.ts";
import {
  openDurableAuthConsumptionStore,
  type DurableAuthConsumptionStore,
} from "./durable-auth-consumption.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  type LiveExecutionGate,
} from "./execution-gate.ts";
import {
  createD137bAgent402MainnetExperimentScope,
  type ExperimentScope,
} from "./experiment-scope.ts";
import {
  assertNotHistoricalB2R1Reuse,
  markUnsignedConsumedDespiteError,
  readExperimentDurableLimits,
  reservePaidRequest,
  reserveSigningRequest,
  reserveUnsignedChallenge,
  type ExperimentDurableCounters,
} from "./experiment-durable-limits.ts";
import { normalizeEip712TypedDataForVerify } from "./eip712-signature-verify.ts";
import { selectCompatibleOfferForScope } from "./select-compatible-offer.ts";
import {
  classifyLayeredExecution,
  dispatchServiceResponse,
} from "./service-response-dispatch.ts";
import {
  verifySettlementLiveReadonly,
  type SettlementVerificationResult,
} from "./settlement-verifier.ts";
import type { TypedDataSignRequest } from "./guarded-signer-adapter.ts";

export const AGENT402_MAINNET_LIVE_MODE =
  "D13.7B_AGENT402_MAINNET_LIVE / ONE_SHOT / OPTION_B_INACTIVE" as const;

const QUOTE_FRESHNESS_MS = 240_000;

export type Agent402MainnetAuthorizationContext = {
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
};

export type Agent402MainnetLivePhase =
  | "idle"
  | "wallet_bound"
  | "quote_loaded"
  | "terms_confirmed"
  | "signing_prepared"
  | "paid_terminal"
  | "closed";

export type Agent402MainnetLiveResult = {
  readonly ok: boolean;
  readonly paidHttpStatus: number | null;
  readonly serviceOk: boolean;
  readonly serviceKind: string | null;
  readonly serviceBody: unknown;
  readonly settlementVerified: boolean;
  readonly settlementClass: string;
  readonly settlement: SettlementVerificationResult | null;
  readonly txHash: `0x${string}` | null;
  readonly explorerUrl: string | null;
  readonly signedAttempts: 0 | 1;
  readonly paidRequests: 0 | 1;
  readonly executableSigningRequests: 0 | 1;
  readonly unsignedChallenges: 0 | 1;
  readonly gateOpen: false;
  readonly mainnetPaymentAuthorized: false;
  readonly notes: readonly string[];
};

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

type State = {
  phase: Agent402MainnetLivePhase;
  gate: LiveExecutionGate;
  scope: ExperimentScope;
  expectedPayer: `0x${string}` | null;
  envelope: PaymentRequiredEnvelope | null;
  quoteTimestampIso: string | null;
  context: Agent402MainnetAuthorizationContext | null;
  confirmedAtIso: string | null;
  harness: LiveHarness | null;
  result: Agent402MainnetLiveResult | null;
  unsignedChallenges: 0 | 1;
  executableSigningRequests: 0 | 1;
  signedAttempts: 0 | 1;
  paidRequests: 0 | 1;
  evidenceDir: string;
  balances: BalanceSnapshot | null;
};

export type BalanceSnapshot = {
  readonly observedAtIso: string;
  readonly observedAtCst: string;
  readonly payer: `0x${string}`;
  readonly chainId: 8453;
  readonly ethWei: string;
  readonly ethHuman: string;
  readonly usdcRaw: string;
  readonly usdcHuman: string;
  readonly usdcContract: `0x${string}`;
  readonly rpcOrigin: "https://mainnet.base.org";
  readonly readOnly: true;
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
    optionBActive: false,
    realSigningAuthorized: true,
    livePaymentAuthorized: true,
  };
}

function writeEvidence(dir: string, name: string, value: unknown): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `${JSON.stringify(value, null, 2)}\n`);
}

function defaultEvidenceDir(): string {
  return join(process.cwd(), "docs/day13/evidence/d137b");
}

function defaultState(): State {
  return {
    phase: "idle",
    gate: CLOSED_LIVE_EXECUTION_GATE,
    scope: createD137bAgent402MainnetExperimentScope({
      approvedRequestBody: DEMO_JSON_VALIDATION_INPUT,
    }),
    expectedPayer: null,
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
    balances: null,
  };
}

function liveMap(): { current: State } {
  const g = globalThis as typeof globalThis & {
    __d137bAgent402Live?: { current: State };
  };
  if (!g.__d137bAgent402Live) {
    g.__d137bAgent402Live = { current: defaultState() };
  }
  return g.__d137bAgent402Live;
}

export function resetAgent402MainnetLiveForTests(): void {
  liveMap().current = defaultState();
}

export function getAgent402MainnetLiveSnapshot(): {
  readonly mode: typeof AGENT402_MAINNET_LIVE_MODE;
  readonly phase: Agent402MainnetLivePhase;
  readonly gateOpen: boolean;
  readonly optionBActive: false;
  readonly expectedPayer: `0x${string}` | null;
  readonly unsignedChallenges: 0 | 1;
  readonly executableSigningRequests: 0 | 1;
  readonly signedAttempts: 0 | 1;
  readonly paidRequests: 0 | 1;
  readonly context: Agent402MainnetAuthorizationContext | null;
  readonly confirmed: boolean;
  readonly authorizeReady: boolean;
  readonly result: Agent402MainnetLiveResult | null;
  readonly balances: BalanceSnapshot | null;
  readonly durableLimits: ExperimentDurableCounters;
} {
  const s = liveMap().current;
  const gateOpen = s.gate.open === true;
  return {
    mode: AGENT402_MAINNET_LIVE_MODE,
    phase: s.phase,
    gateOpen,
    optionBActive: false,
    expectedPayer: s.expectedPayer,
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
      s.paidRequests === 0 &&
      s.executableSigningRequests === 0,
    result: s.result,
    balances: s.balances,
    durableLimits: readExperimentDurableLimits(
      s.evidenceDir,
      s.scope.experimentId,
    ),
  };
}

function requestBodyDigest(body: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(body), "utf8")
    .digest("hex");
}

function computeCanonicalSigningDigests(typedData: TypedDataSignRequest): {
  readonly digestA: `0x${string}`;
  readonly digestB: `0x${string}`;
  readonly digestC: `0x${string}`;
  readonly digestD: `0x${string}`;
  readonly digestsEqual: boolean;
} {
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

function assertQuoteStillFresh(timestampIso: string): void {
  const age = Date.now() - Date.parse(timestampIso);
  if (!Number.isFinite(age) || age > QUOTE_FRESHNESS_MS) {
    throw new Error(
      `quote stale (ageMs=${age}); stop — no automatic retry without new PO authorization`,
    );
  }
}

function spentUnsignedMarker(dir: string): string {
  return join(dir, "d137b-unsigned-challenge.spent.json");
}

function spentSigningMarker(dir: string): string {
  return join(dir, "d137b-signing-request.spent.json");
}

function unsignedSpentOnDisk(dir: string): boolean {
  return (
    existsSync(spentUnsignedMarker(dir)) ||
    existsSync(join(dir, "d137b-final-quote.json"))
  );
}

function signingSpentOnDisk(dir: string): boolean {
  return existsSync(spentSigningMarker(dir));
}

/**
 * Bind PO wallet as expected payer + capture read-only balances. No signing.
 */
export async function bindAgent402MainnetPayer(input: {
  readonly payer: `0x${string}`;
  readonly chainId: number;
  readonly evidenceDir?: string;
}): Promise<
  | {
      readonly ok: true;
      readonly expectedPayer: `0x${string}`;
      readonly balances: BalanceSnapshot;
      readonly gateOpen: false;
    }
  | { readonly ok: false; readonly error: string; readonly gateOpen: false }
> {
  const state = liveMap().current;
  if (input.chainId !== 8453) {
    return {
      ok: false,
      error: `wrong network chainId=${input.chainId}; require Base Mainnet 8453`,
      gateOpen: false,
    };
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(input.payer)) {
    return { ok: false, error: "invalid payer address", gateOpen: false };
  }
  if (
    state.phase !== "idle" &&
    state.phase !== "wallet_bound" &&
    state.phase !== "closed"
  ) {
    return {
      ok: false,
      error: `cannot rebind payer in phase ${state.phase}`,
      gateOpen: false,
    };
  }

  const evidenceDir = input.evidenceDir ?? defaultEvidenceDir();
  assertNotHistoricalB2R1Reuse(evidenceDir);
  state.evidenceDir = evidenceDir;
  mkdirSync(evidenceDir, { recursive: true });

  const payer = getAddress(input.payer) as `0x${string}`;
  const usdc = getAddress(
    "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  ) as `0x${string}`;

  try {
    const client = createReadOnlyClient(BASE_MAINNET_CHAIN_ID);
    const chainId = await client.getChainId();
    if (chainId !== 8453) {
      return {
        ok: false,
        error: `RPC chainId ${chainId} ≠ 8453`,
        gateOpen: false,
      };
    }
    const ethWei = await client.getBalance({ address: payer });
    const usdcRaw = (await client.readContract({
      address: usdc,
      abi: parseAbi(["function balanceOf(address) view returns (uint256)"]),
      functionName: "balanceOf",
      args: [payer],
    })) as bigint;

    const now = new Date();
    const balances: BalanceSnapshot = {
      observedAtIso: now.toISOString(),
      observedAtCst: formatCst(now),
      payer,
      chainId: 8453,
      ethWei: ethWei.toString(),
      ethHuman: formatEther(ethWei),
      usdcRaw: usdcRaw.toString(),
      usdcHuman: formatUnits(usdcRaw, 6),
      usdcContract: usdc,
      rpcOrigin: "https://mainnet.base.org",
      readOnly: true,
    };

    state.expectedPayer = payer;
    state.balances = balances;
    state.scope = createD137bAgent402MainnetExperimentScope({
      expectedPayer: payer,
      approvedRequestBody: DEMO_JSON_VALIDATION_INPUT,
    });
    state.phase = "wallet_bound";
    state.gate = closedGate("payer bound — awaiting fresh Agent402 quote");

    writeEvidence(evidenceDir, "d137b-payer-bind.json", {
      expectedPayer: payer,
      chainId: 8453,
      boundAtIso: balances.observedAtIso,
      boundAtCst: balances.observedAtCst,
    });
    writeEvidence(evidenceDir, "d137b-balances-snapshot.json", balances);

    return { ok: true, expectedPayer: payer, balances, gateOpen: false };
  } catch (err) {
    return {
      ok: false,
      error: `balance snapshot failed: ${err instanceof Error ? err.message : String(err)}`,
      gateOpen: false,
    };
  }
}

function buildContext(input: {
  readonly envelope: PaymentRequiredEnvelope;
  readonly pinnedWireAsset: string;
  readonly pinnedWirePayTo: string;
  readonly amountAtomic: string;
  readonly payer: `0x${string}`;
  readonly quoteTimestampIso: string;
  readonly quoteTimestampCst: string;
  readonly requestBody: unknown;
}): Agent402MainnetAuthorizationContext {
  if (input.amountAtomic !== "1000") {
    throw new Error(`amount ${input.amountAtomic} ≠ approved 1000`);
  }
  const freshUntil = new Date(
    Date.parse(input.quoteTimestampIso) + QUOTE_FRESHNESS_MS,
  );
  const bodyDigest = requestBodyDigest(input.requestBody);
  const approvalFingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        label: "D13.7B-AGENT402-MAINNET-ONE-SHOT",
        endpoint: JSON_VALIDATION_ENDPOINT_URL,
        method: "POST",
        amount: input.amountAtomic,
        wirePayTo: input.pinnedWirePayTo,
        wireAsset: input.pinnedWireAsset,
        payer: input.payer,
        bodyDigest,
        timestampIso: input.quoteTimestampIso,
        maxAttempts: 1,
      }),
      "utf8",
    )
    .digest("hex");
  for (const banned of FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS) {
    if (approvalFingerprint.toLowerCase().startsWith(banned.toLowerCase())) {
      throw new Error(`approval fingerprint collided with forbidden ${banned}`);
    }
  }
  const requestFingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        method: "POST",
        url: JSON_VALIDATION_ENDPOINT_URL,
        body: input.requestBody,
      }),
      "utf8",
    )
    .digest("hex");
  const quoteFingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        amount: input.amountAtomic,
        wirePayTo: input.pinnedWirePayTo,
        wireAsset: input.pinnedWireAsset,
        network: "eip155:8453",
        timestampIso: input.quoteTimestampIso,
        bodyDigest,
      }),
      "utf8",
    )
    .digest("hex");

  return {
    provider: "Agent402",
    agentId: "94639",
    endpointUrl: JSON_VALIDATION_ENDPOINT_URL,
    method: "POST",
    connectedPayerRequired: input.payer,
    network: "eip155:8453",
    chainId: 8453,
    wireAsset: input.pinnedWireAsset,
    wirePayTo: input.pinnedWirePayTo,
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
      "Facilitator identity and Agent402↔payTo relationship remain UNVERIFIED. Settlement may succeed while service delivery fails (or vice versa). Max one paid attempt; no retries; Base Mainnet only; no operator fallback; no Option B/C.",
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
    requestBodyDigest: bodyDigest,
  };
}

function envelopeFromAgent402Response(body: unknown): PaymentRequiredEnvelope {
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
    accepts: rec.accepts as readonly Record<string, unknown>[],
    extensions:
      rec.extensions && typeof rec.extensions === "object"
        ? (rec.extensions as Record<string, unknown>)
        : undefined,
  };
}

/**
 * Obtain exactly one fresh unpaid Agent402 challenge. Does not open the gate.
 */
export async function loadAgent402MainnetFreshQuote(input?: {
  readonly evidenceDir?: string;
  /** Test injection — skips network when provided. */
  readonly envelope?: PaymentRequiredEnvelope;
  readonly nowIso?: string;
}): Promise<
  | {
      readonly ok: true;
      readonly context: Agent402MainnetAuthorizationContext;
      readonly unsignedChallenges: 1;
      readonly gateOpen: false;
      readonly source: "network" | "injected";
    }
  | { readonly ok: false; readonly error: string; readonly gateOpen: false }
> {
  const state = liveMap().current;
  const evidenceDir = input?.evidenceDir ?? state.evidenceDir ?? defaultEvidenceDir();
  assertNotHistoricalB2R1Reuse(evidenceDir);
  state.evidenceDir = evidenceDir;
  mkdirSync(evidenceDir, { recursive: true });

  if (!state.expectedPayer) {
    return {
      ok: false,
      error: "bind Agent402 Mainnet payer (wallet on 8453) before fresh quote",
      gateOpen: false,
    };
  }
  if (
    state.unsignedChallenges >= 1 ||
    unsignedSpentOnDisk(evidenceDir) ||
    readExperimentDurableLimits(evidenceDir, state.scope.experimentId)
      .unsignedChallenges >= 1
  ) {
    if (!input?.envelope) {
      return {
        ok: false,
        error:
          "Agent402 unsigned challenge already consumed — no automatic retry",
        gateOpen: false,
      };
    }
  }
  if (
    state.phase !== "wallet_bound" &&
    state.phase !== "idle" &&
    state.phase !== "closed" &&
    !(state.phase === "quote_loaded" && input?.envelope)
  ) {
    return {
      ok: false,
      error: `cannot load quote in phase ${state.phase}`,
      gateOpen: false,
    };
  }
  if (
    state.executableSigningRequests >= 1 ||
    signingSpentOnDisk(evidenceDir) ||
    state.paidRequests >= 1
  ) {
    return {
      ok: false,
      error: "signing/paid already used — refuse further quote load",
      gateOpen: false,
    };
  }

  const now = input?.nowIso ? new Date(input.nowIso) : new Date();
  const timestampIso = now.toISOString();
  const timestampCst = formatCst(now);
  const requestBody = DEMO_JSON_VALIDATION_INPUT;

  let envelope = input?.envelope ?? null;
  let source: "network" | "injected" = input?.envelope ? "injected" : "network";
  let httpStatus: number | null = null;

  // Rehydrate still-fresh saved quote (no new network).
  if (!envelope) {
    const savedPath = join(evidenceDir, "d137b-final-quote.json");
    if (existsSync(savedPath)) {
      try {
        const saved = JSON.parse(readFileSync(savedPath, "utf8")) as {
          envelope?: PaymentRequiredEnvelope;
          timestampIso?: string;
          signed?: boolean;
          paid?: boolean;
          httpStatus?: number;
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
          }
        }
      } catch {
        /* fall through */
      }
    }
  }

  try {
    if (!envelope) {
      reserveUnsignedChallenge({ evidenceDir, scope: state.scope });
      const res = await fetch(JSON_VALIDATION_ENDPOINT_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(20_000),
        redirect: "error",
      });
      httpStatus = res.status;
      const text = await res.text();
      writeFileSync(join(evidenceDir, "d137b-agent402-unpaid.body.txt"), text);
      writeFileSync(
        join(evidenceDir, "d137b-agent402-unpaid.headers.txt"),
        [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n") +
          "\n",
      );
      let bodyJson: unknown = null;
      try {
        bodyJson = text.length > 0 ? JSON.parse(text) : null;
      } catch {
        markUnsignedConsumedDespiteError({
          evidenceDir,
          scope: state.scope,
          error: `non-JSON unpaid body http=${res.status}`,
        });
        return {
          ok: false,
          error: `Agent402 unpaid response not JSON (http ${res.status})`,
          gateOpen: false,
        };
      }
      if (res.status !== 402) {
        markUnsignedConsumedDespiteError({
          evidenceDir,
          scope: state.scope,
          error: `expected HTTP 402, got ${res.status}`,
        });
        return {
          ok: false,
          error: `expected HTTP 402 Payment Required, got ${res.status}`,
          gateOpen: false,
        };
      }
      envelope = envelopeFromAgent402Response(bodyJson);
      source = "network";
      state.unsignedChallenges = 1;
      writeEvidence(evidenceDir, "d137b-unsigned-challenge.spent.json", {
        spentAtIso: timestampIso,
        spentAtCst: timestampCst,
        httpStatus,
        source: "network",
        note: "D13.7-B one-shot unsigned challenge consumed",
      });
    } else {
      if (state.unsignedChallenges === 0) {
        reserveUnsignedChallenge({ evidenceDir, scope: state.scope });
      }
      state.unsignedChallenges = 1;
    }

    const selected = selectCompatibleOfferForScope({
      envelope,
      scope: state.scope,
    });
    const context = buildContext({
      envelope,
      pinnedWireAsset: selected.pinned.wireAsset,
      pinnedWirePayTo: selected.pinned.wirePayTo,
      amountAtomic: selected.pinned.amount,
      payer: state.expectedPayer,
      quoteTimestampIso: timestampIso,
      quoteTimestampCst: timestampCst,
      requestBody,
    });

    state.phase = "quote_loaded";
    state.envelope = envelope;
    state.quoteTimestampIso = timestampIso;
    state.context = context;
    state.gate = closedGate("fresh Agent402 quote loaded — awaiting PO confirm");
    state.confirmedAtIso = null;
    state.harness = null;
    state.result = null;

    writeEvidence(evidenceDir, "d137b-final-quote.json", {
      httpStatus,
      timestampIso,
      timestampCst,
      source,
      envelope,
      pinned: {
        amount: selected.pinned.amount,
        wireAsset: selected.pinned.wireAsset,
        wirePayTo: selected.pinned.wirePayTo,
        network: selected.pinned.network,
        scheme: selected.pinned.scheme,
        extra: selected.pinned.extra,
      },
      requestBody,
      signed: false,
      paid: false,
    });
    writeEvidence(evidenceDir, "d137b-authorization-context.json", {
      ...context,
      // no reusable secrets
    });

    return {
      ok: true,
      context,
      unsignedChallenges: 1,
      gateOpen: false,
      source,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    try {
      markUnsignedConsumedDespiteError({
        evidenceDir,
        scope: state.scope,
        error: msg,
      });
      state.unsignedChallenges = 1;
    } catch {
      /* ignore */
    }
    return { ok: false, error: `quote failed: ${msg}`, gateOpen: false };
  }
}

/**
 * PO confirms exact fresh terms → opens scoped one-shot Mainnet gate.
 */
export function confirmAgent402MainnetTerms(input: {
  readonly approvalFingerprint: string;
  readonly confirmedBy: "product-owner";
  readonly connectedPayer: `0x${string}`;
}):
  | {
      readonly ok: true;
      readonly phase: "terms_confirmed";
      readonly gateOpen: true;
      readonly optionBActive: false;
      readonly executableSigningIssued: false;
    }
  | { readonly ok: false; readonly error: string; readonly gateOpen: boolean } {
  const state = liveMap().current;
  if (state.phase !== "quote_loaded" || !state.context || !state.quoteTimestampIso) {
    return {
      ok: false,
      error: "no fresh Agent402 quote loaded for confirmation",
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
  const payer = getAddress(input.connectedPayer) as `0x${string}`;
  if (
    !state.expectedPayer ||
    !isAddressEqual(payer, state.expectedPayer) ||
    !isAddressEqual(payer, state.context.connectedPayerRequired)
  ) {
    return {
      ok: false,
      error: `connected payer ${payer} ≠ expected ${state.expectedPayer}`,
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

  state.gate = openScopedGate(
    "D13.7-B PO confirmed Agent402 Mainnet terms — scoped one-shot only",
  );
  state.phase = "terms_confirmed";
  state.confirmedAtIso = new Date().toISOString();

  writeEvidence(state.evidenceDir, "d137b-po-confirmation.json", {
    confirmedBy: "product-owner",
    confirmedAtIso: state.confirmedAtIso,
    confirmedAtCst: formatCst(new Date(state.confirmedAtIso)),
    approvalFingerprint: state.context.approvalFingerprint,
    expectedPayer: state.expectedPayer,
    quoteTimestampIso: state.quoteTimestampIso,
    gateOpen: true,
    optionBActive: false,
    mainnetPaymentAuthorized: true,
    executableSigningIssued: false,
  });

  return {
    ok: true,
    phase: "terms_confirmed",
    gateOpen: true,
    optionBActive: false,
    executableSigningIssued: false,
  };
}

export async function prepareAgent402MainnetLiveSigning(input: {
  readonly payer: `0x${string}`;
  readonly hireId?: string | null;
}): Promise<
  | {
      readonly ok: true;
      readonly sessionId: string;
      readonly typedData: TypedDataSignRequest;
      readonly typedDataFingerprint: string;
      readonly expiresAt: string;
      readonly validBefore: string;
      readonly approvalFingerprint: string;
      readonly livePayment: true;
      readonly gateOpen: true;
      readonly chainId: 8453;
    }
  | { readonly ok: false; readonly error: string }
> {
  const state = liveMap().current;
  if (state.phase !== "terms_confirmed" || !state.context || !state.envelope) {
    return { ok: false, error: "terms not confirmed — refuse live prep" };
  }
  if (!state.gate.open) {
    return { ok: false, error: "scoped live permission not active" };
  }
  if (
    state.paidRequests >= 1 ||
    state.signedAttempts >= 1 ||
    state.executableSigningRequests >= 1 ||
    signingSpentOnDisk(state.evidenceDir)
  ) {
    return {
      ok: false,
      error: "executable signing request already issued — no second signing",
    };
  }
  try {
    assertQuoteStillFresh(state.quoteTimestampIso!);
  } catch (err) {
    closeAgent402MainnetLivePermission("quote stale before signing prep");
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const payer = getAddress(input.payer) as `0x${string}`;
  if (!state.expectedPayer || !isAddressEqual(payer, state.expectedPayer)) {
    return {
      ok: false,
      error: `payer ${payer} ≠ expected ${state.expectedPayer}`,
    };
  }

  reserveSigningRequest({
    evidenceDir: state.evidenceDir,
    scope: state.scope,
  });

  const dir = join(state.evidenceDir, "d137b-live-harness");
  mkdirSync(dir, { recursive: true });
  const ledger = openAttemptLedger(join(dir, "attempt-ledger.json"));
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
      experimentScope: state.scope,
    });

    if (!prepared.session.expiresAt || !prepared.session.validBefore) {
      return { ok: false, error: "prep missing expiresAt/validBefore" };
    }

    const digests = computeCanonicalSigningDigests(prepared.typedData);
    if (!digests.digestsEqual) {
      closeAgent402MainnetLivePermission("signing digests unequal — refuse issue");
      return {
        ok: false,
        error: "canonical signing digests unequal — refuse executable issue",
      };
    }

    state.executableSigningRequests = 1;
    writeEvidence(state.evidenceDir, "d137b-signing-request.spent.json", {
      spentAtIso: new Date().toISOString(),
      spentAtCst: formatCst(new Date()),
      sessionId: prepared.session.sessionId,
      attemptId: prepared.attempt.attemptId,
      approvalFingerprint: state.context.approvalFingerprint,
      expectedPayer: payer,
      note: "D13.7-B one-shot executable signing request issued",
    });
    writeEvidence(state.evidenceDir, "d137b-signing-diagnostics.json", {
      phase: "signing_prepared",
      expectedPayer: payer,
      chainId: 8453,
      sessionId: prepared.session.sessionId,
      attemptId: prepared.attempt.attemptId,
      typedDataFingerprint: prepared.typedDataFingerprint,
      digests,
      note: "No raw signature retained.",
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

    writeEvidence(state.evidenceDir, "d137b-signing-prepared.json", {
      sessionId: prepared.session.sessionId,
      typedDataFingerprint: prepared.typedDataFingerprint,
      expiresAt: prepared.session.expiresAt,
      validBefore: prepared.session.validBefore,
      attemptId: prepared.attempt.attemptId,
      livePayment: true,
      executableSigningRequests: 1,
      chainId: 8453,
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
      chainId: 8453,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function closeAgent402MainnetLivePermission(reason: string): void {
  const state = liveMap().current;
  state.gate = closedGate(reason);
  state.phase =
    state.phase === "paid_terminal" || state.result ? "paid_terminal" : "closed";
  writeEvidence(state.evidenceDir, "d137b-permission-closed.json", {
    closedAtIso: new Date().toISOString(),
    closedAtCst: formatCst(new Date()),
    reason,
    unsignedChallenges: state.unsignedChallenges,
    executableSigningRequests: state.executableSigningRequests,
    signedAttempts: state.signedAttempts,
    paidRequests: state.paidRequests,
  });
}

/**
 * Complete after PO wallet signature: verify → SDK resume → one paid POST →
 * service dispatch → independent settlement → close permission.
 */
export async function completeAgent402MainnetLiveSigning(input: {
  readonly sessionId: string;
  readonly signature: `0x${string}`;
}): Promise<Agent402MainnetLiveResult> {
  const state = liveMap().current;
  const failClose = (notes: string[]): Agent402MainnetLiveResult => {
    closeAgent402MainnetLivePermission(notes.join("; "));
    const result: Agent402MainnetLiveResult = {
      ok: false,
      paidHttpStatus: null,
      serviceOk: false,
      serviceKind: null,
      serviceBody: null,
      settlementVerified: false,
      settlementClass: "not_evaluated",
      settlement: null,
      txHash: null,
      explorerUrl: null,
      signedAttempts: state.signedAttempts,
      paidRequests: state.paidRequests,
      executableSigningRequests: state.executableSigningRequests,
      unsignedChallenges: state.unsignedChallenges,
      gateOpen: false,
      mainnetPaymentAuthorized: false,
      notes,
    };
    state.result = result;
    state.phase = "paid_terminal";
    writeEvidence(state.evidenceDir, "d137b-attempt-summary.json", result);
    return result;
  };

  if (!state.harness || !state.context || state.phase !== "signing_prepared") {
    return failClose(["no prepared Agent402 live signing session"]);
  }
  if (input.sessionId !== state.harness.sessionId) {
    return failClose(["sessionId mismatch"]);
  }
  if (!state.gate.open || state.paidRequests >= 1) {
    return failClose(["gate closed or paid attempt already used"]);
  }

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
    writeEvidence(state.evidenceDir, "d137b-signing-diagnostics.json", {
      phase: "complete_failed",
      expectedPayer: state.harness.payer,
      chainId: 8453,
      sessionId: state.harness.sessionId,
      attemptId: state.harness.attempt.attemptId,
      typedDataFingerprint: state.harness.typedDataFingerprint,
      digests: preCompleteDigests,
      cryptoVerified: false,
      signatureHexLength: input.signature.length,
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
      `recovered signer ${completed.recoveredAddress} ≠ expected payer ${state.harness.payer}`,
    ]);
  }

  writeEvidence(state.evidenceDir, "d137b-complete-meta.json", {
    cryptoVerified: completed.cryptoVerified,
    sdkAcceptedPresent: Boolean(completed.sdkAccepted),
    paymentSignatureHeaderLength: completed.paymentSignatureHeader.length,
    wirePayTo: completed.wirePayTo,
    wireAsset: completed.wireAsset,
    durableConsumed: completed.durableConsumed,
    recoveredAddress: completed.recoveredAddress,
    signatureHexLength: completed.signatureHexLength,
  });

  reservePaidRequest({
    evidenceDir: state.evidenceDir,
    scope: state.scope,
  });

  const requestBody = DEMO_JSON_VALIDATION_INPUT;
  const binding: MockPaidRequestBinding = {
    method: "POST",
    url: state.harness.attempt.endpointUrl,
    body: requestBody,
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
  writeEvidence(state.evidenceDir, "d137b-provider-response-redacted.json", {
    status: paid.status,
    headers: redactedHeaders,
    body: paid.body,
    networkIssued: paid.networkIssued,
    attemptId: paid.attemptId,
  });

  const service = dispatchServiceResponse({
    adapterId: state.scope.adapterId,
    httpStatus: paid.status,
    body: paid.body,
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
      const client = createReadOnlyClient(BASE_MAINNET_CHAIN_ID);
      settlement = await verifySettlementLiveReadonly({
        client: {
          getChainId: () => client.getChainId(),
          getTransactionReceipt: (args) => client.getTransactionReceipt(args),
        },
        txHash,
        expected: {
          network: "eip155:8453",
          asset: state.scope.asset,
          payTo: state.scope.payTo,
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

  const layered = classifyLayeredExecution({
    authorizationOk: true,
    paidHttpStatus: paid.status,
    adapterId: state.scope.adapterId,
    serviceBody: paid.body,
    settlementVerified: settlement?.verified === true,
    txHash,
    providerClaimedSettlement: parsed.settle?.success === true,
  });

  writeEvidence(state.evidenceDir, "d137b-settlement-verification.json", {
    txHash,
    settlement,
    settlementClass: layered.settlementClass,
    paymentResponsePresent: parsed.present,
    settleSuccessFlag: parsed.settle?.success ?? null,
    layered,
    service,
  });

  const serviceOk =
    service.kind === "service_ok" ||
    service.kind === "service_business_negative";
  const ok =
    paid.status >= 200 &&
    paid.status < 300 &&
    serviceOk &&
    settlement?.verified === true;

  try {
    if (ok) {
      state.harness.ledger.complete(
        state.harness.attempt.attemptId,
        "d137b agent402 live success",
      );
    } else {
      state.harness.ledger.fail(
        state.harness.attempt.attemptId,
        `incomplete status=${paid.status} service=${service.kind} settle=${settlement?.verified ?? false}`,
      );
    }
  } catch {
    /* ignore */
  }

  const explorerUrl = txHash ? `https://basescan.org/tx/${txHash}` : null;
  const result: Agent402MainnetLiveResult = {
    ok,
    paidHttpStatus: paid.status,
    serviceOk,
    serviceKind: service.kind,
    serviceBody: paid.body,
    settlementVerified: settlement?.verified === true,
    settlementClass: layered.settlementClass,
    settlement,
    txHash,
    explorerUrl,
    signedAttempts: state.signedAttempts,
    paidRequests: state.paidRequests,
    executableSigningRequests: state.executableSigningRequests,
    unsignedChallenges: state.unsignedChallenges,
    gateOpen: false,
    mainnetPaymentAuthorized: false,
    notes: [
      ...layered.notes,
      service.meaning,
      ...(settlement?.reasons ?? []),
    ],
  };

  state.result = result;
  state.phase = "paid_terminal";
  closeAgent402MainnetLivePermission(
    ok
      ? "D13.7-B Agent402 one-shot complete — gate closed"
      : `D13.7-B terminal incomplete — ${result.notes.join("; ")}`,
  );
  writeEvidence(state.evidenceDir, "d137b-attempt-summary.json", result);
  writeEvidence(state.evidenceDir, "d137b-compliance-counts.json", {
    freshUnsignedQuotes: state.unsignedChallenges,
    realWalletPaymentSignatures: state.signedAttempts,
    paidExternalRequests: state.paidRequests,
    mainnetPayments: state.paidRequests,
    testnetPayments: 0,
    operatorFallback: 0,
    secretsAccessed: 0,
    dependencyUpgrades: 0,
    deployments: 0,
    pushes: 0,
    merges: 0,
    optionB: "INACTIVE",
    optionC: "DEFERRED",
    historicalB2R1: "UNAVAILABLE_FOR_REUSE",
  });

  return result;
}
