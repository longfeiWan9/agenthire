import Link from "next/link";
import {
  listDiscoverAgents,
  type Day9ExplorerNetworkFilter,
} from "../src/ui/day9-explorer.ts";
import { AgentDiscoverCard } from "./AgentDiscoverCard.tsx";

export type DiscoverAgentsProps = {
  readonly q?: string;
  readonly category?: string;
  readonly network?: Day9ExplorerNetworkFilter;
};

function buildHref(parts: {
  readonly q?: string;
  readonly category?: string;
  readonly network?: string;
}): string {
  const params = new URLSearchParams();
  if (parts.q?.trim()) params.set("q", parts.q.trim());
  if (parts.category?.trim()) params.set("category", parts.category.trim());
  if (parts.network && parts.network !== "all") {
    params.set("network", parts.network);
  }
  const qs = params.toString();
  return qs ? `/?${qs}` : "/";
}

/**
 * Unified Discover Agents — Day 9 catalog with search, category, and network
 * filters (Explorer + Categories merged).
 */
export function DiscoverAgents(props: DiscoverAgentsProps = {}) {
  const q = props.q ?? "";
  const category = props.category ?? "";
  const network = props.network ?? "all";
  const discover = listDiscoverAgents({
    q,
    category,
    network,
    includeUnintegrated: true,
  });

  return (
    <section
      className="panel day9-explorer discover-agents"
      aria-labelledby="discover-agents-heading"
      data-testid="day9-agent-explorer"
      data-source={discover.source}
      data-mode={discover.mode}
      data-snapshot-as-of={discover.snapshotAsOf}
    >
      <h2 id="discover-agents-heading">Discover Agents</h2>
      <p className="lede">
        Browse registered agents by name, description, capability, category, or
        registration network. Identities stay separate — similarly named agents
        are never merged.
      </p>

      <div
        className="category-card-grid"
        aria-label="Featured categories"
        data-testid="discover-category-cards"
      >
        {discover.featuredCategories.map((c) => {
          const selected = category === c.id;
          return (
            <Link
              key={c.id}
              className={
                selected ? "category-feature-card active" : "category-feature-card"
              }
              href={
                selected
                  ? buildHref({ q, network })
                  : buildHref({ q, category: c.id, network })
              }
              data-testid={`discover-category-card-${c.id}`}
              aria-current={selected ? "true" : undefined}
            >
              <h3>{c.label}</h3>
              <p>{c.description}</p>
              <span className="category-feature-count">
                {c.count} agent{c.count === 1 ? "" : "s"}
                {selected ? " · selected (click to clear)" : ""}
              </span>
            </Link>
          );
        })}
      </div>

      <form className="discover-filters" method="get" action="/">
        <label className="field">
          <span>Search</span>
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Name, description, or capability"
            data-testid="discover-search"
          />
        </label>
        <label className="field">
          <span>Category</span>
          <select
            name="category"
            defaultValue={category}
            data-testid="discover-category"
          >
            <option value="">All categories</option>
            {discover.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label} ({c.count})
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Network</span>
          <select
            name="network"
            defaultValue={network === "all" ? "" : network}
            data-testid="discover-network"
          >
            <option value="">All networks</option>
            <option value="eip155:8453">Base Mainnet</option>
            <option value="eip155:84532">Base Sepolia</option>
          </select>
        </label>
        <div className="discover-filter-actions">
          <button type="submit" className="btn-primary">
            Apply filters
          </button>
          {q || category || network !== "all" ? (
            <Link className="btn secondary" href="/">
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      <div className="category-shelf" aria-label="All categories">
        <Link
          className={!category ? "category-chip active" : "category-chip"}
          href={buildHref({ q, network })}
        >
          All ({discover.counts.total})
        </Link>
        {discover.categories.map((c) => (
          <Link
            key={c.id}
            className={
              category === c.id ? "category-chip active" : "category-chip"
            }
            href={buildHref({ q, category: c.id, network })}
          >
            {c.label} ({c.count})
          </Link>
        ))}
      </div>

      <p className="results-meta" data-testid="discover-results-meta">
        Showing {discover.counts.filtered} of {discover.counts.total} agents
        {network !== "all"
          ? ` · ${network === "eip155:84532" ? "Base Sepolia" : "Base Mainnet"}`
          : ""}
      </p>

      {discover.providers.length === 0 ? (
        <div className="empty" role="status" data-testid="discover-empty">
          No agents match these filters. Try another category or clear search.
        </div>
      ) : (
        <div className="day9-provider-list agent-list">
          {discover.providers.map((p) => (
            <AgentDiscoverCard key={p.identityKey} agent={p} />
          ))}
        </div>
      )}

      <details className="discover-provenance" data-testid="discover-provenance">
        <summary>Catalog provenance</summary>
        <p
          className="discover-freshness"
          role="note"
          data-testid="discover-freshness"
        >
          {discover.freshnessLabel}
        </p>
        <p className="discover-source mono" data-testid="discover-source">
          Tracked source: {discover.source}
        </p>
      </details>
    </section>
  );
}
