/**
 * D17.2 — Unpaid 8004scan catalog refresh with last-known-good retention.
 *
 * Initial UI load must not depend on this module succeeding.
 * Never auto-pays HTTP 402. Bounded requests. Merges without dropping
 * existing integrated providers / evidence fields.
 *
 * NO_LIVE_PAYMENT / NO_SIGNING / UNPAID_INDEXER_ONLY
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  IDENTITY_REGISTRY_ADDRESSES,
} from "../config/chains.ts";
import {
  type Day9InventoryProvider,
} from "./day9-provider-catalog.ts";
import { DEFAULT_DAY9_PROVIDER_INVENTORY_FIXTURE } from "./day9-provider-catalog-constants.ts";
import {
  DAY9_RUNTIME_CATALOG_RELATIVE,
  resolveDay9CatalogInventoryPath,
} from "./day9-catalog-paths.ts";
import {
  validateDay9CatalogSnapshot,
  type Day9CatalogSnapshotDocument,
} from "./day9-catalog-refresh.ts";
import {
  assertUnpaidDiscoveryStatus,
  sanitizeDiscoveryText,
  validateSafeHttpsUri,
} from "./discovery-safe-metadata.ts";

export { DAY9_RUNTIME_CATALOG_RELATIVE, resolveDay9CatalogInventoryPath };

export const DISCOVERY_8004SCAN_BASE = "https://8004scan.io/api/v1/agents";

const REGISTRY_BY_CHAIN: Readonly<Record<8453 | 84532, string>> = {
  8453: IDENTITY_REGISTRY_ADDRESSES.baseMainnet,
  84532: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
};

export type DiscoveryRefreshState =
  | "idle"
  | "refreshing"
  | "refreshed"
  | "cached"
  | "refresh_failed"
  | "catalog_unavailable";

export type DiscoveryRefreshResult = {
  readonly ok: boolean;
  readonly state: DiscoveryRefreshState;
  readonly wrote: boolean;
  readonly runtimePath: string;
  readonly trackedPath: string;
  readonly snapshotAsOf: string | null;
  readonly counts: {
    readonly providers: number;
    readonly baseMainnet: number;
    readonly baseSepolia: number;
  } | null;
  readonly errors: readonly string[];
  readonly rejectedPaidDiscovery: boolean;
  readonly partialNetworkFailure: boolean;
};

type FetchLike = (
  input: string,
  init?: {
    readonly signal?: AbortSignal;
    readonly headers?: Record<string, string>;
  },
) => Promise<Response>;

let refreshInFlight: Promise<DiscoveryRefreshResult> | null = null;

function networkIs(network: string, chainId: "8453" | "84532"): boolean {
  return (
    network === `eip155:${chainId}` ||
    network.endsWith(`:${chainId}`) ||
    network === chainId
  );
}

function slugName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "agent";
}

function classifyCategory(name: string, desc: string): string {
  const t = `${name} ${desc}`.toLowerCase();
  if (/(wallet|portfolio|balance|address facts)/.test(t)) {
    return "wallet-intelligence";
  }
  if (/(security|honeypot|scam|audit|risk scan|contract guard)/.test(t)) {
    return "smart-contract-security";
  }
  if (/(notariz|escrow)/.test(t)) return "notarization-escrow";
  if (/(json|hash|uuid|utility|validate|helper|summar)/.test(t)) {
    return "general-purpose-utilities";
  }
  if (/(demo|protocol|x402 demo)/.test(t)) return "protocol-demonstration";
  if (/(search|research|briefing)/.test(t)) return "search-research";
  if (/(trade|market|signal|stock)/.test(t)) return "market-intelligence";
  if (/(agent intelligence|reputation|capability publisher)/.test(t)) {
    return "agent-intelligence";
  }
  return "uncategorized";
}

function isQualityAgent(item: Record<string, unknown>): boolean {
  const name = sanitizeDiscoveryText(item.name, { maxLength: 120 });
  const desc = sanitizeDiscoveryText(item.description, { maxLength: 400 });
  if (!name || /^Agent #\d+$/i.test(name)) return false;
  if (desc.length < 40) return false;
  if (/worker on Taskmarket/i.test(desc) && desc.length < 120) return false;
  return true;
}

function providerFromScanItem(
  item: Record<string, unknown>,
  chainId: 8453 | 84532,
  observedAt: string,
): Day9InventoryProvider | null {
  if (!isQualityAgent(item)) return null;
  const tokenId = String(item.token_id ?? "").trim();
  if (!/^\d+$/.test(tokenId)) return null;
  const contract = String(item.contract_address ?? "").toLowerCase();
  const expected = REGISTRY_BY_CHAIN[chainId].toLowerCase();
  if (contract !== expected) return null;

  const registry = REGISTRY_BY_CHAIN[chainId];
  const name = sanitizeDiscoveryText(item.name, {
    maxLength: 120,
    fallback: `Agent ${tokenId}`,
  });
  const desc = sanitizeDiscoveryText(item.description, {
    maxLength: 280,
    fallback: "Service description not available.",
  });
  const imageRaw = item.image_url;
  const image = validateSafeHttpsUri(imageRaw);
  return {
    identityKey: `eip155:${chainId}/${registry}/${tokenId}`,
    providerKey: `eip155:${chainId}/${slugName(name)}/${tokenId}`,
    displayName: name,
    agentId: tokenId,
    registrationNetwork: `eip155:${chainId}`,
    registryAddress: registry,
    serviceCategory: classifyCategory(name, desc),
    advertisedDescription: desc,
    selectedOperation: {
      method: "GET",
      endpointUrl: null,
      label: "Registered service (endpoint not bound)",
    },
    x402Advertised: Boolean(item.x402_supported),
    historicalChallenge: {
      observed: false,
      observedAt: null,
      status: "not_observed",
      label: "historical",
    },
    historicalQuote: null,
    structuralCompatibility: "incomplete_evidence",
    capabilityIntegration: "unmapped_no_adapter",
    adapterImplemented: false,
    canonicalCapabilityIds: [],
    rawCapabilityMetadata: [],
    evidenceRefs: ["8004scan-api-v1-unpaid-refresh"],
    riskFlags: ["registration_only_unverified_execution"],
    // Extended discovery fields (optional on type via structural widen).
    ...( {
      discoverySource: "8004scan-api-v1-unpaid",
      discoveredAt: sanitizeDiscoveryText(item.created_at, {
        maxLength: 64,
        fallback: observedAt,
      }),
      observationTimestamp: observedAt,
      imageUrl: image.ok ? image.href : null,
    } as object),
  } as Day9InventoryProvider;
}

async function fetchChainPage(input: {
  readonly chainId: 8453 | 84532;
  readonly offset: number;
  readonly limit: number;
  readonly fetchImpl: FetchLike;
  readonly timeoutMs: number;
}): Promise<{
  readonly items: readonly Record<string, unknown>[];
  readonly rejectedPaid: boolean;
  readonly error?: string;
}> {
  const url = `${DISCOVERY_8004SCAN_BASE}?chain_id=${input.chainId}&limit=${input.limit}&offset=${input.offset}&x402_supported=true`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  try {
    const res = await input.fetchImpl(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "AgentHire-D17.2-discovery/1.0",
      },
    });
    assertUnpaidDiscoveryStatus(res.status);
    if (!res.ok) {
      return {
        items: [],
        rejectedPaid: false,
        error: `http_${res.status}`,
      };
    }
    const body = (await res.json()) as { items?: unknown };
    const items = Array.isArray(body.items)
      ? body.items.filter(
          (row): row is Record<string, unknown> =>
            row != null && typeof row === "object",
        )
      : [];
    return { items, rejectedPaid: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/paid_discovery_http_402/.test(message)) {
      return { items: [], rejectedPaid: true, error: message };
    }
    return { items: [], rejectedPaid: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

function readSnapshotFile(path: string): Day9CatalogSnapshotDocument | null {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    const validation = validateDay9CatalogSnapshot(raw);
    if (!validation.ok) return null;
    return raw as Day9CatalogSnapshotDocument;
  } catch {
    return null;
  }
}

function mergeProviders(input: {
  readonly existing: readonly Day9InventoryProvider[];
  readonly incoming: readonly Day9InventoryProvider[];
  readonly maxPerNetwork: number;
}): Day9InventoryProvider[] {
  const byKey = new Map<string, Day9InventoryProvider>();
  for (const p of input.existing) {
    byKey.set(p.identityKey.toLowerCase(), p);
  }
  for (const p of input.incoming) {
    const key = p.identityKey.toLowerCase();
    const prev = byKey.get(key);
    if (prev) {
      // Preserve eligibility / adapters / evidence of integrated rows.
      if (prev.adapterImplemented || prev.canonicalCapabilityIds.length > 0) {
        continue;
      }
      if (
        prev.capabilityIntegration.includes("adapter") ||
        prev.historicalQuote != null
      ) {
        // Keep richer historical evidence; refresh may only update description.
        byKey.set(key, {
          ...prev,
          displayName: p.displayName || prev.displayName,
          advertisedDescription:
            p.advertisedDescription || prev.advertisedDescription,
          x402Advertised: prev.x402Advertised || p.x402Advertised,
        });
        continue;
      }
    }
    byKey.set(key, p);
  }

  const all = [...byKey.values()];
  const counts = { "8453": 0, "84532": 0 };
  const out: Day9InventoryProvider[] = [];
  // Prefer existing integrated first.
  const ranked = [
    ...all.filter((p) => p.adapterImplemented),
    ...all.filter((p) => !p.adapterImplemented),
  ];
  for (const p of ranked) {
    const net = networkIs(p.registrationNetwork, "8453")
      ? "8453"
      : networkIs(p.registrationNetwork, "84532")
        ? "84532"
        : null;
    if (!net) continue;
    if (counts[net] >= input.maxPerNetwork) continue;
    counts[net] += 1;
    out.push(p);
  }
  return out;
}

export async function refreshDay9CatalogFrom8004scan(input?: {
  readonly repoRoot?: string;
  readonly fetchImpl?: FetchLike;
  readonly now?: () => Date;
  readonly timeoutMs?: number;
  readonly pagesPerNetwork?: number;
  readonly pageSize?: number;
  readonly maxPerNetwork?: number;
  readonly write?: boolean;
}): Promise<DiscoveryRefreshResult> {
  // Dedupe only for the production fetch path so tests with custom fetchImpl
  // never observe another concurrent refresh's result.
  const useGuard = input?.fetchImpl == null;
  if (useGuard && refreshInFlight) {
    return refreshInFlight;
  }

  const run = (async (): Promise<DiscoveryRefreshResult> => {
    const repoRoot = input?.repoRoot ?? process.cwd();
    const fetchImpl = input?.fetchImpl ?? fetch;
    const now = input?.now ?? (() => new Date());
    const observedAt = now().toISOString();
    const timeoutMs = input?.timeoutMs ?? 12_000;
    const pagesPerNetwork = input?.pagesPerNetwork ?? 2;
    const pageSize = input?.pageSize ?? 50;
    const maxPerNetwork = input?.maxPerNetwork ?? 50;
    const write = input?.write !== false;

    const trackedPath = join(
      repoRoot,
      DEFAULT_DAY9_PROVIDER_INVENTORY_FIXTURE,
    );
    const runtimePath = join(repoRoot, DAY9_RUNTIME_CATALOG_RELATIVE);
    const baseline =
      readSnapshotFile(runtimePath) ?? readSnapshotFile(trackedPath);

    if (!baseline || baseline.providers.length === 0) {
      return {
        ok: false,
        state: "catalog_unavailable",
        wrote: false,
        runtimePath,
        trackedPath,
        snapshotAsOf: null,
        counts: null,
        errors: ["no_valid_last_known_good_catalog"],
        rejectedPaidDiscovery: false,
        partialNetworkFailure: false,
      };
    }

    const incoming: Day9InventoryProvider[] = [];
    const errors: string[] = [];
    let rejectedPaidDiscovery = false;
    let failedNetworks = 0;

    for (const chainId of [8453, 84532] as const) {
      let networkOk = false;
      for (let page = 0; page < pagesPerNetwork; page += 1) {
        const result = await fetchChainPage({
          chainId,
          offset: page * pageSize,
          limit: pageSize,
          fetchImpl,
          timeoutMs,
        });
        if (result.rejectedPaid) {
          rejectedPaidDiscovery = true;
          errors.push(`chain_${chainId}:paid_discovery_http_402_rejected`);
          break;
        }
        if (result.error) {
          errors.push(`chain_${chainId}:page_${page}:${result.error}`);
          continue;
        }
        networkOk = true;
        for (const item of result.items) {
          const provider = providerFromScanItem(item, chainId, observedAt);
          if (provider) incoming.push(provider);
        }
      }
      if (!networkOk) failedNetworks += 1;
    }

    const partialNetworkFailure = failedNetworks === 1;
    if ((failedNetworks >= 2 || rejectedPaidDiscovery) && incoming.length === 0) {
      return {
        ok: false,
        state: "refresh_failed",
        wrote: false,
        runtimePath,
        trackedPath,
        snapshotAsOf: baseline.snapshotAsOf,
        counts: {
          providers: baseline.providers.length,
          baseMainnet: baseline.providers.filter((p) =>
            networkIs(p.registrationNetwork, "8453"),
          ).length,
          baseSepolia: baseline.providers.filter((p) =>
            networkIs(p.registrationNetwork, "84532"),
          ).length,
        },
        errors:
          errors.length > 0
            ? errors
            : ["refresh_failed_retaining_last_known_good"],
        rejectedPaidDiscovery,
        partialNetworkFailure: false,
      };
    }

    const merged = mergeProviders({
      existing: baseline.providers,
      incoming,
      maxPerNetwork,
    });

    const nextDoc: Day9CatalogSnapshotDocument = {
      schemaVersion: baseline.schemaVersion,
      kind: baseline.kind,
      mode: "READ_ONLY / HISTORICAL_DISCOVERY / NO_LIVE_PAYMENT / D17_2_UNPAID_REFRESH",
      sourceKind: "tracked-lkg+8004scan-unpaid-refresh",
      snapshotAsOf: observedAt,
      notes: [
        ...(baseline.notes ?? []),
        `Unpaid 8004scan refresh at ${observedAt}`,
        "Registration claims are not verified execution capability.",
        "Existing integrated providers/adapters/evidence preserved on merge.",
      ],
      providers: merged,
    };

    const validation = validateDay9CatalogSnapshot(nextDoc);
    if (!validation.ok) {
      return {
        ok: false,
        state: "refresh_failed",
        wrote: false,
        runtimePath,
        trackedPath,
        snapshotAsOf: baseline.snapshotAsOf,
        counts: {
          providers: baseline.providers.length,
          baseMainnet: baseline.providers.filter((p) =>
            networkIs(p.registrationNetwork, "8453"),
          ).length,
          baseSepolia: baseline.providers.filter((p) =>
            networkIs(p.registrationNetwork, "84532"),
          ).length,
        },
        errors: validation.errors,
        rejectedPaidDiscovery,
        partialNetworkFailure,
      };
    }

    if (write) {
      mkdirSync(dirname(runtimePath), { recursive: true });
      if (existsSync(runtimePath)) {
        copyFileSync(
          runtimePath,
          `${runtimePath}.bak-${observedAt.replace(/[:.]/g, "-")}`,
        );
      }
      writeFileSync(runtimePath, `${JSON.stringify(nextDoc, null, 2)}\n`, "utf8");
    }

    return {
      ok: true,
      state: "refreshed",
      wrote: write,
      runtimePath,
      trackedPath,
      snapshotAsOf: observedAt,
      counts: {
        providers: merged.length,
        baseMainnet: merged.filter((p) =>
          networkIs(p.registrationNetwork, "8453"),
        ).length,
        baseSepolia: merged.filter((p) =>
          networkIs(p.registrationNetwork, "84532"),
        ).length,
      },
      errors,
      rejectedPaidDiscovery,
      partialNetworkFailure,
    };
  })();

  if (useGuard) {
    refreshInFlight = run;
  }
  try {
    return await run;
  } finally {
    if (useGuard) {
      refreshInFlight = null;
    }
  }
}

/** Test helper — clear in-flight guard between unit cases. */
export function resetDiscoveryRefreshGuardForTests(): void {
  refreshInFlight = null;
}
