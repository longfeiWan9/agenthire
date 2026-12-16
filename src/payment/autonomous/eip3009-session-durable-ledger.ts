/**
 * D15.3-D4D-F — Persistent one-shot authorization ledger for EIP-3009 sessions.
 * Consume is atomic on disk BEFORE a signature may be issued.
 * NO real session keys stored here.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { SessionPolicy, SessionState } from "./eip3009-session-signer.ts";
import {
  assertRuntimeStateInitialized,
  defaultEip3009RuntimeStateDir,
  ensureRuntimeStateScaffold,
  runtimeLedgerDir,
  tryExclusiveCreate,
} from "./eip3009-session-runtime-state.ts";

export const EIP3009_DURABLE_LEDGER_VERSION =
  "d153d4d-f2-eip3009-durable-ledger@2" as const;

export type DurableLedgerRecord = {
  readonly version: typeof EIP3009_DURABLE_LEDGER_VERSION;
  readonly sessionId: string;
  readonly policy: {
    readonly chainId: number;
    readonly token: `0x${string}`;
    readonly recipient: `0x${string}`;
    readonly maxAmount: string;
    readonly expiresAtUnix: number;
    readonly oneShot: true;
  };
  readonly state: SessionState;
  readonly attemptId: string | null;
  readonly consumedAtUnix: number | null;
  readonly updatedAtIso: string;
  /** Public session address only — NEVER a private key. */
  readonly sessionAddress: `0x${string}` | null;
  readonly note: string;
};

function defaultDir(): string {
  // Production acceptance path: app-support / env override — not docs/.
  return runtimeLedgerDir(defaultEip3009RuntimeStateDir());
}

export function durableLedgerPath(sessionId: string, dir?: string): string {
  return join(dir ?? defaultDir(), `session-ledger-${sessionId}.json`);
}

function consumeMarkerPath(sessionId: string, dir?: string): string {
  return join(dir ?? defaultDir(), `session-ledger-${sessionId}.consume.lock`);
}

function writeAtomic(path: string, value: DurableLedgerRecord): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, path);
}

function serializePolicy(policy: SessionPolicy): DurableLedgerRecord["policy"] {
  return {
    chainId: policy.chainId,
    token: policy.token,
    recipient: policy.recipient,
    maxAmount: policy.maxAmount.toString(),
    expiresAtUnix: policy.expiresAtUnix,
    oneShot: true,
  };
}

/**
 * Create a one-shot ledger record.
 *
 * - Explicit `dir` (tests / throwaway roots): allowed; does not use production state.
 * - Default production ledger path: requires an already-initialized runtime scaffold
 *   OR `initializeRuntime: true`. Missing production state never silently creates a
 *   fresh unconsumed authorization.
 */
export function createDurableLedger(input: {
  readonly sessionId: string;
  readonly policy: SessionPolicy;
  readonly sessionAddress?: `0x${string}` | null;
  readonly dir?: string;
  readonly note?: string;
  readonly initializeRuntime?: boolean;
}): DurableLedgerRecord {
  if (input.dir == null) {
    const root = defaultEip3009RuntimeStateDir();
    if (input.initializeRuntime) {
      ensureRuntimeStateScaffold(root);
    } else {
      const ready = assertRuntimeStateInitialized(root);
      if (!ready.ok) {
        throw new Error(
          `refuse_silent_reauthorize:${ready.reason} — call ensureRuntimeStateScaffold / initializeRuntime explicitly`,
        );
      }
    }
  }
  // Refuse to resurrect a consumed / uncertain ledger as a fresh active one.
  // Plain `disabled` with no attemptId may be re-armed (human recover before hire).
  const existing = readDurableLedger(input.sessionId, input.dir);
  if (
    existing &&
    existing.state !== "active" &&
    existing.state !== "expired"
  ) {
    const rearmableDisabled =
      existing.state === "disabled" && existing.attemptId == null;
    if (!rearmableDisabled) {
      throw new Error(
        `refuse_recreate_terminal_ledger:${existing.state} — create a new sessionId instead`,
      );
    }
  }
  const record: DurableLedgerRecord = {
    version: EIP3009_DURABLE_LEDGER_VERSION,
    sessionId: input.sessionId,
    policy: serializePolicy(input.policy),
    state: "active",
    attemptId: null,
    consumedAtUnix: null,
    updatedAtIso: new Date().toISOString(),
    sessionAddress: input.sessionAddress ?? null,
    note:
      input.note ??
      "Operational one-shot ledger — NOT ERC-7710 contract-enforced periodic ceiling",
  };
  writeAtomic(durableLedgerPath(input.sessionId, input.dir), record);
  return record;
}

