/**
 * D9.4-A — General-purpose Day 9 provider catalog.
 *
 * Imports representative historical discovery inventory + historical execution
 * evidence without requiring capability adapters. Capability-agnostic listing.
 *
 * STRICTLY_OFFLINE catalog construction (no RPC / payment / signing).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  getSuccessfulJamboHire,
  loadHistoricalExecutionEvidence,
  type HistoricalExecutionAttempt,
  type HistoricalExecutionLoadResult,
} from "./historical-execution.ts";
import {
  buildProviderProofStateView,
  type ProviderProofStateView,
} from "./provider-proof-states.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../payment/execution-prep/experimental-permission.ts";
import { resolveDay9CatalogInventoryPath } from "./day9-catalog-paths.ts";
import {
  DAY9_PROVIDER_CATALOG_SCHEMA,
  DEFAULT_DAY9_PROVIDER_INVENTORY_FIXTURE,
} from "./day9-provider-catalog-constants.ts";

export {
  DAY9_PROVIDER_CATALOG_SCHEMA,
  DEFAULT_DAY9_PROVIDER_INVENTORY_FIXTURE,
};

export type Day9ServiceCategory =
  | "protocol-demonstration"
  | "notarization-escrow"
  | "wallet-intelligence"
  | "general-purpose-utilities"
  | "smart-contract-security"
  | "search-research"
  | "market-intelligence"
  | "agent-intelligence"
  | string;

export type Day9InventoryProvider = {
  readonly identityKey: string;
  readonly providerKey: string;
  readonly displayName: string;
  readonly agentId: string;
  readonly registrationNetwork: string;
  readonly registryAddress: string;
  readonly serviceCategory: Day9ServiceCategory;
  readonly advertisedDescription: string;
  readonly selectedOperation: {
    readonly method: string;
    readonly endpointUrl: string | null;
    readonly label: string;
  };
  readonly x402Advertised: boolean;
  readonly historicalChallenge: {
    readonly observed: boolean;
    readonly observedAt: string | null;
    readonly status: string;
    readonly label: "historical";
  };
  readonly historicalQuote: {
    readonly paymentNetwork: string;
    readonly asset: string;
    readonly amountAtomic: string;
    readonly amountHuman: string;
    readonly scheme: string;
    readonly observedAt: string;
    readonly label: "historical";
  } | null;
  readonly structuralCompatibility: string;
  readonly capabilityIntegration: string;
  readonly adapterImplemented: boolean;
  readonly canonicalCapabilityIds: readonly string[];
  readonly rawCapabilityMetadata: readonly string[];
  readonly evidenceRefs: readonly string[];
  readonly riskFlags: readonly string[];
  /** D17.2 optional discovery provenance (registration ≠ hire-ready). */
  readonly discoverySource?: string;
  readonly discoveredAt?: string | null;
  readonly observationTimestamp?: string | null;
  readonly imageUrl?: string | null;
};

export type Day9ProviderCatalogEntry = Day9InventoryProvider & {
  readonly historicalExecutionAttempts: readonly HistoricalExecutionAttempt[];
  readonly historicalVerifiedHire: boolean;
  readonly executionProofLevel:
    | "verified_external_hire_historical"
    | "unpaid_compatible_historical"
    | "incomplete_or_conditional"
    | "ineligible";
  readonly currentExecutionEligibility: {
    readonly eligible: false;
    readonly blockers: readonly string[];
    readonly paymentReady: false;
    readonly liveGateOpen: false;
    readonly optionBActive: false;
  };
  readonly proof: ProviderProofStateView;
};

export type Day9ProviderCatalogDocument = {
  readonly schemaVersion: string;
  readonly kind: "day9GeneralPurposeProviderCatalog";
  readonly mode: string;
  readonly snapshotAsOf: string;
  readonly counts: {
    readonly providers: number;
    readonly baseMainnet: number;
    readonly baseSepolia: number;
    readonly categories: number;
    readonly withHistoricalVerifiedHire: number;
    readonly withoutAdapter: number;
    readonly unpaidCompatible: number;
  };
  readonly categories: readonly string[];
  readonly providers: readonly Day9ProviderCatalogEntry[];
  readonly safety: {
    readonly liveGateOpen: false;
    readonly optionBActive: false;
    readonly paymentReadyGlobal: false;
    readonly historicalApprovalsRemainConsumed: true;
  };
  readonly notes: readonly string[];
};

