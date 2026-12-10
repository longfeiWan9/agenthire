/**
 * D15.3-D4D-G2-B — Capture Spending Policies demo lifecycle UI (local only).
 */
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

const OUT = join(process.cwd(), "docs/day15/evidence/d153d4dg2b/screenshots");
mkdirSync(OUT, { recursive: true });
const chrome =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const port = process.env.D4DG2B_PORT || "3054";
const base = `http://127.0.0.1:${port}`;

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
  const page = await browser.newPage({ viewport: { width: 1280, height: 1800 } });
  await page.goto(`${base}/spending-policies`, { waitUntil: "networkidle" });
  const draft = page.getByTestId("eip3009-session-draft");
  if (await draft.count()) {
    await draft.click();
    await page.waitForTimeout(900);
  }
  await page.screenshot({
    path: join(OUT, "G1-demo-lifecycle-draft.png"),
    fullPage: true,
  });
  const notes = {
    lifecycle: (await page.getByTestId("eip3009-demo-lifecycle").count())
      ? await page.getByTestId("eip3009-demo-lifecycle").innerText()
      : null,
    phase: (await page.getByTestId("eip3009-demo-lifecycle").count())
      ? await page.getByTestId("eip3009-demo-lifecycle").getAttribute("data-phase")
      : null,
    funding: (await page.getByTestId("eip3009-funding-status").count())
      ? await page.getByTestId("eip3009-funding-status").innerText()
      : null,
    signer: (await page.getByTestId("eip3009-signer-runtime").count())
      ? await page.getByTestId("eip3009-signer-runtime").innerText()
      : null,
    status: (await page.getByTestId("eip3009-status").count())
      ? await page.getByTestId("eip3009-status").innerText()
      : null,
  };
  writeFileSync(join(OUT, "capture-notes.json"), `${JSON.stringify(notes, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, notes }, null, 2));
  await browser.close();
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
}
