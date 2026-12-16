/**
 * D15.2-D Stage A — Server-enforced OpenAI smoke-test budget controller.
 *
 * Separate from normal per-invocation LLM_COORDINATOR_BOUNDS.
 * File-backed ledger survives process restart (fail closed if corrupt /
 * unreadable). App estimates are NOT a guarantee of exact provider billing.
 *
 * MOCK_ONLY / NO_PAID_API until separate Stage B PO authorization.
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
import { tmpdir } from "node:os";
import {
  DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M,
  estimateDefaultModelCostUsd,
  estimateConservativeReservation,
  LLM_COORDINATOR_BOUNDS,
  REQUIRED_STAGE_B_MODEL,
} from "./bounds.ts";

export const AGENTHIRE_D152D_SMOKE_RUN_ID_ENV =
  "AGENTHIRE_D152D_SMOKE_RUN_ID" as const;
export const AGENTHIRE_D152D_SMOKE_LEDGER_PATH_ENV =
  "AGENTHIRE_D152D_SMOKE_LEDGER_PATH" as const;

/** Optional env overrides — unset keeps D152D_SMOKE_BUDGET_LIMITS defaults. */
export const AGENTHIRE_D152D_SMOKE_AGGREGATE_CEILING_USD_ENV =
  "AGENTHIRE_D152D_SMOKE_AGGREGATE_CEILING_USD" as const;
export const AGENTHIRE_D152D_SMOKE_MAX_CONVERSATIONS_ENV =
  "AGENTHIRE_D152D_SMOKE_MAX_CONVERSATIONS" as const;
export const AGENTHIRE_D152D_SMOKE_MAX_USER_TURNS_ENV =
  "AGENTHIRE_D152D_SMOKE_MAX_USER_TURNS" as const;
export const AGENTHIRE_D152D_SMOKE_MAX_MODEL_REQUESTS_ENV =
  "AGENTHIRE_D152D_SMOKE_MAX_MODEL_REQUESTS" as const;
/**
 * Optional wall-clock window measured from the ledger's creation time.
 * A process that loads an already elapsed window reopens it once. Spend,
 * turn, and request ceilings stay on the ledger.
 */
export const AGENTHIRE_D152D_SMOKE_MAX_SESSION_MINUTES_ENV =
  "AGENTHIRE_D152D_SMOKE_MAX_SESSION_MINUTES" as const;

/**
 * Default aggregate model-request ceiling is intentionally unbounded so
 * existing smoke behavior is unchanged unless env overrides are set.
 */
export const D152D_SMOKE_DEFAULT_MAX_MODEL_REQUESTS_AGGREGATE =
  Number.MAX_SAFE_INTEGER;

/** Proposed Stage B smoke envelope — not granted until PO authorizes. */
export const D152D_SMOKE_BUDGET_LIMITS = {
  modelId: REQUIRED_STAGE_B_MODEL,
  maxConversations: 5,
  maxUserTurns: 15,
  aggregateCeilingUsd: 1.0,
  /** Per conversational turn / coordinator invocation. */
  perTurnCeilingUsd: LLM_COORDINATOR_BOUNDS.maxEstimatedCostUsd,
  maxModelRequestsPerTurn: LLM_COORDINATOR_BOUNDS.maxModelRequests,
  /** Session-wide model request ceiling (env-overridable). */
  maxModelRequestsAggregate: D152D_SMOKE_DEFAULT_MAX_MODEL_REQUESTS_AGGREGATE,
  maxToolsPerTurn: LLM_COORDINATOR_BOUNDS.maxToolCalls,
  maxDraftHiresPerTurn: LLM_COORDINATOR_BOUNDS.maxDraftHires,
  maxRetries: LLM_COORDINATOR_BOUNDS.maxRetries,
  pricingSource: DEFAULT_MODEL_STANDARD_PRICING_USD_PER_1M.source,
  pricingVerifiedAt: "2026-12-08",
} as const;

export type SmokeBudgetLimits = {
  readonly modelId: string;
  readonly maxConversations: number;
  readonly maxUserTurns: number;
  readonly aggregateCeilingUsd: number;
  readonly perTurnCeilingUsd: number;
  readonly maxModelRequestsPerTurn: number;
  readonly maxModelRequestsAggregate: number;
  readonly maxToolsPerTurn: number;
  readonly maxDraftHiresPerTurn: number;
  readonly maxRetries: number;
  /** When set, new turns and model requests are refused after this window. */
  readonly maxSessionMinutes?: number;
  readonly pricingSource: string;
  readonly pricingVerifiedAt: string;
};

