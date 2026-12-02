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
    <>
      <section className="hero" aria-label="Hero">
        <p className="hero-brand">AgentHire</p>
        <h1>Discover Agents</h1>
        <p className="lede">
          Find ERC-8004 registered agents, see what they advertise, and open
          hire preparation when a demo path exists — offline, no live payment.
        </p>
      </section>

      <DiscoverAgents
        q={typeof sp.q === "string" ? sp.q : ""}
        category={typeof sp.category === "string" ? sp.category : ""}
        network={parseNetwork(sp.network)}
      />
    </>
  );
}
