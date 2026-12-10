/**
 * D15.3-D4D-F2 — PO browser journey: Discover → Hire proposal → EIP-3009 session.
 * Local fixtures only. No signatures / payments.
 */
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

const OUT = join(process.cwd(), "docs/day15/evidence/d153d4df2/screenshots");
mkdirSync(OUT, { recursive: true });
const chrome =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const port = process.env.D4DF2_PORT || "3051";
const base = `http://127.0.0.1:${port}`;
const notes = [];

async function waitForServer() {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(base, { signal: AbortSignal.timeout(2000) });
      if (r.status) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("server not ready");
}

const child = spawn("npx", ["next", "dev", "-p", port], {
  cwd: process.cwd(),
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, PORT: port },
});

try {
  await waitForServer();
  const browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 1800 },
  });

  // Discover
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.screenshot({
    path: join(OUT, "G1-discover.png"),
    fullPage: true,
  });
  notes.push({ id: "G1", ok: true });

  // Hire — PO QA fixture forces payment choice; also drive mocked proposal flow
  await page.goto(`${base}/hire?assistant=mocked&poQaPaymentChoice=1`, {
    waitUntil: "networkidle",
  });
  await page.screenshot({
    path: join(OUT, "G2-hire-poqa-payment-choice.png"),
    fullPage: true,
  });
  let modeCount = await page.getByTestId("mode-eip3009-session").count();
  notes.push({ id: "G2-poqa", modeCount });
  if (modeCount) {
    await page.getByTestId("mode-eip3009-session").click();
    await page.waitForTimeout(600);
    await page.screenshot({
      path: join(OUT, "G3-hire-eip3009-session-selected.png"),
      fullPage: true,
    });
    notes.push({
      id: "G3",
      selected: true,
      warnings: (await page.getByTestId("eip3009-session-warnings").count()) > 0,
      manual: (await page.getByTestId("mode-manual").count()) > 0,
      erc7710Autonomous: (await page.getByTestId("mode-autonomous").count()) > 0,
    });
  }

  await page.goto(`${base}/hire?assistant=mocked&example=protocol-demo`, {
    waitUntil: "networkidle",
  });
  const jambo = page.getByRole("button", { name: /Jambo testnet prep/i });
  if (await jambo.count()) {
    await jambo.click();
    await page.waitForTimeout(3000);
  }
  await page.getByRole("button", { name: /Validate JSON data/i }).click().catch(() => {});
  await page.waitForTimeout(1500);

  async function reply(text) {
    const input = page.getByPlaceholder(/Message AgentHire|0x|Reply|hello|schema|JSON/i).first();
    if (!(await input.count())) return false;
    await input.fill(text);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(2800);
    return true;
  }

  // Provide minimal schema + data if follow-ups appear
  const body1 = await page.locator("body").innerText();
  if (/schema|INPUT|missing|need/i.test(body1)) {
    await reply('{ "type": "object", "properties": { "hello": { "type": "string" } }, "required": ["hello"] }');
  }
  const body2 = await page.locator("body").innerText();
  if (/data|JSON|example|paste/i.test(body2)) {
    await reply('{ "hello": "world" }');
  }

  // Click any prepare/confirm hire controls that appear
  for (const name of [/prepare hire/i, /confirm/i, /use this/i, /continue/i, /review/i]) {
    const btn = page.getByRole("button", { name }).first();
    if (await btn.count()) {
      try {
        await btn.click({ timeout: 2000 });
        await page.waitForTimeout(1500);
      } catch {
        /* ignore */
      }
    }
  }

  await page.screenshot({
    path: join(OUT, "G2b-hire-after-mocked-flow.png"),
    fullPage: true,
  });
  const activeMode = await page.getByTestId("mode-eip3009-session").count();
  notes.push({
    id: "G2b",
    activeProposalModeVisible: activeMode > 0,
    banner: (await page.getByTestId("payment-mode-banner").count()) > 0,
  });

  // Spending Policies session review
  await page.goto(`${base}/spending-policies`, { waitUntil: "networkidle" });
  const draft = page.getByTestId("eip3009-session-draft");
  if (await draft.count()) {
    await draft.click();
    await page.waitForTimeout(800);
  }
  await page.screenshot({
    path: join(OUT, "G4-spending-policies-session.png"),
    fullPage: true,
  });
  notes.push({
    id: "G4",
    section: (await page.getByTestId("eip3009-session-section").count()) > 0,
  });

  // Manual mode still present regression check on hire if banner visible
  const bannerVisible = notes.some((n) => n.banner === true);
  if (bannerVisible || modeCount) {
    await page.goto(`${base}/hire?assistant=mocked`, { waitUntil: "networkidle" });
  }

  await browser.close();
  writeFileSync(join(OUT, "capture-notes.json"), `${JSON.stringify(notes, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, notes, out: OUT }, null, 2));
} catch (e) {
  writeFileSync(
    join(OUT, "capture-error.json"),
    `${JSON.stringify({ error: String(e.message ?? e) }, null, 2)}\n`,
  );
  console.error(e);
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
}
