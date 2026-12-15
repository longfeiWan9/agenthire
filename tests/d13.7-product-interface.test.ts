/**
 * D13.7 — Product interface upgrade / conversational workspace.
 * OFFLINE_ONLY / CREDENTIAL_FREE / NO_LIVE_PAYMENT / GATE_CLOSED / NO_LLM
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import { listDiscoverAgents } from "../src/ui/day9-explorer.ts";

const REPO = process.cwd();

function read(path: string): string {
  return readFileSync(join(REPO, path), "utf8");
}

describe("D13.7 shell and Discover marketplace", () => {
  it("keeps blue tokens and compact active nav + brand mark", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/--primary:\s*#2563EB/i);
    expect(css).toMatch(/\.brand-mark/);
    expect(css).toMatch(/\.discover-card-grid/);
    expect(css).toMatch(/\.hire-chat-workspace/);
    expect(css).toMatch(/\.payment-mode-banner/);

    const header = read("components/SiteHeader.tsx");
    expect(header).toMatch(/nav-discover/);
    expect(header).toMatch(/nav-hire/);
    expect(header).toMatch(/nav-spending-policies/);
    expect(header).toMatch(/nav-how-it-works/);
    expect(header).toMatch(/\bDiscover\b/);
    expect(header).toMatch(/\bHire\b/);
    expect(header).toMatch(/Payment Policies/);
    expect(header).toMatch(/How It Works/);
    expect(header).toMatch(/HeaderWalletControl/);
    expect(header).toMatch(/BrandMark|brand-mark/);
    expect(header).toMatch(/aria-current/);
  });

  it("surfaces evidence-backed observed fees and View Agent CTA", () => {
    const discover = listDiscoverAgents({ repoRoot: REPO });
    expect(discover.providers.length).toBeGreaterThan(2);
    const agent402 = discover.providers.find((p) =>
      p.displayName.includes("Agent402"),
    );
    const pga = discover.providers.find((p) => p.displayName.includes("PGA"));
    expect(agent402?.observedFee?.amountHuman).toMatch(/0\.001 USDC/);
    expect(pga?.observedFee?.amountHuman).toMatch(/0\.007 USDC/);
    expect(agent402?.hirePrepLabel).toBe("Ready to hire");

    const card = read("components/AgentDiscoverCard.tsx");
    expect(card).toMatch(/View Agent/);
    expect(card).toMatch(/Last observed fee|Fee|observedFee/);
    expect(card).toMatch(/observedFee/);
    expect(card).toMatch(/discover-api-fee-row/);
    expect(card).toMatch(/AgentStatusBadges/);
    const badges = read("components/AgentStatusBadges.tsx");
    expect(badges).toMatch(/discover-network-badge/);

    const ui = read("components/DiscoverAgents.tsx");
    expect(ui).toMatch(/Search agents, services or capabilities/);
    expect(ui).toMatch(/discover-broad-categories/);
    expect(ui).toMatch(/discover-broad-card/);
    expect(ui).toMatch(/discover-network/);
    expect(ui).not.toMatch(/category-shelf/);
    expect(ui).not.toMatch(/category-chip/);
    // Featured category cards render above the search form.
    expect(ui.indexOf("discover-search-bar")).toBeLessThan(
      ui.indexOf("discover-broad-categories"),
    );
  });

  it("search matches category and network labels; featured cards filter category", () => {
    const byCategoryLabel = listDiscoverAgents({
      repoRoot: REPO,
      q: "Wallet Intelligence",
    });
    expect(byCategoryLabel.counts.filtered).toBeGreaterThan(0);
    expect(
      byCategoryLabel.providers.every((p) =>
        p.serviceCategory.includes("wallet-intelligence"),
      ),
    ).toBe(true);

    const byNetworkLabel = listDiscoverAgents({
      repoRoot: REPO,
      q: "Base Sepolia",
    });
    expect(byNetworkLabel.counts.filtered).toBeGreaterThan(0);
    expect(
      byNetworkLabel.providers.every((p) => p.networkLabel === "Base Sepolia"),
    ).toBe(true);

    const featured = listDiscoverAgents({
      repoRoot: REPO,
      category: "general-purpose-utilities",
    });
    expect(featured.counts.filtered).toBeGreaterThan(0);
    expect(
      featured.providers.every(
        (p) => p.serviceCategory === "general-purpose-utilities",
      ),
    ).toBe(true);
  });
});

describe("D13.7 Hire conversational workspace", () => {
  it("presents AI Assistant chat chrome with Manual approval mode", () => {
    const consoleSrc = read("components/TaskConsole.tsx");
    expect(consoleSrc).toMatch(/AI Assistant/);
    expect(consoleSrc).toMatch(/Message AgentHire/);
    expect(consoleSrc).toMatch(/New conversation/);
    expect(consoleSrc).toMatch(/HirePaymentChoice/);
    expect(consoleSrc).toMatch(/hire-new-conversation/);
    expect(consoleSrc).toMatch(/Enter to send/);
    expect(consoleSrc).toMatch(/Shift\+Enter/);
    expect(consoleSrc).toMatch(/developerSurface/);
    expect(consoleSrc).not.toMatch(/Remaining budget:\s*1 USDC/);

    const choice = read("components/HirePaymentChoice.tsx");
    expect(choice).toMatch(/Pay manually/);
    expect(choice).toMatch(/Pay autonomously/);
    expect(choice).toMatch(/mode-manual/);
    expect(choice).toMatch(/mode-autonomous/);
    expect(choice).not.toMatch(/spending-policy-summary/);
    expect(choice).not.toMatch(/Remaining budget:\s*1 USDC/);

    // Legacy banner component retained for older surfaces / regressions.
    const banner = read("components/PaymentModeBanner.tsx");
    expect(banner).toMatch(/Manual approval/);
    expect(banner).toMatch(/mode-manual/);
  });

  it("keeps live gate closed and labels autonomous as local demo only", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.optionBActive).toBe(false);
    const how = read("app/how-it-works/page.tsx");
    expect(how).toMatch(/Manual payment/);
    expect(how).toMatch(/Autonomous payment/);
    expect(how).toMatch(/authorized spending limits/i);
    expect(how).not.toMatch(/Remaining budget:\s*1 USDC/);
    // Product How It Works is explanatory — gate closure remains in layout footer.
    const layout = read("app/layout.tsx");
    expect(layout).toMatch(/every payment needs your approval/i);
  });
});