export function readDurableLedger(
  sessionId: string,
  dir?: string,
): DurableLedgerRecord | null {
  const path = durableLedgerPath(sessionId, dir);
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as DurableLedgerRecord;
    if (raw.version !== EIP3009_DURABLE_LEDGER_VERSION) return null;
    return refreshExpiry(raw, dir);
  } catch {
    return null;
  }
}

function refreshExpiry(
  record: DurableLedgerRecord,
  dir?: string,
  nowUnix = Math.floor(Date.now() / 1000),
): DurableLedgerRecord {
  if (
    record.state === "active" &&
    nowUnix > record.policy.expiresAtUnix
  ) {
    const next: DurableLedgerRecord = {
      ...record,
      state: "expired",
      updatedAtIso: new Date().toISOString(),
    };
    writeAtomic(durableLedgerPath(record.sessionId, dir), next);
    return next;
  }
  return record;
}

/**
 * Atomically consume the one-shot attempt.
 * Cross-process: exclusive consume marker (O_EXCL) then durable state write.
 * Restart-safe: marker + ledger survive process death.
 */
export function consumeDurableLedger(
  sessionId: string,
  dir?: string,
  nowUnix = Math.floor(Date.now() / 1000),
):
  | { readonly ok: true; readonly record: DurableLedgerRecord }
  | { readonly ok: false; readonly reason: string; readonly record: DurableLedgerRecord | null } {
  const path = durableLedgerPath(sessionId, dir);
  const marker = consumeMarkerPath(sessionId, dir);

  // Production default path: missing/uninitialized runtime fails closed.
  if (dir == null) {
    const ready = assertRuntimeStateInitialized(defaultEip3009RuntimeStateDir());
    if (!ready.ok) {
      return { ok: false, reason: ready.reason, record: null };
    }
  }

  mkdirSync(dirname(path), { recursive: true });

  const current = readDurableLedger(sessionId, dir);
  if (!current) {
    return { ok: false, reason: "ledger_not_found", record: null };
  }
  if (nowUnix > current.policy.expiresAtUnix) {
    const expired = refreshExpiry(current, dir, nowUnix);
    return { ok: false, reason: "session_expired", record: expired };
  }
  if (current.state !== "active") {
    return {
      ok: false,
      reason: `session_not_active:${current.state}`,
      record: current,
    };
  }

  const attemptId = `attempt_${nowUnix}_${Math.random().toString(16).slice(2, 10)}`;
  const wonMarker = tryExclusiveCreate(
    marker,
    `${JSON.stringify({ attemptId, pid: process.pid, at: nowUnix })}\n`,
  );
  if (!wonMarker) {
    return {
      ok: false,
      reason: "concurrent_consume_marker_held",
      record: readDurableLedger(sessionId, dir),
    };
  }

  const again = readDurableLedger(sessionId, dir);
  if (!again || again.state !== "active") {
    return {
      ok: false,
      reason: `session_not_active:${again?.state ?? "missing"}`,
      record: again,
    };
  }

  const next: DurableLedgerRecord = {
    ...again,
    state: "consumed",
    attemptId,
    consumedAtUnix: nowUnix,
    updatedAtIso: new Date().toISOString(),
  };
  writeAtomic(path, next);
  const verified = readDurableLedger(sessionId, dir);
  if (!verified || verified.attemptId !== attemptId) {
    return {
      ok: false,
      reason: "concurrent_consume_lost_race",
      record: verified,
    };
  }
  return { ok: true, record: verified };
}
export function markDurableSubmitted(
  sessionId: string,
  attemptId: string,
  dir?: string,
): DurableLedgerRecord | null {
  const current = readDurableLedger(sessionId, dir);
  if (!current || current.attemptId !== attemptId || current.state !== "consumed") {
    return current;
  }
  const next: DurableLedgerRecord = {
    ...current,
    state: "submitted",
    updatedAtIso: new Date().toISOString(),
  };
  writeAtomic(durableLedgerPath(sessionId, dir), next);
  return next;
}

