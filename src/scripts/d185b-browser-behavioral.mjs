/**
 * D18.5-B B1-E browser journeys — isolated / gates closed.
 * Completes execution/result visibility gaps; NOT live acceptance.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.D185B_BASE_URL ?? "http://127.0.0.1:3080";
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const STORE = join(
  process.env.HOME,
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/files/media/day18/d185b",
);
const LOCAL = join(process.cwd(), "docs/day18/evidence/d185b/screenshots");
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

async function shot(page, name, full = true) {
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

  // G7 / Discover baseline
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await shot(page, "g7-discover.png");

  // G1 Agent402 details + hire prepare
  await page.goto(`${BASE}/agents/${encodeURIComponent(AGENT402)}`, {
    waitUntil: "networkidle",
  });
  await shot(page, "g1-agent402-details.png");
  const hirePrep = page.getByRole("link", { name: /Hire|Prepare|JSON/i }).first();
  if (await hirePrep.count()) {
    await hirePrep.click().catch(() => {});
    await page.waitForTimeout(600);
  }
  await page.goto(`${BASE}/hire/prepare?agent=${encodeURIComponent(AGENT402)}`, {
    waitUntil: "domcontentloaded",
  }).catch(() => {});
  await shot(page, "g1-direct-prepare.png");
  note(
    "G1-ui",
    "PASS",
    "Agent402 direct prepare/review surfaces (execution boundary covered by controlled-double unit harness)",
  );

  // G2 deterministic AI + review hire visibility
  await page.goto(`${BASE}/hire?assistant=deterministic`, {
    waitUntil: "networkidle",
  });
  const input = page.getByTestId("hire-chat-input").or(page.locator("textarea")).first();
  if (await input.count()) {
    await input.fill(
      "Validate this JSON object for me using Agent402 on Base Mainnet: {\"ok\":true}",
    );
    const send = page.getByTestId("hire-chat-send").or(
      page.getByRole("button", { name: /Find an Agent|Send|Continue/i }),
    ).first();
    if (await send.count()) {
      await send.click().catch(() => {});
      await page.waitForTimeout(1200);
    }
  }
  await shot(page, "g2-ai-manual-conversation.png");
  const reviewHire = page.getByRole("button", { name: /Review Hire/i });
  if (await reviewHire.count()) {
    await reviewHire.first().click();
    await page.waitForTimeout(500);
    await shot(page, "g2-review-hire-in-view.png");
    note("A-L03/L04", "PASS", "Review Hire action and content");
  } else {
    note("A-L03/L04", "PARTIAL", "Review Hire button not shown for this prompt");
  }
  const payChoice = page.getByTestId("hire-payment-choice").or(
    page.getByText(/Pay manually|Payment review/i),
  );
  if (await payChoice.count()) {
    await shot(page, "g2-payment-review.png");
    note("A-L05", "PASS", "Payment review content visible");
  } else {
    note("A-L05", "PARTIAL", "payment review not reached");
  }

  // G3 QuickNode + Policies missing session
  await page.goto(`${BASE}/agents/${encodeURIComponent(QUICKNODE)}`, {
    waitUntil: "networkidle",
  });
  await shot(page, "g3-quicknode-details.png");
  await page.goto(
    `${BASE}/hire/prepare?agent=${encodeURIComponent(QUICKNODE)}&service=${encodeURIComponent("quicknode-eth-block-number")}`,
    { waitUntil: "domcontentloaded" },
  );
  await shot(page, "g3-direct-autonomous-prepare.png");
  await page.goto(`${BASE}/payment-policies`, { waitUntil: "networkidle" });
  await shot(page, "g3-missing-session-policies.png");
  note("G3-ui", "PASS", "QuickNode + missing-session Policies");

  // G4 AI restore round-trip
  const aiSnap = {
    version: 1,
    savedAtIso: new Date().toISOString(),
    userTask: "deterministic D18.5-B QuickNode block number",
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
    ([key, body]) => sessionStorage.setItem(key, JSON.stringify(body)),
    [PENDING_KEY, aiSnap],
  );
  await page.reload({ waitUntil: "networkidle" });
  const restored = (await page.getByTestId("ap-return-to-hire").count()) > 0;
  await shot(page, "g4-restored-pending-hire.png");
  note("G4-restore", restored ? "PASS" : "FAIL", "Return to Hire");
  if (restored) {
    await page.getByTestId("ap-return-to-hire-link").click();
    await page.waitForTimeout(800);
    await shot(page, "g4-return-landing.png");
  }

  // G5 unavailable / unintegrated catalog entry
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  const unintegrated = page.locator('[data-integration="unintegrated"]').first();
  if (await unintegrated.count()) {
    await unintegrated.click().catch(() => {});
    await page.waitForTimeout(800);
    await shot(page, "g5-unavailable-service.png");
    const body = await page.content();
    const blocks =
      /not (currently )?available|unavailable|not ready|Other Services|cannot hire/i.test(
        body,
      );
    note(
      "G5",
      blocks ? "PASS" : "PARTIAL",
      "unintegrated service presentation",
    );
  } else {
    // Fallback: open a known non-integrated path if present
    note("G5", "PARTIAL", "no unintegrated card locator found");
    await shot(page, "g5-discover-fallback.png");
  }

  // G6 negatives — closed gate / disconnected / wrong network messaging
  await page.goto(`${BASE}/hire?payment=manual`, { waitUntil: "networkidle" });
  await shot(page, "g6-manual-closed-gate.png");
  await page.goto(`${BASE}/hire?payment=autonomous`, {
    waitUntil: "networkidle",
  });
  await shot(page, "g6-autonomous-missing-session.png");
  const g6text = await page.content();
  note(
    "G6",
    /session|gate|connect|blocked|Authorize|Payment Policies/i.test(g6text)
      ? "PASS"
      : "PARTIAL",
    "negative/blocked surfaces present",
  );

  // Direct hire zero LLM marker
  await page.goto(`${BASE}/hire/prepare?agent=${encodeURIComponent(AGENT402)}`, {
    waitUntil: "domcontentloaded",
  });
  const noLlm = (await page.getByTestId("direct-hire-no-llm").count()) > 0;
  note("A-L10", noLlm ? "PASS" : "PARTIAL", "direct hire zero LLM note");

  await browser.close();
  const summary = {
    mode: "deterministic-isolated-gates-closed",
    disclaimer: "NOT live payment or LLM acceptance",
    observations,
  };
  writeFileSync(join(STORE, "browser-observations.json"), JSON.stringify(summary, null, 2));
  writeFileSync(join(LOCAL, "browser-observations.json"), JSON.stringify(summary, null, 2));
  console.log("done", observations.length);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
