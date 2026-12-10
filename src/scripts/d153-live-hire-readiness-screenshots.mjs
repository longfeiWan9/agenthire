/**
 * Live paid-hire readiness screenshots only (no paid x402, no signing).
 * Targets Phase B runtime on :3080.
 */
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";

const chrome =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const base = process.env.AGENTHIRE_BASE_URL || "http://127.0.0.1:3080";
const outDir = join(
  process.cwd(),
  "docs/day15/evidence/d153-live-paid-hire-readiness/screenshots",
);
const artDir =
  process.env.LIVE_HIRE_MEDIA_DIR ||
  join(
    process.env.HOME,
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/files/media/live-hire",
  );
mkdirSync(outDir, { recursive: true });
mkdirSync(artDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
const notes = {
  base,
  capturedAtAsiaShanghai: new Date().toLocaleString("en-US", {
    timeZone: "Asia/Shanghai",
  }),
  shots: [],
  texts: {},
};

async function shot(name) {
  const path = join(outDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  copyFileSync(path, join(artDir, `${name}.png`));
  notes.shots.push(name);
  console.log("shot", name);
}

await page.goto(`${base}/spending-policies`, {
  waitUntil: "networkidle",
  timeout: 60_000,
});
await page.waitForTimeout(1500);
notes.texts.statusChip = await page
  .getByTestId("ap-status-chip")
  .innerText()
  .catch(() => null);
notes.texts.sessionId = await page
  .getByTestId("ap-session-id")
  .innerText()
  .catch(() => null);
notes.texts.sessionAddress = await page
  .getByTestId("ap-session-address")
  .innerText()
  .catch(() => null);
notes.texts.bodySnippet = (await page.locator("body").innerText()).slice(
  0,
  1500,
);
await shot("01-payment-policies-live-armed");

await page.goto(`${base}/hire`, { waitUntil: "networkidle", timeout: 60_000 });
await page.waitForTimeout(1500);
const chips = page.locator("button");
const count = await chips.count();
for (let i = 0; i < Math.min(count, 40); i++) {
  const t = await chips
    .nth(i)
    .innerText()
    .catch(() => "");
  if (/wallet|sepolia|0g|quicknode|demo|example/i.test(t)) {
    await chips
      .nth(i)
      .click()
      .catch(() => {});
    await page.waitForTimeout(500);
  }
}
const input = page.locator("textarea").first();
if (await input.count()) {
  await input.fill("I want to hire QuickNode 0g-galileo on Base Sepolia");
  const send = page.getByRole("button", { name: /Send|Ask|Go/i }).first();
  if (await send.count()) await send.click().catch(() => {});
  await page.waitForTimeout(3000);
}
notes.texts.hireSnippet = (await page.locator("body").innerText()).slice(
  0,
  1800,
);
await shot("02-hire-live-ready");

for (const label of [
  "Review hire",
  "Pay autonomously",
  "Continue to payment",
  "Continue",
]) {
  const btn = page.getByRole("button", { name: new RegExp(label, "i") }).first();
  if (await btn.count()) {
    notes.texts.clicked = label;
    notes.texts.enabled = !(await btn.isDisabled().catch(() => true));
    await btn.click().catch(() => {});
    await page.waitForTimeout(1200);
  }
}
const auto = page.getByRole("button", { name: /Pay autonomously/i }).first();
if (await auto.count()) {
  notes.texts.payAutonomouslyEnabled = !(await auto.isDisabled());
  await auto.click().catch(() => {});
  await page.waitForTimeout(2000);
}
notes.texts.afterPayChoice = (await page.locator("body").innerText()).slice(
  0,
  2000,
);
await shot("03-payment-review-no-paid-exec");

writeFileSync(
  join(outDir, "capture-notes.json"),
  `${JSON.stringify(notes, null, 2)}\n`,
);
copyFileSync(
  join(outDir, "capture-notes.json"),
  join(artDir, "capture-notes.json"),
);
console.log(
  JSON.stringify(
    {
      ok: true,
      shots: notes.shots,
      statusChip: notes.texts.statusChip,
      sessionId: notes.texts.sessionId,
      payAuto: notes.texts.payAutonomouslyEnabled,
    },
    null,
    2,
  ),
);
await browser.close();
