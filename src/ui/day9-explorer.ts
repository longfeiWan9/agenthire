/**
 * D10.4 / D17.2 — Day 9 Agent Explorer helpers.
 *
 * Loads last-known-good Day 9 catalog (tracked fixture, optional runtime
 * unpaid refresh overlay). No per-keystroke external requests.
 *
 * OFFLINE_ONLY default / NO_PROVIDER_IO on initial load / NO_SIGNING / NO_PAYMENT
 */

import {
  buildDay9ProviderCatalog,
  type Day9ProviderCatalogDocument,
  type Day9ProviderCatalogEntry,
} from "../marketplace/day9-provider-catalog.ts";
import {
  listIndependentX402Services,
  type CatalogSourceKind,
} from "../marketplace/independent-x402-catalog.ts";
import { cleanCatalogDescription } from "./product-copy.ts";
import { presentObservedFees } from "../marketplace/discovery-catalog-pricing.ts";
import {
  deriveServiceCounts,
  presentServicesSummary,
} from "../marketplace/discovery-services-summary.ts";
import { formatDiscoverCardDescription } from "../marketplace/discovery-safe-metadata.ts";
import {
  getAdvertisedCapabilitySummaryForIdentity,
} from "./advertised-capabilities.ts";

export const DAY9_EXPLORER_SOURCE =
  "tests/fixtures/d94a/representative-provider-inventory.json" as const;

export const DAY9_EXPLORER_MODE =
  "DAY9_TRACKED_CATALOG / OFFLINE_ONLY / NO_GITIGNORED_MARKETPLACE_EVIDENCE" as const;

export type Day9ExplorerNetworkFilter = "all" | "eip155:8453" | "eip155:84532";

export type Day9ExplorerIntegrationKind =
  | "adapter-integrated"
  | "jambo-offline-bridge"
  | "unintegrated"
  | "independent-x402";

export type DiscoverCatalogSourceKind = CatalogSourceKind;

export type Day9ObservedFee = {
  readonly amountHuman: string;
  readonly label: "previously-observed" | "from-lowest-observed" | "request-quote" | "unavailable";
  readonly feeLabel: string;
  readonly provenanceLabel: string;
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
  readonly shortDescription: string;
  readonly adapterImplemented: boolean;
  /** True for Jambo offline hire-prep + historical bridge (not a blank unintegrated stub). */
  readonly jamboOfflineBridge: boolean;
  /** ERC-8004 registry row vs independent x402 integration. */
  readonly catalogSourceKind: DiscoverCatalogSourceKind;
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
  readonly discoverySource: string;
  readonly discoveredAt: string | null;
  readonly observationTimestamp: string | null;
  readonly x402Advertised: boolean;
  readonly imageUrl: string | null;
  readonly servicesLabel: string;
  readonly knownServices: number | null;
  readonly hireReadyServices: number | null;
  readonly rawCapabilityMetadata: readonly string[];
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
    case "independent-x402":
      return "independent-x402";
  }
}

function shortDescriptionFor(description: string): string {
  return formatDiscoverCardDescription(description, {
    maxLength: 140,
    fallback: "Service description not available.",
  });
}

function feePresentationFor(
  entry: Day9ProviderCatalogEntry,
): Day9ObservedFee {
  const quote = entry.historicalQuote;
  const presented = presentObservedFees({
    observations: quote
      ? [
          {
            amountAtomic: quote.amountAtomic,
            amountHuman: quote.amountHuman,
            asset: quote.asset,
            paymentNetwork: quote.paymentNetwork,
          },
        ]
      : [],
    supportsDynamicQuote: false,
  });
  const label =
    presented.kind === "from-lowest"
      ? ("from-lowest-observed" as const)
      : presented.kind === "request-quote"
        ? ("request-quote" as const)
        : presented.kind === "unavailable" || presented.kind === "incompatible"
          ? ("unavailable" as const)
          : ("previously-observed" as const);
  return {
    amountHuman: presented.amountHuman,
    label,
    feeLabel: presented.feeLabel,
    provenanceLabel: presented.provenanceLabel,
  };
}

