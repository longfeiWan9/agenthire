/**
 * D13.6 — Blue product UX / wallet header / Hire simplification.
 * OFFLINE_ONLY / CREDENTIAL_FREE / NO_LIVE_PAYMENT / GATE_CLOSED
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import {
  createBrowserWalletController,
  createMockEip1193Provider,
} from "../src/ui/browser-wallet-eip1193.ts";

const REPO = process.cwd();

function read(path: string): string {
  return readFileSync(join(REPO, path), "utf8");
}

describe("D13.6 blue design system", () => {
  it("centralizes #2563EB primary tokens in globals.css", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/--primary:\s*#2563EB/i);
    expect(css).toMatch(/--primary-hover:\s*#1D4ED8/i);
    expect(css).toMatch(/--primary-active:\s*#1E40AF/i);
    expect(css).toMatch(/--primary-subtle:\s*#EFF6FF/i);
    expect(css).toMatch(/--page-bg:\s*#F8FAFC/i);
    expect(css).toMatch(/\.btn-primary/);
    expect(css).toMatch(/button\.secondary/);
    expect(css).toMatch(/button\.soft/);
    expect(css).toMatch(/button\.ghost/);
    expect(css).toMatch(/--disabled-bg:\s*#E2E8F0/i);
    expect(css).toMatch(/--success:\s*#16A34A/i);
    expect(css).toMatch(/--error:\s*#DC2626/i);
  });

  it("keeps primary nav destinations and adds header wallet", () => {
    const header = read("components/SiteHeader.tsx");
    expect(header).toMatch(/nav-discover/);
    expect(header).toMatch(/nav-hire/);
    expect(header).toMatch(/nav-spending-policies/);
    expect(header).toMatch(/nav-how-it-works/);
    expect(header).toMatch(/Payment Policies/);
    expect(header).toMatch(/How It Works/);
    expect(header).toMatch(/HeaderWalletControl/);
    expect(header).not.toMatch(/Task Console/);
    expect(header).toMatch(/data-testid="primary-nav"/);
    const navItems = [
      ...new Set([...header.matchAll(/data-testid="nav-[a-z-]+"/g)].map((m) => m[0])),
    ];
    expect(navItems.length).toBe(4);
  });
});

describe("D13.6 Hire simplification", () => {
  it("relocates eng controls behind developerSurface / ?dev=1", () => {
    const consoleSrc = read("components/TaskConsole.tsx");
    expect(consoleSrc).toMatch(/developerSurface/);
    expect(consoleSrc).toMatch(/hire-developer-surface/);
    expect(consoleSrc).toMatch(/AI Assistant/);
    expect(consoleSrc).toMatch(/AgentHire Assistant/);
    expect(consoleSrc).toMatch(/Find an Agent/);
    expect(consoleSrc).toMatch(/HirePaymentChoice/);
    // Mock payment panel is not on the default product mount path.
    expect(consoleSrc).toMatch(
      /developerSurface \? \([\s\S]*MockBrowserPaymentPanel/,
    );
    const hirePage = read("app/hire/page.tsx");
    expect(hirePage).toMatch(/developerSurface/);
    expect(hirePage).toMatch(/sp\.dev === "1"/);
  });

  it("payment panel exposes product review + offline demo without accordion console", () => {
    const panel = read("components/BrowserWalletPaymentPanel.tsx");
    const paymentCard = read("components/PaymentReviewCard.tsx");
    expect(panel).toMatch(/PaymentReviewCard/);
    expect(paymentCard).toMatch(/payment-review-card/);
    // D18.4-C accepted CTA label.
    expect(panel).toMatch(/Execute Hire/);
    expect(panel).toMatch(/browser-wallet-offline-demo/);
    expect(panel).toMatch(/hire-execution-state/);
    expect(panel).toMatch(/payment-developer-surface/);
    expect(panel).toMatch(/browser-wallet-secondary-controls/);
    expect(panel).toMatch(/browser-wallet-confirm-fresh-terms/);
    expect(panel).toMatch(/browser-wallet-authorize/);
    // Must not weaken gate / authorize wiring.
    expect(panel).toMatch(/CLOSED_LIVE_EXECUTION_GATE/);
    expect(panel).toMatch(/Authorize payment \(NOT_EXECUTABLE — PGA not authorized\)/);
  });
});

describe("D13.6 wallet session", () => {
  it("supports explicit connect, disconnect, and user-initiated switch", async () => {
    const provider = createMockEip1193Provider({
      accounts: ["0x1111111111111111111111111111111111111111"],
      chainId: 8453,
    });
    const wallet = createBrowserWalletController({
      provider,
      requiredChainId: 84532,
    });
    const connected = await wallet.connect();
    expect(connected.state).toBe("wrong-network");
    expect(
      provider.calls.some((c) => c.method === "wallet_switchEthereumChain"),
    ).toBe(false);

    const switched = await wallet.requestSwitchNetwork();
    expect(switched.chainId).toBe(84532);
    expect(switched.state).toBe("connected");
    expect(
      provider.calls.some((c) => c.method === "wallet_switchEthereumChain"),
    ).toBe(true);

    const disconnected = wallet.disconnect();
    expect(disconnected.account).toBeNull();
    wallet.dispose();
  });

  it("keeps live gate closed and option B inactive", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.optionBActive).toBe(false);
    const provider = read(
      "src/payment/execution-prep/agent402-mainnet-live-execution.ts",
    );
    expect(provider).toMatch(/EXHAUSTED|permission-closed|close permission/i);
  });
});

describe("D13.6 discovery IA preservation", () => {
  it("does not redesign Discover/Details routes", () => {
    const home = read("app/page.tsx");
    expect(home).toMatch(/DiscoverAgents/);
    const tabs = read("components/AgentServiceTabs.tsx");
    expect(tabs).toMatch(/Services/);
    expect(tabs).toMatch(/AgentServiceCard/);
    const details = read("app/discover/[identityKey]/page.tsx");
    expect(details).toMatch(/AgentDetailsHeader/);
    expect(details.length).toBeGreaterThan(100);
  });
});
