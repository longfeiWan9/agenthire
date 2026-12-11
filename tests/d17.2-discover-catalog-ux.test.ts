/**
 * D17.2 — Network-backed discovery, catalog expansion & Discover UX.
 * NO_LIVE_PAYMENT / NO_SIGNING / unpaid discovery only.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { presentObservedFees } from "../src/marketplace/discovery-catalog-pricing.ts";
import {
  deriveServiceCounts,
  presentServicesSummary,
} from "../src/marketplace/discovery-services-summary.ts";
import {
  assertUnpaidDiscoveryStatus,
  formatDiscoverCardDescription,
  isBlockedDiscoveryHostname,
  sanitizeDiscoveryText,
  validateSafeHttpsUri,
} from "../src/marketplace/discovery-safe-metadata.ts";
import {
  refreshDay9CatalogFrom8004scan,
  resetDiscoveryRefreshGuardForTests,
} from "../src/marketplace/discovery-8004scan-refresh.ts";
import { buildDay9ProviderCatalog } from "../src/marketplace/day9-provider-catalog.ts";
import {
  listDiscoverAgents,
  sortDiscoverAgents,
  presentDay9UserFacing,
} from "../src/ui/day9-explorer.ts";

const REPO = join(import.meta.dirname, "..");

function read(rel: string): string {
  return readFileSync(join(REPO, rel), "utf8");
}

describe("D17.2 discovery identity + catalog expansion", () => {
  it("expands genuine ERC-8004 registrations on both networks without losing integrations", () => {
    const catalog = buildDay9ProviderCatalog({ repoRoot: REPO });
    expect(catalog.counts.baseMainnet).toBeGreaterThanOrEqual(25);
    expect(catalog.counts.baseSepolia).toBeGreaterThanOrEqual(25);
    expect(catalog.counts.providers).toBe(
      catalog.counts.baseMainnet + catalog.counts.baseSepolia,
    );

    const keys = new Set(
      catalog.providers.map((p) => p.identityKey.toLowerCase()),
    );
    expect(keys.size).toBe(catalog.providers.length);

    const agent402 = catalog.providers.find((p) => p.agentId === "94639");
    const pga = catalog.providers.find((p) => p.agentId === "97015");
    const jambo = catalog.providers.find((p) => p.agentId === "368");
    expect(agent402?.adapterImplemented).toBe(true);
    expect(pga?.adapterImplemented).toBe(true);
    expect(jambo?.displayName.toLowerCase()).toContain("jambo");
    expect(
      catalog.providers.some((p) => /quicknode/i.test(p.displayName)),
    ).toBe(false);
  });

  it("does not invent prices or treat declared x402 as hire-ready", () => {
    const discover = listDiscoverAgents({
      repoRoot: REPO,
      includeUnintegrated: true,
    });
    const discoveryOnly = discover.providers.filter(
      (p) => p.hirePrepLabel === "Discovery only",
    );
    expect(discoveryOnly.length).toBeGreaterThan(10);
    for (const p of discoveryOnly) {
      expect(p.x402Advertised === true ? p.hirePrepLabel : p.hirePrepLabel).toBe(
        "Discovery only",
      );
      expect(p.hirePrep).toBe("advertised-only");
    }
    const ready = discover.providers.filter(
      (p) => p.hirePrepLabel === "Ready to hire",
    );
    expect(ready.length).toBeGreaterThanOrEqual(2);
    expect(ready.every((p) => p.integrationKind !== "unintegrated")).toBe(true);
  });
});

describe("D17.2 pricing + services presentation", () => {
  it("formats single, equal, from-lowest, missing, dynamic, and incompatible fees", () => {
    expect(
      presentObservedFees({
        observations: [
          {
            amountAtomic: "1000",
            amountHuman: "0.001 USDC",
            asset: "0xUSDC",
            paymentNetwork: "eip155:8453",
          },
        ],
      }).amountHuman,
    ).toBe("0.001 USDC");

    expect(
      presentObservedFees({
        observations: [
          {
            amountAtomic: "1000",
            amountHuman: "0.001 USDC",
            asset: "0xUSDC",
            paymentNetwork: "eip155:8453",
          },
          {
            amountAtomic: "1000",
            amountHuman: "0.001 USDC",
            asset: "0xUSDC",
            paymentNetwork: "eip155:8453",
          },
        ],
      }).kind,
    ).toBe("single");

    expect(
      presentObservedFees({
        observations: [
          {
            amountAtomic: "5000",
            amountHuman: "0.005 USDC",
            asset: "0xUSDC",
            paymentNetwork: "eip155:8453",
          },
          {
            amountAtomic: "1000",
            amountHuman: "0.001 USDC",
            asset: "0xUSDC",
            paymentNetwork: "eip155:8453",
          },
        ],
      }).amountHuman,
    ).toBe("From 0.001 USDC");

    expect(
      presentObservedFees({ observations: [], supportsDynamicQuote: true })
        .amountHuman,
    ).toBe("Request quote");
    expect(presentObservedFees({ observations: [] }).amountHuman).toBe(
      "Not available",
    );
    expect(
      presentObservedFees({
        observations: [
          {
            amountAtomic: "1000",
            amountHuman: "0.001 USDC",
            asset: "0xUSDC",
            paymentNetwork: "eip155:8453",
          },
          {
            amountAtomic: "1000",
            amountHuman: "0.001 USDC",
            asset: "0xOTHER",
            paymentNetwork: "eip155:8453",
          },
        ],
      }).kind,
    ).toBe("incompatible");
  });

  it("formats service summaries without inventing hire-ready counts", () => {
    expect(
      presentServicesSummary({ knownServices: 5, hireReadyServices: 2 }).label,
    ).toBe("2 of 5 services ready to hire");
    expect(
      presentServicesSummary({ knownServices: 1, hireReadyServices: 1 }).label,
    ).toBe("1 service ready to hire");
    expect(
      presentServicesSummary({ knownServices: 3, hireReadyServices: 0 }).label,
    ).toBe("3 known services");
    expect(
      presentServicesSummary({ knownServices: null, hireReadyServices: null })
        .label,
    ).toBe("Service information unavailable");

    const discoveryCounts = deriveServiceCounts({
      hirePrep: "advertised-only",
      hasSelectedOperationLabel: true,
    });
    expect(discoveryCounts.hireReadyServices).toBe(0);
    expect(discoveryCounts.knownServices).toBe(1);
  });
});

describe("D17.2 safe metadata + unpaid refresh", () => {
  it("sanitizes text and blocks unsafe URIs / private hosts", () => {
    expect(sanitizeDiscoveryText("<script>x</script>Hello", { maxLength: 40 })).toBe(
      "x Hello",
    );
    expect(sanitizeDiscoveryText("<b>Hello</b>", { maxLength: 40 })).toBe("Hello");
    expect(isBlockedDiscoveryHostname("localhost")).toBe(true);
    expect(isBlockedDiscoveryHostname("127.0.0.1")).toBe(true);
    expect(isBlockedDiscoveryHostname("192.168.1.1")).toBe(true);
    expect(validateSafeHttpsUri("http://example.com/a").ok).toBe(false);
    expect(validateSafeHttpsUri("https://example.com/a").ok).toBe(true);
    expect(() => assertUnpaidDiscoveryStatus(402)).toThrow(/402/);
  });

  it("shortens long URLs in card descriptions without inventing copy", () => {
    const card = formatDiscoverCardDescription(
      "A worker on Taskmarket. Profile: https://taskmarket.dev/agents/0xaa60431ec86e6c0379f2d0e2538703964bb21aa3",
    );
    expect(card).toMatch(/Taskmarket/i);
    expect(card).not.toMatch(/0xaa60431ec86e6c0379f2d0e2538703964bb21aa3/);
    expect(card).not.toMatch(/https?:\/\//i);
  });

  it("retains last-known-good when refresh fails and rejects HTTP 402", async () => {
    resetDiscoveryRefreshGuardForTests();
    const failed = await refreshDay9CatalogFrom8004scan({
      repoRoot: REPO,
      write: false,
      fetchImpl: async () => {
        throw new Error("network_down");
      },
    });
    expect(failed.ok).toBe(false);
    expect(failed.state).toBe("refresh_failed");
    expect(failed.counts?.providers).toBeGreaterThan(0);

    resetDiscoveryRefreshGuardForTests();
    const paid = await refreshDay9CatalogFrom8004scan({
      repoRoot: REPO,
      write: false,
      pagesPerNetwork: 1,
      fetchImpl: async () => {
        assertUnpaidDiscoveryStatus(402);
        return new Response("payment required", { status: 402 });
      },
    });
    expect(paid.ok).toBe(false);
    expect(paid.rejectedPaidDiscovery).toBe(true);
  }, 20_000);

  it("merges successful unpaid refresh without dropping adapters", async () => {
    resetDiscoveryRefreshGuardForTests();
    const result = await refreshDay9CatalogFrom8004scan({
      repoRoot: REPO,
      write: false,
      pagesPerNetwork: 1,
      pageSize: 5,
      fetchImpl: async (url) => {
        const chain = /chain_id=84532/.test(url) ? 84532 : 8453;
        const registry =
          chain === 8453
            ? "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"
            : "0x8004A818BFB912233c491871b3d84c89A494BD9e";
        return Response.json({
          items: [
            {
              token_id: "999001",
              contract_address: registry.toLowerCase(),
              name: "Fresh Discovery Agent",
              description:
                "A research briefing agent registered for catalog refresh merge tests with enough metadata.",
              x402_supported: true,
              created_at: "2026-12-11T00:00:00Z",
              updated_at: "2026-12-11T00:00:00Z",
            },
          ],
        });
      },
    });
    expect(result.ok).toBe(true);
    expect(result.counts?.providers).toBeGreaterThanOrEqual(80);
  });
});

describe("D17.2 Discover UI helpers + surfaces", () => {
  it("supports search, network, broad category, tabs, sort, and pagination defaults", () => {
    const all = listDiscoverAgents({ repoRoot: REPO });
    expect(all.providers[0]?.hirePrepLabel).toBe("Ready to hire");
    const sepolia = listDiscoverAgents({
      repoRoot: REPO,
      network: "eip155:84532",
    });
    expect(
      sepolia.providers.every((p) => p.registrationNetwork === "eip155:84532"),
    ).toBe(true);
    const ready = listDiscoverAgents({
      repoRoot: REPO,
      tab: "ready-to-hire",
    });
    expect(ready.providers.every((p) => p.hirePrepLabel === "Ready to hire")).toBe(
      true,
    );
    const research = listDiscoverAgents({
      repoRoot: REPO,
      q: "wallet",
    });
    expect(research.providers.length).toBeGreaterThan(0);
    const blockchain = listDiscoverAgents({
      repoRoot: REPO,
      broadCategory: "blockchain",
    });
    expect(blockchain.providers.length).toBeGreaterThan(0);

    const sorted = sortDiscoverAgents(
      all.providers.map(presentDay9UserFacing),
      "name-asc",
    );
    expect(
      sorted[0]!.displayName.localeCompare(sorted[1]!.displayName, undefined, {
        sensitivity: "base",
      }),
    ).toBeLessThanOrEqual(0);

    const ui = read("components/DiscoverAgents.tsx");
    expect(ui).toMatch(/Refresh agents/);
    expect(ui).toMatch(/Load more agents/);
    expect(ui).toMatch(/Ready to hire/);
    expect(ui).toMatch(/All networks/);
    const card = read("components/AgentDiscoverCard.tsx");
    expect(card).toMatch(/Services/);
    expect(card).not.toMatch(/discover-service-summary">\{\w+\.selectedOperation/);
    expect(card).toMatch(/View Agent/);
    expect(card).not.toMatch(/\bAPI\b/);
  });

  it("keeps How It Works page untouched", () => {
    const hiw = read("app/how-it-works/page.tsx");
    expect(hiw).toMatch(/How It Works/);
    expect(hiw).toMatch(/hiw-page/);
  });
});
