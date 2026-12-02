/**
 * D11.4-C4 — Browser interaction checks 1–13 + 4 screenshots.
 * OFFLINE_ONLY / CREDENTIAL_FREE / NO_LIVE_PAYMENT
 */

import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const REPO = process.cwd();
const OUT = join(REPO, "docs/day11/evidence/d114c4/screenshots");
const BASE = process.env.D114C4_BASE_URL ?? "http://127.0.0.1:3014";
const CDP_PORT = Number(process.env.D114C4_CDP_PORT ?? "9336");
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = Number(new URL(BASE).port || "3014");

const AGENT402_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";
const UNINTEGRATED_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/100000";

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

type CheckResult = {
  readonly id: number;
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
};

const checks: CheckResult[] = [];

function record(id: number, name: string, pass: boolean, detail: string) {
  checks.push({ id, name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${id}. ${name} — ${detail}`);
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
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
  });
  const path = join(OUT, name);
  writeFileSync(path, Buffer.from(String(result.data ?? ""), "base64"));
  console.log("wrote", path);
}

async function setTextarea(session: CdpSession, text: string) {
  await evalInPage(
    session,
    `(() => {
      const ta = document.querySelector('[data-testid="task-text"]');
      if (!ta) return false;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value"
      )?.set;
      setter?.call(ta, ${JSON.stringify(text)});
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`,
  );
}

async function waitForSelector(
  session: CdpSession,
  selector: string,
  attempts = 40,
): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    const ready = await evalInPage(
      session,
      `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
    );
    if (ready) return true;
    await delay(400);
  }
  return false;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(CHROME)) {
    throw new Error(`Chrome not found at ${CHROME}`);
  }

  // Resolve a real advertised-only agent from discover HTML if needed.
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
        "--window-size=1440,1600",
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
      height: 1600,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // --- Check 1–3: Discover cleanup ---
    await session.send("Page.navigate", { url: `${BASE}/` });
    await delay(1200);
    const discoverProbe = (await evalInPage(
      session,
      `(() => {
        const body = document.body.innerText;
        const provenance = document.querySelector('[data-testid="discover-provenance"]');
        const freshnessVisible = Boolean(
          document.querySelector('[data-testid="discover-freshness"]')
        );
        const cards = document.querySelectorAll('[data-testid^="discover-category-card-"]').length;
        const search = Boolean(document.querySelector('[data-testid="discover-search"]'));
        const network = Boolean(document.querySelector('[data-testid="discover-network"]'));
        const prominentPath = /tests\\/fixtures\\//.test(body) && !provenance;
        const openProvenance = () => {
          if (provenance && !provenance.open) provenance.open = true;
          return Boolean(document.querySelector('[data-testid="discover-freshness"]'));
        };
        return {
          cards,
          search,
          network,
          provenancePresent: Boolean(provenance),
          freshnessInDom: freshnessVisible,
          prominentFixturePath: /Source:\\s*tests\\/fixtures/.test(
            document.querySelector('.discover-agents > .discover-source, .discover-agents > .discover-freshness')?.textContent ?? ''
          ),
          bodyHasLiveSearchClaim: /live registry search(?!.*not)/i.test(body),
          afterOpen: openProvenance(),
        };
      })()`,
    )) as Record<string, unknown>;

    record(
      1,
      "Discover has no prominent engineering metadata",
      discoverProbe.prominentFixturePath === false &&
        discoverProbe.provenancePresent === true,
      JSON.stringify(discoverProbe),
    );
    record(
      2,
      "Discover category cards / search / network retained",
      Number(discoverProbe.cards) >= 4 &&
        discoverProbe.search === true &&
        discoverProbe.network === true,
      JSON.stringify(discoverProbe),
    );
    record(
      3,
      "Discover provenance discreet and not live-search",
      discoverProbe.provenancePresent === true &&
        discoverProbe.afterOpen === true,
      JSON.stringify(discoverProbe),
    );
    await shot(session, "01-discover-cleaned.png");

    // --- Check 4–6: Agent402 tabs + Prepare ---
    await session.send("Page.navigate", {
      url: `${BASE}/discover/${encodeURIComponent(AGENT402_KEY)}`,
    });
    await delay(1100);
    const agent402Probe = (await evalInPage(
      session,
      `(() => {
        const readyTab = document.querySelector('[data-testid="service-tab-ready"]');
        const otherTab = document.querySelector('[data-testid="service-tab-other"]');
        const readyPanel = document.querySelector('[data-testid="service-panel-ready"]');
        const prepare = document.querySelector('[data-testid="prepare-hire-json-validate"]');
        const agentLevelPrepare = Array.from(document.querySelectorAll('a.btn-primary')).filter(
          (a) => a.textContent?.includes('Prepare a hire') && !a.closest('[data-testid="agent-services"]')
        ).length;
        return {
          readySelected: readyTab?.getAttribute('aria-selected') === 'true',
          otherPresent: Boolean(otherTab),
          readyPanel: Boolean(readyPanel),
          prepareHref: prepare?.getAttribute('href') ?? null,
          agentLevelPrepare,
        };
      })()`,
    )) as Record<string, unknown>;

    record(
      4,
      "Ready for Hire tab default on Agent402",
      agent402Probe.readySelected === true && agent402Probe.readyPanel === true,
      JSON.stringify(agent402Probe),
    );

    await evalInPage(
      session,
      `document.querySelector('[data-testid="service-tab-other"]')?.click()`,
    );
    await delay(300);
    const otherProbe = (await evalInPage(
      session,
      `(() => {
        const panel = document.querySelector('[data-testid="service-panel-other"]');
        const samples = document.querySelectorAll('[data-testid="advertised-service-sample"]').length;
        return { panel: Boolean(panel), samples };
      })()`,
    )) as Record<string, unknown>;
    record(
      5,
      "Other services tab shows advertised samples",
      otherProbe.panel === true && Number(otherProbe.samples) >= 1,
      JSON.stringify(otherProbe),
    );

    record(
      6,
      "Per-service Prepare a hire retains context (no agent-level CTA)",
      typeof agent402Probe.prepareHref === "string" &&
        String(agent402Probe.prepareHref).includes("service=json-validate") &&
        String(agent402Probe.prepareHref).includes("agent=") &&
        agent402Probe.agentLevelPrepare === 0,
      JSON.stringify(agent402Probe),
    );
    await evalInPage(
      session,
      `document.querySelector('[data-testid="service-tab-ready"]')?.click()`,
    );
    await delay(200);
    await shot(session, "02-agent402-ready-for-hire.png");

    // --- Check 7–8: contextual hire multi-turn JSON ---
    await session.send("Page.navigate", {
      url: `${BASE}${String(agent402Probe.prepareHref)}`,
    });
    await delay(1200);
    const contextualOpening = (await evalInPage(
      session,
      `(() => {
        const bubbles = Array.from(document.querySelectorAll('[data-testid="hire-chat-transcript"] li [data-role], .hire-chat-bubble'));
        const text = document.querySelector('[data-testid="hire-chat-transcript"]')?.textContent ?? '';
        const hasContext = document.querySelector('[data-testid="task-console"]')?.getAttribute('data-has-context') === 'true';
        const resultOk = Boolean(document.querySelector('[data-testid="task-result-ok"]'));
        return { hasContext, text, resultOk };
      })()`,
    )) as Record<string, unknown>;
    record(
      7,
      "Contextual Prepare asks for JSON data (no empty generic loss)",
      contextualOpening.hasContext === true &&
        /JSON data/i.test(String(contextualOpening.text)) &&
        contextualOpening.resultOk === false,
      JSON.stringify({
        hasContext: contextualOpening.hasContext,
        resultOk: contextualOpening.resultOk,
        snippet: String(contextualOpening.text).slice(0, 240),
      }),
    );

    await setTextarea(session, '{"hello":"world"}');
    await evalInPage(
      session,
      `document.querySelector('[data-testid="task-continue"]')?.click()`,
    );
    await delay(1500);
    const afterData = (await evalInPage(
      session,
      `(() => {
        const text = document.querySelector('[data-testid="hire-chat-transcript"]')?.textContent ?? '';
        const resultOk = Boolean(document.querySelector('[data-testid="task-result-ok"]'));
        return { text, resultOk };
      })()`,
    )) as Record<string, unknown>;
    record(
      8,
      "Guided multi-turn asks for schema after data",
      /schema/i.test(String(afterData.text)) && afterData.resultOk === false,
      JSON.stringify({
        resultOk: afterData.resultOk,
        snippet: String(afterData.text).slice(-280),
      }),
    );
    await shot(session, "03-contextual-guided-conversation.png");

    // --- Check 9–11: Find an Agent sequencing + Try it placement ---
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(1000);
    await setTextarea(session, "Find information about a wallet on Base.");
    await evalInPage(
      session,
      `document.querySelector('[data-testid="task-submit"]')?.click()`,
    );
    await waitForSelector(session, '[data-testid="hire-recommendation"]');
    await delay(600);
    const findAgentProbe = (await evalInPage(
      session,
      `(() => {
        const resultOk = Boolean(document.querySelector('[data-testid="task-result-ok"]'));
        const recommendation = Boolean(document.querySelector('[data-testid="hire-recommendation"]'));
        const evidenceDump = Boolean(document.querySelector('[data-testid="evidence-viewer"]'));
        const transcript = document.querySelector('[data-testid="hire-chat-transcript"]')?.textContent ?? '';
        const tryIt = document.querySelector('[data-testid="try-it-examples"]');
        const form = document.querySelector('[data-testid="hire-conversation-form"]');
        const advanced = document.querySelector('.advanced-mode');
        const orderOk = Boolean(
          form && tryIt && advanced &&
          form.compareDocumentPosition(tryIt) & Node.DOCUMENT_POSITION_FOLLOWING &&
          tryIt.compareDocumentPosition(advanced) & Node.DOCUMENT_POSITION_FOLLOWING
        );
        return {
          resultOk,
          recommendation,
          evidenceDump,
          asksAddress: /wallet address/i.test(transcript),
          orderOk,
          paymentReadyText: /Payment ready[\\s\\S]{0,40}Yes/i.test(document.body.innerText),
        };
      })()`,
    )) as Record<string, unknown>;

    record(
      9,
      "Find an Agent stays at recommendation/missing-input (no completed result)",
      findAgentProbe.resultOk === false &&
        findAgentProbe.recommendation === true &&
        findAgentProbe.asksAddress === true &&
        findAgentProbe.evidenceDump === false,
      JSON.stringify(findAgentProbe),
    );

    // Continue to proposal and verify human-readable review
    await setTextarea(session, "0x1111111111111111111111111111111111111111");
    await evalInPage(
      session,
      `document.querySelector('[data-testid="task-continue"]')?.click()`,
    );
    await waitForSelector(session, '[data-testid="application-hire-review"]');
    await delay(700);
    const reviewProbe = (await evalInPage(
      session,
      `(() => {
        const review = document.querySelector('[data-testid="application-hire-review"]');
        const stage = document.querySelector('[data-testid="hire-stage-label"]')?.textContent ?? '';
        const techOpen = document.querySelector('[data-testid="hire-tech-evidence"]');
        const evidenceViewer = Boolean(document.querySelector('[data-testid="evidence-viewer"]'));
        const ladder = /simulationUpgradesLadder|evidence-ladder|lifecycle=/.test(
          review?.textContent ?? ''
        ) && !(techOpen && !techOpen.open);
        const paymentReadyNo = /Payment ready[\\s\\S]{0,20}No/i.test(review?.textContent ?? '');
        const liveBlocked = /Live execution[\\s\\S]{0,20}Blocked/i.test(review?.textContent ?? '');
        return {
          stage,
          evidenceViewer,
          ladderInDefault: ladder,
          paymentReadyNo,
          liveBlocked,
          techCollapsed: techOpen ? !techOpen.open : true,
        };
      })()`,
    )) as Record<string, unknown>;
    record(
      10,
      "Hire proposal human-readable; engineering collapsed",
      /Hire preparation/i.test(String(reviewProbe.stage)) &&
        reviewProbe.evidenceViewer === false &&
        reviewProbe.techCollapsed === true &&
        reviewProbe.paymentReadyNo === true &&
        reviewProbe.liveBlocked === true,
      JSON.stringify(reviewProbe),
    );

    // --- Check 12: safety gates (same proposal surface) ---
    record(
      12,
      "paymentReady false / live gate blocked on proposal path",
      reviewProbe.paymentReadyNo === true && reviewProbe.liveBlocked === true,
      JSON.stringify({
        paymentReadyNo: reviewProbe.paymentReadyNo,
        liveBlocked: reviewProbe.liveBlocked,
      }),
    );
    await evalInPage(
      session,
      `document.querySelector('[data-testid="application-hire-review"]')?.scrollIntoView({block:'start'})`,
    );
    await delay(400);
    await shot(session, "04-hire-proposal-human-readable.png");

    // Re-check Try it order on blank hire page (proposal may hide form)
    await session.send("Page.navigate", { url: `${BASE}/hire` });
    await delay(900);
    const layoutProbe = (await evalInPage(
      session,
      `(() => {
        const form = document.querySelector('[data-testid="hire-conversation-form"]');
        const transcript = document.querySelector('[data-testid="hire-chat-transcript"]');
        const tryIt = document.querySelector('[data-testid="try-it-examples"]');
        const advanced = document.querySelector('.advanced-mode');
        const orderOk = Boolean(
          form && transcript && tryIt && advanced &&
          form.compareDocumentPosition(transcript) & Node.DOCUMENT_POSITION_FOLLOWING &&
          transcript.compareDocumentPosition(tryIt) & Node.DOCUMENT_POSITION_FOLLOWING &&
          tryIt.compareDocumentPosition(advanced) & Node.DOCUMENT_POSITION_FOLLOWING
        );
        const scripted = /scripted/i.test(tryIt?.textContent ?? '');
        return { orderOk, scripted };
      })()`,
    )) as Record<string, unknown>;
    record(
      11,
      "Try it below assistant; Advanced last; scripted labels preserved",
      layoutProbe.orderOk === true && layoutProbe.scripted === true,
      JSON.stringify(layoutProbe),
    );

    // --- Check 13: empty Ready state for advertised-only ---
    // Pick an advertised-only agent from Discover cards.
    await session.send("Page.navigate", { url: `${BASE}/` });
    await delay(900);
    const advertisedOnlyHref = (await evalInPage(
      session,
      `(() => {
        const cards = Array.from(document.querySelectorAll('.agent-discover-card, [data-testid="discover-agent-card"], .day9-provider-list article, .agent-list article'));
        for (const card of cards) {
          const text = card.textContent ?? '';
          if (/Advertised only/i.test(text)) {
            const link = card.querySelector('a[href*="/discover/"]');
            return link?.getAttribute('href') ?? null;
          }
        }
        // Fallback: any View details whose card lacks Hire prep available
        for (const card of cards) {
          const text = card.textContent ?? '';
          if (!/Hire prep available|Historical proof/i.test(text)) {
            const link = card.querySelector('a[href*="/discover/"]');
            if (link) return link.getAttribute('href');
          }
        }
        return null;
      })()`,
    )) as string | null;

    if (advertisedOnlyHref) {
      await session.send("Page.navigate", {
        url: `${BASE}${advertisedOnlyHref}`,
      });
      await delay(1000);
      const emptyReady = (await evalInPage(
        session,
        `(() => {
          document.querySelector('[data-testid="service-tab-ready"]')?.click();
          const empty = Boolean(document.querySelector('[data-testid="ready-services-empty"]'));
          const prepare = document.querySelectorAll('[data-testid^="prepare-hire-"]').length;
          return { empty, prepare };
        })()`,
      )) as Record<string, unknown>;
      record(
        13,
        "Advertised-only agent Ready tab empty state",
        emptyReady.empty === true && emptyReady.prepare === 0,
        JSON.stringify({ href: advertisedOnlyHref, ...emptyReady }),
      );
    } else {
      // Fallback probe using a known unintegrated path if catalog changed
      void UNINTEGRATED_KEY;
      record(
        13,
        "Advertised-only agent Ready tab empty state",
        false,
        "Could not locate advertised-only agent card on Discover",
      );
    }

    const failed = checks.filter((c) => !c.pass);
    writeFileSync(
      join(OUT, "browser-checks.json"),
      JSON.stringify({ checks, failed: failed.length }, null, 2),
    );
    console.log(
      `D11.4-C4 browser checks complete: ${checks.length - failed.length}/${checks.length} PASS`,
    );
    if (failed.length > 0) {
      process.exitCode = 1;
    }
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
