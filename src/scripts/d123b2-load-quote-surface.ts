/**
 * D12.3-B2 Task F — Load final fresh quote into the running app and capture
 * the confirmation surface. Does NOT confirm terms, does NOT authorize,
 * does NOT sign, does NOT pay.
 */

import { spawn, type ChildProcess } from "node:child_process";
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  createWriteStream,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const REPO = process.cwd();
const OUT = join(REPO, "docs/day12/evidence/d123b");
const BASE = process.env.D123B2_BASE_URL ?? "http://127.0.0.1:3017";
const CDP_PORT = Number(process.env.D123B2_CDP_PORT ?? "9229");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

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
      const timer = setTimeout(
        () => reject(new Error(`CDP timeout: ${method}`)),
        20_000,
      );
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.ws.close();
  }
}

async function waitForHttp(url: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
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

async function evalInPage(
  session: CdpSession,
  expression: string,
): Promise<unknown> {
  const result = await session.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  const remote = result.result as {
    value?: unknown;
    exceptionDetails?: unknown;
  };
  if (remote.exceptionDetails) {
    throw new Error(`page eval failed: ${JSON.stringify(remote.exceptionDetails)}`);
  }
  return remote.value;
}

async function advanceHireToWalletPanel(session: CdpSession): Promise<void> {
  await session.send("Page.navigate", { url: `${BASE}/hire` });
  await delay(1200);
  const hasConsole = await evalInPage(
    session,
    `Boolean(document.querySelector('[data-testid="task-console"]'))`,
  );
  if (!hasConsole) throw new Error("Hire Assistant not found");
  await evalInPage(
    session,
    `(() => {
      document.querySelector('input[name="hire-mode"][value="scripted"]')?.click();
      document.querySelector('[data-testid="example-protocol-demo"]')?.click();
      return true;
    })()`,
  );
  await delay(700);
  await evalInPage(
    session,
    `document.querySelector('[data-testid="task-submit"]')?.click()`,
  );
  for (let i = 0; i < 40; i++) {
    const ready = await evalInPage(
      session,
      `Boolean(document.querySelector('[data-testid="browser-wallet-payment"]'))`,
    );
    if (ready) return;
    const state = (await evalInPage(
      session,
      `({
        continueBtn: Boolean(document.querySelector('[data-testid="task-continue"]')),
      })`,
    )) as { continueBtn: boolean };
    if (state.continueBtn) {
      await evalInPage(
        session,
        `(() => {
          const ta = document.querySelector('[data-testid="task-text"]');
          if (ta instanceof HTMLTextAreaElement && !ta.value.trim()) {
            const desc = Object.getOwnPropertyDescriptor(
              HTMLTextAreaElement.prototype,
              'value',
            );
            desc?.set?.call(ta, 'continue jambo protocol demo');
            ta.dispatchEvent(new Event('input', { bubbles: true }));
          }
          document.querySelector('[data-testid="task-continue"]')?.click();
          return true;
        })()`,
      );
      await delay(700);
      continue;
    }
    await delay(400);
  }
  throw new Error("browser-wallet-payment panel missing");
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}`);
  await waitForHttp(BASE);

  const chromeProc: ChildProcess = spawn(
    CHROME,
    [
      `--remote-debugging-port=${CDP_PORT}`,
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--user-data-dir=/tmp/agenthire-d123b2-chrome",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const chromeLog = createWriteStream(join(OUT, "b2-chrome-load-quote.log"));
  chromeProc.stdout?.pipe(chromeLog);
  chromeProc.stderr?.pipe(chromeLog);

  try {
    let wsUrl: string | null = null;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
        const json = (await res.json()) as { webSocketDebuggerUrl?: string };
        wsUrl = json.webSocketDebuggerUrl ?? null;
        if (wsUrl) break;
      } catch {
        /* retry */
      }
      await delay(250);
    }
    if (!wsUrl) throw new Error("CDP websocket unavailable");
    const listRes = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = (await listRes.json()) as {
      webSocketDebuggerUrl?: string;
      type?: string;
    }[];
    const pageTarget =
      targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ??
      targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) throw new Error("no CDP page target");

    const session = await CdpSession.connect(pageTarget.webSocketDebuggerUrl);
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await advanceHireToWalletPanel(session);

    const loadBtn = await evalInPage(
      session,
      `Boolean(document.querySelector('[data-testid="browser-wallet-load-fresh-quote"]'))`,
    );
    if (!loadBtn) throw new Error("Load fresh live quote button missing");

    await evalInPage(
      session,
      `document.querySelector('[data-testid="browser-wallet-load-fresh-quote"]')?.click()`,
    );

    let surface: Record<string, unknown> | null = null;
    for (let i = 0; i < 60; i++) {
      const state = (await evalInPage(
        session,
        `(() => {
          const ctx = document.querySelector('[data-testid="browser-wallet-live-auth-context"]');
          const terms = document.querySelector('[data-testid="browser-wallet-live-auth-terms"]');
          const confirm = document.querySelector('[data-testid="browser-wallet-confirm-fresh-terms"]');
          const auth = document.querySelector('[data-testid="browser-wallet-authorize"]');
          if (!ctx) return { present: false };
          return {
            present: true,
            confirmationRequired: ctx.getAttribute('data-confirmation-required'),
            executableSigningIssued: ctx.getAttribute('data-executable-signing-issued'),
            termsText: (terms?.textContent || '').trim(),
            confirmPresent: Boolean(confirm),
            confirmDisabled: confirm instanceof HTMLButtonElement ? confirm.disabled : null,
            authorizeDisabled: auth instanceof HTMLButtonElement ? auth.disabled : null,
            authorizeText: (auth?.textContent || '').trim(),
          };
        })()`,
      )) as Record<string, unknown>;
      if (state.present) {
        surface = state;
        break;
      }
      await delay(400);
    }
    if (!surface) throw new Error("confirmation surface not present after quote load");

    const shot = await session.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(
      join(OUT, "b2-confirmation-surface.png"),
      Buffer.from(String(shot.data ?? ""), "base64"),
    );

    // Prefer server-written authorization context if present.
    const ctxPath = join(OUT, "b2-authorization-context.json");
    const quotePath = join(OUT, "b2-final-quote.json");
    const context = existsSync(ctxPath)
      ? JSON.parse(readFileSync(ctxPath, "utf8"))
      : null;
    const quote = existsSync(quotePath)
      ? JSON.parse(readFileSync(quotePath, "utf8"))
      : null;

    const summary = {
      ok: true,
      mode: "D12.3-B2_LOAD_QUOTE_SURFACE",
      baseUrl: BASE,
      headNote: "running app must match committed B2 HEAD",
      unsignedChallengeUsed: true,
      confirmed: false,
      executableSigningIssued: false,
      signed: false,
      paid: false,
      gateOpenExpected: false,
      surface,
      context,
      quoteMeta: quote
        ? {
            timestampIso: quote.timestampIso,
            timestampCst: quote.timestampCst,
            amountAtomic: quote.quote?.amountAtomic,
            wirePayTo: quote.quote?.wirePayTo,
            wireAsset: quote.quote?.wireAsset,
          }
        : null,
      screenshot: join(OUT, "b2-confirmation-surface.png"),
      at: new Date().toISOString(),
      stop: "AWAITING_PO_CONFIRMATION_OF_FRESH_TERMS",
    };
    writeFileSync(
      join(OUT, "b2-confirmation-surface.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
    );
    console.log(JSON.stringify(summary, null, 2));
    session.close();
  } finally {
    chromeProc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
