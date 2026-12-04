/**
 * D13.4 Task G — Durable experiment-wide one-shot limits.
 *
 * Independent of B2/R1 Jambo milestone markers. Reserve before issue.
 * Processing errors after a network attempt still consume the unsigned slot
 * (D13.3 Agent402 evidence-persist lesson).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExperimentScope } from "./experiment-scope.ts";

export const EXPERIMENT_DURABLE_LIMITS_VERSION =
  "d134-experiment-durable-limits@1" as const;

export type ExperimentDurableCounters = {
  readonly version: typeof EXPERIMENT_DURABLE_LIMITS_VERSION;
  readonly experimentId: string;
  readonly unsignedChallenges: 0 | 1;
  readonly signingRequests: 0 | 1;
  readonly paidRequests: 0 | 1;
  readonly lastError: string | null;
  readonly updatedAt: string;
};

export class ExperimentDurableLimitError extends Error {
  readonly code:
    | "UNSIGNED_EXHAUSTED"
    | "SIGNING_EXHAUSTED"
    | "PAID_EXHAUSTED"
    | "HISTORICAL_FORBIDDEN";
  constructor(code: ExperimentDurableLimitError["code"], message: string) {
    super(message);
    this.name = "ExperimentDurableLimitError";
    this.code = code;
  }
}

function emptyCounters(experimentId: string): ExperimentDurableCounters {
  return {
    version: EXPERIMENT_DURABLE_LIMITS_VERSION,
    experimentId,
    unsignedChallenges: 0,
    signingRequests: 0,
    paidRequests: 0,
    lastError: null,
    updatedAt: new Date().toISOString(),
  };
}

export function experimentLimitsPath(
  evidenceDir: string,
  experimentId: string,
): string {
  return join(evidenceDir, `experiment-${experimentId}.limits.json`);
}

export function readExperimentDurableLimits(
  evidenceDir: string,
  experimentId: string,
): ExperimentDurableCounters {
  const path = experimentLimitsPath(evidenceDir, experimentId);
  if (!existsSync(path)) return emptyCounters(experimentId);
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as ExperimentDurableCounters;
    if (parsed.experimentId !== experimentId) return emptyCounters(experimentId);
    return parsed;
  } catch {
    return emptyCounters(experimentId);
  }
}

function writeLimits(
  evidenceDir: string,
  counters: ExperimentDurableCounters,
): void {
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(
    experimentLimitsPath(evidenceDir, counters.experimentId),
    `${JSON.stringify(counters, null, 2)}\n`,
  );
}

export function reserveUnsignedChallenge(input: {
  readonly evidenceDir: string;
  readonly scope: ExperimentScope;
}): ExperimentDurableCounters {
  const current = readExperimentDurableLimits(
    input.evidenceDir,
    input.scope.experimentId,
  );
  if (current.unsignedChallenges >= input.scope.maxUnsignedChallenges) {
    throw new ExperimentDurableLimitError(
      "UNSIGNED_EXHAUSTED",
      `unsigned challenge already used for experiment ${input.scope.experimentId}`,
    );
  }
  const next: ExperimentDurableCounters = {
    ...current,
    unsignedChallenges: 1,
    updatedAt: new Date().toISOString(),
  };
  writeLimits(input.evidenceDir, next);
  return next;
}

/** Mark unsigned slot consumed even when post-network processing failed. */
export function markUnsignedConsumedDespiteError(input: {
  readonly evidenceDir: string;
  readonly scope: ExperimentScope;
  readonly error: string;
}): ExperimentDurableCounters {
  const current = readExperimentDurableLimits(
    input.evidenceDir,
    input.scope.experimentId,
  );
  const next: ExperimentDurableCounters = {
    ...current,
    unsignedChallenges: 1,
    lastError: input.error.slice(0, 500),
    updatedAt: new Date().toISOString(),
  };
  writeLimits(input.evidenceDir, next);
  return next;
}

export function reserveSigningRequest(input: {
  readonly evidenceDir: string;
  readonly scope: ExperimentScope;
}): ExperimentDurableCounters {
  const current = readExperimentDurableLimits(
    input.evidenceDir,
    input.scope.experimentId,
  );
  if (current.signingRequests >= input.scope.maxSigningRequests) {
    throw new ExperimentDurableLimitError(
      "SIGNING_EXHAUSTED",
      `signing request already issued for experiment ${input.scope.experimentId}`,
    );
  }
  const next: ExperimentDurableCounters = {
    ...current,
    signingRequests: 1,
    updatedAt: new Date().toISOString(),
  };
  writeLimits(input.evidenceDir, next);
  return next;
}

export function reservePaidRequest(input: {
  readonly evidenceDir: string;
  readonly scope: ExperimentScope;
}): ExperimentDurableCounters {
  const current = readExperimentDurableLimits(
    input.evidenceDir,
    input.scope.experimentId,
  );
  if (current.paidRequests >= input.scope.maxPaidRequests) {
    throw new ExperimentDurableLimitError(
      "PAID_EXHAUSTED",
      `paid request already used for experiment ${input.scope.experimentId}`,
    );
  }
  const next: ExperimentDurableCounters = {
    ...current,
    paidRequests: 1,
    updatedAt: new Date().toISOString(),
  };
  writeLimits(input.evidenceDir, next);
  return next;
}

/** Refuse reuse of historical B2/R1 Jambo milestone evidence as a new experiment. */
export function assertNotHistoricalB2R1Reuse(evidenceDir: string): void {
  if (
    evidenceDir.includes("docs/day12/evidence/d123b") &&
    !evidenceDir.includes("tmp-") &&
    !evidenceDir.includes("offline-surface")
  ) {
    const markers = [
      "b2-r1-signing-request.spent.json",
      "b2-unsigned-challenge.spent.json",
    ];
    for (const m of markers) {
      if (existsSync(join(evidenceDir, m))) {
        throw new ExperimentDurableLimitError(
          "HISTORICAL_FORBIDDEN",
          "historical B2/R1 milestone evidence is unavailable for reuse",
        );
      }
    }
  }
}
