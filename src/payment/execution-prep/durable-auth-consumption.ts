/**
 * D12.2-B / D12.3-A1 — Minimal file-backed durable auth reservation + one-shot.
 *
 * Pre-sign reservation is durable BEFORE typed-data is issued to the client and
 * BEFORE paid transport. Restart-safe: reserved or consumed bindings cannot be
 * reopened after process death. Signatures are NEVER stored.
 * Deferred ExactEvmScheme continuation remains process-local.
 *
 * NO_REDIS / NO_POSTGRES / LOCAL_FILE_ONLY / GATE_CLOSED / NO_SIGNATURE_STORAGE.
 */

import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export const DURABLE_AUTH_CONSUMPTION_VERSION = "1.1" as const;

export type DurableAuthRecordStatus = "reserved" | "consumed" | "abandoned";

export type DurableAuthConsumptionRecord = {
  readonly consumptionKey: string;
  readonly status: DurableAuthRecordStatus;
  readonly approvalFingerprint: string;
  readonly quoteFingerprint: string;
  readonly attemptId: string;
  readonly sessionId: string;
  readonly payer: string;
  readonly nonce: string | null;
  readonly reservedAt: string;
  readonly consumedAt: string | null;
  readonly abandonedAt: string | null;
  readonly notes: readonly string[];
};

export type DurableAuthConsumptionSnapshot = {
  readonly version: typeof DURABLE_AUTH_CONSUMPTION_VERSION;
  readonly records: readonly DurableAuthConsumptionRecord[];
};

export class DurableAuthConsumptionError extends Error {
  readonly code:
    | "ALREADY_CONSUMED"
    | "ALREADY_RESERVED"
    | "NOT_RESERVED"
    | "CORRUPT_STORE"
    | "MISSING_KEY"
    | "SIGNATURE_STORAGE_FORBIDDEN";
  constructor(code: DurableAuthConsumptionError["code"], message: string) {
    super(message);
    this.name = "DurableAuthConsumptionError";
    this.code = code;
  }
}

