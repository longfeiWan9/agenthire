/**
 * D11.3 — Approved MVP UX improvements (offline).
 * NO_LIVE_PAYMENT / NO_SIGNING / NO_OPENAI
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  getDiscoverAgentByIdentityKey,
  listDiscoverAgents,
  listDay9ExplorerProviders,
} from "../src/ui/day9-explorer.ts";
import { actionStartApplicationHire } from "../src/ui/application-hire-actions.ts";

const REPO = process.cwd();

function read(path: string): string {
  return readFileSync(join(REPO, path), "utf8");
}

describe("D11.3 PD-01 navigation", () => {
  it("primary nav has Discover Agents → Hire an Agent → Payment Policies → How It Works", () => {
    const header = read("components/SiteHeader.tsx");
    expect(header).toMatch(/nav-discover/);
    expect(header).toMatch(/nav-hire/);
    expect(header).toMatch(/nav-spending-policies/);
    expect(header).toMatch(/nav-how-it-works/);
    expect(header).toMatch(/\bDiscover\b/);
    expect(header).toMatch(/\bHire\b/);
    expect(header).toMatch(/Payment Policies/);
    expect(header).toMatch(/How It Works/);
    expect(header).not.toMatch(/Task Console/);
    expect(header).not.toMatch(/Agent Explorer/);
    expect(header).not.toMatch(/Categories/);
    expect(header).not.toMatch(/\/demo/);
    expect(header).toMatch(/data-testid="primary-nav"/);
    const navItems = [
      ...new Set([...header.matchAll(/data-testid="nav-[a-z-]+"/g)].map((m) => m[0])),
    ];
    expect(navItems.length).toBe(4);
  });
});

describe("D11.3 PD-02 unified discover", () => {
  it("lists Day 9 providers with search and category filters", () => {
    const all = listDiscoverAgents({ repoRoot: REPO });
    expect(all.counts.total).toBeGreaterThanOrEqual(50);
    expect(all.providers.length).toBeGreaterThanOrEqual(50);
    expect(all.categories.length).toBeGreaterThan(1);

    const agent402 = listDiscoverAgents({
      repoRoot: REPO,
      q: "Agent402",
    });
    expect(agent402.providers.some((p) => p.displayName === "Agent402")).toBe(
      true,
    );

    const sepolia = listDiscoverAgents({
      repoRoot: REPO,
      network: "eip155:84532",
    });
    expect(sepolia.providers.every((p) => p.registrationNetwork === "eip155:84532")).toBe(
      true,
    );
  });

  it("preserves identities and honest hire-prep labels", () => {
    const agent402 = getDiscoverAgentByIdentityKey(
      "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639",
      REPO,
    );
    expect(agent402?.displayName).toBe("Agent402");
    expect(agent402?.hirePrep).toBe("hire-prep-available");

    const jambo = listDay9ExplorerProviders({ repoRoot: REPO }).providers.find(
      (p) => p.providerKey.includes("jambo"),
    );
    expect(jambo?.integrationKind).toBe("jambo-offline-bridge");
  });
});

describe("D11.3 PD-04/05 hire assistant", () => {
  it("renames Task Console surface to AgentHire Assistant", () => {
    const consoleSrc = read("components/TaskConsole.tsx");
    expect(consoleSrc).toMatch(/AI Assistant/);
    expect(consoleSrc).toMatch(/AgentHire Assistant/);
    expect(consoleSrc).toMatch(/What would you like to accomplish/);
    expect(consoleSrc).toMatch(/Find an Agent/);
    expect(consoleSrc).toMatch(/hire-recommendation/);
    expect(consoleSrc).not.toMatch(/enableLiveModel:\s*true/);
  });

  it("hire route hosts the assistant; home hosts discover", () => {
    const home = read("app/page.tsx");
    const hire = read("app/hire/page.tsx");
    expect(home).toMatch(/DiscoverAgents/);
    expect(hire).toMatch(/TaskConsole/);
    expect(hire).toMatch(/Hire an Agent/);
  });

  it("keeps offline hire semantics for scripted Agent402", async () => {
    const result = await actionStartApplicationHire({
      text: "Validate this JSON against my schema",
      mode: "scripted",
      scriptedScenario: "json-validation",
      preferredNetwork: "eip155:8453",
      structuredInputsJson: JSON.stringify({
        data: { hello: "world" },
        schema: {
          type: "object",
          properties: { hello: { type: "string" } },
          required: ["hello"],
        },
      }),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.view.safety.paymentReady).toBe(false);
    expect(result.view.safety.openAiApiCalled).toBe(false);
    expect(result.view.safety.liveGateOpen).toBe(false);
  });
});

describe("D11.3 PD-06/07 copy cleanup", () => {
  it("How It Works stays concise without day reports", () => {
    const how = read("app/how-it-works/page.tsx");
    expect(how).toMatch(/ERC-8004/);
    expect(how).toMatch(/x402/);
    expect(how).toMatch(/Two ways to get started/);
    expect(how).not.toMatch(/D10\.|test counts|git /i);
  });

  it("footer drops engineering dashboard noise", () => {
    const layout = read("app/layout.tsx");
    expect(layout).toMatch(/every payment needs your approval/i);
    expect(layout).not.toMatch(/D10\.4 · OFFLINE_ONLY · Day 9 tracked catalog/);
  });
});
