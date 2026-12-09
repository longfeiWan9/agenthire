/**
 * D15.3-D4A — Capture Gate 2 preview screenshots (local Next only).
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const OUT = join(
  process.cwd(),
  "docs/day15/evidence/d153d4a/screenshots",
);
mkdirSync(OUT, { recursive: true });

const chrome =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const base = process.env.GATE2_SHOT_BASE || "http://127.0.0.1:3025";

const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
await page.goto(`${base}/spending-policies`, { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="gate2-permission-preview"]');
await page.locator('[data-testid="gate2-permission-preview"]').screenshot({
  path: join(OUT, "01-gate2-preview-empty.png"),
});

await page.click('[data-testid="gate2-load-offline"]');
await page.waitForSelector('[data-testid="gate2-preview-body"]');
await page.locator('[data-testid="gate2-permission-preview"]').screenshot({
  path: join(OUT, "02-gate2-offline-simulated.png"),
});

await page.click('[data-testid="gate2-load-prepared"]');
await page.waitForSelector('[data-testid="gate2-lifecycle-pill"]');
await page.waitForTimeout(400);
await page.locator('[data-testid="gate2-permission-preview"]').screenshot({
  path: join(OUT, "03-gate2-prepared-unsigned.png"),
});

await page.screenshot({
  path: join(OUT, "04-spending-policies-full.png"),
  fullPage: true,
});

await browser.close();
console.log(JSON.stringify({ ok: true, out: OUT }, null, 2));
