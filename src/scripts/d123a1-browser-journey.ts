/**
 * D12.3-A1 — Browser journey proving separate prep → EIP-1193 sign → complete.
 * Does NOT rely solely on actionRunBrowserX402OfflineFixtureJourney one-shot.
 *
 * Evidence method: ACTUAL_BROWSER_INTERACTION (Chrome headless CDP).
 * OFFLINE_ONLY / CREDENTIAL_FREE / NO_LIVE_PAYMENT / GATE_CLOSED /
 * ISOLATED_TEST_SIGNER / INJECTED_EIP1193_MOCK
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
const OUT = join(REPO, "docs/day12/evidence/d123a1");
const BASE = process.env.D123A1_BASE_URL ?? "http://127.0.0.1:3015";
const CDP_PORT = Number(process.env.D123A1_CDP_PORT ?? "9225");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type JourneyResult = {
  readonly id: string;
  readonly evidenceMethod: "ACTUAL_BROWSER_INTERACTION";
  readonly ok: boolean;
  readonly signals: readonly string[];
  readonly actionPaths: readonly string[];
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
  const remote = result.result as { value?: unknown; exceptionDetails?: unknown };
  if (remote?.exceptionDetails) {
    throw new Error(`page eval failed: ${JSON.stringify(remote.exceptionDetails)}`);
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
            const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
            const transcript = document.querySelector('[data-testid="hire-chat-transcript"]')?.textContent || '';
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

async function runPrepEip1193CompleteJourney(
  session: CdpSession,
): Promise<JourneyResult> {
  const signals: string[] = [];
  const actionPaths = [
    "src/ui/browser-x402-actions.ts#actionPrepareBrowserX402OfflineSigning",
    "components/BrowserWalletPaymentPanel.tsx#eth_signTypedData_v4",
    "src/ui/browser-x402-actions.ts#actionCompleteBrowserX402OfflineSigning",
  ];
  try {
    await advanceHireToWalletPanel(session);
    signals.push("panel-ready");

    const panel = (await evalInPage(
      session,
      `(() => {
        const el = document.querySelector('[data-testid="browser-wallet-payment"]');
        const prep = document.querySelector('[data-testid="browser-wallet-offline-prep"]');
        const sign = document.querySelector('[data-testid="browser-wallet-offline-sign-complete"]');
        const auth = document.querySelector('[data-testid="browser-wallet-authorize"]');
        return {
          panel: Boolean(el),
          source: el?.getAttribute('data-wallet-source') || null,
          prepPresent: Boolean(prep),
          signPresent: Boolean(sign),
          authorizeDisabled: auth instanceof HTMLButtonElement ? auth.disabled : null,
        };
      })()`,
    )) as {
      panel: boolean;
      source: string | null;
      prepPresent: boolean;
      signPresent: boolean;
      authorizeDisabled: boolean | null;
    };

    if (!panel.panel) throw new Error("panel missing");
    if (panel.source !== "eip1193") throw new Error("expected eip1193 source");
    if (!panel.prepPresent) throw new Error("prep button missing");
    if (!panel.signPresent) throw new Error("sign-complete button missing");
    if (panel.authorizeDisabled !== true) {
      throw new Error("authorize must remain disabled");
    }
    signals.push(`source=${panel.source}`);
    signals.push(`authorizeDisabled=${panel.authorizeDisabled}`);
    signals.push("prep-button");
    signals.push("sign-complete-button");

    // Stage 1 — separate prep action
    await evalInPage(
      session,
      `document.querySelector('[data-testid="browser-wallet-offline-prep"]')?.click()`,
    );

    let prepOk = false;
    for (let i = 0; i < 60; i++) {
      const state = (await evalInPage(
        session,
        `(() => {
          const el = document.querySelector('[data-testid="browser-wallet-offline-roundtrip"]');
          if (!el) return { present: false };
          return {
            present: true,
            phase: el.getAttribute('data-phase'),
            prepOk: el.getAttribute('data-prep-ok'),
            prepAction: el.getAttribute('data-prep-action'),
            text: (el.textContent || '').slice(0, 500),
          };
        })()`,
      )) as {
        present: boolean;
        phase?: string;
        prepOk?: string;
        prepAction?: string;
        text?: string;
      };
      if (state.present && state.phase === "prepared" && state.prepOk === "true") {
        prepOk = true;
        signals.push(`prepPhase=${state.phase}`);
        signals.push(`prepAction=${state.prepAction}`);
        signals.push("durableReserved-observed");
        break;
      }
      if (state.present && state.phase === "error") {
        throw new Error(`prep failed: ${state.text}`);
      }
      await delay(500);
    }
    if (!prepOk) throw new Error("prep stage did not reach prepared");

    // Stage 2 — browser EIP-1193 sign + separate complete action
    await evalInPage(
      session,
      `document.querySelector('[data-testid="browser-wallet-offline-sign-complete"]')?.click()`,
    );

    let completeOk = false;
    let cryptoVerified = false;
    let eip1193Calls = 0;
    for (let i = 0; i < 60; i++) {
      const state = (await evalInPage(
        session,
        `(() => {
          const el = document.querySelector('[data-testid="browser-wallet-offline-roundtrip"]');
          if (!el) return { present: false };
          return {
            present: true,
            phase: el.getAttribute('data-phase'),
            completeOk: el.getAttribute('data-complete-ok'),
            crypto: el.getAttribute('data-crypto-verified'),
            live: el.getAttribute('data-live-verified'),
            calls: el.getAttribute('data-eip1193-sign-calls'),
            completeAction: el.getAttribute('data-complete-action'),
            text: (el.textContent || '').slice(0, 500),
          };
        })()`,
      )) as {
        present: boolean;
        phase?: string;
        completeOk?: string;
        crypto?: string;
        live?: string;
        calls?: string;
        completeAction?: string;
        text?: string;
      };
      if (
        state.present &&
        state.phase === "completed" &&
        state.completeOk === "true"
      ) {
        completeOk = true;
        cryptoVerified = state.crypto === "true";
        eip1193Calls = Number(state.calls ?? "0");
        signals.push(`completePhase=${state.phase}`);
        signals.push(`completeAction=${state.completeAction}`);
        signals.push(`cryptoVerified=${state.crypto}`);
        signals.push(`liveVerified=${state.live}`);
        signals.push(`eip1193SignCalls=${state.calls}`);
        if (state.live !== "false") {
          throw new Error("liveVerified must stay false");
        }
        break;
      }
      if (state.present && state.phase === "error") {
        throw new Error(`sign/complete failed: ${state.text}`);
      }
      await delay(500);
    }

    if (!completeOk) throw new Error("complete stage did not succeed");
    if (!cryptoVerified) throw new Error("cryptoVerified expected true");
    if (eip1193Calls < 1) {
      throw new Error("expected ≥1 eth_signTypedData_v4 invocation");
    }

    signals.push("separate-prep-eip1193-complete-PASS");
    const shot = await screenshot(session, "d123a1-prep-eip1193-complete.png");
    return {
      id: "d123a1-prep-eip1193-complete-roundtrip",
      evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
      ok: true,
      signals,
      actionPaths,
      screenshot: shot,
    };
  } catch (err) {
    return {
      id: "d123a1-prep-eip1193-complete-roundtrip",
      evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
      ok: false,
      signals,
      actionPaths,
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
    "--user-data-dir=/tmp/agenthire-d123a1-chrome",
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

    const result = await runPrepEip1193CompleteJourney(session);
    session.close();

    const summary = {
      ok: result.ok,
      allCriticalOk: result.ok,
      results: [result],
      baseUrl: BASE,
      provesSeparatePrepEip1193Complete: result.ok,
      notOneShotOnly: true,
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
