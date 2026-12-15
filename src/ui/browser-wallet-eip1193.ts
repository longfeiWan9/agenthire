/**
 * D12.1 — Thin EIP-1193 browser wallet adapter (Architecture A foundation).
 * D13.8 — Intentional app-session disconnect (no auto-reconnect from eth_accounts).
 * D18.4-A — Provider-authoritative connection (non-interactive eth_accounts),
 * event-driven account/chain sync, per-action required chain.
 *
 * SSR-safe detect/connect/disconnect + account/chain lifecycle only.
 * No wagmi / RainbowKit / Web3Modal. No auto-connect. No auto chain switch.
 * Does not open CLOSED_LIVE_EXECUTION_GATE and does not request payment signatures
 * by itself — see browser-typed-data-signer.ts for guarded eth_signTypedData_v4.
 *
 * OFFLINE_FIRST / LOCAL_BROWSER_WALLET_CONNECTION_ALLOWED /
 * NO_REAL_WALLET_SIGNING / NO_PAYMENT / GATE_CLOSED
 */

import {
  JAMBO_SEPOLIA_CAIP2,
  JAMBO_SEPOLIA_CHAIN_ID,
} from "./browser-wallet-mock.ts";
import {
  shortAddr,
  summarizeError,
  walletDiag,
} from "./wallet-diagnostics.ts";
import { isSupportedWalletChain, knownChainName } from "./wallet-networks.ts";

export { JAMBO_SEPOLIA_CAIP2, JAMBO_SEPOLIA_CHAIN_ID };

export const BROWSER_WALLET_EIP1193_MODE =
  "D121_BROWSER_EIP1193 / NO_REAL_SIGNING / NO_LIVE_PAYMENT / GATE_CLOSED" as const;

/** Base Sepolia chain id as wallets commonly return it. */
export const JAMBO_SEPOLIA_CHAIN_ID_HEX = "0x14a34" as const;

export type Eip1193RequestArguments = {
  readonly method: string;
  readonly params?: readonly unknown[] | Record<string, unknown>;
};

export type Eip1193Provider = {
  request(args: Eip1193RequestArguments): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
};

export type BrowserWalletConnectionState =
  | "unavailable"
  | "disconnected"
  | "connecting"
  | "connected"
  | "wrong-network"
  | "rejected";

/**
 * Why the last explicit connect (or non-interactive restore) did not yield an
 * authorized account. "locked-or-unauthorized" means the provider answered but
 * did not report the account as authorized for this site (for example a locked
 * wallet) — standard EIP-1193 has no lock-status API, so this is inferred.
 */
export type WalletConnectError =
  | "rejected"
  | "request-pending"
  | "locked-or-unauthorized"
  | "failed";

/** Wallet-specific lock hint (e.g. MetaMask isUnlocked); never authoritative. */
export type WalletLockHint = "locked" | "unlocked" | "unknown";

export type BrowserWalletSnapshot = {
  readonly available: boolean;
  readonly state: BrowserWalletConnectionState;
  readonly account: `0x${string}` | null;
  readonly chainId: number | null;
  readonly networkLabel: string | null;
  /** Reliably-known network name for the actual chain (null when unknown). */
  readonly chainName: string | null;
  /**
   * Global support: Base Mainnet (8453) and Base Sepolia (84532). Independent of
   * any payment action; null while no chain is known.
   */
  readonly chainSupported: boolean | null;
  readonly caip2: `eip155:${number}` | null;
  /**
   * @deprecated Prefer boundNetworkReady — kept for Jambo Sepolia UI compat.
   * True when connected on the controller's requiredChainId.
   */
  readonly jamboNetworkReady: boolean;
  /** Connected on the action-required chain (8453 or 84532). Still ≠ paid-ready. */
  readonly boundNetworkReady: boolean;
  /**
   * Network required by the current network-sensitive action surface, or null
   * when no action requires one (browsing, Discover, conversation).
   */
  readonly requiredChainId: number | null;
  readonly lastError: WalletConnectError | null;
  readonly lockHint: WalletLockHint;
  readonly synthetic: false;
  readonly source: "eip1193";
  readonly mode: typeof BROWSER_WALLET_EIP1193_MODE;
};

