#!/usr/bin/env node
/**
 * D16 Final MVP acceptance — read-only browser QA (no paid gate arming).
 * Captures four main pages + completed Payment Policies session evidence.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium } from "playwright-core";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const baseUrl = process.env.AGENTHIRE_QA_BASE_URL || "http://127.0.0.1:3080";
const outDir =
  process.env.AGENTHIRE_QA_OUT_DIR ||
  join(process.cwd(), "docs/day16/evidence/final-acceptance/screenshots");

mkdirSync(outDir, { recursive: true });

function chromePath() {
  try {
    return require("playwright-core").chromium.executablePath();
  } catch {
    return undefined;
  }
}

async function shot(page, name) {
  const path = join(outDir, name);
  await page.screenshot({ path, fullPage: true });
  return path;
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROME_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const notes = {
    baseUrl,
    capturedAtIso: new Date().toISOString(),
    gate: {},
    pages: {},
    session: {},
    hire: {},
  };

  async function visit(route, key, file) {
    await page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    const footer =
      (await page.locator('[data-testid="site-payment-gate"]').textContent()) ||
      "";
    const nav = await page.locator('[data-testid="primary-nav"]').innerText();
    const wallet =
      (await page.locator('[data-testid="header-wallet"]').getAttribute("data-state")) ||
      "";
    const path = await shot(page, file);
    notes.pages[key] = {
      route,
      footer: footer.trim(),
      nav: nav.replace(/\s+/g, " ").trim(),
      walletState: wallet,
      screenshot: path,
      title: await page.title(),
      h1: ((await page.locator("h1").first().textContent()) || "").trim(),
    };
    notes.gate[key] = /live payment gate closed/i.test(footer);
    return path;
  }

  await visit("/", "discover", "01-discover-agents.png");
  await visit("/hire", "hire", "02-hire-an-agent.png");

  // Conversational hire with fixture prompt (offline quote / no paid exec).
  await page.goto(`${baseUrl}/hire?assistant=deterministic`, {
    waitUntil: "networkidle",
  });
  await page.waitForTimeout(500);
  const jsonChipGone = (await page.getByText("Validate some JSON against a schema").count()) === 0;
  const chainChip = page.getByRole("button", {
    name: "What is the chain id on Base Sepolia via QuickNode?",
  });
  const hasChainChip = (await chainChip.count()) > 0;
  if (hasChainChip) {
    await chainChip.click();
    await page.waitForTimeout(1200);
  }
  const hasRecommendation =
    (await page.locator('[data-testid="hire-recommendation-card"], [data-testid="hire-payment-review"], .hire-rec-card').count()) >
      0 ||
    (await page.getByText(/QuickNode|chain id|Review hire|0\.001 USDC/i).count()) > 0;
  notes.hire = {
    jsonChipGone,
    hasChainChip,
    hasRecommendation,
    screenshot: await shot(page, "03-hire-chain-id-recommendation.png"),
    footer: (
      (await page.locator('[data-testid="site-payment-gate"]').textContent()) ||
      ""
    ).trim(),
  };

  await visit("/spending-policies", "policies", "04-payment-policies.png");
  await page.waitForTimeout(1500);
  // Client refresh may load session after SSR placeholder.
  for (let i = 0; i < 8; i++) {
    const status =
      (await page.locator('[data-testid="ap-session-status"]').textContent()) ||
      "";
    if (/completed|active|disabled|funded/i.test(status)) break;
    await page.waitForTimeout(500);
  }
  const statusText =
    (await page.locator('[data-testid="ap-session-status"]').textContent()) ||
    "";
  const bodyText = await page.locator("main").innerText();
  notes.session = {
    status: statusText.replace(/\s+/g, " ").trim(),
    hasQuickNode: /QuickNode/i.test(bodyText),
    hasPaid001: /0\.001\s*USDC/i.test(bodyText),
    hasSessionId: /mvp_mxhcpfbv_290p3w/i.test(bodyText),
    hasBlock: /0x42e380e|70137870/i.test(bodyText),
    hasSettleTx: /0x3ca0888f/i.test(bodyText),
    hasExplorer: /Explorer|Basescan|sepolia\.basescan/i.test(bodyText),
    hasBaseSepolia: /Base Sepolia/i.test(bodyText),
    snippet: bodyText.slice(0, 1800),
    screenshot: await shot(page, "05-completed-session-payment-result.png"),
  };

  await visit("/how-it-works", "howItWorks", "06-how-it-works.png");

  // Re-check gate closed after journeys.
  await page.goto(`${baseUrl}/hire`, { waitUntil: "networkidle" });
  const finalFooter =
    (await page.locator('[data-testid="site-payment-gate"]').textContent()) ||
    "";
  notes.gate.finalClosed = /live payment gate closed/i.test(finalFooter);
  notes.gate.paidEnvArmed = process.env.AGENTHIRE_MVP_PAID_X402 === "YES";

  const summaryPath = join(dirname(outDir), "browser-qa-notes.json");
  writeFileSync(summaryPath, `${JSON.stringify(notes, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, summaryPath, notes }, null, 2));
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
