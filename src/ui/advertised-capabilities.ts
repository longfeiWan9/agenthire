/**
 * D11.4-C — Tracked advertised-capability summary for Discover detail.
 *
 * OFFLINE_ONLY / TRACKED_FILE_ONLY / NO_ADAPTER_CLAIM / NO_PAYMENT
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

export const ADVERTISED_CAPABILITY_SUMMARY_PATH =
  "tests/fixtures/d114c/advertised-capability-summary.json" as const;

export const ADVERTISED_CAPABILITY_SUMMARY_SCHEMA =
  "d114c-advertised-capability-summary@1" as const;

export type AdvertisedServiceStatus =
  | "hire-prep-available"
  | "advertised-only"
  | "historical-and-hire-prep";

export type AdvertisedServiceSample = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly method: string;
  readonly path: string;
  readonly status: AdvertisedServiceStatus;
  readonly adapterId?: string | null;
};

export type HistoricalPaidExecutionSummary = {
  readonly label: string;
  readonly attemptRecordId: string;
  readonly createsPaymentAuthorization: false;
  readonly reusable: false;
};

export type AdvertisedCapabilityAgentSummary = {
  readonly identityKey: string;
  readonly providerKey: string;
  readonly displayName: string;
  readonly totalCapturedX402Resources: number | null;
  readonly hirePrepServices: readonly AdvertisedServiceSample[];
  readonly advertisedSamples: readonly AdvertisedServiceSample[];
  readonly historicalPaidExecution: HistoricalPaidExecutionSummary | null;
};

export type AdvertisedCapabilitySummaryDocument = {
  readonly schemaVersion: typeof ADVERTISED_CAPABILITY_SUMMARY_SCHEMA;
  readonly kind: "advertisedCapabilitySummary";
  readonly mode: string;
  readonly derivedFrom: readonly string[];
  readonly notes: readonly string[];
  readonly agents: readonly AdvertisedCapabilityAgentSummary[];
};

export function loadAdvertisedCapabilitySummary(
  repoRoot: string = process.cwd(),
): AdvertisedCapabilitySummaryDocument {
  const path = join(repoRoot, ADVERTISED_CAPABILITY_SUMMARY_PATH);
  const raw = JSON.parse(
    readFileSync(path, "utf8"),
  ) as AdvertisedCapabilitySummaryDocument;
  if (raw.schemaVersion !== ADVERTISED_CAPABILITY_SUMMARY_SCHEMA) {
    throw new Error(
      `unexpected advertised capability schema: ${String(raw.schemaVersion)}`,
    );
  }
  if (!Array.isArray(raw.agents)) {
    throw new Error(`advertised capability summary missing agents[]: ${path}`);
  }
  return raw;
}

export function getAdvertisedCapabilitySummaryForIdentity(
  identityKey: string,
  repoRoot: string = process.cwd(),
): AdvertisedCapabilityAgentSummary | null {
  const doc = loadAdvertisedCapabilitySummary(repoRoot);
  return (
    doc.agents.find(
      (a) => a.identityKey.toLowerCase() === identityKey.toLowerCase(),
    ) ?? null
  );
}
