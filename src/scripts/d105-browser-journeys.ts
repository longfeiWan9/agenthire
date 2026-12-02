/**
 * D10.5 — Actual browser journeys via Chrome DevTools Protocol.
 * OFFLINE_ONLY / CREDENTIAL_FREE / NO_OPENAI / NO_PROVIDER_IO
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
const OUT = join(REPO, "docs/day10/evidence/d105");
const BASE = process.env.D105_BASE_URL ?? "http://127.0.0.1:3010";
const CDP_PORT = Number(process.env.D105_CDP_PORT ?? "9222");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type JourneyResult = {
  readonly id: string;
  readonly evidenceMethod: "ACTUAL_BROWSER_INTERACTION";
  readonly ok: boolean;
  readonly pathKind?: string | null;
  readonly phase?: string | null;
  readonly historical?: string | null;
  readonly signals: readonly string[];
  readonly screenshot?: string;
  readonly error?: string;
};

type CdpResponse = {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
  method?: string;
  params?: Record<string, unknown>;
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
  throw new Error("CDP version endpoint not ready");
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
  const remote = result.result as
    | { value?: unknown; description?: string; subtype?: string }
    | undefined;
  if (remote?.subtype === "error") {
    throw new Error(remote.description ?? "runtime error");
  }
  return remote?.value;
}

async function screenshot(
  session: CdpSession,
  fileName: string,
): Promise<string> {
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
  });
  const data = String(result.data ?? "");
  const path = join(OUT, fileName);
  writeFileSync(path, Buffer.from(data, "base64"));
  return fileName;
}

async function runJourney(
  session: CdpSession,
  journey: {
    id: string;
    setup: string;
    expectPath?: string;
    expectHistorical?: string;
    screenshot: string;
  },
): Promise<JourneyResult> {
  const signals: string[] = [];
  try {
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1200);

    const hasConsole = await evalInPage(
      session,
      `Boolean(document.querySelector('[data-testid="task-console"]'))`,
    );
    if (!hasConsole) {
      throw new Error("Hire Assistant not found");
    }
    signals.push("task-console");

    // Load Try-it example (and optional mode). Do NOT submit in the same
    // synchronous turn — React state from applyExample must flush first
    // (D11 progressive hire UX). Presentation-stale harness fix for D11.5.
    await evalInPage(session, journey.setup);
    await delay(700);
    const primed = await evalInPage(
      session,
      `Boolean(document.querySelector('[data-testid="task-text"]')?.value?.trim())`,
    );
    if (!primed) {
      throw new Error("example did not populate hire input");
    }
    await evalInPage(
      session,
      `document.querySelector('[data-testid="task-submit"]')?.click()`,
    );

    // Progressive UX: recommendation → continue (with missing input) → prepare
    for (let i = 0; i < 24; i++) {
      const state = (await evalInPage(
        session,
        `({
          recommendation: Boolean(document.querySelector('[data-testid="hire-recommendation"]')),
          result: Boolean(document.querySelector('[data-testid="task-result-ok"], [data-testid="task-error"], [data-testid="application-hire-review"]')),
          prepare: Boolean(document.querySelector('[data-testid="task-prepare"]')),
          continueBtn: Boolean(document.querySelector('[data-testid="task-continue"]')),
          transcript: document.querySelector('[data-testid="hire-chat-transcript"]')?.textContent || ''
        })`,
      )) as {
        recommendation?: boolean;
        result?: boolean;
        prepare?: boolean;
        continueBtn?: boolean;
        transcript?: string;
      };
      if (state.result) break;
      if (state.continueBtn) {
        await evalInPage(
          session,
          `(() => {
            const ta = document.querySelector('[data-testid="task-text"]');
            if (!(ta instanceof HTMLTextAreaElement)) return false;
            const transcript = document.querySelector('[data-testid="hire-chat-transcript"]')?.textContent || '';
            const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
            if (!desc?.set) return false;
            let value = ta.value.trim();
            if (!value) {
              if (/schema/i.test(transcript)) {
                value = JSON.stringify({
                  type: 'object',
                  properties: { hello: { type: 'string' } },
                  required: ['hello'],
                });
              } else if (/json|data/i.test(transcript)) {
                value = JSON.stringify({ hello: 'world' });
              } else if (/address|wallet/i.test(transcript)) {
                value = '0x5932e2003d309d478Bc80F301faCc84e2BB2c605';
              } else {
                value = 'continue';
              }
              desc.set.call(ta, value);
              ta.dispatchEvent(new Event('input', { bubbles: true }));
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
        await delay(400);
        continue;
      }
      await delay(300);
    }

    // Wait for server action + React transition
    for (let i = 0; i < 40; i++) {
      const ready = await evalInPage(
        session,
        `Boolean(document.querySelector('[data-testid="task-result-ok"], [data-testid="task-error"], [data-testid="application-hire-review"]'))`,
      );
      if (ready) break;
      await delay(500);
    }

    const meta = (await evalInPage(
      session,
      `(() => {
        const review = document.querySelector('[data-testid="application-hire-review"]');
        const err = document.querySelector('[data-testid="task-error"]');
        if (err) return { ok: false, error: err.textContent || "error" };
        if (!review) return { ok: false, error: "no review" };
        return {
          ok: true,
          pathKind: review.getAttribute("data-path-kind"),
          phase: review.getAttribute("data-phase"),
          historical: review.getAttribute("data-historical"),
          text: (review.textContent || "").slice(0, 500),
        };
      })()`,
    )) as {
      ok: boolean;
      pathKind?: string;
      phase?: string;
      historical?: string;
      error?: string;
      text?: string;
    };

    if (!meta.ok) {
      throw new Error(meta.error ?? "journey failed");
    }
    signals.push(`pathKind=${meta.pathKind}`);
    signals.push(`phase=${meta.phase}`);
    if (meta.text?.includes("SCRIPTED_OFFLINE") || meta.text?.includes("DETERMINISTIC")) {
      signals.push("mode-label");
    }
    if (meta.text?.includes("openAiApiCalled=false") || meta.text?.includes("openAiApiCalledfalse") || meta.text?.includes("openAiApiCalled\nfalse") || /openAiApiCalled\s*false/i.test(meta.text ?? "")) {
      signals.push("openAiApiCalled=false");
    }

    if (journey.expectPath && meta.pathKind !== journey.expectPath) {
      throw new Error(
        `expected pathKind=${journey.expectPath} got ${meta.pathKind}`,
      );
    }
    if (
      journey.expectHistorical != null &&
      meta.historical !== journey.expectHistorical
    ) {
      throw new Error(
        `expected historical=${journey.expectHistorical} got ${meta.historical}`,
      );
    }

    const shot = await screenshot(session, journey.screenshot);
    return {
      id: journey.id,
      evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
      ok: true,
      pathKind: meta.pathKind ?? null,
      phase: meta.phase ?? null,
      historical: meta.historical ?? null,
      signals,
      screenshot: shot,
    };
  } catch (err) {
    return {
      id: journey.id,
      evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
      ok: false,
      signals,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const JOURNEY_SETUPS = {
  pga: `
    (() => {
      document.querySelector('input[name="hire-mode"][value="deterministic"]')?.click();
      document.querySelector('[data-testid="example-wallet-facts"]')?.click();
      return true;
    })()
  `,
  agent402: `
    (() => {
      document.querySelector('input[name="hire-mode"][value="scripted"]')?.click();
      document.querySelector('[data-testid="example-json-validation"]')?.click();
      return true;
    })()
  `,
  jamboHistorical: `
    (() => {
      document.querySelector('input[name="hire-mode"][value="scripted"]')?.click();
      document.querySelector('[data-testid="example-jambo-historical"]')?.click();
      return true;
    })()
  `,
  jamboFresh: `
    (() => {
      document.querySelector('input[name="hire-mode"][value="scripted"]')?.click();
      document.querySelector('[data-testid="example-protocol-demo"]')?.click();
      return true;
    })()
  `,
} as const;

async function auditNav(session: CdpSession): Promise<Record<string, unknown>> {
  const routes = ["/", "/hire", "/how-it-works", "/agents", "/categories", "/demo"];
  const results: Record<string, unknown>[] = [];
  for (const route of routes) {
    await session.send("Page.navigate", { url: `${BASE}${route}` });
    await delay(800);
    const info = (await evalInPage(
      session,
      `({
        title: document.title,
        href: location.pathname,
        hasBrand: Boolean(document.querySelector('.hero-brand, .brand')),
        navCount: document.querySelectorAll('nav[aria-label="Primary"] a').length,
        explorer: Boolean(document.querySelector('[data-testid="day9-agent-explorer"]')),
        hireAssistant: Boolean(document.querySelector('[data-testid="task-console"]')),
        jamboBridge: Boolean(document.querySelector('[data-integration-kind="jambo-offline-bridge"]')),
        statusText: (document.body.innerText || '').slice(0, 200)
      })`,
    )) as Record<string, unknown>;
    results.push({ route, httpAssumed: 200, ...info });
  }
  return { routes: results, evidenceMethod: "ACTUAL_BROWSER_INTERACTION" };
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  await waitForHttp(BASE);

  const userDataDir = join(OUT, ".chrome-profile");
  mkdirSync(userDataDir, { recursive: true });
  const chromeLog = createWriteStream(join(OUT, "chrome.log"));
  const chrome: ChildProcess = spawn(
    CHROME,
    [
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-extensions",
      "--window-size=1400,900",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  chrome.stdout?.pipe(chromeLog);
  chrome.stderr?.pipe(chromeLog);

  let session: CdpSession | null = null;
  const journeys: JourneyResult[] = [];
  let navAudit: Record<string, unknown> | null = null;
  let catalogSignals: Record<string, unknown> | null = null;

  try {
    const wsUrl = await getWsDebuggerUrl();
    // Prefer a page target
    const targetsRes = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = (await targetsRes.json()) as Array<{
      type: string;
      webSocketDebuggerUrl?: string;
    }>;
    const page = targets.find(
      (t) => t.type === "page" && t.webSocketDebuggerUrl,
    );
    session = await CdpSession.connect(
      page?.webSocketDebuggerUrl ?? wsUrl,
    );
    await session.send("Page.enable");
    await session.send("Runtime.enable");

    // Catalog label audit on home
    await session.send("Page.navigate", { url: `${BASE}/` });
    await delay(1000);
    catalogSignals = (await evalInPage(
      session,
      `({
        providers: document.querySelectorAll('[data-testid="day9-provider"]').length,
        jamboKind: document.querySelector('[data-provider-key*="jambo"]')?.getAttribute('data-integration-kind') || null,
        jamboHirePrep: document.querySelector('[data-provider-key*="jambo"]')?.getAttribute('data-hire-prep') || null,
        advertisedOnly: document.querySelectorAll('[data-hire-prep="advertised-only"]').length,
        note: document.querySelector('[data-testid="discover-results-meta"]')?.textContent || null
      })`,
    )) as Record<string, unknown>;

    const defs = [
      {
        id: "pga-deterministic",
        setup: JOURNEY_SETUPS.pga,
        expectPath: "pga-draft",
        screenshot: "journey-pga.png",
      },
      {
        id: "agent402-scripted",
        setup: JOURNEY_SETUPS.agent402,
        expectPath: "agent402-draft",
        screenshot: "journey-agent402.png",
      },
      {
        id: "jambo-historical",
        setup: JOURNEY_SETUPS.jamboHistorical,
        expectPath: "jambo-historical-inspect",
        expectHistorical: "true",
        screenshot: "journey-jambo-historical.png",
      },
      {
        id: "scripted-llm-jambo-fresh",
        setup: JOURNEY_SETUPS.jamboFresh,
        expectPath: "jambo-fresh-hire-prep",
        expectHistorical: "false",
        screenshot: "journey-jambo-fresh.png",
      },
    ] as const;

    for (const def of defs) {
      journeys.push(await runJourney(session, def));
    }

    // Sequential session across hire page loads
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1000);
    let sequential: JourneyResult = {
      id: "sequential-session",
      evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
      ok: true,
      signals: [],
    };
    try {
      const seqSignals: string[] = [];
      for (const def of defs) {
        const step = await runJourney(session, {
          ...def,
          screenshot: `seq-${def.screenshot}`,
        });
        if (!step.ok) {
          throw new Error(`${def.id}: ${step.error}`);
        }
        seqSignals.push(`${def.id}:${step.pathKind}`);
      }
      const shotName = "journey-sequential-final.png";
      await screenshot(session, shotName);
      sequential = {
        id: "sequential-session",
        evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
        ok: true,
        signals: seqSignals,
        screenshot: shotName,
      };
    } catch (err) {
      sequential = {
        id: "sequential-session",
        evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
        ok: false,
        signals: sequential.signals,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    journeys.push(sequential);

    navAudit = await auditNav(session);
  } finally {
    session?.close();
    chrome.kill("SIGTERM");
    await delay(300);
    if (!chrome.killed) chrome.kill("SIGKILL");
  }

  const report = {
    capturedAt: new Date().toISOString(),
    evidenceMethod: "ACTUAL_BROWSER_INTERACTION",
    baseUrl: BASE,
    chrome: existsSync(CHROME),
    catalogSignals,
    journeys,
    navAudit,
    allCriticalOk: journeys
      .filter((j) => j.id !== "sequential-session")
      .every((j) => j.ok),
    sequentialOk: journeys.find((j) => j.id === "sequential-session")?.ok === true,
  };
  writeFileSync(join(OUT, "browser-journeys.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.allCriticalOk || !report.sequentialOk) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