/**
 * After a settled hire that did not use the whole budget, arm the same ledger
 * again. The original expiresAtUnix is kept. The consume lock is removed so
 * the next hire can consume once more, up to the remaining amount.
 */
export function reopenDurableLedgerForRemainingBudget(
  sessionId: string,
  attemptId: string,
  remainingAtomic: bigint,
  dir?: string,
  nowUnix = Math.floor(Date.now() / 1000),
): DurableLedgerRecord | null {
  const current = readDurableLedger(sessionId, dir);
  if (!current) return null;
  if (current.state === "active" && current.attemptId == null) return current;
  if (
    current.state !== "completed" &&
    current.state !== "submitted" &&
    current.state !== "consumed"
  ) {
    return current;
  }
  if (current.attemptId !== attemptId) return current;
  if (nowUnix > current.policy.expiresAtUnix) {
    return refreshExpiry(current, dir, nowUnix);
  }
  if (remainingAtomic <= 0n) return current;
  const marker = consumeMarkerPath(sessionId, dir);
  try {
    if (existsSync(marker)) unlinkSync(marker);
  } catch {
    return current;
  }
  const cap = BigInt(current.policy.maxAmount);
  const nextMax = remainingAtomic < cap ? remainingAtomic : cap;
  const next: DurableLedgerRecord = {
    ...current,
    policy: { ...current.policy, maxAmount: nextMax.toString() },
    state: "active",
    attemptId: null,
    consumedAtUnix: null,
    updatedAtIso: new Date().toISOString(),
    note: `${current.note} | remaining budget kept active until original expiry`,
  };
  writeAtomic(durableLedgerPath(sessionId, dir), next);
  return next;
}

export function markDurableCompleted(
  sessionId: string,
  attemptId: string,
  dir?: string,
): DurableLedgerRecord | null {
  const current = readDurableLedger(sessionId, dir);
  if (!current || current.attemptId !== attemptId) return current;
  const next: DurableLedgerRecord = {
    ...current,
    state: "completed",
    updatedAtIso: new Date().toISOString(),
  };
  writeAtomic(durableLedgerPath(sessionId, dir), next);
  return next;
}

/**
 * Uncertain settlement / timeout: fail closed — allow read-only reconcile only.
 */
export function markDurableUncertainAndDisable(
  sessionId: string,
  attemptId: string,
  dir?: string,
): DurableLedgerRecord | null {
  const current = readDurableLedger(sessionId, dir);
  if (!current) return null;
  if (
    current.attemptId === attemptId ||
    current.state === "submitted" ||
    current.state === "consumed"
  ) {
    const next: DurableLedgerRecord = {
      ...current,
      state: "disabled_uncertain",
      updatedAtIso: new Date().toISOString(),
      note: `${current.note} | uncertain settlement — no auto-retry`,
    };
    writeAtomic(durableLedgerPath(sessionId, dir), next);
    return next;
  }
  return current;
}

export function disableDurableLedger(
  sessionId: string,
  dir?: string,
): DurableLedgerRecord | null {
  const current = readDurableLedger(sessionId, dir);
  if (!current) return null;
  const next: DurableLedgerRecord = {
    ...current,
    state: "disabled",
    updatedAtIso: new Date().toISOString(),
  };
  writeAtomic(durableLedgerPath(sessionId, dir), next);
  return next;
}

export function policyFromDurable(
  record: DurableLedgerRecord,
): SessionPolicy {
  return {
    chainId: record.policy.chainId,
    token: record.policy.token,
    recipient: record.policy.recipient,
    maxAmount: BigInt(record.policy.maxAmount),
    expiresAtUnix: record.policy.expiresAtUnix,
    oneShot: true,
  };
}
