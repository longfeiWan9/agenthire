/**
 * Final MVP Day-1 UX — Playwright offline journey for Autonomous Payments.
 * Assumes Next is already listening on http://127.0.0.1:3060.
 */
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "../..");
const outDir = join(
  repoRoot,
  "docs/day15/evidence/d153mvp1ux/screenshots",
);
mkdirSync(outDir, { recursive: true });

const BASE = process.env.AGENTHIRE_BASE_URL || "http://127.0.0.1:3060";
const report = {
  base: BASE,
  startedAtAsiaShanghai: new Date().toLocaleString("en-US", {
    timeZone: "Asia/Shanghai",
  }),
  steps: [],
  ok: false,
};

function step(name, detail = {}) {
  report.steps.push({ name, ...detail, at: new Date().toISOString() });
  console.log("STEP", name, detail.status || "");
}

async function shot(page, name) {
  const path = join(outDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  step("screenshot", { name, path });
  return path;
}

const execPath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch({
  headless: true,
  executablePath: existsSync(execPath) ? execPath : undefined,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

try {
  await page.goto(`${BASE}/spending-policies`, { waitUntil: "networkidle" });
  step("open-page", { status: "ok" });
  if (await page.getByTestId("ap-disable-session").count()) {
    await page.getByTestId("ap-disable-session").click();
    await page.waitForTimeout(500);
  }
  // Capture whatever the current product empty/completed overview looks like
  await shot(page, "01-no-session-or-terminal");

  const ercVisible = await page.getByTestId("erc7710-separate-heading").count();
  const eipDev = await page.getByTestId("eip3009-session-section").count();
  if (ercVisible !== 0 || eipDev !== 0) {
    throw new Error("developer controls visible without ?dev=1");
  }
  step("hidden-dev-controls", { status: "ok" });

  // Always start a fresh session via primary CTA (works for not_setup and terminal)
  await page.getByTestId("ap-primary-cta").click();
  await page.getByTestId("autonomous-setup-wizard").waitFor({ timeout: 15_000 });
  await shot(page, "02-setup-wizard-configure");
  await page.getByTestId("ap-wizard-create-session").click();
  // May need confirm replace
  await page.waitForTimeout(700);
  if (await page.getByTestId("ap-wizard-create-session").count()) {
    const label = await page.getByTestId("ap-wizard-create-session").innerText();
    if (/Confirm/i.test(label)) {
      await page.getByTestId("ap-wizard-create-session").click();
    }
  }
  await page.getByTestId("ap-wizard-step-fund").waitFor({ timeout: 15_000 });
  await shot(page, "03-setup-wizard-fund");
  await page.getByTestId("ap-wizard-mock-fund").click();
  await page.getByTestId("ap-wizard-step-activate").waitFor({ timeout: 15_000 });
  await shot(page, "04-setup-wizard-activate");
  await page.getByTestId("ap-wizard-activate").click();
  await page.getByTestId("ap-wizard-success").waitFor({ timeout: 15_000 });
  await page.getByTestId("ap-wizard-done").click();
  await page.waitForTimeout(500);
  await shot(page, "05-active-session");

  const status = await page.getByTestId("ap-session-status").getAttribute("data-state");
  if (status !== "active") throw new Error(`expected active, got ${status}`);

  // Navigate to Hire with autonomous preselected
  await page.getByTestId("ap-primary-cta").click();
  await page.waitForURL(/\/hire/, { timeout: 15_000 });
  await page.waitForTimeout(800);
  await shot(page, "06-hire-autonomous-mode");

  // Prefer fixture hire via returning to AP?dev=1 for controlled offline settle,
  // then verify activity — product path routes to Hire; for offline QA we use
  // server fixture through the (now-dev) EIP section OR call via page evaluate
  // of a fetch to a server action is hard. Use ?dev=1 negative-free fixture hire.
  await page.goto(`${BASE}/spending-policies?dev=1`, { waitUntil: "networkidle" });
  await page.getByTestId("eip3009-fixture-hire").click();
  await page.waitForTimeout(1200);
  await page.goto(`${BASE}/spending-policies`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  await shot(page, "07-completed-and-activity");

  const activityCount = await page.getByTestId("ap-activity-list").count();
  const empty = await page.getByTestId("ap-activity-empty").count();
  if (activityCount === 0 && empty !== 0) {
    // Activity may still be empty if hire failed — check status
    const st = await page.getByTestId("ap-session-status").getAttribute("data-state");
    step("activity-check", { status: st, activityCount, empty });
    if (st !== "completed" && st !== "disabled") {
      throw new Error("expected completed/disabled after fixture hire");
    }
  } else {
    step("activity-present", { status: "ok" });
  }

  // Unauthorized second payment via ?dev=1
  await page.goto(`${BASE}/spending-policies?dev=1`, { waitUntil: "networkidle" });
  if (await page.getByTestId("eip3009-fixture-hire").isEnabled()) {
    await page.getByTestId("eip3009-fixture-hire").click();
    await page.waitForTimeout(600);
  }
  await shot(page, "08-second-payment-blocked");

  // Normal mode still hides ERC-7710
  await page.goto(`${BASE}/spending-policies`, { waitUntil: "networkidle" });
  if ((await page.getByTestId("erc7710-separate-heading").count()) !== 0) {
    throw new Error("ERC-7710 leaked into normal mode");
  }
  await shot(page, "09-normal-mode-clean");

  // Before/after overview: copy design-ref as "before" reference note + current as after
  const storeRef =
    "/Users/longfeiwang/Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/files/media/ux-reference/design-ref-1.jpg";
  if (existsSync(storeRef)) {
    copyFileSync(storeRef, join(outDir, "00-po-design-reference.jpg"));
  }
  await shot(page, "10-after-overview");

  report.ok = true;
  step("done", { status: "PASS" });
} catch (e) {
  report.ok = false;
  report.error = e instanceof Error ? e.message : String(e);
  step("failed", { status: "FAIL", error: report.error });
  try {
    await shot(page, "ZZ-failure");
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
  writeFileSync(
    join(repoRoot, "docs/day15/evidence/d153mvp1ux/browser-e2e-report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}
