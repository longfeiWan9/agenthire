#!/usr/bin/env node
/**
 * D18 — browser verification + screenshots against a production build.
 * Uses the real assistant (bounded ledger). No wallet connection, no signing,
 * no payment. Writes docs/day18/evidence/d18-browser-qa.json and screenshots.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.AGENTHIRE_BASE || "http://127.0.0.1:3081";
const OUT = join(process.cwd(), "docs/day18/evidence");
const SHOTS = join(OUT, "screenshots");
mkdirSync(SHOTS, { recursive: true });
const chrome = process.env.AGENTHIRE_CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FORBIDDEN =
  /\b(simulat\w*|mock\w*|offline fixture|fixture|experiment\w*|proof[- ]of[- ]work|diagnostic\w*|pathKind|AGENTHIRE_\w+|deterministic|synthetic|scripted|Live model|MVP)\b|\bOffline demo\b|dev=1/i;
const A402 = "eip155%3A8453%2F0x8004A169FB4a3325136EB29fA0ceB6D2e539a432%2F94639";
const QI = "eip155%3A8453%2F0x8004A169FB4a3325136EB29fA0ceB6D2e539a432%2F18038";
const JAMBO = "eip155%3A84532%2F0x8004A818BFB912233c491871b3d84c89A494BD9e%2F368";
const SYS84 = "eip155%3A8453%2F0x8004A169FB4a3325136EB29fA0ceB6D2e539a432%2F44928";
const AK = "eip155%3A84532%2F0x8004A818BFB912233c491871b3d84c89A494BD9e%2F10494";
const PGA = "eip155%3A8453%2F0x8004A169FB4a3325136EB29fA0ceB6D2e539a432%2F97015";

const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
const checks = {};
const texts = {};
const popups = [];
page.on("dialog", (d) => { popups.push(d.message()); d.dismiss(); });
const walletRequests = [];
page.on("request", (r) => { if (/eth_sendTransaction|eth_signTypedData|personal_sign/.test(r.postData() || "")) walletRequests.push(r.url()); });

const body = () => page.evaluate(() => document.body.innerText);
async function go(path) { await page.goto(BASE + path, { waitUntil: "networkidle" }); }
async function shot(name, full = true) { await page.screenshot({ path: join(SHOTS, name), fullPage: full }); }
function rec(id, status, note) { checks[id] = { status, note }; }
async function turn(text, wait = 22000) {
  await page.fill('[data-testid="task-text"]', text);
  await page.click('[data-testid="task-submit"], [data-testid="task-continue"]');
  await page.waitForTimeout(wait);
}
function forbiddenHits(text) {
  return [...new Set([...text.matchAll(new RegExp(`[^\\n]*(?:${FORBIDDEN.source})[^\\n]*`, "gi"))].map((m) => m[0].trim().slice(0, 200)))];
}

// S01 / S02 Discover
await go("/");
texts.discover = await body();
await shot("01-discover-agents.png");
await page.getByRole("button", { name: /Ready to hire/ }).first().click().catch(() => {});
await page.waitForTimeout(800);
texts.ready = await body();
await shot("02-ready-to-hire.png");

// S03 / S04 details
await go(`/discover/${A402}`);
texts.a402 = await body();
await shot("03-agent-details-supported.png");
await go(`/discover/${QI}`);
texts.qi = await body();
await shot("04-agent-details-unavailable.png");
for (const [k, id] of [["jambo", JAMBO], ["sys84", SYS84], ["agentkoin", AK], ["pga", PGA]]) {
  await go(`/discover/${id}`);
  texts[k] = await body();
}
await go(`/discover/${JAMBO}`);
await shot("12a-jambo-hiring-unavailable.png");

// S05 assistant before first message
await go("/hire");
texts.hireBefore = await body();
await shot("05-assistant-before-first-message.png");

// S06 blocked service (SYS84) via real assistant
await turn("I want a trade signal from SYS84 for ETH and I want it paid automatically.");
texts.sys84Turn = await body();
await shot("06-assistant-real-response-blocked-service.png");

// S07/S08 Agent402 task prep + manual payment review
await go("/hire");
await turn("I need to validate some JSON against a schema using Agent402");
await turn('{"a":1}');
await turn('{"type":"object","properties":{"a":{"type":"number"}}}', 26000);
texts.a402Prep = await body();
await shot("07-task-preparation.png");
const hasReview = await page.locator('[data-testid*="payment"], [data-testid*="review"]').count();
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await page.waitForTimeout(500);
await shot("08-manual-payment-review.png");
texts.manualReview = await body();
texts.reviewTestIds = JSON.stringify(await page.$$eval("[data-testid]", (e) => e.map((x) => x.getAttribute("data-testid"))));

// S09 autonomous preparation (QuickNode)
await go("/hire");
await turn("What's the latest block on Base Sepolia?");
texts.quicknodeTurn = await body();
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await shot("09-autonomous-payment-preparation.png");
texts.quicknodeIds = JSON.stringify(await page.$$eval("[data-testid]", (e) => e.map((x) => x.getAttribute("data-testid"))));

// S10 / S11 policies and how it works
await go("/payment-policies");
texts.policies = await body();
await shot("10-payment-policies.png");
await go("/how-it-works");
texts.how = await body();
await shot("11-how-it-works.png");

// S12 unavailable / error states
await go("/discover/does-not-exist");
texts.notFound = await body();
await shot("12b-not-found.png");
await go("/discover");
texts.discoverAlias = await body();

const title = await page.title();
const results = { capturedAtIso: new Date().toISOString(), base: BASE, title, popups, walletRequests, forbiddenByView: {}, checks, texts };
for (const [k, v] of Object.entries(texts)) results.forbiddenByView[k] = forbiddenHits(v);
writeFileSync(join(OUT, "d18-browser-qa.json"), JSON.stringify(results, null, 2));
await browser.close();
console.log(JSON.stringify({ title, popups, walletRequests, forbidden: Object.fromEntries(Object.entries(results.forbiddenByView).filter(([, v]) => v.length)) }, null, 2));
