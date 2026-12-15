/**
 * D18.4-A2 — opt-in wallet diagnostics are purely observational and sanitized.
 * Mock providers only; no real wallet, signature, payment or LLM.
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  createBrowserWalletController,
  createMockEip1193Provider,
} from "../src/ui/browser-wallet-eip1193.ts";
import {
  __enableWalletDiagForTests,
  __resetWalletDiagForTests,
  captureWalletDiagSnapshot,
  formatWalletDiagTrace,
  getWalletDiagEntries,
  redactText,
  registerWalletDiagController,
  resolveWalletDiagEnabled,
  sanitizeDiagValue,
  shortAddr,
  startWalletDiagObserver,
  walletDiag,
} from "../src/ui/wallet-diagnostics.ts";

const A = "0xd388ab098ed3e84c0d808776440b48f685198498" as const;
const B = "0x2222222222222222222222222222222222222222" as const;

type FakeWindow = Record<string, unknown>;

function installWindow(
  win: FakeWindow,
): () => void {
  const g = globalThis as unknown as { window?: FakeWindow };
  const prev = g.window;
  g.window = win;
  return () => {
    g.window = prev;
  };
}

function fakeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

afterEach(() => {
  __resetWalletDiagForTests();
});

describe("D18.4-A2 diagnostics are off by default and sanitized", () => {
  it("records nothing and attaches nothing when disabled", () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: 84532 });
    const restore = installWindow({ ethereum: provider, location: { search: "" } });
    try {
      expect(resolveWalletDiagEnabled()).toBe(false);
      walletDiag("x", { a: 1 });
      const stop = startWalletDiagObserver();
      expect(getWalletDiagEntries()).toHaveLength(0);
      expect(provider.listenerCount()).toBe(0);
      stop();
    } finally {
      restore();
    }
  });

  it("enables only with ?walletDiag=1, remembers per tab, and ?walletDiag=0 clears", () => {
    const storage = fakeStorage();
    let restore = installWindow({ location: { search: "?walletDiag=1" }, sessionStorage: storage });
    expect(resolveWalletDiagEnabled()).toBe(true);
    restore();
    restore = installWindow({ location: { search: "" }, sessionStorage: storage });
    expect(resolveWalletDiagEnabled()).toBe(true);
    restore();
    restore = installWindow({ location: { search: "?walletDiag=0" }, sessionStorage: storage });
    expect(resolveWalletDiagEnabled()).toBe(false);
    restore();
    restore = installWindow({ location: { search: "" }, sessionStorage: storage });
    expect(resolveWalletDiagEnabled()).toBe(false);
    restore();
  });

  it("shortens addresses, redacts long hex, drops secret-looking fields", () => {
    expect(shortAddr(A)).toBe("0xd388…8498");
    const sig = `0x${"ab".repeat(65)}`;
    expect(redactText(`signed ${sig} for ${A}`)).toBe("signed [redacted-hex] for 0xd388…8498");
    const out = sanitizeDiagValue({
      account: A,
      privateKey: "0xdeadbeef",
      authorization: "Bearer abc",
      nested: { signature: sig, ok: 1 },
    }) as Record<string, unknown>;
    expect(out.account).toBe("0xd388…8498");
    expect(out.privateKey).toBe("[dropped]");
    expect(out.authorization).toBe("[dropped]");
    expect((out.nested as Record<string, unknown>).signature).toBe("[dropped]");
    __enableWalletDiagForTests();
    walletDiag("e", { account: A, sig });
    const trace = formatWalletDiagTrace();
    expect(trace).not.toContain(A);
    expect(trace).not.toContain("abababab");
  });
});

describe("D18.4-A2 observer is purely observational", () => {
  it("adds read-only listeners, sees raw events, makes only eth_accounts/eth_chainId reads, and cleans up", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: 84532 });
    const restore = installWindow({
      ethereum: provider,
      location: { search: "?walletDiag=1" },
      sessionStorage: fakeStorage(),
      addEventListener() {},
      removeEventListener() {},
    });
    try {
      expect(resolveWalletDiagEnabled()).toBe(true);
      const stop = startWalletDiagObserver();
      expect(provider.listenerCount()).toBe(4);

      provider.setChainId(8453);
      provider.setAccounts([B]);
      const events = getWalletDiagEntries().filter((e) => e.event === "provider.event");
      expect(events.map((e) => e.data?.event)).toEqual(["chainChanged", "accountsChanged"]);
      expect(JSON.stringify(events)).not.toContain(B);

      await captureWalletDiagSnapshot("test");
      const methods = new Set(provider.calls.map((c) => c.method));
      for (const m of methods) expect(["eth_accounts", "eth_chainId"]).toContain(m);
      expect(provider.signTypedDataCalls).toHaveLength(0);

      stop();
      expect(provider.listenerCount()).toBe(0);
    } finally {
      restore();
    }
  });

  it("a snapshot flags a controller that is not following the provider", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: 84532 });
    const restore = installWindow({
      ethereum: provider,
      location: { search: "" },
      document: { querySelector: () => null },
    });
    try {
      __enableWalletDiagForTests();
      const controller = createBrowserWalletController({ provider, requiredChainId: null });
      await controller.refresh();
      registerWalletDiagController({
        snapshot: () => controller.snapshot(),
        getProvider: () => controller.getProvider(),
        isAppSessionActive: () => controller.isAppSessionActive(),
      });
      // Simulate the failure class we need to detect: provider moves, controller does not.
      controller.dispose();
      provider.setChainId(8453);
      await captureWalletDiagSnapshot("divergence");
      const snap = getWalletDiagEntries().filter((e) => e.event === "snapshot").at(-1);
      const div = snap?.data?.divergences as string[];
      expect(div).toContain("provider≠controller(chain)");
    } finally {
      restore();
    }
  });

  it("controller behavior is identical with diagnostics enabled", async () => {
    const run = async (diag: boolean) => {
      const provider = createMockEip1193Provider({ accounts: [A], chainId: 84532 });
      if (diag) __enableWalletDiagForTests();
      const c = createBrowserWalletController({ provider, requiredChainId: null, sessionStorage: null });
      await c.refresh();
      provider.setAccounts([B]);
      provider.setChainId(8453);
      const snap = c.snapshot();
      c.dispose();
      return { account: snap.account, chainId: snap.chainId, state: snap.state, calls: provider.calls.map((x) => x.method) };
    };
    const off = await run(false);
    __resetWalletDiagForTests();
    const on = await run(true);
    expect(on).toEqual(off);
  });
});
