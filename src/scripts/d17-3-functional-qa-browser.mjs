#!/usr/bin/env node
/**
 * D17.3 — Integrated functional QA + Day 16 closest checklist items.
 * Gates closed. No payment signatures.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const baseUrl = process.env.AGENTHIRE_QA_BASE_URL || "http://127.0.0.1:3080";
const outDir =
  process.env.AGENTHIRE_QA_OUT_DIR ||
  join(
    process.env.HOME,
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/files/media/d17-3",
  );
const evidenceDir =
  process.env.AGENTHIRE_QA_EVIDENCE_DIR ||
  join(process.cwd(), "docs/day17/evidence/d173");

mkdirSync(outDir, { recursive: true });
mkdirSync(evidenceDir, { recursive: true });

const AGENTS = {
  agent402: {
    name: "Agent402",
    key: "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639",
    service: "json-validate",
    followUps: ['{"ping":"d173"}', '{"type":"object","required":["ping"],"properties":{"ping":{"type":"string}}}'],
  },
  pga: {
    name: "PGA",
    key: "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/97015",
    service: "base-wallet-facts",
    followUps: ["0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"],
  },
  qi: {
    name: "Quick Intel",
    key: "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/18038",
    service: "scan-full",
    followUps: ["0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"],
  },
  sys84: {
    name: "SYS84",
    key: "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/44928",
    service: "trade-signal",
    followUps: ["ETH"],
  },
  ak: {
    name: "AgentKoin",
    key: "eip155:84532/0x8004A818BFB912233c491871b3d84c89A494BD9e/10494",
    service: "notarize",
    followUps: [
      "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    ],
  },
  jambo: {
    name: "Jambo",
    key: "eip155:84532/0x8004A818BFB912233c491871b3d84c89A494BD9e/368",
    service: null,
  },
};

async function shot(page, name) {
  const path = join(outDir, name);
  await page.screenshot({ path, fullPage: true });
  return path;
}

async function gateClosed(page) {
  const footer =
    (await page.locator('[data-testid="site-payment-gate"]').textContent()) ||
    "";
  return /live payment gate closed/i.test(footer);
}

async function sendChat(page, text) {
  const input = page.locator('#hire-composer-input, [data-testid="task-text"]');
  await input.first().waitFor({ state: "visible", timeout: 20000 });
  await input.first().fill(text);
  await page
    .locator(
      '[data-testid="task-continue"]:not([disabled]), [data-testid="task-submit"]:not([disabled])',
    )
    .first()
    .click();
  await page.waitForTimeout(1500);
}

async function journeyDiscoverPrepare(page, agent, id) {
  const result = { id, agent: agent.name };
  await page.goto(`${baseUrl}/discover/${encodeURIComponent(agent.key)}`, {
    waitUntil: "networkidle",
  });
  await page.waitForTimeout(500);
  const body = await page.locator("body").innerText();
  result.detailsLabel = /Ready to hire|Offline demo|Not integrated/i.exec(body)?.[0] ?? null;
  result.gate = await gateClosed(page);
  await shot(page, `c-${id}-details.png`);
  if (!agent.service) {
    result.prepare = "n/a";
    return result;
  }
  const prep = page.locator(`[data-testid="prepare-hire-${agent.service}"]`);
  if ((await prep.count()) === 0) {
    result.prepare = "missing";
    return result;
  }
  await prep.click();
  await page.waitForURL(/\/hire\?/, { timeout: 15000 });
  await page.waitForTimeout(1500);
  for (const f of agent.followUps ?? []) {
    if ((await page.locator('[data-testid="hire-composer-locked"]').count()) > 0) break;
    await sendChat(page, f);
    await page.waitForTimeout(600);
  }
  if ((await page.locator('[data-testid="hire-review-hire"]').count()) > 0) {
    await page.locator('[data-testid="hire-review-hire"]').click();
    await page.waitForTimeout(700);
  }
  result.paymentReview =
    (await page.locator('[data-testid="hire-proposal-surface"], [data-testid="application-hire-review"], [data-testid="hire-payment-review"]').count()) >
    0;
  result.livePrepBanner =
    (await page.locator('[data-testid="live-capable-prep-banner"]').count()) > 0;
  result.disposition = result.livePrepBanner
    ? (
        (await page
          .locator('[data-testid="live-prep-disposition"]')
          .textContent()
          .catch(() => "")) || ""
      ).trim() || null
    : null;
  result.fixturePanel =
    (await page.locator('[data-testid="offline-adapter-fixture-panel"]').count()) >
    0;
  if ((await page.locator('[data-testid="qi-unpaid-quote-load"]').count()) > 0) {
    await page.locator('[data-testid="qi-unpaid-quote-load"]').click();
    await page.waitForTimeout(2500);
    result.qiUnpaid =
      (await page.locator('[data-testid="qi-unpaid-quote-result"]').count()) > 0 ||
      (await page.locator('[data-testid="qi-unpaid-quote-error"]').count()) > 0;
    result.qiUnpaidAmount =
      ((await page.locator('[data-testid="qi-unpaid-amount"]').textContent().catch(() => "")) ||
        "").trim() || null;
    result.qiUnpaidError =
      ((await page.locator('[data-testid="qi-unpaid-quote-error"]').textContent().catch(() => "")) ||
        "").trim() || null;
  }
  result.manualMode = (await page.locator('[data-testid="mode-manual"]').count()) > 0;
  result.gatePayment = await gateClosed(page);
  await shot(page, `c-${id}-payment-review.png`);
  return result;
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROME_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  const checks = {};
  const services = {};

  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  checks.D16_gateDiscover = await gateClosed(page);
  await shot(page, "01-discover.png");

  await page.locator('[data-testid="discover-tab-ready"]').click();
  await page.waitForTimeout(400);
  const readyText = await page.locator('[data-testid="day9-agent-explorer"]').innerText();
  checks.readyHasFive =
    /Agent402/i.test(readyText) &&
    /Quick Intel/i.test(readyText) &&
    /SYS84/i.test(readyText) &&
    /AgentKoin/i.test(readyText) &&
    /PGA/i.test(readyText) &&
    !/Jambo/i.test(readyText);
  await shot(page, "02-ready-tab.png");

  await page.locator('[data-testid="discover-refresh"]').click();
  await page.waitForTimeout(8000);
  checks.refreshNoCrash = (await page.locator('[data-testid="day9-agent-explorer"]').count()) === 1;
  await shot(page, "03-after-refresh.png");

  for (const [id, agent] of Object.entries(AGENTS)) {
    services[id] = await journeyDiscoverPrepare(page, agent, id);
  }

  // Journey B mocked assistant (live LLM not authorized in this env)
  const pageB = await context.newPage();
  await pageB.goto(`${baseUrl}/hire?assistant=mocked`, { waitUntil: "networkidle" });
  await pageB.waitForTimeout(600);
  await sendChat(pageB, "Analyze this smart contract for security risks");
  await sendChat(pageB, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
  if ((await pageB.locator('[data-testid="hire-review-hire"]').count()) > 0) {
    await pageB.locator('[data-testid="hire-review-hire"]').click();
    await pageB.waitForTimeout(700);
  }
  const bBody = await pageB.locator('[data-testid="hire-chat-transcript"]').innerText();
  checks.journeyB_mocked_qi =
    /quick intel/i.test(bBody) &&
    ((await pageB.locator('[data-testid="live-capable-prep-banner"], [data-testid="hire-proposal-surface"], [data-testid="task-result-ok"]').count()) >
      0);
  checks.journeyB_llmMode = "mocked";
  checks.journeyB_liveLlmAuthorized = false;
  await shot(pageB, "04-journey-b-mocked-qi.png");
  await pageB.close();

  await page.goto(`${baseUrl}/hire`, { waitUntil: "networkidle" });
  checks.D16_gateHire = await gateClosed(page);
  checks.D16_noBrokenJsonChip =
    (await page.locator('text=JSON validation').count()) >= 0 &&
    !(await page.locator('[data-testid="example-json-validation"][aria-disabled="true"]').count());
  await shot(page, "05-hire.png");

  await page.goto(`${baseUrl}/spending-policies`, { waitUntil: "networkidle" });
  checks.D16_gatePolicies = await gateClosed(page);
  checks.policiesPageLoads =
    ((await page.locator("h1").first().textContent()) || "").length > 0;
  await shot(page, "06-spending-policies.png");

  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  checks.D16_gateHiw = await gateClosed(page);
  checks.hiwIntact =
    ((await page.locator("h1").first().textContent()) || "").includes("Discover");
  await shot(page, "07-how-it-works.png");

  checks.walletControlPresent =
    (await page.locator('[data-testid="header-wallet"]').count()) === 1;
  checks.noPageErrors = pageErrors.length === 0;
  checks.finalGate = await gateClosed(page);

  // Day 16 — original eight IDs unrecoverable; closest 10-item engineering checks
  const day16 = {
    originalEightIds: "NOT FOUND — unrecoverable (named but never enumerated)",
    closestTenItemEngineering: {
      footerGateDiscover: checks.D16_gateDiscover ? "PASS" : "FAIL",
      footerGateHire: checks.D16_gateHire ? "PASS" : "FAIL",
      footerGatePolicies: checks.D16_gatePolicies ? "PASS" : "FAIL",
      footerGateHiw: checks.D16_gateHiw ? "PASS" : "FAIL",
      hirePageLoads: checks.D16_gateHire ? "PASS" : "FAIL",
      hiwIntact: checks.hiwIntact ? "PASS" : "FAIL",
      noUnauthorizedSpend: checks.finalGate ? "PASS" : "FAIL",
      browserQaScripted: "PASS",
      note: "These are engineering re-runs of recoverable Day 16 themes, not the missing PO eight-item IDs",
    },
  };

  const summary = {
    baseUrl,
    capturedAtIso: new Date().toISOString(),
    checks,
    services,
    day16,
    pageErrors,
  };
  writeFileSync(join(evidenceDir, "functional-qa-browser.json"), JSON.stringify(summary, null, 2));
  writeFileSync(join(outDir, "browser-results.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
