/**
 * D12.2 — Process-local Architecture A signing session store.
 *
 * Binds browser typed-data continuation to server-authoritative attempt /
 * hire / quote / pin fingerprints. Browser cannot redefine payment terms.
 *
 * OFFLINE_ONLY / PROCESS_LOCAL / NO_LIVE_PAYMENT / GATE_CLOSED by default.
 * Live multi-process restart durability is intentionally NOT claimed.
 */

import { createHash, randomUUID } from "node:crypto";
import { getAddress, isAddressEqual } from "viem";
import type { PinnedPaymentOffer } from "../x402-buyer/types.ts";
import type { TypedDataSignRequest } from "./guarded-signer-adapter.ts";

export const BROWSER_SIGNING_SESSION_VERSION = "1.1" as const;

/** Default process-local deferred continuation budget (capped by auth validBefore). */
export const DEFAULT_BROWSER_SIGNING_SESSION_TTL_MS = 120_000 as const;

export type BrowserSigningAttemptPhase =
  | "PREPARED"
  | "TYPED_DATA_READY"
  | "AWAITING_SIGNATURE"
  | "SIGNATURE_RECEIVED"
  | "PAYLOAD_READY"
  | "TRANSPORT_SUBMITTED"
  | "SETTLED_FIXTURE"
  | "FAILED"
  | "CANCELLED"
  | "RECONCILIATION_REQUIRED";

export type BrowserSigningSessionBinding = {
  readonly hireId: string | null;
  readonly agentId: string;
  readonly providerKey: string;
  readonly serviceEndpointUrl: string;
  readonly requestMethod: string;
  readonly approvalFingerprint: string;
  readonly quoteFingerprint: string;
  readonly payer: `0x${string}`;
  readonly network: string;
  readonly asset: `0x${string}`;
  readonly wireAsset: string;
  readonly payTo: `0x${string}`;
  readonly wirePayTo: string;
  readonly amountAtomic: string;
  readonly scheme: "exact";
  readonly eip712Name: string;
  readonly eip712Version: string;
  readonly attemptId: string;
};

export type BrowserSigningSessionRecord = {
  readonly version: typeof BROWSER_SIGNING_SESSION_VERSION;
  readonly sessionId: string;
  readonly binding: BrowserSigningSessionBinding;
  readonly pinnedOffer: PinnedPaymentOffer;
  readonly phase: BrowserSigningAttemptPhase;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly typedData: TypedDataSignRequest | null;
  readonly typedDataFingerprint: string | null;
  readonly nonce: string | null;
  readonly validAfter: string | null;
  readonly validBefore: string | null;
  /**
   * Bounded deferred-continuation deadline (ISO). Always ≤ auth validBefore.
   * Late signatures after this instant are rejected; no auto-reconstruct.
   */
  readonly expiresAt: string | null;
  readonly signature: `0x${string}` | null;
  readonly paymentSignatureHeader: string | null;
  /** false when D12.2-B crypto-verified isolated-test / browser path is used */
  readonly synthetic: boolean;
  readonly livePayment: false;
  readonly notes: readonly string[];
  readonly oneShotConsumed: boolean;
};

export class BrowserSigningSessionError extends Error {
  readonly code:
    | "NOT_FOUND"
    | "BINDING_MISMATCH"
    | "INVALID_PHASE"
    | "ONE_SHOT_CONSUMED"
    | "CONCURRENT_COMPLETE"
    | "DUPLICATE_SESSION"
    | "CANCELLED"
    | "TYPED_DATA_MISSING"
    | "SIGNATURE_MISMATCH"
    | "REFRESH_FORBIDDEN"
    | "RESTART_GAP"
    | "SESSION_EXPIRED"
    | "LATE_SIGNATURE";
  constructor(
    code: BrowserSigningSessionError["code"],
    message: string,
  ) {
    super(message);
    this.name = "BrowserSigningSessionError";
    this.code = code;
  }
}

/**
 * Bound session expiry to ≤ EIP-3009 validBefore (seconds) and a TTL ceiling.
 * Never extends past authorization validity.
 */
export function computeBrowserSigningSessionExpiresAt(input: {
  readonly nowMs?: number;
  readonly validBeforeSec: string | number | bigint;
  readonly ttlMs?: number;
}): string {
  const nowMs = input.nowMs ?? Date.now();
  const ttlMs = input.ttlMs ?? DEFAULT_BROWSER_SIGNING_SESSION_TTL_MS;
  const validBeforeMs = Number(input.validBeforeSec) * 1000;
  if (!Number.isFinite(validBeforeMs) || validBeforeMs <= 0) {
    throw new BrowserSigningSessionError(
      "INVALID_PHASE",
      "validBefore required to bound signing session expiry",
    );
  }
  const capped = Math.min(nowMs + ttlMs, validBeforeMs);
  if (capped <= nowMs) {
    throw new BrowserSigningSessionError(
      "SESSION_EXPIRED",
      "auth validBefore already elapsed — cannot arm deferred continuation",
    );
  }
  return new Date(capped).toISOString();
}

