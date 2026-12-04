import { DiscoverAgents } from "../components/DiscoverAgents.tsx";
import type { Day9ExplorerNetworkFilter } from "../src/ui/day9-explorer.ts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  q?: string;
  category?: string;
  network?: string;
}>;

function parseNetwork(raw: string | undefined): Day9ExplorerNetworkFilter {
  if (raw === "eip155:8453" || raw === "eip155:84532") return raw;
  return "all";
}

export default async function DiscoverPage({
  searchParams,
}: {
  readonly searchParams: SearchParams;
}) {
  const sp = await searchParams;
  return (
    <DiscoverAgents
      q={typeof sp.q === "string" ? sp.q : ""}
      category={typeof sp.category === "string" ? sp.category : ""}
      network={parseNetwork(sp.network)}
    />
  );
}