export type SmokeBudgetRefusalCode =
  | "session_expired"
  | "smoke_inactive"
  | "ledger_unavailable"
  | "ledger_corrupt"
  | "run_id_mismatch"
  | "conversations_exhausted"
  | "user_turns_exhausted"
  | "aggregate_budget_exhausted"
  | "turn_budget_exhausted"
  | "model_requests_exhausted"
  | "tools_exhausted"
  | "draft_hires_exhausted"
  | "reservation_conflict"
  | "accounting_ambiguous";

export type SmokeBudgetDiagnostics = {
  readonly schemaVersion: "d152d-smoke-budget@1";
  readonly active: boolean;
  readonly runId: string | null;
  readonly modelId: string;
  readonly conversationsStarted: number;
  readonly maxConversations: number;
  readonly userTurns: number;
  readonly maxUserTurns: number;
  readonly modelRequests: number;
  readonly toolCalls: number;
  readonly draftHires: number;
  readonly reservedUsd: number;
  readonly spentUsd: number;
  readonly remainingAggregateUsd: number;
  readonly remainingTurnUsd: number;
  readonly openReservations: number;
  readonly refused: boolean;
  readonly lastRefusalCode: SmokeBudgetRefusalCode | null;
  readonly pricingSource: string;
  readonly pricingVerifiedAt: string;
  readonly note: string;
};

type Reservation = {
  readonly id: string;
  readonly turnIndex: number;
  readonly reservedUsd: number;
  readonly reservedInputTokens: number;
  readonly reservedOutputTokens: number;
  readonly createdAt: string;
};

type SmokeLedger = {
  readonly schemaVersion: "d152d-smoke-budget@1";
  readonly runId: string;
  readonly createdAt: string;
  updatedAt: string;
  conversationsStarted: number;
  conversationIds: string[];
  userTurns: number;
  modelRequests: number;
  toolCalls: number;
  draftHires: number;
  spentUsd: number;
  reservedUsd: number;
  turnSpentUsd: number;
  turnReservedUsd: number;
  turnModelRequests: number;
  turnToolCalls: number;
  turnDraftHires: number;
  currentTurnIndex: number;
  reservations: Reservation[];
  lastRefusalCode: SmokeBudgetRefusalCode | null;
  events: string[];
};

export type SmokeBudgetController = {
  readonly runId: string;
  readonly limits: SmokeBudgetLimits;
  readonly ledgerPath: string;
  beginUserTurn(args: {
    readonly conversationId: string;
    readonly isNewConversation: boolean;
  }): { readonly ok: true } | { readonly ok: false; readonly code: SmokeBudgetRefusalCode };
  reserveModelRequest(args?: {
    readonly priorAccountedInputTokens?: number;
    readonly inputItemCount?: number;
  }):
    | {
        readonly ok: true;
        readonly reservationId: string;
        readonly reservedUsd: number;
      }
    | { readonly ok: false; readonly code: SmokeBudgetRefusalCode };
  commitModelRequest(args: {
    readonly reservationId: string;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cachedInputTokens?: number;
  }): { readonly ok: true; readonly actualUsd: number } | {
    readonly ok: false;
    readonly code: SmokeBudgetRefusalCode;
  };
  /** Conservative: keep reservation as spent when the attempt failed/ambiguous. */
  abandonReservationAsSpent(args: {
    readonly reservationId: string;
    readonly reason: string;
  }): { readonly ok: true } | { readonly ok: false; readonly code: SmokeBudgetRefusalCode };
  recordToolCall():
    | { readonly ok: true }
    | { readonly ok: false; readonly code: SmokeBudgetRefusalCode };
  recordDraftHire():
    | { readonly ok: true }
    | { readonly ok: false; readonly code: SmokeBudgetRefusalCode };
  endUserTurn(): void;
  getDiagnostics(): SmokeBudgetDiagnostics;
};