export function assertBrowserSigningSessionNotExpired(
  session: Pick<BrowserSigningSessionRecord, "expiresAt" | "validBefore" | "phase" | "sessionId">,
  nowMs = Date.now(),
): void {
  if (session.phase === "CANCELLED") {
    throw new BrowserSigningSessionError(
      "CANCELLED",
      `signing session ${session.sessionId} cancelled — late signature rejected; no auto-reconstruct`,
    );
  }
  if (session.expiresAt) {
    const expiresMs = Date.parse(session.expiresAt);
    if (Number.isFinite(expiresMs) && nowMs > expiresMs) {
      throw new BrowserSigningSessionError(
        "LATE_SIGNATURE",
        `signing session ${session.sessionId} expired at ${session.expiresAt} — late signature rejected; no auto-reconstruct`,
      );
    }
  }
  if (session.validBefore) {
    const validBeforeMs = Number(session.validBefore) * 1000;
    if (Number.isFinite(validBeforeMs) && nowMs >= validBeforeMs) {
      throw new BrowserSigningSessionError(
        "SESSION_EXPIRED",
        `auth validBefore ${session.validBefore} elapsed — late signature rejected`,
      );
    }
  }
}

export type DeferredSignContinuation = {
  readonly resolve: (signature: `0x${string}`) => void;
  readonly reject: (error: Error) => void;
};

type InternalSession = {
  record: BrowserSigningSessionRecord;
  continuation: DeferredSignContinuation | null;
  payloadPromise: Promise<unknown> | null;
  completing: boolean;
};

function nowIso(): string {
  return new Date().toISOString();
}

