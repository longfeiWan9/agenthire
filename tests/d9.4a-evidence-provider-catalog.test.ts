/**
 * D9.4-A — Historical execution evidence + general-purpose provider catalog.
 *
 * STRICTLY_OFFLINE / NO_LIVE_PAYMENT / NO_SIGNING
 */

import { describe, expect, it } from "vitest";
import {
  assertNotSyntheticSettlementClaim,
  getSuccessfulJamboHire,
  historicalAttemptCreatesAuthorization,
  loadHistoricalExecutionEvidence,
} from "../src/marketplace/historical-execution.ts";
import {
  buildDay9ProviderCatalog,
  formatDay9CatalogOverview,
  formatProviderDetail,
  isCapabilityAgnosticCatalogInclusion,
} from "../src/marketplace/day9-provider-catalog.ts";
import {
  buildProviderProofStateView,
  SETTLEMENT_CLAIMED_BY_AGENTHIRE_MEANING,
  summarizeProofStates,
} from "../src/marketplace/provider-proof-states.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../src/payment/execution-prep/experimental-permission.ts";
import { searchMarketplaceV2 } from "../src/marketplace/search-v2.ts";
import { loadMarketplaceCatalog } from "../src/ui/catalog-store.ts";

describe("D9.4-A historical execution evidence", () => {
  it("loads successful and failed historical attempts from fixture", () => {
    const loaded = loadHistoricalExecutionEvidence();
    expect(loaded.document.synthetic).toBe(false);
    expect(loaded.document.sourceKind).toBe("sanitized-real-world-evidence");
    expect(loaded.successful.length).toBe(1);
    expect(loaded.failed.length).toBe(1);

    const ok = getSuccessfulJamboHire(loaded);
    expect(ok).not.toBeNull();
    expect(ok!.provider.agentId).toBe("368");
    expect(ok!.provider.registrationNetwork).toBe("eip155:84532");
    expect(ok!.service.operation).toContain("/api/demo");
    expect(ok!.classification).toBe("VERIFIED_EXTERNAL_HIRE");
    expect(ok!.attempt.consumed).toBe(true);
    expect(ok!.attempt.createsPaymentAuthorization).toBe(false);
    expect(ok!.settlement.independentlyVerified).toBe(true);
    expect(ok!.settlement.settlementClaimedByAgentHire).toBe(false);
    expect(ok!.settlement.txHash).toBe(
      "0x2f7d97d05138b6db2e1b538a8499dff0a57b4b12cfd7e78dc3def9d0127171bc",
    );

    const failed = loaded.failed[0]!;
    expect(failed.http.status).toBe(402);
    expect(failed.http.error).toBe("No matching payment requirements");
    expect(failed.attempt.consumed).toBe(true);
    expect(failed.attempt.approvalFingerprint).toBe(
      "5d17feec459c4a037fff373122fdc5be14de55adcf0e97c409b3fa3ca5e7a5b0",
    );
  });

  it("rejects synthetic claims as verified external settlement", () => {
    const blocked = assertNotSyntheticSettlementClaim({
      synthetic: true,
      fixtureKind: "synthetic",
      independentlyVerified: true,
    });
    expect(blocked.accepted).toBe(false);
    expect(blocked.reasons.length).toBeGreaterThan(0);

    const ok = assertNotSyntheticSettlementClaim({
      synthetic: false,
      fixtureKind: "captured-historical",
      sourceKind: "sanitized-real-world-evidence",
      independentlyVerified: true,
    });
    expect(ok.accepted).toBe(true);
  });

  it("historical success cannot create reusable payment authorization", () => {
    const loaded = loadHistoricalExecutionEvidence();
    for (const attempt of loaded.document.attempts) {
      expect(historicalAttemptCreatesAuthorization(attempt)).toBe(false);
      expect(attempt.attempt.consumed).toBe(true);
    }
  });
});

