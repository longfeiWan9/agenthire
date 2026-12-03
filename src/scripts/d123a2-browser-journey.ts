/**
 * D12.3-A2 — Browser journey proving live UI path surface on running Next.
 * Assess only — NO real wallet signing, NO paid request.
 *
 * Evidence method: ACTUAL_BROWSER_INTERACTION (Chrome headless CDP).
 * GATE_CLOSED / CREDENTIAL_FREE / NO_LIVE_PAYMENT
 */

import { spawn, type ChildProcess } from "node:child_process";
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  createWriteStream,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const REPO = process.cwd();
const OUT = join(REPO, "docs/day12/evidence/d123a2");
const BASE = process.env.D123A2_BASE_URL ?? "http://127.0.0.1:3016";
const CDP_PORT = Number(process.env.D123A2_CDP_PORT ?? "9226");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type JourneyResult = {
  readonly id: string;
  readonly evidenceMethod: "ACTUAL_BROWSER_INTERACTION";
  readonly ok: boolean;
  readonly signals: readonly string[];
  readonly screenshot?: string;
  readonly error?: string;
};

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
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(payload);
    });
  }

  close(): void {
    this.ws.close();
  }
}

async function waitForHttp(url: string, attempts = 60): Promise<number> {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      return res.status;
    } catch {
      await delay(500);
    }
  }
  throw new Error(`timeout waiting for ${url}`);
}

async function evalInPage(
  session: CdpSession,
  expression: string,
): Promise<unknown> {
  const result = await session.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  const remote = result.result as {
    value?: unknown;
    exceptionDetails?: unknown;
  };
  if (remote?.exceptionDetails) {
    throw new Error(
      `page eval failed: ${JSON.stringify(remote.exceptionDetails)}`,
    );
  }
  return remote?.value;
}