function roundUsd(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function defaultLedgerPath(runId: string): string {
  const safe = runId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
  return join(tmpdir(), "agenthire-d152d-smoke", `${safe}.ledger.json`);
}

function emptyLedger(runId: string): SmokeLedger {
  const now = new Date().toISOString();
  return {
    schemaVersion: "d152d-smoke-budget@1",
    runId,
    createdAt: now,
    updatedAt: now,
    conversationsStarted: 0,
    conversationIds: [],
    userTurns: 0,
    modelRequests: 0,
    toolCalls: 0,
    draftHires: 0,
    spentUsd: 0,
    reservedUsd: 0,
    turnSpentUsd: 0,
    turnReservedUsd: 0,
    turnModelRequests: 0,
    turnToolCalls: 0,
    turnDraftHires: 0,
    currentTurnIndex: 0,
    reservations: [],
    lastRefusalCode: null,
    events: [],
  };
}

function isLedger(value: unknown): value is SmokeLedger {
  if (!value || typeof value !== "object") return false;
  const o = value as Record<string, unknown>;
  return (
    o.schemaVersion === "d152d-smoke-budget@1" &&
    typeof o.runId === "string" &&
    typeof o.spentUsd === "number" &&
    typeof o.reservedUsd === "number" &&
    Array.isArray(o.reservations) &&
    Array.isArray(o.conversationIds)
  );
}

function readLedger(path: string): SmokeLedger | { error: SmokeBudgetRefusalCode } {
  try {
    if (!existsSync(path)) return { error: "ledger_unavailable" };
    const raw = readFileSync(path, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isLedger(parsed)) return { error: "ledger_corrupt" };
    return parsed;
  } catch {
    return { error: "ledger_unavailable" };
  }
}

function writeLedgerAtomic(path: string, ledger: SmokeLedger): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  const payload = `${JSON.stringify({ ...ledger, updatedAt: new Date().toISOString() }, null, 2)}\n`;
  writeFileSync(tmp, payload, { encoding: "utf8", flag: "w" });
  renameSync(tmp, path);
}

function appendEvent(ledger: SmokeLedger, event: string): void {
  ledger.events = [...ledger.events, event].slice(-80);
}

/** One reopen per ledger path per process. A later request must not extend the window. */
const reopenedSmokeWindows = new Set<string>();

/**
 * The PO runtime keeps one ledger across restarts. After the session window
 * elapses, every live turn was refused, including a Base Mainnet search.
 * Reopen that window once when this process first loads the ledger. Do not
 * clear spent amount, turns, or model requests.
 */
function reopenExpiredSmokeSessionWindow(
  ledgerPath: string,
  ledger: SmokeLedger,
  maxSessionMinutes: number | undefined,
): SmokeLedger {
  if (reopenedSmokeWindows.has(ledgerPath)) return ledger;
  reopenedSmokeWindows.add(ledgerPath);
  if (maxSessionMinutes == null) return ledger;
  const ageMs = Date.now() - Date.parse(ledger.createdAt);
  if (!(ageMs > maxSessionMinutes * 60_000)) return ledger;
  const now = new Date().toISOString();
  const next: SmokeLedger = {
    ...ledger,
    createdAt: now,
    updatedAt: now,
    lastRefusalCode:
      ledger.lastRefusalCode === "session_expired"
        ? null
        : ledger.lastRefusalCode,
  };
  appendEvent(next, "window_reopened");
  writeLedgerAtomic(ledgerPath, next);
  const stored = readLedger(ledgerPath);
  return "error" in stored ? next : stored;
}

/**
 * Create or resume a smoke budget controller for an explicit test-run id.
 * Fail closed when the ledger cannot be trusted.
 */
