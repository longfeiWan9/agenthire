import { DiscoverAgents } from "../components/DiscoverAgents.tsx";
import { resolveDay9CatalogInventoryPath } from "../src/marketplace/day9-catalog-paths.ts";
import type {
  Day9ExplorerNetworkFilter,
  DiscoverAgentCardModel,
  DiscoverBroadCategoryId,
  DiscoverSortId,
  DiscoverTabFilter,
} from "../src/ui/discover-client.ts";
import { listDiscoverAgents } from "../src/ui/day9-explorer.ts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  q?: string;
  category?: string;
  network?: string;
  tab?: string;
  sort?: string;
  broad?: string;
}>;

function parseNetwork(raw: string | undefined): Day9ExplorerNetworkFilter {
  if (raw === "eip155:8453" || raw === "eip155:84532") return raw;
  return "all";
}

function parseBroad(raw: string | undefined): DiscoverBroadCategoryId {
  if (
    raw === "data-research" ||
    raw === "development" ||
    raw === "blockchain" ||
    raw === "utilities" ||
    raw === "all"
  ) {
    return raw;
  }
  return "all";
}

function parseTab(raw: string | undefined): DiscoverTabFilter {
  return raw === "ready-to-hire" ? "ready-to-hire" : "all";
}

function parseSort(raw: string | undefined): DiscoverSortId {
  if (
    raw === "name-asc" ||
    raw === "name-desc" ||
    raw === "recently-discovered" ||
    raw === "hire-ready-first"
  ) {
    return raw;
  }
  return "hire-ready-first";
}

export default async function DiscoverPage({
  searchParams,
}: {
  readonly searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const catalogPath = resolveDay9CatalogInventoryPath();
  const discover = listDiscoverAgents({
    network: "all",
    includeUnintegrated: true,
    catalogSource: catalogPath.source,
    refreshState: "cached",
  });

  return (
    <DiscoverAgents
      agents={discover.providers as readonly DiscoverAgentCardModel[]}
      snapshotAsOf={discover.snapshotAsOf}
      freshnessLabel={discover.freshnessLabel}
      catalogSource={catalogPath.source}
      totalCount={discover.counts.total}
      baseMainnetCount={discover.counts.baseMainnet}
      baseSepoliaCount={discover.counts.baseSepolia}
      readyToHireCount={discover.counts.readyToHire}
      erc8004Count={discover.counts.erc8004Registrations}
      independentX402Count={discover.counts.independentX402}
      refreshSupported
      initialQ={typeof sp.q === "string" ? sp.q : ""}
      initialNetwork={parseNetwork(sp.network)}
      initialBroadCategory={parseBroad(sp.broad)}
      initialTab={parseTab(sp.tab)}
      initialSort={parseSort(sp.sort)}
    />
  );
}