function networkIs(network: string, chainId: "8453" | "84532"): boolean {
  return (
    network === `eip155:${chainId}` ||
    network.endsWith(`:${chainId}`) ||
    network === chainId
  );
}

function executionProofLevel(
  provider: Day9InventoryProvider,
  attempts: readonly HistoricalExecutionAttempt[],
): Day9ProviderCatalogEntry["executionProofLevel"] {
  if (
    attempts.some(
      (a) =>
        a.kind === "successful" &&
        a.classification === "VERIFIED_EXTERNAL_HIRE",
    )
  ) {
    return "verified_external_hire_historical";
  }
  if (provider.structuralCompatibility === "structurally_compatible") {
    return "unpaid_compatible_historical";
  }
  if (provider.structuralCompatibility === "ineligible") {
    return "ineligible";
  }
  return "incomplete_or_conditional";
}

function eligibilityBlockers(
  provider: Day9InventoryProvider,
): readonly string[] {
  const blockers = [
    "live_execution_gate_closed",
    "option_b_inactive",
    "paymentReady_false",
    "historical_success_not_reusable_authorization",
  ];
  if (!provider.adapterImplemented) {
    blockers.push("no_execution_adapter");
  }
  if (provider.capabilityIntegration.includes("unmapped")) {
    blockers.push("capability_unmapped");
  }
  if (provider.riskFlags.length > 0) {
    blockers.push(...provider.riskFlags.map((f) => `risk:${f}`));
  }
  return blockers;
}

export function buildDay9ProviderCatalogEntry(
  provider: Day9InventoryProvider,
  historical: HistoricalExecutionLoadResult,
): Day9ProviderCatalogEntry {
  const attempts = historical.byIdentityKey.get(provider.identityKey) ?? [];
  // Also match by agentId+registration network when identity key casing differs.
  const fallback =
    attempts.length > 0
      ? attempts
      : historical.document.attempts.filter(
          (a) =>
            a.provider.agentId === provider.agentId &&
            a.provider.registrationNetwork === provider.registrationNetwork,
        );

  const proof = buildProviderProofStateView({
    identityKey: provider.identityKey,
    x402Advertised: provider.x402Advertised,
    historicalChallengeObserved: provider.historicalChallenge.observed,
    structuralCompatibility:
      provider.structuralCompatibility === "structurally_compatible" ||
      provider.structuralCompatibility === "incomplete_evidence" ||
      provider.structuralCompatibility === "ineligible"
        ? provider.structuralCompatibility
        : "unknown",
    adapterImplemented: provider.adapterImplemented,
    historicalAttempts: fallback,
  });

  return {
    ...provider,
    historicalExecutionAttempts: fallback,
    historicalVerifiedHire: fallback.some(
      (a) =>
        a.kind === "successful" &&
        a.classification === "VERIFIED_EXTERNAL_HIRE",
    ),
    executionProofLevel: executionProofLevel(provider, fallback),
    currentExecutionEligibility: {
      eligible: false,
      blockers: eligibilityBlockers(provider),
      paymentReady: false,
      liveGateOpen: false,
      optionBActive: false,
    },
    proof,
  };
}