export function createSmokeBudgetController(args: {
  readonly runId: string;
  readonly ledgerPath?: string;
  readonly limits?: Partial<SmokeBudgetLimits>;
  /** When true, create a fresh ledger if missing. */
  readonly createIfMissing?: boolean;
}):
  | { readonly ok: true; readonly controller: SmokeBudgetController }
  | { readonly ok: false; readonly code: SmokeBudgetRefusalCode; readonly message: string } {
  const runId = args.runId.trim();
  if (!runId) {
    return {
      ok: false,
      code: "accounting_ambiguous",
      message: "Smoke run id required",
    };
  }
  const limits: SmokeBudgetLimits = {
    ...D152D_SMOKE_BUDGET_LIMITS,
    ...args.limits,
    modelId: REQUIRED_STAGE_B_MODEL,
    maxRetries: 0,
  };
  const ledgerPath = args.ledgerPath ?? defaultLedgerPath(runId);

  let ledger: SmokeLedger;
  if (!existsSync(ledgerPath)) {
    if (args.createIfMissing === false) {
      return {
        ok: false,
        code: "ledger_unavailable",
        message: `Smoke ledger missing at ${ledgerPath}`,
      };
    }
    ledger = emptyLedger(runId);
    try {
      writeLedgerAtomic(ledgerPath, ledger);
    } catch {
      return {
        ok: false,
        code: "ledger_unavailable",
        message: "Failed to create smoke ledger",
      };
    }
  } else {
    const loaded = readLedger(ledgerPath);
    if ("error" in loaded) {
      return {
        ok: false,
        code: loaded.error,
        message: `Smoke ledger unreadable (${loaded.error})`,
      };
    }
    if (loaded.runId !== runId) {
      return {
        ok: false,
        code: "run_id_mismatch",
        message: "Ledger run id does not match requested smoke run",
      };
    }
    ledger = loaded;
  }

  ledger = reopenExpiredSmokeSessionWindow(
    ledgerPath,
    ledger,
    limits.maxSessionMinutes,
  );

  // In-process mutex — Node single-threaded + atomic rename for durability.
  let locked = false;
  const withLock = <T>(fn: (l: SmokeLedger) => T): T => {
    if (locked) {
      throw new Error("reservation_conflict");
    }
    locked = true;
    try {
      const fresh = readLedger(ledgerPath);
      if ("error" in fresh) {
        throw Object.assign(new Error(fresh.error), { code: fresh.error });
      }
      if (fresh.runId !== runId) {
        throw Object.assign(new Error("run_id_mismatch"), {
          code: "run_id_mismatch" as const,
        });
      }
      ledger = fresh;
      const result = fn(ledger);
      writeLedgerAtomic(ledgerPath, ledger);
      return result;
    } finally {
      locked = false;
    }
  };

  const sessionExpired = (l: SmokeLedger): boolean =>
    limits.maxSessionMinutes != null &&
    Date.now() - Date.parse(l.createdAt) > limits.maxSessionMinutes * 60_000;

  const refuse = (code: SmokeBudgetRefusalCode) => {
    ledger.lastRefusalCode = code;
    appendEvent(ledger, `refuse:${code}`);
    return { ok: false as const, code };
  };

  const controller: SmokeBudgetController = {
    runId,
    limits,
    ledgerPath,
    beginUserTurn(turnArgs) {
      try {
        return withLock((l) => {
          if (sessionExpired(l)) return refuse("session_expired");
          if (
            turnArgs.isNewConversation &&
            !l.conversationIds.includes(turnArgs.conversationId)
          ) {
            if (l.conversationsStarted >= limits.maxConversations) {
              return refuse("conversations_exhausted");
            }
            l.conversationsStarted += 1;
            l.conversationIds.push(turnArgs.conversationId);
          }
          if (l.userTurns >= limits.maxUserTurns) {
            return refuse("user_turns_exhausted");
          }
          if (roundUsd(l.spentUsd + l.reservedUsd) >= limits.aggregateCeilingUsd) {
            return refuse("aggregate_budget_exhausted");
          }
          l.userTurns += 1;
          l.currentTurnIndex += 1;
          l.turnSpentUsd = 0;
          l.turnReservedUsd = 0;
          l.turnModelRequests = 0;
          l.turnToolCalls = 0;
          l.turnDraftHires = 0;
          l.lastRefusalCode = null;
          appendEvent(
            l,
            `turn_begin:${l.currentTurnIndex}:conv=${turnArgs.conversationId}`,
          );
          return { ok: true as const };
        });
      } catch (err) {
        const code =
          err && typeof err === "object" && "code" in err
            ? (err as { code: SmokeBudgetRefusalCode }).code
            : "accounting_ambiguous";
        return { ok: false, code };
      }
    },
    reserveModelRequest(reserveArgs) {
      try {
        return withLock((l) => {
          if (sessionExpired(l)) return refuse("session_expired");
          if (l.modelRequests >= limits.maxModelRequestsAggregate) {
            return refuse("model_requests_exhausted");
          }
          if (l.turnModelRequests >= limits.maxModelRequestsPerTurn) {
            return refuse("model_requests_exhausted");
          }
          const reservationTokens = estimateConservativeReservation({
            priorAccountedInputTokens: reserveArgs?.priorAccountedInputTokens ?? 0,
            inputItemCount: reserveArgs?.inputItemCount ?? 4,
            maxOutputTokens: LLM_COORDINATOR_BOUNDS.maxOutputTokens,
          });
          const reservedUsd = roundUsd(
            estimateDefaultModelCostUsd({
              inputTokens: reservationTokens.inputTokens,
              outputTokens: reservationTokens.outputTokens,
            }),
          );
          if (
            roundUsd(l.turnSpentUsd + l.turnReservedUsd + reservedUsd) >
            limits.perTurnCeilingUsd
          ) {
            return refuse("turn_budget_exhausted");
          }
          if (
            roundUsd(l.spentUsd + l.reservedUsd + reservedUsd) >
            limits.aggregateCeilingUsd
          ) {
            return refuse("aggregate_budget_exhausted");
          }
          const reservationId = `rsv_${randomUUID().slice(0, 12)}`;
          l.reservations.push({
            id: reservationId,
            turnIndex: l.currentTurnIndex,
            reservedUsd,
            reservedInputTokens: reservationTokens.inputTokens,
            reservedOutputTokens: reservationTokens.outputTokens,
            createdAt: new Date().toISOString(),
          });
          l.reservedUsd = roundUsd(l.reservedUsd + reservedUsd);
          l.turnReservedUsd = roundUsd(l.turnReservedUsd + reservedUsd);
          l.turnModelRequests += 1;
          l.modelRequests += 1;
          appendEvent(l, `reserve:${reservationId}:usd=${reservedUsd}`);
          return { ok: true as const, reservationId, reservedUsd };
        });
      } catch (err) {
        const code =
          err && typeof err === "object" && "code" in err
            ? (err as { code: SmokeBudgetRefusalCode }).code
            : "reservation_conflict";
        return { ok: false, code };
      }
    },
    commitModelRequest(commitArgs) {
      try {
        return withLock((l) => {
          const idx = l.reservations.findIndex(
            (r) => r.id === commitArgs.reservationId,
          );
          if (idx < 0) return refuse("accounting_ambiguous");
          const [reservation] = l.reservations.splice(idx, 1);
          if (!reservation) return refuse("accounting_ambiguous");
          const actualUsd = roundUsd(
            estimateDefaultModelCostUsd({
              inputTokens: commitArgs.inputTokens,
              outputTokens: commitArgs.outputTokens,
              cachedInputTokens: commitArgs.cachedInputTokens,
            }),
          );
          // Charge the max of reserved vs actual (never under-account).
          const charge = roundUsd(Math.max(reservation.reservedUsd, actualUsd));
          l.reservedUsd = roundUsd(
            Math.max(0, l.reservedUsd - reservation.reservedUsd),
          );
          l.turnReservedUsd = roundUsd(
            Math.max(0, l.turnReservedUsd - reservation.reservedUsd),
          );
          l.spentUsd = roundUsd(l.spentUsd + charge);
          l.turnSpentUsd = roundUsd(l.turnSpentUsd + charge);
          if (l.spentUsd > limits.aggregateCeilingUsd) {
            return refuse("aggregate_budget_exhausted");
          }
          if (l.turnSpentUsd > limits.perTurnCeilingUsd) {
            return refuse("turn_budget_exhausted");
          }
          appendEvent(
            l,
            `commit:${commitArgs.reservationId}:usd=${charge}:in=${commitArgs.inputTokens}:out=${commitArgs.outputTokens}`,
          );
          return { ok: true as const, actualUsd: charge };
        });
      } catch {
        return { ok: false, code: "accounting_ambiguous" };
      }
    },
    abandonReservationAsSpent(args) {
      try {
        return withLock((l) => {
          const idx = l.reservations.findIndex(
            (r) => r.id === args.reservationId,
          );
          if (idx < 0) return refuse("accounting_ambiguous");
          const [reservation] = l.reservations.splice(idx, 1);
          if (!reservation) return refuse("accounting_ambiguous");
          l.reservedUsd = roundUsd(
            Math.max(0, l.reservedUsd - reservation.reservedUsd),
          );
          l.turnReservedUsd = roundUsd(
            Math.max(0, l.turnReservedUsd - reservation.reservedUsd),
          );
          l.spentUsd = roundUsd(l.spentUsd + reservation.reservedUsd);
          l.turnSpentUsd = roundUsd(l.turnSpentUsd + reservation.reservedUsd);
          appendEvent(
            l,
            `abandon:${args.reservationId}:${args.reason}:usd=${reservation.reservedUsd}`,
          );
          return { ok: true as const };
        });
      } catch {
        return { ok: false, code: "accounting_ambiguous" };
      }
    },
    recordToolCall() {
      try {
        return withLock((l) => {
          if (l.turnToolCalls >= limits.maxToolsPerTurn) {
            return refuse("tools_exhausted");
          }
          l.turnToolCalls += 1;
          l.toolCalls += 1;
          return { ok: true as const };
        });
      } catch {
        return { ok: false, code: "accounting_ambiguous" };
      }
    },
    recordDraftHire() {
      try {
        return withLock((l) => {
          if (l.turnDraftHires >= limits.maxDraftHiresPerTurn) {
            return refuse("draft_hires_exhausted");
          }
          l.turnDraftHires += 1;
          l.draftHires += 1;
          return { ok: true as const };
        });
      } catch {
        return { ok: false, code: "accounting_ambiguous" };
      }
    },
    endUserTurn() {
      try {
        withLock((l) => {
          // Open reservations at turn end are charged conservatively.
          for (const r of [...l.reservations]) {
            if (r.turnIndex !== l.currentTurnIndex) continue;
            l.reservedUsd = roundUsd(
              Math.max(0, l.reservedUsd - r.reservedUsd),
            );
            l.turnReservedUsd = roundUsd(
              Math.max(0, l.turnReservedUsd - r.reservedUsd),
            );
            l.spentUsd = roundUsd(l.spentUsd + r.reservedUsd);
            l.turnSpentUsd = roundUsd(l.turnSpentUsd + r.reservedUsd);
            appendEvent(l, `turn_end_charge:${r.id}:usd=${r.reservedUsd}`);
          }
          l.reservations = l.reservations.filter(
            (r) => r.turnIndex !== l.currentTurnIndex,
          );
          appendEvent(l, `turn_end:${l.currentTurnIndex}`);
        });
      } catch {
        // Fail closed on next begin/reserve via lastRefusal if needed.
      }
    },
    getDiagnostics() {
      const loaded = readLedger(ledgerPath);
      const l = "error" in loaded ? ledger : loaded;
      const remainingAggregate = roundUsd(
        Math.max(0, limits.aggregateCeilingUsd - l.spentUsd - l.reservedUsd),
      );
      const remainingTurn = roundUsd(
        Math.max(0, limits.perTurnCeilingUsd - l.turnSpentUsd - l.turnReservedUsd),
      );
      return {
        schemaVersion: "d152d-smoke-budget@1",
        active: true,
        runId,
        modelId: limits.modelId,
        conversationsStarted: l.conversationsStarted,
        maxConversations: limits.maxConversations,
        userTurns: l.userTurns,
        maxUserTurns: limits.maxUserTurns,
        modelRequests: l.modelRequests,
        toolCalls: l.toolCalls,
        draftHires: l.draftHires,
        reservedUsd: l.reservedUsd,
        spentUsd: l.spentUsd,
        remainingAggregateUsd: remainingAggregate,
        remainingTurnUsd: remainingTurn,
        openReservations: l.reservations.length,
        refused: l.lastRefusalCode != null,
        lastRefusalCode: l.lastRefusalCode,
        pricingSource: limits.pricingSource,
        pricingVerifiedAt: limits.pricingVerifiedAt,
        note:
          "App token/cost accounting is an estimate for smoke control — not a guarantee of exact OpenAI billing.",
      };
    },
  };

  return { ok: true, controller };
}

