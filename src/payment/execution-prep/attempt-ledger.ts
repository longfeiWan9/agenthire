/**
 * D9.2-C C3 — Durable single-attempt ledger (MVP).
 *
 * File-backed, restart-safe, fail-closed. Atomic reserve via temp+rename.
 * One successful reserve per attemptId; one open paid attempt per binding key.
 * Does not perform signing or network I/O.
 */

import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export const ATTEMPT_LEDGER_VERSION = "1.0" as const;

export type AttemptStatus =
  | "reserved"
  | "completed"
  | "failed"
  | "abandoned";

export type AttemptRecord = {
  readonly attemptId: string;
  readonly bindingKey: string;
  readonly providerKey: string;
  readonly endpointUrl: string;
  readonly method: string;
  readonly network: string;
  readonly amountAtomic: string;
  readonly payTo: string;
  readonly asset: string;
  readonly status: AttemptStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly notes: readonly string[];
};

export type AttemptLedgerSnapshot = {
  readonly version: typeof ATTEMPT_LEDGER_VERSION;
  readonly records: readonly AttemptRecord[];
};

export class AttemptLedgerError extends Error {
  readonly code:
    | "DUPLICATE_ATTEMPT"
    | "BINDING_ALREADY_OPEN"
    | "NOT_FOUND"
    | "INVALID_TRANSITION"
    | "CORRUPT_LEDGER";
  constructor(code: AttemptLedgerError["code"], message: string) {
    super(message);
    this.name = "AttemptLedgerError";
    this.code = code;
  }
}

export function bindingKeyFor(input: {
  readonly providerKey: string;
  readonly method: string;
  readonly endpointUrl: string;
  readonly network: string;
  readonly asset: string;
  readonly amountAtomic: string;
  readonly payTo: string;
}): string {
  const canonical = JSON.stringify({
    providerKey: input.providerKey,
    method: input.method,
    endpointUrl: input.endpointUrl,
    network: input.network,
    asset: input.asset.toLowerCase(),
    amountAtomic: input.amountAtomic,
    payTo: input.payTo.toLowerCase(),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function emptySnapshot(): AttemptLedgerSnapshot {
  return { version: ATTEMPT_LEDGER_VERSION, records: [] };
}

function readSnapshot(path: string): AttemptLedgerSnapshot {
  if (!existsSync(path)) return emptySnapshot();
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as AttemptLedgerSnapshot;
    if (parsed.version !== ATTEMPT_LEDGER_VERSION || !Array.isArray(parsed.records)) {
      throw new Error("bad shape");
    }
    return parsed;
  } catch {
    throw new AttemptLedgerError(
      "CORRUPT_LEDGER",
      `attempt ledger unreadable or corrupt: ${path}`,
    );
  }
}

function atomicWrite(path: string, snapshot: AttemptLedgerSnapshot): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}

export type AttemptLedger = {
  readonly path: string;
  list(): readonly AttemptRecord[];
  reserve(input: {
    readonly attemptId?: string;
    readonly providerKey: string;
    readonly method: string;
    readonly endpointUrl: string;
    readonly network: string;
    readonly asset: string;
    readonly amountAtomic: string;
    readonly payTo: string;
    readonly notes?: readonly string[];
  }): AttemptRecord;
  complete(attemptId: string, note?: string): AttemptRecord;
  fail(attemptId: string, note?: string): AttemptRecord;
  abandon(attemptId: string, note?: string): AttemptRecord;
};

function transition(
  path: string,
  attemptId: string,
  next: AttemptStatus,
  note?: string,
): AttemptRecord {
  const snap = readSnapshot(path);
  const idx = snap.records.findIndex((r) => r.attemptId === attemptId);
  if (idx < 0) {
    throw new AttemptLedgerError("NOT_FOUND", `attempt ${attemptId} not found`);
  }
  const current = snap.records[idx]!;
  if (current.status !== "reserved") {
    throw new AttemptLedgerError(
      "INVALID_TRANSITION",
      `cannot move ${current.status} → ${next}`,
    );
  }
  const updated: AttemptRecord = {
    ...current,
    status: next,
    updatedAt: new Date().toISOString(),
    notes: note ? [...current.notes, note] : current.notes,
  };
  const records = snap.records.slice();
  records[idx] = updated;
  atomicWrite(path, { version: ATTEMPT_LEDGER_VERSION, records });
  return updated;
}

export function openAttemptLedger(path: string): AttemptLedger {
  return {
    path,
    list() {
      return readSnapshot(path).records;
    },
    reserve(input) {
      const snap = readSnapshot(path);
      const attemptId = input.attemptId ?? randomUUID();
      if (snap.records.some((r) => r.attemptId === attemptId)) {
        throw new AttemptLedgerError(
          "DUPLICATE_ATTEMPT",
          `attemptId already exists: ${attemptId}`,
        );
      }
      const key = bindingKeyFor(input);
      const open = snap.records.find(
        (r) => r.bindingKey === key && r.status === "reserved",
      );
      if (open) {
        throw new AttemptLedgerError(
          "BINDING_ALREADY_OPEN",
          `binding already has reserved attempt ${open.attemptId}`,
        );
      }
      const now = new Date().toISOString();
      const record: AttemptRecord = {
        attemptId,
        bindingKey: key,
        providerKey: input.providerKey,
        endpointUrl: input.endpointUrl,
        method: input.method,
        network: input.network,
        amountAtomic: input.amountAtomic,
        payTo: input.payTo,
        asset: input.asset,
        status: "reserved",
        createdAt: now,
        updatedAt: now,
        notes: input.notes ?? [],
      };
      atomicWrite(path, {
        version: ATTEMPT_LEDGER_VERSION,
        records: [...snap.records, record],
      });
      return record;
    },
    complete(attemptId, note) {
      return transition(path, attemptId, "completed", note);
    },
    fail(attemptId, note) {
      return transition(path, attemptId, "failed", note);
    },
    abandon(attemptId, note) {
      return transition(path, attemptId, "abandoned", note);
    },
  };
}

/** Default relative ledger path for local MVP dry-runs (gitignored via tmp). */
export function defaultAttemptLedgerPath(cwd = process.cwd()): string {
  return join(cwd, ".agenthire", "attempt-ledger.json");
}

export function resetAttemptLedgerForTests(path: string): void {
  if (existsSync(path)) unlinkSync(path);
}