export function durableAuthConsumptionKey(input: {
  readonly approvalFingerprint: string;
  readonly quoteFingerprint: string;
  readonly payer: string;
  readonly network: string;
  readonly asset: string;
  readonly amountAtomic: string;
  readonly payTo: string;
}): string {
  const canonical = JSON.stringify({
    approvalFingerprint: input.approvalFingerprint,
    quoteFingerprint: input.quoteFingerprint,
    payer: input.payer.toLowerCase(),
    network: input.network,
    asset: input.asset.toLowerCase(),
    amountAtomic: input.amountAtomic,
    payTo: input.payTo.toLowerCase(),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function emptySnapshot(): DurableAuthConsumptionSnapshot {
  return { version: DURABLE_AUTH_CONSUMPTION_VERSION, records: [] };
}

function normalizeRecord(
  raw: Record<string, unknown>,
): DurableAuthConsumptionRecord {
  const status =
    raw.status === "reserved" ||
    raw.status === "consumed" ||
    raw.status === "abandoned"
      ? raw.status
      : raw.consumedAt
        ? "consumed"
        : "consumed";
  // Legacy v1.0 rows were write-on-consume only → treat as consumed.
  const reservedAt =
    typeof raw.reservedAt === "string"
      ? raw.reservedAt
      : typeof raw.consumedAt === "string"
        ? raw.consumedAt
        : new Date(0).toISOString();
  return {
    consumptionKey: String(raw.consumptionKey ?? ""),
    status: status === "reserved" && !raw.consumedAt ? "reserved" : status,
    approvalFingerprint: String(raw.approvalFingerprint ?? ""),
    quoteFingerprint: String(raw.quoteFingerprint ?? ""),
    attemptId: String(raw.attemptId ?? ""),
    sessionId: String(raw.sessionId ?? ""),
    payer: String(raw.payer ?? ""),
    nonce: typeof raw.nonce === "string" ? raw.nonce : null,
    reservedAt,
    consumedAt:
      typeof raw.consumedAt === "string"
        ? raw.consumedAt
        : status === "consumed"
          ? reservedAt
          : null,
    abandonedAt: typeof raw.abandonedAt === "string" ? raw.abandonedAt : null,
    notes: Array.isArray(raw.notes)
      ? raw.notes.map((n) => String(n))
      : ["d12.3a1-durable-auth"],
  };
}

function readSnapshot(path: string): DurableAuthConsumptionSnapshot {
  if (!existsSync(path)) return emptySnapshot();
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as {
      version?: string;
      records?: unknown[];
    };
    if (
      (parsed.version !== DURABLE_AUTH_CONSUMPTION_VERSION &&
        parsed.version !== "1.0") ||
      !Array.isArray(parsed.records)
    ) {
      throw new Error("bad shape");
    }
    for (const row of parsed.records) {
      const r = row as Record<string, unknown>;
      if (
        "signature" in r ||
        "paymentSignature" in r ||
        "paymentSignatureHeader" in r
      ) {
        throw new DurableAuthConsumptionError(
          "SIGNATURE_STORAGE_FORBIDDEN",
          "durable auth store must never contain reusable signatures",
        );
      }
    }
    return {
      version: DURABLE_AUTH_CONSUMPTION_VERSION,
      records: parsed.records.map((r) =>
        normalizeRecord(r as Record<string, unknown>),
      ),
    };
  } catch (err) {
    if (err instanceof DurableAuthConsumptionError) throw err;
    throw new DurableAuthConsumptionError(
      "CORRUPT_STORE",
      `durable auth consumption store unreadable: ${path}`,
    );
  }
}

function atomicWrite(path: string, snapshot: DurableAuthConsumptionSnapshot): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}

function findByKey(
  snap: DurableAuthConsumptionSnapshot,
  consumptionKey: string,
): DurableAuthConsumptionRecord | undefined {
  return snap.records.find((r) => r.consumptionKey === consumptionKey);
}

export type DurableAuthConsumptionStore = {
  readonly kind: "file-local";
  readonly durableAcrossRestart: true;
  readonly path: string;
  isReserved(consumptionKey: string): boolean;
  isConsumed(consumptionKey: string): boolean;
  assertAvailableForPrep(consumptionKey: string): void;
  assertNotConsumed(consumptionKey: string): void;
  /** Durable pre-sign reservation — call BEFORE issuing typed-data to client. */
  reserve(input: {
    readonly consumptionKey: string;
    readonly approvalFingerprint: string;
    readonly quoteFingerprint: string;
    readonly attemptId: string;
    readonly sessionId: string;
    readonly payer: string;
    readonly nonce?: string | null;
    readonly notes?: readonly string[];
  }): DurableAuthConsumptionRecord;
  /** Promote reserved → consumed after crypto-verified complete (no signature stored). */
  consume(input: {
    readonly consumptionKey: string;
    readonly approvalFingerprint: string;
    readonly quoteFingerprint: string;
    readonly attemptId: string;
    readonly sessionId: string;
    readonly payer: string;
    readonly nonce?: string | null;
    readonly notes?: readonly string[];
  }): DurableAuthConsumptionRecord;
  /** Fail-closed abandon (cancel / expiry) — blocks reuse after restart. */
  abandon(input: {
    readonly consumptionKey: string;
    readonly note?: string;
  }): DurableAuthConsumptionRecord;
  list(): readonly DurableAuthConsumptionRecord[];
  hasNonce(nonce: string): boolean;
};

/**
 * Open (or create) a file-backed durable reservation/consumption store.
 * Survives process restart within the same filesystem path.
 */
export function openDurableAuthConsumptionStore(
  path: string,
): DurableAuthConsumptionStore {
  return {
    kind: "file-local",
    durableAcrossRestart: true,
    path,
    isReserved(consumptionKey) {
      const hit = findByKey(readSnapshot(path), consumptionKey);
      return hit?.status === "reserved";
    },
    isConsumed(consumptionKey) {
      const hit = findByKey(readSnapshot(path), consumptionKey);
      return hit?.status === "consumed" || hit?.status === "abandoned";
    },
    assertAvailableForPrep(consumptionKey) {
      const hit = findByKey(readSnapshot(path), consumptionKey);
      if (!hit) return;
      if (hit.status === "reserved") {
        throw new DurableAuthConsumptionError(
          "ALREADY_RESERVED",
          `authorization already reserved at ${hit.reservedAt} (session ${hit.sessionId}) — concurrent prep blocked; restart cannot reopen`,
        );
      }
      throw new DurableAuthConsumptionError(
        "ALREADY_CONSUMED",
        `authorization already ${hit.status} at ${hit.consumedAt ?? hit.abandonedAt} (session ${hit.sessionId}) — restart cannot reopen`,
      );
    },
    assertNotConsumed(consumptionKey) {
      // Back-compat alias used by D12.2-B call sites — now includes reserved.
      this.assertAvailableForPrep(consumptionKey);
    },
    reserve(input) {
      const snap = readSnapshot(path);
      const existing = findByKey(snap, input.consumptionKey);
      if (existing) {
        if (existing.status === "reserved") {
          throw new DurableAuthConsumptionError(
            "ALREADY_RESERVED",
            `authorization already reserved (session ${existing.sessionId})`,
          );
        }
        throw new DurableAuthConsumptionError(
          "ALREADY_CONSUMED",
          `authorization already ${existing.status} (session ${existing.sessionId})`,
        );
      }
      if (input.nonce) {
        const nonceHit = snap.records.find(
          (r) =>
            typeof r.nonce === "string" &&
            r.nonce.toLowerCase() === input.nonce!.toLowerCase(),
        );
        if (nonceHit) {
          throw new DurableAuthConsumptionError(
            "ALREADY_CONSUMED",
            `nonce already recorded (replay) by session ${nonceHit.sessionId}`,
          );
        }
      }
      const now = new Date().toISOString();
      const record: DurableAuthConsumptionRecord = {
        consumptionKey: input.consumptionKey,
        status: "reserved",
        approvalFingerprint: input.approvalFingerprint,
        quoteFingerprint: input.quoteFingerprint,
        attemptId: input.attemptId,
        sessionId: input.sessionId,
        payer: input.payer,
        nonce: input.nonce ?? null,
        reservedAt: now,
        consumedAt: null,
        abandonedAt: null,
        notes: input.notes ?? ["d12.3a1-durable-pre-sign-reservation"],
      };
      atomicWrite(path, {
        version: DURABLE_AUTH_CONSUMPTION_VERSION,
        records: [...snap.records, record],
      });
      return record;
    },
    consume(input) {
      const snap = readSnapshot(path);
      const existing = findByKey(snap, input.consumptionKey);
      if (existing?.status === "consumed" || existing?.status === "abandoned") {
        throw new DurableAuthConsumptionError(
          "ALREADY_CONSUMED",
          `authorization already ${existing.status} (session ${existing.sessionId})`,
        );
      }
      if (input.nonce) {
        const nonceHit = snap.records.find(
          (r) =>
            r.consumptionKey !== input.consumptionKey &&
            typeof r.nonce === "string" &&
            r.nonce.toLowerCase() === input.nonce!.toLowerCase(),
        );
        if (nonceHit) {
          throw new DurableAuthConsumptionError(
            "ALREADY_CONSUMED",
            `nonce already consumed (replay) by session ${nonceHit.sessionId}`,
          );
        }
      }
      const now = new Date().toISOString();
      if (existing?.status === "reserved") {
        if (
          existing.sessionId !== input.sessionId ||
          existing.attemptId !== input.attemptId
        ) {
          throw new DurableAuthConsumptionError(
            "ALREADY_RESERVED",
            `reserved by different session ${existing.sessionId} — cannot consume`,
          );
        }
        const record: DurableAuthConsumptionRecord = {
          ...existing,
          status: "consumed",
          nonce: input.nonce ?? existing.nonce,
          consumedAt: now,
          notes: [
            ...existing.notes,
            ...(input.notes ?? ["d12.3a1-durable-consume-after-verify"]),
          ],
        };
        atomicWrite(path, {
          version: DURABLE_AUTH_CONSUMPTION_VERSION,
          records: snap.records.map((r) =>
            r.consumptionKey === input.consumptionKey ? record : r,
          ),
        });
        return record;
      }
      // Back-compat: allow consume without prior reserve (legacy D12.2-B tests).
      const record: DurableAuthConsumptionRecord = {
        consumptionKey: input.consumptionKey,
        status: "consumed",
        approvalFingerprint: input.approvalFingerprint,
        quoteFingerprint: input.quoteFingerprint,
        attemptId: input.attemptId,
        sessionId: input.sessionId,
        payer: input.payer,
        nonce: input.nonce ?? null,
        reservedAt: now,
        consumedAt: now,
        abandonedAt: null,
        notes: input.notes ?? ["d12.2b-durable-one-shot"],
      };
      atomicWrite(path, {
        version: DURABLE_AUTH_CONSUMPTION_VERSION,
        records: [...snap.records, record],
      });
      return record;
    },
    abandon(input) {
      const snap = readSnapshot(path);
      const existing = findByKey(snap, input.consumptionKey);
      if (!existing) {
        throw new DurableAuthConsumptionError(
          "MISSING_KEY",
          `no reservation to abandon for ${input.consumptionKey}`,
        );
      }
      if (existing.status !== "reserved") {
        throw new DurableAuthConsumptionError(
          "ALREADY_CONSUMED",
          `cannot abandon ${existing.status} record`,
        );
      }
      const now = new Date().toISOString();
      const record: DurableAuthConsumptionRecord = {
        ...existing,
        status: "abandoned",
        abandonedAt: now,
        notes: [
          ...existing.notes,
          input.note ?? "d12.3a1-reservation-abandoned-fail-closed",
        ],
      };
      atomicWrite(path, {
        version: DURABLE_AUTH_CONSUMPTION_VERSION,
        records: snap.records.map((r) =>
          r.consumptionKey === input.consumptionKey ? record : r,
        ),
      });
      return record;
    },
    list() {
      return readSnapshot(path).records;
    },
    hasNonce(nonce) {
      const lower = nonce.toLowerCase();
      return readSnapshot(path).records.some(
        (r) => typeof r.nonce === "string" && r.nonce.toLowerCase() === lower,
      );
    },
  };
}

export function defaultDurableAuthConsumptionPath(repoRoot = process.cwd()): string {
  return join(repoRoot, ".tmp", "d12.3a1-durable-auth-consumption.json");
}

export function resetDurableAuthConsumptionStoreForTests(path: string): void {
  atomicWrite(path, emptySnapshot());
}