/** Inactive diagnostics when no smoke run is configured. */
export function inactiveSmokeBudgetDiagnostics(): SmokeBudgetDiagnostics {
  return {
    schemaVersion: "d152d-smoke-budget@1",
    active: false,
    runId: null,
    modelId: D152D_SMOKE_BUDGET_LIMITS.modelId,
    conversationsStarted: 0,
    maxConversations: D152D_SMOKE_BUDGET_LIMITS.maxConversations,
    userTurns: 0,
    maxUserTurns: D152D_SMOKE_BUDGET_LIMITS.maxUserTurns,
    modelRequests: 0,
    toolCalls: 0,
    draftHires: 0,
    reservedUsd: 0,
    spentUsd: 0,
    remainingAggregateUsd: D152D_SMOKE_BUDGET_LIMITS.aggregateCeilingUsd,
    remainingTurnUsd: D152D_SMOKE_BUDGET_LIMITS.perTurnCeilingUsd,
    openReservations: 0,
    refused: false,
    lastRefusalCode: null,
    pricingSource: D152D_SMOKE_BUDGET_LIMITS.pricingSource,
    pricingVerifiedAt: D152D_SMOKE_BUDGET_LIMITS.pricingVerifiedAt,
    note: "Smoke budget inactive — Stage B not authorized in this process.",
  };
}

