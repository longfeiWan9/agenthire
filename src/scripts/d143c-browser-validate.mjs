/**
 * D14.3-C — Browser journeys A–I (final product UX).
 * NO_LIVE_SIGNING / NO_LIVE_PAYMENT / LOCAL_UI_ONLY
 *
 * A Hire Manual — no permanent spending budget/status/forms
 * B Primary nav Discover → Hire → Spending Policies → How It Works
 * C Spending Policies summary card + product network label
 * D Create via dialog → available budget + progress
 * E Hire stays free of permanent spending content
 * F Autonomous blocked → short error + Spending Policies link
 * G Replace dialog + activity + progress
 * H How-it-works product labeling
 * I Manual restored
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(REPO, "docs/day14/evidence/d143c");
const BASE = process.env.D143C_BASE_URL ?? "http://127.0.0.1:3022";
const CDP_PORT = Number(process.env.D143C_CDP_PORT ?? "9364");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const UI_PORT = Number(new URL(BASE).port || 3022);
const REUSE_EXISTING = process.env.D143C_REUSE_SERVER === "1";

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
        "--user-data-dir=/tmp/agenthire-d143c-chrome",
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

    // A — Hire Manual, no permanent spending content
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1600);
    const a = await evalInPage(
      session,
      `(() => {
        const banner = document.querySelector('[data-testid="payment-mode-banner"]');
        const label = document.querySelector('[data-testid="payment-mode-label"]')?.textContent || '';
        const ensure = Boolean(document.querySelector('[data-testid="ensure-local-stack"]'));
        const demo = Boolean(document.querySelector('[data-testid="demo-autonomous-hire"]'));
        const summary = Boolean(document.querySelector('[data-testid="spending-policy-summary"]'));
        const remaining = Boolean(document.querySelector('[data-testid="policy-remaining"]'));
        const setup = Boolean(document.querySelector('[data-testid="setup-spending-policies-link"]'));
        const manage = Boolean(document.querySelector('[data-testid="manage-spending-policies-link"]'));
        return {
          ok: Boolean(banner) && /Manual approval/i.test(label) && !ensure && !demo && !summary && !remaining && !setup && !manage,
          label,
          ensure,
          demo,
          summary,
          remaining,
          setup,
          manage,
        };
      })()`,
    );
    await shot(session, "A-hire-manual-no-permanent-spending.png");
    journeys.push({ id: "A", name: "Hire Manual without permanent spending", ...a });

    // B — Primary nav order
    const b = await evalInPage(
      session,
      `(() => {
        const nav = document.querySelector('[data-testid="primary-nav"]');
        const texts = [...(nav?.querySelectorAll('a') || [])].map((a) => (a.textContent || '').trim());
        const expected = ['Discover', 'Hire', 'Spending Policies', 'How It Works'];
        const ok = expected.every((t, i) => texts[i] === t);
        const spending = document.querySelector('[data-testid="nav-spending-policies"]');
        return {
          ok: ok && Boolean(spending) && spending.getAttribute('href') === '/spending-policies',
          texts,
          spendingHref: spending?.getAttribute('href') || '',
        };
      })()`,
    );
    await shot(session, "B-primary-nav-order.png");
    journeys.push({ id: "B", name: "Primary nav Discover→Hire→Spending→How It Works", ...b });

    // C — Spending Policies product page
    await session.send("Page.navigate", { url: `${BASE}/spending-policies` });
    await delay(1600);
    const c = await evalInPage(
      session,
      `(() => {
        const page = Boolean(document.querySelector('[data-testid="spending-policies-page"]'));
        const network = document.querySelector('[data-testid="network-label"]')?.textContent || '';
        const overview = Boolean(document.querySelector('[data-testid="spending-policies-overview"]'));
        const create = Boolean(document.querySelector('[data-testid="open-create-policy"]'));
        const replace = Boolean(document.querySelector('[data-testid="open-replace-policy"]'));
        const sync = Boolean(document.querySelector('[data-testid="spending-auto-sync"]'));
        const advanced = Boolean(document.querySelector('[data-testid="advanced-toggle"]'));
        const body = document.body.innerText || '';
        const jargon =
          /AggregateCeiling/i.test(body) ||
          /SpendingPolicyDelegationManager/i.test(body) ||
          /Anvil stack/i.test(body);
        return {
          ok: page && /Local demo network/i.test(network) && overview && (create || replace) && sync && advanced && !jargon,
          network,
          page,
          overview,
          create,
          replace,
          sync,
          advanced,
          jargon,
        };
      })()`,
    );
    await shot(session, "C-spending-policies-summary-card.png");
    journeys.push({ id: "C", name: "Spending Policies summary + product copy", ...c });

    // D — Create or ensure an active policy via dialog
    await evalInPage(
      session,
      `(() => {
        const openCreate = document.querySelector('[data-testid="open-create-policy"]');
        const openReplace = document.querySelector('[data-testid="open-replace-policy"]');
        if (openCreate) openCreate.click();
        else if (openReplace) openReplace.click();
        return Boolean(openCreate || openReplace);
      })()`,
    );
    await delay(500);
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
        setNative(document.querySelector('[data-testid="dialog-policy-max-per-human"]'), '0.002');
        setNative(document.querySelector('[data-testid="dialog-policy-ceiling-human"]'), '0.003');
        const confirm =
          document.querySelector('[data-testid="confirm-create-spending-policy"]') ||
          document.querySelector('[data-testid="confirm-replace-spending-policy"]');
        confirm?.click();
        return Boolean(confirm);
      })()`,
    );
    await delay(5500);
    const d = await evalInPage(
      session,
      `(() => {
        const remaining = document.querySelector('[data-testid="policy-remaining"]')?.textContent || '';
        const progress = Boolean(document.querySelector('[data-testid="budget-progress"]'));
        const status = document.querySelector('[data-testid="spending-policies-status"]')?.textContent || '';
        const err = document.querySelector('[data-testid="spending-policies-error"]')?.textContent || '';
        const ok = progress && (/0\\.003 USDC|0\\.002 USDC/i.test(remaining) || /created|replaced|updated/i.test(status));
        return { ok, remaining, progress, status, err };
      })()`,
    );
    await shot(session, "D-policy-available-budget-progress.png");
    journeys.push({ id: "D", name: "Create/replace dialog → available budget", ...d });

    // E — Hire still has no permanent spending content
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1500);
    const e = await evalInPage(
      session,
      `(() => {
        const summary = Boolean(document.querySelector('[data-testid="spending-policy-summary"]'));
        const remaining = Boolean(document.querySelector('[data-testid="policy-remaining"]'));
        const manage = Boolean(document.querySelector('[data-testid="manage-spending-policies-link"]'));
        const setup = Boolean(document.querySelector('[data-testid="setup-spending-policies-link"]'));
        const toggle = Boolean(document.querySelector('[data-testid="payment-mode-toggle"]'));
        const nav = Boolean(document.querySelector('[data-testid="nav-spending-policies"]'));
        return {
          ok: toggle && nav && !summary && !remaining && !manage && !setup,
          summary,
          remaining,
          manage,
          setup,
          toggle,
          nav,
        };
      })()`,
    );
    await shot(session, "E-hire-no-permanent-spending.png");
    journeys.push({ id: "E", name: "Hire free of permanent spending content", ...e });

    // F — Autonomous blocked after revoke
    await session.send("Page.navigate", { url: `${BASE}/spending-policies` });
    await delay(1200);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="open-revoke-policy"]')?.click()`,
    );
    await delay(400);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="confirm-revoke-spending-policy"]')?.click()`,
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
        const link = document.querySelector('[data-testid="blocked-spending-policies-link"]');
        const label = document.querySelector('[data-testid="payment-mode-label"]')?.textContent || '';
        const summary = Boolean(document.querySelector('[data-testid="spending-policy-summary"]'));
        return {
          ok: blocked && Boolean(link) && /Autonomous/i.test(label) && !summary,
          blocked,
          link: link?.getAttribute('href') || '',
          label,
          summary,
        };
      })()`,
    );
    await shot(session, "F-autonomous-blocked-short-error.png");
    journeys.push({ id: "F", name: "Autonomous blocked short error + link", ...f });

    // G — Replace + activity + progress
    await session.send("Page.navigate", { url: `${BASE}/spending-policies` });
    await delay(1200);
    await evalInPage(
      session,
      `(() => {
        const openCreate = document.querySelector('[data-testid="open-create-policy"]');
        const openReplace = document.querySelector('[data-testid="open-replace-policy"]');
        if (openCreate) openCreate.click();
        else openReplace?.click();
        return true;
      })()`,
    );
    await delay(400);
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
        setNative(document.querySelector('[data-testid="dialog-policy-max-per-human"]'), '0.002');
        setNative(document.querySelector('[data-testid="dialog-policy-ceiling-human"]'), '0.004');
        const confirm =
          document.querySelector('[data-testid="confirm-create-spending-policy"]') ||
          document.querySelector('[data-testid="confirm-replace-spending-policy"]');
        confirm?.click();
        return Boolean(confirm);
      })()`,
    );
    await delay(5500);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="advanced-toggle"]')?.click()`,
    );
    await delay(300);
    const g = await evalInPage(
      session,
      `(() => {
        const rows = document.querySelectorAll('[data-testid="spending-activity-row"]').length;
        const list = Boolean(document.querySelector('[data-testid="spending-activity-list"]'));
        const remaining = document.querySelector('[data-testid="policy-remaining"]')?.textContent || '';
        const progress = Boolean(document.querySelector('[data-testid="budget-progress"]'));
        const advanced = Boolean(document.querySelector('[data-testid="spending-policies-advanced"]'));
        return {
          ok: list && rows >= 1 && progress && /USDC/i.test(remaining) && advanced,
          rows,
          remaining,
          progress,
          advanced,
        };
      })()`,
    );
    await shot(session, "G-replace-activity-advanced.png");
    journeys.push({ id: "G", name: "Replace + activity + advanced", ...g });

    // H — How it works + shared typography surface
    await session.send("Page.navigate", { url: `${BASE}/how-it-works` });
    await delay(1200);
    const h = await evalInPage(
      session,
      `(() => {
        const text = document.body.innerText || '';
        const heading = document.querySelector('.page-heading h1, .hero h1');
        const font = heading ? getComputedStyle(heading).fontFamily : '';
        return {
          ok: /local demo|Local demo/i.test(text) &&
            /live Mainnet autonomous payment stays closed/i.test(text) &&
            /Spending Policies/i.test(text) &&
            /Avenir|Segoe|Helvetica/i.test(font),
          hasLocal: /local demo|Local demo/i.test(text),
          hasClosed: /live Mainnet autonomous payment stays closed/i.test(text),
          font,
        };
      })()`,
    );
    await shot(session, "H-how-it-works.png");
    journeys.push({ id: "H", name: "How-it-works product labeling", ...h });

    // Discover typography check (shared heading system)
    await session.send("Page.navigate", { url: `${BASE}/` });
    await delay(1200);
    await shot(session, "H2-discover-shared-heading.png");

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
        const summary = Boolean(document.querySelector('[data-testid="spending-policy-summary"]'));
        return {
          ok: /Manual approval/i.test(label) && mode === 'manual' && !ensure && !summary,
          label,
          mode,
          ensure,
          summary,
        };
      })()`,
    );
    await shot(session, "I-manual-restored.png");
    journeys.push({ id: "I", name: "Manual mode restored", ...i });

    const ok = journeys.every((j) => j.ok);
    const report = {
      ok,
      mode: "D143C_BROWSER_A_I / NO_LIVE_PAYMENT",
      base: BASE,
      journeys,
      screenshots: [
        "A-hire-manual-no-permanent-spending.png",
        "B-primary-nav-order.png",
        "C-spending-policies-summary-card.png",
        "D-policy-available-budget-progress.png",
        "E-hire-no-permanent-spending.png",
        "F-autonomous-blocked-short-error.png",
        "G-replace-activity-advanced.png",
        "H-how-it-works.png",
        "H2-discover-shared-heading.png",
        "I-manual-restored.png",
      ],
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
