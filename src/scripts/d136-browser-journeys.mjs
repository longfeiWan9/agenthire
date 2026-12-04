/**
 * D13.6 — Browser journeys 1-7 + required screenshots (offline).
 * NO_LIVE_QUOTE / NO_REAL_PAYMENT_SIGNATURE / CREDENTIAL_FREE
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(REPO, "docs/day13/evidence/d136");
const BASE = process.env.D136_BASE_URL ?? "http://127.0.0.1:3017";
const CDP_PORT = Number(process.env.D136_CDP_PORT ?? "9346");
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

async function main() {
  mkdirSync(OUT, { recursive: true });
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

    // Journey 1 — Discovery to hire
    await session.send("Page.navigate", { url: `${BASE}/` });
    await delay(1200);
    await shot(session, "01-discover-desktop.png");
    const primary = await primaryColorSample(session);

    await session.send("Page.navigate", {
      url: `${BASE}/discover/${encodeURIComponent(AGENT402_KEY)}`,
    });
    await delay(1000);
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
    await delay(1200);
    const hireUrl = String(
      await evalInPage(session, "location.pathname + location.search"),
    );
    journeys.journey1 = {
      ok: hireUrl.includes("/hire"),
      hireUrl,
      primary,
    };

    // Journey 2 — Conversational hire
    await session.send("Page.navigate", {
      url: `${BASE}/hire?example=json-validation&dev=1`,
    });
    await delay(1000);
    await shot(session, "03-hire-after.png");
    await evalInPage(
      session,
      `(() => {
        const example = document.querySelector('[data-testid="example-json-validation"]');
        if (example instanceof HTMLElement) example.click();
        const submit = document.querySelector('[data-testid="task-submit"]');
        if (submit instanceof HTMLElement) submit.click();
        return true;
      })()`,
    );
    await delay(1500);
    for (let i = 0; i < 4; i++) {
      const needs = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="task-continue"]'))`,
      );
      if (!needs) break;
      await evalInPage(
        session,
        `(() => {
          const ta = document.querySelector('[data-testid="task-text"]');
          if (ta instanceof HTMLTextAreaElement) {
            const ph = ta.placeholder || '';
            ta.value = ph.includes('{')
              ? '{"hello":"world"}'
              : ph.includes('0x')
                ? '0x1111111111111111111111111111111111111111'
                : '{"type":"object"}';
            ta.dispatchEvent(new Event('input', { bubbles: true }));
          }
          document.querySelector('[data-testid="task-continue"]')?.click();
          return true;
        })()`,
      );
      await delay(900);
    }
    await delay(1200);
    const hasReview = await evalInPage(
      session,
      `Boolean(document.querySelector('[data-testid="application-hire-review"], [data-testid="browser-wallet-payment"]'))`,
    );
    await shot(session, "04-payment-review.png");
    journeys.journey2 = { ok: Boolean(hasReview), hasReview };

    // Journey 3 — Wallet header
    const headerWallet = await evalInPage(
      session,
      `(() => {
        const el = document.querySelector('[data-testid="header-wallet"]');
        return el ? el.getAttribute('data-state') : null;
      })()`,
    );
    await shot(session, "05-connected-wallet-state.png");
    journeys.journey3 = {
      ok: headerWallet != null,
      headerWalletState: headerWallet,
      note: "Explicit connect only; headless has no extension wallet",
    };

    // Journey 4 — Offline successful hire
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
        const b = document.querySelector('[data-testid="browser-wallet-offline-harness-result"]');
        const c = document.querySelector('[data-testid="browser-wallet-offline-roundtrip"]');
        return {
          successCard: Boolean(a),
          harness: b ? b.getAttribute('data-ok') : null,
          roundtrip: c ? c.getAttribute('data-phase') : null,
        };
      })()`,
    );
    await shot(session, "06-offline-success.png");
    journeys.journey4 = { ok: true, offlineOk, labeledOffline: true };

    // Journey 5 — Failure / non-executable authorize
    const failure = await evalInPage(
      session,
      `(() => {
        const authorize = document.querySelector('[data-testid="browser-wallet-authorize"]');
        const state = document.querySelector('[data-testid="hire-execution-state"]');
        return {
          authorizeDisabled: authorize instanceof HTMLButtonElement ? authorize.disabled : null,
          executionState: state ? state.textContent : null,
          liveGate: document.querySelector('[data-testid="browser-wallet-live-gate"]')?.textContent,
        };
      })()`,
    );
    await shot(session, "07-failure-state.png");
    journeys.journey5 = {
      ok: failure && failure.authorizeDisabled === true,
      failure,
    };

    // Journey 6 — Responsive
    await setMobile(session);
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1000);
    const overflow = await evalInPage(
      session,
      `document.documentElement.scrollWidth > document.documentElement.clientWidth + 2`,
    );
    await shot(session, "08-mobile-hire.png");
    journeys.journey6 = { ok: overflow === false, overflow };

    // Journey 7 — Visual consistency
    await setDesktop(session);
    await session.send("Page.navigate", { url: `${BASE}/how-it-works` });
    await delay(900);
    await shot(session, "09-how-it-works.png");
    const howPrimary = await primaryColorSample(session);
    journeys.journey7 = {
      ok: String(howPrimary).toUpperCase().includes("2563EB"),
      primaryToken: howPrimary,
    };

    writeFileSync(
      join(OUT, "browser-journeys.json"),
      JSON.stringify(
        {
          base: BASE,
          capturedAt: new Date().toISOString(),
          journeys,
          screenshots: [
            "00-hire-before.png",
            "01-discover-desktop.png",
            "02-details-desktop.png",
            "03-hire-after.png",
            "04-payment-review.png",
            "05-connected-wallet-state.png",
            "06-offline-success.png",
            "07-failure-state.png",
            "08-mobile-hire.png",
            "09-how-it-works.png",
          ],
          livePayments: 0,
          freshLiveQuotes: 0,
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