/**
 * Parse optional smoke-limit env overrides. Invalid/empty values are ignored
 * so defaults remain unchanged when unset.
 */
export function parseSmokeLimitOverridesFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): Partial<SmokeBudgetLimits> {
  const overrides: {
    aggregateCeilingUsd?: number;
    maxConversations?: number;
    maxUserTurns?: number;
    maxModelRequestsAggregate?: number;
    maxSessionMinutes?: number;
  } = {};
  const maxMinutes = env[AGENTHIRE_D152D_SMOKE_MAX_SESSION_MINUTES_ENV]?.trim();
  if (maxMinutes) {
    const n = Number(maxMinutes);
    if (Number.isFinite(n) && n > 0) {
      overrides.maxSessionMinutes = n;
    }
  }
  const ceiling = env[AGENTHIRE_D152D_SMOKE_AGGREGATE_CEILING_USD_ENV]?.trim();
  if (ceiling) {
    const n = Number(ceiling);
    if (Number.isFinite(n) && n > 0) {
      overrides.aggregateCeilingUsd = n;
    }
  }
  const maxConv = env[AGENTHIRE_D152D_SMOKE_MAX_CONVERSATIONS_ENV]?.trim();
  if (maxConv) {
    const n = Number(maxConv);
    if (Number.isInteger(n) && n > 0) {
      overrides.maxConversations = n;
    }
  }
  const maxTurns = env[AGENTHIRE_D152D_SMOKE_MAX_USER_TURNS_ENV]?.trim();
  if (maxTurns) {
    const n = Number(maxTurns);
    if (Number.isInteger(n) && n > 0) {
      overrides.maxUserTurns = n;
    }
  }
  const maxReqs = env[AGENTHIRE_D152D_SMOKE_MAX_MODEL_REQUESTS_ENV]?.trim();
  if (maxReqs) {
    const n = Number(maxReqs);
    if (Number.isInteger(n) && n > 0) {
      overrides.maxModelRequestsAggregate = n;
    }
  }
  return overrides;
}

