/**
 * D10.4 — Day 9 Agent Explorer helpers.
 *
 * Uses tracked fixtures via buildDay9ProviderCatalog — no gitignored
 * docs/marketplace/evidence dependency.
 *
 * OFFLINE_ONLY / NO_PROVIDER_IO / NO_RPC / NO_SIGNING / NO_PAYMENT
 */

import {
  buildDay9ProviderCatalog,
  type Day9ProviderCatalogDocument,
  type Day9ProviderCatalogEntry,
} from "../marketplace/day9-provider-catalog.ts";

export const DAY9_EXPLORER_SOURCE =
  "tests/fixtures/d94a/representative-provider-inventory.json" as const;

export const DAY9_EXPLORER_MODE =
  "DAY9_TRACKED_CATALOG / OFFLINE_ONLY / NO_GITIGNORED_MARKETPLACE_EVIDENCE" as const;

export type Day9ExplorerNetworkFilter = "all" | "eip155:8453" | "eip155:84532";

export type Day9ExplorerIntegrationKind =
  | "adapter-integrated"
  | "jambo-offline-bridge"
  | "unintegrated";

export type Day9ExplorerPresentation = {
  readonly identityKey: string;
  readonly providerKey: string;
  readonly displayName: string;
  readonly agentId: string;
  readonly registrationNetwork: string;
  readonly networkLabel: string;
  readonly serviceCategory: string;
  readonly advertisedDescription: string;
  readonly adapterImplemented: boolean;
  /** True for Jambo offline hire-prep + historical bridge (not a blank unintegrated stub). */
  readonly jamboOfflineBridge: boolean;
  readonly integrationKind: Day9ExplorerIntegrationKind;
  readonly integrationLabel: string;
  readonly historicalVerifiedHire: boolean;
  readonly executionProofLevel: Day9ProviderCatalogEntry["executionProofLevel"];
  readonly paymentReady: false;
  readonly liveGateOpen: false;
  readonly optionBActive: false;
  readonly eligibilityBlockers: readonly string[];
  readonly selectedOperationLabel: string;
  readonly riskFlags: readonly string[];
};

function networkLabel(network: string): string {
  if (network === "eip155:84532" || network.endsWith(":84532")) {
    return "Base Sepolia";
  }
  if (network === "eip155:8453" || network.endsWith(":8453")) {
    return "Base Mainnet";
  }
  return network;
}

/** Jambo is bridged offline (historical inspect + fresh-prep) without a live payment adapter. */
export function isJamboOfflineBridge(
  entry: Pick<Day9ProviderCatalogEntry, "providerKey" | "identityKey">,
): boolean {
  const key = `${entry.providerKey} ${entry.identityKey}`.toLowerCase();
  return key.includes("jambo");
}

function integrationKind(
  entry: Day9ProviderCatalogEntry,
): Day9ExplorerIntegrationKind {
  if (entry.adapterImplemented) return "adapter-integrated";
  if (isJamboOfflineBridge(entry)) return "jambo-offline-bridge";
  return "unintegrated";
}

function integrationLabel(entry: Day9ProviderCatalogEntry): string {
  switch (integrationKind(entry)) {
    case "adapter-integrated":
      return "adapter-integrated";
    case "jambo-offline-bridge":
      return "jambo-offline-bridge (historical + fresh-prep; no live payment adapter)";
    case "unintegrated":
      return "unintegrated (visible)";
  }
}

export function presentDay9Provider(
  entry: Day9ProviderCatalogEntry,
): Day9ExplorerPresentation {
  const kind = integrationKind(entry);
  return {
    identityKey: entry.identityKey,
    providerKey: entry.providerKey,
    displayName: entry.displayName,
    agentId: entry.agentId,
    registrationNetwork: entry.registrationNetwork,
    networkLabel: networkLabel(entry.registrationNetwork),
    serviceCategory: entry.serviceCategory,
    advertisedDescription: entry.advertisedDescription,
    adapterImplemented: entry.adapterImplemented,
    jamboOfflineBridge: kind === "jambo-offline-bridge",
    integrationKind: kind,
    integrationLabel: integrationLabel(entry),
    historicalVerifiedHire: entry.historicalVerifiedHire,
    executionProofLevel: entry.executionProofLevel,
    paymentReady: false,
    liveGateOpen: false,
    optionBActive: false,
    eligibilityBlockers: entry.currentExecutionEligibility.blockers,
    selectedOperationLabel: entry.selectedOperation.label,
    riskFlags: entry.riskFlags,
  };
}

export function loadDay9ExplorerCatalog(
  repoRoot: string = process.cwd(),
): Day9ProviderCatalogDocument {
  return buildDay9ProviderCatalog({ repoRoot });
}

export function listDay9ExplorerProviders(options?: {
  readonly repoRoot?: string;
  readonly network?: Day9ExplorerNetworkFilter;
  readonly includeUnintegrated?: boolean;
}): {
  readonly mode: typeof DAY9_EXPLORER_MODE;
  readonly source: typeof DAY9_EXPLORER_SOURCE;
  readonly catalog: Day9ProviderCatalogDocument;
  readonly providers: readonly Day9ExplorerPresentation[];
  readonly counts: {
    readonly total: number;
    readonly baseMainnet: number;
    readonly baseSepolia: number;
    readonly unintegrated: number;
    readonly jamboBridge: number;
    readonly integrated: number;
  };
} {
  const catalog = loadDay9ExplorerCatalog(options?.repoRoot);
  const includeUnintegrated = options?.includeUnintegrated !== false;
  const network = options?.network ?? "all";

  let entries = [...catalog.providers];
  if (network !== "all") {
    entries = entries.filter((p) => p.registrationNetwork === network);
  }
  if (!includeUnintegrated) {
    entries = entries.filter((p) => p.adapterImplemented);
  }

  const providers = entries.map(presentDay9Provider);
  const integrated = catalog.providers.filter((p) => p.adapterImplemented)
    .length;
  const jamboBridge = catalog.providers.filter((p) =>
    isJamboOfflineBridge(p),
  ).length;
  const unintegrated = catalog.providers.filter(
    (p) => !p.adapterImplemented && !isJamboOfflineBridge(p),
  ).length;

  return {
    mode: DAY9_EXPLORER_MODE,
    source: DAY9_EXPLORER_SOURCE,
    catalog,
    providers,
    counts: {
      total: catalog.providers.length,
      baseMainnet: catalog.counts.baseMainnet,
      baseSepolia: catalog.counts.baseSepolia,
      unintegrated,
      jamboBridge,
      integrated,
    },
  };
}
