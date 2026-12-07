/**
 * D14.1-C — Durable acceptance activation (fail-closed).
 *
 * Env AGENTHIRE_MANUAL_PAYMENT_POLICY=acceptance alone does NOT activate.
 * Activation requires an explicit durable record: unique policy id, bound
 * PO payer, ≤30min server-side expiry, no auto-renew.
 *
 * Isolated-test must never read this as live payment authorization.
 * Default / missing / expired / revoked → CLOSED.
 *
 * NO_AUTO_RENEW / FAIL_CLOSED / OPTION_B_INACTIVE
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
import { getAddress, isAddressEqual } from "viem";

export const ACCEPTANCE_ACTIVATION_VERSION =
  "d141c-acceptance-activation@1" as const;

export const D141C_ACCEPTANCE_POLICY_LABEL =
  "D14.1-C live product acceptance" as const;

export const ACCEPTANCE_MAX_VALIDITY_MS = 30 * 60 * 1000;

export type AcceptanceActivationStatus =
  | "inactive"
  | "active"
  | "expired"
  | "revoked"
  | "closed";

export type AcceptanceActivationRecord = {
  readonly version: typeof ACCEPTANCE_ACTIVATION_VERSION;
  readonly policyId: string;
  readonly label: typeof D141C_ACCEPTANCE_POLICY_LABEL;
  readonly status: AcceptanceActivationStatus;
  readonly boundPayer: `0x${string}`;
  readonly authorizedBy: string;
  readonly authorizedAtIso: string;
  readonly activatedAtIso: string | null;
  readonly expiresAtIso: string | null;
  readonly closedAtIso: string | null;
  readonly closeReason: string | null;
  readonly maxValidityMs: typeof ACCEPTANCE_MAX_VALIDITY_MS;
  readonly autoRenew: false;
  readonly aggregateBudgetAtomic: "2000";
  readonly maxPaidAttemptsTotal: 2;
  readonly perHireMaxAtomic: "1000";
  readonly network: "eip155:8453";
  readonly unpaidNetworkAllowed: boolean;
  readonly liveNetworkPaymentAuthorized: boolean;
  readonly optionBActive: false;
  readonly notes: readonly string[];
};

export class AcceptanceActivationError extends Error {
  readonly code:
    | "NOT_ACTIVE"
    | "EXPIRED"
    | "REVOKED"
    | "CLOSED"
    | "PAYER_MISMATCH"
    | "ALREADY_ACTIVE"
    | "INVALID_INPUT"
    | "AUTO_RENEW_FORBIDDEN";
  constructor(code: AcceptanceActivationError["code"], message: string) {
    super(message);
    this.name = "AcceptanceActivationError";
    this.code = code;
  }
}

function defaultDir(): string {
  return join(process.cwd(), "docs/day14/evidence/d141c/durable");
}

export function acceptanceActivationPath(dir?: string): string {
  return join(dir ?? defaultDir(), "acceptance-activation.json");
}

function emptyInactive(): AcceptanceActivationRecord {
  return {
    version: ACCEPTANCE_ACTIVATION_VERSION,
    policyId: "inactive",
    label: D141C_ACCEPTANCE_POLICY_LABEL,
    status: "inactive",
    boundPayer: "0x0000000000000000000000000000000000000000",
    authorizedBy: "none",
    authorizedAtIso: new Date(0).toISOString(),
    activatedAtIso: null,
    expiresAtIso: null,
    closedAtIso: null,
    closeReason: null,
    maxValidityMs: ACCEPTANCE_MAX_VALIDITY_MS,
    autoRenew: false,
    aggregateBudgetAtomic: "2000",
    maxPaidAttemptsTotal: 2,
    perHireMaxAtomic: "1000",
    network: "eip155:8453",
    unpaidNetworkAllowed: false,
    liveNetworkPaymentAuthorized: false,
    optionBActive: false,
    notes: ["No acceptance activation on disk — fail closed"],
  };
}

function atomicWrite(path: string, value: AcceptanceActivationRecord): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}

function memorySlot(): {
  current: AcceptanceActivationRecord | null;
  dir: string | null;
} {
  const g = globalThis as typeof globalThis & {
    __d141cAcceptanceActivation?: {
      current: AcceptanceActivationRecord | null;
      dir: string | null;
    };
  };
  if (!g.__d141cAcceptanceActivation) {
    g.__d141cAcceptanceActivation = { current: null, dir: null };
  }
  return g.__d141cAcceptanceActivation;
}

function refreshExpiry(
  record: AcceptanceActivationRecord,
  nowMs = Date.now(),
): AcceptanceActivationRecord {
  if (record.status !== "active") return record;
  if (!record.expiresAtIso) {
    return {
      ...record,
      status: "expired",
      liveNetworkPaymentAuthorized: false,
      unpaidNetworkAllowed: false,
      notes: [...record.notes, "missing expiresAtIso — treated as expired"],
    };
  }
  if (Date.parse(record.expiresAtIso) <= nowMs) {
    return {
      ...record,
      status: "expired",
      liveNetworkPaymentAuthorized: false,
      unpaidNetworkAllowed: false,
      notes: [...record.notes, "server-side acceptance expiry reached (no auto-renew)"],
    };
  }
  return record;
}

export function resetAcceptanceActivationForTests(): void {
  const slot = memorySlot();
  slot.current = null;
  slot.dir = null;
}

export function readAcceptanceActivation(
  evidenceDir?: string,
  nowMs = Date.now(),
): AcceptanceActivationRecord {
  const dir = evidenceDir ?? defaultDir();
  const slot = memorySlot();
  if (slot.current && slot.dir === dir) {
    const refreshed = refreshExpiry(slot.current, nowMs);
    if (refreshed !== slot.current) {
      slot.current = refreshed;
      try {
        atomicWrite(acceptanceActivationPath(dir), refreshed);
      } catch {
        /* best-effort */
      }
    }
    return refreshed;
  }

  const path = acceptanceActivationPath(dir);
  if (!existsSync(path)) {
    const inactive = emptyInactive();
    slot.current = inactive;
    slot.dir = dir;
    return inactive;
  }
  try {
    const parsed = JSON.parse(
      readFileSync(path, "utf8"),
    ) as AcceptanceActivationRecord;
    if (parsed.version !== ACCEPTANCE_ACTIVATION_VERSION) {
      const inactive = emptyInactive();
      slot.current = inactive;
      slot.dir = dir;
      return inactive;
    }
    const refreshed = refreshExpiry(parsed, nowMs);
    slot.current = refreshed;
    slot.dir = dir;
    if (refreshed.status !== parsed.status) {
      try {
        atomicWrite(path, refreshed);
      } catch {
        /* best-effort */
      }
    }
    return refreshed;
  } catch {
    const inactive = emptyInactive();
    slot.current = inactive;
    slot.dir = dir;
    return inactive;
  }
}

