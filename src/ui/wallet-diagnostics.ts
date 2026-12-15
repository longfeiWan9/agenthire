/**
 * D18.4-A2 — Opt-in, purely observational real-wallet diagnostics.
 *
 * Off by default: nothing is recorded, nothing is attached to the provider,
 * and nothing is rendered. Enabled only with `?walletDiag=1` (remembered for
 * the tab in sessionStorage; `?walletDiag=0` turns it off).
 *
 * Observational only: no account selection, no authorization request, no
 * network switch, no signature, no wrapping or interception of wallet
 * requests, no change to payment readiness. The observer adds read-only event
 * listeners and issues only the non-interactive `eth_accounts` / `eth_chainId`
 * reads. Entries are sanitized: addresses are shortened, long hex strings
 * (keys, signatures, calldata) are redacted, and secret-looking fields are
 * dropped. The trace lives in memory only (never persisted, never sent).
 */

export const WALLET_DIAG_STORAGE_KEY = "agenthire.walletDiag.v1" as const;
const MAX_ENTRIES = 600;

export type WalletDiagEntry = {
  readonly seq: number;
  readonly t: string;
  readonly event: string;
  readonly data?: Record<string, unknown>;
};

type DiagProvider = {
  request?: (args: { method: string }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
  [key: string]: unknown;
};

type DiagWindow = {
  ethereum?: DiagProvider;
  location?: { search?: string };
  sessionStorage?: {
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
    removeItem(k: string): void;
  };
  addEventListener?: (type: string, fn: (event: unknown) => void) => void;
  removeEventListener?: (type: string, fn: (event: unknown) => void) => void;
  dispatchEvent?: (event: unknown) => boolean;
  document?: {
    visibilityState?: string;
    hasFocus?: () => boolean;
    querySelector?: (selector: string) => {
      getAttribute(name: string): string | null;
      textContent: string | null;
    } | null;
  };
  Event?: new (type: string) => unknown;
};

function win(): DiagWindow | null {
  const g = globalThis as unknown as { window?: DiagWindow };
  return g.window ?? null;
}

export type WalletBuildIdentity = {
  readonly commit: string;
  readonly dirty: string;
  readonly builtAtIso: string;
};

let enabled = false;
let seq = 0;
let entries: WalletDiagEntry[] = [];
let buildIdentity: WalletBuildIdentity | null = null;
const listeners = new Set<() => void>();

const SECRET_KEY = /key|secret|seed|password|signature|authorization|token|cookie|credential|mnemonic/i;

export function shortAddr(value: unknown): string {
  if (typeof value !== "string") return String(value);
  return /^0x[0-9a-fA-F]{40}$/.test(value)
    ? `${value.slice(0, 6)}…${value.slice(-4)}`.toLowerCase()
    : value;
}

/** Shortens addresses, redacts long hex, truncates. Used on every string. */
export function redactText(text: string): string {
  return text
    .replace(/0x[0-9a-fA-F]{41,}/g, "[redacted-hex]")
    .replace(/0x[0-9a-fA-F]{40}/g, (m) => shortAddr(m))
    .slice(0, 240);
}

export function sanitizeDiagValue(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === "string") return redactText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (depth >= 3) return "[depth]";
  if (Array.isArray(value)) {
    return value.slice(0, 12).map((v) => sanitizeDiagValue(v, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) ? "[dropped]" : sanitizeDiagValue(v, depth + 1);
    }
    return out;
  }
  return String(typeof value);
}

/** Error code + sanitized message only (never the raw error object). */
export function summarizeError(error: unknown): { code: unknown; message: string } {
  const e = error as { code?: unknown; message?: unknown } | null;
  return {
    code: e?.code ?? null,
    message: redactText(typeof e?.message === "string" ? e.message : String(error)),
  };
}

export function isWalletDiagEnabled(): boolean {
  return enabled;
}

export function setWalletBuildIdentity(identity: WalletBuildIdentity): void {
  buildIdentity = identity;
}

export function getWalletBuildIdentity(): WalletBuildIdentity | null {
  return buildIdentity;
}

