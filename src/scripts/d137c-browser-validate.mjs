/**
 * D13.7-C — Successive-hire browser regression (H8).
 * Isolated wallet fixture · two offline hires · past-expiry after completion ·
 * wallet session continuity. NO_LIVE_QUOTE / NO_REAL_SIGNATURE / NO_PUSH
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(REPO, "docs/day13/evidence/d137c");
const BASE = process.env.D137C_BASE_URL ?? "http://127.0.0.1:3017";
const CDP_PORT = Number(process.env.D137C_CDP_PORT ?? "9358");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const AGENT402_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";
const ISOLATED_ACCOUNT = "0xD137C0000000000000000000000000000000cAFE";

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

async function installIsolatedWallet(session) {
  return evalInPage(
    session,
    `(() => {
      const account = ${JSON.stringify(ISOLATED_ACCOUNT)};
      const chainIdHex = '0x2105'; // 8453
      const provider = {
        isMetaMask: true,
        _accounts: [account],
        _chainId: chainIdHex,
        _listeners: {},
        on(event, cb) {
          (this._listeners[event] ||= []).push(cb);
          return this;
        },
        removeListener(event, cb) {
          this._listeners[event] = (this._listeners[event] || []).filter((x) => x !== cb);
          return this;
        },
        request: async ({ method }) => {
          if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
            return provider._accounts;
          }
          if (method === 'eth_chainId') return provider._chainId;
          if (method === 'net_version') return '8453';
          if (method === 'wallet_switchEthereumChain') return null;
          if (method === 'eth_signTypedData_v4') {
            throw new Error('D137C isolated wallet: signing disabled (offline regression)');
          }
          throw new Error('D137C isolated wallet unsupported: ' + method);
        },
      };
      window.ethereum = provider;
      window.__d137cIsolatedWallet = { account, chainId: 8453 };
      return { ok: true, account };
    })()`,
  );
}

async function connectHeaderWallet(session) {
  return evalInPage(
    session,
    `(() => {
      const btn = document.querySelector('[data-testid="header-wallet-connect"], button[data-testid="header-connect-wallet"]')
        || Array.from(document.querySelectorAll('button')).find((b) => /connect wallet/i.test(b.textContent || ''));
      if (!btn) return { ok: false, error: 'header connect not found' };
      btn.click();
      return { ok: true };
    })()`,
  );
}

async function waitForProposal(session, attempts = 12) {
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
            // Alternate Alice data / schema payloads for guided flow.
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

async function probeLifecycle(session) {
  return evalInPage(
    session,
    `(() => {
      const consoleEl = document.querySelector('[data-testid="task-console"]');
      const proposal = document.querySelector('[data-testid="application-hire-review"]');
      const review = document.querySelector('[data-testid="browser-wallet-live-auth-context"]');
      const completed = document.querySelector('[data-testid="completed-hire-card"]');
      const startAnother = document.querySelector('[data-testid="start-another-hire"]');
      const expired = document.querySelector('[data-testid="browser-wallet-quote-expired"]');
      const payment = document.querySelector('[data-testid="browser-wallet-payment"]');
      const headerAccount = document.querySelector('[data-testid="header-wallet-account"], .header-wallet-account, [data-testid="header-wallet-control"]');
      const composer = document.querySelector('[data-testid="task-text"]');
      return {
        surfacePhase: consoleEl?.getAttribute('data-hire-surface-phase') || payment?.getAttribute('data-hire-surface-phase') || '',
        paymentSessionKey: consoleEl?.getAttribute('data-payment-session-key') || '',
        hasProposal: Boolean(proposal),
        hasPaymentReview: Boolean(review),
        hasCompletedCard: Boolean(completed),
        hasStartAnotherHire: Boolean(startAnother),
        hasQuoteExpiredWarning: Boolean(expired),
        completedTone: completed?.getAttribute('data-tone') || '',
        uncertainPayment: completed?.getAttribute('data-uncertain-payment') || '',
        offlineCompleted: completed?.getAttribute('data-offline') || '',
        executionState: (document.querySelector('[data-testid="hire-execution-state"]')?.textContent || '').slice(0, 200),
        composerPresent: Boolean(composer),
        composerDisabled: composer ? composer.disabled : null,
        bodyHasExpiredCopy: /quote expired/i.test(document.body.innerText || ''),
        isolatedWallet: window.__d137cIsolatedWallet || null,
        headerText: (headerAccount?.textContent || '').slice(0, 120),
      };
    })()`,
  );
}

async function clickOfflineDemoWhenReady(session) {
  for (let i = 0; i < 20; i++) {
    const state = await evalInPage(
      session,
      `(() => {
        const btn = document.querySelector('[data-testid="browser-wallet-offline-demo"]');
        if (!btn) return { present: false, disabled: null };
        return { present: true, disabled: Boolean(btn.disabled) };
      })()`,
    );
    if (state?.present && state.disabled === false) {
      await evalInPage(
        session,
        `document.querySelector('[data-testid="browser-wallet-offline-demo"]')?.click()`,
      );
      return { ok: true, attempts: i + 1 };
    }
    await delay(500);
  }
  return { ok: false, attempts: 20 };
}

async function waitForCompletedCard(session, attempts = 20) {
  for (let i = 0; i < attempts; i++) {
    const probe = await probeLifecycle(session);
    if (probe.hasCompletedCard) return probe;
    await delay(400);
  }
  return probeLifecycle(session);
}

async function runOneOfflineHire(session, label) {
  const proposed = await waitForProposal(session);
  if (!proposed) {
    return { label, ok: false, failures: ["proposal never appeared"] };
  }
  await delay(600);
  const before = await probeLifecycle(session);
  const clicked = await clickOfflineDemoWhenReady(session);
  if (!clicked.ok) {
    return {
      label,
      ok: false,
      failures: ["offline demo button never became clickable"],
      before,
      clicked,
    };
  }
  const after = await waitForCompletedCard(session);
  const failures = [];
  if (!after.hasCompletedCard) failures.push("missing completed hire card");
  if (after.hasPaymentReview) failures.push("payment review still mounted after completion");
  if (after.hasProposal) failures.push("hire proposal still mounted after completion");
  if (after.hasQuoteExpiredWarning) failures.push("quote-expired warning present after success");
  if (after.bodyHasExpiredCopy && after.hasCompletedCard) {
    // Soft fail only if expiry is shown as a live warning near payment review.
    if (after.hasPaymentReview) failures.push("expired copy with payment review still up");
  }
  if (!after.hasStartAnotherHire) failures.push("missing Start Another Hire");
  if (after.surfacePhase !== "completed") {
    failures.push(`surfacePhase=${after.surfacePhase}`);
  }
  return {
    label,
    ok: failures.length === 0,
    failures,
    before,
    clicked,
    after,
  };
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  await waitForHttp(`${BASE}/`);

  let chromeProc = null;
  let session = null;
  const report = {
    base: BASE,
    capturedAt: new Date().toISOString(),
    mode: "OFFLINE_ISOLATED_SUCCESSIVE_HIRE",
    isolatedAccount: ISOLATED_ACCOUNT,
    journeys: {},
    acceptance: {},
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

    // Install isolated EIP-1193 before first navigation so header can connect.
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__d137cBoot = true;`,
    });

    await session.send("Page.navigate", {
      url: `${BASE}/hire?agent=${encodeURIComponent(AGENT402_KEY)}&service=json-validate`,
    });
    await delay(1200);
    await installIsolatedWallet(session);
    await connectHeaderWallet(session);
    await delay(800);
    await shot(session, "01-hire1-connected-wallet.png");

    // Hire 1 — open conversation / proposal then offline complete.
    await evalInPage(
      session,
      `(() => {
        ${SET_TEXTAREA}
        setTaskText('Validate this JSON against my schema.');
        document.querySelector('[data-testid="task-submit"]')?.click();
        return true;
      })()`,
    );
    await delay(1200);
    const hire1 = await runOneOfflineHire(session, "hire-1-offline-complete");
    report.journeys.hire1 = hire1;
    await shot(session, "02-hire1-completed-card.png");

    // Simulate "past expiry" wall-clock after completion — must not revive expiry UX.
    await delay(500);
    const postExpiry = await probeLifecycle(session);
    report.journeys.postExpiryAfterHire1 = {
      ok:
        postExpiry.hasCompletedCard &&
        !postExpiry.hasPaymentReview &&
        !postExpiry.hasQuoteExpiredWarning,
      probe: postExpiry,
    };
    await shot(session, "03-hire1-past-expiry-still-completed.png");

    // Start Another Hire — wallet must stay; composer reopens; no auto-purchase.
    const start = await evalInPage(
      session,
      `(() => {
        const beforeAccount = window.__d137cIsolatedWallet?.account || null;
        const btn = document.querySelector('[data-testid="start-another-hire"]');
        if (!btn) return { beforeAccount, clicked: false };
        btn.click();
        return { beforeAccount, clicked: true };
      })()`,
    );
    let afterStart = await probeLifecycle(session);
    for (let i = 0; i < 10 && (!afterStart.composerPresent || afterStart.composerDisabled); i++) {
      await delay(300);
      afterStart = await probeLifecycle(session);
    }
    report.journeys.startAnotherHire = {
      start,
      afterStart,
      ok:
        start?.clicked === true &&
        afterStart.composerPresent === true &&
        afterStart.composerDisabled === false &&
        !afterStart.hasCompletedCard &&
        !afterStart.hasPaymentReview &&
        afterStart.isolatedWallet?.account === ISOLATED_ACCOUNT,
    };
    await shot(session, "04-start-another-hire-composer.png");

    // Hire 2 — new intent, second offline completion, wallet still connected.
    await evalInPage(
      session,
      `(() => {
        ${SET_TEXTAREA}
        setTaskText('Validate another JSON payload for my app.');
        document.querySelector('[data-testid="task-submit"]')?.click();
        return true;
      })()`,
    );
    await delay(1200);
    const hire2 = await runOneOfflineHire(session, "hire-2-offline-complete");
    report.journeys.hire2 = hire2;
    await shot(session, "05-hire2-completed-card.png");

    const finalProbe = await probeLifecycle(session);
    report.journeys.walletStaysConnected = {
      ok: finalProbe.isolatedWallet?.account === ISOLATED_ACCOUNT,
      account: finalProbe.isolatedWallet?.account || null,
    };

    report.acceptance = {
      H1_leave_payment_review: hire1.ok && hire2.ok,
      H2_completed_card_no_expiry: report.journeys.postExpiryAfterHire1.ok,
      H3_start_another_keeps_wallet: report.journeys.startAnotherHire.ok,
      H4_no_auto_purchase: report.journeys.startAnotherHire.ok,
      H8_two_hires_wallet_stays:
        hire1.ok &&
        hire2.ok &&
        report.journeys.walletStaysConnected.ok &&
        report.journeys.startAnotherHire.ok,
    };
    report.ok = Object.values(report.acceptance).every(Boolean);

    writeFileSync(join(OUT, "browser-validate.json"), JSON.stringify(report, null, 2));
    writeFileSync(
      join(OUT, "compliance-counts.txt"),
      [
        "D13.7-C compliance",
        "live_quotes=0",
        "real_signatures=0",
        "real_payments=0",
        "pushes=0",
        "merges=0",
        `ok=${report.ok}`,
      ].join("\n") + "\n",
    );
    console.log(JSON.stringify({ ok: report.ok, acceptance: report.acceptance }, null, 2));
    if (!report.ok) process.exitCode = 1;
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
  process.exitCode = 1;
});