describe("D9.4-A provider catalog", () => {
  it("represents both networks and multiple categories", () => {
    const catalog = buildDay9ProviderCatalog();
    expect(catalog.counts.providers).toBeGreaterThanOrEqual(8);
    expect(catalog.counts.baseMainnet).toBeGreaterThanOrEqual(1);
    expect(catalog.counts.baseSepolia).toBeGreaterThanOrEqual(1);
    expect(catalog.counts.categories).toBeGreaterThanOrEqual(5);
    expect(catalog.counts.withHistoricalVerifiedHire).toBe(1);
    // D9.4-B registers PGA + Agent402 adapters; others remain without adapters.
    expect(catalog.counts.withoutAdapter).toBe(
      catalog.counts.providers -
        catalog.providers.filter((p) => p.adapterImplemented).length,
    );
    expect(catalog.counts.withoutAdapter).toBeLessThan(catalog.counts.providers);
    expect(catalog.safety.liveGateOpen).toBe(false);
    expect(catalog.safety.optionBActive).toBe(false);
    expect(catalog.safety.paymentReadyGlobal).toBe(false);
  });

  it("keeps agents without adapters discoverable and labels historical quotes", () => {
    const catalog = buildDay9ProviderCatalog();
    const liquid = catalog.providers.find((p) => p.agentId === "74094");
    expect(liquid).toBeTruthy();
    expect(liquid!.adapterImplemented).toBe(false);
    expect(liquid!.historicalQuote?.label).toBe("historical");
    expect(liquid!.registrationNetwork).toBe("eip155:8453");
    expect(isCapabilityAgnosticCatalogInclusion(liquid!)).toBe(true);
    const quick = catalog.providers.find((p) => p.agentId === "18038");
    expect(quick).toBeTruthy();
    expect(quick!.adapterImplemented).toBe(true);
    expect(quick!.historicalQuote?.amountHuman).toBe("0.030 USDC");
  });

  it("associates Jambo historical hire with correct identity and keeps eligibility closed", () => {
    const catalog = buildDay9ProviderCatalog();
    const jambo = catalog.providers.find((p) => p.agentId === "368");
    expect(jambo).toBeTruthy();
    expect(jambo!.historicalVerifiedHire).toBe(true);
    expect(jambo!.executionProofLevel).toBe(
      "verified_external_hire_historical",
    );
    expect(jambo!.currentExecutionEligibility.eligible).toBe(false);
    expect(jambo!.currentExecutionEligibility.paymentReady).toBe(false);
    expect(jambo!.riskFlags).toContain("facilitator_unidentified");
    const detail = formatProviderDetail(jambo!);
    expect(detail).toContain("VERIFIED_EXTERNAL_HIRE");
    expect(detail).toContain(
      "0x2f7d97d05138b6db2e1b538a8499dff0a57b4b12cfd7e78dc3def9d0127171bc",
    );
    expect(formatDay9CatalogOverview(catalog)).toContain("Jambo");
  });

  it("does not grant verified-paid status to unpaid-compatible providers", () => {
    const catalog = buildDay9ProviderCatalog();
    const agentKoin = catalog.providers.find((p) => p.agentId === "10494");
    expect(agentKoin).toBeTruthy();
    expect(agentKoin!.executionProofLevel).toBe(
      "unpaid_compatible_historical",
    );
    expect(agentKoin!.historicalVerifiedHire).toBe(false);
  });

  it("prevents identity collisions across networks via canonical keys", () => {
    const catalog = buildDay9ProviderCatalog();
    const keys = catalog.providers.map((p) => p.identityKey.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
    for (const p of catalog.providers) {
      expect(p.identityKey).toMatch(/^eip155:\d+\//);
      expect(p.identityKey).toContain(`/${p.agentId}`);
    }
  });

  it("retains unknown/unmapped capabilities without exclusion", () => {
    const catalog = buildDay9ProviderCatalog();
    const unmapped = catalog.providers.filter((p) =>
      p.capabilityIntegration.includes("unmapped"),
    );
    expect(unmapped.length).toBeGreaterThanOrEqual(1);
    expect(unmapped.every((p) => p.canonicalCapabilityIds.length === 0)).toBe(
      true,
    );
  });
});

describe("D9.4-A proof states and safety", () => {
  it("keeps historical hire separate from current readiness", () => {
    const loaded = loadHistoricalExecutionEvidence();
    const view = buildProviderProofStateView({
      identityKey:
        "eip155:84532/0x8004A818BFB912233c491871b3d84c89A494BD9e/368",
      x402Advertised: true,
      historicalChallengeObserved: true,
      structuralCompatibility: "structurally_compatible",
      adapterImplemented: false,
      historicalAttempts: loaded.document.attempts,
    });
    const summary = summarizeProofStates(view);
    expect(summary.historicalVerifiedHire).toBe("historical_only");
    expect(summary.currentExecutionEligibility).toBe("no");
    expect(summary.capabilitySupport).toBe("no");
    expect(view.paymentReady).toBe(false);
    expect(view.liveGateOpen).toBe(false);
    expect(view.optionBActive).toBe(false);
    expect(view.historicalHireReusableAsAuthorization).toBe(false);
    expect(view.settlementClaimedByAgentHire).toBe(false);
    expect(view.settlementClaimedByAgentHireMeaning).toBe(
      SETTLEMENT_CLAIMED_BY_AGENTHIRE_MEANING,
    );
  });

  it("keeps live gate closed and Option B inactive", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.optionBActive).toBe(false);
    const experimental = createInactiveJamboExperimentalPermission();
    expect(experimental.active).toBe(false);
    expect(experimental.paymentReady).toBe(false);
  });
});

describe("D9.4-A capability-agnostic discovery paths", () => {
  it("existing marketplace search is not wallet-activity-only", () => {
    const marketplace = loadMarketplaceCatalog();
    const empty = searchMarketplaceV2(marketplace, { q: "" });
    expect(empty.totalCapabilities).toBeGreaterThan(1);
    const categories = new Set(
      marketplace.capabilities.flatMap((c) => [...c.categories]),
    );
    expect(categories.size).toBeGreaterThan(1);

    const securityish = searchMarketplaceV2(marketplace, { q: "json validate" });
    // May be low confidence depending on catalog contents, but must not throw
    // or silently restrict to wallet-activity-summary.
    expect(securityish.query.q).toBe("json validate");
    expect(
      marketplace.b1b2Reference.taskId === "wallet-activity-summary@1.0",
    ).toBe(true);
    // Planned wallet task exists as one reference — not the only listable capability.
    expect(marketplace.counts.capabilities).toBeGreaterThan(1);
  });

  it("day9 catalog includes non-wallet categories without adapters", () => {
    const catalog = buildDay9ProviderCatalog();
    const nonWallet = catalog.providers.filter(
      (p) =>
        p.serviceCategory !== "wallet-intelligence" &&
        !p.adapterImplemented,
    );
    expect(nonWallet.length).toBeGreaterThanOrEqual(3);
    expect(
      nonWallet.some((p) => p.serviceCategory === "smart-contract-security"),
    ).toBe(true);
    expect(
      nonWallet.some((p) => p.serviceCategory === "protocol-demonstration"),
    ).toBe(true);
  });
});