/** Reads `?walletDiag=1|0` and the tab flag. Returns the resulting state. */
export function resolveWalletDiagEnabled(): boolean {
  const w = win();
  if (!w) return false;
  let on = false;
  try {
    const raw = new URLSearchParams(w.location?.search ?? "").get("walletDiag");
    if (raw === "1") {
      w.sessionStorage?.setItem(WALLET_DIAG_STORAGE_KEY, "1");
      on = true;
    } else if (raw === "0") {
      w.sessionStorage?.removeItem(WALLET_DIAG_STORAGE_KEY);
      on = false;
    } else {
      on = w.sessionStorage?.getItem(WALLET_DIAG_STORAGE_KEY) === "1";
    }
  } catch {
    on = false;
  }
  enabled = on;
  return on;
}

export function walletDiag(event: string, data?: Record<string, unknown>): void {
  if (!enabled) return;
  try {
    const entry: WalletDiagEntry = {
      seq: ++seq,
      t: new Date().toISOString(),
      event,
      ...(data ? { data: sanitizeDiagValue(data) as Record<string, unknown> } : {}),
    };
    entries.push(entry);
    if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
    for (const fn of [...listeners]) fn();
  } catch {
    // Diagnostics must never affect wallet behavior.
  }
}

export function getWalletDiagEntries(): readonly WalletDiagEntry[] {
  return entries;
}

export function clearWalletDiag(): void {
  entries = [];
  for (const fn of [...listeners]) fn();
}

