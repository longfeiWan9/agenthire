#!/usr/bin/env node
/**
 * D17.1-B How It Works corrections — engineering browser QA.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium } from "playwright-core";

const baseUrl = process.env.AGENTHIRE_QA_BASE_URL || "http://127.0.0.1:3080";
const outDir =
  process.env.AGENTHIRE_QA_OUT_DIR ||
  join(process.cwd(), "docs/day17/evidence/d17-1b/screenshots");

mkdirSync(outDir, { recursive: true });

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROME_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--disable-dev-shm-usage"],
  });
  const checks = {};
  const screenshots = {};
  const desktop = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await desktop.newPage();

  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);

  const footer =
    (await page.locator('[data-testid="site-payment-gate"]').textContent()) ||
    "";
  checks.H24_gateClosed = /live payment gate closed/i.test(footer);
  checks.H01_navName =
    ((await page.locator('[data-testid="nav-how-it-works"]').textContent()) ||
      "").trim() === "How It Works";
  checks.H01_navActive =
    (await page
      .locator('[data-testid="nav-how-it-works"][data-active="true"]')
      .count()) === 1;

  const intro = page.locator('[data-testid="how-it-works-intro"]');
  const introText = ((await intro.innerText()) || "").trim();
  checks.H02_labelRemoved = !introText.startsWith("HOW IT WORKS") &&
    !introText.startsWith("How It Works\n") &&
    (await page.locator('[data-testid="how-it-works-intro"] .hero-brand').count()) ===
      0;
  checks.H03_exactH1 =
    ((await page.locator("#how-it-works-heading").textContent()) || "").trim() ===
    "Discover. Hire. Pay.";
  checks.H04_exactDescription =
    ((await page.locator('[data-testid="how-it-works-intro"] .lede').textContent()) ||
      "").trim() === "Find AI agents, hire their services, and pay on your terms.";
  checks.H05_usesPageHeading =
    (await page.locator('header.page-heading[data-testid="how-it-works-intro"]').count()) ===
    1;

  // Compare heading metrics to Discover
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  const discoverH1 = await page.locator(".page-heading h1, .discover-heading h1").first();
  const discoverStyles = await discoverH1.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      fontSize: s.fontSize,
      fontWeight: s.fontWeight,
      lineHeight: s.lineHeight,
      fontFamily: s.fontFamily,
    };
  });
  const discoverHeaderPad = await page
    .locator(".page-heading")
    .first()
    .evaluate((el) => {
      const s = getComputedStyle(el);
      return { paddingTop: s.paddingTop, paddingBottom: s.paddingBottom };
    });

  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  const hiwStyles = await page.locator("#how-it-works-heading").evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      fontSize: s.fontSize,
      fontWeight: s.fontWeight,
      lineHeight: s.lineHeight,
      fontFamily: s.fontFamily,
    };
  });
  const hiwHeaderPad = await page
    .locator('[data-testid="how-it-works-intro"]')
    .evaluate((el) => {
      const s = getComputedStyle(el);
      return { paddingTop: s.paddingTop, paddingBottom: s.paddingBottom };
    });
  checks.H05_typographyMatch =
    hiwStyles.fontSize === discoverStyles.fontSize &&
    hiwStyles.fontWeight === discoverStyles.fontWeight &&
    hiwStyles.lineHeight === discoverStyles.lineHeight;
  checks.H06_headerSpacingMatch =
    hiwHeaderPad.paddingTop === discoverHeaderPad.paddingTop &&
    hiwHeaderPad.paddingBottom === discoverHeaderPad.paddingBottom;

  checks.H07_manualRetained =
    (await page.locator('[data-testid="hiw-pay-manual"]').count()) === 1 &&
    (await page.locator('[data-testid="hiw-pay-manual"] a').count()) === 0;
  checks.H08_standaloneRemoved =
    (await page.locator(".hiw-control-strip").count()) === 0;
  checks.H09_controlIntegrated =
    (await page
      .locator(
        '[data-testid="hiw-pay-autonomous"] [data-testid="how-it-works-control"]',
      )
      .count()) === 1;
  checks.H10_ctaInsideAutonomous =
    (await page
      .locator(
        '[data-testid="hiw-pay-autonomous"] [data-testid="hiw-cta-manage-policies"]',
      )
      .count()) === 1;

  await Promise.all([
    page.waitForURL((url) => new URL(url).pathname === "/spending-policies"),
    page.locator('[data-testid="hiw-cta-manage-policies"]').click(),
  ]);
  checks.H11_ctaNavigates =
    new URL(page.url()).pathname === "/spending-policies";

  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);

  // Results immediately after payments (no intervening standalone control)
  const orderOk = await page.evaluate(() => {
    const pay = document.querySelector('[data-testid="how-it-works-payments"]');
    const results = document.querySelector('[data-testid="how-it-works-results"]');
    if (!pay || !results) return false;
    let n = pay.nextElementSibling;
    while (n && n.getAttribute("data-testid") === null) n = n.nextElementSibling;
    // Allow compat note is inside payments; next section should be results
    return results === pay.nextElementSibling ||
      (pay.contains(document.querySelector('[data-testid="how-it-works-control"]')) &&
        results.previousElementSibling === pay);
  });
  checks.H14_resultsFollowsPayment = orderOk;

  checks.H16_journeysIntact =
    (await page.locator('[data-testid="hiw-journey-discover"]').count()) === 1 &&
    (await page.locator('[data-testid="hiw-journey-hire"]').count()) === 1;

  await Promise.all([
    page.waitForURL((url) => new URL(url).pathname === "/"),
    page.locator('[data-testid="hiw-cta-explore-agents"]').click(),
  ]);
  checks.H17_exploreWorks = new URL(page.url()).pathname === "/";

  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await Promise.all([
    page.waitForURL((url) => new URL(url).pathname === "/hire"),
    page.locator('[data-testid="hiw-cta-start-conversation"]').click(),
  ]);
  checks.H18_conversationWorks = new URL(page.url()).pathname === "/hire";

  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  checks.H19_headerWallet =
    (await page.locator('[data-testid="header-wallet"]').count()) === 1 &&
    (await page.locator('[data-testid="primary-nav"]').count()) === 1;

  const body = await page.locator('[data-testid="how-it-works-page"]').innerText();
  checks.H15_accuracy =
    /software, not a smart contract/i.test(body) &&
    !/guaranteed settlement|contract-enforced|universally compatible/i.test(body);

  const overflowDesktop = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth + 1,
  );
  checks.H20_noDesktopOverflow = !overflowDesktop;

  // Screenshots
  screenshots.fullDesktop = join(outDir, "01-how-it-works-desktop-full.png");
  await page.screenshot({ path: screenshots.fullDesktop, fullPage: true });

  // Payment section focus
  const payBox = await page
    .locator('[data-testid="how-it-works-payments"]')
    .boundingBox();
  screenshots.paymentSection = join(outDir, "02-payment-section-revised.png");
  if (payBox) {
    await page.screenshot({
      path: screenshots.paymentSection,
      clip: {
        x: Math.max(0, payBox.x - 16),
        y: Math.max(0, payBox.y - 16),
        width: Math.min(1280, payBox.width + 32),
        height: Math.min(900, payBox.height + 32),
      },
    });
  } else {
    await page.screenshot({ path: screenshots.paymentSection, fullPage: false });
  }

  // Header comparison vs Discover (same viewport)
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  screenshots.discoverHeader = join(
    outDir,
    "03-discover-header-comparison.png",
  );
  await page.screenshot({
    path: screenshots.discoverHeader,
    clip: { x: 0, y: 0, width: 1280, height: 280 },
  });
  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  screenshots.hiwHeader = join(outDir, "03b-how-it-works-header-comparison.png");
  await page.screenshot({
    path: screenshots.hiwHeader,
    clip: { x: 0, y: 0, width: 1280, height: 280 },
  });

  // Small viewport
  await desktop.close();
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const mpage = await mobile.newPage();
  await mpage.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  await mpage.waitForTimeout(500);
  screenshots.smallViewport = join(outDir, "04-how-it-works-small-viewport.png");
  await mpage.screenshot({ path: screenshots.smallViewport, fullPage: true });
  const overflowMobile = await mpage.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth + 1,
  );
  checks.H20_noMobileOverflow = !overflowMobile;
  checks.H12_stackedOnSmall =
    (await mpage.locator('[data-testid="hiw-pay-manual"]').boundingBox())?.y <
    (await mpage.locator('[data-testid="hiw-pay-autonomous"]').boundingBox())?.y;

  const notes = {
    baseUrl,
    capturedAtIso: new Date().toISOString(),
    checks,
    screenshots,
    discoverStyles,
    hiwStyles,
  };
  const notesPath = join(dirname(outDir), "browser-qa-notes.json");
  writeFileSync(notesPath, `${JSON.stringify(notes, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, notesPath, notes }, null, 2));
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
