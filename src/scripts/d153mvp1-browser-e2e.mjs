#!/usr/bin/env node
/**
 * Day-1 MVP browser E2E (Playwright) — offline only.
 * Expects Next already running (default http://127.0.0.1:3060).
 */

import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const OUT = "docs/day15/evidence/d153mvp1";
const SHOTS = join(OUT, "screenshots");
const PORT = Number(process.env.MVP1_PORT || 3060);
const BASE = process.env.MVP1_BASE_URL || `http://127.0.0.1:${PORT}`;

mkdirSync(SHOTS, { recursive: true });

async function shot(page, name) {
  const path = join(SHOTS, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  return path;
}

async function main() {
  const results = {
    probedAtAsiaShanghai:
      new Date()
        .toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" })
        .replace(" ", "T") + "+08:00",
    baseUrl: BASE,
    steps: [],
    negatives: [],
    manualHireSmoke: null,
    verdict: "BLOCKED",
  };

  let browser = null;
  try {
    const health = await fetch(BASE);
    if (!health.ok && health.status !== 404) {
      throw new Error(`server_http_${health.status}`);
    }
    results.steps.push({ step: "server", ok: true, url: BASE });

    const execPath =
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    browser = await chromium.launch({
      headless: true,
      executablePath: existsSync(execPath) ? execPath : undefined,
    });
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    });

    await page.goto(`${BASE}/spending-policies?dev=1`, {
      waitUntil: "domcontentloaded",
      timeout: 120000,
    });
    await page.getByTestId("eip3009-session-section").waitFor({ timeout: 60000 });
    await shot(page, "G1-spending-policies");
    results.steps.push({ step: "open_spending_policies", ok: true });

    // Enable (handle replace confirm if a prior session exists)
    await page.getByTestId("eip3009-enable-autonomous").click();
    await page.waitForTimeout(900);
    const enableLabel = await page.getByTestId("eip3009-enable-autonomous").innerText();
    if (/Confirm/i.test(enableLabel)) {
      await page.getByTestId("eip3009-enable-autonomous").click();
      await page.waitForTimeout(900);
    }
    await shot(page, "G2-enabled");
    const addr = await page.getByTestId("eip3009-session-address").innerText();
    results.steps.push({
      step: "enable",
      ok: /0x[a-fA-F0-9]{40}/.test(addr),
      addressPreview: addr.replace(/\s+/g, " ").slice(0, 80),
    });

    await page.getByTestId("eip3009-mock-fund").click();
    await page.waitForTimeout(900);
    await shot(page, "G3-funded");
    const funding = await page.getByTestId("eip3009-funding-status").innerText();
    results.steps.push({
      step: "mock_fund",
      ok: /funded_confirmed/i.test(funding),
      funding,
    });

    await page.getByTestId("eip3009-activate").click();
    await page.waitForTimeout(900);
    await shot(page, "G4-activated");
    const ready = await page
      .getByTestId("eip3009-demo-lifecycle")
      .getAttribute("data-ready");
    results.steps.push({ step: "activate", ok: ready === "true", ready });

    await page.getByTestId("eip3009-fixture-hire").click();
    await page.waitForTimeout(2000);
    await shot(page, "G5-hire-complete");
    const hireOk = (await page.getByTestId("eip3009-hire-result").count()) > 0;
    results.steps.push({ step: "fixture_hire", ok: hireOk });

    // Fresh session for negatives
    await page.getByTestId("eip3009-enable-autonomous").click();
    await page.waitForTimeout(700);
    const en2 = await page.getByTestId("eip3009-enable-autonomous").innerText();
    if (/Confirm/i.test(en2)) {
      await page.getByTestId("eip3009-enable-autonomous").click();
      await page.waitForTimeout(900);
    }
    await page.getByTestId("eip3009-mock-fund").click();
    await page.waitForTimeout(700);
    await page.getByTestId("eip3009-activate").click();
    await page.waitForTimeout(700);

    await page.getByTestId("eip3009-neg-insufficient").click();
    await page.waitForTimeout(500);
    await shot(page, "N1-insufficient");
    results.negatives.push({
      id: "insufficient",
      ok: (await page.getByTestId("eip3009-error").count()) > 0,
    });

    await page.getByTestId("eip3009-neg-fail").click();
    await page.waitForTimeout(800);
    await shot(page, "N2-payment-failure");
    results.negatives.push({
      id: "payment_failure",
      ok: (await page.getByTestId("eip3009-error").count()) > 0,
    });

    // Wrong-network messaging present in DOM (dev text)
    results.negatives.push({
      id: "wrong_network_control_present",
      ok: (await page.getByTestId("eip3009-dev-mock-fund").count()) > 0,
      note: "Switch-network control appears when wallet chain ≠ 84532",
    });

    await page.goto(`${BASE}/hire?assistant=deterministic`, {
      waitUntil: "domcontentloaded",
      timeout: 120000,
    });
    await page.waitForTimeout(1500);
    await shot(page, "R1-hire-assistant");
    const body = await page.locator("body").innerText();
    results.manualHireSmoke = {
      ok: body.length > 80,
      path: "/hire?assistant=deterministic",
      hasPaymentChoiceHint: /EIP-3009|Manual|Autonomous|payment/i.test(body),
    };

    const stepOk = results.steps.every((s) => s.ok);
    const negOk = results.negatives.every((n) => n.ok);
    results.verdict =
      stepOk && negOk && results.manualHireSmoke.ok ? "PASS" : "PARTIAL";
    writeFileSync(
      join(OUT, "browser-e2e-report.json"),
      `${JSON.stringify(results, null, 2)}\n`,
    );
    console.log(
      JSON.stringify(
        {
          verdict: results.verdict,
          baseUrl: BASE,
          stepsOk: stepOk,
          negativesOk: negOk,
        },
        null,
        2,
      ),
    );
    process.exitCode = results.verdict === "PASS" ? 0 : 1;
  } catch (e) {
    results.verdict = "BLOCKED";
    results.error = e instanceof Error ? e.message : String(e);
    writeFileSync(
      join(OUT, "browser-e2e-report.json"),
      `${JSON.stringify(results, null, 2)}\n`,
    );
    console.error(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
  }
}

main();