export type WalletSwitchChainOutcome =
  | "switched"
  | "rejected"
  | "pending"
  | "unsupported"
  | "unavailable"
  | "error";

export type WalletSwitchChainResult = {
  readonly outcome: WalletSwitchChainOutcome;
  readonly snapshot: BrowserWalletSnapshot;
};

export function classifySwitchChainError(error: unknown): WalletSwitchChainOutcome {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 4001) return "rejected";
  if (code === -32002) return "pending";
  if (code === 4902) return "unsupported";
  return "error";
}

export function classifyConnectError(error: unknown): WalletConnectError {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 4001) return "rejected";
  if (code === -32002) return "request-pending";
  const message = error instanceof Error ? error.message : "";
  if (/reject|denied|cancel/i.test(message)) return "rejected";
  return "failed";
}

export type BrowserWalletController = {
  readonly snapshot: () => BrowserWalletSnapshot;
  /**
   * Explicit user-initiated connect only (eth_requestAccounts). The result is
   * confirmed against the provider's non-interactive eth_accounts before the
   * wallet is treated as connected.
   */
  readonly connect: () => Promise<BrowserWalletSnapshot>;
  /**
   * App-level disconnect — clears local session and persists intentional
   * disconnect so eth_accounts / provider events cannot silently reconnect.
   * Does not revoke extension site permissions.
   */
  readonly disconnect: () => BrowserWalletSnapshot;
  /**
   * Explicit user-initiated network switch only. Never called automatically.
   * Uses wallet_switchEthereumChain for the controller's requiredChainId
   * (no-op when no action requires a network).
   */
  readonly requestSwitchNetwork: () => Promise<BrowserWalletSnapshot>;
  /**
   * Explicit user-initiated switch to a chosen chain (wallet_switchEthereumChain
   * only: never wallet_addEthereumChain, signatures, or transactions). The
   * resulting chain is read back from the provider, never assumed.
   */
  readonly requestSwitchChain: (
    targetChainId: number,
  ) => Promise<WalletSwitchChainResult>;
  /** Non-interactive re-read of eth_accounts + eth_chainId. Never prompts. */
  readonly refresh: () => Promise<BrowserWalletSnapshot>;
  /** Sets (or clears with null) the chain the current payment action needs. */
  readonly setRequiredChainId: (chainId: number | null) => void;
  /** Subscribes to snapshot changes (provider events and explicit actions). */
  readonly subscribe: (
    listener: (snapshot: BrowserWalletSnapshot) => void,
  ) => () => void;
  readonly getProvider: () => Eip1193Provider | null;
  /** True unless the user explicitly disconnected inside the app. */
  readonly isAppSessionActive: () => boolean;
  readonly dispose: () => void;
};

/** sessionStorage key — intentional app-level disconnect marker. */
export const WALLET_APP_SESSION_STORAGE_KEY =
  "agenthire.wallet.appSession.v1" as const;

export type WalletAppSessionStorage = {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
};

