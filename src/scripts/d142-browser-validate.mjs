/**
 * D14.2 / D14.3 — Browser journeys A–F (local demo spending controls).
 * NO_LIVE_SIGNING / NO_LIVE_PAYMENT / LOCAL_UI_ONLY
 *
 * A Manual default on Hire
 * B Open prefs → Autonomous toggle + local-demo badge
 * C Bind local policy snapshot → remaining visible
 * D Clear policy → autonomous blocked
 * E How-it-works local-demo labeling
 * F Manual mode restored (mode isolation surface)
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

function writePrefs(policy, mode = "delegatedPolicy") {
  const dir = join(OUT, "durable");
  mkdirSync(dir, { recursive: true });
  const record = {
    version: "d143-spending-prefs@1",
    authorizationMode: mode,
    localDemo: true,
    liveNetworkPaymentEnabled: false,
    optionBActive: false,
    policy,
    updatedAtIso: new Date().toISOString(),
    note: "Browser journey bound local policy",
  };
  writeFileSync(
    join(dir, "spending-preferences.json"),
    `${JSON.stringify(record, null, 2)}\n`,
    "utf8",
  );
}

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(REPO, "docs/day14/evidence/d142-d143");
const BASE = process.env.D142_BASE_URL ?? "http://127.0.0.1:3022";
const CDP_PORT = Number(process.env.D142_CDP_PORT ?? "9362");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const UI_PORT = Number(new URL(BASE).port || 3022);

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

const SAMPLE_POLICY = {
  policyId: `0x${"42".repeat(32)}`,
  owner: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  delegate: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  asset: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  allowedPayTo: "0x00000000000000000000000000000000000000a4",
  maxPerPaymentAtomic: "2000",
  aggregateCeilingAtomic: "3000",
  spentAtomic: "1000",
  remainingAtomic: "2000",
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  active: true,
  chainId: 31337,
  managerAddress: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
  label: "Local demo — contract-enforced spending policy",
};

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

  const next = spawn("pnpm", ["exec", "next", "dev", "-p", String(UI_PORT)], {
    cwd: REPO,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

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
        "--user-data-dir=/tmp/agenthire-d142-chrome",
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
      height: 1200,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // A — Hire page Manual default
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1500);
    const a = await evalInPage(
      session,
      `(() => {
        const banner = document.querySelector('[data-testid="payment-mode-banner"]');
        const label = document.querySelector('[data-testid="payment-mode-label"]')?.textContent || '';
        return {
          ok: Boolean(banner) && /Manual approval/i.test(label),
          mode: banner?.getAttribute('data-mode') || '',
          label,
        };
      })()`,
    );
    await shot(session, "A-manual-default.png");
    journeys.push({ id: "A", name: "Manual default on Hire", ...a });

    // B — Open prefs, switch Autonomous
    await evalInPage(
      session,
      `document.querySelector('[data-testid="payment-mode-prefs"]')?.click()`,
    );
    await delay(400);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="mode-autonomous"]')?.click()`,
    );
    await delay(800);
    const b = await evalInPage(
      session,
      `(() => {
        const banner = document.querySelector('[data-testid="payment-mode-banner"]');
        const badge = document.querySelector('[data-testid="local-demo-badge"]')?.textContent || '';
        const label = document.querySelector('[data-testid="payment-mode-label"]')?.textContent || '';
        const blocked = Boolean(document.querySelector('[data-testid="autonomous-blocked"]'));
        return {
          ok: /Autonomous \\(local demo\\)/i.test(label) && /Local demo/i.test(badge),
          label,
          badge,
          blocked,
          mode: banner?.getAttribute('data-mode') || '',
        };
      })()`,
    );
    await shot(session, "B-autonomous-local-demo.png");
    journeys.push({ id: "B", name: "Autonomous local-demo toggle", ...b });

    // C — Bind policy via durable prefs file (same path server actions read).
    writePrefs(SAMPLE_POLICY, "delegatedPolicy");
    await session.send("Page.reload", { ignoreCache: true });
    await delay(1500);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="payment-mode-prefs"]')?.click()`,
    );
    await delay(500);
    const c = await evalInPage(
      session,
      `(() => {
        const remaining = document.querySelector('[data-testid="policy-remaining"]')?.textContent || '';
        const summary = Boolean(document.querySelector('[data-testid="spending-policy-summary"]'));
        return {
          ok: summary && /0\\.002 USDC|Remaining/i.test(remaining),
          remaining,
          summary,
        };
      })()`,
    );
    await shot(session, "C-policy-remaining.png");
    journeys.push({ id: "C", name: "Policy remaining visible", ...c });

    // D — Clear policy → blocked
    await evalInPage(
      session,
      `document.querySelector('[data-testid="clear-spending-policy"]')?.click()`,
    );
    await delay(900);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="mode-autonomous"]')?.click()`,
    );
    await delay(700);
    const d = await evalInPage(
      session,
      `(() => {
        const blocked = Boolean(document.querySelector('[data-testid="autonomous-blocked"]'));
        const empty = Boolean(document.querySelector('[data-testid="spending-policy-empty"]'));
        return { ok: blocked || empty, blocked, empty };
      })()`,
    );
    await shot(session, "D-autonomous-blocked.png");
    journeys.push({ id: "D", name: "Clear policy blocks autonomous", ...d });

    // E — How it works
    await session.send("Page.navigate", { url: `${BASE}/how-it-works` });
    await delay(1200);
    const e = await evalInPage(
      session,
      `(() => {
        const text = document.body.innerText || '';
        return {
          ok: /local-demo|local demo|local-chain/i.test(text) &&
            /live Mainnet autonomous payment stays closed/i.test(text),
          hasLocal: /local-demo|local demo|local-chain/i.test(text),
          hasClosed: /live Mainnet autonomous payment stays closed/i.test(text),
        };
      })()`,
    );
    await shot(session, "E-how-it-works.png");
    journeys.push({ id: "E", name: "How-it-works local-demo labeling", ...e });

    // F — Manual restored
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1200);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="payment-mode-prefs"]')?.click()`,
    );
    await delay(300);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="mode-manual"]')?.click()`,
    );
    await delay(700);
    const f = await evalInPage(
      session,
      `(() => {
        const label = document.querySelector('[data-testid="payment-mode-label"]')?.textContent || '';
        const mode = document.querySelector('[data-testid="payment-mode-banner"]')?.getAttribute('data-mode') || '';
        return { ok: /Manual approval/i.test(label) && mode === 'manual', label, mode };
      })()`,
    );
    await shot(session, "F-manual-restored.png");
    journeys.push({ id: "F", name: "Manual mode restored", ...f });

    const ok = journeys.every((j) => j.ok);
    const report = {
      ok,
      mode: "D142_BROWSER_A_F / NO_LIVE_PAYMENT",
      base: BASE,
      journeys,
      generatedAtIso: new Date().toISOString(),
    };
    writeFileSync(
      join(OUT, "browser-validate.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    console.log(ok ? "BROWSER A-F: PASS" : "BROWSER A-F: FAIL");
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
      next.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
