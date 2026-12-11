#!/usr/bin/env node
/**
 * D17.1 How It Works — engineering browser QA (visual/interaction).
 * Does NOT claim the PO checklist as verified.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium } from "playwright-core";

const baseUrl = process.env.AGENTHIRE_QA_BASE_URL || "http://127.0.0.1:3080";
const outDir =
  process.env.AGENTHIRE_QA_OUT_DIR ||
  join(process.cwd(), "docs/day17/evidence/d17-1/screenshots");

mkdirSync(outDir, { recursive: true });

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROME_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--disable-dev-shm-usage"],
  });
  const results = {
    baseUrl,
    capturedAtIso: new Date().toISOString(),
    checks: {},
    screenshots: {},
  };

  const desktop = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await desktop.newPage();

  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);

  const footer =
    (await page.locator('[data-testid="site-payment-gate"]').textContent()) ||
    "";
  results.checks.H25_gateClosed = /live payment gate closed/i.test(footer);

  const nav = page.locator('[data-testid="primary-nav"]');
  results.checks.H10_navPresent = (await nav.count()) === 1;
  results.checks.H10_howActive =
    (await page.locator('[data-testid="nav-how-it-works"][data-active="true"]').count()) ===
    1;
  results.checks.H10_wallet =
    (await page.locator('[data-testid="header-wallet"]').count()) === 1;

  const body = await page.locator('[data-testid="how-it-works-page"]').innerText();
  results.checks.H01_intro = /Discover\. Hire\. Pay\./.test(body);
  results.checks.H01b_description =
    /Find AI agents, hire their services, and pay on your terms\./.test(body);
  results.checks.H02_labelRemoved =
    (await page.locator('.hero-brand').count()) === 0 &&
    !/^How It Works$/m.test(
      ((await page.locator('[data-testid="how-it-works-intro"]').innerText()) || "").trim().split("\n")[0] || "",
    );
  results.checks.H02_twoJourneys =
    (await page.locator('[data-testid="hiw-journey-discover"]').count()) === 1 &&
    (await page.locator('[data-testid="hiw-journey-hire"]').count()) === 1;
  results.checks.H03_paymentsShared =
    (await page.locator('[data-testid="hiw-pay-manual"]').count()) === 1 &&
    (await page.locator('[data-testid="hiw-pay-autonomous"]').count()) === 1;
  // Manual card has no links; autonomous may contain the Policies CTA only.
  results.checks.H03_manualNoCta =
    (await page.locator('[data-testid="hiw-pay-manual"] a').count()) === 0;
  results.checks.H04_policiesInsideAutonomous =
    (await page
      .locator('[data-testid="hiw-pay-autonomous"] [data-testid="how-it-works-control"]')
      .count()) === 1 &&
    (await page.locator('.hiw-control-strip').count()) === 0;
  results.checks.H05_results =
    (await page.locator('[data-testid="how-it-works-results"]').count()) === 1;
  results.checks.H06_protocols =
    (await page.locator('[data-testid="how-it-works-protocols"]').count()) === 1;

  // CTA navigation
  await Promise.all([
    page.waitForURL((url) => new URL(url).pathname === "/"),
    page.locator('[data-testid="hiw-cta-explore-agents"]').click(),
  ]);
  results.checks.H07_exploreToDiscover = new URL(page.url()).pathname === "/";
  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="hiw-cta-start-conversation"]');
  await Promise.all([
    page.waitForURL((url) => new URL(url).pathname === "/hire"),
    page.locator('[data-testid="hiw-cta-start-conversation"]').click(),
  ]);
  const hireUrl = new URL(page.url());
  results.checks.H08_startConversation =
    hireUrl.pathname === "/hire" &&
    !hireUrl.search.includes("agent=") &&
    !hireUrl.search.includes("service=") &&
    !hireUrl.search.includes("example=");
  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="hiw-cta-manage-policies"]');
  await Promise.all([
    page.waitForURL((url) => new URL(url).pathname === "/spending-policies"),
    page.locator('[data-testid="hiw-cta-manage-policies"]').click(),
  ]);
  results.checks.H09_managePolicies =
    new URL(page.url()).pathname === "/spending-policies";

  // No payment/authorization trigger from How It Works CTAs (navigational only)
  results.checks.H11_noPayAuth =
    results.checks.H07_exploreToDiscover &&
    results.checks.H08_startConversation &&
    results.checks.H09_managePolicies &&
    results.checks.H04_policiesInsideAutonomous;

  // Screenshots — desktop full page
  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  const fullPath = join(outDir, "01-how-it-works-desktop-full.png");
  await page.screenshot({ path: fullPath, fullPage: true });
  results.screenshots.fullDesktop = fullPath;

  const headerJourney = join(outDir, "02-how-it-works-desktop-header-journeys.png");
  await page.screenshot({
    path: headerJourney,
    clip: { x: 0, y: 0, width: 1280, height: 900 },
  });
  results.screenshots.headerJourneys = headerJourney;

  // Payment Policies comparison same viewport
  await page.goto(`${baseUrl}/spending-policies`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const policiesPath = join(outDir, "04-payment-policies-desktop-comparison.png");
  await page.screenshot({
    path: policiesPath,
    clip: { x: 0, y: 0, width: 1280, height: 900 },
  });
  results.screenshots.policiesComparison = policiesPath;

  // Layout consistency markers
  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  const mainBox = await page.locator("#main-content").boundingBox();
  results.checks.H13_mainWidth = !!mainBox && mainBox.width <= 1120 + 32;
  const discoverCard = await page
    .locator('[data-testid="hiw-journey-discover"]')
    .boundingBox();
  const hireCard = await page.locator('[data-testid="hiw-journey-hire"]').boundingBox();
  results.checks.H15_balancedCards =
    !!discoverCard &&
    !!hireCard &&
    Math.abs(discoverCard.height - hireCard.height) < 8 &&
    Math.abs(discoverCard.width - hireCard.width) < 8;

  const overflowX = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  results.checks.H18_noDesktopOverflow = !overflowX;

  // Small viewport
  await desktop.close();
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const mpage = await mobile.newPage();
  await mpage.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await mpage.waitForTimeout(500);
  const mobilePath = join(outDir, "03-how-it-works-small-viewport.png");
  await mpage.screenshot({ path: mobilePath, fullPage: true });
  results.screenshots.smallViewport = mobilePath;
  const mobileOverflow = await mpage.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  results.checks.H18_noMobileOverflow = !mobileOverflow;
  const stacked =
    (await mpage.locator('[data-testid="hiw-journey-discover"]').boundingBox())?.y <
    (await mpage.locator('[data-testid="hiw-journey-hire"]').boundingBox())?.y;
  results.checks.H18_stackedJourneys = stacked === true;

  // Unsupported claims scan on rendered text
  const rendered = await mpage.locator('[data-testid="how-it-works-page"]').innerText();
  results.checks.H20_noBadClaims = !/guaranteed settlement|contract-enforced|universally compatible|Historical Jambo|EIP-7702/i.test(
    rendered,
  );

  results.checks.H12_headerPresent =
    (await mpage.locator(".site-header").count()) === 1;

  const notesPath = join(dirname(outDir), "browser-qa-notes.json");
  writeFileSync(notesPath, `${JSON.stringify(results, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, notesPath, results }, null, 2));
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
