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
  walletBindingChanged,
} from "../src/ui/browser-wallet-eip1193.ts";
import {
  noteStoreNotification,
  registerWalletDiagController,
  requestWalletDiagSnapshot,
  resolveWalletDiagEnabled,
  setWalletBuildIdentity,
  shortAddr,
  startWalletDiagObserver,
  walletDiag,
} from "../src/ui/wallet-diagnostics.ts";
import { WalletDiagnosticsPanel } from "./WalletDiagnosticsPanel.tsx";

export type WalletSessionValue = {
  readonly wallet: BrowserWalletSnapshot;
  /**
   * Chain the currently mounted network-sensitive payment surface needs, or
   * null when none does (browsing, Discover, conversation). Never a global
   * "preferred" network: Base Mainnet and Base Sepolia are both supported.
   */
  readonly requiredChainId: number | null;
  readonly setRequiredChainId: (chainId: number | null) => void;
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

function emptySnapshot(requiredChainId: number | null): BrowserWalletSnapshot {
  return {
    available: false,
    state: "unavailable",
    account: null,
    chainId: null,
    networkLabel: null,
    chainName: null,
    chainSupported: null,
    caip2: null,
    jamboNetworkReady: false,
    boundNetworkReady: false,
    requiredChainId,
    lastError: null,
    lockHint: "unknown",
    synthetic: false,
    source: "eip1193",
    mode: "D121_BROWSER_EIP1193 / NO_REAL_SIGNING / NO_LIVE_PAYMENT / GATE_CLOSED",
  };
}

/**
 * App-level EIP-1193 wallet session for header + hire payment surfaces.
 * One controller for the app lifetime. The provider is authoritative: state is
 * restored only from non-interactive eth_accounts / eth_chainId and kept in
 * sync by accountsChanged / chainChanged / connect / disconnect events plus a
 * non-interactive re-read when the tab regains focus (no polling).
 * Explicit user connect only. No auto-sign / auto-pay / silent switch.
 * D13.8: intentional disconnect persists — events never silently reconnect.
 */
export function WalletSessionProvider(props: {
  readonly children: ReactNode;
  readonly initialRequiredChainId?: number | null;
}) {
  const initialRequired = props.initialRequiredChainId ?? null;
  const [requiredChainId, setRequiredChainIdState] = useState<number | null>(
    initialRequired,
  );
  const [wallet, setWallet] = useState<BrowserWalletSnapshot>(() =>
    emptySnapshot(initialRequired),
  );
  const [invalidateGeneration, setInvalidateGeneration] = useState(0);
  const controllerRef = useRef<BrowserWalletController | null>(null);
  const requiredRef = useRef<number | null>(initialRequired);
  const lastAccountRef = useRef<string | null>(null);
  const lastChainRef = useRef<number | null>(null);

  const publish = useCallback(
    (snap: BrowserWalletSnapshot, forceInvalidate = false) => {
      const changed = walletBindingChanged(
        { account: lastAccountRef.current, chainId: lastChainRef.current },
        snap,
      );
      lastAccountRef.current = snap.account;
      lastChainRef.current = snap.chainId;
      noteStoreNotification({
        account: snap.account ? shortAddr(snap.account) : null,
        chainId: snap.chainId,
        state: snap.state,
        bindingChanged: changed,
        forced: forceInvalidate,
      });
      setWallet(snap);
      if (changed || forceInvalidate) {
        setInvalidateGeneration((n) => n + 1);
      }
    },
    [],
  );

  useEffect(() => {
    const diagOn = resolveWalletDiagEnabled();
    if (diagOn) {
      setWalletBuildIdentity({
        commit: process.env.NEXT_PUBLIC_AGENTHIRE_BUILD_COMMIT ?? "unknown",
        dirty: process.env.NEXT_PUBLIC_AGENTHIRE_BUILD_DIRTY ?? "unknown",
        builtAtIso: process.env.NEXT_PUBLIC_AGENTHIRE_BUILD_TIME ?? "unknown",
      });
    }
    const stopObserver = diagOn ? startWalletDiagObserver() : () => {};
    const controller = createBrowserWalletController({
      requiredChainId: requiredRef.current,
    });
    controllerRef.current = controller;
    registerWalletDiagController(
      diagOn
        ? {
            snapshot: () => controller.snapshot(),
            getProvider: () => controller.getProvider(),
            isAppSessionActive: () => controller.isAppSessionActive(),
          }
        : null,
    );
    walletDiag("provider.mounted", { controllerCreated: true });
    const unsubscribe = controller.subscribe((snap) => publish(snap));
    void controller.refresh();

    const resync = () => {
      if (document.visibilityState === "hidden") return;
      walletDiag("resync", { visibility: document.visibilityState });
      void controller.refresh().then(() => requestWalletDiagSnapshot("after:resync"));
    };
    document.addEventListener("visibilitychange", resync);
    window.addEventListener("focus", resync);

    return () => {
      document.removeEventListener("visibilitychange", resync);
      window.removeEventListener("focus", resync);
      unsubscribe();
      controller.dispose();
      registerWalletDiagController(null);
      stopObserver();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [publish]);

  const setRequiredChainId = useCallback((chainId: number | null) => {
    requiredRef.current = chainId;
    setRequiredChainIdState(chainId);
    controllerRef.current?.setRequiredChainId(chainId);
  }, []);

  const connect = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller) return emptySnapshot(requiredRef.current);
    const snap = await controller.connect();
    publish(snap, true);
    return snap;
  }, [publish]);

  const disconnect = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return emptySnapshot(requiredRef.current);
    const snap = controller.disconnect();
    publish(snap, true);
    return snap;
  }, [publish]);

  const requestSwitchNetwork = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller) return emptySnapshot(requiredRef.current);
    const snap = await controller.requestSwitchNetwork();
    publish(snap);
    return snap;
  }, [publish]);

  const requestSwitchChain = useCallback(
    async (targetChainId: number): Promise<WalletSwitchChainResult> => {
      const controller = controllerRef.current;
      if (!controller) {
        return {
          outcome: "unavailable",
          snapshot: emptySnapshot(requiredRef.current),
        };
      }
      const result = await controller.requestSwitchChain(targetChainId);
      publish(result.snapshot);
      return result;
    },
    [publish],
  );

  const refresh = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller) return emptySnapshot(requiredRef.current);
    const snap = await controller.refresh();
    publish(snap);
    return snap;
  }, [publish]);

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
      <WalletDiagnosticsPanel />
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
