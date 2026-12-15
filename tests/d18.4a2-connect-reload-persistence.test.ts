/**
 * D18.4-A2 — Persisted in-app disconnect flag across reloads.
 * A reload is simulated by creating a new controller over the same provider
 * and the same (tab-scoped) storage. Mock providers only.
 */

import { describe, expect, it } from "vitest";
import {
  createBrowserWalletController,
  createMockEip1193Provider,
  WALLET_APP_SESSION_STORAGE_KEY,
  type WalletAppSessionStorage,
} from "../src/ui/browser-wallet-eip1193.ts";

const A = "0xd388ab098ed3e84c0d808776440b48f685198498" as const;
const SEPOLIA = 84532;

function tabStorage(): WalletAppSessionStorage & { store: Record<string, string> } {
  const store: Record<string, string> = {};
  return {
    store,
    getItem: (k) => store[k] ?? null,
    setItem: (k, v) => {
      store[k] = v;
    },
    removeItem: (k) => {
      delete store[k];
    },
  };
}

function reload(
  provider: ReturnType<typeof createMockEip1193Provider>,
  storage: WalletAppSessionStorage | null,
) {
  return createBrowserWalletController({
    provider,
    sessionStorage: storage,
    requiredChainId: null,
  });
}

describe("D18.4-A2 connect / disconnect flag persistence across reload", () => {
  it("connect then reload (no Disconnect) silently restores via eth_accounts only", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA, authorized: false });
    const storage = tabStorage();
    const first = reload(provider, storage);
    expect((await first.connect()).account).toBe(A);
    first.dispose();

    const before = provider.calls.length;
    const second = reload(provider, storage);
    const snap = await second.refresh();
    expect(snap.account).toBe(A);
    expect(snap.chainId).toBe(SEPOLIA);
    expect(snap.state).toBe("connected");
    const reloadCalls = provider.calls.slice(before).map((c) => c.method);
    expect(reloadCalls).not.toContain("eth_requestAccounts");
    second.dispose();
  });

  it("Disconnect then reload stays disconnected until an explicit Connect", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const storage = tabStorage();
    const first = reload(provider, storage);
    await first.connect();
    first.disconnect();
    first.dispose();
    expect(storage.store[WALLET_APP_SESSION_STORAGE_KEY]).toBe("disconnected");

    const second = reload(provider, storage);
    expect((await second.refresh()).account).toBeNull();
    expect(second.isAppSessionActive()).toBe(false);
    second.dispose();
  });

  it("a successful Connect after Disconnect clears the persisted flag, not just memory", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const storage = tabStorage();
    const first = reload(provider, storage);
    await first.connect();
    first.disconnect();
    expect(storage.store[WALLET_APP_SESSION_STORAGE_KEY]).toBe("disconnected");
    expect((await first.connect()).account).toBe(A);
    expect(storage.store[WALLET_APP_SESSION_STORAGE_KEY]).toBe("connected");
    first.dispose();

    const second = reload(provider, storage);
    expect((await second.refresh()).account).toBe(A);
    expect(second.isAppSessionActive()).toBe(true);
    second.dispose();
  });

  it("a failed or rejected Connect after Disconnect leaves the persisted flag set (still disconnected after reload)", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const storage = tabStorage();
    const first = reload(provider, storage);
    await first.connect();
    first.disconnect();
    provider.setConnectMode("reject");
    expect((await first.connect()).account).toBeNull();
    expect(storage.store[WALLET_APP_SESSION_STORAGE_KEY]).toBe("disconnected");
    first.dispose();

    const second = reload(provider, storage);
    expect((await second.refresh()).account).toBeNull();
    second.dispose();
  });

  it("when storage cannot be written the connection still restores after reload", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA, authorized: false });
    const broken: WalletAppSessionStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };
    const first = reload(provider, broken);
    expect((await first.connect()).account).toBe(A);
    first.dispose();
    const second = reload(provider, broken);
    expect((await second.refresh()).account).toBe(A);
    second.dispose();
  });

  it("a new tab (empty sessionStorage) restores an authorized account even if another tab disconnected", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const tabOne = tabStorage();
    const c1 = reload(provider, tabOne);
    await c1.connect();
    c1.disconnect();
    c1.dispose();
    const tabTwo = tabStorage();
    const c2 = reload(provider, tabTwo);
    expect((await c2.refresh()).account).toBe(A);
    c2.dispose();
  });
});
