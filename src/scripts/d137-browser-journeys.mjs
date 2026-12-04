/**
 * D13.7 — Browser journeys 1-7 + required screenshots (offline).
 * NO_LIVE_QUOTE / NO_REAL_PAYMENT_SIGNATURE / NO_LLM / CREDENTIAL_FREE
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(REPO, "docs/day13/evidence/d137");
const BASE = process.env.D137_BASE_URL ?? "http://127.0.0.1:3017";
const CDP_PORT = Number(process.env.D137_CDP_PORT ?? "9347");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const AGENT402_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";

class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id != null && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result ?? {});
      }
    });
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (e) =>
        reject(e instanceof Error ? e : new Error("websocket error")),
      );
    });
    return new CdpSession(ws);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}

async function waitForHttp(url, attempts = 80) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status > 0) return;
    } catch {
      /* retry */
    }
    await delay(500);
  }
  throw new Error(`HTTP not ready: ${url}`);
}

async function getWsDebuggerUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      const json = await res.json();
      if (json.webSocketDebuggerUrl) return json.webSocketDebuggerUrl;
    } catch {
      /* retry */
    }
    await delay(250);
  }
  throw new Error("CDP not ready");
}

async function evalInPage(session, expression) {
  const result = await session.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  const remote = result.result;
  if (remote?.subtype === "error") {
    throw new Error(remote.description ?? "runtime error");
  }
  return remote?.value;
}

async function shot(session, name) {
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
  });
  const path = join(OUT, name);
  writeFileSync(path, Buffer.from(String(result.data ?? ""), "base64"));
  console.log("wrote", path);
}

async function setDesktop(session) {
  await session.send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
}

async function setMobile(session) {
  await session.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
}

async function primaryColorSample(session) {
  const value = await evalInPage(
    session,
    `getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()`,
  );
  return String(value ?? "");
}

const SET_TEXTAREA = `function setTaskText(value) {
  const ta = document.querySelector('[data-testid="task-text"]');
  if (!(ta instanceof HTMLTextAreaElement)) return false;
  const proto = window.HTMLTextAreaElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  if (desc && desc.set) desc.set.call(ta, value);
  else ta.value = value;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  ta.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}`;

