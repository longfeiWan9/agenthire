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
 * Unified Discover Agents — Day 9 catalog.
 * Featured category cards above search; explicit network filter near search;
 * text search matches name/capability/category/network. No under-search chip shelf.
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
  const selectedCategoryLabel =
    discover.categories.find((c) => c.id === category)?.label ??
    discover.featuredCategories.find((c) => c.id === category)?.label ??
    category;

  return (
    <section
      className="discover-agents"
      aria-labelledby="discover-agents-heading"
      data-testid="day9-agent-explorer"
      data-source={discover.source}
      data-mode={discover.mode}
      data-snapshot-as-of={discover.snapshotAsOf}
    >
      <header className="page-heading discover-heading">
        <h1 id="discover-agents-heading">Discover Agents</h1>
        <p className="lede">
          Explore specialized agents and hire the services you need.
        </p>
      </header>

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

      <form className="discover-search-bar discover-search-bar-compact" method="get" action="/">
        {category ? (
          <input type="hidden" name="category" value={category} />
        ) : null}
        {/* Keep discover-category for regressions; filtering UX is cards + text search. */}
        <select
          defaultValue={category}
          data-testid="discover-category"
          aria-hidden="true"
          tabIndex={-1}
          className="sr-only"
          disabled
        >
          <option value="">All categories</option>
          {discover.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label} ({c.count})
            </option>
          ))}
        </select>
        <label className="discover-search-field">
          <span className="sr-only">
            Search agents, capabilities, categories, or networks
          </span>
          <span className="discover-search-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <circle
                cx="11"
                cy="11"
                r="6.5"
                stroke="currentColor"
                strokeWidth="1.8"
              />
              <path
                d="M16.2 16.2L20 20"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Search agents, categories, or capabilities..."
            data-testid="discover-search"
          />
        </label>
        <label className="field discover-network-field">
          <span className="sr-only">Network</span>
          <select
            name="network"
            defaultValue={network === "all" ? "" : network}
            data-testid="discover-network"
            aria-label="Network"
          >
            <option value="">All networks</option>
            <option value="eip155:8453">Base Mainnet</option>
            <option value="eip155:84532">Base Sepolia</option>
          </select>
        </label>
        <div className="discover-filter-actions">
          <button type="submit" className="btn-primary">
            Search
          </button>
          {q || category || network !== "all" ? (
            <Link className="btn secondary" href="/">
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      <p className="results-meta" data-testid="discover-results-meta">
        Showing {discover.counts.filtered} of {discover.counts.total} agents
        {category ? ` · ${selectedCategoryLabel}` : ""}
        {network !== "all"
          ? ` · ${network === "eip155:84532" ? "Base Sepolia" : "Base Mainnet"}`
          : ""}
      </p>

      {discover.providers.length === 0 ? (
        <div className="empty" role="status" data-testid="discover-empty">
          No agents match these filters. Try another category or clear search.
        </div>
      ) : (
        <div className="discover-card-grid agent-list day9-provider-list">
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
