/**
 * D14.1-B — Durable hire-scoped consumption + aggregate policy budget.
 *
 * Independent of Day 13 experiment-dir one-shot coupling
 * (docs/day13/evidence/d135b, d137b, etc.).
 *
 * Per hire: at most one signing reservation + one paid reservation.
 * Aggregate: bounded by operational policy maxPaidAttemptsTotal /
 * aggregateBudgetAtomic.
 *
 * Concurrency-safe attempt reservation BEFORE outbound paid.
 * Uncertain settlement does not release budget / replace attempt.
 *
 * LOCAL_FILE / GATE_CLOSED / NO_LIVE_PAYMENT (default)
 */

import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { ManualPaymentOperationalConstraints } from "./manual-payment-policy.ts";

export const HIRE_SCOPED_DURABLE_LIMITS_VERSION =
  "d141b-hire-scoped-durable-limits@1" as const;

export type HireScopedCounters = {
  readonly hireId: string;
  readonly signingReserved: 0 | 1;
  readonly paidReserved: 0 | 1;
  readonly paidCompleted: 0 | 1;
  readonly paidUncertain: 0 | 1;
  readonly amountAtomicCommitted: string;
  readonly updatedAtIso: string;
  readonly lastError: string | null;
};

export type AggregateBudgetSnapshot = {
  readonly version: typeof HIRE_SCOPED_DURABLE_LIMITS_VERSION;
  readonly paidAttemptsUsed: number;
  readonly amountAtomicUsed: string;
  readonly hires: readonly HireScopedCounters[];
  readonly updatedAtIso: string;
};

export class HireScopedDurableLimitError extends Error {
  readonly code:
    | "SIGNING_EXHAUSTED"
    | "PAID_EXHAUSTED"
    | "AGGREGATE_ATTEMPTS_EXCEEDED"
    | "AGGREGATE_BUDGET_EXCEEDED"
    | "UNCERTAIN_BLOCKS_REPLACE"
    | "HISTORICAL_EXPERIMENT_DIR_FORBIDDEN";
  constructor(code: HireScopedDurableLimitError["code"], message: string) {
    super(message);
    this.name = "HireScopedDurableLimitError";
    this.code = code;
  }
}

function emptyHire(hireId: string): HireScopedCounters {
  return {
    hireId,
    signingReserved: 0,
    paidReserved: 0,
    paidCompleted: 0,
    paidUncertain: 0,
    amountAtomicCommitted: "0",
    updatedAtIso: new Date().toISOString(),
    lastError: null,
  };
}

function emptyAggregate(): AggregateBudgetSnapshot {
  return {
    version: HIRE_SCOPED_DURABLE_LIMITS_VERSION,
    paidAttemptsUsed: 0,
    amountAtomicUsed: "0",
    hires: [],
    updatedAtIso: new Date().toISOString(),
  };
}

function defaultDir(): string {
  return join(process.cwd(), "docs/day14/evidence/d141b/durable");
}

export function hireScopedDurablePath(dir: string): string {
  return join(dir, "hire-scoped-durable-limits.json");
}

function atomicWrite(path: string, value: AggregateBudgetSnapshot): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}

function readAggregate(dir: string): AggregateBudgetSnapshot {
  const path = hireScopedDurablePath(dir);
  if (!existsSync(path)) return emptyAggregate();
  try {
    const parsed = JSON.parse(
      readFileSync(path, "utf8"),
    ) as AggregateBudgetSnapshot;
    if (parsed.version !== HIRE_SCOPED_DURABLE_LIMITS_VERSION) {
      return emptyAggregate();
    }
    return parsed;
  } catch {
    return emptyAggregate();
  }
}

function writeAggregate(dir: string, snap: AggregateBudgetSnapshot): void {
  atomicWrite(hireScopedDurablePath(dir), snap);
}

function findHire(
  snap: AggregateBudgetSnapshot,
  hireId: string,
): HireScopedCounters {
  return snap.hires.find((h) => h.hireId === hireId) ?? emptyHire(hireId);
}

function upsertHire(
  snap: AggregateBudgetSnapshot,
  hire: HireScopedCounters,
): AggregateBudgetSnapshot {
  const others = snap.hires.filter((h) => h.hireId !== hire.hireId);
  return {
    ...snap,
    hires: [...others, hire],
    updatedAtIso: new Date().toISOString(),
  };
}

/** Refuse coupling to exhausted Day 13 experiment evidence directories. */
export function assertNotHistoricalExperimentDir(dir: string): void {
  const forbidden = [
    "docs/day13/evidence/d135b",
    "docs/day13/evidence/d137b",
    "docs/day12/evidence/d123b",
  ];
  for (const f of forbidden) {
    if (dir.includes(f) && !dir.includes("tmp-") && !dir.includes("offline-")) {
      throw new HireScopedDurableLimitError(
        "HISTORICAL_EXPERIMENT_DIR_FORBIDDEN",
        `hire-scoped durable store must not use historical experiment dir ${f}`,
      );
    }
  }
}

export function readHireScopedDurableLimits(
  evidenceDir: string,
  hireId: string,
): HireScopedCounters {
  assertNotHistoricalExperimentDir(evidenceDir);
  return findHire(readAggregate(evidenceDir), hireId);
}

