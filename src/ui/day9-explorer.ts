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

export type Day9ObservedFee = {
  readonly amountHuman: string;
  readonly label: "previously-observed";
};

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
  /** Evidence-backed historical quote only — never invent live prices. */
  readonly observedFee: Day9ObservedFee | null;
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
  const quote = entry.historicalQuote;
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
    observedFee:
      quote?.amountHuman != null && quote.amountHuman.trim() !== ""
        ? { amountHuman: quote.amountHuman, label: "previously-observed" }
        : null,
  };
}

export function loadDay9ExplorerCatalog(
  repoRoot: string = process.cwd(),
): Day9ProviderCatalogDocument {
  return buildDay9ProviderCatalog({ repoRoot });
}

export type Day9HirePrepAvailability =
  | "hire-prep-available"
  | "historical-and-hire-prep"
  | "advertised-only";

export type Day9UserFacingStatus = {
  readonly hirePrep: Day9HirePrepAvailability;
  readonly hirePrepLabel: string;
  readonly categoryLabel: string;
  readonly serviceSummary: string;
};

const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  "protocol-demonstration": "Protocol Demo",
  "notarization-escrow": "Notarization & Escrow",
  "wallet-intelligence": "Wallet Intelligence",
  "general-purpose-utilities": "General Utilities",
  "smart-contract-security": "Smart Contract Security",
  "search-research": "Search & Research",
  "market-data": "Market Data",
  "market-intelligence": "Market Intelligence",
  "agent-intelligence": "Agent Intelligence",
  analytics: "Analytics",
  other: "Other",
};

const CATEGORY_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "protocol-demonstration":
    "x402 protocol demonstration agents, including Base Sepolia demos.",
  "notarization-escrow":
    "Notarization, escrow, and evaluator-backed agent job routing.",
  "wallet-intelligence":
    "EVM wallet facts, balances, and related account summaries.",
  "general-purpose-utilities":
    "Utility APIs such as JSON validation and conversion helpers.",
  "smart-contract-security":
    "Smart-contract scanners and security risk analysis services.",
  "search-research": "Web search and security intelligence research tools.",
  "market-intelligence":
    "Trading intelligence, market maps, and agent infrastructure signals.",
  "agent-intelligence":
    "Agent profiles and discovery-oriented intelligence surfaces.",
};

/** Featured interactive category cards (existing Day 9 taxonomy). */
export const DISCOVER_FEATURED_CATEGORY_IDS = [
  "wallet-intelligence",
  "general-purpose-utilities",
  "protocol-demonstration",
  "smart-contract-security",
] as const;

export type DiscoverFeaturedCategoryId =
  (typeof DISCOVER_FEATURED_CATEGORY_IDS)[number];

export function categoryLabelFor(serviceCategory: string): string {
  return CATEGORY_LABELS[serviceCategory] ?? humanizeToken(serviceCategory);
}

export function categoryDescriptionFor(serviceCategory: string): string {
  return (
    CATEGORY_DESCRIPTIONS[serviceCategory] ??
    "Registered agents in this service category."
  );
}

