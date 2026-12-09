/**
 * D15.3-D4B — Local browser QA screenshots (no wallet, no payment).
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const OUT = join(process.cwd(), "docs/day15/evidence/d153d4b/screenshots");
mkdirSync(OUT, { recursive: true });
const chrome =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const base = process.env.D4B_SHOT_BASE || "http://127.0.0.1:3026";

const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });

async function shot(name, path, full = false) {
  await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.screenshot({
    path: join(OUT, name),
    fullPage: full,
  });
}

await shot("01-discover.png", "/", true);
await shot("02-how-it-works.png", "/how-it-works", true);
await shot("03-hire-assistant.png", "/hire?assistant=mocked", true);
await shot("04-spending-policies.png", "/spending-policies", true);

await page.goto(`${base}/spending-policies`, { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="gate2-permission-preview"]');
await page.click('[data-testid="gate2-load-offline"]');
await page.waitForSelector('[data-testid="gate2-preview-body"]');
await page.locator('[data-testid="gate2-permission-preview"]').screenshot({
  path: join(OUT, "05-gate2-preview-enforcement-labels.png"),
});

// Try open a discover detail if cards exist
await page.goto(`${base}/`, { waitUntil: "networkidle" });
const firstCard = page.locator('a[href^="/discover/"]').first();
if (await firstCard.count()) {
  await firstCard.click();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(600);
  await page.screenshot({
    path: join(OUT, "06-discover-detail.png"),
    fullPage: true,
  });
}

await browser.close();
console.log(JSON.stringify({ ok: true, out: OUT }, null, 2));
