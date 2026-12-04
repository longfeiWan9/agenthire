/**
 * D13.5-A Task B — Actual product-UI browser journey (not proof button).
 *
 * Hire page → Agent402 json-validation → payment panel → scoped offline
 * prep → isolated EIP-1193 sign → complete + live settlement verifier.
 *
 * OFFLINE_FIXTURE / ISOLATED_TEST_SIGNING / GATE_CLOSED /
 * NO_MAINNET_PAYMENT / NO_PROOF_BUTTON
 *
 * Evidence method: ACTUAL_BROWSER_INTERACTION (Chrome headless CDP).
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
const OUT = join(REPO, "docs/day13/evidence/d135a");
const BASE = process.env.D135A_BASE_URL ?? "http://127.0.0.1:3017";
const CDP_PORT = Number(process.env.D135A_CDP_PORT ?? "9235");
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

async function waitForHttp(url: string, attempts = 80): Promise<number> {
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

async function runAgent402ProductUiJourney(
  session: CdpSession,
): Promise<JourneyResult> {
  const signals: string[] = [];
  try {
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1500);

    const hasConsole = await evalInPage(
      session,
      `Boolean(document.querySelector('[data-testid="task-console"]'))`,
    );
    if (!hasConsole) throw new Error("Hire Assistant not found");
    signals.push("task-console");

    // Product UI: json-validation example (Agent402) — not proof button.
    await evalInPage(
      session,
      `(() => {
        document.querySelector('[data-testid="example-json-validation"]')?.click();
        return true;
      })()`,
    );
    await delay(500);

    const primed = await evalInPage(
      session,
      `Boolean(document.querySelector('[data-testid="task-text"]')?.value?.trim())`,
    );
    if (!primed) throw new Error("json-validation example did not populate");
    signals.push("example-json-validation");

    await evalInPage(
      session,
      `document.querySelector('[data-testid="task-submit"]')?.click()`,
    );

    for (let i = 0; i < 50; i++) {
      const ready = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="browser-wallet-payment"]'))`,
      );
      if (ready) break;
      const state = (await evalInPage(
        session,
        `({
          continueBtn: Boolean(document.querySelector('[data-testid="task-continue"]')),
          result: Boolean(document.querySelector('[data-testid="task-result-ok"], [data-testid="application-hire-review"]')),
          transcript: (document.querySelector('[data-testid="hire-chat-transcript"]')?.textContent || '').slice(0, 200),
        })`,
      )) as {
        continueBtn: boolean;
        result: boolean;
        transcript: string;
      };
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
                if (/schema/i.test(transcript)) {
                  value = JSON.stringify({
                    type: 'object',
                    required: ['ping'],
                    properties: { ping: { type: 'string' } },
                  });
                } else if (/data|json/i.test(transcript)) {
                  value = JSON.stringify({ ping: 'd135a-browser' });
                } else {
                  value = JSON.stringify({ ping: 'd135a-browser' });
                }
                desc?.set?.call(ta, value);
                ta.dispatchEvent(new Event('input', { bubbles: true }));
              }
            }
            document.querySelector('[data-testid="task-continue"]')?.click();
            return true;
          })()`,
        );
        await delay(800);
        continue;
      }
      await delay(400);
    }

    const panel = (await evalInPage(
      session,
      `(() => {
        const el = document.querySelector('[data-testid="browser-wallet-payment"]');
        const auth = document.querySelector('[data-testid="browser-wallet-authorize"]');
        const scopedPrep = document.querySelector(
          '[data-testid="browser-wallet-scoped-offline-prep"]',
        );
        const proof = document.querySelector(
          '[data-testid="browser-wallet-handler-chain-prove"]',
        );
        return {
          panel: Boolean(el),
          pathKind: el?.getAttribute('data-path-kind') || null,
          scopedMainnet: el?.getAttribute('data-scoped-mainnet') || null,
          chainId: el?.getAttribute('data-required-chain-id') || null,
          authorizeDisabled: auth instanceof HTMLButtonElement ? auth.disabled : null,
          authorizeLabel: auth?.textContent?.trim()?.slice(0, 80) || null,
          scopedPrepPresent: Boolean(scopedPrep),
          proofInPrimary: Boolean(
            document.querySelector(
              '[data-testid="browser-wallet-scoped-primary-actions"] [data-testid="browser-wallet-handler-chain-prove"]',
            ),
          ),
          proofExists: Boolean(proof),
          mode: el?.getAttribute('data-execution-mode') || null,
        };
      })()`,
    )) as {
      panel: boolean;
      pathKind: string | null;
      scopedMainnet: string | null;
      chainId: string | null;
      authorizeDisabled: boolean | null;
      authorizeLabel: string | null;
      scopedPrepPresent: boolean;
      proofInPrimary: boolean;
      proofExists: boolean;
      mode: string | null;
    };

    if (!panel.panel) throw new Error("browser-wallet-payment panel missing");
    signals.push(`pathKind=${panel.pathKind}`);
    signals.push(`scopedMainnet=${panel.scopedMainnet}`);
    signals.push(`chainId=${panel.chainId}`);
    signals.push(`mode=${panel.mode}`);
    signals.push(`authorizeDisabled=${panel.authorizeDisabled}`);
    signals.push(`scopedPrepPresent=${panel.scopedPrepPresent}`);
    signals.push(`proofInPrimary=${panel.proofInPrimary}`);

    if (panel.pathKind !== "agent402-draft") {
      throw new Error(`expected agent402-draft got ${panel.pathKind}`);
    }
    if (panel.scopedMainnet !== "true") {
      throw new Error("expected scoped Mainnet panel");
    }
    if (panel.chainId !== "8453") {
      throw new Error(`expected chain 8453 got ${panel.chainId}`);
    }
    if (panel.authorizeDisabled !== true) {
      throw new Error("Authorize must remain disabled");
    }
    if (!panel.authorizeLabel?.includes("NOT_EXECUTABLE")) {
      throw new Error("Authorize label must say NOT_EXECUTABLE");
    }
    if (!panel.scopedPrepPresent) {
      throw new Error("scoped product-UI prep button missing");
    }
    if (panel.proofInPrimary) {
      throw new Error("proof button must not be in primary scoped actions");
    }

    // Product UI journey — scoped prep (not proof button / not offline harness alone).
    await evalInPage(
      session,
      `document.querySelector('[data-testid="browser-wallet-scoped-offline-prep"]')?.click()`,
    );

    let prepOk = false;
    for (let i = 0; i < 60; i++) {
      const state = (await evalInPage(
        session,
        `(() => {
          const el = document.querySelector('[data-testid="browser-wallet-scoped-roundtrip"]');
          if (!el) return { present: false };
          return {
            present: true,
            phase: el.getAttribute('data-phase'),
            chainId: el.getAttribute('data-chain-id'),
            experimentId: el.getAttribute('data-experiment-id'),
            text: (el.textContent || '').slice(0, 500),
          };
        })()`,
      )) as {
        present: boolean;
        phase?: string;
        chainId?: string | null;
        experimentId?: string | null;
        text?: string;
      };
      if (state.present && state.phase === "prepared") {
        prepOk = true;
        signals.push(`prepPhase=${state.phase}`);
        signals.push(`prepChainId=${state.chainId}`);
        signals.push(`experimentId=${state.experimentId}`);
        if (state.chainId !== "8453") {
          throw new Error("scoped prep must bind chain 8453");
        }
        if (
          state.experimentId !== "agent402-mainnet-json-validation"
        ) {
          throw new Error("unexpected experimentId");
        }
        break;
      }
      if (state.present && state.phase === "error") {
        throw new Error(`scoped prep error: ${state.text}`);
      }
      await delay(500);
    }
    if (!prepOk) throw new Error("scoped prep did not reach prepared");

    await evalInPage(
      session,
      `document.querySelector('[data-testid="browser-wallet-scoped-offline-sign-complete"]')?.click()`,
    );

    let completeOk = false;
    for (let i = 0; i < 80; i++) {
      const state = (await evalInPage(
        session,
        `(() => {
          const el = document.querySelector('[data-testid="browser-wallet-scoped-roundtrip"]');
          if (!el) return { present: false };
          return {
            present: true,
            ok: el.getAttribute('data-ok'),
            phase: el.getAttribute('data-phase'),
            settlementSource: el.getAttribute('data-settlement-source'),
            text: (el.textContent || '').slice(0, 600),
          };
        })()`,
      )) as {
        present: boolean;
        ok?: string;
        phase?: string;
        settlementSource?: string | null;
        text?: string;
      };
      if (state.present && state.phase === "completed" && state.ok === "true") {
        completeOk = true;
        signals.push(`completeOk=${state.ok}`);
        signals.push(`settlementSource=${state.settlementSource}`);
        if (state.settlementSource !== "live-readonly") {
          throw new Error("expected live-readonly settlement source");
        }
        if (!state.text?.includes("cryptoVerified=true")) {
          throw new Error("cryptoVerified expected true in UI");
        }
        if (!state.text?.includes("silentJamboFallback=false")) {
          throw new Error("silentJamboFallback must be false");
        }
        break;
      }
      if (state.present && state.phase === "error") {
        throw new Error(`scoped complete error: ${state.text}`);
      }
      await delay(500);
    }
    if (!completeOk) throw new Error("scoped complete did not succeed");

    const shot = await screenshot(
      session,
      "d135a-agent402-product-ui-final.png",
    );
    signals.push("screenshot=d135a-agent402-product-ui-final.png");
    signals.push("proofButtonNotUsed=true");

    return {
      id: "d135a-agent402-product-ui-scoped-offline",
      evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
      ok: true,
      signals,
      screenshot: shot,
    };
  } catch (err) {
    try {
      await screenshot(session, "d135a-agent402-product-ui-failure.png");
    } catch {
      /* ignore */
    }
    return {
      id: "d135a-agent402-product-ui-scoped-offline",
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
    "--user-data-dir=/tmp/agenthire-d135a-chrome",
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

    const result = await runAgent402ProductUiJourney(session);
    session.close();

    const summary = {
      ok: result.ok,
      mode: "D135A_PRODUCT_UI_BROWSER_JOURNEY",
      baseUrl: BASE,
      evidenceMethod: result.evidenceMethod,
      proofButtonUsed: false,
      offlineHelperAlone: false,
      livePayment: false,
      mainnetPaymentAuthorized: false,
      result,
      capturedAt: new Date().toISOString(),
      capturedAtAsiaShanghai: new Date().toLocaleString("en-US", {
        timeZone: "Asia/Shanghai",
      }),
    };
    writeFileSync(
      join(OUT, "browser-journey.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
    );
    console.log(JSON.stringify(summary, null, 2));
    if (!result.ok) process.exitCode = 1;
  } finally {
    chromeProc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