async function screenshot(session: CdpSession, name: string): Promise<string> {
  mkdirSync(OUT, { recursive: true });
  const shot = await session.send("Page.captureScreenshot", { format: "png" });
  const path = join(OUT, name);
  writeFileSync(path, Buffer.from(String(shot.data), "base64"));
  return path;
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
  const primed = await evalInPage(
    session,
    `Boolean(document.querySelector('[data-testid="task-text"]')?.value?.trim())`,
  );
  if (!primed) throw new Error("example did not populate hire input");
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
        prepare: Boolean(document.querySelector('[data-testid="task-prepare"]')),
        continueBtn: Boolean(document.querySelector('[data-testid="task-continue"]')),
      })`,
    )) as { prepare: boolean; continueBtn: boolean };
    if (state.continueBtn) {
      await evalInPage(
        session,
        `(() => {
          const ta = document.querySelector('[data-testid="task-text"]');
          if (ta instanceof HTMLTextAreaElement) {
            const desc = Object.getOwnPropertyDescriptor(
              HTMLTextAreaElement.prototype,
              'value',
            );
            const transcript =
              document.querySelector('[data-testid="hire-chat-transcript"]')
                ?.textContent || '';
            let value = ta.value.trim();
            if (!value) {
              value = /address|wallet/i.test(transcript)
                ? '0x5932e2003d309d478Bc80F301faCc84e2BB2c605'
                : 'continue jambo protocol demo';
              desc?.set?.call(ta, value);
              ta.dispatchEvent(new Event('input', { bubbles: true }));
            }
          }
          document.querySelector('[data-testid="task-continue"]')?.click();
          return true;
        })()`,
      );
      await delay(700);
      continue;
    }
    if (state.prepare) {
      await evalInPage(
        session,
        `document.querySelector('[data-testid="task-prepare"]')?.click()`,
      );
      await delay(500);
      continue;
    }
    await delay(400);
  }
  throw new Error("browser-wallet-payment panel missing");
}

async function runLiveUiPathJourney(session: CdpSession): Promise<JourneyResult> {
  const signals: string[] = [];
  try {
    await advanceHireToWalletPanel(session);
    signals.push("panel-ready");

    const panel = (await evalInPage(
      session,
      `(() => {
        const el = document.querySelector('[data-testid="browser-wallet-payment"]');
        const assess = document.querySelector('[data-testid="browser-wallet-live-path-assess"]');
        const auth = document.querySelector('[data-testid="browser-wallet-authorize"]');
        const instructions = document.querySelector(
          '[data-testid="browser-wallet-po-connect-instructions"]',
        );
        return {
          panel: Boolean(el),
          source: el?.getAttribute('data-wallet-source') || null,
          wired: el?.getAttribute('data-live-ui-path-wired') || null,
          beyondFixture: el?.getAttribute('data-beyond-fixture') || null,
          steps: el?.getAttribute('data-live-ui-path-steps') || null,
          mode: el?.getAttribute('data-execution-mode') || null,
          assessPresent: Boolean(assess),
          authorizeDisabled:
            auth instanceof HTMLButtonElement ? auth.disabled : null,
          authorizeText: auth?.textContent?.trim() || null,
          hasPoInstructions: Boolean(instructions),
        };
      })()`,
    )) as {
      panel: boolean;
      source: string | null;
      wired: string | null;
      beyondFixture: string | null;
      steps: string | null;
      mode: string | null;
      assessPresent: boolean;
      authorizeDisabled: boolean | null;
      authorizeText: string | null;
      hasPoInstructions: boolean;
    };

    if (!panel.panel) throw new Error("panel missing");
    if (panel.source !== "eip1193") throw new Error("expected eip1193 source");
    if (panel.wired !== "true") throw new Error("live UI path not wired");
    if (panel.beyondFixture !== "true") {
      throw new Error("beyondFixture must be true");
    }
    if (panel.steps !== "16") throw new Error("expected 16 live UI path steps");
    if (panel.mode !== "architecture-a-live-ui-path-gated") {
      throw new Error(`unexpected mode ${panel.mode}`);
    }
    if (!panel.assessPresent) throw new Error("live path assess button missing");
    if (panel.authorizeDisabled !== true) {
      throw new Error("authorize must remain disabled");
    }
    if (!panel.hasPoInstructions) {
      throw new Error("PO connect instructions missing");
    }

    signals.push(`source=${panel.source}`);
    signals.push(`wired=${panel.wired}`);
    signals.push(`beyondFixture=${panel.beyondFixture}`);
    signals.push(`steps=${panel.steps}`);
    signals.push(`mode=${panel.mode}`);
    signals.push(`authorizeDisabled=${panel.authorizeDisabled}`);
    signals.push("po-connect-instructions-present");

    await evalInPage(
      session,
      `document.querySelector('[data-testid="browser-wallet-live-path-assess"]')?.click()`,
    );

    let assessed = false;
    for (let i = 0; i < 40; i++) {
      const state = (await evalInPage(
        session,
        `(() => {
          const el = document.querySelector('[data-testid="browser-wallet-live-path-result"]');
          if (!el) return { present: false };
          return {
            present: true,
            ok: el.getAttribute('data-ok'),
            beyondFixture: el.getAttribute('data-beyond-fixture'),
            authorizeDisabled: el.getAttribute('data-authorize-disabled'),
            livePayment: el.getAttribute('data-live-payment'),
            signed: el.getAttribute('data-signed'),
            stepCount: el.getAttribute('data-step-count'),
            text: (el.textContent || '').slice(0, 400),
          };
        })()`,
      )) as {
        present: boolean;
        ok?: string;
        beyondFixture?: string;
        authorizeDisabled?: string;
        livePayment?: string;
        signed?: string;
        stepCount?: string;
        text?: string;
      };
      if (state.present && state.ok === "true") {
        assessed = true;
        signals.push(`assessOk=${state.ok}`);
        signals.push(`assessBeyondFixture=${state.beyondFixture}`);
        signals.push(`assessAuthorizeDisabled=${state.authorizeDisabled}`);
        signals.push(`assessLivePayment=${state.livePayment}`);
        signals.push(`assessSigned=${state.signed}`);
        signals.push(`assessStepCount=${state.stepCount}`);
        if (state.livePayment !== "false" || state.signed !== "false") {
          throw new Error("assess must keep livePayment/signed false");
        }
        if (state.stepCount !== "16") {
          throw new Error("assess stepCount must be 16");
        }
        break;
      }
      if (state.present && state.ok === "false") {
        throw new Error(`live path assess failed: ${state.text}`);
      }
      await delay(400);
    }
    if (!assessed) throw new Error("live path assess result missing");

    signals.push("live-ui-path-beyond-fixture-PASS");
    signals.push("authorize-disabled-PASS");
    signals.push("liveVerified=false");
    signals.push("signed=false");

    const shot = await screenshot(session, "d123a2-live-ui-path.png");
    return {
      id: "d123a2-live-ui-path-assess",
      evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
      ok: true,
      signals,
      screenshot: shot,
    };
  } catch (err) {
    return {
      id: "d123a2-live-ui-path-assess",
      evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
      ok: false,
      signals,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(CHROME)) {
    throw new Error(`Chrome not found at ${CHROME}`);
  }

  await waitForHttp(BASE);

  const chromeArgs = [
    `--remote-debugging-port=${CDP_PORT}`,
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--user-data-dir=/tmp/agenthire-d123a2-chrome",
    "about:blank",
  ];
  const chromeProc: ChildProcess = spawn(CHROME, chromeArgs, {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chromeLog = createWriteStream(join(OUT, "chrome.log"));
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
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("no CDP page target");
    }

    const session = await CdpSession.connect(pageTarget.webSocketDebuggerUrl);
    await session.send("Page.enable");
    await session.send("Runtime.enable");

    const result = await runLiveUiPathJourney(session);
    session.close();

    const summary = {
      ok: result.ok,
      allCriticalOk: result.ok,
      results: [result],
      baseUrl: BASE,
      provesLiveUiPathBeyondFixture: result.ok,
      livePayment: false,
      signed: false,
      gateOpen: false,
      at: new Date().toISOString(),
    };
    writeFileSync(
      join(OUT, "browser-journey.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
    );
    console.log(JSON.stringify(summary));
    if (!result.ok) process.exitCode = 1;
  } finally {
    chromeProc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
