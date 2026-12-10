/**
 * D15.3-D4D-G1 — PO UX preflight screenshots (local fixtures only).
 * No signatures / payments / real keys.
 */
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

const OUT = join(process.cwd(), "docs/day15/evidence/d153d4dg1/screenshots");
mkdirSync(OUT, { recursive: true });
const chrome =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const port = process.env.D4DG1_PORT || "3053";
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

  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.screenshot({ path: join(OUT, "G1-discover.png"), fullPage: true });
  notes.push({ id: "G1-discover", ok: true });

  await page.goto(`${base}/hire?assistant=mocked&poQaPaymentChoice=1`, {
    waitUntil: "networkidle",
  });
  await page.screenshot({
    path: join(OUT, "G2-hire-payment-modes.png"),
    fullPage: true,
  });
  const modes = {
    manual: (await page.getByTestId("mode-manual").count()) > 0,
    erc7710: (await page.getByTestId("mode-autonomous").count()) > 0,
    eip3009: (await page.getByTestId("mode-eip3009-session").count()) > 0,
  };
  notes.push({ id: "G2-modes", ...modes });
  if (modes.eip3009) {
    await page.getByTestId("mode-eip3009-session").click();
    await page.waitForTimeout(700);
    await page.screenshot({
      path: join(OUT, "G3-eip3009-session-selected.png"),
      fullPage: true,
    });
    notes.push({
      id: "G3",
      warnings: (await page.getByTestId("eip3009-session-warnings").count()) > 0,
    });
  }

  await page.goto(`${base}/spending-policies`, { waitUntil: "networkidle" });
  const draft = page.getByTestId("eip3009-session-draft");
  if (await draft.count()) {
    await draft.click();
    await page.waitForTimeout(1000);
  }
  await page.screenshot({
    path: join(OUT, "G4-session-scope-not-armed.png"),
    fullPage: true,
  });
  const runtime = page.getByTestId("eip3009-signer-runtime");
  const runtimeText = (await runtime.count())
    ? (await runtime.innerText()).trim()
    : null;
  const armedAttr = (await runtime.count())
    ? await runtime.getAttribute("data-armed")
    : null;
  const statusText = (await page.getByTestId("eip3009-status").count())
    ? (await page.getByTestId("eip3009-status").innerText()).trim()
    : null;
  notes.push({
    id: "G4-signer-runtime",
    runtimeText,
    armedAttr,
    statusText,
    notArmedOk:
      armedAttr === "false" &&
      typeof runtimeText === "string" &&
      /no signer \/ not armed/i.test(runtimeText),
    notMislabeledActiveArmed:
      statusText !== "active" || armedAttr === "true",
  });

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
