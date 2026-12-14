#!/usr/bin/env node
/**
 * D18 — read-only user-facing text audit. Dumps visible text + title for routes
 * and flags terms that should not appear in a production-style product UI.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const base = process.env.AGENTHIRE_BASE || "http://127.0.0.1:3080";
const routes = (process.env.AUDIT_ROUTES ||
  "/,/?tab=ready,/hire,/hire?assistant=live,/payment-policies,/how-it-works,/agents,/categories,/assistant,/spending-policies")
  .split(",");
const chrome =
  process.env.AGENTHIRE_CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const terms =
  /demo|\bMVP\b|simulat|mock|offline|fixture|experiment|proof of work|diagnostic|pathKind|AGENTHIRE_|gate|adapter|facilitator|scripted|deterministic|dev=1|synthetic|Live model/gi;

const browser = await chromium.launch({
  headless: true,
  executablePath: existsSync(chrome) ? chrome : undefined,
});
const page = await browser.newPage();
const report = {};
for (const r of routes) {
  try {
    await page.goto(base + r, { waitUntil: "networkidle", timeout: 60000 });
    const title = await page.title();
    const text = await page.evaluate(() => document.body.innerText);
    const attrs = await page.evaluate(() =>
      [...document.querySelectorAll("[aria-label],[title],[alt]")]
        .map((e) => e.getAttribute("aria-label") || e.getAttribute("title") || e.getAttribute("alt"))
        .filter(Boolean),
    );
    const hits = [...new Set([...(text + "\n" + attrs.join("\n") + "\n" + title).matchAll(
      new RegExp(`[^\\n]*(?:${terms.source})[^\\n]*`, "gi"),
    )].map((m) => m[0].trim().slice(0, 220)))];
    report[r] = { title, hits, length: text.length };
  } catch (e) {
    report[r] = { error: String(e).slice(0, 200) };
  }
}
await browser.close();
const out = process.env.AUDIT_OUT || "/tmp/d18-ui-audit.json";
writeFileSync(out, JSON.stringify(report, null, 2));
for (const [r, v] of Object.entries(report)) {
  console.log(`\n=== ${r} | ${v.title ?? v.error}`);
  for (const h of v.hits ?? []) console.log("  -", h);
}
