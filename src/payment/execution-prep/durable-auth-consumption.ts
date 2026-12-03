/**
 * D12.2-B — Minimal file-backed durable one-shot authorization consumption.
 *
 * Restart-safe: a consumed approval/binding cannot be reopened after process
 * death. Does not claim multi-instance / Redis / Postgres durability.
 * Deferred ExactEvmScheme continuation remains process-local.
 *
 * NO_REDIS / NO_POSTGRES / LOCAL_FILE_ONLY / GATE_CLOSED.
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

export const DURABLE_AUTH_CONSUMPTION_VERSION = "1.0" as const;

export type DurableAuthConsumptionRecord = {
  readonly consumptionKey: string;
  readonly approvalFingerprint: string;
  readonly quoteFingerprint: string;
  readonly attemptId: string;
  readonly sessionId: string;
  readonly payer: string;
  readonly nonce: string | null;
  readonly consumedAt: string;
  readonly notes: readonly string[];
};

export type DurableAuthConsumptionSnapshot = {
  readonly version: typeof DURABLE_AUTH_CONSUMPTION_VERSION;
  readonly records: readonly DurableAuthConsumptionRecord[];
};

export class DurableAuthConsumptionError extends Error {
  readonly code: "ALREADY_CONSUMED" | "CORRUPT_STORE" | "MISSING_KEY";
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

function readSnapshot(path: string): DurableAuthConsumptionSnapshot {
  if (!existsSync(path)) return emptySnapshot();
  try {
    const parsed = JSON.parse(
      readFileSync(path, "utf8"),
    ) as DurableAuthConsumptionSnapshot;
    if (
      parsed.version !== DURABLE_AUTH_CONSUMPTION_VERSION ||
      !Array.isArray(parsed.records)
    ) {
      throw new Error("bad shape");
    }
    return parsed;
  } catch {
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

export type DurableAuthConsumptionStore = {
  readonly kind: "file-local";
  readonly durableAcrossRestart: true;
  readonly path: string;
  isConsumed(consumptionKey: string): boolean;
  assertNotConsumed(consumptionKey: string): void;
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
  list(): readonly DurableAuthConsumptionRecord[];
  hasNonce(nonce: string): boolean;
};

/**
 * Open (or create) a file-backed durable consumption store.
 * Survives process restart within the same filesystem path.
 */
export function openDurableAuthConsumptionStore(
  path: string,
): DurableAuthConsumptionStore {
  return {
    kind: "file-local",
    durableAcrossRestart: true,
    path,
    isConsumed(consumptionKey) {
      return readSnapshot(path).records.some(
        (r) => r.consumptionKey === consumptionKey,
      );
    },
    assertNotConsumed(consumptionKey) {
      const hit = readSnapshot(path).records.find(
        (r) => r.consumptionKey === consumptionKey,
      );
      if (hit) {
        throw new DurableAuthConsumptionError(
          "ALREADY_CONSUMED",
          `authorization already consumed at ${hit.consumedAt} (session ${hit.sessionId}) — restart cannot reopen`,
        );
      }
    },
    consume(input) {
      const snap = readSnapshot(path);
      const existing = snap.records.find(
        (r) => r.consumptionKey === input.consumptionKey,
      );
      if (existing) {
        throw new DurableAuthConsumptionError(
          "ALREADY_CONSUMED",
          `authorization already consumed (session ${existing.sessionId})`,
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
            `nonce already consumed (replay) by session ${nonceHit.sessionId}`,
          );
        }
      }
      const record: DurableAuthConsumptionRecord = {
        consumptionKey: input.consumptionKey,
        approvalFingerprint: input.approvalFingerprint,
        quoteFingerprint: input.quoteFingerprint,
        attemptId: input.attemptId,
        sessionId: input.sessionId,
        payer: input.payer,
        nonce: input.nonce ?? null,
        consumedAt: new Date().toISOString(),
        notes: input.notes ?? ["d12.2b-durable-one-shot"],
      };
      atomicWrite(path, {
        version: DURABLE_AUTH_CONSUMPTION_VERSION,
        records: [...snap.records, record],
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
  return join(repoRoot, ".tmp", "d12.2b-durable-auth-consumption.json");
}

export function resetDurableAuthConsumptionStoreForTests(path: string): void {
  atomicWrite(path, emptySnapshot());
}