function servicesPresentationFor(
  entry: Day9ProviderCatalogEntry,
  kind: Day9ExplorerIntegrationKind,
  repoRoot?: string,
): {
  readonly servicesLabel: string;
  readonly knownServices: number | null;
  readonly hireReadyServices: number | null;
} {
  const summary = getAdvertisedCapabilitySummaryForIdentity(
    entry.identityKey,
    repoRoot ?? process.cwd(),
  );
  const hirePrep =
    kind === "adapter-integrated"
      ? ("hire-prep-available" as const)
      : kind === "jambo-offline-bridge"
        ? ("historical-and-hire-prep" as const)
        : ("advertised-only" as const);
  const counts = deriveServiceCounts({
    hirePrep,
    hasSelectedOperationLabel: Boolean(entry.selectedOperation.label?.trim()),
    hirePrepServiceCount: summary?.hirePrepServices.length ?? null,
    advertisedSampleCount: summary?.advertisedSamples.length ?? null,
    totalCapturedResources: summary?.totalCapturedX402Resources ?? null,
  });
  const presented = presentServicesSummary(counts);
  return {
    servicesLabel: presented.label,
    knownServices: presented.knownServices,
    hireReadyServices: presented.hireReadyServices,
  };
}

export function presentDay9Provider(
  entry: Day9ProviderCatalogEntry,
  options?: { readonly repoRoot?: string },
): Day9ExplorerPresentation {
  const kind = integrationKind(entry);
  const services = servicesPresentationFor(entry, kind, options?.repoRoot);
  return {
    identityKey: entry.identityKey,
    providerKey: entry.providerKey,
    displayName: entry.displayName,
    agentId: entry.agentId,
    registrationNetwork: entry.registrationNetwork,
    networkLabel: networkLabel(entry.registrationNetwork),
    serviceCategory: entry.serviceCategory,
    advertisedDescription: cleanCatalogDescription(entry.advertisedDescription),
    shortDescription: shortDescriptionFor(
      cleanCatalogDescription(entry.advertisedDescription),
    ),
    adapterImplemented: entry.adapterImplemented,
    jamboOfflineBridge: kind === "jambo-offline-bridge",
    catalogSourceKind: "erc-8004",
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
    observedFee: feePresentationFor(entry),
    discoverySource: entry.discoverySource ?? "day9-tracked-inventory",
    discoveredAt: entry.discoveredAt ?? null,
    observationTimestamp: entry.observationTimestamp ?? null,
    x402Advertised: entry.x402Advertised,
    imageUrl: entry.imageUrl ?? null,
    servicesLabel:
      kind === "jambo-offline-bridge"
        ? "1 service listed · hiring unavailable"
        : services.servicesLabel,
    knownServices: services.knownServices,
    hireReadyServices: services.hireReadyServices,
    rawCapabilityMetadata: entry.rawCapabilityMetadata,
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
  "protocol-demonstration": "Protocol Service",
  "notarization-escrow": "Notarization & Escrow",
  "wallet-intelligence": "Wallet Intelligence",
  "general-purpose-utilities": "General Utilities",
  "smart-contract-security": "Smart Contract Security",
  "search-research": "Search & Research",
  "market-data": "Market Data",
  "market-intelligence": "Market Intelligence",
  "agent-intelligence": "Agent Intelligence",
  analytics: "Analytics",
  uncategorized: "Uncategorized",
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

/** D17.2 broad category groups for quick filters (map only where justified). */
export type DiscoverBroadCategoryId =
  | "data-research"
  | "development"
  | "blockchain"
  | "utilities"
  | "all";

export const DISCOVER_BROAD_CATEGORIES: readonly {
  readonly id: DiscoverBroadCategoryId;
  readonly label: string;
}[] = [
  { id: "data-research", label: "Data & Research" },
  { id: "development", label: "Development" },
  { id: "blockchain", label: "Blockchain" },
  { id: "utilities", label: "Utilities" },
  { id: "all", label: "All Categories" },
] as const;

const BROAD_CATEGORY_MEMBERS: Readonly<
  Record<Exclude<DiscoverBroadCategoryId, "all">, readonly string[]>
> = {
  "data-research": [
    "search-research",
    "market-intelligence",
    "market-data",
    "agent-intelligence",
  ],
  development: ["general-purpose-utilities", "protocol-demonstration"],
  blockchain: [
    "wallet-intelligence",
    "smart-contract-security",
    "notarization-escrow",
  ],
  utilities: ["general-purpose-utilities", "uncategorized", "other"],
};

export function broadCategoryForServiceCategory(
  serviceCategory: string,
): Exclude<DiscoverBroadCategoryId, "all"> | null {
  for (const [broad, members] of Object.entries(BROAD_CATEGORY_MEMBERS) as [
    Exclude<DiscoverBroadCategoryId, "all">,
    readonly string[],
  ][]) {
    if (members.includes(serviceCategory)) return broad;
  }
  return null;
}

export type DiscoverTabFilter = "all" | "ready-to-hire";

export type DiscoverSortId =
  | "hire-ready-first"
  | "name-asc"
  | "name-desc"
  | "recently-discovered";

export const DISCOVER_PAGE_SIZE = 10;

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

/** Tooltip / short explanation for Dimension A Ready-to-hire (not a payment guarantee). */
export const READY_TO_HIRE_EXPLANATION =
  "Services currently supported for hiring through AgentHire." as const;

/** Dimension A — not integrated (does not claim inactive / no-x402 / unusable). */
export const NOT_INTEGRATED_EXPLANATION =
  "Hiring through AgentHire is not yet supported." as const;

export const OFFLINE_DEMO_EXPLANATION =
  "This agent cannot currently be hired through AgentHire." as const;

export function hirePrepAvailabilityFor(
  provider: Pick<
    Day9ExplorerPresentation,
    | "integrationKind"
    | "selectedOperationLabel"
    | "serviceCategory"
    | "servicesLabel"
  >,
): Day9UserFacingStatus {
  const categoryLabel = categoryLabelFor(provider.serviceCategory);
  if (
    provider.integrationKind === "adapter-integrated" ||
    provider.integrationKind === "independent-x402"
  ) {
    return {
      hirePrep: "hire-prep-available",
      hirePrepLabel: "Ready to hire",
      categoryLabel,
      serviceSummary: provider.servicesLabel || provider.selectedOperationLabel,
    };
  }
  if (provider.integrationKind === "jambo-offline-bridge") {
    return {
      hirePrep: "historical-and-hire-prep",
      hirePrepLabel: "Hiring unavailable",
      categoryLabel,
      serviceSummary: provider.servicesLabel || provider.selectedOperationLabel,
    };
  }
  return {
    hirePrep: "advertised-only",
    hirePrepLabel: "Not integrated",
    categoryLabel,
    serviceSummary: provider.servicesLabel || provider.selectedOperationLabel,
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

function matchesQuery(
  provider: Day9ExplorerPresentation,
  q: string,
): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    provider.displayName,
    provider.advertisedDescription,
    provider.shortDescription,
    provider.serviceCategory,
    categoryLabelFor(provider.serviceCategory),
    provider.selectedOperationLabel,
    provider.servicesLabel,
    provider.networkLabel,
    provider.registrationNetwork,
    provider.providerKey,
    provider.agentId,
    ...provider.rawCapabilityMetadata,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

/**
 * Ordinary live hire-ready inventory (Dimension A).
 * Jambo offline demo is intentionally excluded from this count/filter.
 * Independent x402 integrations (e.g. QuickNode) are included when hire-prep exists.
 */
function isReadyToHire(
  provider: Pick<Day9ExplorerPresentation, "integrationKind">,
): boolean {
  return (
    provider.integrationKind === "adapter-integrated" ||
    provider.integrationKind === "independent-x402"
  );
}

function presentIndependentX402Provider(
  entry: ReturnType<typeof listIndependentX402Services>[number],
): Day9ExplorerPresentation {
  return {
    identityKey: entry.identityKey,
    providerKey: entry.providerKey,
    displayName: entry.displayName,
    agentId: entry.agentId,
    registrationNetwork: entry.registrationNetwork,
    networkLabel: entry.networkLabel,
    serviceCategory: entry.serviceCategory,
    advertisedDescription: entry.advertisedDescription,
    shortDescription: entry.shortDescription,
    adapterImplemented: true,
    jamboOfflineBridge: false,
    catalogSourceKind: "independent-x402",
    integrationKind: "independent-x402",
    integrationLabel: "independent-x402",
    historicalVerifiedHire: entry.historicalVerifiedHire,
    executionProofLevel: "verified_external_hire_historical",
    paymentReady: false,
    liveGateOpen: false,
    optionBActive: false,
    eligibilityBlockers: [
      "independent_x402_live_execution_gated",
      "not_an_erc8004_registration",
    ],
    selectedOperationLabel: entry.selectedOperationLabel,
    riskFlags: ["independent-x402", "not-erc-8004"],
    observedFee: entry.observedFee,
    discoverySource: entry.discoverySource,
    discoveredAt: null,
    observationTimestamp: null,
    x402Advertised: true,
    imageUrl: null,
    servicesLabel: "1 service · Independent x402",
    knownServices: 1,
    hireReadyServices: 1,
    rawCapabilityMetadata: [
      entry.sourceLabel,
      entry.supportedOperation,
      entry.rpcTargetLabel,
    ],
  };
}

export function isOfflineDemo(
  provider: Pick<Day9ExplorerPresentation, "integrationKind">,
): boolean {
  return provider.integrationKind === "jambo-offline-bridge";
}

export function sortDiscoverAgents(
  providers: readonly (Day9ExplorerPresentation & Day9UserFacingStatus)[],
  sort: DiscoverSortId,
): (Day9ExplorerPresentation & Day9UserFacingStatus)[] {
  const copy = [...providers];
  const byNameAsc = (
    a: Day9ExplorerPresentation,
    b: Day9ExplorerPresentation,
  ) =>
    a.displayName.localeCompare(b.displayName, undefined, {
      sensitivity: "base",
    }) || a.identityKey.localeCompare(b.identityKey);

  switch (sort) {
    case "name-asc":
      return copy.sort(byNameAsc);
    case "name-desc":
      return copy.sort((a, b) => byNameAsc(b, a));
    case "recently-discovered":
      return copy.sort((a, b) => {
        const at = a.discoveredAt ?? a.observationTimestamp ?? "";
        const bt = b.discoveredAt ?? b.observationTimestamp ?? "";
        if (at && bt && at !== bt) return bt.localeCompare(at);
        if (at && !bt) return -1;
        if (!at && bt) return 1;
        return byNameAsc(a, b);
      });
    case "hire-ready-first":
    default:
      return copy.sort((a, b) => {
        const rank = (p: Day9ExplorerPresentation) =>
          isReadyToHire(p) ? 0 : isOfflineDemo(p) ? 1 : 2;
        const ar = rank(a);
        const br = rank(b);
        if (ar !== br) return ar - br;
        return byNameAsc(a, b);
      });
  }
}

export function formatDiscoverFreshnessLabel(input: {
  readonly snapshotAsOf: string;
  readonly catalogSource: "runtime" | "tracked" | "explicit";
  readonly refreshState?:
    | "cached"
    | "refreshed"
    | "refresh_failed"
    | "refreshing"
    | "catalog_unavailable";
}): string {
  const when = input.snapshotAsOf || "unknown";
  if (input.refreshState === "refresh_failed") {
    return `Refresh unavailable — showing last successful catalog · ${when}`;
  }
  if (input.refreshState === "refreshing") {
    return `Refreshing agents… · last successful ${when}`;
  }
  if (input.catalogSource === "runtime" || input.refreshState === "refreshed") {
    return `ERC-8004 registry data · last updated ${when}`;
  }
  return `Showing cached data · ERC-8004 registry snapshot ${when}`;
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
    readonly erc8004Registrations: number;
    readonly independentX402: number;
    readonly baseMainnet: number;
    readonly baseSepolia: number;
    readonly unintegrated: number;
    readonly jamboBridge: number;
    readonly integrated: number;
    readonly readyToHire: number;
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

  const erc8004Providers = entries.map((e) =>
    presentDay9Provider(e, { repoRoot: options?.repoRoot }),
  );

  // Independent x402 services are merged after ERC-8004 rows. They are never
  // written into the runtime catalog, so unpaid refresh cannot drop/duplicate them.
  let independent = listIndependentX402Services().map(
    presentIndependentX402Provider,
  );
  if (network !== "all") {
    independent = independent.filter((p) => p.registrationNetwork === network);
  }
  const providers = [...erc8004Providers, ...independent];

  const integrated = catalog.providers.filter((p) => p.adapterImplemented)
    .length;
  const jamboBridge = catalog.providers.filter((p) =>
    isJamboOfflineBridge(p),
  ).length;
  const unintegrated = catalog.providers.filter(
    (p) => !p.adapterImplemented && !isJamboOfflineBridge(p),
  ).length;
  const independentX402 = independent.length;
  const erc8004Registrations = catalog.providers.length;
  const readyToHire = providers.filter((p) => isReadyToHire(p)).length;

  return {
    mode: DAY9_EXPLORER_MODE,
    source: DAY9_EXPLORER_SOURCE,
    catalog,
    providers,
    counts: {
      total: erc8004Registrations + independentX402,
      erc8004Registrations,
      independentX402,
      baseMainnet: catalog.counts.baseMainnet,
      baseSepolia: catalog.counts.baseSepolia,
      unintegrated,
      jamboBridge,
      integrated,
      readyToHire,
    },
  };
}

export type Day9DiscoverFilters = {
  readonly repoRoot?: string;
  readonly network?: Day9ExplorerNetworkFilter;
  readonly includeUnintegrated?: boolean;
  readonly q?: string;
  readonly category?: string;
  readonly broadCategory?: DiscoverBroadCategoryId;
  readonly tab?: DiscoverTabFilter;
  readonly sort?: DiscoverSortId;
  readonly catalogSource?: "runtime" | "tracked" | "explicit";
  readonly refreshState?:
    | "cached"
    | "refreshed"
    | "refresh_failed"
    | "refreshing"
    | "catalog_unavailable";
};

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
  readonly broadCategories: readonly {
    readonly id: DiscoverBroadCategoryId;
    readonly label: string;
  }[];
  readonly counts: {
    readonly total: number;
    readonly filtered: number;
    readonly erc8004Registrations: number;
    readonly independentX402: number;
    readonly baseMainnet: number;
    readonly baseSepolia: number;
    readonly unintegrated: number;
    readonly jamboBridge: number;
    readonly integrated: number;
    readonly readyToHire: number;
    readonly readyToHireFiltered: number;
  };
  readonly sort: DiscoverSortId;
  readonly tab: DiscoverTabFilter;
  readonly hasRealDiscoveryTimestamps: boolean;
} {
  const base = listDay9ExplorerProviders({
    repoRoot: options?.repoRoot,
    network: options?.network,
    includeUnintegrated: options?.includeUnintegrated,
  });
  const q = options?.q?.trim() ?? "";
  const category = options?.category?.trim() ?? "";
  const broadCategory = options?.broadCategory ?? "all";
  const tab = options?.tab ?? "all";
  const sort = options?.sort ?? "hire-ready-first";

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
  if (broadCategory !== "all") {
    const members = BROAD_CATEGORY_MEMBERS[broadCategory] ?? [];
    filtered = filtered.filter((p) => members.includes(p.serviceCategory));
  }
  if (q) {
    filtered = filtered.filter((p) => matchesQuery(p, q));
  }

  const withStatus = filtered.map(presentDay9UserFacing);
  const readyToHireFiltered = withStatus.filter((p) => isReadyToHire(p)).length;
  const tabbed =
    tab === "ready-to-hire"
      ? withStatus.filter((p) => isReadyToHire(p))
      : withStatus;
  const sorted = sortDiscoverAgents(tabbed, sort);

  const snapshotAsOf = base.catalog.snapshotAsOf;
  const freshnessLabel = formatDiscoverFreshnessLabel({
    snapshotAsOf,
    catalogSource: options?.catalogSource ?? "tracked",
    refreshState: options?.refreshState ?? "cached",
  });
  const hasRealDiscoveryTimestamps = base.providers.some(
    (p) => Boolean(p.discoveredAt || p.observationTimestamp),
  );

  return {
    mode: base.mode,
    source: base.source,
    catalog: base.catalog,
    snapshotAsOf,
    freshnessLabel,
    providers: sorted,
    categories,
    featuredCategories,
    broadCategories: DISCOVER_BROAD_CATEGORIES,
    counts: {
      ...base.counts,
      filtered: sorted.length,
      readyToHireFiltered,
    },
    sort,
    tab,
    hasRealDiscoveryTimestamps,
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
  const hit = explorer.providers.find(
    (p) => p.identityKey.toLowerCase() === identityKey.toLowerCase(),
  );
  return hit ? presentDay9UserFacing(hit) : null;
}

export function isSafeDiscoverIdentityKey(value: string): boolean {
  if (!value || value.length > 220) return false;
  if (value.includes("..") || value.includes("\\") || value.includes("\0")) {
    return false;
  }
  return /^[a-zA-Z0-9:./_-]+$/.test(value);
}
