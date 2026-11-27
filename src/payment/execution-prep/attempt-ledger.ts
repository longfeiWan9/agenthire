/**
 * D9.2-C / D9.3-A — Durable single-attempt ledger (MVP).
 *
 * File-backed, restart-safe, fail-closed. Atomic reserve via temp+rename.
 * D9.3-A: exclusive wx lock files keyed by approval+binding; concurrent-safe.
 */

import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export const ATTEMPT_LEDGER_VERSION = "1.1" as const;

export type AttemptStatus =
  | "reserved"
  | "completed"
  | "failed"
  | "abandoned";

export type AttemptRecord = {
  readonly attemptId: string;
  readonly bindingKey: string;
  readonly approvalFingerprint: string;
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
    | "APPROVAL_LOCK_HELD"
    | "NOT_FOUND"
    | "INVALID_TRANSITION"
    | "CORRUPT_LEDGER"
    | "MISSING_APPROVAL_FINGERPRINT";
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
  readonly approvalFingerprint: string;
}): string {
  if (!input.approvalFingerprint || input.approvalFingerprint.length < 8) {
    throw new AttemptLedgerError(
      "MISSING_APPROVAL_FINGERPRINT",
      "approvalFingerprint required for exclusive attempt reservation",
    );
  }
  const canonical = JSON.stringify({
    approvalFingerprint: input.approvalFingerprint,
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
    if (
      (parsed.version !== ATTEMPT_LEDGER_VERSION && parsed.version !== "1.0") ||
      !Array.isArray(parsed.records)
    ) {
      throw new Error("bad shape");
    }
    return {
      version: ATTEMPT_LEDGER_VERSION,
      records: parsed.records.map((r) => {
        const row = r as AttemptRecord;
        return {
          ...row,
          approvalFingerprint:
            typeof row.approvalFingerprint === "string" &&
            row.approvalFingerprint.length > 0
              ? row.approvalFingerprint
              : "legacy-missing",
        };
      }),
    };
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

/** wx-style exclusive create for a lock file (O_CREAT|O_EXCL). */
export function exclusiveCreateFile(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  let fd: number;
  try {
    fd = openSync(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      0o600,
    );
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: string }).code)
        : "";
    if (code === "EEXIST") {
      throw new AttemptLedgerError(
        "APPROVAL_LOCK_HELD",
        `APPROVAL_LOCK_HELD: exclusive lock exists: ${path}`,
      );
    }
    throw err;
  }
  try {
    writeFileSync(fd, contents, "utf8");
  } finally {
    closeSync(fd);
  }
}

export type AttemptLedger = {
  readonly path: string;
  readonly locksDir: string;
  list(): readonly AttemptRecord[];
  reserve(input: {
    readonly attemptId?: string;
    readonly approvalFingerprint: string;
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
  locksDir: string,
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
  // Release exclusive lock file on terminal transition.
  const lockPath = join(locksDir, `${current.bindingKey}.lock`);
  if (existsSync(lockPath)) {
    try {
      unlinkSync(lockPath);
    } catch {
      // fail-closed on reserve is enough; terminal cleanup best-effort
    }
  }
  return updated;
}

export function openAttemptLedger(path: string): AttemptLedger {
  const locksDir = join(dirname(path), "attempt-locks");
  return {
    path,
    locksDir,
    list() {
      return readSnapshot(path).records;
    },
    reserve(input) {
      const key = bindingKeyFor(input);
      const lockPath = join(locksDir, `${key}.lock`);
      // Exclusive wx create first — concurrent callers fail closed.
      exclusiveCreateFile(
        lockPath,
        JSON.stringify(
          {
            bindingKey: key,
            approvalFingerprint: input.approvalFingerprint,
            createdAt: new Date().toISOString(),
          },
          null,
          2,
        ) + "\n",
      );

      try {
        const snap = readSnapshot(path);
        const attemptId = input.attemptId ?? randomUUID();
        if (snap.records.some((r) => r.attemptId === attemptId)) {
          throw new AttemptLedgerError(
            "DUPLICATE_ATTEMPT",
            `attemptId already exists: ${attemptId}`,
          );
        }
        const open = snap.records.find(
          (r) => r.bindingKey === key && r.status === "reserved",
        );
        if (open) {
          throw new AttemptLedgerError(
            "BINDING_ALREADY_OPEN",
            `binding already has reserved attempt ${open.attemptId}`,
          );
        }
        // Also refuse if a prior completed/failed attempt already consumed this
        // approval+binding (one-shot).
        const consumed = snap.records.find(
          (r) =>
            r.bindingKey === key &&
            (r.status === "completed" || r.status === "failed"),
        );
        if (consumed) {
          throw new AttemptLedgerError(
            "BINDING_ALREADY_OPEN",
            `binding already consumed by attempt ${consumed.attemptId}`,
          );
        }
        const now = new Date().toISOString();
        const record: AttemptRecord = {
          attemptId,
          bindingKey: key,
          approvalFingerprint: input.approvalFingerprint,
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
      } catch (err) {
        // If reservation fails after lock create, release lock so retries can proceed
        // only when appropriate (duplicate/open still fail).
        if (existsSync(lockPath)) {
          try {
            unlinkSync(lockPath);
          } catch {
            /* ignore */
          }
        }
        throw err;
      }
    },
    complete(attemptId, note) {
      return transition(path, locksDir, attemptId, "completed", note);
    },
    fail(attemptId, note) {
      return transition(path, locksDir, attemptId, "failed", note);
    },
    abandon(attemptId, note) {
      return transition(path, locksDir, attemptId, "abandoned", note);
    },
  };
}

export function defaultAttemptLedgerPath(cwd = process.cwd()): string {
  return join(cwd, ".agenthire", "attempt-ledger.json");
}

export function resetAttemptLedgerForTests(path: string): void {
  if (existsSync(path)) unlinkSync(path);
  const locksDir = join(dirname(path), "attempt-locks");
  if (existsSync(locksDir)) {
    try {
      for (const name of readdirSync(locksDir)) {
        unlinkSync(join(locksDir, name));
      }
    } catch {
      /* ignore */
    }
  }
}