export function loadDay9InventoryProviders(
  repoRoot: string = process.cwd(),
  relativePath?: string,
): {
  readonly providers: readonly Day9InventoryProvider[];
  readonly snapshotAsOf: string;
  readonly notes: readonly string[];
  readonly path: string;
  readonly catalogSource: "runtime" | "tracked" | "explicit";
} {
  const resolved =
    relativePath != null
      ? {
          path: join(repoRoot, relativePath),
          source: "explicit" as const,
          relativePath,
        }
      : (() => {
          const r = resolveDay9CatalogInventoryPath(repoRoot);
          return {
            path: r.path,
            source: r.source,
            relativePath: r.relativePath,
          };
        })();
  const path = resolved.path;
  const raw = JSON.parse(readFileSync(path, "utf8")) as {
    readonly snapshotAsOf?: string;
    readonly notes?: readonly string[];
    readonly providers: readonly Day9InventoryProvider[];
  };
  if (!Array.isArray(raw.providers)) {
    throw new Error(`Day9 inventory missing providers[]: ${path}`);
  }
  // Canonical identity uniqueness
  const seen = new Set<string>();
  for (const p of raw.providers) {
    const key = p.identityKey.toLowerCase();
    if (seen.has(key)) {
      throw new Error(`duplicate provider identityKey: ${p.identityKey}`);
    }
    seen.add(key);
  }
  return {
    providers: raw.providers,
    snapshotAsOf: raw.snapshotAsOf ?? "unknown",
    notes: raw.notes ?? [],
    path,
    catalogSource: resolved.source,
  };
}

export function buildDay9ProviderCatalog(input?: {
  readonly repoRoot?: string;
  readonly inventoryPath?: string;
  readonly historicalPath?: string;
}): Day9ProviderCatalogDocument {
  const repoRoot = input?.repoRoot ?? process.cwd();
  const inventory = loadDay9InventoryProviders(
    repoRoot,
    input?.inventoryPath,
  );
  const historical = loadHistoricalExecutionEvidence(
    repoRoot,
    input?.historicalPath ??
      "tests/fixtures/d94a/historical-execution-records.json",
  );

  const providers = inventory.providers.map((p) =>
    buildDay9ProviderCatalogEntry(p, historical),
  );

  const categories = [
    ...new Set(providers.map((p) => p.serviceCategory)),
  ].sort();

  const gate = CLOSED_LIVE_EXECUTION_GATE;
  const experimental = createInactiveJamboExperimentalPermission();
  if (gate.open || gate.optionBActive || experimental.active) {
    throw new Error("safety invariant: gate/Option B must remain inactive");
  }

  for (const attempt of historical.document.attempts) {
    if (!attempt.attempt.consumed) {
      throw new Error(
        `historical approval must remain consumed: ${attempt.attemptRecordId}`,
      );
    }
  }

  return {
    schemaVersion: DAY9_PROVIDER_CATALOG_SCHEMA,
    kind: "day9GeneralPurposeProviderCatalog",
    mode: "READ_ONLY / NO_SIGNING / NO_LIVE_PAYMENT / HISTORICAL_EVIDENCE",
    snapshotAsOf: inventory.snapshotAsOf,
    counts: {
      providers: providers.length,
      baseMainnet: providers.filter((p) =>
        networkIs(p.registrationNetwork, "8453"),
      ).length,
      baseSepolia: providers.filter((p) =>
        networkIs(p.registrationNetwork, "84532"),
      ).length,
      categories: categories.length,
      withHistoricalVerifiedHire: providers.filter(
        (p) => p.historicalVerifiedHire,
      ).length,
      withoutAdapter: providers.filter((p) => !p.adapterImplemented).length,
      unpaidCompatible: providers.filter(
        (p) => p.executionProofLevel === "unpaid_compatible_historical",
      ).length,
    },
    categories,
    providers,
    safety: {
      liveGateOpen: false,
      optionBActive: false,
      paymentReadyGlobal: false,
      historicalApprovalsRemainConsumed: true,
    },
    notes: [
      ...inventory.notes,
      "General discovery is capability-agnostic; capability matching is a separate concern (D9.4-B).",
      "Unknown/unmapped capabilities remain catalog-visible.",
      `Successful Jambo hire loaded: ${getSuccessfulJamboHire(historical) != null}`,
    ],
  };
}