function defaultSessionStorage(): WalletAppSessionStorage | null {
  try {
    const g = globalThis as unknown as {
      sessionStorage?: WalletAppSessionStorage;
    };
    return g.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Only an explicit in-app disconnect is remembered. A remembered "connected"
 * value is never authority: the provider's eth_accounts decides.
 */
function readUserDisconnected(storage: WalletAppSessionStorage | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(WALLET_APP_SESSION_STORAGE_KEY) === "disconnected";
  } catch {
    return false;
  }
}

function writeAppSessionActive(
  storage: WalletAppSessionStorage | null,
  active: boolean,
): void {
  if (!storage) return;
  try {
    if (active) {
      storage.setItem(WALLET_APP_SESSION_STORAGE_KEY, "connected");
    } else {
      storage.setItem(WALLET_APP_SESSION_STORAGE_KEY, "disconnected");
    }
  } catch {
    // Private mode / quota — in-memory flag still applies for this controller.
  }
}

export type DetectBrowserEthereumResult = {
  readonly available: boolean;
  readonly provider: Eip1193Provider | null;
  readonly reason: "ssr" | "no-window-ethereum" | "ok";
};

type EthereumWindow = {
  ethereum?: Eip1193Provider;
};

function networkLabelFor(chainId: number | null): string | null {
  if (chainId == null) return null;
  return knownChainName(chainId) ?? `chain:${chainId}`;
}

function caip2For(chainId: number | null): `eip155:${number}` | null {
  if (chainId == null) return null;
  return `eip155:${chainId}`;
}

export function parseEip1193ChainId(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "string" && value.length > 0) {
    const n = value.startsWith("0x") ? Number.parseInt(value, 16) : Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function normalizeEip1193Account(value: unknown): `0x${string}` | null {
  if (typeof value !== "string") return null;
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) return null;
  return value.toLowerCase() as `0x${string}`;
}

function hasBrowserWindowSurface(): boolean {
  // Avoid DOM lib dependency in domain tsconfig — probe globalThis only.
  const g = globalThis as unknown as {
    window?: unknown;
    document?: unknown;
  };
  return typeof g.window !== "undefined" || typeof g.document !== "undefined";
}

/**
 * SSR-safe discovery of window.ethereum. Never prompts the wallet.
 */
export function detectBrowserEthereum(
  globalObject?: { readonly ethereum?: Eip1193Provider } | null,
): DetectBrowserEthereumResult {
  if (globalObject === null) {
    return { available: false, provider: null, reason: "ssr" };
  }
  const resolved: { readonly ethereum?: Eip1193Provider } | null =
    globalObject ??
    (typeof globalThis !== "undefined"
      ? (globalThis as unknown as EthereumWindow)
      : null);
  if (resolved == null) {
    return { available: false, provider: null, reason: "ssr" };
  }
  const provider = resolved.ethereum ?? null;
  if (!provider || typeof provider.request !== "function") {
    if (!hasBrowserWindowSurface() && globalObject === undefined) {
      return { available: false, provider: null, reason: "ssr" };
    }
    return { available: false, provider: null, reason: "no-window-ethereum" };
  }
  return { available: true, provider, reason: "ok" };
}

function deriveState(input: {
  readonly available: boolean;
  readonly connecting: boolean;
  readonly rejected: boolean;
  readonly account: `0x${string}` | null;
  readonly chainId: number | null;
  readonly requiredChainId: number | null;
}): BrowserWalletConnectionState {
  if (!input.available) return "unavailable";
  if (input.connecting) return "connecting";
  if (input.rejected && !input.account) return "rejected";
  if (!input.account) return "disconnected";
  if (input.requiredChainId != null && input.chainId !== input.requiredChainId) {
    return "wrong-network";
  }
  return "connected";
}

/** Supplemental, wallet-specific lock hint. Standard EIP-1193 has none. */
async function readLockHint(
  provider: Eip1193Provider | null,
): Promise<WalletLockHint> {
  try {
    const mm = (
      provider as
        | { _metamask?: { isUnlocked?: () => Promise<boolean> } }
        | null
    )?._metamask;
    if (typeof mm?.isUnlocked !== "function") return "unknown";
    return (await mm.isUnlocked()) ? "unlocked" : "locked";
  } catch {
    return "unknown";
  }
}

export function createBrowserWalletController(options?: {
  readonly provider?: Eip1193Provider | null;
  readonly detect?: () => DetectBrowserEthereumResult;
  /**
   * Chain the current payment action needs. Omitted → Base Sepolia (legacy
   * default); null → no action requirement (browsing; app shell session).
   */
  readonly requiredChainId?: number | null;
  /** Override sessionStorage (tests). Null disables persistence. */
  readonly sessionStorage?: WalletAppSessionStorage | null;
}): BrowserWalletController {
  let requiredChainId: number | null =
    options?.requiredChainId === undefined
      ? JAMBO_SEPOLIA_CHAIN_ID
      : options.requiredChainId;
  const sessionStorage =
    options?.sessionStorage === undefined
      ? defaultSessionStorage()
      : options.sessionStorage;
  const detect =
    options?.detect ??
    (() =>
      options?.provider
        ? {
            available: true,
            provider: options.provider,
            reason: "ok" as const,
          }
        : detectBrowserEthereum());

  let disposed = false;
  let connecting = false;
  let rejected = false;
  let lastError: WalletConnectError | null = null;
  let lockHint: WalletLockHint = "unknown";
  /** Explicit in-app disconnect (persisted). Never inferred from the provider. */
  let userDisconnected = readUserDisconnected(sessionStorage);
  let account: `0x${string}` | null = null;
  let chainId: number | null = null;
  /** Bumped by every authoritative change so slower async reads are dropped. */
  let epoch = 0;
  const subscribers = new Set<(snapshot: BrowserWalletSnapshot) => void>();

  const first = detect();
  let provider: Eip1193Provider | null = first.provider;
  let available = first.available && provider != null;

  function snapshot(): BrowserWalletSnapshot {
    const state = deriveState({
      available,
      connecting,
      rejected,
      account,
      chainId,
      requiredChainId,
    });
    const onRequiredChain =
      account != null && requiredChainId != null && chainId === requiredChainId;
    return {
      available,
      state,
      account,
      chainId,
      networkLabel: networkLabelFor(chainId),
      chainName: knownChainName(chainId),
      chainSupported: chainId == null ? null : isSupportedWalletChain(chainId),
      caip2: caip2For(chainId),
      jamboNetworkReady: state === "connected" && onRequiredChain,
      boundNetworkReady: state === "connected" && onRequiredChain,
      requiredChainId,
      lastError,
      lockHint,
      synthetic: false,
      source: "eip1193",
      mode: BROWSER_WALLET_EIP1193_MODE,
    };
  }

  function emit(): BrowserWalletSnapshot {
    const next = snapshot();
    if (disposed) return next;
    walletDiag("controller.emit", {
      account: next.account ? shortAddr(next.account) : null,
      chainId: next.chainId,
      state: next.state,
      subscribers: subscribers.size,
    });
    for (const fn of [...subscribers]) fn(next);
    return next;
  }

  function clearActive(): void {
    account = null;
    chainId = null;
  }

  async function syncChainFromProvider(): Promise<void> {
    const p = provider;
    if (!p) return;
    const e = epoch;
    try {
      const next = parseEip1193ChainId(await p.request({ method: "eth_chainId" }));
      if (disposed || e !== epoch || account == null) return;
      chainId = next;
      emit();
    } catch {
      // Leave chain unknown; a chainChanged event or refresh will correct it.
    }
  }

  const accountsListener = (accounts: unknown) => {
    walletDiag("controller.accountsChanged", {
      count: Array.isArray(accounts) ? accounts.length : "n/a",
      first: Array.isArray(accounts) ? shortAddr(accounts[0]) : null,
      disposed,
      userDisconnected,
    });
    if (disposed) return;
    epoch += 1;
    if (userDisconnected) return;
    const list = Array.isArray(accounts) ? accounts : [];
    const next = normalizeEip1193Account(list[0]);
    if (!next) {
      clearActive();
      rejected = false;
      lastError = null;
      emit();
      return;
    }
    account = next;
    rejected = false;
    lastError = null;
    emit();
    if (chainId == null) void syncChainFromProvider();
  };

  const chainListener = (rawChainId: unknown) => {
    walletDiag("controller.chainChanged", {
      raw: typeof rawChainId === "string" ? rawChainId : typeof rawChainId,
      parsed: parseEip1193ChainId(rawChainId),
      hadAccount: account != null,
      disposed,
      userDisconnected,
    });
    if (disposed) return;
    epoch += 1;
    if (userDisconnected) return;
    const next = parseEip1193ChainId(rawChainId);
    if (next == null) return;
    if (account == null) return;
    chainId = next;
    emit();
  };

  const connectListener = () => {
    walletDiag("controller.connectEvent", { disposed, userDisconnected });
    if (disposed || userDisconnected) return;
    void controller.refresh();
  };

  const disconnectListener = () => {
    walletDiag("controller.disconnectEvent", { disposed });
    if (disposed) return;
    epoch += 1;
    connecting = false;
    clearActive();
    emit();
  };

  function detachListeners(from: Eip1193Provider | null): void {
    if (!from?.removeListener) return;
    from.removeListener("accountsChanged", accountsListener);
    from.removeListener("chainChanged", chainListener);
    from.removeListener("connect", connectListener);
    from.removeListener("disconnect", disconnectListener);
    walletDiag("controller.listeners.detached", {});
  }

  function attachListeners(to: Eip1193Provider | null): void {
    if (!to?.on) return;
    to.on("accountsChanged", accountsListener);
    to.on("chainChanged", chainListener);
    to.on("connect", connectListener);
    to.on("disconnect", disconnectListener);
    walletDiag("controller.listeners.attached", { events: 4 });
  }

  /** Re-detects the injected provider; rewires listeners on replacement. */
  function ensureProvider(): void {
    const result = detect();
    if (result.provider !== provider) {
      walletDiag("controller.provider.replaced", {
        hadProvider: provider != null,
        hasProvider: result.provider != null,
      });
      detachListeners(provider);
      provider = result.provider;
      attachListeners(provider);
      epoch += 1;
      clearActive();
    }
    available = result.available && provider != null;
  }

  attachListeners(provider);

  async function readAuthorizedAccounts(
    p: Eip1193Provider,
  ): Promise<readonly `0x${string}`[]> {
    const raw = await p.request({ method: "eth_accounts" });
    const list = Array.isArray(raw) ? raw : [];
    return list
      .map((entry) => normalizeEip1193Account(entry))
      .filter((entry): entry is `0x${string}` => entry != null);
  }

  const controller: BrowserWalletController = {
    snapshot,
    getProvider() {
      return provider;
    },
    isAppSessionActive() {
      return !userDisconnected;
    },
    setRequiredChainId(next) {
      if (requiredChainId === next) return;
      walletDiag("controller.requiredChain", { from: requiredChainId, to: next });
      requiredChainId = next;
      emit();
    },
    subscribe(listener) {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
      };
    },
    async refresh() {
      ensureProvider();
      walletDiag("controller.refresh.start", {
        available,
        userDisconnected,
        epoch,
      });
      if (!available || !provider) {
        clearActive();
        return emit();
      }
      if (userDisconnected) {
        clearActive();
        return emit();
      }
      const p = provider;
      const e = epoch;
      try {
        const accounts = await readAuthorizedAccounts(p);
        if (disposed || e !== epoch) {
          walletDiag("controller.refresh.dropped", { stage: "accounts", epochChanged: e !== epoch });
          return snapshot();
        }
        const next = accounts[0] ?? null;
        walletDiag("controller.refresh.accounts", {
          count: accounts.length,
          first: next ? shortAddr(next) : null,
        });
        if (!next) {
          const hint = await readLockHint(p);
          if (disposed || e !== epoch) return snapshot();
          lockHint = hint;
          clearActive();
          rejected = false;
          return emit();
        }
        const nextChain = parseEip1193ChainId(
          await p.request({ method: "eth_chainId" }),
        );
        if (disposed || e !== epoch) {
          walletDiag("controller.refresh.dropped", { stage: "chain", epochChanged: e !== epoch });
          return snapshot();
        }
        account = next;
        chainId = nextChain;
        rejected = false;
        lastError = null;
        lockHint = "unknown";
        return emit();
      } catch (error) {
        walletDiag("controller.refresh.error", summarizeError(error));
        if (disposed || e !== epoch) return snapshot();
        clearActive();
        return emit();
      }
    },
    async connect() {
      ensureProvider();
      if (!available || !provider) {
        clearActive();
        return emit();
      }
      const p = provider;
      walletDiag("controller.connect.request", { method: "eth_requestAccounts" });
      userDisconnected = false;
      connecting = true;
      rejected = false;
      lastError = null;
      epoch += 1;
      emit();
      try {
        const requested = await p.request({ method: "eth_requestAccounts" });
        const requestedList = (Array.isArray(requested) ? requested : [])
          .map((entry) => normalizeEip1193Account(entry))
          .filter((entry): entry is `0x${string}` => entry != null);
        const authorized = await readAuthorizedAccounts(p);
        const confirmed = authorized[0] ?? null;
        walletDiag("controller.connect.result", {
          requested: requestedList.map((a) => shortAddr(a)),
          authorized: authorized.map((a) => shortAddr(a)),
        });
        const consistent =
          confirmed != null &&
          (requestedList.length === 0 || requestedList.includes(confirmed));
        if (!confirmed || !consistent) {
          clearActive();
          rejected = true;
          lastError = "locked-or-unauthorized";
          lockHint = await readLockHint(p);
        } else {
          const nextChain = parseEip1193ChainId(
            await p.request({ method: "eth_chainId" }),
          );
          account = confirmed;
          chainId = nextChain;
          lockHint = "unknown";
          writeAppSessionActive(sessionStorage, true);
          // Never auto wallet_switchEthereumChain.
        }
      } catch (error) {
        walletDiag("controller.connect.error", {
          ...summarizeError(error),
          classified: classifyConnectError(error),
        });
        clearActive();
        rejected = true;
        lastError = classifyConnectError(error);
        lockHint = await readLockHint(p);
      } finally {
        connecting = false;
        epoch += 1;
      }
      return emit();
    },
    disconnect() {
      walletDiag("controller.disconnect.app", {});
      userDisconnected = true;
      writeAppSessionActive(sessionStorage, false);
      epoch += 1;
      connecting = false;
      rejected = false;
      lastError = null;
      clearActive();
      return emit();
    },
    async requestSwitchNetwork() {
      if (requiredChainId == null) return snapshot();
      const result = await controller.requestSwitchChain(requiredChainId);
      return result.snapshot;
    },
    async requestSwitchChain(targetChainId) {
      ensureProvider();
      walletDiag("controller.switch.request", {
        target: targetChainId,
        currentChain: chainId,
      });
      if (!available || !provider || userDisconnected || account == null) {
        return { outcome: "unavailable", snapshot: snapshot() };
      }
      const p = provider;
      try {
        await p.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: `0x${targetChainId.toString(16)}` }],
        });
        const actual = parseEip1193ChainId(
          await p.request({ method: "eth_chainId" }),
        );
        walletDiag("controller.switch.readback", { target: targetChainId, actual });
        epoch += 1;
        chainId = actual;
        const next = emit();
        return {
          outcome: actual === targetChainId ? "switched" : "error",
          snapshot: next,
        };
      } catch (error) {
        const outcome = classifySwitchChainError(error);
        walletDiag("controller.switch.error", { ...summarizeError(error), outcome });
        try {
          const actual = parseEip1193ChainId(
            await p.request({ method: "eth_chainId" }),
          );
          if (actual != null && actual !== chainId) {
            epoch += 1;
            chainId = actual;
            return { outcome, snapshot: emit() };
          }
        } catch {
          // Keep the last known actual chain.
        }
        return { outcome, snapshot: snapshot() };
      }
    },
    dispose() {
      walletDiag("controller.dispose", { subscribers: subscribers.size });
      disposed = true;
      detachListeners(provider);
      subscribers.clear();
    },
  };

  return controller;
}

