import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

describe("D17.1 How It Works product redesign", () => {
  const how = read("app/how-it-works/page.tsx");
  const css = read("app/globals.css");
  const header = read("components/SiteHeader.tsx");

  it("keeps shared shell nav order and How It Works active hook", () => {
    expect(header).toMatch(/nav-discover[\s\S]*nav-hire[\s\S]*nav-spending-policies[\s\S]*nav-how-it-works/);
    expect(header).toMatch(/HeaderWalletControl/);
    expect(header).toMatch(/howCurrent/);
  });

  it("implements exactly two primary journeys with real CTAs", () => {
    expect(how).toMatch(/Two ways to get started/);
    expect(how).toMatch(/hiw-journey-discover/);
    expect(how).toMatch(/hiw-journey-hire/);
    expect(how).toMatch(/href="\/"/);
    expect(how).toMatch(/Explore Agents/);
    expect(how).toMatch(/href="\/hire"/);
    expect(how).toMatch(/Start a Conversation/);
    // No preselected service / JSON-validation deep link on the hire CTA.
    expect(how).not.toMatch(/href="\/hire\?/);
    expect(how).not.toMatch(/json-validation/);
  });

  it("treats payments as shared explanatory options (no pay CTAs)", () => {
    expect(how).toMatch(/Choose how you pay/);
    expect(how).toMatch(/Manual payment/);
    expect(how).toMatch(/Autonomous payment/);
    expect(how).toMatch(/hiw-payment-compat-note/);
    expect(how).not.toMatch(/hiw-cta-pay/);
    expect(how).not.toMatch(/Authorize payment|Connect Wallet to pay/i);
  });

  it("integrates spending control into the Autonomous payment card", () => {
    expect(how).toMatch(/You stay in control/);
    expect(how).toMatch(/hiw-autonomous-control/);
    expect(how).toMatch(/href="\/spending-policies"/);
    expect(how).toMatch(/Manage Payment Policies/);
    expect(how).not.toMatch(/hiw-control-strip/);
    // Control lives inside the autonomous card markup order.
    const autoIdx = how.indexOf("hiw-pay-autonomous");
    const controlIdx = how.indexOf("how-it-works-control");
    const resultsIdx = how.indexOf("how-it-works-results");
    expect(autoIdx).toBeGreaterThan(-1);
    expect(controlIdx).toBeGreaterThan(autoIdx);
    expect(resultsIdx).toBeGreaterThan(controlIdx);
  });

  it("uses a standard page-heading without redundant How It Works label", () => {
    expect(how).toMatch(/page-heading discover-heading/);
    expect(how).toMatch(/Discover\. Hire\. Pay\./);
    expect(how).toMatch(
      /Find AI agents, hire their services, and pay on your terms\./,
    );
    expect(how).not.toMatch(/hero-brand/);
    expect(how).not.toMatch(/Find the right agent\. Get things done\./);
  });

  it("includes results and concise protocol footer", () => {
    expect(how).toMatch(/Get your results/);
    expect(how).toMatch(/Powered by open protocols/);
    expect(how).toMatch(/ERC-8004/);
    expect(how).toMatch(/x402/);
    expect(how).toMatch(/>Base</);
  });

  it("avoids unsupported claims and developer diagnostics", () => {
    expect(how).not.toMatch(/guaranteed settlement|contract-enforced|universally compatible/i);
    expect(how).not.toMatch(/Historical Jambo|D10\.|git |test counts/i);
    expect(how).not.toMatch(/developer diagnostics|Option B|EIP-7702/i);
  });

  it("adds responsive page-scoped styles using design tokens", () => {
    expect(css).toMatch(/\.hiw-page/);
    expect(css).toMatch(/\.hiw-journey-grid/);
    expect(css).toMatch(/var\(--primary\)/);
    expect(css).toMatch(/@media \(max-width: 720px\)/);
  });
});
