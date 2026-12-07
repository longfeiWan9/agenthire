/**
 * D14.3-B — Browser journeys A–I (Spending Policies product UX).
 * NO_LIVE_SIGNING / NO_LIVE_PAYMENT / LOCAL_UI_ONLY
 *
 * A Hire Manual default (compact — no Ensure/Demo engineering controls)
 * B Wallet surface exposes Spending Policies
 * C /spending-policies Local Anvil labels + create form
 * D Create policy via product page → human amounts
 * E Hire compact summary + Manage link (no engineering panel)
 * F Autonomous toggle + blocked without / after revoke
 * G Replace + activity records
 * H How-it-works local-demo labeling
 * I Manual restored on Hire
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(REPO, "docs/day14/evidence/d143b");
const BASE = process.env.D143B_BASE_URL ?? "http://127.0.0.1:3022";
const CDP_PORT = Number(process.env.D143B_CDP_PORT ?? "9363");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const UI_PORT = Number(new URL(BASE).port || 3022);
const REUSE_EXISTING = process.env.D143B_REUSE_SERVER === "1";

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

async function main() {
  mkdirSync(OUT, { recursive: true });
  const journeys = [];

  const env = {
    ...process.env,
    PORT: String(UI_PORT),
    AGENTHIRE_LLM_MODE: "deterministic",
    AGENTHIRE_MANUAL_PAYMENT_POLICY: "off",
    AGENTHIRE_UNPAID_QUOTE_NETWORK: "0",
  };

  let next = null;
  if (!REUSE_EXISTING) {
    next = spawn("pnpm", ["exec", "next", "dev", "-p", String(UI_PORT)], {
      cwd: REPO,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  let chrome = null;
  let session = null;
  try {
    await waitForHttp(BASE);
    chrome = spawn(
      CHROME,
      [
        `--remote-debugging-port=${CDP_PORT}`,
        "--headless=new",
        "--disable-gpu",
        "--user-data-dir=/tmp/agenthire-d143b-chrome",
        "about:blank",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    await getWsDebuggerUrl();
    const targetsRes = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = await targetsRes.json();
    const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!page?.webSocketDebuggerUrl) {
      throw new Error("no CDP page target");
    }
    session = await CdpSession.connect(page.webSocketDebuggerUrl);
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1400,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // A — Hire Manual default, compact (no engineering controls)
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1600);
    const a = await evalInPage(
      session,
      `(() => {
        const banner = document.querySelector('[data-testid="payment-mode-banner"]');
        const label = document.querySelector('[data-testid="payment-mode-label"]')?.textContent || '';
        const ensure = Boolean(document.querySelector('[data-testid="ensure-local-stack"]'));
        const demo = Boolean(document.querySelector('[data-testid="demo-autonomous-hire"]'));
        const setup = Boolean(document.querySelector('[data-testid="setup-spending-policies-link"]'));
        return {
          ok: Boolean(banner) && /Manual approval/i.test(label) && !ensure && !demo && setup,
          label,
          ensure,
          demo,
          setup,
        };
      })()`,
    );
    await shot(session, "A-hire-manual-compact.png");
    journeys.push({ id: "A", name: "Hire Manual compact (no engineering)", ...a });

    // B — Wallet surface Spending Policies
    const b = await evalInPage(
      session,
      `(() => {
        const link = document.querySelector('[data-testid="header-wallet-spending-policies"]');
        return {
          ok: Boolean(link) && /Spending Policies/i.test(link.textContent || ''),
          href: link?.getAttribute('href') || '',
          text: link?.textContent || '',
        };
      })()`,
    );
    await shot(session, "B-wallet-spending-policies.png");
    journeys.push({ id: "B", name: "Wallet Spending Policies entry", ...b });

    // C — Spending Policies page
    await session.send("Page.navigate", { url: `${BASE}/spending-policies` });
    await delay(1500);
    const c = await evalInPage(
      session,
      `(() => {
        const page = Boolean(document.querySelector('[data-testid="spending-policies-page"]'));
        const network = document.querySelector('[data-testid="network-label"]')?.textContent || '';
        const form = Boolean(document.querySelector('[data-testid="spending-policies-form"]'));
        const create = Boolean(document.querySelector('[data-testid="create-spending-policy"]'));
        return {
          ok: page && /Local Anvil/i.test(network) && form && create,
          network,
          page,
          form,
          create,
        };
      })()`,
    );
    await shot(session, "C-spending-policies-page.png");
    journeys.push({ id: "C", name: "Spending Policies page Local Anvil", ...c });

    // D — Create policy (contract-backed; defaults already 0.002 / 0.003)
    await evalInPage(
      session,
      `document.querySelector('[data-testid="create-spending-policy"]')?.click()`,
    );
    await delay(5000);
    const d = await evalInPage(
      session,
      `(() => {
        const remaining = document.querySelector('[data-testid="policy-remaining"]')?.textContent || '';
        const status = document.querySelector('[data-testid="spending-policies-status"]')?.textContent || '';
        const err = document.querySelector('[data-testid="spending-policies-error"]')?.textContent || '';
        const ok = /0\\.003 USDC|0\\.002 USDC|Remaining/i.test(remaining) || /created/i.test(status);
        return { ok, remaining, status, err };
      })()`,
    );
    await shot(session, "D-policy-created-human-amounts.png");
    journeys.push({ id: "D", name: "Create policy human amounts", ...d });

    // E — Hire compact summary + Manage link
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1500);
    const e = await evalInPage(
      session,
      `(() => {
        const summary = Boolean(document.querySelector('[data-testid="spending-policy-summary"]'));
        const manage = Boolean(document.querySelector('[data-testid="manage-spending-policies-link"]'));
        const ensure = Boolean(document.querySelector('[data-testid="ensure-local-stack"]'));
        const demo = Boolean(document.querySelector('[data-testid="demo-autonomous-hire"]'));
        const remaining = document.querySelector('[data-testid="policy-remaining"]')?.textContent || '';
        return {
          ok: summary && manage && !ensure && !demo && /USDC/i.test(remaining),
          summary,
          manage,
          ensure,
          demo,
          remaining,
        };
      })()`,
    );
    await shot(session, "E-hire-summary-manage-link.png");
    journeys.push({ id: "E", name: "Hire summary + Manage link", ...e });

    // F — Autonomous + revoke → blocked
    await evalInPage(
      session,
      `document.querySelector('[data-testid="mode-autonomous"]')?.click()`,
    );
    await delay(700);
    await session.send("Page.navigate", { url: `${BASE}/spending-policies` });
    await delay(1200);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="revoke-spending-policy"]')?.click()`,
    );
    await delay(3500);
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1200);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="mode-autonomous"]')?.click()`,
    );
    await delay(700);
    const f = await evalInPage(
      session,
      `(() => {
        const blocked = Boolean(document.querySelector('[data-testid="autonomous-blocked"]'));
        const label = document.querySelector('[data-testid="payment-mode-label"]')?.textContent || '';
        return {
          ok: blocked && /Autonomous/i.test(label),
          blocked,
          label,
        };
      })()`,
    );
    await shot(session, "F-autonomous-blocked-after-revoke.png");
    journeys.push({ id: "F", name: "Autonomous blocked after revoke", ...f });

    // G — Replace + activity
    await session.send("Page.navigate", { url: `${BASE}/spending-policies` });
    await delay(1200);
    await evalInPage(
      session,
      `(() => {
        const setNative = (el, value) => {
          if (!el) return;
          const proto = window.HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value');
          desc?.set?.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        setNative(document.querySelector('[data-testid="policy-max-per-human"]'), '0.002');
        setNative(document.querySelector('[data-testid="policy-ceiling-human"]'), '0.004');
        document.querySelector('[data-testid="replace-spending-policy"]')?.click();
        return true;
      })()`,
    );
    await delay(5000);
    const g = await evalInPage(
      session,
      `(() => {
        const rows = document.querySelectorAll('[data-testid="spending-activity-row"]').length;
        const list = Boolean(document.querySelector('[data-testid="spending-activity-list"]'));
        const remaining = document.querySelector('[data-testid="policy-remaining"]')?.textContent || '';
        return {
          ok: list && rows >= 1 && /USDC/i.test(remaining),
          rows,
          remaining,
        };
      })()`,
    );
    await shot(session, "G-replace-and-activity.png");
    journeys.push({ id: "G", name: "Replace policy + activity", ...g });

    // H — How it works
    await session.send("Page.navigate", { url: `${BASE}/how-it-works` });
    await delay(1200);
    const h = await evalInPage(
      session,
      `(() => {
        const text = document.body.innerText || '';
        return {
          ok: /local-demo|local demo|Local Anvil/i.test(text) &&
            /live Mainnet autonomous payment stays closed/i.test(text) &&
            /Spending Policies/i.test(text),
          hasLocal: /local-demo|local demo|Local Anvil/i.test(text),
          hasClosed: /live Mainnet autonomous payment stays closed/i.test(text),
        };
      })()`,
    );
    await shot(session, "H-how-it-works.png");
    journeys.push({ id: "H", name: "How-it-works local labeling", ...h });

    // I — Manual restored
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1200);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="mode-manual"]')?.click()`,
    );
    await delay(700);
    const i = await evalInPage(
      session,
      `(() => {
        const label = document.querySelector('[data-testid="payment-mode-label"]')?.textContent || '';
        const mode = document.querySelector('[data-testid="payment-mode-banner"]')?.getAttribute('data-mode') || '';
        const ensure = Boolean(document.querySelector('[data-testid="ensure-local-stack"]'));
        return {
          ok: /Manual approval/i.test(label) && mode === 'manual' && !ensure,
          label,
          mode,
          ensure,
        };
      })()`,
    );
    await shot(session, "I-manual-restored.png");
    journeys.push({ id: "I", name: "Manual mode restored", ...i });

    const ok = journeys.every((j) => j.ok);
    const report = {
      ok,
      mode: "D143B_BROWSER_A_I / NO_LIVE_PAYMENT",
      base: BASE,
      journeys,
      generatedAtIso: new Date().toISOString(),
    };
    writeFileSync(
      join(OUT, "browser-validate.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    console.log(ok ? "BROWSER A-I: PASS" : "BROWSER A-I: FAIL");
    console.log(JSON.stringify(journeys, null, 2));
    process.exit(ok ? 0 : 1);
  } finally {
    try {
      session?.close();
    } catch {
      /* ignore */
    }
    try {
      chrome?.kill("SIGTERM");
    } catch {
      /* ignore */
    }
    try {
      next?.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
