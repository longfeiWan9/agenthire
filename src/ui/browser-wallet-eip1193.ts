/**
 * D12.1 — Thin EIP-1193 browser wallet adapter (Architecture A foundation).
 * D13.8 — Intentional app-session disconnect (no auto-reconnect from eth_accounts).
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

export type BrowserWalletSnapshot = {
  readonly available: boolean;
  readonly state: BrowserWalletConnectionState;
  readonly account: `0x${string}` | null;
  readonly chainId: number | null;
  readonly networkLabel: string | null;
  readonly caip2: `eip155:${number}` | null;
  /**
   * @deprecated Prefer boundNetworkReady — kept for Jambo Sepolia UI compat.
   * True when connected on the controller's requiredChainId (default 84532).
   */
  readonly jamboNetworkReady: boolean;
  /** Connected on the server-bound required chain (8453 or 84532). Still ≠ paid-ready. */
  readonly boundNetworkReady: boolean;
  readonly requiredChainId: number;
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

export type BrowserWalletController = {
  readonly snapshot: () => BrowserWalletSnapshot;
  /** Explicit user-initiated connect only (eth_requestAccounts). */
  readonly connect: () => Promise<BrowserWalletSnapshot>;
  /**
   * App-level disconnect — clears local session and persists intentional
   * disconnect so eth_accounts / provider events cannot silently reconnect.
   * Does not revoke extension site permissions.
   */
  readonly disconnect: () => BrowserWalletSnapshot;
  /**
   * Explicit user-initiated network switch only. Never called automatically.
   * Uses wallet_switchEthereumChain for the controller's requiredChainId.
   */
  readonly requestSwitchNetwork: () => Promise<BrowserWalletSnapshot>;
  /**
   * Explicit user-initiated switch to a chosen chain (wallet_switchEthereumChain
   * only: never wallet_addEthereumChain, signatures, or transactions).
   */
  readonly requestSwitchChain: (
    targetChainId: number,
  ) => Promise<WalletSwitchChainResult>;
  readonly refresh: () => Promise<BrowserWalletSnapshot>;
  readonly getProvider: () => Eip1193Provider | null;
  /** True when the app session is actively connected (not intentional disconnect). */
  readonly isAppSessionActive: () => boolean;
  readonly dispose: () => void;
};

/** sessionStorage key — app session vs extension authorization. */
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

function readAppSessionActive(
  storage: WalletAppSessionStorage | null,
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(WALLET_APP_SESSION_STORAGE_KEY) === "connected";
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
  if (chainId === JAMBO_SEPOLIA_CHAIN_ID) return "Base Sepolia";
  if (chainId === 8453) return "Base Mainnet";
  if (chainId == null) return null;
  return `chain:${chainId}`;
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
  readonly requiredChainId: number;
}): BrowserWalletConnectionState {
  if (!input.available) return "unavailable";
  if (input.connecting) return "connecting";
  if (input.rejected && !input.account) return "rejected";
  if (!input.account) return "disconnected";
  if (input.chainId !== input.requiredChainId) return "wrong-network";
  return "connected";
}