/**
 * Test double — mock EIP-1193 provider. Never talks to a real wallet.
 */
export type MockEip1193Provider = Eip1193Provider & {
  readonly calls: readonly Eip1193RequestArguments[];
  readonly signTypedDataCalls: readonly Eip1193RequestArguments[];
  setAccounts(accounts: readonly `0x${string}`[]): void;
  setChainId(chainId: number): void;
  setRejectConnect(reject: boolean): void;
  setRejectSign(reject: boolean): void;
  /**
   * Simulates site authorization. While false, eth_accounts returns [] (e.g.
   * locked wallet / no permission) and accountsChanged fires with [].
   */
  setAuthorized(authorized: boolean): void;
  /**
   * What eth_requestAccounts does: "approve" authorizes, "reject" throws 4001,
   * "fail" throws a generic error, "unconfirmed" returns accounts without
   * authorizing (eth_accounts stays empty).
   */
  setConnectMode(mode: "approve" | "reject" | "fail" | "unconfirmed"): void;
  /** Makes wallet_switchEthereumChain throw this EIP-1193 error code. */
  setSwitchRejectCode(code: number | null): void;
  /** Emits a raw provider event (connect / disconnect / custom). */
  emit(event: string, ...args: unknown[]): void;
  listenerCount(event?: string): number;
};

