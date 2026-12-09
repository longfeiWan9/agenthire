/**
 * D15.3-D4D-F — Capture Hire + Spending Policies EIP-3009 session UX.
 * No wallet signatures / payments.
 */
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

const OUT = join(process.cwd(), "docs/day15/evidence/d153d4df/screenshots");
mkdirSync(OUT, { recursive: true });
const chrome =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const port = process.env.D4DF_PORT || "3041";
const base = `http://127.0.0.1:${port}`;

const notes = [];

async function waitForServer(url, attempts = 60) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok || res.status >= 200) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server not ready: ${url}`);
}

const child = spawn("npx", ["next", "dev", "-p", port], {
  cwd: process.cwd(),
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, PORT: port },
});

try {
  await waitForServer(base);
  const browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });

  await page.goto(`${base}/hire?assistant=mocked`, {
    waitUntil: "networkidle",
  });
  // Nudge a hire-ready state if possible
  const input = page.getByPlaceholder(/Message AgentHire/i);
  if (await input.count()) {
    await input.fill("Validate this JSON against my schema");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(2500);
  }
  await page.screenshot({
    path: join(OUT, "F1-hire-payment-choice.png"),
    fullPage: true,
  });
  const modeBtn = page.getByTestId("mode-eip3009-session");
  const modeCount = await modeBtn.count();
  notes.push({ id: "F1", modeButton: modeCount > 0 });
  if (modeCount > 0) {
    await modeBtn.click();
    await page.waitForTimeout(600);
    await page.screenshot({
      path: join(OUT, "F2-hire-eip3009-session-selected.png"),
      fullPage: true,
    });
  }

  await page.goto(`${base}/spending-policies`, { waitUntil: "networkidle" });
  await page.screenshot({
    path: join(OUT, "F3-spending-policies-eip3009-section.png"),
    fullPage: true,
  });
  const draft = page.getByTestId("eip3009-session-draft");
  if (await draft.count()) {
    await draft.click();
    await page.waitForTimeout(800);
    await page.screenshot({
      path: join(OUT, "F4-spending-policies-session-drafted.png"),
      fullPage: true,
    });
  }
  notes.push({
    id: "F3-F4",
    section: (await page.getByTestId("eip3009-session-section").count()) > 0,
  });

  await browser.close();
  writeFileSync(join(OUT, "capture-notes.json"), `${JSON.stringify(notes, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, notes, out: OUT }, null, 2));
} catch (e) {
  console.error(e);
  writeFileSync(
    join(OUT, "capture-error.json"),
    `${JSON.stringify({ error: String(e.message ?? e) }, null, 2)}\n`,
  );
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
}