/**
 * Resolve smoke controller from server env. Never constructs OpenAI clients.
 * Returns inactive diagnostics when run id unset (normal product path).
 */
export function resolveSmokeBudgetFromEnv(
  env: NodeJS.ProcessEnv = process.env,
):
  | { readonly active: false; readonly diagnostics: SmokeBudgetDiagnostics }
  | {
      readonly active: true;
      readonly controller: SmokeBudgetController;
      readonly diagnostics: SmokeBudgetDiagnostics;
    }
  | {
      readonly active: true;
      readonly error: SmokeBudgetRefusalCode;
      readonly message: string;
      readonly diagnostics: SmokeBudgetDiagnostics;
    } {
  const runId = env[AGENTHIRE_D152D_SMOKE_RUN_ID_ENV]?.trim();
  if (!runId) {
    return { active: false, diagnostics: inactiveSmokeBudgetDiagnostics() };
  }
  const ledgerPath = env[AGENTHIRE_D152D_SMOKE_LEDGER_PATH_ENV]?.trim();
  const created = createSmokeBudgetController({
    runId,
    ledgerPath: ledgerPath || undefined,
    createIfMissing: true,
    limits: parseSmokeLimitOverridesFromEnv(env),
  });
  if (!created.ok) {
    const diagnostics = {
      ...inactiveSmokeBudgetDiagnostics(),
      active: true,
      runId,
      refused: true,
      lastRefusalCode: created.code,
      note: created.message,
    };
    return {
      active: true,
      error: created.code,
      message: created.message,
      diagnostics,
    };
  }
  return {
    active: true,
    controller: created.controller,
    diagnostics: created.controller.getDiagnostics(),
  };
}