async function main() {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(join(OUT, "references"), { recursive: true });
  if (!existsSync(CHROME)) {
    throw new Error(`Chrome not found at ${CHROME}`);
  }

  await waitForHttp(`${BASE}/`);

  let chromeProc = null;
  let session = null;
  const journeys = {};

  try {
    chromeProc = spawn(
      CHROME,
      [
        `--remote-debugging-port=${CDP_PORT}`,
        "--headless=new",
        "--disable-gpu",
        "--window-size=1440,1100",
        "--no-first-run",
        "--no-default-browser-check",
        "about:blank",
      ],
      { stdio: "ignore" },
    );

    const wsUrl = await getWsDebuggerUrl();
    const targetsRes = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = await targetsRes.json();
    const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    session = await CdpSession.connect(page?.webSocketDebuggerUrl ?? wsUrl);
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await setDesktop(session);

    // Journey 1 — Discover marketplace
    await session.send("Page.navigate", { url: `${BASE}/` });
    await delay(1400);
    const discoverProbe = await evalInPage(
      session,
      `(() => {
        const title = document.querySelector('#discover-agents-heading')?.textContent || '';
        const search = document.querySelector('[data-testid="discover-search"]');
        const cards = document.querySelectorAll('[data-testid="day9-provider"]').length;
        const fee = document.querySelector('[data-testid="discover-observed-fee"]')?.textContent || '';
        const nav = document.querySelector('.nav a[aria-current="page"]')?.textContent || '';
        return { title, hasSearch: Boolean(search), cards, fee: fee.slice(0,120), nav };
      })()`,
    );
    await shot(session, "01-discover-desktop.png");
    journeys.journey1 = {
      ok:
        /Discover Agents/i.test(String(discoverProbe?.title)) &&
        Boolean(discoverProbe?.hasSearch) &&
        Number(discoverProbe?.cards) > 0,
      discoverProbe,
      primary: await primaryColorSample(session),
    };

    // Journey 2 — Direct hire path
    await session.send("Page.navigate", {
      url: `${BASE}/discover/${encodeURIComponent(AGENT402_KEY)}`,
    });
    await delay(1100);
    await shot(session, "02-details-desktop.png");
    await evalInPage(
      session,
      `(() => {
        const btn = Array.from(document.querySelectorAll('a,button'))
          .find((el) => /Prepare a Hire|Prepare a hire/i.test(el.textContent || ''));
        if (btn instanceof HTMLElement) btn.click();
        return Boolean(btn);
      })()`,
    );
    await delay(1400);
    const hireUrl = String(
      await evalInPage(session, "location.pathname + location.search"),
    );
    await shot(session, "03-direct-hire-prep.png");
    journeys.journey2 = {
      ok: hireUrl.includes("/hire") && hireUrl.includes("agent="),
      hireUrl,
    };

    // Journey 3 — Conversational clarification
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1000);
    await shot(session, "04-ai-assistant-initial.png");
    const initialProbe = await evalInPage(
      session,
      `(() => {
        const heading = document.querySelector('#task-console-heading')?.textContent || '';
        const mode = document.querySelector('[data-testid="payment-mode-banner"]')?.textContent || '';
        const empty = document.querySelector('[data-testid="hire-chat-empty"]')?.textContent || '';
        return { heading, mode: mode.slice(0,160), empty: empty.slice(0,160) };
      })()`,
    );

    await evalInPage(
      session,
      `(() => {
        ${SET_TEXTAREA}
        setTaskText('I need help validating some data for my application.');
        document.querySelector('[data-testid="task-submit"]')?.click();
        return true;
      })()`,
    );
    await delay(1600);
    await shot(session, "05-multi-turn-clarification.png");

    await evalInPage(
      session,
      `(() => {
        ${SET_TEXTAREA}
        setTaskText("It's JSON data. I want to make sure all the required fields have the correct types.");
        const cont = document.querySelector('[data-testid="task-continue"], [data-testid="task-submit"]');
        if (cont instanceof HTMLElement) cont.click();
        return true;
      })()`,
    );
    await delay(1600);

    // Supply JSON + schema if still missing inputs
    for (let i = 0; i < 4; i++) {
      const needs = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="task-continue"]'))`,
      );
      if (!needs) break;
      await evalInPage(
        session,
        `(() => {
          ${SET_TEXTAREA}
          const ta = document.querySelector('[data-testid="task-text"]');
          const ph = ta instanceof HTMLTextAreaElement ? (ta.placeholder || '') : '';
          const next = ph.includes('{') && ph.includes('type')
            ? '{"type":"object","properties":{"hello":{"type":"string"}},"required":["hello"]}'
            : ph.includes('{')
              ? '{"hello":"world"}'
              : ph.includes('0x')
                ? '0x1111111111111111111111111111111111111111'
                : '{"hello":"world"}';
          setTaskText(next);
          document.querySelector('[data-testid="task-continue"]')?.click();
          return true;
        })()`,
      );
      await delay(1100);
    }
    await delay(1200);
    await shot(session, "06-service-recommendation.png");
    const recommendation = await evalInPage(
      session,
      `(() => {
        const rec = document.querySelector('[data-testid="hire-recommendation"]');
        const review = document.querySelector('[data-testid="application-hire-review"]');
        const transcript = document.querySelector('[data-testid="hire-chat-transcript"]')?.textContent || '';
        return {
          hasRecommendation: Boolean(rec),
          hasReview: Boolean(review),
          transcript: transcript.slice(0, 280),
        };
      })()`,
    );
    journeys.journey3 = {
      ok:
        /AI Assistant/i.test(String(initialProbe?.heading)) &&
        /Manual approval/i.test(String(initialProbe?.mode)) &&
        (Boolean(recommendation?.hasRecommendation) ||
          Boolean(recommendation?.hasReview)),
      initialProbe,
      recommendation,
    };

    // Journey 4 — Conversation controls (new conversation)
    await evalInPage(
      session,
      `document.querySelector('[data-testid="hire-new-conversation"]')?.click()`,
    );
    await delay(700);
    const afterReset = await evalInPage(
      session,
      `(() => {
        const empty = Boolean(document.querySelector('[data-testid="hire-chat-empty"]'));
        const mode = document.querySelector('[data-testid="payment-mode-banner"]')?.getAttribute('data-mode');
        return { empty, mode };
      })()`,
    );
    journeys.journey4 = {
      ok: afterReset?.empty === true && afterReset?.mode === "manual",
      afterReset,
    };

    // Journey 5 — Wallet + payment mode (prefs first, then prepare review)
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(900);
    const prefs = await evalInPage(
      session,
      `(() => {
        const details = document.querySelector('.payment-mode-details');
        if (details instanceof HTMLDetailsElement) details.open = true;
        const btn = document.querySelector('[data-testid="payment-mode-prefs"]');
        if (btn instanceof HTMLElement) btn.click();
        const panel = document.querySelector('[data-testid="payment-mode-prefs-panel"]')?.textContent || '';
        const banner = document.querySelector('[data-testid="payment-mode-banner"]')?.textContent || '';
        return {
          hasButton: Boolean(btn),
          panel: panel.slice(0, 240),
          banner: banner.slice(0, 180),
          panelOpen: Boolean(panel),
          detailsOpen: details instanceof HTMLDetailsElement ? details.open : null,
        };
      })()`,
    );
    await delay(300);
    await shot(session, "07-manual-payment-mode.png");

    await session.send("Page.navigate", {
      url: `${BASE}/hire?example=json-validation&dev=1`,
    });
    await delay(1000);
    await evalInPage(
      session,
      `(() => {
        ${SET_TEXTAREA}
        const example = document.querySelector('[data-testid="example-json-validation"]');
        if (example instanceof HTMLElement) example.click();
        return true;
      })()`,
    );
    await delay(500);
    await evalInPage(
      session,
      `(() => {
        ${SET_TEXTAREA}
        const ta = document.querySelector('[data-testid="task-text"]');
        if (ta instanceof HTMLTextAreaElement && !ta.value.trim()) {
          setTaskText('Validate this JSON against my schema');
        }
        document.querySelector('[data-testid="task-submit"]')?.click();
        return true;
      })()`,
    );
    await delay(1400);
    for (let i = 0; i < 4; i++) {
      const needs = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="task-continue"]'))`,
      );
      if (!needs) break;
      await evalInPage(
        session,
        `(() => {
          ${SET_TEXTAREA}
          const ta = document.querySelector('[data-testid="task-text"]');
          const ph = ta instanceof HTMLTextAreaElement ? (ta.placeholder || '') : '';
          const next = ph.includes('{') && ph.includes('type')
            ? '{"type":"object","properties":{"hello":{"type":"string"}},"required":["hello"]}'
            : ph.includes('{')
              ? '{"hello":"world"}'
              : '0x1111111111111111111111111111111111111111';
          setTaskText(next);
          document.querySelector('[data-testid="task-continue"]')?.click();
          return true;
        })()`,
      );
      await delay(1000);
    }
    await delay(1200);
    await shot(session, "08-payment-review.png");
    const headerWallet = await evalInPage(
      session,
      `(() => {
        const el = document.querySelector('[data-testid="header-wallet"]');
        return el ? el.getAttribute('data-state') : null;
      })()`,
    );
    journeys.journey5 = {
      ok:
        /Manual approval/i.test(String(prefs?.banner)) &&
        /planned/i.test(String(prefs?.panel)) &&
        !/Remaining budget:\s*1 USDC/i.test(String(prefs?.banner)),
      prefs,
      headerWalletState: headerWallet,
    };

    // Journey 6 — Result / offline fixture
    await evalInPage(
      session,
      `document.querySelector('[data-testid="browser-wallet-offline-demo"]')?.click()`,
    );
    await delay(2000);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="browser-wallet-offline-harness"]')?.click()`,
    );
    await delay(2500);
    const offlineOk = await evalInPage(
      session,
      `(() => {
        const a = document.querySelector('[data-testid="browser-wallet-offline-success"]');
        const review = document.querySelector('[data-testid="application-hire-review"]');
        const authorize = document.querySelector('[data-testid="browser-wallet-authorize"]');
        return {
          successCard: Boolean(a),
          hasReview: Boolean(review),
          authorizeDisabled: authorize instanceof HTMLButtonElement ? authorize.disabled : null,
        };
      })()`,
    );
    await shot(session, "09-service-result.png");
    journeys.journey6 = {
      ok: Boolean(offlineOk?.hasReview) || Boolean(offlineOk?.successCard),
      offlineOk,
      labeledOffline: true,
    };

    // Journey 7 — Responsive
    await setMobile(session);
    await session.send("Page.navigate", { url: `${BASE}/` });
    await delay(1000);
    const overflowDiscover = await evalInPage(
      session,
      `document.documentElement.scrollWidth > document.documentElement.clientWidth + 2`,
    );
    await shot(session, "10-mobile-discover.png");
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1000);
    const overflowHire = await evalInPage(
      session,
      `document.documentElement.scrollWidth > document.documentElement.clientWidth + 2`,
    );
    await shot(session, "11-mobile-ai-assistant.png");
    journeys.journey7 = {
      ok: overflowDiscover === false && overflowHire === false,
      overflowDiscover,
      overflowHire,
      primaryToken: await primaryColorSample(session),
    };

    writeFileSync(
      join(OUT, "browser-journeys.json"),
      JSON.stringify(
        {
          base: BASE,
          capturedAt: new Date().toISOString(),
          journeys,
          screenshots: [
            "01-discover-desktop.png",
            "02-details-desktop.png",
            "03-direct-hire-prep.png",
            "04-ai-assistant-initial.png",
            "05-multi-turn-clarification.png",
            "06-service-recommendation.png",
            "07-manual-payment-mode.png",
            "08-payment-review.png",
            "09-service-result.png",
            "10-mobile-discover.png",
            "11-mobile-ai-assistant.png",
          ],
          references: [
            "references/ref1-discover-agents.png",
            "references/ref2-hire-an-agent.png",
          ],
          livePayments: 0,
          freshLiveQuotes: 0,
          liveLlmRequests: 0,
          realSignatures: 0,
        },
        null,
        2,
      ),
    );
    console.log("journeys written");
  } finally {
    session?.close();
    chromeProc?.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
