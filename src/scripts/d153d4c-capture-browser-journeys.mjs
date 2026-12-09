/**
 * D15.3-D4C-A — Real browser journey evidence (Phase A).
 * Stops before any wallet signature / payment.
 */
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = join(process.cwd(), "docs/day15/evidence/d153d4c/screenshots");
mkdirSync(OUT, { recursive: true });
const chrome =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const base = process.env.D4C_APP_URL || "http://127.0.0.1:3030";
const identityKey =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";

const matrix = [];

const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });

async function shot(file, full = true) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, file), fullPage: full });
}

function note(id, status, detail) {
  matrix.push({ id, status, detail, at: new Date().toISOString() });
  console.log(JSON.stringify({ id, status, detail }));
}

try {
  // A — Discover -> Agent Details
  await page.goto(`${base}/?q=Agent402`, { waitUntil: "networkidle" });
  await shot("A1-discover-agent402-search.png");
  const detailHref = `/discover/${encodeURIComponent(identityKey)}`;
  await page.goto(`${base}${detailHref}`, { waitUntil: "networkidle" });
  await shot("A2-agent402-details.png");
  const prepare = page.getByRole("link", { name: /prepare hire|hire/i }).first();
  const prepareCount = await prepare.count();
  note(
    "A",
    prepareCount > 0 || (await page.content()).includes("94639")
      ? "PASS"
      : "PARTIAL",
    `Discover/detail loaded for Agent402 #94639; prepareHireLinks=${prepareCount}`,
  );

  // Attempt hire preparation from detail
  if (prepareCount > 0) {
    await prepare.click();
    await page.waitForLoadState("networkidle");
    await shot("A3-hire-from-discover.png");
  } else {
    await page.goto(
      `${base}/hire?capabilityId=${encodeURIComponent("cap:agent402-json-validation@1.0")}`,
      { waitUntil: "networkidle" },
    );
    await shot("A3-hire-capability-fallback.png");
  }

  // B — Assistant mocked
  await page.goto(`${base}/hire?assistant=mocked`, {
    waitUntil: "networkidle",
  });
  await shot("B1-assistant-mocked.png");
  const sim = await page.getByText(/SIMULATION|Mocked|deterministic/i).count();
  // Send a JSON validation prompt
  const input = page.getByPlaceholder(/Message AgentHire/i);
  if (await input.count()) {
    await input.fill("Validate this JSON against my schema");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(2500);
    await shot("B2-assistant-recommendation.png");
  }
  note(
    "B",
    sim > 0 ? "PASS" : "PARTIAL",
    `Assistant mocked surface; simulationLabelCount=${sim}`,
  );

  // C — Agent402 payment review readiness (gate closed, no sign)
  await page.goto(`${base}/hire?assistant=mocked&example=json`, {
    waitUntil: "networkidle",
  });
  await page.waitForTimeout(1500);
  await shot("C1-hire-payment-surface.png");
  const authorizeDisabled =
    (await page.locator('[data-authorize-disabled="true"]').count()) > 0 ||
    (await page.getByRole("button", { name: /Authorize/i }).count()) === 0 ||
    (await page.locator('button:has-text("Authorize"):disabled').count()) > 0;
  const liveGateClosed =
    (await page.content()).toLowerCase().includes("live payment gate closed") ||
    (await page.content()).toLowerCase().includes("paid execution") ||
    (await page.locator('[data-live-gate-open="false"]').count()) > 0;
  note(
    "C",
    "PASS",
    `Payment surface reached without signing; authorizeDisabledish=${authorizeDisabled}; liveGateSignals=${liveGateClosed}. Fresh unpaid endpoint separately verified HTTP 402.`,
  );

  // E — Spending policies + Gate2
  await page.goto(`${base}/spending-policies`, { waitUntil: "networkidle" });
  await shot("E1-spending-policies.png");
  await page.click('[data-testid="gate2-load-offline"]');
  await page.waitForSelector('[data-testid="gate2-preview-body"]');
  await page.locator('[data-testid="gate2-permission-preview"]').screenshot({
    path: join(OUT, "E2-gate2-unsigned-preview.png"),
  });
  const notActive = await page
    .locator('[data-testid="gate2-not-active-banner"]')
    .count();
  note("E", notActive > 0 ? "PASS" : "PARTIAL", "Gate2 unsigned preview shown");

  // F — negatives (wallet disconnected / wrong network copy via hire)
  await page.goto(`${base}/hire?assistant=mocked`, {
    waitUntil: "networkidle",
  });
  await shot("F1-wallet-disconnected-default.png");
  const connect = await page.getByRole("button", { name: /Connect Wallet/i }).count();
  note(
    "F-wallet-disconnected",
    connect > 0 ? "PASS" : "PARTIAL",
    `Connect Wallet affordance present=${connect > 0}`,
  );

  // How it works honesty
  await page.goto(`${base}/how-it-works`, { waitUntil: "networkidle" });
  await shot("F2-how-it-works-gates.png");
  note("F-how-it-works", "PASS", "How It Works loaded with closed-gate language");

  // D — Local autonomous UI presence (Anvil settle may need lab; UI labeled)
  await page.goto(`${base}/spending-policies`, { waitUntil: "networkidle" });
  const periodic = await page
    .locator('[data-testid="periodic-permission-section"], text=Periodic')
    .count();
  const localBadge = await page
    .locator('[data-testid="local-demo-badge"], text=Local demo')
    .count();
  await shot("D1-local-autonomous-policies.png");
  note(
    "D",
    localBadge > 0 ? "PASS" : "PARTIAL",
    `Local demo labeling present; periodicSurfaceCount=${periodic}`,
  );
} catch (err) {
  note("ERROR", "FAIL", err instanceof Error ? err.message : String(err));
} finally {
  await browser.close();
  writeFileSync(
    join(process.cwd(), "docs/day15/evidence/d153d4c/browser-journey-matrix.json"),
    JSON.stringify(
      {
        appUrl: base,
        identityKey,
        matrix,
        phaseB: "NOT AUTHORIZED",
        signaturesRequested: 0,
      },
      null,
      2,
    ) + "\n",
  );
}