/**
 * Activate a unique D14.1-C acceptance session.
 * Caller must have preflight GO + PO authorization. Validity ≤ 30 minutes.
 */
export function activateD141cAcceptance(input: {
  readonly boundPayer: `0x${string}`;
  readonly authorizedBy: string;
  readonly validityMs?: number;
  readonly evidenceDir?: string;
  readonly nowIso?: string;
  readonly notes?: readonly string[];
}): AcceptanceActivationRecord {
  const dir = input.evidenceDir ?? defaultDir();
  const existing = readAcceptanceActivation(dir);
  if (existing.status === "active") {
    throw new AcceptanceActivationError(
      "ALREADY_ACTIVE",
      `acceptance already active policyId=${existing.policyId}`,
    );
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(input.boundPayer)) {
    throw new AcceptanceActivationError("INVALID_INPUT", "invalid bound payer");
  }
  if (!input.authorizedBy.trim()) {
    throw new AcceptanceActivationError("INVALID_INPUT", "authorizedBy required");
  }
  const validityMs = Math.min(
    input.validityMs ?? ACCEPTANCE_MAX_VALIDITY_MS,
    ACCEPTANCE_MAX_VALIDITY_MS,
  );
  if (validityMs <= 0) {
    throw new AcceptanceActivationError("INVALID_INPUT", "validityMs must be > 0");
  }
  // Explicitly refuse auto-renew semantics.
  const now = input.nowIso ? new Date(input.nowIso) : new Date();
  const expires = new Date(now.getTime() + validityMs);
  const record: AcceptanceActivationRecord = {
    version: ACCEPTANCE_ACTIVATION_VERSION,
    policyId: `d141c-${randomUUID()}`,
    label: D141C_ACCEPTANCE_POLICY_LABEL,
    status: "active",
    boundPayer: getAddress(input.boundPayer) as `0x${string}`,
    authorizedBy: input.authorizedBy.trim(),
    authorizedAtIso: now.toISOString(),
    activatedAtIso: now.toISOString(),
    expiresAtIso: expires.toISOString(),
    closedAtIso: null,
    closeReason: null,
    maxValidityMs: ACCEPTANCE_MAX_VALIDITY_MS,
    autoRenew: false,
    aggregateBudgetAtomic: "2000",
    maxPaidAttemptsTotal: 2,
    perHireMaxAtomic: "1000",
    network: "eip155:8453",
    unpaidNetworkAllowed: true,
    liveNetworkPaymentAuthorized: true,
    optionBActive: false,
    notes: [
      "D14.1-C acceptance activated after preflight GO + PO authorization",
      "No auto-renew; server-side expiry enforced",
      ...(input.notes ?? []),
    ],
  };
  atomicWrite(acceptanceActivationPath(dir), record);
  const slot = memorySlot();
  slot.current = record;
  slot.dir = dir;
  return record;
}