export function createMockEip1193Provider(options?: {
  readonly accounts?: readonly `0x${string}`[];
  readonly chainId?: number;
  readonly rejectConnect?: boolean;
  /** Initial site authorization (default true). False → eth_accounts is []. */
  readonly authorized?: boolean;
  readonly rejectSign?: boolean;
  readonly ethBalanceWei?: bigint;
  readonly usdcBalanceRaw?: bigint;
  readonly rejectBalance?: boolean;
  readonly signResponse?:
    | `0x${string}`
    | ((args: Eip1193RequestArguments) => `0x${string}` | Promise<`0x${string}`>);
}): MockEip1193Provider {
  let accounts = [...(options?.accounts ?? [])];
  let authorized = options?.authorized !== false;
  let connectMode: "approve" | "reject" | "fail" | "unconfirmed" =
    options?.rejectConnect === true ? "reject" : "approve";
  let switchRejectCode: number | null = null;
  let chainId = options?.chainId ?? JAMBO_SEPOLIA_CHAIN_ID;
  let rejectSign = options?.rejectSign === true;
  let ethBalanceWei = options?.ethBalanceWei ?? 10n ** 16n; // 0.01 ETH
  let usdcBalanceRaw = options?.usdcBalanceRaw ?? 1000n; // 0.001 USDC
  let rejectBalance = options?.rejectBalance === true;
  const signResponse =
    options?.signResponse ??
    (("0x" + "11".repeat(65)) as `0x${string}`);
  const calls: Eip1193RequestArguments[] = [];
  const signTypedDataCalls: Eip1193RequestArguments[] = [];
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  const provider: MockEip1193Provider = {
    get calls() {
      return calls;
    },
    get signTypedDataCalls() {
      return signTypedDataCalls;
    },
    setAccounts(next) {
      accounts = [...next];
      for (const fn of listeners.get("accountsChanged") ?? []) {
        fn(authorized ? accounts : []);
      }
    },
    setChainId(next) {
      chainId = next;
      for (const fn of listeners.get("chainChanged") ?? []) {
        fn(`0x${next.toString(16)}`);
      }
    },
    setRejectConnect(reject) {
      connectMode = reject ? "reject" : "approve";
    },
    setConnectMode(mode) {
      connectMode = mode;
    },
    setSwitchRejectCode(code) {
      switchRejectCode = code;
    },
    setAuthorized(next) {
      authorized = next;
      for (const fn of listeners.get("accountsChanged") ?? []) {
        fn(next ? accounts : []);
      }
    },
    emit(event, ...args) {
      for (const fn of [...(listeners.get(event) ?? [])]) fn(...args);
    },
    listenerCount(event) {
      if (event) return listeners.get(event)?.size ?? 0;
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
    setRejectSign(reject) {
      rejectSign = reject;
    },
    on(event, listener) {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
    },
    removeListener(event, listener) {
      listeners.get(event)?.delete(listener);
    },
    async request(args) {
      calls.push(args);
      switch (args.method) {
        case "eth_accounts":
          return authorized ? accounts : [];
        case "eth_requestAccounts":
          if (connectMode === "reject") {
            throw Object.assign(new Error("user_rejected_request"), {
              code: 4001,
            });
          }
          if (connectMode === "fail") {
            throw new Error("wallet_internal_error");
          }
          if (accounts.length === 0) {
            accounts = [
              "0x1111111111111111111111111111111111111111" as `0x${string}`,
            ];
          }
          if (connectMode === "approve") authorized = true;
          return accounts;
        case "eth_chainId":
          return `0x${chainId.toString(16)}`;
        case "eth_getBalance":
          if (rejectBalance) throw new Error("eth_getBalance_failed");
          return `0x${ethBalanceWei.toString(16)}`;
        case "eth_call": {
          if (rejectBalance) throw new Error("eth_call_failed");
          const params = Array.isArray(args.params) ? args.params : [];
          const first = params[0] as { data?: string } | undefined;
          const data = typeof first?.data === "string" ? first.data : "";
          if (data.startsWith("0x70a08231")) {
            return `0x${usdcBalanceRaw.toString(16).padStart(64, "0")}`;
          }
          throw new Error("unsupported_mock_eth_call");
        }
        case "eth_signTypedData_v4":
          signTypedDataCalls.push(args);
          if (rejectSign) {
            throw new Error("user_rejected_signature");
          }
          return typeof signResponse === "function"
            ? await signResponse(args)
            : signResponse;
        case "wallet_switchEthereumChain": {
          if (switchRejectCode != null) {
            throw Object.assign(new Error("switch_rejected"), {
              code: switchRejectCode,
            });
          }
          const params = Array.isArray(args.params) ? args.params : [];
          const first = params[0] as { chainId?: string } | undefined;
          const next = parseEip1193ChainId(first?.chainId);
          if (next == null) {
            throw new Error("invalid_switch_chain_id");
          }
          chainId = next;
          for (const fn of listeners.get("chainChanged") ?? []) {
            fn(`0x${next.toString(16)}`);
          }
          return null;
        }
        default:
          throw new Error(`unsupported_mock_eip1193_method:${args.method}`);
      }
    },
  };

  return provider;
}

/** Wrong-network cannot enable Jambo payment signing. */
export function isJamboPaymentNetworkReady(
  snapshot: Pick<BrowserWalletSnapshot, "state" | "chainId" | "account">,
): boolean {
  return (
    snapshot.state === "connected" &&
    snapshot.account != null &&
    snapshot.chainId === JAMBO_SEPOLIA_CHAIN_ID
  );
}

/**
 * True when the account or chain the wallet is bound to changed. Any
 * account-/network-bound payment preparation (unpaid quote, per-hire
 * authorization context, typed-data request) must be invalidated and
 * re-established for the new binding; it is never silently re-bound.
 */
export function walletBindingChanged(
  previous: { readonly account: string | null; readonly chainId: number | null },
  next: { readonly account: string | null; readonly chainId: number | null },
): boolean {
  return previous.account !== next.account || previous.chainId !== next.chainId;
}
