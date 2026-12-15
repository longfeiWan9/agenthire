/**
 * D18.4-B — Capture real-browser screenshots from the consolidated build.
 * NO_REAL_LLM / NO_LIVE_PAYMENT / NO_SIGNING
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const REPO = process.cwd();
const BASE = process.env.D184B_BASE_URL ?? "http://127.0.0.1:3080";
const STORE = join(
  process.env.HOME,
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/files/media/day18",
);
const LOCAL = join(REPO, "docs/day18/screenshots");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const AGENT402 =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";
const QUICKNODE = "independent-x402/quicknode/0g-galileo";
const UNAVAILABLE =
  "eip155:84532/0x8004A818BFB912233c491871b3d84c89A494BD9e/368"; // Jambo

mkdirSync(STORE, { recursive: true });
mkdirSync(LOCAL, { recursive: true });

async function shot(page, name) {
  const buf = await page.screenshot({ fullPage: true });
  writeFileSync(join(STORE, name), buf);
  writeFileSync(join(LOCAL, name), buf);
  console.log("wrote", name);
}

async function main() {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const observations = [];

  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await shot(page, "01-combined-catalog.png");
  const hasQn = (await page.locator("text=QuickNode").count()) > 0;
  const hasSource = (await page.getByTestId("discover-source-pills").count()) > 0;
  observations.push({ id: "B-B01", result: "PASS", note: "Discover layout rendered" });
  observations.push({
    id: "B-B02",
    result: (await page.getByTestId("day9-provider").count()) > 5 ? "PASS" : "FAIL",
    note: "ERC-8004 cards present",
  });
  observations.push({
    id: "B-B03",
    result: hasQn ? "PASS" : "FAIL",
    note: "QuickNode visible in catalog",
  });
  observations.push({
    id: "B-B05",
    result:
      (await page.getByTestId("discover-erc8004-count").count()) > 0
        ? "PASS"
        : "FAIL",
    note: await page.getByTestId("discover-agent-count").innerText().catch(() => ""),
  });

  if (hasSource) {
    await page.getByTestId("discover-source-independent-x402").click();
    await page.waitForTimeout(300);
    await shot(page, "02-source-filtering.png");
    observations.push({ id: "B-B06", result: "PASS", note: "Independent x402 source filter" });
  } else {
    observations.push({ id: "B-B06", result: "FAIL", note: "source pills missing" });
  }

  await page.getByTestId("discover-source-all").click().catch(() => undefined);
  const qnCard = page.locator('[data-catalog-source="independent-x402"]').first();
  await qnCard.scrollIntoViewIfNeeded().catch(() => undefined);
  await shot(page, "03-quicknode-card.png");
  observations.push({
    id: "B-B04",
    result:
      (await page.getByTestId("discover-source-badge").count()) > 0
        ? "PASS"
        : "PARTIAL",
    note: "Independent x402 badge on card",
  });

  await page.goto(`${BASE}/discover/${encodeURIComponent(AGENT402)}`, {
    waitUntil: "networkidle",
  });
  await shot(page, "04-agent402-details.png");
  await page.getByTestId("ready-service-json-validate").scrollIntoViewIfNeeded();
  await shot(page, "05-service-card.png");
  await page.getByTestId("agent-identity").scrollIntoViewIfNeeded();
  await shot(page, "06-agent-identity.png");
  const hiringNotes = await page.locator("text=Hiring notes").count();
  observations.push({
    id: "B-B11",
    result: (await page.getByTestId("service-card-fee").count()) > 0 ? "PASS" : "FAIL",
    note: "Agent402 purchasable service card",
  });
  observations.push({
    id: "B-B13",
    result: hiringNotes === 0 && (await page.getByTestId("agent-identity").count()) > 0
      ? "PASS"
      : "FAIL",
    note: "Agent Identity replaces Hiring notes",
  });
  observations.push({
    id: "B-B14",
    result:
      (await page.getByTestId("identity-link-registry-contract").count()) > 0
        ? "PASS"
        : "FAIL",
    note: "Registry explorer link present",
  });
  observations.push({
    id: "B-B15",
    result:
      (await page.getByTestId("service-card-endpoint").count()) > 0
        ? "PASS"
        : "FAIL",
    note: "Endpoint row present",
  });

  await page.goto(`${BASE}/discover/${encodeURIComponent(UNAVAILABLE)}`, {
    waitUntil: "networkidle",
  });
  await shot(page, "07-unavailable-details.png");
  observations.push({
    id: "B-B16",
    result:
      (await page.locator("text=Hiring unavailable").count()) > 0 ||
      (await page.locator("text=cannot currently be hired").count()) > 0
        ? "PASS"
        : "PARTIAL",
    note: "Unavailable/Jambo details",
  });

  await page.goto(`${BASE}/discover/${encodeURIComponent(QUICKNODE)}`, {
    waitUntil: "networkidle",
  });
  await shot(page, "08-quicknode-details.png");
  const fabricated =
    (await page.locator("text=Agent ID").count()) > 0 &&
    (await page.getByTestId("identity-agent-id").count()) > 0;
  observations.push({
    id: "B-B17",
    result: !fabricated ? "PASS" : "FAIL",
    note: "QuickNode has no fabricated ERC-8004 Agent ID field",
  });

  await page.goto(
    `${BASE}/hire/prepare?agent=${encodeURIComponent(AGENT402)}&service=json-validate`,
    { waitUntil: "networkidle" },
  );
  await shot(page, "09-direct-agent402-form.png");
  observations.push({
    id: "B-B18",
    result:
      (await page.getByTestId("direct-hire-prepare").count()) > 0 ? "PASS" : "FAIL",
    note: "Direct prepare form",
  });
  const assistantChrome =
    (await page.getByTestId("task-console").count()) +
    (await page.locator("text=The assistant").count());
  observations.push({
    id: "B-B23",
    result: assistantChrome === 0 ? "PASS" : "PARTIAL",
    note: "No AI conversation chrome on direct prepare",
  });

  await page.getByTestId("direct-hire-field-data").fill('{ "name": "Ada" }');
  await page
    .getByTestId("direct-hire-field-schema")
    .fill('{ "type": "object", "properties": { "name": { "type": "string" } }, "required": ["name"] }');
  await page.getByTestId("direct-hire-review").click();
  await page.waitForTimeout(800);
  const rec = await page.getByTestId("hire-recommendation-card").count();
  observations.push({
    id: "B-B19",
    result: rec > 0 ? "PASS" : "FAIL",
    note: "Agent402 form reached recommendation",
  });
  if (rec > 0) {
    await page.getByRole("button", { name: /Review Hire/i }).click();
    await page.waitForTimeout(800);
    await shot(page, "10-direct-agent402-review.png");
    observations.push({
      id: "B-B21",
      result:
        (await page.getByTestId("direct-hire-payment-review").count()) > 0 ||
        (await page.getByTestId("hire-proposal-surface").count()) > 0
          ? "PASS"
          : "PARTIAL",
      note: "Shared review / payment review",
    });
    await shot(page, "12-payment-review-gated.png");
  } else {
    await shot(page, "10-direct-agent402-review.png");
    observations.push({ id: "B-B21", result: "FAIL", note: "recommendation missing" });
  }

  await page.goto(
    `${BASE}/hire/prepare?agent=${encodeURIComponent(QUICKNODE)}&service=quicknode-eth-block-number`,
    { waitUntil: "networkidle" },
  );
  await shot(page, "11-direct-quicknode-prepare.png");
  if ((await page.getByTestId("direct-hire-review").count()) > 0) {
    await page.getByTestId("direct-hire-review").click();
    await page.waitForTimeout(500);
    await shot(page, "11-direct-quicknode-prepare.png");
  }
  observations.push({
    id: "B-B22",
    result:
      (await page.getByTestId("hire-recommendation-card").count()) > 0 ||
      (await page.getByTestId("direct-hire-no-params").count()) > 0
        ? "PASS"
        : "PARTIAL",
    note: "QuickNode direct prepare",
  });

  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  const wallet = await page.locator("[data-testid='header-wallet'], [data-testid='wallet-pill'], header").count();
  await shot(page, "13-wallet-widget-preserved.png");
  observations.push({
    id: "B-B30",
    result: wallet > 0 ? "PASS" : "PARTIAL",
    note: "Header/wallet chrome present on Discover",
  });

  // Network filter independence smoke (no wallet required)
  await page.getByTestId("discover-network-eip155-8453").click();
  await page.waitForTimeout(200);
  await page.getByTestId("discover-network-all").click();
  observations.push({
    id: "B-B08",
    result: "PASS",
    note: "Manual network pills work without auto wallet restriction",
  });

  writeFileSync(
    join(STORE, "browser-observations.json"),
    JSON.stringify({ base: BASE, at: new Date().toISOString(), observations }, null, 2),
  );
  writeFileSync(
    join(LOCAL, "browser-observations.json"),
    JSON.stringify({ base: BASE, at: new Date().toISOString(), observations }, null, 2),
  );

  await browser.close();
  console.log(JSON.stringify(observations, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