function humanizeToken(value: string): string {
  return value
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function hirePrepAvailabilityFor(
  provider: Pick<
    Day9ExplorerPresentation,
    "integrationKind" | "selectedOperationLabel" | "serviceCategory"
  >,
): Day9UserFacingStatus {
  const categoryLabel = categoryLabelFor(provider.serviceCategory);
  if (provider.integrationKind === "adapter-integrated") {
    return {
      hirePrep: "hire-prep-available",
      hirePrepLabel: "Ready for Hire",
      categoryLabel,
      serviceSummary: provider.selectedOperationLabel,
    };
  }
  if (provider.integrationKind === "jambo-offline-bridge") {
    return {
      hirePrep: "historical-and-hire-prep",
      hirePrepLabel: "Ready for Hire",
      categoryLabel,
      serviceSummary: provider.selectedOperationLabel,
    };
  }
  return {
    hirePrep: "advertised-only",
    hirePrepLabel: "Other",
    categoryLabel,
    serviceSummary: provider.selectedOperationLabel,
  };
}

export function presentDay9UserFacing(
  provider: Day9ExplorerPresentation,
): Day9ExplorerPresentation & Day9UserFacingStatus {
  return {
    ...provider,
    ...hirePrepAvailabilityFor(provider),
  };
}

export type Day9DiscoverFilters = {
  readonly repoRoot?: string;
  readonly network?: Day9ExplorerNetworkFilter;
  readonly includeUnintegrated?: boolean;
  readonly q?: string;
  readonly category?: string;
};

function matchesQuery(
  provider: Day9ExplorerPresentation,
  q: string,
): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  // Search covers name, capability, category id/label, and network id/label.
  const haystack = [
    provider.displayName,
    provider.advertisedDescription,
    provider.serviceCategory,
    categoryLabelFor(provider.serviceCategory),
    provider.selectedOperationLabel,
    provider.networkLabel,
    provider.registrationNetwork,
    provider.providerKey,
    provider.agentId,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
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
  // Source-level uniqueness for React lists keyed by identityKey.
  {
    const seen = new Set<string>();
    entries = entries.filter((p) => {
      if (seen.has(p.identityKey)) return false;
      seen.add(p.identityKey);
      return true;
    });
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

/** Unified Discover Agents listing with search + category + network filters. */
export function listDiscoverAgents(options?: Day9DiscoverFilters): {
  readonly mode: typeof DAY9_EXPLORER_MODE;
  readonly source: typeof DAY9_EXPLORER_SOURCE;
  readonly catalog: Day9ProviderCatalogDocument;
  readonly snapshotAsOf: string;
  readonly freshnessLabel: string;
  readonly providers: readonly (Day9ExplorerPresentation &
    Day9UserFacingStatus)[];
  readonly categories: readonly {
    readonly id: string;
    readonly label: string;
    readonly description: string;
    readonly count: number;
  }[];
  readonly featuredCategories: readonly {
    readonly id: DiscoverFeaturedCategoryId;
    readonly label: string;
    readonly description: string;
    readonly count: number;
  }[];
  readonly counts: {
    readonly total: number;
    readonly filtered: number;
    readonly baseMainnet: number;
    readonly baseSepolia: number;
    readonly unintegrated: number;
    readonly jamboBridge: number;
    readonly integrated: number;
  };
} {
  const base = listDay9ExplorerProviders({
    repoRoot: options?.repoRoot,
    network: options?.network,
    includeUnintegrated: options?.includeUnintegrated,
  });
  const q = options?.q?.trim() ?? "";
  const category = options?.category?.trim() ?? "";

  const categoryTallies = new Map<string, number>();
  for (const p of base.providers) {
    categoryTallies.set(
      p.serviceCategory,
      (categoryTallies.get(p.serviceCategory) ?? 0) + 1,
    );
  }
  const categories = [...categoryTallies.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, count]) => ({
      id,
      label: categoryLabelFor(id),
      description: categoryDescriptionFor(id),
      count,
    }));

  const featuredCategories = DISCOVER_FEATURED_CATEGORY_IDS.map((id) => ({
    id,
    label: categoryLabelFor(id),
    description: categoryDescriptionFor(id),
    count: categoryTallies.get(id) ?? 0,
  }));

  let filtered = base.providers;
  if (category) {
    filtered = filtered.filter((p) => p.serviceCategory === category);
  }
  if (q) {
    filtered = filtered.filter((p) => matchesQuery(p, q));
  }

  const snapshotAsOf = base.catalog.snapshotAsOf;
  const freshnessLabel = `Captured offline catalog · snapshot ${snapshotAsOf} · not live registry search`;

  return {
    mode: base.mode,
    source: base.source,
    catalog: base.catalog,
    snapshotAsOf,
    freshnessLabel,
    providers: filtered.map(presentDay9UserFacing),
    categories,
    featuredCategories,
    counts: {
      ...base.counts,
      filtered: filtered.length,
    },
  };
}

export function getDiscoverAgentByIdentityKey(
  identityKey: string,
  repoRoot?: string,
): (Day9ExplorerPresentation & Day9UserFacingStatus) | null {
  const explorer = listDay9ExplorerProviders({
    repoRoot,
    includeUnintegrated: true,
  });
  const hit = explorer.providers.find((p) => p.identityKey === identityKey);
  return hit ? presentDay9UserFacing(hit) : null;
}

export function isSafeDiscoverIdentityKey(value: string): boolean {
  if (!value || value.length > 220) return false;
  if (value.includes("..") || value.includes("\\") || value.includes("\0")) {
    return false;
  }
  return /^[a-zA-Z0-9:./_-]+$/.test(value);
}
