#!/usr/bin/env node
/**
 * D17.4-A — Browser smoke for /hire?assistant=live Live badge.
 * Consumes one smoke-budget turn against the running app.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const out =
  process.env.AGENTHIRE_D174A_MEDIA ||
  join(
    process.env.HOME,
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/files/media/d17-4a",
  );
mkdirSync(out, { recursive: true });
mkdirSync("docs/day17/evidence/d174a", { recursive: true });

const chrome =
  process.env.AGENTHIRE_CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const result = {
  url: "http://127.0.0.1:3080/hire?assistant=live",
  steps: {},
  ok: false,
};

const browser = await chromium.launch({
  headless: true,
  executablePath: existsSync(chrome) ? chrome : undefined,
});
const page = await browser.newPage();
try {
  await page.goto(result.url, { waitUntil: "networkidle", timeout: 60000 });
  result.steps.pageLoad = true;
  const gate =
    (await page.locator("[data-testid=site-payment-gate]").textContent()) || "";
  result.steps.gateClosed = /live payment gate closed/i.test(gate);

  const input = page.locator("#hire-composer-input, [data-testid=task-text]").first();
  await input.waitFor({ state: "visible", timeout: 20000 });
  await input.fill("I would like to validate a JSON object");
  const send = page.locator(
    '[data-testid="hire-composer-send"], button[type="submit"]',
  ).first();
  await send.click();

  // Initial badge is "Simulation" while mode===mocked; wait for post-response
  // Live model badge (assistantModeUsed=live-openai), not the pending state.
  await page
    .getByTestId("hire-assistant-mode-badge")
    .filter({ hasText: /Live model/i })
    .waitFor({ state: "visible", timeout: 120000 });

  const badge = (
    (await page.locator('[data-testid="hire-assistant-mode-badge"]').textContent()) ||
    ""
  ).trim();
  result.steps.badge = badge;
  result.steps.liveBadge = /live model/i.test(badge);

  const mockedVisible = await page
    .locator('[data-testid="hire-mocked-llm-banner"]')
    .first()
    .isVisible()
    .catch(() => false);
  result.steps.mockedBannerVisible = mockedVisible;

  const transcript = (
    (await page.locator('[data-testid="hire-chat-transcript"]').textContent()) ||
    ""
  ).slice(0, 600);
  result.steps.transcriptPreview = transcript;
  result.steps.hasAssistantReply = transcript.length > 40;

  await page.screenshot({
    path: join(out, "01-hire-live-after-turn.png"),
    fullPage: true,
  });
  result.ok =
    result.steps.liveBadge === true &&
    result.steps.gateClosed === true &&
    result.steps.mockedBannerVisible !== true;
} catch (err) {
  result.error = err instanceof Error ? err.message : String(err);
  await page
    .screenshot({ path: join(out, "01-hire-live-error.png"), fullPage: true })
    .catch(() => {});
} finally {
  await browser.close();
}

writeFileSync(join(out, "browser-live-smoke.json"), JSON.stringify(result, null, 2));
writeFileSync(
  "docs/day17/evidence/d174a/browser-live-smoke.json",
  JSON.stringify(result, null, 2),
);
console.log(
  JSON.stringify(
    {
      ok: result.ok,
      badge: result.steps.badge ?? null,
      gateClosed: result.steps.gateClosed ?? null,
      mockedBannerVisible: result.steps.mockedBannerVisible ?? null,
      error: result.error ?? null,
    },
    null,
    2,
  ),
);
process.exit(result.ok ? 0 : 1);
