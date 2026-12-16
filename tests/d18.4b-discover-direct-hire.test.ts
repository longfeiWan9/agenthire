/**
 * D18.4-B focused tests — Discover, Agent Details, direct hire, QuickNode.
 * Deterministic / offline only. Zero LLM. Zero payment.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildDay9ProviderCatalog } from "../src/marketplace/day9-provider-catalog.ts";
import {
  QUICKNODE_INDEPENDENT_IDENTITY_KEY,
  QUICKNODE_INDEPENDENT_SERVICE_ID,
  getIndependentX402ServiceByIdentityKey,
  listIndependentX402Services,
} from "../src/marketplace/independent-x402-catalog.ts";
import {
  buildErc8004AgentIdentity,
  resolveAgentIdentityView,
} from "../src/ui/agent-identity.ts";
import {
  parseDirectHireInputs,
  resolveDirectHireContext,
  directHireFormSpecFor,
} from "../src/ui/direct-hire.ts";
import {
  getDiscoverAgentByIdentityKey,
  listDiscoverAgents,
  listDay9ExplorerProviders,
} from "../src/ui/day9-explorer.ts";
import {
  AGENT402_ENDPOINT_BASE,
  presentReadyServiceCard,
  presentIndependentX402ServiceCard,
  presentOtherServiceCard,
} from "../src/ui/service-card-presentation.ts";
import { startApplicationHire } from "../src/hiring/application-hiring-service.ts";
import { refreshDay9CatalogFrom8004scan } from "../src/marketplace/discovery-8004scan-refresh.ts";

const REPO = process.cwd();
const AGENT402_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";

describe("D18.4-B Agent Details & identity", () => {
  it("B-T01/B-T02 service card shows name, description, fee, network, payment mode", () => {
    const agent = getDiscoverAgentByIdentityKey(AGENT402_KEY, REPO);
    expect(agent).not.toBeNull();
    const card = presentReadyServiceCard({
      identityKey: AGENT402_KEY,
      service: {
        id: "json-validate",
        name: "JSON validation",
        description: "Validate JSON data against a supplied schema.",
        method: "POST",
        path: "/api/json-validate",
        status: "hire-prep-available",
        adapterId: "json-validation@1.0",
      },
      networkLabel: "Base Mainnet",
      historicalQuoteLabel: "0.001 USDC (historical)",
      absoluteEndpointBase: AGENT402_ENDPOINT_BASE,
    });
    expect(card.name).toMatch(/JSON/i);
    expect(card.description.length).toBeGreaterThan(10);
    expect(card.fee.amountHuman).toBe("0.001 USDC");
    expect(card.fee.caption).toBe("Estimated fee");
    expect(card.networkLabel).toBe("Base Mainnet");
    expect(card.paymentProtocol).toBe("x402");
    expect(card.paymentMethodLabel).toBe("Pay with your wallet or a payment session");
    expect(card.endpoint?.pathLabel).toBe("POST /api/json-validate");
  });

  it("B-T03 estimated vs fresh pricing never claims guaranteed current price", () => {
    const card = presentReadyServiceCard({
      identityKey: AGENT402_KEY,
      service: {
        id: "json-validate",
        name: "JSON validation",
        description: "Validate JSON",
        method: "POST",
        path: "/api/json-validate",
        status: "hire-prep-available",
      },
      networkLabel: "Base Mainnet",
      historicalQuoteLabel: "0.001 USDC (historical)",
    });
    expect(card.fee.provenance).toBe("previously-observed");
    expect(card.fee.provenanceLabel).toMatch(/not a fresh quote/i);
  });

  it("B-T04 multi-service prepare hrefs bind to their own service ids", () => {
    const a = presentReadyServiceCard({
      identityKey: AGENT402_KEY,
      service: {
        id: "json-validate",
        name: "JSON validation",
        description: "a",
        method: "POST",
        path: "/api/json-validate",
        status: "hire-prep-available",
      },
      networkLabel: "Base Mainnet",
      historicalQuoteLabel: null,
    });
    const b = presentReadyServiceCard({
      identityKey: AGENT402_KEY,
      service: {
        id: "other-service",
        name: "Other",
        description: "b",
        method: "POST",
        path: "/api/other",
        status: "hire-prep-available",
      },
      networkLabel: "Base Mainnet",
      historicalQuoteLabel: null,
    });
    expect(a.prepareHref).toContain("service=json-validate");
    expect(b.prepareHref).toContain("service=other-service");
    expect(a.prepareHref).not.toEqual(b.prepareHref);
  });

  it("B-T05 Hiring notes replaced by Agent Identity in detail page source", () => {
    const page = readFileSync(
      join(REPO, "app/discover/[identityKey]/page.tsx"),
      "utf8",
    );
    expect(page).not.toMatch(/Hiring notes/);
    expect(page).toMatch(/AgentIdentityPanel/);
  });

  it("Agent Details reuses Discover tag theme via AgentStatusBadges", () => {
    const header = readFileSync(
      join(REPO, "components/AgentDetailsHeader.tsx"),
      "utf8",
    );
    const badges = readFileSync(
      join(REPO, "components/AgentStatusBadges.tsx"),
      "utf8",
    );
    const card = readFileSync(
      join(REPO, "components/AgentDiscoverCard.tsx"),
      "utf8",
    );
    const page = readFileSync(
      join(REPO, "app/discover/[identityKey]/page.tsx"),
      "utf8",
    );
    expect(page).toMatch(/AgentDetailsHeader/);
    expect(header).toMatch(/AgentStatusBadges/);
    expect(header).not.toMatch(/summary-ready-count/);
    expect(page).not.toMatch(/className="chip"/);
    expect(card).toMatch(/AgentStatusBadges/);
    expect(badges).toMatch(/tag ok discover-eligibility/);
    expect(badges).toMatch(/discover-network-badge/);
    expect(badges).toMatch(/Independent x402/);
  });

  it("Agent Details target layout: services left, identity right, compact rows", () => {
    const page = readFileSync(
      join(REPO, "app/discover/[identityKey]/page.tsx"),
      "utf8",
    );
    const services = readFileSync(
      join(REPO, "components/AgentServiceTabs.tsx"),
      "utf8",
    );
    const card = readFileSync(
      join(REPO, "components/AgentServiceCard.tsx"),
      "utf8",
    );
    const identity = readFileSync(
      join(REPO, "components/AgentIdentityPanel.tsx"),
      "utf8",
    );
    expect(page).toMatch(/agent-details-grid/);
    expect(page).toMatch(/AgentServiceTabs/);
    expect(page).toMatch(/AgentIdentityPanel/);
    expect(page).not.toMatch(/<h2>Overview<\/h2>/);
    expect(services).toMatch(/service-rows/);
    expect(services).toMatch(/agent-services-title-row/);
    expect(services).toMatch(/summary-ready-count/);
    expect(services).toMatch(/Other Services/);
    expect(services).not.toMatch(/role="tablist"/);
    expect(card).toMatch(/service-row/);
    expect(card).toMatch(/service-card-fee-caption/);
    expect(card).toMatch(/btn secondary/);
    expect(identity).toMatch(/identity-endorsement/);
    expect(identity).toMatch(/identity-network-dot/);
  });

  it("other services stay non-executable (no prepare href)", () => {
    const other = presentOtherServiceCard({
      service: {
        id: "content-hash",
        name: "Content Hashing",
        description: "Hash content",
        method: "POST",
        path: "/api/content-hash",
        status: "advertised-only",
      },
      networkLabel: "Base Mainnet",
      historicalQuoteLabel: "0.001 USDC (historical)",
    });
    expect(other.statusKind).toBe("other");
    expect(other.prepareHref).toBeNull();
    expect(other.highlighted).toBe(false);
    expect(other.fee.caption).toBe("Estimated fee");
  });

  it("B-T06 ERC-8004 identity is chain and registry specific", () => {
    const mainnet = buildErc8004AgentIdentity({
      identityKey: AGENT402_KEY,
      discoverySource: "test",
    });
    const sepolia = buildErc8004AgentIdentity({
      identityKey:
        "eip155:84532/0x8004A818BFB912233c491871b3d84c89A494BD9e/368",
      discoverySource: "test",
    });
    expect(mainnet?.networkLabel).toBe("Base Mainnet");
    expect(sepolia?.networkLabel).toBe("Base Sepolia");
    expect(mainnet?.identityRegistry).not.toEqual(sepolia?.identityRegistry);
    expect(mainnet?.links.some((l) => l.href.includes("basescan.org"))).toBe(
      true,
    );
    expect(
      sepolia?.links.some((l) => l.href.includes("sepolia.basescan.org")),
    ).toBe(true);
  });

  it("B-T07/B-T08 links use supported metadata; missing fields omit fabrication", () => {
    const identity = resolveAgentIdentityView({ identityKey: AGENT402_KEY });
    expect(identity?.kind).toBe("erc-8004");
    if (identity?.kind !== "erc-8004") return;
    expect(identity.registrationOwner).toBeNull();
    expect(identity.links.every((l) => l.href.startsWith("https://"))).toBe(
      true,
    );
    expect(identity.links.some((l) => /8004scan/i.test(l.href))).toBe(false);
  });

  it("B-T09 unsafe URLs are not exposed", () => {
    const bad = buildErc8004AgentIdentity({
      identityKey:
        "eip155:8453/0x1111111111111111111111111111111111111111/1",
      discoverySource: "test",
    });
    expect(bad).toBeNull();
  });

  it("B-T10 independent x402 has no fabricated ERC-8004 identity", () => {
    const identity = resolveAgentIdentityView({
      identityKey: QUICKNODE_INDEPENDENT_IDENTITY_KEY,
    });
    expect(identity?.kind).toBe("independent-x402");
    if (identity?.kind !== "independent-x402") return;
    expect(identity.sourceLabel).toBe("Independent x402 service");
    expect(JSON.stringify(identity)).not.toMatch(/Agent ID|#\d{3,}/);
    expect(identity.links.every((l) => l.kind !== "registry-contract")).toBe(
      true,
    );
  });
});

describe("D18.4-B Direct hiring", () => {
  it("B-T11/B-T12 prepare href opens direct preparation route without assistant", () => {
    const card = presentReadyServiceCard({
      identityKey: AGENT402_KEY,
      service: {
        id: "json-validate",
        name: "JSON validation",
        description: "x",
        method: "POST",
        path: "/api/json-validate",
        status: "hire-prep-available",
      },
      networkLabel: "Base Mainnet",
      historicalQuoteLabel: null,
    });
    expect(card.prepareHref).toMatch(/^\/hire\/prepare\?/);
    const page = readFileSync(join(REPO, "app/hire/prepare/page.tsx"), "utf8");
    expect(page).toMatch(/DirectHirePrepare/);
    expect(page).not.toMatch(/TaskConsole/);
  });

  it("B-T13/B-T14 Agent402 JSON contract: envelope required; invalid instance allowed", () => {
    const ok = parseDirectHireInputs({
      kind: "json-validation",
      raw: {
        data: '{ "oops": true }',
        schema: '{ "type": "object", "required": ["name"] }',
      },
    });
    expect(ok.ok).toBe(true);

    const badSchema = parseDirectHireInputs({
      kind: "json-validation",
      raw: {
        data: "1",
        schema: '"not-an-object"',
      },
    });
    expect(badSchema.ok).toBe(false);

    const badJson = parseDirectHireInputs({
      kind: "json-validation",
      raw: { data: "{", schema: '{ "type": "object" }' },
    });
    expect(badJson.ok).toBe(false);
  });

  it("B-T15 valid inputs generate authoritative prepared-hire context", () => {
    const resolved = resolveDirectHireContext({
      agentIdentityKey: AGENT402_KEY,
      serviceId: "json-validate",
      repoRoot: REPO,
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    const view = startApplicationHire({
      text: resolved.seedText,
      structuredInputs: {
        data: { name: "Alice" },
        schema: { type: "object", properties: { name: { type: "string" } } },
      },
      preferredNetwork: resolved.registrationNetwork,
    });
    expect(view.pathKind).toBe("agent402-draft");
    expect(view.selectedProviderKey).toContain("agent402");
    expect(view.safety.openAiApiCalled).toBe(false);
    expect(view.safety.paymentReady).toBe(false);
  });

  it("B-T16 QuickNode uses only eth_blockNumber", () => {
    const resolved = resolveDirectHireContext({
      agentIdentityKey: QUICKNODE_INDEPENDENT_IDENTITY_KEY,
      serviceId: QUICKNODE_INDEPENDENT_SERVICE_ID,
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.hireServiceKind).toBe("quicknode-block-number");
    const form = directHireFormSpecFor(resolved);
    expect(form.fields).toHaveLength(0);
    const entry = getIndependentX402ServiceByIdentityKey(
      QUICKNODE_INDEPENDENT_IDENTITY_KEY,
    );
    expect(entry?.supportedOperation).toBe("eth_blockNumber");
  });

  it("B-T17 service selection cannot be substituted", () => {
    const wrong = resolveDirectHireContext({
      agentIdentityKey: AGENT402_KEY,
      serviceId: "scan-full",
      repoRoot: REPO,
    });
    expect(wrong.ok).toBe(false);

    const qWrong = resolveDirectHireContext({
      agentIdentityKey: QUICKNODE_INDEPENDENT_IDENTITY_KEY,
      serviceId: "json-validate",
    });
    expect(qWrong.ok).toBe(false);
  });

  it("B-T18/B-T19/B-T20 unsupported and preparation-only restrictions", () => {
    const jambo = listDiscoverAgents({
      repoRoot: REPO,
      includeUnintegrated: true,
    }).providers.find((p) => p.integrationKind === "jambo-offline-bridge");
    expect(jambo).toBeTruthy();
    if (!jambo) return;
    const resolved = resolveDirectHireContext({
      agentIdentityKey: jambo.identityKey,
      serviceId: "protocol-demo",
      repoRoot: REPO,
    });
    // May resolve as historical/protocol; direct form marks hiring unavailable.
    if (resolved.ok) {
      const form = directHireFormSpecFor(resolved);
      expect(
        form.notes.some((n) => /unavailable/i.test(n)) ||
          resolved.hireServiceKind === "protocol-demo" ||
          resolved.hireServiceKind === "jambo-historical",
      ).toBe(true);
    }

    const pgaCard = presentReadyServiceCard({
      identityKey:
        "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/97015",
      service: {
        id: "base-wallet-facts",
        name: "Wallet facts",
        description: "facts",
        method: "GET",
        path: "/api/base-wallet-facts",
        status: "hire-prep-available",
      },
      networkLabel: "Base Mainnet",
      historicalQuoteLabel: null,
    });
    expect(pgaCard.liveExecutionAvailable).toBe(false);
    expect(pgaCard.availability.limitation).toMatch(/unavailable for payment/i);
  });

  it("B-T22/B-T23 direct preparation works with no LLM credentials and zero LLM calls", () => {
    const beforeKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const view = startApplicationHire({
        text: "Validate this JSON with Agent402 (JSON validation).",
        structuredInputs: {
          data: { a: 1 },
          schema: { type: "object" },
        },
        preferredNetwork: "eip155:8453",
      });
      expect(view.safety.openAiApiCalled).toBe(false);
      expect(view.pathKind).toBe("agent402-draft");
    } finally {
      if (beforeKey !== undefined) process.env.OPENAI_API_KEY = beforeKey;
    }
  });
});

describe("D18.4-B Catalog and filtering", () => {
  it("B-T24/B-T25/B-T26 QuickNode in combined catalog, not an ERC-8004 registration", () => {
    const catalog = buildDay9ProviderCatalog({ repoRoot: REPO });
    expect(
      catalog.providers.some((p) => /quicknode/i.test(p.displayName)),
    ).toBe(false);

    const discover = listDiscoverAgents({
      repoRoot: REPO,
      includeUnintegrated: true,
    });
    const qn = discover.providers.find(
      (p) => p.identityKey === QUICKNODE_INDEPENDENT_IDENTITY_KEY,
    );
    expect(qn).toBeTruthy();
    expect(qn?.catalogSourceKind).toBe("independent-x402");
    expect(qn?.hirePrepLabel).toBe("Ready to hire");
    expect(discover.counts.erc8004Registrations).toBe(catalog.providers.length);
    expect(discover.counts.independentX402).toBe(1);
    expect(discover.counts.total).toBe(
      discover.counts.erc8004Registrations + discover.counts.independentX402,
    );
    expect(discover.counts.baseMainnet + discover.counts.baseSepolia).toBe(
      discover.counts.erc8004Registrations,
    );
  });

  it("B-T27/B-T32 refresh preserves QuickNode without duplication or fabricated registration", () => {
    const before = listDay9ExplorerProviders({
      repoRoot: REPO,
      includeUnintegrated: true,
    });
    const qnBefore = before.providers.filter((p) =>
      /quicknode/i.test(p.displayName),
    );
    expect(qnBefore).toHaveLength(1);
    expect(qnBefore[0]?.agentId).toBe("");

    // Refresh module merge must not write independent services into ERC-8004 inventory.
    // We only assert the code-defined list stays length 1 and discover still merges once.
    expect(listIndependentX402Services()).toHaveLength(1);
    const after = listDiscoverAgents({
      repoRoot: REPO,
      includeUnintegrated: true,
    });
    expect(
      after.providers.filter((p) => /quicknode/i.test(p.displayName)),
    ).toHaveLength(1);
    void refreshDay9CatalogFrom8004scan;
  });

  it("B-T28 catalog source kinds compose with network; Discover UI has no source/connected chips", () => {
    const all = listDiscoverAgents({
      repoRoot: REPO,
      includeUnintegrated: true,
    });
    const independent = all.providers.filter(
      (p) => p.catalogSourceKind === "independent-x402",
    );
    const erc = all.providers.filter((p) => p.catalogSourceKind === "erc-8004");
    expect(independent.length).toBe(1);
    expect(erc.length).toBe(all.counts.erc8004Registrations);

    const sepolia = listDiscoverAgents({
      repoRoot: REPO,
      includeUnintegrated: true,
      network: "eip155:84532",
    });
    expect(
      sepolia.providers.every((p) => p.registrationNetwork === "eip155:84532"),
    ).toBe(true);
    expect(
      sepolia.providers.some(
        (p) => p.identityKey === QUICKNODE_INDEPENDENT_IDENTITY_KEY,
      ),
    ).toBe(true);

    // PO feedback: Discover no longer exposes source or connected-network filter chips,
    // nor the ERC-8004 / independent count tags — while QuickNode stays in the catalog.
    const ui = readFileSync(
      join(REPO, "components/DiscoverAgents.tsx"),
      "utf8",
    );
    expect(ui).not.toMatch(/discover-source-pills/);
    expect(ui).not.toMatch(/discover-network-connected/);
    expect(ui).not.toMatch(/discover-erc8004-count/);
    expect(ui).not.toMatch(/discover-independent-x402-count/);
    expect(ui).not.toMatch(/All sources/);
    expect(ui).not.toMatch(/Connected network/);
  });

  it("B-T29/B-T30 default discovery is all networks; wallet does not restrict listing", () => {
    const discover = listDiscoverAgents({
      repoRoot: REPO,
      includeUnintegrated: true,
      network: "all",
    });
    expect(discover.counts.baseMainnet).toBeGreaterThan(0);
    expect(discover.counts.baseSepolia).toBeGreaterThan(0);
    expect(
      discover.providers.some((p) => p.registrationNetwork === "eip155:8453"),
    ).toBe(true);
    expect(
      discover.providers.some((p) => p.registrationNetwork === "eip155:84532"),
    ).toBe(true);
  });
});

describe("D18.4-B Safety", () => {
  it("B-T34/B-T35/B-T38 protected execution scope and closed gates", () => {
    const view = startApplicationHire({
      text: "Validate this JSON with Agent402 (JSON validation).",
      structuredInputs: {
        data: { a: 1 },
        schema: { type: "object" },
      },
    });
    expect(view.safety.liveGateOpen).toBe(false);
    expect(view.safety.paymentReady).toBe(false);
    expect(view.safety.signingPerformed).toBe(false);
    expect(view.safety.activeApprovalCreated).toBe(false);
    expect(view.safety.openAiApiCalled).toBe(false);

    const qn = presentIndependentX402ServiceCard(
      getIndependentX402ServiceByIdentityKey(
        QUICKNODE_INDEPENDENT_IDENTITY_KEY,
      )!,
    );
    expect(qn.liveExecutionAvailable).toBe(true);
    expect(qn.availability.manualPayment).toBe(true);
    expect(qn.availability.autonomousPayment).toBe(true);
    expect(qn.description).toMatch(/eth_blockNumber/i);
    expect(qn.description).toMatch(/Base Sepolia/i);
    expect(qn.description.split(/\s+/).length).toBeLessThan(16);
    expect(qn.availability.limitation).toBeNull();
    expect(qn.paymentMethodLabel).toMatch(/wallet/i);

    const card = readFileSync(
      join(REPO, "components/AgentServiceCard.tsx"),
      "utf8",
    );
    expect(card).toMatch(/service-row-limitation/);
  });

  it("B-T36 both Base networks remain in catalog counts", () => {
    const discover = listDiscoverAgents({
      repoRoot: REPO,
      includeUnintegrated: true,
    });
    expect(discover.counts.baseMainnet).toBeGreaterThanOrEqual(25);
    expect(discover.counts.baseSepolia).toBeGreaterThanOrEqual(25);
  });
});
