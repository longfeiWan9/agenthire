/**
 * Server-side offline catalog loader (D5.6 + D7.1 agent-first APIs).
 * Reads local marketplace evidence from disk — no provider network.
 *
 * D10.5: when gitignored evidence is absent (tracked-file-only isolation),
 * return an explicit empty catalog instead of throwing — primary Day 9/10
 * routes use tracked fixtures and must remain reachable.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listByCategory, searchCapabilities } from "../marketplace/search.ts";
import {
  isMarketplaceCategoryId,
  MARKETPLACE_CATEGORIES,
  getCategoryDefinition,
} from "../marketplace/categories.ts";
import {
  isRegistrationNetworkFilter,
  isSafeAgentIdentityKey,
  type RegistrationNetworkFilter,
} from "../marketplace/agent-identity.ts";
import {
  agentsForCategory,
  buildAgentDirectory,
  filterAgentDirectory,
  getAgentPresentationByKey,
  type AgentPresentation,
} from "../marketplace/agent-directory.ts";
import {
  isListingScope,
  type ListingScope,
} from "../marketplace/listing-policy.ts";
import {
  searchMarketplaceV2,
  type SearchV2Result,
} from "../marketplace/search-v2.ts";
import {
  MARKETPLACE_MODE,
  MARKETPLACE_SCHEMA_VERSION,
  type CapabilityRecord,
  type CategorySummaryDocument,
  type MarketplaceCatalogDocument,
  type MarketplaceCategoryId,
  type SearchQuery,
  type SearchResult,
} from "../marketplace/types.ts";
import { SEC_IDENTITY_CAPABILITY_ID } from "../adapters/quantjourney-sec-identity.ts";

export const CATALOG_EVIDENCE_PATH =
  "docs/marketplace/evidence/capability-catalog.json" as const;
export const CATEGORY_SUMMARY_PATH =
  "docs/marketplace/evidence/category-summary.json" as const;

export const LEGACY_CATALOG_SOURCE_TRACKED_ISOLATION =
  "TRACKED_FILE_ONLY_ISOLATION / LEGACY_MARKETPLACE_EVIDENCE_ABSENT" as const;

const PAGE_SIZE_DEFAULT = 24;

let cachedCatalog: MarketplaceCatalogDocument | null = null;
let cachedSummary: CategorySummaryDocument | null = null;
let cachedDirectory: readonly AgentPresentation[] | null = null;
let cachedLegacyCatalogAbsent: boolean | null = null;

const EMPTY_MARKETPLACE_CATALOG: MarketplaceCatalogDocument = {
  schemaVersion: MARKETPLACE_SCHEMA_VERSION,
  mode: MARKETPLACE_MODE,
  kind: "marketplaceCapabilityCatalog",
  builtAtSource: "offline-evidence",
  snapshotAsOf: "tracked-isolation-empty",
  counts: {
    agentProfiles: 0,
    capabilities: 0,
    skills: 0,
    resources: 0,
    erc8004Services: 0,
    planned: 0,
    uniqueCapabilityIds: 0,
  },
  agents: [],
  capabilities: [],
  hireJobBoundary: {
    implemented: false,
    note: "HireJob is a type boundary only in D4.5; no execution or payment.",
  },
  b1b2Reference: {
    taskId: "wallet-activity-summary@1.0",
    categoryId: "data-analytics",
    status: "planned",
    verified: false,
    capabilityId: "wallet-activity-summary@1.0",
  },
  sourceInputs: [],
  notes: [LEGACY_CATALOG_SOURCE_TRACKED_ISOLATION],
};

function emptyCategorySummary(): CategorySummaryDocument {
  return {
    schemaVersion: MARKETPLACE_SCHEMA_VERSION,
    mode: MARKETPLACE_MODE,
    kind: "marketplaceCategorySummary",
    snapshotAsOf: "tracked-isolation-empty",
    categories: MARKETPLACE_CATEGORIES.map((c) => ({
      categoryId: c.id,
      name: c.name,
      capabilityCount: 0,
      agentProfileCount: 0,
      skillCount: 0,
      resourceCount: 0,
      erc8004ServiceCount: 0,
      plannedCount: 0,
    })),
    uncategorizedPolicy: "fallback-to-other",
    multiCategoryAllowed: true,
  };
}

export function resetCatalogCacheForTests(): void {
  cachedCatalog = null;
  cachedSummary = null;
  cachedDirectory = null;
  cachedLegacyCatalogAbsent = null;
}

export function resolveRepoRoot(cwd: string = process.cwd()): string {
  return cwd;
}

/** True when gitignored marketplace evidence files are missing on disk. */
export function isLegacyMarketplaceEvidenceAbsent(
  repoRoot: string = resolveRepoRoot(),
): boolean {
  if (cachedLegacyCatalogAbsent != null) return cachedLegacyCatalogAbsent;
  const catalogPath = join(repoRoot, CATALOG_EVIDENCE_PATH);
  const summaryPath = join(repoRoot, CATEGORY_SUMMARY_PATH);
  cachedLegacyCatalogAbsent =
    !existsSync(catalogPath) || !existsSync(summaryPath);
  return cachedLegacyCatalogAbsent;
}

