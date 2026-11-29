/**
 * D9.4-A — Historical external execution evidence integration.
 *
 * Loads sanitized real-world attempt records for application consumption.
 * Historical success ≠ payment authorization. Synthetic fixtures cannot
 * upgrade into verified external settlement.
 *
 * STRICTLY_OFFLINE loader (no signing / payment / ledger mutation).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

export const HISTORICAL_EXECUTION_SCHEMA =
  "d94a-historical-execution@1" as const;

export const DEFAULT_HISTORICAL_EXECUTION_FIXTURE =
  "tests/fixtures/d94a/historical-execution-records.json" as const;

export type HistoricalAttemptKind = "successful" | "failed";

export type HistoricalExecutionAttempt = {
  readonly attemptRecordId: string;
  readonly kind: HistoricalAttemptKind;
  readonly classification: string;
  readonly provider: {
    readonly displayName: string;
    readonly providerKey: string;
    readonly identityKey: string;
    readonly registrationNetwork: string;
    readonly registryAddress: string;
    readonly agentId: string;
  };
  readonly service: {
    readonly method: string;
    readonly endpointUrl: string;
    readonly operation: string;
    readonly semantics?: string;
  };
  readonly payment: {
    readonly paymentNetwork: string;
    readonly asset: string;
    readonly amountAtomic: string;
    readonly amountHuman: string;
    readonly payer: string;
    readonly payTo: string;
    readonly scheme: string;
    readonly mechanism?: string;
  };
  readonly attempt: {
    readonly attemptId: string;
    readonly approvalFingerprint: string;
    readonly executedAt: string;
    readonly signedAttempts: number;
    readonly paidRequests: number;
    readonly automaticRetries: number;
    readonly ledgerStatus: string;
    readonly consumed: boolean;
    readonly createsPaymentAuthorization: false;
  };
  readonly http: Record<string, unknown>;
  readonly settlement: Record<string, unknown>;
  readonly diagnosis?: Record<string, unknown>;
  readonly authorizationReconciliation?: Record<string, unknown>;
  readonly evidenceSourceRefs: readonly string[];
  readonly riskFlags: readonly string[];
  readonly currentExecutionPermission?: {
    readonly liveGateOpen: false;
    readonly optionBActive: false;
    readonly paymentReady: false;
    readonly historicalSuccessReusable: false;
  };
};

export type HistoricalExecutionDocument = {
  readonly schemaVersion: typeof HISTORICAL_EXECUTION_SCHEMA | string;
  readonly kind: "historicalExternalExecutionEvidence";
  readonly mode: string;
  readonly sourceKind: "sanitized-real-world-evidence";
  readonly fixtureKind: "captured-historical";
  readonly synthetic: false;
  readonly notes: readonly string[];
  readonly attempts: readonly HistoricalExecutionAttempt[];
};

export type HistoricalExecutionLoadResult = {
  readonly document: HistoricalExecutionDocument;
  readonly path: string;
  readonly successful: readonly HistoricalExecutionAttempt[];
  readonly failed: readonly HistoricalExecutionAttempt[];
  readonly byIdentityKey: ReadonlyMap<string, readonly HistoricalExecutionAttempt[]>;
};

function assertHistoricalDocument(
  raw: unknown,
  path: string,
): HistoricalExecutionDocument {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`historical execution document invalid: ${path}`);
  }
  const doc = raw as HistoricalExecutionDocument;
  if (doc.kind !== "historicalExternalExecutionEvidence") {
    throw new Error(`unexpected kind in ${path}`);
  }
  if (doc.synthetic !== false) {
    throw new Error(`synthetic historical execution rejected: ${path}`);
  }
  if (doc.sourceKind !== "sanitized-real-world-evidence") {
    throw new Error(`sourceKind must be sanitized-real-world-evidence: ${path}`);
  }
  if (doc.fixtureKind !== "captured-historical") {
    throw new Error(`fixtureKind must be captured-historical: ${path}`);
  }
  if (!Array.isArray(doc.attempts)) {
    throw new Error(`attempts[] missing in ${path}`);
  }
  for (const attempt of doc.attempts) {
    if (attempt.attempt.createsPaymentAuthorization !== false) {
      throw new Error(
        `historical attempt must not create payment authorization (${attempt.attemptRecordId})`,
      );
    }
    if (attempt.attempt.consumed !== true) {
      throw new Error(
        `historical attempt must remain consumed (${attempt.attemptRecordId})`,
      );
    }
  }
  return doc;
}

/**
 * Reject mock/synthetic payloads that try to masquerade as verified
 * external settlement evidence.
 */
export function assertNotSyntheticSettlementClaim(input: {
  readonly synthetic?: boolean;
  readonly fixtureKind?: string;
  readonly sourceKind?: string;
  readonly independentlyVerified?: boolean;
}): {
  readonly accepted: boolean;
  readonly reasons: readonly string[];
} {
  const reasons: string[] = [];
  if (input.synthetic === true) {
    reasons.push("synthetic=true cannot become verified external settlement");
  }
  if (input.fixtureKind === "synthetic" || input.fixtureKind === "planned") {
    reasons.push(`fixtureKind=${input.fixtureKind} is not captured-historical`);
  }
  if (
    input.sourceKind != null &&
    input.sourceKind !== "sanitized-real-world-evidence"
  ) {
    reasons.push(`sourceKind=${input.sourceKind} rejected`);
  }
  if (input.independentlyVerified === true && reasons.length > 0) {
    reasons.push("independentlyVerified claim blocked by synthetic/mock markers");
  }
  return { accepted: reasons.length === 0, reasons };
}

export function indexHistoricalAttempts(
  document: HistoricalExecutionDocument,
): HistoricalExecutionLoadResult["byIdentityKey"] {
  const map = new Map<string, HistoricalExecutionAttempt[]>();
  for (const attempt of document.attempts) {
    const key = attempt.provider.identityKey;
    const list = map.get(key) ?? [];
    list.push(attempt);
    map.set(key, list);
  }
  return map;
}

export function loadHistoricalExecutionEvidence(
  repoRoot: string = process.cwd(),
  relativePath: string = DEFAULT_HISTORICAL_EXECUTION_FIXTURE,
): HistoricalExecutionLoadResult {
  const path = join(repoRoot, relativePath);
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  const document = assertHistoricalDocument(raw, path);
  const successful = document.attempts.filter((a) => a.kind === "successful");
  const failed = document.attempts.filter((a) => a.kind === "failed");
  return {
    document,
    path,
    successful,
    failed,
    byIdentityKey: indexHistoricalAttempts(document),
  };
}

export function getSuccessfulJamboHire(
  loaded: HistoricalExecutionLoadResult,
): HistoricalExecutionAttempt | null {
  return (
    loaded.successful.find(
      (a) =>
        a.provider.agentId === "368" &&
        a.classification === "VERIFIED_EXTERNAL_HIRE",
    ) ?? null
  );
}

export function historicalAttemptCreatesAuthorization(
  attempt: HistoricalExecutionAttempt,
): boolean {
  // Typed as false on HistoricalExecutionAttempt; keep runtime guard for bad fixtures.
  return Boolean(
    (attempt.attempt as { createsPaymentAuthorization?: boolean })
      .createsPaymentAuthorization,
  );
}
