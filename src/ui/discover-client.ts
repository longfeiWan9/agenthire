/**
 * D17.2 — Client-safe Discover Agents helpers (no fs / node builtins).
 */

export type Day9ExplorerNetworkFilter = "all" | "eip155:8453" | "eip155:84532";

export type Day9ExplorerIntegrationKind =
  | "adapter-integrated"
  | "jambo-offline-bridge"
  | "unintegrated"
  | "independent-x402";

export type DiscoverCatalogSourceKind = "erc-8004" | "independent-x402";

export type DiscoverSourceFilter = "all" | "erc-8004" | "independent-x402";

export type Day9HirePrepAvailability =
  | "hire-prep-available"
  | "historical-and-hire-prep"
  | "advertised-only";

export type DiscoverBroadCategoryId =
  | "data-research"
  | "development"
  | "blockchain"
  | "utilities"
  | "all";

export type DiscoverTabFilter = "all" | "ready-to-hire";

export type DiscoverSortId =
  | "hire-ready-first"
  | "name-asc"
  | "name-desc"
  | "recently-discovered";

export const DISCOVER_PAGE_SIZE = 10;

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

export const BROAD_CATEGORY_MEMBERS: Readonly<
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

export type DiscoverAgentCardModel = {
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
  readonly jamboOfflineBridge: boolean;
  readonly catalogSourceKind: DiscoverCatalogSourceKind;
  readonly integrationKind: Day9ExplorerIntegrationKind;
  readonly integrationLabel: string;
  readonly historicalVerifiedHire: boolean;
  readonly executionProofLevel: string;
  readonly paymentReady: false;
  readonly liveGateOpen: false;
  readonly optionBActive: false;
  readonly eligibilityBlockers: readonly string[];
  readonly selectedOperationLabel: string;
  readonly riskFlags: readonly string[];
  readonly observedFee: {
    readonly amountHuman: string;
    readonly label: string;
    readonly feeLabel: string;
    readonly provenanceLabel: string;
  } | null;
  readonly discoverySource: string;
  readonly discoveredAt: string | null;
  readonly observationTimestamp: string | null;
  readonly x402Advertised: boolean;
  readonly imageUrl: string | null;
  readonly servicesLabel: string;
  readonly knownServices: number | null;
  readonly hireReadyServices: number | null;
  readonly rawCapabilityMetadata: readonly string[];
  readonly hirePrep: Day9HirePrepAvailability;
  readonly hirePrepLabel: string;
  readonly categoryLabel: string;
  readonly serviceSummary: string;
};

export function categoryLabelFor(serviceCategory: string): string {
  if (CATEGORY_LABELS[serviceCategory]) return CATEGORY_LABELS[serviceCategory]!;
  return serviceCategory
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function readinessRank(
  agent: Pick<DiscoverAgentCardModel, "integrationKind">,
): number {
  if (
    agent.integrationKind === "adapter-integrated" ||
    agent.integrationKind === "independent-x402"
  ) {
    return 0;
  }
  if (agent.integrationKind === "jambo-offline-bridge") return 1;
  return 2;
}

export function sortDiscoverAgents(
  providers: readonly DiscoverAgentCardModel[],
  sort: DiscoverSortId,
): DiscoverAgentCardModel[] {
  const copy = [...providers];
  const byNameAsc = (a: DiscoverAgentCardModel, b: DiscoverAgentCardModel) =>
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
        const ar = readinessRank(a);
        const br = readinessRank(b);
        if (ar !== br) return ar - br;
        return byNameAsc(a, b);
      });
  }
}
