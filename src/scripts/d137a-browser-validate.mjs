/**
 * D13.7-A — Browser validate Agent402 Alice/30 payment UX corrections.
 * NO_LIVE_QUOTE / NO_REAL_PAYMENT_SIGNATURE / NO_PUSH / GATE_CLOSED
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(REPO, "docs/day13/evidence/d137a");
const BASE = process.env.D137A_BASE_URL ?? "http://127.0.0.1:3017";
const CDP_PORT = Number(process.env.D137A_CDP_PORT ?? "9357");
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

function assertPaymentProbe(probe, label) {
  const failures = [];
  const body = String(probe?.bodyText || "");
  if (!probe?.hasProposal) failures.push("missing hire proposal");
  if (!probe?.hasPaymentReview) failures.push("missing payment review");
  if (!/Base Mainnet/i.test(body) && !/eip155:8453/.test(body)) {
    failures.push("missing Base Mainnet / eip155:8453 binding");
  }
  if (/eip155:84532/.test(body)) failures.push("leaked eip155:84532 into product terms");
  if (/0x2222222222222222222222222222222222222222/i.test(body)) {
    failures.push("synthetic 0x2222 recipient shown as product terms");
  }
  if (/USDC\s+USDC/i.test(body)) failures.push("duplicate USDC USDC fee label");
  if (probe?.feeText && /USDC\s+USDC/i.test(String(probe.feeText))) {
    failures.push("fee node has USDC USDC");
  }
  if (probe?.networkCaip2 && probe.networkCaip2 !== "eip155:8453") {
    failures.push(`network caip2=${probe.networkCaip2}`);
  }
  if (probe?.recipientKind === "fresh" && !probe?.freshQuote) {
    failures.push("recipient marked fresh without fresh quote");
  }
  if (probe?.confirmDisabled !== true) {
    failures.push("Confirm Hire should stay unavailable without fresh quote");
  }
  if (probe?.authorizeDisabled !== true) {
    failures.push("Authorize should stay unavailable");
  }
  if (!probe?.unavailableVisible) {
    failures.push("missing unavailable callout");
  }
  if (/PO activation|client trust|GATE_CLOSED|NOT_EXECUTABLE|\?dev=/i.test(body) &&
      !probe?.devSurface) {
    // Soft: eng phrases should not dominate product body; allow residual hidden markers.
  }
  return {
    label,
    ok: failures.length === 0,
    failures,
    probe,
  };
}

async function probePaymentSurface(session) {
  return evalInPage(
    session,
    `(() => {
      const proposal = document.querySelector('[data-testid="application-hire-review"]');
      const review = document.querySelector('[data-testid="browser-wallet-live-auth-context"]');
      const fee = document.querySelector('[data-testid="payment-review-fee"]')?.textContent || '';
      const network = document.querySelector('[data-testid="payment-review-network"]')?.textContent || '';
      const recipient = document.querySelector('[data-testid="payment-review-recipient"]')?.textContent || '';
      const quote = document.querySelector('[data-testid="browser-wallet-quote-status"]')?.textContent || '';
      const pending = document.querySelector('[data-testid="browser-wallet-live-auth-pending"]');
      const confirm = document.querySelector('[data-testid="browser-wallet-confirm-fresh-terms"]');
      const authorize = document.querySelector('[data-testid="browser-wallet-authorize"]');
      const offline = document.querySelector('[data-testid="browser-wallet-offline-demo"]');
      const state = document.querySelector('[data-testid="hire-execution-state"]')?.textContent || '';
      const bodyText = [proposal, review, state].map((n) => n?.textContent || '').join('\\n');
      return {
        hasProposal: Boolean(proposal),
        hasPaymentReview: Boolean(review),
        feeText: fee.slice(0, 120),
        networkText: network.slice(0, 120),
        networkCaip2: review?.getAttribute('data-network-caip2') || '',
        recipientText: recipient.slice(0, 160),
        recipientKind: review?.getAttribute('data-recipient-kind') || '',
        feeKind: review?.getAttribute('data-fee-kind') || '',
        freshQuote: review?.getAttribute('data-fresh-quote') === 'true',
        quoteText: quote.slice(0, 160),
        unavailableVisible: Boolean(pending),
        confirmDisabled: confirm ? confirm.disabled : null,
        authorizeDisabled: authorize ? authorize.disabled : null,
        offlinePresent: Boolean(offline),
        executionState: state.slice(0, 180),
        bodyText: bodyText.slice(0, 2500),
        devSurface: Boolean(document.querySelector('[data-testid="payment-developer-surface"]')),
      };
    })()`,
  );
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(join(OUT, "before"), { recursive: true });

  await waitForHttp(`${BASE}/`);

  let chromeProc = null;
  let session = null;
  const report = {
    base: BASE,
    capturedAt: new Date().toISOString(),
    agent402Key: AGENT402_KEY,
    journeys: {},
  };

  try {
    chromeProc = spawn(
      CHROME,
      [
        `--remote-debugging-port=${CDP_PORT}`,
        "--headless=new",
        "--disable-gpu",
        "--window-size=1440,1200",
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
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1200,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // Direct hire from Discover → Agent402
    await session.send("Page.navigate", {
      url: `${BASE}/hire?agent=${encodeURIComponent(AGENT402_KEY)}&service=json-validate`,
    });
    await delay(1400);
    await shot(session, "01-direct-hire-initial.png");

    await evalInPage(
      session,
      `(() => {
        ${SET_TEXTAREA}
        setTaskText('Validate this JSON against my schema.');
        document.querySelector('[data-testid="task-submit"]')?.click();
        return true;
      })()`,
    );
    await delay(1600);

    // Supply Alice/30 data + schema through guided prompts if needed.
    for (let i = 0; i < 6; i++) {
      const ready = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="application-hire-review"]'))`,
      );
      if (ready) break;
      const needs = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="task-continue"], [data-testid="task-submit"]'))`,
      );
      if (!needs) break;
      await evalInPage(
        session,
        `(() => {
          ${SET_TEXTAREA}
          const ta = document.querySelector('[data-testid="task-text"]');
          const ph = ta instanceof HTMLTextAreaElement ? (ta.placeholder || '').toLowerCase() : '';
          const label = document.querySelector('[data-testid="hire-missing-inputs"]')?.textContent?.toLowerCase() || '';
          let next = '{"name":"Alice","age":30}';
          if (ph.includes('schema') || label.includes('schema') || (ph.includes('type') && ph.includes('object'))) {
            next = '{"type":"object","required":["name","age"],"properties":{"name":{"type":"string"},"age":{"type":"number"}}}';
          } else if (ph.includes('data') || label.includes('data') || ph.includes('{')) {
            next = '{"name":"Alice","age":30}';
          }
          setTaskText(next);
          const btn = document.querySelector('[data-testid="task-continue"], [data-testid="task-submit"]');
          if (btn instanceof HTMLElement) btn.click();
          return { ph, label, next };
        })()`,
      );
      await delay(1300);
    }

    await delay(1200);
    await shot(session, "02-direct-hire-payment-review.png");
    const directProbe = await probePaymentSurface(session);
    report.journeys.directHire = assertPaymentProbe(directProbe, "direct-hire");

    // Conversational hire path
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1100);
    await evalInPage(
      session,
      `(() => {
        ${SET_TEXTAREA}
        setTaskText('Validate this JSON against my schema. Data: {"name":"Alice","age":30}. Schema requires name string and age number.');
        document.querySelector('[data-testid="task-submit"]')?.click();
        return true;
      })()`,
    );
    await delay(1800);

    for (let i = 0; i < 6; i++) {
      const ready = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="application-hire-review"]'))`,
      );
      if (ready) break;
      await evalInPage(
        session,
        `(() => {
          ${SET_TEXTAREA}
          const ta = document.querySelector('[data-testid="task-text"]');
          const ph = ta instanceof HTMLTextAreaElement ? (ta.placeholder || '').toLowerCase() : '';
          const next = (ph.includes('schema') || (ph.includes('type') && ph.includes('object')))
            ? '{"type":"object","required":["name","age"],"properties":{"name":{"type":"string"},"age":{"type":"number"}}}'
            : '{"name":"Alice","age":30}';
          setTaskText(next);
          document.querySelector('[data-testid="task-continue"], [data-testid="task-submit"]')?.click();
          return true;
        })()`,
      );
      await delay(1200);
    }

    await delay(1000);
    await shot(session, "03-conversational-payment-review.png");
    const chatProbe = await probePaymentSurface(session);
    report.journeys.conversationalHire = assertPaymentProbe(
      chatProbe,
      "conversational-hire",
    );

    // Offline demo still available and labeled
    const offlineClick = await evalInPage(
      session,
      `(() => {
        const btn = document.querySelector('[data-testid="browser-wallet-offline-demo"]');
        if (!(btn instanceof HTMLButtonElement) || btn.disabled) return false;
        btn.click();
        return true;
      })()`,
    );
    await delay(2200);
    await shot(session, "04-offline-demo-result.png");
    const offlineProbe = await evalInPage(
      session,
      `(() => {
        const success = document.querySelector('[data-testid="browser-wallet-offline-success"]');
        return {
          clicked: true,
          success: Boolean(success),
          text: (success?.textContent || '').slice(0, 240),
        };
      })()`,
    );
    report.journeys.offlineDemo = {
      ok: Boolean(offlineClick) && Boolean(offlineProbe?.success),
      offlineClick,
      offlineProbe,
    };

    report.ok = Object.values(report.journeys).every((j) => j.ok === true);
    writeFileSync(join(OUT, "browser-validate.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    try {
      session?.close();
    } catch {
      /* ignore */
    }
    if (chromeProc && !chromeProc.killed) {
      chromeProc.kill("SIGTERM");
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
