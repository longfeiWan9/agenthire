#!/usr/bin/env node
/**
 * D18 — captures the prepared-hire recommendation card and Payment Review panel
 * using the scripted (non-LLM) assistant on a separate capture instance, so no
 * model requests are consumed. Developer-only panels (never rendered in a
 * normal production session) are hidden in the capture. No wallet connection,
 * no signing, no payment.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.AGENTHIRE_BASE || "http://127.0.0.1:3082";
const OUT = join(process.cwd(), "docs/day18/evidence");
const SHOTS = join(OUT, "screenshots");
mkdirSync(SHOTS, { recursive: true });
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const A402 = "eip155%3A8453%2F0x8004A169FB4a3325136EB29fA0ceB6D2e539a432%2F94639";
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
const walletRequests = [];
page.on("request", (r) => { if (/eth_sendTransaction|eth_signTypedData|personal_sign/.test(r.postData() || "")) walletRequests.push(r.url()); });
const body = () => page.evaluate(() => document.body.innerText);
const out = {};
await page.goto(`${BASE}/hire?dev=1&assistant=deterministic&agent=${A402}&service=json-validate`, { waitUntil: "networkidle" });
for (const t of ['{"a":1}', '{"type":"object","properties":{"a":{"type":"number"}}}']) {
  await page.fill('[data-testid="task-text"]', t);
  await page.click('[data-testid="task-submit"], [data-testid="task-continue"]');
  await page.waitForTimeout(4000);
}
await page.addStyleTag({ content: '[data-testid="payment-developer-surface"],[data-testid="hire-dev-mock-payment"],[data-testid="hire-developer-surface"],[data-testid="erc7710-lab-dev-panel"],[data-dev-only="true"]{display:none!important}' });
out.recommendationIds = await page.$$eval("[data-testid]", (e) => e.map((x) => x.getAttribute("data-testid")));
out.recommendationText = await page.locator('[data-testid="task-result-ok"]').first().innerText().catch(() => null);
await page.locator('[data-testid="task-result-ok"]').first().screenshot({ path: join(SHOTS, "07-task-preparation.png") }).catch(() => {});
if (await page.locator('[data-testid="hire-review-hire"]').count()) {
  await page.click('[data-testid="hire-review-hire"]');
  await page.waitForTimeout(2000);
  out.reviewText = await page.locator('[data-testid="task-result-ok"]').first().innerText().catch(() => null);
  out.reviewIds = await page.$$eval("[data-testid]", (e) => e.map((x) => x.getAttribute("data-testid")));
  await page.addStyleTag({ content: '[data-testid="payment-developer-surface"],[data-testid="hire-dev-mock-payment"],[data-dev-only="true"],[data-testid="browser-wallet-offline-demo"]{display:none!important}' });
  await page.locator('[data-testid="hire-recommendation"]').first().screenshot({ path: join(SHOTS, "08-manual-payment-review.png") }).catch(() => {});
}
out.walletRequests = walletRequests;
writeFileSync(join(OUT, "d18-browser-qa-review.json"), JSON.stringify(out, null, 2));
await browser.close();
console.log(JSON.stringify({ rec: out.recommendationText, review: out.reviewText, walletRequests }, null, 2));
