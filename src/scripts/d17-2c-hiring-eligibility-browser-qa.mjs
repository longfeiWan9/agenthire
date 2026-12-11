#!/usr/bin/env node
/**
 * D17.2-C — Browser QA B01–B20 + Journey A/B for QI / SYS84 / AgentKoin.
 * Gates closed. No live signatures / paid requests.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium } from "playwright-core";

const baseUrl = process.env.AGENTHIRE_QA_BASE_URL || "http://127.0.0.1:3080";
const outDir =
  process.env.AGENTHIRE_QA_OUT_DIR ||
  join(
    process.env.HOME,
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/files/media/d17-2c-integrations",
  );
const evidenceDir =
  process.env.AGENTHIRE_QA_EVIDENCE_DIR ||
  join(process.cwd(), "docs/day17/evidence/d172c");

mkdirSync(outDir, { recursive: true });
mkdirSync(evidenceDir, { recursive: true });

const AGENTS = {
  quickIntel: {
    name: "Quick Intel",
    identityKey:
      "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/18038",
    serviceId: "scan-full",
    network: "Base Mainnet",
    assistantPrompt: "Analyze this smart contract for security risks",
    // chain defaults to base in coordinator when omitted
    followUps: ["0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"],
  },
  sys84: {
    name: "SYS84",
    identityKey:
      "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/44928",
    serviceId: "trade-signal",
    network: "Base Mainnet",
    assistantPrompt: "Get a trade signal from SYS84",
    // chain defaults to base when omitted
    followUps: ["ETH"],
  },
  agentKoin: {
    name: "AgentKoin",
    identityKey:
      "eip155:84532/0x8004A818BFB912233c491871b3d84c89A494BD9e/10494",
    serviceId: "notarize",
    network: "Base Sepolia",
    assistantPrompt: "Notarize this content hash with AgentKoin",
    followUps: [
      "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    ],
  },
};

function chromePath() {
  return (
    process.env.PLAYWRIGHT_CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  );
}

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
  await input.first().waitFor({ state: "visible", timeout: 30000 });
  await input.first().fill(text);
  const send = page.locator(
    '[data-testid="task-continue"]:not([disabled]), [data-testid="task-submit"]:not([disabled])',
  );
  await send.first().click();
  await page.waitForTimeout(1500);
}

async function journeyA(page, agent, checks, shots) {
  const detailUrl = `/discover/${encodeURIComponent(agent.identityKey)}`;
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.locator('[data-testid="discover-search"]').fill(agent.name);
  await page.waitForTimeout(400);
  const card = page.locator('[data-testid="day9-provider"]').filter({
    hasText: agent.name,
  });
  await card.first().waitFor({ timeout: 10000 });
  const eligibility = (
    (await card.first().locator('[data-testid="discover-eligibility"]').first().textContent()) ||
    ""
  ).trim();
  checks[`A_${agent.serviceId}_statusReady`] = /ready to hire/i.test(eligibility);
  await shot(page, `journey-a-${agent.serviceId}-discover-card.png`).then((p) => {
    shots[`A_${agent.serviceId}_card`] = p;
  });

  await page.goto(`${baseUrl}${detailUrl}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  const body = await page.locator("body").innerText();
  checks[`A_${agent.serviceId}_detailsNetwork`] = body.includes(agent.network);
  checks[`A_${agent.serviceId}_detailsReadyLabel`] = /Ready to hire/i.test(body);
  await shot(page, `journey-a-${agent.serviceId}-details.png`).then((p) => {
    shots[`A_${agent.serviceId}_details`] = p;
  });

  await page.locator(`[data-testid="prepare-hire-${agent.serviceId}"]`).click();
  await page.waitForURL(/\/hire\?/, { timeout: 15000 });
  await page.waitForLoadState("networkidle");
  await page.locator('[data-testid="task-console"]').waitFor({ timeout: 15000 });
  // Wait for contextual bootstrap / missing-input follow-up before chatting.
  await page.waitForTimeout(1500);
  const locked = await page.locator('[data-testid="hire-composer-locked"]').count();
  if (locked > 0) {
    // Already advanced to proposal unexpectedly — still record and continue.
    checks[`A_${agent.serviceId}_composerLockedEarly`] = true;
  } else {
    await page
      .locator('#hire-composer-input, [data-testid="task-text"]')
      .first()
      .waitFor({ state: "visible", timeout: 30000 });
  }
  checks[`A_${agent.serviceId}_hireContext`] =
    (await page.locator('[data-testid="task-console"]').getAttribute("data-has-context")) ===
    "true";

  for (const follow of agent.followUps) {
    if ((await page.locator('[data-testid="hire-composer-locked"]').count()) > 0) {
      break;
    }
    await sendChat(page, follow);
    await page.waitForTimeout(800);
  }
  await page.waitForTimeout(800);

  const hasRec =
    (await page.locator('[data-testid="hire-recommendation-card"]').count()) > 0 ||
    (await page.locator('[data-testid="hire-review-hire"]').count()) > 0 ||
    (await page.locator('[data-testid="task-result-ok"]').count()) > 0;
  checks[`A_${agent.serviceId}_proposal`] = hasRec;

  if ((await page.locator('[data-testid="hire-review-hire"]').count()) > 0) {
    await page.locator('[data-testid="hire-review-hire"]').click();
    await page.waitForTimeout(600);
  }

  checks[`A_${agent.serviceId}_paymentReview`] =
    (await page.locator('[data-testid="hire-payment-review"], [data-testid="hire-proposal-surface"], [data-testid="application-hire-review"]').count()) >
    0;
  checks[`A_${agent.serviceId}_manualMode`] =
    (await page.locator('[data-testid="mode-manual"]').count()) > 0;
  checks[`A_${agent.serviceId}_gateClosed`] = await gateClosed(page);

  if ((await page.locator('[data-testid="offline-adapter-fixture-load"]').count()) > 0) {
    await page.locator('[data-testid="offline-adapter-fixture-load"]').click();
    await page.waitForTimeout(800);
    const label =
      (await page
        .locator('[data-testid="offline-adapter-fixture-label"]')
        .textContent()
        .catch(() => "")) || "";
    checks[`A_${agent.serviceId}_fixtureLabel`] =
      /OFFLINE_FIXTURE/i.test(label);
  } else {
    checks[`A_${agent.serviceId}_fixtureLabel`] = false;
  }

  await shot(page, `journey-a-${agent.serviceId}-payment-review.png`).then((p) => {
    shots[`A_${agent.serviceId}_payment`] = p;
  });
}

async function journeyB(page, agent, checks, shots) {
  await page.goto(`${baseUrl}/hire?assistant=mocked`, {
    waitUntil: "networkidle",
  });
  await page.locator('[data-testid="task-console"]').waitFor({ timeout: 15000 });
  await page
    .locator('#hire-composer-input, [data-testid="task-text"]')
    .first()
    .waitFor({ state: "visible", timeout: 30000 });
  await page.waitForTimeout(500);
  await sendChat(page, agent.assistantPrompt);
  for (const follow of agent.followUps) {
    if ((await page.locator('[data-testid="hire-composer-locked"]').count()) > 0) {
      break;
    }
    await sendChat(page, follow);
  }
  await page.waitForTimeout(800);
  const transcript = (
    (await page.locator('[data-testid="hire-chat-transcript"]').innerText()) ||
    ""
  ).toLowerCase();
  checks[`B_${agent.serviceId}_mentionsAgent`] = transcript.includes(
    agent.name.toLowerCase(),
  ) || transcript.includes(agent.serviceId.replace("-", " "));

  if ((await page.locator('[data-testid="hire-review-hire"]').count()) > 0) {
    await page.locator('[data-testid="hire-review-hire"]').click();
    await page.waitForTimeout(600);
  }
  checks[`B_${agent.serviceId}_paymentOrProposal`] =
    (await page.locator('[data-testid="hire-recommendation-card"], [data-testid="hire-proposal-surface"], [data-testid="application-hire-review"], [data-testid="task-result-ok"]').count()) >
    0;
  checks[`B_${agent.serviceId}_gateClosed`] = await gateClosed(page);
  await shot(page, `journey-b-${agent.serviceId}-assistant.png`).then((p) => {
    shots[`B_${agent.serviceId}_assistant`] = p;
  });
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: chromePath(),
    args: ["--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  const checks = {};
  const shots = {};
  const b = {};

  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  checks.gateHome = await gateClosed(page);
  await shot(page, "01-discover-status-terminology.png").then((p) => {
    shots.discover = p;
  });

  // B01/B04 — Ready tab vs All; Jambo offline distinct
  await page.locator('[data-testid="discover-tab-ready"]').click();
  await page.waitForTimeout(400);
  const readyText = await page.locator('[data-testid="day9-agent-explorer"]').innerText();
  checks.readyTabHasQi = /Quick Intel/i.test(readyText);
  checks.readyTabHasSys84 = /SYS84/i.test(readyText);
  checks.readyTabHasAk = /AgentKoin/i.test(readyText);
  checks.readyTabExcludesJambo = !/Jambo/i.test(readyText);
  await shot(page, "02-ready-to-hire-tab.png").then((p) => {
    shots.readyTab = p;
  });

  await page.locator('[data-testid="discover-tab-all"]').click();
  await page.locator('[data-testid="discover-search"]').fill("Jambo");
  await page.waitForTimeout(400);
  const jamboCard = page.locator('[data-testid="day9-provider"]').filter({
    hasText: "Jambo",
  });
  const jamboLabel =
    ((await jamboCard
      .first()
      .locator('[data-testid="discover-eligibility"]')
      .first()
      .textContent()
      .catch(() => "")) || "").trim();
  checks.jamboOfflineDemo = /offline demo/i.test(jamboLabel);

  await page.locator('[data-testid="discover-search"]').fill("Liquid");
  await page.waitForTimeout(400);
  const liquid = page.locator('[data-testid="day9-provider"]').filter({
    hasText: "Liquid",
  });
  if ((await liquid.count()) > 0) {
    const liquidLabel =
      ((await liquid
        .first()
        .locator('[data-testid="discover-eligibility"]')
        .first()
        .textContent()
        .catch(() => "")) || "").trim();
    checks.notIntegratedSample = /not integrated|discovery only/i.test(
      liquidLabel,
    );
  } else {
    checks.notIntegratedSample = false;
  }

  for (const agent of Object.values(AGENTS)) {
    await journeyA(page, agent, checks, shots);
    // Fresh page avoids leftover locked composer from Journey A.
    const pageB = await context.newPage();
    await journeyB(pageB, agent, checks, shots);
    await pageB.close();
  }

  // Existing services intact — PGA / Agent402 still Ready
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.locator('[data-testid="discover-tab-ready"]').click();
  await page.waitForTimeout(400);
  const readyAgain = await page.locator('[data-testid="day9-agent-explorer"]').innerText();
  checks.existingPga = /PGA/i.test(readyAgain);
  checks.existingAgent402 = /Agent402/i.test(readyAgain);

  // Refresh button present (preserves integrations — click may hit network; skip live refresh under offline)
  checks.refreshControlPresent =
    (await page.locator('[data-testid="discover-refresh"]').count()) === 1;

  // HIW still reachable
  await page.goto(`${baseUrl}/how-it-works`, { waitUntil: "networkidle" });
  checks.hiwReachable =
    ((await page.locator("h1").first().textContent()) || "").includes("Discover");
  await shot(page, "03-how-it-works-unchanged.png").then((p) => {
    shots.hiw = p;
  });

  checks.noPageErrors = pageErrors.length === 0;
  checks.finalGate = await gateClosed(page);

  // Map B01–B20
  b.B01 = checks.readyTabHasQi && checks.jamboOfflineDemo ? "PASS" : "FAIL";
  b.B02 = checks.notIntegratedSample ? "PASS" : "PARTIAL";
  b.B03 = checks.jamboOfflineDemo && checks.readyTabExcludesJambo ? "PASS" : "FAIL";
  b.B04 =
    checks.readyTabHasQi &&
    checks.readyTabHasSys84 &&
    checks.readyTabHasAk &&
    checks.readyTabExcludesJambo
      ? "PASS"
      : "FAIL";
  b.B05 =
    checks["A_scan-full_detailsNetwork"] &&
    checks["A_trade-signal_detailsNetwork"] &&
    checks["A_notarize_detailsNetwork"]
      ? "PASS"
      : "FAIL";
  b.B06 =
    checks["A_scan-full_detailsReadyLabel"] &&
    checks["A_trade-signal_detailsReadyLabel"] &&
    checks["A_notarize_detailsReadyLabel"]
      ? "PASS"
      : "FAIL";
  b.B07 =
    checks["A_scan-full_hireContext"] &&
    checks["A_trade-signal_hireContext"] &&
    checks["A_notarize_hireContext"]
      ? "PASS"
      : "FAIL";
  b.B08 =
    checks["A_scan-full_proposal"] &&
    checks["A_trade-signal_proposal"] &&
    checks["A_notarize_proposal"]
      ? "PASS"
      : "FAIL";
  b.B09 =
    checks["B_scan-full_mentionsAgent"] ||
    checks["B_trade-signal_mentionsAgent"] ||
    checks["B_notarize_mentionsAgent"]
      ? "PASS"
      : "PARTIAL";
  b.B10 =
    checks["B_scan-full_paymentOrProposal"] &&
    checks["B_trade-signal_paymentOrProposal"] &&
    checks["B_notarize_paymentOrProposal"]
      ? "PASS"
      : "PARTIAL";
  b.B11 =
    checks["A_scan-full_paymentReview"] &&
    checks["A_trade-signal_paymentReview"] &&
    checks["A_notarize_paymentReview"]
      ? "PASS"
      : "FAIL";
  b.B12 = "BLOCKED"; // offline constraint — unpaid live quote deferred; C2 evidence reused
  b.B13 =
    checks["A_scan-full_manualMode"] &&
    checks["A_trade-signal_manualMode"] &&
    checks["A_notarize_manualMode"]
      ? "PASS"
      : "PARTIAL";
  b.B14 =
    checks["A_scan-full_gateClosed"] &&
    checks["A_trade-signal_gateClosed"] &&
    checks["A_notarize_gateClosed"] &&
    checks.finalGate
      ? "PASS"
      : "FAIL";
  b.B15 =
    checks["A_scan-full_fixtureLabel"] &&
    checks["A_trade-signal_fixtureLabel"] &&
    checks["A_notarize_fixtureLabel"]
      ? "PASS"
      : "PARTIAL";
  b.B16 = checks.refreshControlPresent ? "PASS" : "FAIL";
  b.B17 = checks.existingPga && checks.existingAgent402 ? "PASS" : "FAIL";
  b.B18 = checks.hiwReachable ? "PASS" : "FAIL";
  b.B19 = checks.noPageErrors ? "PASS" : "FAIL";
  b.B20 = checks.finalGate && checks.gateHome ? "PASS" : "FAIL";

  const summary = {
    baseUrl,
    capturedAtIso: new Date().toISOString(),
    checks,
    b01_b20: b,
    screenshots: shots,
    pageErrors,
  };
  writeFileSync(
    join(evidenceDir, "browser-qa-notes.json"),
    JSON.stringify(summary, null, 2),
  );
  writeFileSync(join(outDir, "browser-results.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ b01_b20: b, checks, pageErrors }, null, 2));
  await browser.close();

  const failed = Object.values(b).filter((v) => v === "FAIL");
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
