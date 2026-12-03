/**
 * D12.3-B Stage B1 — Browser journey proving handler-chain surface on Next.
 * Prove handler chain + Authorize disabled — NO real wallet signing, NO paid.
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
const OUT = join(REPO, "docs/day12/evidence/d123b");
const BASE = process.env.D123B_BASE_URL ?? "http://127.0.0.1:3017";
const CDP_PORT = Number(process.env.D123B_CDP_PORT ?? "9227");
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
      this.ws.send(payload);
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
  const remote = result.result as { value?: unknown; exceptionDetails?: unknown };
  if (remote.exceptionDetails) {
    throw new Error(`page eval failed: ${JSON.stringify(remote.exceptionDetails)}`);
  }
  return remote.value;
}

async function screenshot(session: CdpSession, name: string): Promise<string> {
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
  });
  const data = String(result.data ?? "");
  const path = join(OUT, name);
  writeFileSync(path, Buffer.from(data, "base64"));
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

async function runHandlerChainJourney(session: CdpSession): Promise<JourneyResult> {
  const signals: string[] = [];
  try {
    await advanceHireToWalletPanel(session);
    signals.push("panel-ready");

    const panel = (await evalInPage(
      session,
      `(() => {
        const el = document.querySelector('[data-testid="browser-wallet-payment"]');
        const prove = document.querySelector('[data-testid="browser-wallet-handler-chain-prove"]');
        const auth = document.querySelector('[data-testid="browser-wallet-authorize"]');
        const poStatus = document.querySelector('[data-testid="browser-wallet-po-connect-status"]');
        return {
          panel: Boolean(el),
          source: el?.getAttribute('data-wallet-source') || null,
          beyondAssessor: el?.getAttribute('data-beyond-assessor') || null,
          handlerWired: el?.getAttribute('data-handler-chain-wired') || null,
          handlerCount: el?.getAttribute('data-handler-chain-count') || null,
          authorizeDisabledAttr: el?.getAttribute('data-authorize-disabled') || null,
          poConnect: el?.getAttribute('data-po-wallet-connect') || null,
          provePresent: Boolean(prove),
          authorizeDisabled:
            auth instanceof HTMLButtonElement ? auth.disabled : null,
          authorizeText: auth?.textContent?.trim() || null,
          hasPoStatus: Boolean(poStatus),
        };
      })()`,
    )) as {
      panel: boolean;
      source: string | null;
      beyondAssessor: string | null;
      handlerWired: string | null;
      handlerCount: string | null;
      authorizeDisabledAttr: string | null;
      poConnect: string | null;
      provePresent: boolean;
      authorizeDisabled: boolean | null;
      authorizeText: string | null;
      hasPoStatus: boolean;
    };

    if (!panel.panel) throw new Error("panel missing");
    if (panel.source !== "eip1193") throw new Error("expected eip1193 source");
    if (panel.beyondAssessor !== "true") {
      throw new Error("beyondAssessor must be true");
    }
    if (panel.handlerWired !== "true") {
      throw new Error("handler chain not wired");
    }
    if (panel.handlerCount !== "7") {
      throw new Error("expected 7 handler-chain links");
    }
    if (panel.poConnect !== "accepted") {
      throw new Error("PO wallet connect must be marked accepted");
    }
    if (!panel.provePresent) throw new Error("handler-chain prove button missing");
    if (panel.authorizeDisabled !== true) {
      throw new Error("authorize must remain disabled");
    }
    if (!panel.hasPoStatus) throw new Error("PO connect status missing");

    signals.push(`source=${panel.source}`);
    signals.push(`beyondAssessor=${panel.beyondAssessor}`);
    signals.push(`handlerWired=${panel.handlerWired}`);
    signals.push(`handlerCount=${panel.handlerCount}`);
    signals.push(`poConnect=${panel.poConnect}`);
    signals.push(`authorizeDisabled=${panel.authorizeDisabled}`);

    await evalInPage(
      session,
      `document.querySelector('[data-testid="browser-wallet-handler-chain-prove"]')?.click()`,
    );

    let proved = false;
    for (let i = 0; i < 60; i++) {
      const state = (await evalInPage(
        session,
        `(() => {
          const el = document.querySelector('[data-testid="browser-wallet-handler-chain-result"]');
          if (!el) return { present: false };
          return {
            present: true,
            ok: el.getAttribute('data-ok'),
            beyondAssessor: el.getAttribute('data-beyond-assessor'),
            assessorAlone: el.getAttribute('data-assessor-alone'),
            authorizeDisabled: el.getAttribute('data-authorize-disabled'),
            realWallet: el.getAttribute('data-real-wallet-typed-data-issued'),
            signatureRequested: el.getAttribute('data-signature-requested'),
            livePayment: el.getAttribute('data-live-payment'),
            signed: el.getAttribute('data-signed'),
            handlerCount: el.getAttribute('data-handler-count'),
            text: (el.textContent || '').slice(0, 400),
          };
        })()`,
      )) as {
        present: boolean;
        ok?: string;
        beyondAssessor?: string;
        assessorAlone?: string;
        authorizeDisabled?: string;
        realWallet?: string;
        signatureRequested?: string;
        livePayment?: string;
        signed?: string;
        handlerCount?: string;
        text?: string;
      };
      if (state.present && state.ok === "true") {
        proved = true;
        signals.push(`proveOk=${state.ok}`);
        signals.push(`proveBeyondAssessor=${state.beyondAssessor}`);
        signals.push(`proveAssessorAlone=${state.assessorAlone}`);
        signals.push(`proveAuthorizeDisabled=${state.authorizeDisabled}`);
        signals.push(`proveRealWalletTypedDataIssued=${state.realWallet}`);
        signals.push(`proveSignatureRequested=${state.signatureRequested}`);
        signals.push(`proveLivePayment=${state.livePayment}`);
        signals.push(`proveSigned=${state.signed}`);
        signals.push(`proveHandlerCount=${state.handlerCount}`);
        if (
          state.beyondAssessor !== "true" ||
          state.assessorAlone !== "false" ||
          state.livePayment !== "false" ||
          state.signed !== "false" ||
          state.realWallet !== "false" ||
          state.signatureRequested !== "false"
        ) {
          throw new Error("handler-chain proof integrity flags failed");
        }
        if (state.handlerCount !== "7") {
          throw new Error("prove handlerCount must be 7");
        }
        break;
      }
      if (state.present && state.ok === "false") {
        throw new Error(`handler-chain prove failed: ${state.text}`);
      }
      await delay(400);
    }
    if (!proved) throw new Error("handler-chain prove result missing");

    signals.push("handler-chain-beyond-assessor-PASS");
    signals.push("authorize-disabled-PASS");
    signals.push("realWalletTypedDataIssued=false");
    signals.push("signed=false");
    signals.push("livePayment=false");

    const shot = await screenshot(session, "b1-handler-chain.png");
    return {
      id: "d123b-handler-chain-prove",
      evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
      ok: true,
      signals,
      screenshot: shot,
    };
  } catch (err) {
    return {
      id: "d123b-handler-chain-prove",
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
    "--user-data-dir=/tmp/agenthire-d123b-chrome",
    "about:blank",
  ];
  const chromeProc: ChildProcess = spawn(CHROME, chromeArgs, {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chromeLog = createWriteStream(join(OUT, "b1-chrome.log"));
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

    const result = await runHandlerChainJourney(session);
    session.close();

    const summary = {
      ok: result.ok,
      allCriticalOk: result.ok,
      results: [result],
      baseUrl: BASE,
      provesHandlerChainBeyondAssessor: result.ok,
      authorizeDisabled: true,
      realWalletTypedDataIssued: false,
      livePayment: false,
      signed: false,
      gateOpen: false,
      at: new Date().toISOString(),
    };
    writeFileSync(
      join(OUT, "b1-browser-journey.json"),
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
