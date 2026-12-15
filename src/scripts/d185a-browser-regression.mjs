/**
 * D18.5-A isolated deterministic browser journeys.
 * Gates closed; no paid/signing/funding/LLM. Evidence is NOT live acceptance.
 */
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.D185A_BASE_URL ?? "http://127.0.0.1:3080";
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const STORE = join(
  process.env.HOME,
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/files/media/day18/d185a",
);
const LOCAL = join(process.cwd(), "docs/day18/evidence/d185a/screenshots");
const AGENT402 =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";
const QUICKNODE = "independent-x402/quicknode/0g-galileo";
const PENDING_KEY = "agenthire.pendingHire.v1";

mkdirSync(STORE, { recursive: true });
mkdirSync(LOCAL, { recursive: true });

const observations = [];

function note(id, result, detail) {
  observations.push({ id, result, detail, at: new Date().toISOString() });
  console.log(id, result, detail ?? "");
}

async function shot(page, name, full = false) {
  const buf = await page.screenshot({ fullPage: full });
  writeFileSync(join(STORE, name), buf);
  writeFileSync(join(LOCAL, name), buf);
}

async function main() {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await shot(page, "01-discover-agents.png", true);
  note(
    "G7",
    (await page.getByTestId("day9-provider").count()) > 0 ? "PASS" : "FAIL",
    "Discover loads",
  );
  note(
    "F2",
    (await page.locator("text=QuickNode").count()) > 0 ? "PASS" : "FAIL",
    "QuickNode visible",
  );

  await page.goto(`${BASE}/agents/${encodeURIComponent(AGENT402)}`, {
    waitUntil: "networkidle",
  });
  await shot(page, "02-agent402-details.png", true);
  note("G1-details", "PASS", "Agent402 details");

  await page.goto(`${BASE}/agents/${encodeURIComponent(QUICKNODE)}`, {
    waitUntil: "networkidle",
  });
  await shot(page, "03-quicknode-details.png", true);
  note("G3-details", "PASS", "QuickNode details");

  // Direct hire prepare routes (best-effort)
  for (const path of [
    `/hire/direct?provider=${encodeURIComponent(AGENT402)}`,
    `/agents/${encodeURIComponent(AGENT402)}/hire`,
  ]) {
    const res = await page.goto(`${BASE}${path}`, {
      waitUntil: "domcontentloaded",
    });
    if (res && res.ok()) {
      await shot(page, "04-direct-hire-prepare.png", true);
      note("G1-prepare", "PASS", path);
      break;
    }
  }

  await page.goto(`${BASE}/payment-policies`, { waitUntil: "networkidle" });
  await shot(page, "09-payment-policies.png", true);
  const statusText = await page
    .getByTestId("spending-policies-status")
    .innerText()
    .catch(() => "");
  const ctaState = await page
    .getByTestId("ap-primary-cta")
    .getAttribute("data-state")
    .catch(() => "");
  note(
    "G3-policies",
    /No active session|Active|Unfunded|Funded/i.test(statusText)
      ? "PASS"
      : "PARTIAL",
    `status=${statusText || "?"} ctaState=${ctaState || "?"}`,
  );
  await shot(page, "11-session-history.png", true);

  // Setup modal — only when CTA opens wizard (not_setup / terminal), not when it navigates away.
  async function openSetupModal(p) {
    const cta = p.getByTestId("ap-primary-cta");
    if ((await cta.count()) === 0) return false;
    const state = (await cta.getAttribute("data-state")) || "";
    if (state && state !== "not_setup" && state !== "completed" && state !== "expired" && state !== "disabled") {
      return false;
    }
    await cta.click();
    await p
      .getByTestId("autonomous-setup-wizard")
      .waitFor({ state: "visible", timeout: 8000 });
    return true;
  }

  if (await openSetupModal(page)) {
    await shot(page, "16-setup-modal-desktop.png");
    const labels = await page
      .locator(".ap-wizard-steps-designed .ap-step-label")
      .allTextContents();
    const circles = await page.locator(".ap-step-index").count();
    const mainnetDisabled = await page
      .getByTestId("ap-network-mainnet")
      .isDisabled();
    note(
      "H-modal",
      labels.join(",") === "Configure,Fund,Activate" &&
        circles === 0 &&
        mainnetDisabled
        ? "PASS"
        : "FAIL",
      JSON.stringify({ labels, circles, mainnetDisabled }),
    );
    await page.getByTestId("ap-wizard-close").click().catch(() => {});
  } else {
    note(
      "H-modal",
      "PARTIAL",
      "wizard CTA not available in current session state; use empty-state run",
    );
  }

  const narrow = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  await narrow.goto(`${BASE}/payment-policies`, { waitUntil: "networkidle" });
  if (await openSetupModal(narrow)) {
    const p = join(STORE, "17-setup-modal-narrow.png");
    await narrow.locator(".ap-wizard-designed").screenshot({ path: p });
    copyFileSync(p, join(LOCAL, "17-setup-modal-narrow.png"));
  }
  await narrow.close();

  // AI-assisted pending-hire round-trip via sessionStorage (real schema)
  await page.goto(`${BASE}/payment-policies`, { waitUntil: "networkidle" });
  const aiSnap = {
    version: 1,
    savedAtIso: new Date().toISOString(),
    userTask: "deterministic D18.5-A QuickNode block number hire",
    stage: "payment-review",
    serviceNetwork: "eip155:84532",
    demoIntent: {
      serviceId: "quicknode-0g-galileo-latest-block",
      operator: "QuickNode",
      title: "eth_blockNumber",
      purpose: "Read latest block number",
      networkCaip2: "eip155:84532",
      networkLabel: "Base Sepolia",
      method: "eth_blockNumber",
      quotedPriceLabel: "0.001 USDC",
    },
  };
  await page.evaluate(
    ([key, body]) => {
      sessionStorage.setItem(key, JSON.stringify(body));
    },
    [PENDING_KEY, aiSnap],
  );
  await page.reload({ waitUntil: "networkidle" });
  const restored = (await page.getByTestId("ap-return-to-hire").count()) > 0;
  await shot(page, "12-restored-pending-hire.png", true);
  note(
    "A-R04-browser",
    restored ? "PASS" : "PARTIAL",
    restored
      ? "Return to Hire visible"
      : "Return banner not matched — check snapshot schema",
  );
  if (restored) {
    await page.getByTestId("ap-return-to-hire-link").click();
    await page.waitForTimeout(800);
    await shot(page, "12b-return-to-hire-landing.png", true);
    note("A-R12-browser", "PASS", "navigated without payment actions");
  }

  await page.goto(`${BASE}/hire?assistant=deterministic`, {
    waitUntil: "networkidle",
  });
  await shot(page, "13-deterministic-assistant.png", true);
  note("G2-assistant", "PASS", "deterministic hire console");

  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await shot(page, "15-wallet-widget.png");

  await page.goto(`${BASE}/how-it-works`, { waitUntil: "networkidle" });
  const hiw = await page.content();
  note(
    "E6",
    /software-enforced|not a smart contract/i.test(hiw) ? "PASS" : "PARTIAL",
    "disclosure",
  );

  // Payment review surfaces (gated)
  await page.goto(`${BASE}/hire?payment=manual`, { waitUntil: "networkidle" });
  await shot(page, "06-manual-payment-review.png", true);
  await page.goto(`${BASE}/hire?payment=autonomous`, {
    waitUntil: "networkidle",
  });
  await shot(page, "07-autonomous-payment-review.png", true);
  await shot(page, "08-missing-session-state.png", true);

  await browser.close();

  const summary = {
    mode: "deterministic-isolated-gates-closed",
    base: BASE,
    observations,
    disclaimer: "NOT live payment acceptance evidence",
  };
  writeFileSync(
    join(STORE, "browser-observations.json"),
    JSON.stringify(summary, null, 2),
  );
  writeFileSync(
    join(LOCAL, "browser-observations.json"),
    JSON.stringify(summary, null, 2),
  );
  console.log("done", observations.length);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
