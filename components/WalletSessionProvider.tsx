"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  createBrowserWalletController,
  type BrowserWalletController,
  type BrowserWalletSnapshot,
  type WalletSwitchChainResult,
} from "../src/ui/browser-wallet-eip1193.ts";

export type WalletSessionValue = {
  readonly wallet: BrowserWalletSnapshot;
  readonly requiredChainId: number;
  readonly setRequiredChainId: (chainId: number) => void;
  readonly connect: () => Promise<BrowserWalletSnapshot>;
  readonly disconnect: () => BrowserWalletSnapshot;
  readonly requestSwitchNetwork: () => Promise<BrowserWalletSnapshot>;
  readonly requestSwitchChain: (
    targetChainId: number,
  ) => Promise<WalletSwitchChainResult>;
  readonly refresh: () => Promise<BrowserWalletSnapshot>;
  readonly getProvider: () => ReturnType<BrowserWalletController["getProvider"]>;
  readonly invalidateGeneration: number;
};

const WalletSessionContext = createContext<WalletSessionValue | null>(null);

/** MVP default is Base Sepolia; Agent402 Mainnet panels raise this to 8453. */
const DEFAULT_REQUIRED_CHAIN_ID = 84532;

function emptySnapshot(requiredChainId: number): BrowserWalletSnapshot {
  return {
    available: false,
    state: "unavailable",
    account: null,
    chainId: null,
    networkLabel: null,
    caip2: null,
    jamboNetworkReady: false,
    boundNetworkReady: false,
    requiredChainId,
    synthetic: false,
    source: "eip1193",
    mode: "D121_BROWSER_EIP1193 / NO_REAL_SIGNING / NO_LIVE_PAYMENT / GATE_CLOSED",
  };
}

/**
 * App-level EIP-1193 wallet session for header + hire payment surfaces.
 * Explicit user connect only. No auto-sign / auto-pay / silent switch.
 * D13.8: intentional disconnect persists (controller app-session flag) —
 * eth_accounts refresh / provider events do not silently reconnect.
 */
export function WalletSessionProvider(props: {
  readonly children: ReactNode;
  readonly initialRequiredChainId?: number;
}) {
  const [requiredChainId, setRequiredChainIdState] = useState(
    props.initialRequiredChainId ?? DEFAULT_REQUIRED_CHAIN_ID,
  );
  const [wallet, setWallet] = useState<BrowserWalletSnapshot>(() =>
    emptySnapshot(requiredChainId),
  );
  const [invalidateGeneration, setInvalidateGeneration] = useState(0);
  const controllerRef = useRef<BrowserWalletController | null>(null);
  const lastAccountRef = useRef<string | null>(null);
  const lastChainRef = useRef<number | null>(null);

  useEffect(() => {
    const controller = createBrowserWalletController({ requiredChainId });
    controllerRef.current = controller;
    let cancelled = false;
    void controller.refresh().then((snap) => {
      if (!cancelled) {
        setWallet(snap);
        lastAccountRef.current = snap.account;
        lastChainRef.current = snap.chainId;
      }
    });
    const timer = window.setInterval(() => {
      void controller.refresh().then((snap) => {
        if (cancelled) return;
        const accountChanged = snap.account !== lastAccountRef.current;
        const chainChanged = snap.chainId !== lastChainRef.current;
        lastAccountRef.current = snap.account;
        lastChainRef.current = snap.chainId;
        setWallet(snap);
        if (accountChanged || chainChanged) {
          setInvalidateGeneration((n) => n + 1);
        }
      });
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [requiredChainId]);

  const setRequiredChainId = useCallback((chainId: number) => {
    setRequiredChainIdState(chainId);
  }, []);

  const connect = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller) return emptySnapshot(requiredChainId);
    const snap = await controller.connect();
    lastAccountRef.current = snap.account;
    lastChainRef.current = snap.chainId;
    setWallet(snap);
    setInvalidateGeneration((n) => n + 1);
    return snap;
  }, [requiredChainId]);

  const disconnect = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return emptySnapshot(requiredChainId);
    const snap = controller.disconnect();
    lastAccountRef.current = snap.account;
    lastChainRef.current = snap.chainId;
    setWallet(snap);
    setInvalidateGeneration((n) => n + 1);
    return snap;
  }, [requiredChainId]);

  const requestSwitchNetwork = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller) return emptySnapshot(requiredChainId);
    const snap = await controller.requestSwitchNetwork();
    lastAccountRef.current = snap.account;
    lastChainRef.current = snap.chainId;
    setWallet(snap);
    setInvalidateGeneration((n) => n + 1);
    return snap;
  }, [requiredChainId]);

  const requestSwitchChain = useCallback(
    async (targetChainId: number): Promise<WalletSwitchChainResult> => {
      const controller = controllerRef.current;
      if (!controller) {
        return {
          outcome: "unavailable",
          snapshot: emptySnapshot(requiredChainId),
        };
      }
      const result = await controller.requestSwitchChain(targetChainId);
      lastAccountRef.current = result.snapshot.account;
      lastChainRef.current = result.snapshot.chainId;
      setWallet(result.snapshot);
      setInvalidateGeneration((n) => n + 1);
      return result;
    },
    [requiredChainId],
  );

  const refresh = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller) return emptySnapshot(requiredChainId);
    const snap = await controller.refresh();
    const accountChanged = snap.account !== lastAccountRef.current;
    const chainChanged = snap.chainId !== lastChainRef.current;
    lastAccountRef.current = snap.account;
    lastChainRef.current = snap.chainId;
    setWallet(snap);
    if (accountChanged || chainChanged) {
      setInvalidateGeneration((n) => n + 1);
    }
    return snap;
  }, [requiredChainId]);

  const getProvider = useCallback(
    () => controllerRef.current?.getProvider() ?? null,
    [],
  );

  const value = useMemo<WalletSessionValue>(
    () => ({
      wallet,
      requiredChainId,
      setRequiredChainId,
      connect,
      disconnect,
      requestSwitchNetwork,
      requestSwitchChain,
      refresh,
      getProvider,
      invalidateGeneration,
    }),
    [
      wallet,
      requiredChainId,
      setRequiredChainId,
      connect,
      disconnect,
      requestSwitchNetwork,
      requestSwitchChain,
      refresh,
      getProvider,
      invalidateGeneration,
    ],
  );

  return (
    <WalletSessionContext.Provider value={value}>
      {props.children}
    </WalletSessionContext.Provider>
  );
}

export function useWalletSession(): WalletSessionValue {
  const ctx = useContext(WalletSessionContext);
  if (!ctx) {
    throw new Error("useWalletSession requires WalletSessionProvider");
  }
  return ctx;
}

export function useOptionalWalletSession(): WalletSessionValue | null {
  return useContext(WalletSessionContext);
}