export function loadMarketplaceCatalog(
  repoRoot: string = resolveRepoRoot(),
): MarketplaceCatalogDocument {
  if (cachedCatalog) return cachedCatalog;
  const path = join(repoRoot, CATALOG_EVIDENCE_PATH);
  if (!existsSync(path)) {
    cachedCatalog = EMPTY_MARKETPLACE_CATALOG;
    cachedLegacyCatalogAbsent = true;
    return cachedCatalog;
  }
  const raw = readFileSync(path, "utf8");
  cachedCatalog = JSON.parse(raw) as MarketplaceCatalogDocument;
  cachedLegacyCatalogAbsent = false;
  return cachedCatalog;
}

export function loadCategorySummary(
  repoRoot: string = resolveRepoRoot(),
): CategorySummaryDocument {
  if (cachedSummary) return cachedSummary;
  const path = join(repoRoot, CATEGORY_SUMMARY_PATH);
  if (!existsSync(path)) {
    cachedSummary = emptyCategorySummary();
    cachedLegacyCatalogAbsent = true;
    return cachedSummary;
  }
  const raw = readFileSync(path, "utf8");
  cachedSummary = JSON.parse(raw) as CategorySummaryDocument;
  return cachedSummary;
}

/** Safe capability ID: reject path separators / traversal. */
export function isSafeCapabilityId(value: string): boolean {
  if (!value || value.length > 200) return false;
  if (value.includes("/") || value.includes("\\") || value.includes("..")) {
    return false;
  }
  return /^[A-Za-z0-9:._@~+-]+$/.test(value);
}

export { isSafeAgentIdentityKey };

export function getCapabilityById(
  capabilityId: string,
  repoRoot: string = resolveRepoRoot(),
): CapabilityRecord | null {
  if (!isSafeCapabilityId(capabilityId)) return null;
  const catalog = loadMarketplaceCatalog(repoRoot);
  return catalog.capabilities.find((c) => c.capabilityId === capabilityId) ?? null;
}

export function getAgentForCapability(
  record: CapabilityRecord,
  repoRoot: string = resolveRepoRoot(),
) {
  const catalog = loadMarketplaceCatalog(repoRoot);
  return (
    catalog.agents.find((a) => a.agentProfileId === record.agentProfileId) ??
    null
  );
}

export function getAgentDirectory(
  repoRoot: string = resolveRepoRoot(),
): readonly AgentPresentation[] {
  if (cachedDirectory) return cachedDirectory;
  cachedDirectory = buildAgentDirectory(loadMarketplaceCatalog(repoRoot));
  return cachedDirectory;
}

export function getAgentByIdentityKey(
  agentIdentityKey: string,
  repoRoot: string = resolveRepoRoot(),
): AgentPresentation | null {
  if (!isSafeAgentIdentityKey(agentIdentityKey)) return null;
  return getAgentPresentationByKey(
    loadMarketplaceCatalog(repoRoot),
    agentIdentityKey,
  );
}

export type DiscoverQueryParams = {
  readonly q: string;
  readonly category: MarketplaceCategoryId | null;
  readonly network: RegistrationNetworkFilter;
  readonly listing: ListingScope;
  readonly page: number;
};

