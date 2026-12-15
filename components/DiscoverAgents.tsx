"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useState, useTransition } from "react";
import {
  BROAD_CATEGORY_MEMBERS,
  DISCOVER_BROAD_CATEGORIES,
  DISCOVER_PAGE_SIZE,
  type Day9ExplorerNetworkFilter,
  type DiscoverAgentCardModel,
  type DiscoverBroadCategoryId,
  type DiscoverSortId,
  type DiscoverSourceFilter,
  type DiscoverTabFilter,
  categoryLabelFor,
  sortDiscoverAgents,
} from "../src/ui/discover-client.ts";
import { AgentDiscoverCard } from "./AgentDiscoverCard.tsx";
import {
  AllCategoriesIcon,
  BlockchainIcon,
  DataResearchIcon,
  DevelopmentIcon,
  ProductIconBox,
  UtilitiesIcon,
} from "./ProductIconBox.tsx";

function categoryIcon(id: DiscoverBroadCategoryId) {
  switch (id) {
    case "data-research":
      return <DataResearchIcon />;
    case "development":
      return <DevelopmentIcon />;
    case "blockchain":
      return <BlockchainIcon />;
    case "utilities":
      return <UtilitiesIcon />;
    case "all":
    default:
      return <AllCategoriesIcon />;
  }
}

export type { DiscoverAgentCardModel };

export type DiscoverAgentsProps = {
  readonly agents: readonly DiscoverAgentCardModel[];
  readonly snapshotAsOf: string;
  readonly freshnessLabel: string;
  readonly catalogSource: "runtime" | "tracked" | "explicit";
  readonly totalCount: number;
  readonly baseMainnetCount: number;
  readonly baseSepoliaCount: number;
  readonly readyToHireCount: number;
  readonly erc8004Count?: number;
  readonly independentX402Count?: number;
  readonly refreshSupported?: boolean;
  readonly initialQ?: string;
  readonly initialNetwork?: Day9ExplorerNetworkFilter;
  readonly initialBroadCategory?: DiscoverBroadCategoryId;
  readonly initialTab?: DiscoverTabFilter;
  readonly initialSort?: DiscoverSortId;
};

function isReady(
  agent: Pick<DiscoverAgentCardModel, "integrationKind">,
): boolean {
  return (
    agent.integrationKind === "adapter-integrated" ||
    agent.integrationKind === "independent-x402"
  );
}

function networkCaip2FromChainId(chainId: number | null): Day9ExplorerNetworkFilter | null {
  if (chainId === 8453) return "eip155:8453";
  if (chainId === 84532) return "eip155:84532";
  return null;
}

/**
 * Read-only injected-provider chain observation for the optional Connected
 * network filter. Discover stays independent of the header wallet session
 * controller (W-T23 / F3).
 */
function useInjectedChainCaip2(): Day9ExplorerNetworkFilter | null {
  const [caip2, setCaip2] = useState<Day9ExplorerNetworkFilter | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const eth = (window as unknown as {
      ethereum?: {
        request?: (args: { method: string }) => Promise<unknown>;
        on?: (event: string, handler: (...args: unknown[]) => void) => void;
        removeListener?: (
          event: string,
          handler: (...args: unknown[]) => void,
        ) => void;
      };
    }).ethereum;
    if (!eth?.request) return;

    let cancelled = false;
    const apply = (raw: unknown) => {
      if (cancelled) return;
      const asNum =
        typeof raw === "string"
          ? Number.parseInt(raw, raw.startsWith("0x") ? 16 : 10)
          : typeof raw === "number"
            ? raw
            : NaN;
      setCaip2(Number.isFinite(asNum) ? networkCaip2FromChainId(asNum) : null);
    };

    void eth.request({ method: "eth_chainId" }).then(apply).catch(() => {
      if (!cancelled) setCaip2(null);
    });

    const onChainChanged = (...args: unknown[]) => apply(args[0]);
    eth.on?.("chainChanged", onChainChanged);
    return () => {
      cancelled = true;
      eth.removeListener?.("chainChanged", onChainChanged);
    };
  }, []);

  return caip2;
}