export function closeD141cAcceptance(input: {
  readonly reason: string;
  readonly evidenceDir?: string;
  readonly nowIso?: string;
}): AcceptanceActivationRecord {
  const dir = input.evidenceDir ?? defaultDir();
  const current = readAcceptanceActivation(dir);
  const now = input.nowIso ? new Date(input.nowIso) : new Date();
  const next: AcceptanceActivationRecord = {
    ...current,
    status: "closed",
    closedAtIso: now.toISOString(),
    closeReason: input.reason,
    unpaidNetworkAllowed: false,
    liveNetworkPaymentAuthorized: false,
    notes: [
      ...current.notes,
      `closed: ${input.reason}`,
    ],
  };
  atomicWrite(acceptanceActivationPath(dir), next);
  const slot = memorySlot();
  slot.current = next;
  slot.dir = dir;
  return next;
}

export function revokeD141cAcceptance(input: {
  readonly reason: string;
  readonly evidenceDir?: string;
}): AcceptanceActivationRecord {
  const dir = input.evidenceDir ?? defaultDir();
  const current = readAcceptanceActivation(dir);
  const next: AcceptanceActivationRecord = {
    ...current,
    status: "revoked",
    closedAtIso: new Date().toISOString(),
    closeReason: input.reason,
    unpaidNetworkAllowed: false,
    liveNetworkPaymentAuthorized: false,
    notes: [...current.notes, `revoked: ${input.reason}`],
  };
  atomicWrite(acceptanceActivationPath(dir), next);
  const slot = memorySlot();
  slot.current = next;
  slot.dir = dir;
  return next;
}

export function assertAcceptanceActiveForLive(input: {
  readonly payer: `0x${string}`;
  readonly evidenceDir?: string;
  readonly nowMs?: number;
}): AcceptanceActivationRecord {
  const record = readAcceptanceActivation(input.evidenceDir, input.nowMs);
  if (record.status === "expired") {
    throw new AcceptanceActivationError("EXPIRED", "acceptance expired");
  }
  if (record.status === "revoked") {
    throw new AcceptanceActivationError("REVOKED", "acceptance revoked");
  }
  if (record.status === "closed") {
    throw new AcceptanceActivationError("CLOSED", "acceptance closed");
  }
  if (
    record.status !== "active" ||
    record.liveNetworkPaymentAuthorized !== true
  ) {
    throw new AcceptanceActivationError(
      "NOT_ACTIVE",
      "acceptance not active — live payment refused",
    );
  }
  if (!isAddressEqual(record.boundPayer, getAddress(input.payer))) {
    throw new AcceptanceActivationError(
      "PAYER_MISMATCH",
      `payer ${input.payer} ≠ bound ${record.boundPayer}`,
    );
  }
  if (record.autoRenew !== false) {
    throw new AcceptanceActivationError(
      "AUTO_RENEW_FORBIDDEN",
      "auto-renew must remain false",
    );
  }
  return record;
}

export function acceptanceAllowsLiveNetworkPayment(
  evidenceDir?: string,
  nowMs = Date.now(),
): boolean {
  const record = readAcceptanceActivation(evidenceDir, nowMs);
  return (
    record.status === "active" &&
    record.liveNetworkPaymentAuthorized === true &&
    record.autoRenew === false
  );
}

export function acceptanceAllowsUnpaidNetwork(
  evidenceDir?: string,
  nowMs = Date.now(),
): boolean {
  const record = readAcceptanceActivation(evidenceDir, nowMs);
  return (
    record.status === "active" &&
    record.unpaidNetworkAllowed === true &&
    record.liveNetworkPaymentAuthorized === true
  );
}