export function parseDiscoverParams(input: {
  readonly q?: string | null;
  readonly category?: string | null;
  readonly network?: string | null;
  readonly listing?: string | null;
  readonly page?: string | null;
}): DiscoverQueryParams {
  const q = (input.q ?? "").trim();
  const category = parseCategoryParam(input.category);
  const networkRaw = (input.network ?? "all").trim();
  const network: RegistrationNetworkFilter = isRegistrationNetworkFilter(
    networkRaw,
  )
    ? networkRaw
    : "all";
  const listingRaw = (input.listing ?? "curated").trim();
  const listing: ListingScope = isListingScope(listingRaw)
    ? listingRaw
    : "curated";
  const pageRaw = Number.parseInt(input.page ?? "1", 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  return { q, category, network, listing, page };
}

export type PaginatedAgentDiscover = {
  readonly search: SearchV2Result;
  readonly agents: readonly AgentPresentation[];
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
  readonly pageAgents: readonly AgentPresentation[];
};

export function discoverAgentsPage(
  params: DiscoverQueryParams,
  pageSize = PAGE_SIZE_DEFAULT,
  repoRoot: string = resolveRepoRoot(),
): PaginatedAgentDiscover {
  const catalog = loadMarketplaceCatalog(repoRoot);
  const search = searchMarketplaceV2(catalog, {
    q: params.q || undefined,
    category: params.category ?? undefined,
    network: params.network,
    listingScope: params.listing,
  });

  const directory = getAgentDirectory(repoRoot);
  const keyOrder = search.agentHits.map((h) => h.agentProfileId);
  const byKey = new Map(directory.map((a) => [a.agentIdentityKey, a]));

  let agents: AgentPresentation[];
  if (params.q) {
    agents = keyOrder
      .map((k) => byKey.get(k))
      .filter((a): a is AgentPresentation => a != null)
      .map((agent) => {
        const hit = search.agentHits.find(
          (h) => h.agentProfileId === agent.agentIdentityKey,
        );
        const allowed = new Set(
          hit?.capabilityHits.map((c) => c.capabilityId) ?? [],
        );
        return {
          ...agent,
          capabilities: agent.capabilities.filter((c) =>
            allowed.has(c.record.capabilityId),
          ),
        };
      });
  } else {
    agents = [...filterAgentDirectory(directory, {
      network: params.network,
      category: params.category ?? undefined,
      listingScope: params.listing,
    })];
  }

  const safePage = Number.isFinite(params.page) && params.page > 0
    ? Math.floor(params.page)
    : 1;
  const safeSize =
    Number.isFinite(pageSize) && pageSize > 0
      ? Math.floor(pageSize)
      : PAGE_SIZE_DEFAULT;
  const totalPages = Math.max(1, Math.ceil(agents.length / safeSize));
  const clamped = Math.min(safePage, totalPages);
  const start = (clamped - 1) * safeSize;
  const pageAgents = agents.slice(start, start + safeSize);

  return {
    search,
    agents,
    page: clamped,
    pageSize: safeSize,
    totalPages,
    pageAgents,
  };
}

export function categoryAgentSummary(
  categoryId: MarketplaceCategoryId,
  options: {
    readonly network?: RegistrationNetworkFilter;
    readonly listing?: ListingScope;
  } = {},
  repoRoot: string = resolveRepoRoot(),
) {
  return agentsForCategory(loadMarketplaceCatalog(repoRoot), categoryId, {
    network: options.network ?? "all",
    listingScope: options.listing ?? "curated",
  });
}

export type PaginatedSearch = {
  readonly result: SearchResult;
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
  readonly pageHits: SearchResult["hits"];
};

export function searchCatalogPage(
  query: SearchQuery,
  page = 1,
  pageSize = PAGE_SIZE_DEFAULT,
  repoRoot: string = resolveRepoRoot(),
): PaginatedSearch {
  const catalog = loadMarketplaceCatalog(repoRoot);
  const result = searchCapabilities(catalog, query);
  const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
  const safeSize =
    Number.isFinite(pageSize) && pageSize > 0
      ? Math.floor(pageSize)
      : PAGE_SIZE_DEFAULT;
  const totalPages = Math.max(1, Math.ceil(result.total / safeSize));
  const clamped = Math.min(safePage, totalPages);
  const start = (clamped - 1) * safeSize;
  const pageHits = result.hits.slice(start, start + safeSize);
  return {
    result,
    page: clamped,
    pageSize: safeSize,
    totalPages,
    pageHits,
  };
}

export function listCategoryPage(
  categoryId: MarketplaceCategoryId,
  page = 1,
  pageSize = PAGE_SIZE_DEFAULT,
  repoRoot: string = resolveRepoRoot(),
): PaginatedSearch {
  return searchCatalogPage({ category: categoryId }, page, pageSize, repoRoot);
}

export function parseCategoryParam(
  value: string | undefined | null,
): MarketplaceCategoryId | null {
  if (!value) return null;
  if (!isMarketplaceCategoryId(value)) return null;
  return value;
}

export function parseSearchParams(input: {
  readonly q?: string | null;
  readonly category?: string | null;
  readonly page?: string | null;
}): {
  readonly query: SearchQuery;
  readonly page: number;
  readonly q: string;
} {
  const q = (input.q ?? "").trim();
  const category = parseCategoryParam(input.category);
  const pageRaw = Number.parseInt(input.page ?? "1", 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const query: SearchQuery = {
    ...(category ? { category } : {}),
    ...(q
      ? { name: q, keywords: q.split(/\s+/).filter(Boolean) }
      : {}),
  };
  return { query, page, q };
}

export function catalogFacts(repoRoot: string = resolveRepoRoot()) {
  const catalog = loadMarketplaceCatalog(repoRoot);
  const summary = loadCategorySummary(repoRoot);
  const directory = getAgentDirectory(repoRoot);
  const curatedCapabilityCount = directory.reduce(
    (n, a) => n + a.curatedCapabilityCount,
    0,
  );
  const legacyEvidenceAbsent = isLegacyMarketplaceEvidenceAbsent(repoRoot);
  return {
    capabilityCount: catalog.counts.capabilities,
    agentProfileCount: catalog.counts.agentProfiles,
    erc8004IdentityCount: catalog.agents.filter(
      (a) => a.registryAddress != null && a.agentId != null,
    ).length,
    curatedCapabilityCount,
    categories: MARKETPLACE_CATEGORIES,
    summary,
    secCapabilityId: SEC_IDENTITY_CAPABILITY_ID,
    snapshotAsOf: catalog.snapshotAsOf,
    legacyEvidenceAbsent,
    legacySourceLabel: legacyEvidenceAbsent
      ? LEGACY_CATALOG_SOURCE_TRACKED_ISOLATION
      : CATALOG_EVIDENCE_PATH,
  };
}

export function listCapabilitiesInCategory(
  categoryId: MarketplaceCategoryId,
  repoRoot: string = resolveRepoRoot(),
): readonly CapabilityRecord[] {
  return listByCategory(loadMarketplaceCatalog(repoRoot), categoryId);
}

export function buildFilterHref(
  basePath: string,
  params: {
    readonly q?: string;
    readonly category?: string;
    readonly network?: string;
    readonly listing?: string;
    readonly page?: number;
  },
): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.category) sp.set("category", params.category);
  if (params.network && params.network !== "all") {
    sp.set("network", params.network);
  }
  if (params.listing && params.listing !== "curated") {
    sp.set("listing", params.listing);
  }
  if (params.page && params.page > 1) sp.set("page", String(params.page));
  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export {
  getCategoryDefinition,
  MARKETPLACE_CATEGORIES,
  isMarketplaceCategoryId,
};

/** D9.4-A — Day 9 general-purpose catalog + historical hire evidence (offline). */
export {
  buildDay9ProviderCatalog,
  formatDay9CatalogOverview,
  formatProviderDetail,
} from "../marketplace/day9-provider-catalog.ts";
export {
  loadHistoricalExecutionEvidence,
  getSuccessfulJamboHire,
} from "../marketplace/historical-execution.ts";
