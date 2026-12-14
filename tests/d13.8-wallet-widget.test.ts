/**
 * D13.8 — Wallet widget: persistent disconnect + read-only balances.
 * Isolated mock EIP-1193 only. NO_LIVE_QUOTE / NO_SIGN / NO_PAY / GATE_CLOSED.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/index.ts";
import {
  compactNetworkLabel,
  explorerAddressUrl,
  fetchWalletBalances,
  formatAtomicAmount,
  usdcContractForChain,
} from "../src/ui/browser-wallet-balances.ts";
import {
  createBrowserWalletController,
  createMockEip1193Provider,
  WALLET_APP_SESSION_STORAGE_KEY,
  type WalletAppSessionStorage,
} from "../src/ui/browser-wallet-eip1193.ts";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function memoryStorage(
  initial?: Record<string, string>,
): WalletAppSessionStorage & { store: Record<string, string> } {
  const store = { ...(initial ?? {}) };
  return {
    store,
    getItem(key) {
      return store[key] ?? null;
    },
    setItem(key, value) {
      store[key] = value;
    },
    removeItem(key) {
      delete store[key];
    },
  };
}

describe("D13.8 intentional disconnect (no auto-reconnect)", () => {
  it("keeps disconnect after refresh while extension still authorizes accounts", async () => {
    const storage = memoryStorage();
    const provider = createMockEip1193Provider({
      accounts: ["0xd388111111111111111111111111111111118498"],
      chainId: 8453,
    });
    const wallet = createBrowserWalletController({
      provider,
      requiredChainId: 8453,
      sessionStorage: storage,
    });

    const connected = await wallet.connect();
    expect(connected.state).toBe("connected");
    expect(wallet.isAppSessionActive()).toBe(true);
    expect(storage.getItem(WALLET_APP_SESSION_STORAGE_KEY)).toBe("connected");

    const disconnected = wallet.disconnect();
    expect(disconnected.state).toBe("disconnected");
    expect(disconnected.account).toBeNull();
    expect(wallet.isAppSessionActive()).toBe(false);
    expect(storage.getItem(WALLET_APP_SESSION_STORAGE_KEY)).toBe(
      "disconnected",
    );

    // Extension still returns eth_accounts — must NOT reconnect.
    const afterRefresh = await wallet.refresh();
    expect(afterRefresh.state).toBe("disconnected");
    expect(afterRefresh.account).toBeNull();
    expect(wallet.isAppSessionActive()).toBe(false);

    // accountsChanged with authorized account while intentional disconnect — ignore.
    provider.setAccounts([
      "0xd388111111111111111111111111111111118498",
    ]);
    expect(wallet.snapshot().state).toBe("disconnected");
    expect(wallet.snapshot().account).toBeNull();

    // Explicit Connect restores session.
    const reconnected = await wallet.connect();
    expect(reconnected.state).toBe("connected");
    expect(reconnected.account).toBe(
      "0xd388111111111111111111111111111111118498",
    );
    wallet.dispose();
  });

  it("persists intentional disconnect across controller remount", async () => {
    const storage = memoryStorage();
    const provider = createMockEip1193Provider({
      accounts: ["0xd388111111111111111111111111111111118498"],
      chainId: 8453,
    });
    const first = createBrowserWalletController({
      provider,
      requiredChainId: 8453,
      sessionStorage: storage,
    });
    await first.connect();
    first.disconnect();
    first.dispose();

    const remounted = createBrowserWalletController({
      provider,
      requiredChainId: 8453,
      sessionStorage: storage,
    });
    const snap = await remounted.refresh();
    expect(snap.state).toBe("disconnected");
    expect(snap.account).toBeNull();
    expect(remounted.isAppSessionActive()).toBe(false);
    remounted.dispose();
  });

  it("restores app session after remount when previously connected", async () => {
    const storage = memoryStorage();
    const provider = createMockEip1193Provider({
      accounts: ["0xd388111111111111111111111111111111118498"],
      chainId: 8453,
    });
    const first = createBrowserWalletController({
      provider,
      requiredChainId: 8453,
      sessionStorage: storage,
    });
    await first.connect();
    first.dispose();

    const remounted = createBrowserWalletController({
      provider,
      requiredChainId: 8453,
      sessionStorage: storage,
    });
    expect(remounted.isAppSessionActive()).toBe(true);
    const snap = await remounted.refresh();
    expect(snap.state).toBe("connected");
    expect(snap.account).toBe("0xd388111111111111111111111111111111118498");
    remounted.dispose();
  });
});

describe("D13.8 read-only balances", () => {
  it("formats atomic amounts losslessly (0.001 USDC visible)", () => {
    expect(formatAtomicAmount(1000n, 6)).toBe("0.001");
    expect(formatAtomicAmount(0n, 6)).toBe("0");
    expect(formatAtomicAmount(10n ** 18n, 18, 6)).toBe("1");
    expect(formatAtomicAmount(15n * 10n ** 15n, 18, 6)).toBe("0.015");
  });

  it("maps USDC contracts per connected network", () => {
    expect(usdcContractForChain(8453)).toBe(
      "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    );
    expect(usdcContractForChain(84532)).toBe(
      "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    );
    expect(usdcContractForChain(1)).toBeNull();
  });

  it("fetches ETH + USDC without signing or quoting", async () => {
    const provider = createMockEip1193Provider({
      accounts: ["0xd388111111111111111111111111111111118498"],
      chainId: 8453,
      ethBalanceWei: 25n * 10n ** 15n,
      usdcBalanceRaw: 1000n,
    });
    const snap = await fetchWalletBalances({
      provider,
      account: "0xd388111111111111111111111111111111118498",
      chainId: 8453,
    });
    expect(snap.status).toBe("ready");
    expect(snap.ethHuman).toBe("0.025");
    expect(snap.usdcHuman).toBe("0.001");
    expect(snap.usdcContract).toBe(
      "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    );
    const methods = provider.calls.map((c) => c.method);
    expect(methods).toContain("eth_getBalance");
    expect(methods).toContain("eth_call");
    expect(methods).not.toContain("eth_requestAccounts");
    expect(methods).not.toContain("eth_signTypedData_v4");
  });

  it("does not fake zero when balance fetch fails", async () => {
    const provider = createMockEip1193Provider({
      accounts: ["0xd388111111111111111111111111111111118498"],
      chainId: 8453,
      rejectBalance: true,
    });
    const snap = await fetchWalletBalances({
      provider,
      account: "0xd388111111111111111111111111111111118498",
      chainId: 8453,
    });
    expect(snap.status).toBe("unavailable");
    expect(snap.ethHuman).toBeNull();
    expect(snap.usdcHuman).toBeNull();
    expect(snap.ethWei).toBeNull();
  });

  it("marks unsupported network USDC without inventing a contract", async () => {
    const provider = createMockEip1193Provider({
      chainId: 1,
      ethBalanceWei: 1n,
    });
    const snap = await fetchWalletBalances({
      provider,
      account: "0xd388111111111111111111111111111111118498",
      chainId: 1,
    });
    expect(snap.status).toBe("unsupported-network");
    expect(snap.ethHuman).toBe("0");
    expect(snap.usdcContract).toBeNull();
    expect(snap.usdcHuman).toBeNull();
  });

  it("builds BaseScan URLs and compact Base label", () => {
    expect(
      explorerAddressUrl(8453, "0xd388111111111111111111111111111111118498"),
    ).toBe(
      "https://basescan.org/address/0xd388111111111111111111111111111111118498",
    );
    expect(
      explorerAddressUrl(84532, "0xd388111111111111111111111111111111118498"),
    ).toContain("sepolia.basescan.org");
    expect(compactNetworkLabel(8453, "Base Mainnet")).toBe("Base");
  });
});

describe("D13.8 UI wiring + boundaries", () => {
  it("HeaderWalletControl exposes compact menu affordances", () => {
    const src = read("components/HeaderWalletControl.tsx");
    const card = read("components/WalletMenuCard.tsx");
    expect(card).toMatch(/header-wallet-balances/);
    expect(card).toMatch(/header-wallet-basescan/);
    expect(card).toMatch(/header-wallet-disconnect/);
    expect(src).toMatch(/compactNetworkLabel/);
    expect(src).toMatch(/fetchWalletBalances/);
    expect(src).not.toMatch(/wallet\.account\}<\/div>/); // no full address by default
  });

  it("menu CSS stays compact 300–340px", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/min-width:\s*300px/);
    expect(css).toMatch(/max-width:\s*340px/);
    expect(css).toMatch(/header-wallet-disconnect/);
  });

  it("keeps live gate closed and does not open Day 14 quote path", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    const header = read("components/HeaderWalletControl.tsx");
    expect(header).not.toMatch(/loadFreshAgent402Quote|eth_signTypedData/);
    const balances = read("src/ui/browser-wallet-balances.ts");
    expect(balances).toMatch(/NO_QUOTE/);
  });
});
