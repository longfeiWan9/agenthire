#!/usr/bin/env node
/**
 * D18 — browser verification + screenshots against a production build.
 * Second pass: no LLM calls (assistant inactive); uses the context-selected hire flow. No wallet connection, no signing,
 * no payment. Writes docs/day18/evidence/d18-browser-qa-pass2.json and screenshots.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.AGENTHIRE_BASE || "http://127.0.0.1:3080";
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


await go("/");
texts.discover = await body();
await shot("01-discover-agents.png");
await page.getByRole("button", { name: /Ready to hire/ }).first().click().catch(() => {});
await page.waitForTimeout(800);
texts.ready = await body();
await shot("02-ready-to-hire.png");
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

async function guidedStart() {
  await go(`/hire?agent=${A402}&service=json-validate`);
  texts.guidedStart = await body();
  await shot("05b-context-selected-hire-start.png");
}
await guidedStart();


await go("/hire");
texts.hireBefore = await body();
await shot("05-assistant-before-first-message.png");
await turn("I need to validate some JSON", 5000);
texts.assistantInactive = await body();
await shot("12c-assistant-unavailable.png");

for (const [k, id, svc] of [["qiCtx", QI, null], ["sys84Ctx", SYS84, null], ["agentkoinCtx", AK, null], ["jamboCtx", JAMBO, null]]) {
  await go(`/hire?agent=${id}`);
  texts[k] = await body();
}
await shot("12d-context-hire-unavailable-service.png");

await go("/payment-policies");
texts.policies = await body();
await shot("10-payment-policies.png");
for (const u of ["/hire?payment=autonomous&resume=1", "/payment-policies?setup=1"]) {
  await go(u);
  texts["auto:" + u] = await body();
}
await shot("09-autonomous-payment-preparation.png");
await go("/how-it-works");
texts.how = await body();
await shot("11-how-it-works.png");
await go("/discover");
texts.discoverAlias = (page.url());
await go("/discover/does-not-exist");
texts.notFound = await body();
await shot("12b-not-found.png");
await go("/");
texts.discoverFinal = await body();

const title = await page.title();
const results = { capturedAtIso: new Date().toISOString(), base: BASE, title, popups, walletRequests, forbiddenByView: {}, checks, texts };
for (const [k, v] of Object.entries(texts)) results.forbiddenByView[k] = forbiddenHits(v);
writeFileSync(join(OUT, "d18-browser-qa-pass2.json"), JSON.stringify(results, null, 2));
await browser.close();
console.log(JSON.stringify({ title, popups, walletRequests, forbidden: Object.fromEntries(Object.entries(results.forbiddenByView).filter(([, v]) => v.length)) }, null, 2));
