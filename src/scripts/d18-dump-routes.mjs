#!/usr/bin/env node
/** D18 — read-only dump of visible text for routes (no clicks that pay or call LLM). */
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
const base = process.env.AGENTHIRE_BASE || "http://127.0.0.1:3080";
const routes = (process.env.DUMP_ROUTES || "/hire").split(",");
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
const page = await browser.newPage();
for (const r of routes) {
  await page.goto(base + r, { waitUntil: "networkidle", timeout: 60000 });
  console.log("\n=== " + r + "\n" + (await page.evaluate(() => document.body.innerText)));
}
await browser.close();