function matchesLocalQuery(agent: DiscoverAgentCardModel, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    agent.displayName,
    agent.advertisedDescription,
    agent.shortDescription,
    agent.serviceCategory,
    categoryLabelFor(agent.serviceCategory),
    agent.selectedOperationLabel,
    agent.servicesLabel,
    agent.networkLabel,
    agent.registrationNetwork,
    agent.providerKey,
    agent.agentId,
    ...agent.rawCapabilityMetadata,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

/**
 * Discover Agents — D17.2 product UX (client filters over server-loaded catalog).
 * No external requests per keystroke. Refresh is unpaid 8004scan only.
 */
export function DiscoverAgents(props: DiscoverAgentsProps) {
  const refreshSupported = props.refreshSupported !== false;
  const connectedNetwork = useInjectedChainCaip2();
  const [q, setQ] = useState(props.initialQ ?? "");
  const deferredQ = useDeferredValue(q);
  const [network, setNetwork] = useState<Day9ExplorerNetworkFilter>(
    props.initialNetwork ?? "all",
  );
  const [networkPinned, setNetworkPinned] = useState(
    (props.initialNetwork ?? "all") !== "all",
  );
  const [source, setSource] = useState<DiscoverSourceFilter>("all");
  const [connectedNetworkFilter, setConnectedNetworkFilter] = useState(false);
  const [broadCategory, setBroadCategory] = useState<DiscoverBroadCategoryId>(
    props.initialBroadCategory ?? "all",
  );
  const [tab, setTab] = useState<DiscoverTabFilter>(props.initialTab ?? "all");
  const [sort, setSort] = useState<DiscoverSortId>(
    props.initialSort ?? "hire-ready-first",
  );
  const [visibleCount, setVisibleCount] = useState(DISCOVER_PAGE_SIZE);
  const catalogAgents = props.agents;
  const erc8004Count = props.erc8004Count ?? props.totalCount;
  const independentX402Count = props.independentX402Count ?? 0;
  const [freshnessLabel, setFreshnessLabel] = useState(props.freshnessLabel);
  const [snapshotAsOf, setSnapshotAsOf] = useState(props.snapshotAsOf);
  const [refreshState, setRefreshState] = useState<
    "cached" | "refreshing" | "refreshed" | "refresh_failed"
  >("cached");
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const hasRecentTimestamps = catalogAgents.some(
    (a) => Boolean(a.discoveredAt || a.observationTimestamp),
  );

  const effectiveNetwork: Day9ExplorerNetworkFilter =
    connectedNetworkFilter && connectedNetwork ? connectedNetwork : network;

  const filtered = useMemo(() => {
    let list = [...catalogAgents];
    if (effectiveNetwork !== "all") {
      list = list.filter((a) => a.registrationNetwork === effectiveNetwork);
    }
    if (source !== "all") {
      list = list.filter((a) => a.catalogSourceKind === source);
    }
    if (broadCategory !== "all") {
      const members = BROAD_CATEGORY_MEMBERS[broadCategory];
      list = list.filter((a) => members.includes(a.serviceCategory));
    }
    if (deferredQ.trim()) {
      list = list.filter((a) => matchesLocalQuery(a, deferredQ));
    }
    const readyCount = list.filter(isReady).length;
    if (tab === "ready-to-hire") {
      list = list.filter(isReady);
    }
    const sorted = sortDiscoverAgents(list, sort);
    return { sorted, readyCount, totalBeforeTab: list.length };
  }, [
    catalogAgents,
    effectiveNetwork,
    source,
    broadCategory,
    deferredQ,
    tab,
    sort,
  ]);

  useEffect(() => {
    setVisibleCount(DISCOVER_PAGE_SIZE);
  }, [effectiveNetwork, source, broadCategory, deferredQ, tab, sort]);

  // Wallet network changes update the indication only — never auto-restrict
  // discovery unless the user explicitly selected the connected-network filter.
  useEffect(() => {
    if (!connectedNetworkFilter) return;
    if (!connectedNetwork) {
      setConnectedNetworkFilter(false);
    }
  }, [connectedNetwork, connectedNetworkFilter]);

  const visible = filtered.sorted.slice(0, visibleCount);
  const showing = visible.length;
  const filteredTotal = filtered.sorted.length;

  async function onRefresh(): Promise<void> {
    if (!refreshSupported || refreshState === "refreshing") return;
    setRefreshState("refreshing");
    setRefreshError(null);
    try {
      const res = await fetch("/api/discover/refresh", { method: "POST" });
      const body = (await res.json()) as {
        ok?: boolean;
        state?: string;
        snapshotAsOf?: string | null;
        rejectedPaidDiscovery?: boolean;
        error?: string;
        errors?: string[];
      };
      if (!res.ok || !body.ok) {
        setRefreshState("refresh_failed");
        setRefreshError(
          body.rejectedPaidDiscovery
            ? "Paid discovery rejected — showing last successful catalog."
            : "Refresh unavailable — showing last successful catalog.",
        );
        setFreshnessLabel(
          `Refresh unavailable — showing last successful catalog · ${snapshotAsOf}`,
        );
        return;
      }
      setRefreshState("refreshed");
      if (body.snapshotAsOf) {
        setSnapshotAsOf(body.snapshotAsOf);
        setFreshnessLabel(
          `ERC-8004 registry data · last updated ${body.snapshotAsOf}`,
        );
      }
      // Soft reload so server re-reads runtime catalog.
      startTransition(() => {
        window.location.reload();
      });
    } catch {
      setRefreshState("refresh_failed");
      setRefreshError("Refresh unavailable — showing last successful catalog.");
      setFreshnessLabel(
        `Refresh unavailable — showing last successful catalog · ${snapshotAsOf}`,
      );
    }
  }

  return (
    <section
      className="discover-agents"
      aria-labelledby="discover-agents-heading"
      data-testid="day9-agent-explorer"
      data-source={props.catalogSource}
      data-mode="D17_2_DISCOVER"
      data-snapshot-as-of={snapshotAsOf}
      data-refresh-state={refreshState}
    >
      <header className="page-heading discover-heading">
        <h1 id="discover-agents-heading">Discover Agents</h1>
        <p className="lede">
          Explore AI agents and find the right service for your task.
        </p>
      </header>

      <div className="discover-meta-row" data-testid="discover-meta-row">
        <div className="discover-meta-left">
          <span className="discover-registry-label" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <ellipse cx="12" cy="6" rx="7" ry="3" stroke="currentColor" strokeWidth="1.6" />
              <path
                d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path
                d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"
                stroke="currentColor"
                strokeWidth="1.6"
              />
            </svg>
          </span>
          <span>ERC-8004 registry data</span>
          <span className="discover-count-pill" data-testid="discover-agent-count">
            {props.totalCount} entries
          </span>
          <span
            className="discover-count-pill discreet-meta"
            data-testid="discover-erc8004-count"
          >
            {erc8004Count} ERC-8004
          </span>
          {independentX402Count > 0 ? (
            <span
              className="discover-count-pill discreet-meta"
              data-testid="discover-independent-x402-count"
            >
              {independentX402Count} independent x402
            </span>
          ) : null}
        </div>
        <div className="discover-meta-right">
          <span
            className={
              refreshState === "refresh_failed"
                ? "discover-freshness warn"
                : "discover-freshness"
            }
            data-testid="discover-freshness"
            role="status"
          >
            <span className="discover-freshness-dot" aria-hidden="true" />
            {freshnessLabel}
          </span>
          {refreshSupported ? (
            <button
              type="button"
              className="btn secondary discover-refresh-btn"
              onClick={() => void onRefresh()}
              disabled={refreshState === "refreshing" || isPending}
              data-testid="discover-refresh"
            >
              {refreshState === "refreshing" ? "Refreshing…" : "Refresh agents"}
            </button>
          ) : null}
        </div>
      </div>
      {refreshError ? (
        <p className="discover-refresh-error" role="status" data-testid="discover-refresh-error">
          {refreshError}
        </p>
      ) : null}

      <div className="discover-search-bar discover-search-bar-compact">
        <label className="discover-search-field">
          <span className="sr-only">Search agents, services or capabilities</span>
          <span className="discover-search-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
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
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search agents, services or capabilities..."
            data-testid="discover-search"
            autoComplete="off"
          />
        </label>
      </div>

      <div
        className="discover-network-pills"
        role="group"
        aria-label="Network filters"
        data-testid="discover-network-pills"
      >
        {(
          [
            ["all", "All networks"],
            ["eip155:8453", "Base Mainnet"],
            ["eip155:84532", "Base Sepolia"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={
              !connectedNetworkFilter && network === id
                ? "discover-pill active"
                : "discover-pill"
            }
            aria-pressed={!connectedNetworkFilter && network === id}
            onClick={() => {
              setConnectedNetworkFilter(false);
              setNetwork(id);
              setNetworkPinned(id !== "all");
            }}
            data-testid={`discover-network-${id === "all" ? "all" : id.replace(":", "-")}`}
          >
            {label}
          </button>
        ))}
        {connectedNetwork ? (
          <button
            type="button"
            className={
              connectedNetworkFilter
                ? "discover-pill active"
                : "discover-pill"
            }
            aria-pressed={connectedNetworkFilter}
            onClick={() => {
              setConnectedNetworkFilter((v) => !v);
              // Preserve any manually selected network when toggling off.
              void networkPinned;
            }}
            data-testid="discover-network-connected"
            title="Filter to the wallet’s connected network only when selected"
          >
            Connected network
          </button>
        ) : null}
      </div>

      <div
        className="discover-network-pills"
        role="group"
        aria-label="Source filters"
        data-testid="discover-source-pills"
      >
        {(
          [
            ["all", "All sources"],
            ["erc-8004", "ERC-8004"],
            ["independent-x402", "Independent x402"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={source === id ? "discover-pill active" : "discover-pill"}
            aria-pressed={source === id}
            onClick={() => setSource(id)}
            data-testid={`discover-source-${id}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Hidden select kept for older regression selectors */}
      <select
        value={network === "all" ? "" : network}
        data-testid="discover-network"
        aria-hidden="true"
        tabIndex={-1}
        className="sr-only"
        onChange={() => undefined}
      >
        <option value="">All networks</option>
        <option value="eip155:8453">Base Mainnet</option>
        <option value="eip155:84532">Base Sepolia</option>
      </select>
      <select
        value=""
        data-testid="discover-category"
        aria-hidden="true"
        tabIndex={-1}
        className="sr-only"
        disabled
      >
        <option value="">All categories</option>
      </select>

      <div
        className="discover-broad-categories"
        role="group"
        aria-label="Category filters"
        data-testid="discover-broad-categories"
      >
        {DISCOVER_BROAD_CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            className={
              broadCategory === c.id
                ? "discover-broad-card active"
                : "discover-broad-card"
            }
            aria-pressed={broadCategory === c.id}
            onClick={() => setBroadCategory(c.id)}
            data-testid={`discover-broad-${c.id}`}
          >
            <ProductIconBox label={c.label}>
              {categoryIcon(c.id)}
            </ProductIconBox>
            <span>{c.label}</span>
          </button>
        ))}
      </div>

      <div className="discover-tabs-row">
        <div className="discover-tabs" role="tablist" aria-label="Agent lists">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={tab === "all" ? "discover-tab active" : "discover-tab"}
            onClick={() => setTab("all")}
            data-testid="discover-tab-all"
          >
            All agents
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "ready-to-hire"}
            className={
              tab === "ready-to-hire" ? "discover-tab active" : "discover-tab"
            }
            onClick={() => setTab("ready-to-hire")}
            data-testid="discover-tab-ready"
          >
            Ready to hire ({filtered.readyCount})
          </button>
        </div>
        <label className="discover-sort">
          <span className="discover-sort-label">Sort by:</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as DiscoverSortId)}
            data-testid="discover-sort"
            aria-label="Sort agents"
          >
            <option value="hire-ready-first">Hire-ready first</option>
            <option value="name-asc">Name A-Z</option>
            <option value="name-desc">Name Z-A</option>
            {hasRecentTimestamps ? (
              <option value="recently-discovered">Recently discovered</option>
            ) : null}
          </select>
        </label>
      </div>

      <p className="results-meta" data-testid="discover-results-meta">
        Showing {showing} of {filteredTotal} entries
        {effectiveNetwork !== "all"
          ? ` · ${effectiveNetwork === "eip155:84532" ? "Base Sepolia" : "Base Mainnet"}`
          : ""}
        {source !== "all"
          ? ` · ${source === "independent-x402" ? "Independent x402" : "ERC-8004"}`
          : ""}
        {broadCategory !== "all"
          ? ` · ${DISCOVER_BROAD_CATEGORIES.find((c) => c.id === broadCategory)?.label ?? ""}`
          : ""}
      </p>

      {filteredTotal === 0 ? (
        <div className="empty" role="status" data-testid="discover-empty">
          No agents match these filters. Try another network, category, or clear
          search.
        </div>
      ) : (
        <>
          <div className="discover-card-grid agent-list day9-provider-list">
            {visible.map((agent) => (
              <AgentDiscoverCard key={agent.identityKey} agent={agent} />
            ))}
          </div>
          {showing < filteredTotal ? (
            <div className="discover-load-more">
              <button
                type="button"
                className="btn secondary"
                onClick={() =>
                  setVisibleCount((n) => n + DISCOVER_PAGE_SIZE)
                }
                data-testid="discover-load-more"
              >
                Load more agents
              </button>
            </div>
          ) : null}
        </>
      )}

      <details className="discover-provenance" data-testid="discover-provenance">
        <summary>Catalog provenance</summary>
        <p className="discover-freshness" role="note">
          {freshnessLabel}
        </p>
        <p className="discover-source mono" data-testid="discover-source">
          source={props.catalogSource} · ERC-8004 identity registry data +
          independent x402 integrations · registration ≠ hire-ready · unpaid
          discovery only
        </p>
        <p>
          <Link href="/how-it-works">How hiring works</Link>
        </p>
      </details>
    </section>
  );
}