export function subscribeWalletDiag(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function formatWalletDiagTrace(): string {
  const w = win();
  const header = {
    kind: "agenthire-wallet-diagnostics-trace",
    sanitized: true,
    build: buildIdentity,
    capturedAtIso: new Date().toISOString(),
    entryCount: entries.length,
    userAgent: redactText(
      String(
        (globalThis as unknown as { navigator?: { userAgent?: string } }).navigator
          ?.userAgent ?? "",
      ),
    ),
    origin: w?.location ? "local-app" : "n/a",
  };
  return [JSON.stringify(header), ...entries.map((e) => JSON.stringify(e))].join("\n");
}

// ---------------------------------------------------------------------------
// Observer: independent of the controller, so a controller that is not
// listening (or listening to another provider) is still detectable.
// ---------------------------------------------------------------------------

export type WalletDiagControllerView = {
  readonly snapshot: () => {
    readonly account: string | null;
    readonly chainId: number | null;
    readonly state: string;
    readonly lastError: string | null;
    readonly lockHint: string;
    readonly requiredChainId: number | null;
    readonly chainSupported: boolean | null;
  };
  readonly getProvider: () => unknown;
  readonly isAppSessionActive: () => boolean;
};

let controllerView: WalletDiagControllerView | null = null;
let observed: DiagProvider | null = null;
let observerDetach: (() => void) | null = null;
let lastStoreNotifyAt: string | null = null;
let lastStoreNotify: Record<string, unknown> | null = null;
const timers = new Set<ReturnType<typeof setTimeout>>();

export function registerWalletDiagController(view: WalletDiagControllerView | null): void {
  controllerView = view;
}

export function noteStoreNotification(summary: Record<string, unknown>): void {
  if (!enabled) return;
  lastStoreNotifyAt = new Date().toISOString();
  lastStoreNotify = summary;
  walletDiag("store.notify", summary);
}

const WALLET_FLAGS = [
  "isMetaMask",
  "isBraveWallet",
  "isCoinbaseWallet",
  "isPhantom",
  "isRabby",
  "isTrust",
  "isOkxWallet",
  "isOneInchIOSWallet",
  "isTokenPocket",
] as const;

function providerFlags(p: DiagProvider | null | undefined): Record<string, unknown> {
  if (!p) return { present: false };
  const flags: Record<string, unknown> = { present: true };
  for (const f of WALLET_FLAGS) if (p[f] === true) flags[f] = true;
  flags.hasRequest = typeof p.request === "function";
  flags.hasOn = typeof p.on === "function";
  flags.hasRemoveListener = typeof p.removeListener === "function";
  flags.legacyChainId = typeof p.chainId === "string" ? p.chainId : null;
  flags.legacySelectedAddress =
    typeof p.selectedAddress === "string" ? shortAddr(p.selectedAddress) : null;
  try {
    const isConnected = p.isConnected as (() => boolean) | undefined;
    if (typeof isConnected === "function") flags.isConnected = isConnected.call(p);
  } catch {
    flags.isConnected = "error";
  }
  return flags;
}

function chainDisplay(hexOrNum: unknown): { raw: unknown; decimal: number | null } {
  if (typeof hexOrNum === "string") {
    const n = hexOrNum.startsWith("0x") ? Number.parseInt(hexOrNum, 16) : Number(hexOrNum);
    return { raw: hexOrNum, decimal: Number.isFinite(n) ? n : null };
  }
  if (typeof hexOrNum === "number") return { raw: hexOrNum, decimal: hexOrNum };
  return { raw: hexOrNum ?? null, decimal: null };
}

function readRendered(): Record<string, unknown> {
  const w = win();
  const doc = w?.document;
  const root = doc?.querySelector?.('[data-testid="header-wallet"]') ?? null;
  if (!root) return { widget: "not-rendered" };
  const pill = doc?.querySelector?.('[data-testid="header-wallet-account"]') ?? null;
  const chip = doc?.querySelector?.(".wallet-compact-chip") ?? null;
  const connect = doc?.querySelector?.('[data-testid="header-wallet-connect"]') ?? null;
  return {
    widget: pill ? "connected-pill" : connect ? "connect-button" : "other",
    dataState: root.getAttribute("data-state"),
    account: shortAddr(root.getAttribute("data-account") ?? ""),
    network: chip?.textContent?.trim() ?? null,
    connectDisabled: connect ? connect.getAttribute("disabled") !== null : null,
  };
}

/** Independent non-interactive reads + controller + rendered comparison. */
export async function captureWalletDiagSnapshot(reason: string): Promise<void> {
  if (!enabled) return;
  const w = win();
  const p = w?.ethereum ?? null;
  const out: Record<string, unknown> = { reason };
  out.windowEthereum = providerFlags(p);
  out.sameAsObserved = p === observed;
  const view = controllerView;
  out.sameAsController = view ? p === (view.getProvider() as DiagProvider | null) : null;
  let provAccount: string | null = null;
  let provChain: number | null = null;
  if (p && typeof p.request === "function") {
    try {
      const accs = await p.request({ method: "eth_accounts" });
      const list = Array.isArray(accs) ? (accs as unknown[]) : [];
      provAccount = typeof list[0] === "string" ? shortAddr(list[0]) : null;
      out.providerAccounts = list.map((a) => shortAddr(a));
    } catch (error) {
      out.providerAccountsError = summarizeError(error);
    }
    try {
      const cid = chainDisplay(await p.request({ method: "eth_chainId" }));
      provChain = cid.decimal;
      out.providerChainId = cid;
    } catch (error) {
      out.providerChainIdError = summarizeError(error);
    }
    try {
      const mm = p._metamask as { isUnlocked?: () => Promise<boolean> } | undefined;
      if (typeof mm?.isUnlocked === "function") out.metamaskIsUnlocked = await mm.isUnlocked();
    } catch {
      out.metamaskIsUnlocked = "error";
    }
  }
  const ctl = view?.snapshot() ?? null;
  const ctlAccount = ctl?.account ? shortAddr(ctl.account) : null;
  out.controller = ctl
    ? {
        account: ctlAccount,
        chainId: ctl.chainId,
        state: ctl.state,
        chainSupported: ctl.chainSupported,
        requiredChainId: ctl.requiredChainId,
        lastError: ctl.lastError,
        lockHint: ctl.lockHint,
        appSessionActive: view?.isAppSessionActive(),
      }
    : null;
  out.lastStoreNotify = lastStoreNotify
    ? { at: lastStoreNotifyAt, ...lastStoreNotify }
    : null;
  const rendered = readRendered();
  out.rendered = rendered;
  out.visibility = w?.document?.visibilityState ?? null;
  out.hasFocus = w?.document?.hasFocus?.() ?? null;

  const divergences: string[] = [];
  if (ctl) {
    if (provAccount !== ctlAccount) divergences.push("provider≠controller(account)");
    if (provAccount != null && provChain !== ctl.chainId) {
      divergences.push("provider≠controller(chain)");
    }
    const renderedAccount = (rendered.account as string) || null;
    if (rendered.widget !== "not-rendered") {
      if ((ctlAccount ?? null) !== (renderedAccount || null)) {
        divergences.push("controller≠rendered(account)");
      }
    }
  }
  out.divergences = divergences;
  walletDiag("snapshot", out);
}

function scheduleSnapshots(reason: string): void {
  for (const delay of [0, 500]) {
    const id = setTimeout(() => {
      timers.delete(id);
      void captureWalletDiagSnapshot(`${reason}+${delay}ms`);
    }, delay);
    timers.add(id);
  }
}

export function requestWalletDiagSnapshot(reason: string): void {
  scheduleSnapshots(reason);
}

function summarizeEventPayload(event: string, args: unknown[]): Record<string, unknown> {
  const first = args[0];
  if (event === "accountsChanged") {
    const list = Array.isArray(first) ? first : [];
    return { count: list.length, accounts: list.map((a) => shortAddr(a)) };
  }
  if (event === "chainChanged") return { chainId: chainDisplay(first) };
  if (event === "connect") {
    return { chainId: chainDisplay((first as { chainId?: unknown } | null)?.chainId) };
  }
  if (event === "disconnect") return { error: summarizeError(first) };
  return {};
}

const OBSERVED_EVENTS = ["accountsChanged", "chainChanged", "connect", "disconnect"] as const;

function attachObserver(p: DiagProvider): void {
  detachObserver();
  observed = p;
  const handlers: Array<[string, (...args: unknown[]) => void]> = [];
  for (const name of OBSERVED_EVENTS) {
    const handler = (...args: unknown[]) => {
      walletDiag("provider.event", { event: name, ...summarizeEventPayload(name, args) });
      scheduleSnapshots(`after:${name}`);
    };
    try {
      p.on?.(name, handler);
      handlers.push([name, handler]);
    } catch {
      // Observer must never throw into the wallet.
    }
  }
  observerDetach = () => {
    for (const [name, handler] of handlers) {
      try {
        p.removeListener?.(name, handler);
      } catch {
        // ignore
      }
    }
    walletDiag("observer.detached", { listenerCount: handlers.length });
  };
  walletDiag("observer.attached", { listenerCount: handlers.length, provider: providerFlags(p) });
}

function detachObserver(): void {
  observerDetach?.();
  observerDetach = null;
  observed = null;
}

/** Starts the independent provider observer. Call stop to clean up. */
export function startWalletDiagObserver(): () => void {
  if (!enabled) return () => {};
  const w = win();
  walletDiag("diag.started", { build: buildIdentity });
  // eslint-disable-next-line no-console
  console.info("[agenthire wallet diagnostics] enabled", buildIdentity);

  const eipHandler = (event: unknown) => {
    const detail = (event as { detail?: { info?: { name?: unknown; rdns?: unknown } } })
      .detail;
    walletDiag("discovery.eip6963", {
      name: detail?.info?.name ?? null,
      rdns: detail?.info?.rdns ?? null,
    });
  };
  w?.addEventListener?.("eip6963:announceProvider", eipHandler);
  const lateInject = () => {
    walletDiag("discovery.ethereum#initialized", { provider: providerFlags(win()?.ethereum) });
    bind("ethereum#initialized");
  };
  w?.addEventListener?.("ethereum#initialized", lateInject);

  function bind(reason: string): void {
    const p = win()?.ethereum ?? null;
    if (!p) {
      walletDiag("discovery.window.ethereum", { present: false, reason });
      return;
    }
    if (p !== observed) {
      if (observed) walletDiag("provider.instance-changed", { reason });
      attachObserver(p);
    }
  }

  bind("start");
  try {
    const Ctor = w?.Event;
    if (Ctor) w?.dispatchEvent?.(new Ctor("eip6963:requestProvider"));
  } catch {
    // ignore
  }
  for (const delay of [1000, 3000]) {
    const id = setTimeout(() => {
      timers.delete(id);
      walletDiag("discovery.recheck", { afterMs: delay, provider: providerFlags(win()?.ethereum) });
      bind(`recheck-${delay}ms`);
    }, delay);
    timers.add(id);
  }
  scheduleSnapshots("start");

  return () => {
    w?.removeEventListener?.("eip6963:announceProvider", eipHandler);
    w?.removeEventListener?.("ethereum#initialized", lateInject);
    for (const id of timers) clearTimeout(id);
    timers.clear();
    detachObserver();
    walletDiag("diag.stopped");
  };
}

/** Test helper — resets module state. */
export function __resetWalletDiagForTests(): void {
  enabled = false;
  seq = 0;
  entries = [];
  buildIdentity = null;
  controllerView = null;
  lastStoreNotify = null;
  lastStoreNotifyAt = null;
  detachObserver();
  for (const id of timers) clearTimeout(id);
  timers.clear();
  listeners.clear();
}

export function __enableWalletDiagForTests(): void {
  enabled = true;
}