export function createBrowserWalletController(options?: {
  readonly provider?: Eip1193Provider | null;
  readonly detect?: () => DetectBrowserEthereumResult;
  readonly requiredChainId?: number;
  /** Override sessionStorage (tests). Null disables persistence. */
  readonly sessionStorage?: WalletAppSessionStorage | null;
}): BrowserWalletController {
  const requiredChainId = options?.requiredChainId ?? JAMBO_SEPOLIA_CHAIN_ID;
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
  /** App session connected — independent of extension still authorizing the site. */
  let appSessionActive = readAppSessionActive(sessionStorage);
  let account: `0x${string}` | null = null;
  let chainId: number | null = null;
  let provider: Eip1193Provider | null = detect().provider;
  let available = detect().available && provider != null;

  const accountsListener = (accounts: unknown) => {
    if (disposed) return;
    const list = Array.isArray(accounts) ? accounts : [];
    const next = normalizeEip1193Account(list[0]);
    if (!appSessionActive) {
      // Intentional disconnect / never connected — ignore authorized accounts.
      if (!next) {
        account = null;
        chainId = null;
        rejected = false;
      }
      return;
    }
    account = next;
    if (!next) {
      chainId = null;
      rejected = false;
      appSessionActive = false;
      writeAppSessionActive(sessionStorage, false);
    }
  };

  const chainListener = (hexChainId: unknown) => {
    if (disposed) return;
    if (!appSessionActive) return;
    chainId = parseEip1193ChainId(hexChainId);
  };

  const disconnectListener = () => {
    if (disposed) return;
    account = null;
    chainId = null;
    connecting = false;
    appSessionActive = false;
    writeAppSessionActive(sessionStorage, false);
  };

  function attachListeners(p: Eip1193Provider | null) {
    if (!p?.on) return;
    p.on("accountsChanged", accountsListener);
    p.on("chainChanged", chainListener);
    p.on("disconnect", disconnectListener);
  }

  function detachListeners(p: Eip1193Provider | null) {
    if (!p?.removeListener) return;
    p.removeListener("accountsChanged", accountsListener);
    p.removeListener("chainChanged", chainListener);
    p.removeListener("disconnect", disconnectListener);
  }

  attachListeners(provider);

  const snapshot = (): BrowserWalletSnapshot => {
    const state = deriveState({
      available,
      connecting,
      rejected,
      account,
      chainId,
      requiredChainId,
    });
    const boundNetworkReady =
      state === "connected" &&
      account != null &&
      chainId === requiredChainId;
    return {
      available,
      state,
      account,
      chainId,
      networkLabel: networkLabelFor(chainId),
      caip2: caip2For(chainId),
      jamboNetworkReady: boundNetworkReady,
      boundNetworkReady,
      requiredChainId,
      synthetic: false,
      source: "eip1193",
      mode: BROWSER_WALLET_EIP1193_MODE,
    };
  };

  async function switchChain(
    targetChainId: number,
  ): Promise<WalletSwitchChainResult> {
    if (!appSessionActive) {
      return { outcome: "unavailable", snapshot: snapshot() };
    }
    const detected = detect();
    if (detected.provider !== provider) {
      detachListeners(provider);
      provider = detected.provider;
      attachListeners(provider);
    }
    available = detected.available && provider != null;
    if (!provider || !available) {
      return { outcome: "unavailable", snapshot: snapshot() };
    }
    try {
      await provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: `0x${targetChainId.toString(16)}` }],
      });
      const rawChain = await provider.request({ method: "eth_chainId" });
      chainId = parseEip1193ChainId(rawChain);
      return { outcome: "switched", snapshot: snapshot() };
    } catch (error) {
      return { outcome: classifySwitchChainError(error), snapshot: snapshot() };
    }
  }

  return {
    snapshot,
    getProvider() {
      return provider;
    },
    isAppSessionActive() {
      return appSessionActive;
    },
    dispose() {
      disposed = true;
      detachListeners(provider);
    },
    disconnect() {
      connecting = false;
      rejected = false;
      account = null;
      chainId = null;
      appSessionActive = false;
      writeAppSessionActive(sessionStorage, false);
      return snapshot();
    },
    async requestSwitchNetwork() {
      const result = await switchChain(requiredChainId);
      return result.snapshot;
    },
    async requestSwitchChain(targetChainId: number) {
      return switchChain(targetChainId);
    },
    async refresh() {
      const detected = detect();
      if (detected.provider !== provider) {
        detachListeners(provider);
        provider = detected.provider;
        available = detected.available && provider != null;
        attachListeners(provider);
      } else {
        available = detected.available && provider != null;
      }
      if (!provider || !available) {
        account = null;
        chainId = null;
        return snapshot();
      }
      // Without an active app session, never adopt eth_accounts (fixes disconnect
      // auto-reconnect while the extension still authorizes the site).
      if (!appSessionActive) {
        account = null;
        chainId = null;
        return snapshot();
      }
      try {
        const accounts = (await provider.request({
          method: "eth_accounts",
        })) as unknown;
        const list = Array.isArray(accounts) ? accounts : [];
        account = normalizeEip1193Account(list[0]);
        if (account) {
          const rawChain = await provider.request({ method: "eth_chainId" });
          chainId = parseEip1193ChainId(rawChain);
        } else {
          chainId = null;
          appSessionActive = false;
          writeAppSessionActive(sessionStorage, false);
        }
        rejected = false;
      } catch {
        // Soft-fail refresh — keep last known local snapshot shape safe.
      }
      return snapshot();
    },
    async connect() {
      const detected = detect();
      if (detected.provider !== provider) {
        detachListeners(provider);
        provider = detected.provider;
        attachListeners(provider);
      }
      available = detected.available && provider != null;
      if (!provider || !available) {
        connecting = false;
        rejected = false;
        account = null;
        chainId = null;
        return snapshot();
      }

      connecting = true;
      rejected = false;
      try {
        const accounts = (await provider.request({
          method: "eth_requestAccounts",
        })) as unknown;
        const list = Array.isArray(accounts) ? accounts : [];
        account = normalizeEip1193Account(list[0]);
        if (!account) {
          rejected = true;
          chainId = null;
          appSessionActive = false;
          writeAppSessionActive(sessionStorage, false);
        } else {
          const rawChain = await provider.request({ method: "eth_chainId" });
          chainId = parseEip1193ChainId(rawChain);
          appSessionActive = true;
          writeAppSessionActive(sessionStorage, true);
          // Never auto wallet_switchEthereumChain — wrong network stays wrong-network.
        }
      } catch {
        account = null;
        chainId = null;
        rejected = true;
        appSessionActive = false;
        writeAppSessionActive(sessionStorage, false);
      } finally {
        connecting = false;
      }
      return snapshot();
    },
  };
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
};

export function createMockEip1193Provider(options?: {
  readonly accounts?: readonly `0x${string}`[];
  readonly chainId?: number;
  readonly rejectConnect?: boolean;
  readonly rejectSign?: boolean;
  readonly ethBalanceWei?: bigint;
  readonly usdcBalanceRaw?: bigint;
  readonly rejectBalance?: boolean;
  readonly signResponse?:
    | `0x${string}`
    | ((args: Eip1193RequestArguments) => `0x${string}` | Promise<`0x${string}`>);
}): MockEip1193Provider {
  let accounts = [...(options?.accounts ?? [])];
  let chainId = options?.chainId ?? JAMBO_SEPOLIA_CHAIN_ID;
  let rejectConnect = options?.rejectConnect === true;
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
        fn(accounts);
      }
    },
    setChainId(next) {
      chainId = next;
      for (const fn of listeners.get("chainChanged") ?? []) {
        fn(`0x${next.toString(16)}`);
      }
    },
    setRejectConnect(reject) {
      rejectConnect = reject;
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
          return accounts;
        case "eth_requestAccounts":
          if (rejectConnect) {
            throw new Error("user_rejected_request");
          }
          if (accounts.length === 0) {
            accounts = [
              "0x1111111111111111111111111111111111111111" as `0x${string}`,
            ];
          }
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