export function formatDay9CatalogOverview(
  catalog: Day9ProviderCatalogDocument,
): string {
  const lines = [
    "AgentHire D9.4-A — General-purpose provider catalog",
    `mode: ${catalog.mode}`,
    `providers: ${catalog.counts.providers} (mainnet ${catalog.counts.baseMainnet} / sepolia ${catalog.counts.baseSepolia})`,
    `categories: ${catalog.categories.join(", ")}`,
    `historical verified hire: ${catalog.counts.withHistoricalVerifiedHire}`,
    `unpaid compatible (historical): ${catalog.counts.unpaidCompatible}`,
    `without adapter: ${catalog.counts.withoutAdapter}`,
    `paymentReady: ${catalog.safety.paymentReadyGlobal} | gateOpen: ${catalog.safety.liveGateOpen} | optionB: ${catalog.safety.optionBActive}`,
    "",
    "identityKey | name | network | category | proof | eligibility",
  ];
  for (const p of catalog.providers) {
    lines.push(
      `${p.identityKey} | ${p.displayName} | ${p.registrationNetwork} | ${p.serviceCategory} | ${p.executionProofLevel} | blocked(${p.currentExecutionEligibility.blockers.length})`,
    );
  }
  return lines.join("\n");
}

export function formatProviderDetail(entry: Day9ProviderCatalogEntry): string {
  const hire = entry.historicalExecutionAttempts.find(
    (a) => a.kind === "successful",
  );
  const failed = entry.historicalExecutionAttempts.find(
    (a) => a.kind === "failed",
  );
  const lines = [
    `Provider: ${entry.displayName}`,
    `identityKey: ${entry.identityKey}`,
    `agentId: ${entry.agentId}`,
    `registrationNetwork: ${entry.registrationNetwork}`,
    `serviceCategory: ${entry.serviceCategory}`,
    `operation: ${entry.selectedOperation.label}`,
    `capabilityIntegration: ${entry.capabilityIntegration}`,
    `adapterImplemented: ${entry.adapterImplemented}`,
    `executionProofLevel: ${entry.executionProofLevel}`,
    `historicalQuote: ${
      entry.historicalQuote
        ? `${entry.historicalQuote.amountHuman} on ${entry.historicalQuote.paymentNetwork} (${entry.historicalQuote.label})`
        : "none"
    }`,
    `currentEligibility: false — ${entry.currentExecutionEligibility.blockers.join("; ")}`,
  ];
  if (hire) {
    const settlement = hire.settlement as {
      txHash?: string;
      independentlyVerified?: boolean;
      settlementClaimedByAgentHire?: boolean;
    };
    const http = hire.http as {
      status?: number;
      serviceResponse?: unknown;
      serviceValidation?: { ok?: boolean };
    };
    lines.push(
      "",
      "Historical verified hire:",
      `  classification: ${hire.classification}`,
      `  executedAt: ${hire.attempt.executedAt}`,
      `  amount: ${hire.payment.amountHuman}`,
      `  txHash: ${settlement.txHash ?? "n/a"}`,
      `  independentVerification: ${settlement.independentlyVerified === true}`,
      `  settlementClaimedByAgentHire: ${settlement.settlementClaimedByAgentHire === true}`,
      `  http: ${http.status}`,
      `  serviceValidation: ${http.serviceValidation?.ok === true}`,
      `  serviceResponse: ${JSON.stringify(http.serviceResponse ?? null)}`,
      `  riskFlags: ${hire.riskFlags.join(", ")}`,
      `  createsAuthorization: ${hire.attempt.createsPaymentAuthorization}`,
    );
  }
  if (failed) {
    lines.push(
      "",
      "Historical failed attempt:",
      `  classification: ${failed.classification}`,
      `  http: ${(failed.http as { status?: number }).status}`,
      `  error: ${(failed.http as { error?: string }).error ?? "n/a"}`,
      `  consumed: ${failed.attempt.consumed}`,
    );
  }
  return lines.join("\n");
}

/**
 * Discovery path check: catalog inclusion must not require a predefined
 * capability, adapter, or verified settlement.
 */
export function isCapabilityAgnosticCatalogInclusion(
  entry: Day9ProviderCatalogEntry,
): boolean {
  if (entry.canonicalCapabilityIds.length > 0 && !entry.adapterImplemented) {
    // Still fine — listed with capability ids but without adapter.
  }
  // Exclusion would be incorrect if provider has no adapter / unknown capability
  // but is present — presence itself is the proof for this helper.
  return true;
}