export function fingerprintQuoteTerms(input: {
  readonly pinned: PinnedPaymentOffer;
  readonly approvalFingerprint: string;
  readonly payer: `0x${string}`;
  readonly endpointUrl: string;
  readonly method: string;
}): string {
  const canonical = JSON.stringify({
    approvalFingerprint: input.approvalFingerprint,
    scheme: input.pinned.scheme,
    network: input.pinned.network,
    asset: input.pinned.asset.toLowerCase(),
    wireAsset: input.pinned.wireAsset,
    payTo: input.pinned.payTo.toLowerCase(),
    wirePayTo: input.pinned.wirePayTo,
    amount: input.pinned.amount,
    maxTimeoutSeconds: input.pinned.maxTimeoutSeconds,
    extraName: input.pinned.extra.name,
    extraVersion: input.pinned.extra.version,
    payer: getAddress(input.payer).toLowerCase(),
    endpointUrl: input.endpointUrl,
    method: input.method,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function fingerprintTypedData(request: TypedDataSignRequest): string {
  const canonical = JSON.stringify(
    {
      domain: request.domain,
      types: request.types,
      primaryType: request.primaryType,
      message: request.message,
    },
    (_k, v) => (typeof v === "bigint" ? v.toString() : v),
  );
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function assertBindingMatchesPinned(
  binding: BrowserSigningSessionBinding,
  pinned: PinnedPaymentOffer,
): void {
  if (binding.scheme !== pinned.scheme) {
    throw new BrowserSigningSessionError(
      "BINDING_MISMATCH",
      "scheme drift vs pin",
    );
  }
  if (binding.network !== pinned.network) {
    throw new BrowserSigningSessionError(
      "BINDING_MISMATCH",
      "network drift vs pin",
    );
  }
  if (binding.amountAtomic !== pinned.amount) {
    throw new BrowserSigningSessionError(
      "BINDING_MISMATCH",
      "amount drift vs pin",
    );
  }
  if (
    !isAddressEqual(getAddress(binding.asset), getAddress(pinned.asset)) ||
    binding.wireAsset !== pinned.wireAsset
  ) {
    throw new BrowserSigningSessionError(
      "BINDING_MISMATCH",
      "asset / wireAsset drift vs pin",
    );
  }
  if (
    !isAddressEqual(getAddress(binding.payTo), getAddress(pinned.payTo)) ||
    binding.wirePayTo !== pinned.wirePayTo
  ) {
    throw new BrowserSigningSessionError(
      "BINDING_MISMATCH",
      "payTo / wirePayTo drift vs pin",
    );
  }
  if (
    binding.eip712Name !== String(pinned.extra.name) ||
    binding.eip712Version !== String(pinned.extra.version)
  ) {
    throw new BrowserSigningSessionError(
      "BINDING_MISMATCH",
      "EIP-712 domain drift vs pin",
    );
  }
}

export type BrowserSigningSessionStore = {
  readonly kind: "process-local";
  readonly durableAcrossRestart: false;
  create(input: {
    readonly binding: BrowserSigningSessionBinding;
    readonly pinnedOffer: PinnedPaymentOffer;
    readonly notes?: readonly string[];
    readonly synthetic?: boolean;
  }): BrowserSigningSessionRecord;
  get(sessionId: string): BrowserSigningSessionRecord;
  updatePhase(
    sessionId: string,
    phase: BrowserSigningAttemptPhase,
    patch?: Partial<
      Pick<
        BrowserSigningSessionRecord,
        | "typedData"
        | "typedDataFingerprint"
        | "nonce"
        | "validAfter"
        | "validBefore"
        | "expiresAt"
        | "signature"
        | "paymentSignatureHeader"
        | "oneShotConsumed"
        | "notes"
      >
    >,
  ): BrowserSigningSessionRecord;
  setContinuation(
    sessionId: string,
    continuation: DeferredSignContinuation,
    payloadPromise: Promise<unknown>,
  ): void;
  takeContinuation(sessionId: string): {
    readonly continuation: DeferredSignContinuation;
    readonly payloadPromise: Promise<unknown>;
  };
  cancel(sessionId: string, note?: string): BrowserSigningSessionRecord;
  /** Expire + reject deferred continuation (cleanup). No auto-reconstruct. */
  expire(sessionId: string, note?: string): BrowserSigningSessionRecord;
  list(): readonly BrowserSigningSessionRecord[];
  clearAllForTests(): void;
};

/**
 * Process-local Map store. Survives across HTTP handlers only within the same
 * Node process. Documented live restart gap: after process death, sessions are
 * gone and must be marked RECONCILIATION_REQUIRED by operators (not auto-resumed).
 */
export function createProcessLocalBrowserSigningSessionStore(): BrowserSigningSessionStore {
  const sessions = new Map<string, InternalSession>();

  function requireInternal(sessionId: string): InternalSession {
    const hit = sessions.get(sessionId);
    if (!hit) {
      throw new BrowserSigningSessionError(
        "NOT_FOUND",
        `signing session not found: ${sessionId}`,
      );
    }
    return hit;
  }

  return {
    kind: "process-local",
    durableAcrossRestart: false,
    create(input) {
      assertBindingMatchesPinned(input.binding, input.pinnedOffer);
      const sessionId = randomUUID();
      if (sessions.has(sessionId)) {
        throw new BrowserSigningSessionError(
          "DUPLICATE_SESSION",
          `sessionId collision: ${sessionId}`,
        );
      }
      for (const existing of sessions.values()) {
        if (
          existing.record.binding.attemptId === input.binding.attemptId &&
          !existing.record.oneShotConsumed &&
          existing.record.phase !== "CANCELLED" &&
          existing.record.phase !== "FAILED"
        ) {
          throw new BrowserSigningSessionError(
            "DUPLICATE_SESSION",
            `attempt ${input.binding.attemptId} already has open signing session`,
          );
        }
      }
      const ts = nowIso();
      const record: BrowserSigningSessionRecord = {
        version: BROWSER_SIGNING_SESSION_VERSION,
        sessionId,
        binding: input.binding,
        pinnedOffer: input.pinnedOffer,
        phase: "PREPARED",
        createdAt: ts,
        updatedAt: ts,
        typedData: null,
        typedDataFingerprint: null,
        nonce: null,
        validAfter: null,
        validBefore: null,
        expiresAt: null,
        signature: null,
        paymentSignatureHeader: null,
        synthetic: input.synthetic ?? false,
        livePayment: false,
        notes: input.notes ?? [],
        oneShotConsumed: false,
      };
      sessions.set(sessionId, {
        record,
        continuation: null,
        payloadPromise: null,
        completing: false,
      });
      return record;
    },
    get(sessionId) {
      return requireInternal(sessionId).record;
    },
    updatePhase(sessionId, phase, patch) {
      const internal = requireInternal(sessionId);
      if (internal.record.phase === "CANCELLED") {
        throw new BrowserSigningSessionError(
          "CANCELLED",
          "cannot update cancelled signing session",
        );
      }
      if (internal.record.oneShotConsumed) {
        // Signature one-shot is consumed at PAYLOAD_READY; allow the offline
        // transport + fixture settlement tail, plus terminal failure states.
        const allowAfterConsume =
          (internal.record.phase === "PAYLOAD_READY" &&
            phase === "TRANSPORT_SUBMITTED") ||
          (internal.record.phase === "TRANSPORT_SUBMITTED" &&
            phase === "SETTLED_FIXTURE") ||
          phase === "FAILED" ||
          phase === "RECONCILIATION_REQUIRED";
        if (!allowAfterConsume) {
          throw new BrowserSigningSessionError(
            "ONE_SHOT_CONSUMED",
            "signing session one-shot already consumed",
          );
        }
      }
      const nextNotes = patch?.notes
        ? [...internal.record.notes, ...patch.notes]
        : internal.record.notes;
      const next: BrowserSigningSessionRecord = {
        ...internal.record,
        ...patch,
        notes: nextNotes,
        phase,
        updatedAt: nowIso(),
      };
      internal.record = next;
      return next;
    },
    setContinuation(sessionId, continuation, payloadPromise) {
      const internal = requireInternal(sessionId);
      if (internal.continuation != null) {
        throw new BrowserSigningSessionError(
          "INVALID_PHASE",
          "continuation already armed",
        );
      }
      internal.continuation = continuation;
      internal.payloadPromise = payloadPromise;
    },
    takeContinuation(sessionId) {
      const internal = requireInternal(sessionId);
      if (internal.record.oneShotConsumed) {
        throw new BrowserSigningSessionError(
          "ONE_SHOT_CONSUMED",
          "session already completed once",
        );
      }
      if (internal.completing) {
        throw new BrowserSigningSessionError(
          "CONCURRENT_COMPLETE",
          "complete already in flight for this session",
        );
      }
      assertBrowserSigningSessionNotExpired(internal.record);
      if (!internal.continuation || !internal.payloadPromise) {
        throw new BrowserSigningSessionError(
          "TYPED_DATA_MISSING",
          "no deferred SDK continuation armed — restart does not auto-reconstruct",
        );
      }
      if (
        internal.record.phase !== "TYPED_DATA_READY" &&
        internal.record.phase !== "AWAITING_SIGNATURE"
      ) {
        throw new BrowserSigningSessionError(
          "INVALID_PHASE",
          `cannot complete from phase ${internal.record.phase}`,
        );
      }
      internal.completing = true;
      const continuation = internal.continuation;
      const payloadPromise = internal.payloadPromise;
      internal.continuation = null;
      return { continuation, payloadPromise };
    },
    cancel(sessionId, note) {
      const internal = requireInternal(sessionId);
      if (internal.continuation) {
        const err = new BrowserSigningSessionError(
          "CANCELLED",
          note ?? "signing session cancelled",
        );
        // Attach a no-op catch so cancelled deferred signatures do not become
        // unhandled rejections while the suspended SDK promise settles.
        if (internal.payloadPromise) {
          void internal.payloadPromise.catch(() => undefined);
        }
        internal.continuation.reject(err);
        internal.continuation = null;
      }
      internal.payloadPromise = null;
      internal.record = {
        ...internal.record,
        phase: "CANCELLED",
        updatedAt: nowIso(),
        notes: note
          ? [...internal.record.notes, note]
          : internal.record.notes,
      };
      return internal.record;
    },
    expire(sessionId, note) {
      const internal = requireInternal(sessionId);
      if (internal.continuation) {
        const err = new BrowserSigningSessionError(
          "SESSION_EXPIRED",
          note ?? "signing session expired — deferred Promise cleaned up",
        );
        if (internal.payloadPromise) {
          void internal.payloadPromise.catch(() => undefined);
        }
        internal.continuation.reject(err);
        internal.continuation = null;
      }
      internal.payloadPromise = null;
      internal.record = {
        ...internal.record,
        phase: "CANCELLED",
        updatedAt: nowIso(),
        notes: [
          ...internal.record.notes,
          note ?? "d12.3a1-session-expired-cleanup",
        ],
      };
      return internal.record;
    },
    list() {
      return [...sessions.values()].map((s) => s.record);
    },
    clearAllForTests() {
      for (const s of sessions.values()) {
        if (s.continuation) {
          if (s.payloadPromise) {
            void s.payloadPromise.catch(() => undefined);
          }
          s.continuation.reject(
            new BrowserSigningSessionError(
              "CANCELLED",
              "test store cleared",
            ),
          );
          s.continuation = null;
        }
      }
      sessions.clear();
    },
  };
}

let defaultStore: BrowserSigningSessionStore | null = null;

export function getDefaultBrowserSigningSessionStore(): BrowserSigningSessionStore {
  if (!defaultStore) {
    defaultStore = createProcessLocalBrowserSigningSessionStore();
  }
  return defaultStore;
}

export function resetDefaultBrowserSigningSessionStoreForTests(): void {
  if (defaultStore) {
    defaultStore.clearAllForTests();
  }
  defaultStore = createProcessLocalBrowserSigningSessionStore();
}
