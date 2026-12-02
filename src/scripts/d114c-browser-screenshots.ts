/**
 * D11.4-C — Capture desktop screenshots for final product corrections.
 * OFFLINE_ONLY / CREDENTIAL_FREE / MOCK_WALLET_ONLY
 */

import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const REPO = process.cwd();
const OUT = join(REPO, "docs/day11/evidence/d114c/screenshots");
const BASE = process.env.D114C_BASE_URL ?? "http://127.0.0.1:3012";
const CDP_PORT = Number(process.env.D114C_CDP_PORT ?? "9334");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = Number(new URL(BASE).port || "3012");

const AGENT402_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";

type CdpResponse = {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
};

class CdpSession {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }
  >();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data)) as CdpResponse;
      if (msg.id != null && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result ?? {});
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpSession> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (e) =>
        reject(e instanceof Error ? e : new Error("websocket error")),
      );
    });
    return new CdpSession(ws);
  }

  async send(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.ws.close();
  }
}

async function waitForHttp(url: string, attempts = 80): Promise<void> {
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

async function getWsDebuggerUrl(): Promise<string> {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      const json = (await res.json()) as { webSocketDebuggerUrl?: string };
      if (json.webSocketDebuggerUrl) return json.webSocketDebuggerUrl;
    } catch {
      /* retry */
    }
    await delay(250);
  }
  throw new Error("CDP not ready");
}

async function evalInPage(session: CdpSession, expression: string) {
  const result = await session.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  const remote = result.result as
    | { value?: unknown; description?: string; subtype?: string }
    | undefined;
  if (remote?.subtype === "error") {
    throw new Error(remote.description ?? "runtime error");
  }
  return remote?.value;
}

async function shot(session: CdpSession, name: string) {
  const result = await session.send("Page.captureScreenshot", { format: "png" });
  const path = join(OUT, name);
  writeFileSync(path, Buffer.from(String(result.data ?? ""), "base64"));
  console.log("wrote", path);
}

async function waitForResult(session: CdpSession) {
  for (let i = 0; i < 40; i++) {
    const ready = await evalInPage(
      session,
      `Boolean(document.querySelector('[data-testid="task-result-ok"], [data-testid="task-error"], [data-testid="hire-chat-transcript"] li'))`,
    );
    if (ready) break;
    await delay(400);
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(CHROME)) {
    throw new Error(`Chrome not found at ${CHROME}`);
  }

  let nextProc: ChildProcess | null = null;
  let chromeProc: ChildProcess | null = null;
  let session: CdpSession | null = null;

  try {
    nextProc = spawn(
      "pnpm",
      ["exec", "next", "start", "-p", String(PORT)],
      {
        cwd: REPO,
        stdio: "ignore",
        env: { ...process.env, PORT: String(PORT) },
      },
    );
    await waitForHttp(`${BASE}/`);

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
    const targets = (await targetsRes.json()) as Array<{
      type: string;
      webSocketDebuggerUrl?: string;
    }>;
    const page = targets.find(
      (t) => t.type === "page" && t.webSocketDebuggerUrl,
    );
    session = await CdpSession.connect(page?.webSocketDebuggerUrl ?? wsUrl);
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1200,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // 1. Discover with category cards
    await session.send("Page.navigate", { url: `${BASE}/` });
    await delay(1200);
    await shot(session, "01-discover-category-cards.png");

    // 2. Agent402 advertised services
    await session.send("Page.navigate", {
      url: `${BASE}/discover/${encodeURIComponent(AGENT402_KEY)}`,
    });
    await delay(1100);
    await shot(session, "02-agent402-advertised-services.png");

    // 3. Guided multi-turn conversation
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1000);
    await evalInPage(
      session,
      `(() => {
        const ta = document.querySelector('[data-testid="task-text"]');
        if (ta) {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLTextAreaElement.prototype,
            "value"
          )?.set;
          setter?.call(ta, "Find information about a wallet on Base.");
          ta.dispatchEvent(new Event("input", { bubbles: true }));
        }
        document.querySelector('[data-testid="task-submit"]')?.click();
        return true;
      })()`,
    );
    await waitForResult(session);
    await delay(800);
    await shot(session, "03-guided-conversation.png");

    // Continue with address → proposal
    await evalInPage(
      session,
      `(() => {
        const ta = document.querySelector('[data-testid="task-text"]');
        if (ta) {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLTextAreaElement.prototype,
            "value"
          )?.set;
          setter?.call(ta, "0x1111111111111111111111111111111111111111");
          ta.dispatchEvent(new Event("input", { bubbles: true }));
        }
        const addr = document.querySelector('[data-testid="task-wallet-address"]');
        if (addr) {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value"
          )?.set;
          setter?.call(addr, "0x1111111111111111111111111111111111111111");
          addr.dispatchEvent(new Event("input", { bubbles: true }));
        }
        document.querySelector('[data-testid="task-continue"]')?.click()
          || document.querySelector('[data-testid="task-prepare"]')?.click();
        return true;
      })()`,
    );
    for (let i = 0; i < 40; i++) {
      const ready = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="task-result-ok"], [data-testid="application-hire-review"]'))`,
      );
      if (ready) break;
      await delay(400);
    }
    await shot(session, "04-hire-proposal-payment-review.png");

    // 5–6. Mock wallet + execution (Jambo prep)
    await session.send("Page.navigate", {
      url: `${BASE}/hire?example=protocol-demo`,
    });
    await delay(1000);
    await evalInPage(
      session,
      `document.querySelector('[data-testid="task-submit"]')?.click()`,
    );
    for (let i = 0; i < 40; i++) {
      const ready = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="mock-browser-payment"], [data-testid="task-result-ok"]'))`,
      );
      if (ready) break;
      await delay(400);
    }
    await evalInPage(
      session,
      `document.querySelector('[data-testid="mock-browser-payment"]')?.scrollIntoView({block:'start'})`,
    );
    await delay(500);
    await shot(session, "05-mock-wallet-connection.png");

    await evalInPage(
      session,
      `(() => {
        document.querySelector('[data-testid="mock-wallet-connect"]')?.click();
        return true;
      })()`,
    );
    await delay(400);
    await evalInPage(
      session,
      `(() => {
        const box = document.querySelector('[data-testid="mock-payment-approve"]');
        if (box && !box.checked) box.click();
        document.querySelector('[data-testid="mock-payment-execute"]')?.click();
        return true;
      })()`,
    );
    for (let i = 0; i < 30; i++) {
      const ready = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="mock-payment-result"]'))`,
      );
      if (ready) break;
      await delay(300);
    }
    await evalInPage(
      session,
      `document.querySelector('[data-testid="mock-payment-result"]')?.scrollIntoView({block:'center'})`,
    );
    await delay(400);
    await shot(session, "06-mock-authorization-execution.png");

    // 7. How it works workflow
    await session.send("Page.navigate", { url: `${BASE}/how-it-works` });
    await delay(900);
    await shot(session, "07-how-it-works-workflow.png");

    console.log("D11.4-C screenshots complete");
  } finally {
    session?.close();
    chromeProc?.kill("SIGTERM");
    nextProc?.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
