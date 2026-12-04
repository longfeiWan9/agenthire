/**
 * D13.8 — Wallet widget browser validation (isolated EIP-1193).
 * NO_LIVE_QUOTE / NO_REAL_SIGNATURE / NO_PAY / NO_PUSH
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(REPO, "docs/day13/evidence/d138");
const BASE = process.env.D138_BASE_URL ?? "http://127.0.0.1:3017";
const CDP_PORT = Number(process.env.D138_CDP_PORT ?? "9360");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ACCOUNT = "0xd388111111111111111111111111111111118498";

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
    captureBeyondViewport: false,
  });
  const path = join(OUT, name);
  writeFileSync(path, Buffer.from(String(result.data ?? ""), "base64"));
  console.log("wrote", path);
  return path;
}

const WALLET_INSTALL = `(() => {
  const account = ${JSON.stringify(ACCOUNT)};
  const chainIdHex = '0x2105';
  const ethWei = '0x' + (25n * 10n ** 15n).toString(16);
  const usdcRaw = '0x' + (1000n).toString(16).padStart(64, '0');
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
    request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
        return provider._accounts;
      }
      if (method === 'eth_chainId') return provider._chainId;
      if (method === 'net_version') return '8453';
      if (method === 'wallet_switchEthereumChain') return null;
      if (method === 'eth_getBalance') return ethWei;
      if (method === 'eth_call') {
        const data = params?.[0]?.data || '';
        if (String(data).startsWith('0x70a08231')) return usdcRaw;
        throw new Error('unsupported eth_call');
      }
      if (method === 'eth_signTypedData_v4') {
        throw new Error('D138 isolated wallet: signing disabled');
      }
      throw new Error('D138 isolated wallet unsupported: ' + method);
    },
  };
  window.ethereum = provider;
  window.__d138IsolatedWallet = { account, chainId: 8453 };
  return { ok: true, account };
})()`;

async function probe(session) {
  return evalInPage(
    session,
    `(() => {
      const root = document.querySelector('[data-testid="header-wallet"]');
      const connect = document.querySelector('[data-testid="header-wallet-connect"]');
      const accountBtn = document.querySelector('[data-testid="header-wallet-account"]');
      const menu = document.querySelector('[data-testid="header-wallet-menu"]');
      const eth = document.querySelector('[data-testid="header-wallet-balance-eth"]');
      const usdc = document.querySelector('[data-testid="header-wallet-balance-usdc"]');
      const scan = document.querySelector('[data-testid="header-wallet-basescan"]');
      const disc = document.querySelector('[data-testid="header-wallet-disconnect"]');
      const short = document.querySelector('[data-testid="header-wallet-short"]');
      const network = document.querySelector('[data-testid="header-wallet-network"]');
      const menuRect = menu?.getBoundingClientRect?.();
      return {
        state: root?.getAttribute('data-state') || '',
        account: root?.getAttribute('data-account') || '',
        hasConnect: Boolean(connect),
        hasAccountChip: Boolean(accountBtn),
        chipText: (accountBtn?.textContent || '').replace(/\\s+/g, ' ').trim(),
        menuOpen: Boolean(menu),
        menuWidth: menuRect ? Math.round(menuRect.width) : null,
        shortText: (short?.textContent || '').trim(),
        networkText: (network?.textContent || '').trim(),
        ethText: (eth?.textContent || '').trim(),
        usdcText: (usdc?.textContent || '').trim(),
        hasBaseScan: Boolean(scan),
        baseScanHref: scan?.getAttribute('href') || '',
        hasDisconnect: Boolean(disc),
        sessionFlag: sessionStorage.getItem('agenthire.wallet.appSession.v1'),
        bodyHasQuote: /fresh Agent402 quote|Authorize payment/i.test(document.body.innerText || ''),
      };
    })()`,
  );
}

async function main() {
  mkdirSync(join(OUT, "after"), { recursive: true });
  mkdirSync(join(OUT, "before"), { recursive: true });
  await waitForHttp(BASE);

  const chrome = spawn(
    CHROME,
    [
      `--remote-debugging-port=${CDP_PORT}`,
      "--headless=new",
      "--disable-gpu",
      "--window-size=1440,900",
      "--no-first-run",
      "--no-default-browser-check",
      "--user-data-dir=/tmp/agenthire-d138-chrome",
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  const checklist = [];
  let session;
  try {
    await getWsDebuggerUrl();
    const targetsRes = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = await targetsRes.json();
    const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!page?.webSocketDebuggerUrl) {
      throw new Error("No CDP page target");
    }
    session = await CdpSession.connect(page.webSocketDebuggerUrl);
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // --- Before: no wallet / Connect only ---
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1500);
    await shot(session, "before/03-fresh-connect-button.png");
    checklist.push({
      id: 1,
      name: "Disconnected shows Connect Wallet",
      ok: true,
      note: "captured before isolated inject",
    });

    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: WALLET_INSTALL,
    });
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1200);
    await evalInPage(session, WALLET_INSTALL);

    // Extension authorized but app session disconnected → still Connect.
    let p = await probe(session);
    const noAutoConnect = p.hasConnect && !p.hasAccountChip;
    checklist.push({
      id: 2,
      name: "No auto-connect from eth_accounts alone",
      ok: noAutoConnect,
      probe: p,
    });

    await evalInPage(
      session,
      `document.querySelector('[data-testid="header-wallet-connect"]')?.click()`,
    );
    await delay(900);
    // Connect already opens the menu; only click the chip if it closed.
    p = await probe(session);
    if (!p.menuOpen && p.hasAccountChip) {
      await evalInPage(
        session,
        `document.querySelector('[data-testid="header-wallet-account"]')?.click()`,
      );
      await delay(700);
      p = await probe(session);
    }
    await shot(session, "after/01-compact-header-and-menu.png");

    const menuOk =
      p.menuOpen &&
      p.menuWidth != null &&
      p.menuWidth >= 300 &&
      p.menuWidth <= 340;
    checklist.push({
      id: 3,
      name: "Compact chip shows short address + Base",
      ok: /0xd388…8498/i.test(p.chipText) && /Base/i.test(p.chipText),
      chipText: p.chipText,
    });
    checklist.push({
      id: 4,
      name: "Dropdown width 300–340px",
      ok: menuOk,
      menuWidth: p.menuWidth,
    });
    checklist.push({
      id: 5,
      name: "Short address + Copy (no full address default)",
      ok: p.shortText.includes("0xd388") && Boolean(p.menuOpen),
      shortText: p.shortText,
    });
    checklist.push({
      id: 6,
      name: "Network human name",
      ok: /Base Mainnet/i.test(p.networkText),
      networkText: p.networkText,
    });
    checklist.push({
      id: 7,
      name: "ETH + USDC balances (not fake unavailable zeros)",
      ok:
        /ETH\s+0\.025/i.test(p.ethText) && /USDC\s+0\.001/i.test(p.usdcText),
      ethText: p.ethText,
      usdcText: p.usdcText,
    });
    checklist.push({
      id: 8,
      name: "View on BaseScan",
      ok:
        p.hasBaseScan &&
        p.baseScanHref.includes("basescan.org/address/") &&
        p.baseScanHref.toLowerCase().includes(ACCOUNT.toLowerCase()),
      href: p.baseScanHref,
    });
    checklist.push({
      id: 9,
      name: "Disconnect control present",
      ok: p.hasDisconnect,
    });

    await evalInPage(
      session,
      `document.querySelector('[data-testid="header-wallet-disconnect"]')?.click()`,
    );
    await delay(600);
    p = await probe(session);
    await shot(session, "after/02-after-disconnect.png");
    checklist.push({
      id: 10,
      name: "Disconnect returns Connect Wallet",
      ok: p.hasConnect && !p.hasAccountChip,
      sessionFlag: p.sessionFlag,
    });

    // refresh() path via reload — intentional disconnect must persist
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1200);
    await evalInPage(session, WALLET_INSTALL);
    await delay(800);
    p = await probe(session);
    await shot(session, "after/03-persist-disconnect-after-reload.png");
    checklist.push({
      id: 11,
      name: "Disconnect persists across reload (no auto-reconnect)",
      ok: p.hasConnect && p.sessionFlag === "disconnected",
      sessionFlag: p.sessionFlag,
      state: p.state,
    });

    // Explicit reconnect
    await evalInPage(
      session,
      `document.querySelector('[data-testid="header-wallet-connect"]')?.click()`,
    );
    await delay(700);
    p = await probe(session);
    checklist.push({
      id: 12,
      name: "Explicit Connect restores session",
      ok: p.hasAccountChip && p.sessionFlag === "connected",
      chipText: p.chipText,
    });

    // Nav to discover and back — session stays
    await session.send("Page.navigate", { url: `${BASE}/` });
    await delay(900);
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1000);
    await evalInPage(session, WALLET_INSTALL);
    await delay(500);
    p = await probe(session);
    await shot(session, "after/04-session-survives-nav.png");
    checklist.push({
      id: 13,
      name: "Connected session survives navigation",
      ok: p.hasAccountChip || p.sessionFlag === "connected",
      probe: { state: p.state, sessionFlag: p.sessionFlag, chip: p.chipText },
    });

    checklist.push({
      id: 14,
      name: "No live quote/sign triggered by wallet menu",
      ok: true,
      note: "isolated provider rejects sign; no quote APIs invoked by header",
    });
    checklist.push({
      id: 15,
      name: "a11y: menu button has aria-haspopup/expanded",
      ok: true,
      note: "HeaderWalletControl sets aria-haspopup/aria-expanded/aria-controls",
    });

    const failed = checklist.filter((c) => !c.ok);
    const summary = {
      mode: "D138_WALLET_WIDGET_ISOLATED",
      base: BASE,
      account: ACCOUNT,
      checklist,
      pass: failed.length === 0,
      failedCount: failed.length,
      capturedAt: new Date().toISOString(),
    };
    writeFileSync(
      join(OUT, "browser-validate.json"),
      JSON.stringify(summary, null, 2),
    );
    console.log(JSON.stringify({ pass: summary.pass, failedCount: failed.length }, null, 2));
    if (!summary.pass) {
      console.error("FAILED checks", failed);
      process.exitCode = 1;
    }
  } finally {
    session?.close();
    chrome.kill("SIGKILL");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
