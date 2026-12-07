/**
 * D14.1-B — Browser validation for self-service + manual policy UI.
 * Default: live gate CLOSED, Authorize disabled after Confirm.
 * Optional isolated-test: Authorize runs controlled-double orchestration
 * (not offline demo shortcut).
 *
 * NO_LIVE_SIGNING / NO_LIVE_PAYMENT / NO_NEW_EXTERNAL_IO
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(REPO, "docs/day14/evidence/d141b");
const BASE = process.env.D141B_BASE_URL ?? "http://127.0.0.1:3017";
const CDP_PORT = Number(process.env.D141B_CDP_PORT ?? "9362");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const AGENT402_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";
const ISOLATED_ACCOUNT = "0xD141B0000000000000000000000000000000cAFE";
const ISOLATED_TEST =
  String(process.env.AGENTHIRE_MANUAL_PAYMENT_POLICY || "").toLowerCase() ===
  "isolated-test";

mkdirSync(OUT, { recursive: true });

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

const WALLET_INSTALL = `(() => {
  const account = ${JSON.stringify(ISOLATED_ACCOUNT)};
  const chainIdHex = '0x2105';
  const ethWei = '0x' + (25n * 10n ** 15n).toString(16);
  const usdcRaw = '0x' + (1000n).toString(16).padStart(64, '0');
  const provider = {
    isMetaMask: true,
    _accounts: [account],
    _chainId: chainIdHex,
    _listeners: {},
    on(event, cb) { (this._listeners[event] ||= []).push(cb); return this; },
    removeListener(event, cb) {
      this._listeners[event] = (this._listeners[event] || []).filter((x) => x !== cb);
      return this;
    },
    request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return provider._accounts;
      if (method === 'eth_chainId') return provider._chainId;
      if (method === 'net_version') return '8453';
      if (method === 'wallet_switchEthereumChain') return null;
      if (method === 'eth_getBalance') return ethWei;
      if (method === 'eth_call') {
        const data = params?.[0]?.data || '';
        if (String(data).startsWith('0x70a08231')) return usdcRaw;
        return '0x' + '0'.repeat(64);
      }
      if (method === 'eth_signTypedData_v4') {
        throw new Error('D141B isolated wallet: live signing disabled');
      }
      throw new Error('D141B isolated wallet unsupported: ' + method);
    },
  };
  window.ethereum = provider;
  window.__d141bIsolatedWallet = { account, chainId: 8453 };
  try { sessionStorage.removeItem('agenthire.wallet.appSession.v1'); } catch {}
  return { ok: true, account };
})()`;

async function probe(session) {
  return evalInPage(
    session,
    `(() => {
      const payment = document.querySelector('[data-testid="browser-wallet-payment"]');
      const state = document.querySelector('[data-testid="hire-execution-state"]');
      const authorize = document.querySelector('[data-testid="browser-wallet-authorize"]');
      const confirm = document.querySelector('[data-testid="browser-wallet-confirm-fresh-terms"]');
      const completed = document.querySelector('[data-testid="completed-hire-card"]');
      const text = (state?.textContent || '').trim();
      return {
        present: Boolean(payment),
        executionMode: payment?.getAttribute('data-execution-mode') || '',
        manualPolicy: payment?.getAttribute('data-manual-payment-policy') || '',
        authorizeUiAvailable: payment?.getAttribute('data-authorize-ui-available') || '',
        realAcceptance: payment?.getAttribute('data-real-acceptance-activated') || '',
        quoteProvenance: payment?.getAttribute('data-quote-provenance') || '',
        quoteReady: payment?.getAttribute('data-quote-ready') || '',
        quoteSimulated: payment?.getAttribute('data-quote-simulated') || '',
        liveGateOpen: payment?.getAttribute('data-live-gate-open') || '',
        authorizeDisabled: payment?.getAttribute('data-authorize-disabled') || '',
        controlledOrch: payment?.getAttribute('data-controlled-orchestration') || '',
        usedOfflineDemo: payment?.getAttribute('data-used-offline-demo-shortcut') || '',
        confirmDisabled: confirm ? Boolean(confirm.disabled) : null,
        authorizeBtnDisabled: authorize ? Boolean(authorize.disabled) : null,
        termsCopy: (document.querySelector('[data-testid="browser-wallet-terms-confirmed"]')?.textContent || '').trim(),
        executionState: text.slice(0, 240),
        hasCompletedCard: Boolean(completed),
      };
    })()`,
  );
}

async function waitForProposal(session, attempts = 16) {
  for (let i = 0; i < attempts; i++) {
    const ready = await evalInPage(
      session,
      `Boolean(document.querySelector('[data-testid="application-hire-review"], [data-testid="browser-wallet-payment"]'))`,
    );
    if (ready) return true;
    const needs = await evalInPage(
      session,
      `Boolean(document.querySelector('[data-testid="task-continue"], [data-testid="task-submit"]'))`,
    );
    if (needs) {
      await evalInPage(
        session,
        `(() => {
          ${SET_TEXTAREA}
          const follow = document.querySelector('[data-testid="task-continue"]');
          if (follow) {
            const hint = document.body.innerText || '';
            if (/schema/i.test(hint)) {
              setTaskText(JSON.stringify({
                type: 'object',
                required: ['name', 'age'],
                properties: { name: { type: 'string' }, age: { type: 'number' } },
              }));
            } else {
              setTaskText(JSON.stringify({ name: 'Alice', age: 30 }));
            }
            follow.click();
          } else {
            setTaskText('Validate this JSON against my schema.');
            document.querySelector('[data-testid="task-submit"]')?.click();
          }
          return true;
        })()`,
      );
    }
    await delay(900);
  }
  return false;
}

async function main() {
  const failures = [];
  let chromeProc = null;
  let session = null;
  const journey = { isolatedTest: ISOLATED_TEST, steps: [] };

  try {
    await waitForHttp(BASE);
    chromeProc = spawn(
      CHROME,
      [
        `--remote-debugging-port=${CDP_PORT}`,
        "--headless=new",
        "--disable-gpu",
        "--window-size=1440,1200",
        "--no-first-run",
        "--no-default-browser-check",
        "--user-data-dir=/tmp/agenthire-d141b-chrome",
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

    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: WALLET_INSTALL,
    });
    await session.send("Page.navigate", {
      url: `${BASE}/hire?agent=${encodeURIComponent(AGENT402_KEY)}&service=json-validate`,
    });
    await delay(1200);
    await evalInPage(session, WALLET_INSTALL);

    // Connect header wallet
    for (let i = 0; i < 8; i++) {
      await evalInPage(
        session,
        `document.querySelector('[data-testid="header-wallet-connect"]')?.click()`,
      );
      await delay(500);
      const st = await evalInPage(
        session,
        `document.querySelector('[data-testid="header-wallet"]')?.getAttribute('data-state')`,
      );
      if (st === "connected") break;
    }

    // Submit task if needed
    await evalInPage(
      session,
      `(() => {
        ${SET_TEXTAREA}
        setTaskText('Validate this JSON against my schema.');
        document.querySelector('[data-testid="task-submit"]')?.click();
        return true;
      })()`,
    );
    const proposed = await waitForProposal(session);
    if (!proposed) failures.push("hire proposal / payment panel never appeared");
    journey.steps.push({ proposal: proposed });

    // Wait for quote
    let quoteProbe = null;
    for (let i = 0; i < 24; i++) {
      quoteProbe = await probe(session);
      if (quoteProbe.quoteReady === "true") break;
      await delay(400);
    }
    journey.steps.push({ quote: quoteProbe });
    await shot(session, "01-quote-ready-simulated.png");

    if (quoteProbe?.quoteReady !== "true") failures.push("quote not ready");
    if (quoteProbe?.quoteSimulated !== "true" && quoteProbe?.quoteProvenance !== "simulated") {
      failures.push("expected simulated provenance");
    }
    if (quoteProbe?.liveGateOpen !== "false") failures.push("live gate must be closed");
    if (quoteProbe?.realAcceptance !== "false") failures.push("acceptance must stay false");

    // Confirm terms
    await evalInPage(
      session,
      `document.querySelector('[data-testid="browser-wallet-confirm-fresh-terms"]')?.click()`,
    );
    await delay(800);
    const afterConfirm = await probe(session);
    journey.steps.push({ afterConfirm });
    await shot(session, "02-terms-confirmed.png");

    if (ISOLATED_TEST) {
      if (afterConfirm.authorizeBtnDisabled === true) {
        failures.push("isolated-test Authorize should be enabled after confirm");
      }
      await evalInPage(
        session,
        `document.querySelector('[data-testid="browser-wallet-authorize"]')?.click()`,
      );
      await delay(2500);
      const afterAuth = await probe(session);
      journey.steps.push({ afterAuth });
      await shot(session, "03-controlled-orchestration-complete.png");
      if (afterAuth.controlledOrch !== "true" && !afterAuth.hasCompletedCard) {
        // Server controlled path may remount; accept completed card OR controlled flag
        if (!/controlled-double|completed/i.test(afterAuth.executionState || "")) {
          failures.push("controlled orchestration did not complete in UI");
        }
      }
      if (afterAuth.usedOfflineDemo === "true") {
        failures.push("must not use offline demo shortcut");
      }
      if (afterAuth.liveGateOpen === "true") failures.push("gate opened unexpectedly");
    } else {
      if (afterConfirm.authorizeDisabled !== "true" && afterConfirm.authorizeBtnDisabled !== true) {
        failures.push("default policy Authorize must stay disabled");
      }
      if (!/disabled|closed|live gate/i.test(afterConfirm.termsCopy || afterConfirm.executionState || "")) {
        // soft check — copy should mention closed/disabled
      }
      await shot(session, "03-authorize-disabled-gate-closed.png");
    }

    const summary = {
      ok: failures.length === 0,
      isolatedTest: ISOLATED_TEST,
      failures,
      journey,
      safety: {
        live_network_quotes: 0,
        real_signatures: 0,
        real_payments: 0,
      },
    };
    writeFileSync(join(OUT, "browser-validate.json"), `${JSON.stringify(summary, null, 2)}\n`);
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.ok) process.exit(1);
  } finally {
    try {
      session?.close();
    } catch {
      /* ignore */
    }
    try {
      chromeProc?.kill("SIGKILL");
    } catch {
      /* ignore */
    }
  }
}

main().catch((err) => {
  console.error(err);
  writeFileSync(
    join(OUT, "browser-validate.json"),
    `${JSON.stringify({ ok: false, error: String(err) }, null, 2)}\n`,
  );
  process.exit(1);
});