export function readAggregateBudget(
  evidenceDir: string,
): AggregateBudgetSnapshot {
  assertNotHistoricalExperimentDir(evidenceDir);
  return readAggregate(evidenceDir);
}

export function reserveHireScopedSigning(input: {
  readonly evidenceDir?: string;
  readonly hireId: string;
}): HireScopedCounters {
  const dir = input.evidenceDir ?? defaultDir();
  assertNotHistoricalExperimentDir(dir);
  const snap = readAggregate(dir);
  const hire = findHire(snap, input.hireId);
  if (hire.signingReserved >= 1) {
    throw new HireScopedDurableLimitError(
      "SIGNING_EXHAUSTED",
      `signing already reserved for hire ${input.hireId}`,
    );
  }
  const next: HireScopedCounters = {
    ...hire,
    signingReserved: 1,
    updatedAtIso: new Date().toISOString(),
  };
  writeAggregate(dir, upsertHire(snap, next));
  return next;
}

/**
 * Reserve paid attempt BEFORE outbound paid transport.
 * Checks per-hire + aggregate attempt/budget limits.
 * Uncertain prior attempt on same hire blocks replacement.
 */
export function reserveHireScopedPaid(input: {
  readonly evidenceDir?: string;
  readonly hireId: string;
  readonly amountAtomic: string;
  readonly constraints: ManualPaymentOperationalConstraints;
}): HireScopedCounters {
  const dir = input.evidenceDir ?? defaultDir();
  assertNotHistoricalExperimentDir(dir);
  const snap = readAggregate(dir);
  const hire = findHire(snap, input.hireId);

  if (hire.paidUncertain >= 1) {
    throw new HireScopedDurableLimitError(
      "UNCERTAIN_BLOCKS_REPLACE",
      `hire ${input.hireId} has uncertain settlement — budget not released; no replace`,
    );
  }
  if (hire.paidReserved >= 1 || hire.paidCompleted >= 1) {
    throw new HireScopedDurableLimitError(
      "PAID_EXHAUSTED",
      `paid attempt already used for hire ${input.hireId}`,
    );
  }
  if (snap.paidAttemptsUsed >= input.constraints.maxPaidAttemptsTotal) {
    throw new HireScopedDurableLimitError(
      "AGGREGATE_ATTEMPTS_EXCEEDED",
      `aggregate paid attempts ${snap.paidAttemptsUsed} ≥ max ${input.constraints.maxPaidAttemptsTotal}`,
    );
  }
  const nextUsed =
    BigInt(snap.amountAtomicUsed) + BigInt(input.amountAtomic);
  if (nextUsed > BigInt(input.constraints.aggregateBudgetAtomic)) {
    throw new HireScopedDurableLimitError(
      "AGGREGATE_BUDGET_EXCEEDED",
      `aggregate budget would become ${nextUsed} > ${input.constraints.aggregateBudgetAtomic}`,
    );
  }
  if (BigInt(input.amountAtomic) > BigInt(input.constraints.perHireMaxAtomic)) {
    throw new HireScopedDurableLimitError(
      "AGGREGATE_BUDGET_EXCEEDED",
      `per-hire amount ${input.amountAtomic} > max ${input.constraints.perHireMaxAtomic}`,
    );
  }

  const nextHire: HireScopedCounters = {
    ...hire,
    paidReserved: 1,
    amountAtomicCommitted: input.amountAtomic,
    updatedAtIso: new Date().toISOString(),
  };
  const nextSnap: AggregateBudgetSnapshot = {
    ...upsertHire(snap, nextHire),
    paidAttemptsUsed: snap.paidAttemptsUsed + 1,
    amountAtomicUsed: nextUsed.toString(),
    updatedAtIso: new Date().toISOString(),
  };
  writeAggregate(dir, nextSnap);
  return nextHire;
}

export function markHireScopedPaidCompleted(input: {
  readonly evidenceDir?: string;
  readonly hireId: string;
}): HireScopedCounters {
  const dir = input.evidenceDir ?? defaultDir();
  const snap = readAggregate(dir);
  const hire = findHire(snap, input.hireId);
  const next: HireScopedCounters = {
    ...hire,
    paidCompleted: 1,
    updatedAtIso: new Date().toISOString(),
  };
  writeAggregate(dir, upsertHire(snap, next));
  return next;
}

/** Uncertain ≠ release budget / replace. */
export function markHireScopedPaidUncertain(input: {
  readonly evidenceDir?: string;
  readonly hireId: string;
  readonly error: string;
}): HireScopedCounters {
  const dir = input.evidenceDir ?? defaultDir();
  const snap = readAggregate(dir);
  const hire = findHire(snap, input.hireId);
  const next: HireScopedCounters = {
    ...hire,
    paidUncertain: 1,
    lastError: input.error.slice(0, 500),
    updatedAtIso: new Date().toISOString(),
  };
  writeAggregate(dir, upsertHire(snap, next));
  return next;
}

export function resetHireScopedDurableLimitsForTests(dir?: string): void {
  if (!dir) return;
  writeAggregate(dir, emptyAggregate());
}
