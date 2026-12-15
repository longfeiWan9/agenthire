/**
 * D18.4-A — Wallet connection and network management corrections.
 * Mock EIP-1193 providers only. No real wallet, no signatures, no payment,
 * no network or LLM access (the controller never touches the network).
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  shortenAddress,
  WalletMenuCard,
  type WalletMenuCardProps,
} from "../components/WalletMenuCard.tsx";
import {
  createBrowserTypedDataSignerBackend,
  createGuardedBrowserTypedDataSigner,
} from "../src/payment/execution-prep/browser-typed-data-signer.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  type LiveExecutionGate,
} from "../src/payment/execution-prep/index.ts";
import { pinExactEip3009Offer } from "../src/payment/x402-buyer/index.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";
import {
  requiredChainIdForServiceNetwork,
} from "../src/payment/autonomous/mvp-hire-network.ts";
import {
  emptyWalletBalances,
  explorerAddressUrl,
  fetchWalletBalances,
  usdcContractForChain,
} from "../src/ui/browser-wallet-balances.ts";
import {
  createBrowserWalletController,
  createMockEip1193Provider,
  walletBindingChanged,
  WALLET_APP_SESSION_STORAGE_KEY,
  type BrowserWalletSnapshot,
  type Eip1193Provider,
  type WalletAppSessionStorage,
} from "../src/ui/browser-wallet-eip1193.ts";
import {
  paymentAvailabilityForIdentity,
} from "../src/ui/service-payment-availability.ts";
import {
  chainDisplayName,
  isSupportedWalletChain,
  knownChainName,
  SUPPORTED_WALLET_CHAIN_IDS,
} from "../src/ui/wallet-networks.ts";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const A = "0xd388ab098ed3e84c0d808776440b48f685198498" as const;
const B = "0x2222222222222222222222222222222222222222" as const;
const MAINNET = 8453;
const SEPOLIA = 84532;

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function memoryStorage(
  initial?: Record<string, string>,
): WalletAppSessionStorage & { store: Record<string, string> } {
  const store = { ...(initial ?? {}) };
  return {
    store,
    getItem: (key) => store[key] ?? null,
    setItem: (key, value) => {
      store[key] = value;
    },
    removeItem: (key) => {
      delete store[key];
    },
  };
}

function methodsOf(provider: { calls: readonly { method: string }[] }) {
  return provider.calls.map((c) => c.method);
}

function track(controller: ReturnType<typeof createBrowserWalletController>) {
  const seen: BrowserWalletSnapshot[] = [];
  const stop = controller.subscribe((snap) => seen.push(snap));
  return { seen, stop };
}

describe("D18.4-A connection (provider is authoritative)", () => {
  it("W-T01 no provider: unavailable, no calls, no fabricated account", async () => {
    const controller = createBrowserWalletController({
      detect: () => ({ available: false, provider: null, reason: "no-window-ethereum" }),
      sessionStorage: null,
      requiredChainId: null,
    });
    expect(controller.snapshot().state).toBe("unavailable");
    const refreshed = await controller.refresh();
    const connected = await controller.connect();
    expect(refreshed.account).toBeNull();
    expect(connected.state).toBe("unavailable");
    expect(connected.account).toBeNull();
    controller.dispose();
  });

  it("W-T02 provider present but no authorized account: disconnected, never prompts", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], authorized: false, chainId: MAINNET });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    const snap = await controller.refresh();
    expect(snap.state).toBe("disconnected");
    expect(snap.account).toBeNull();
    expect(snap.chainId).toBeNull();
    expect(methodsOf(provider)).not.toContain("eth_requestAccounts");
    controller.dispose();
  });

  it("W-T03 cached connected marker without provider authorization is not connected", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], authorized: false });
    const storage = memoryStorage({ [WALLET_APP_SESSION_STORAGE_KEY]: "connected" });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: storage,
      requiredChainId: null,
    });
    const snap = await controller.refresh();
    expect(snap.account).toBeNull();
    expect(snap.state).toBe("disconnected");
    expect(snap.boundNetworkReady).toBe(false);
    expect(methodsOf(provider)).not.toContain("eth_requestAccounts");
    controller.dispose();
  });

  it("W-T04 explicit connect uses eth_requestAccounts and confirms via eth_accounts", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], authorized: false, chainId: MAINNET });
    const storage = memoryStorage();
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: storage,
      requiredChainId: null,
    });
    await controller.refresh();
    expect(controller.snapshot().account).toBeNull();
    const snap = await controller.connect();
    const order = methodsOf(provider);
    expect(order.indexOf("eth_requestAccounts")).toBeGreaterThanOrEqual(0);
    expect(order.lastIndexOf("eth_accounts")).toBeGreaterThan(
      order.indexOf("eth_requestAccounts"),
    );
    expect(snap.state).toBe("connected");
    expect(snap.account).toBe(A);
    expect(snap.chainId).toBe(MAINNET);
    expect(snap.lastError).toBeNull();
    expect(storage.store[WALLET_APP_SESSION_STORAGE_KEY]).toBe("connected");
    controller.dispose();
  });

  it("W-T05 rejected / failed / unconfirmed connect: not connected, concise error, retryable", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], authorized: false });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });

    provider.setConnectMode("reject");
    let snap = await controller.connect();
    expect(snap.account).toBeNull();
    expect(snap.state).toBe("rejected");
    expect(snap.lastError).toBe("rejected");
    expect(snap.boundNetworkReady).toBe(false);

    provider.setConnectMode("fail");
    snap = await controller.connect();
    expect(snap.account).toBeNull();
    expect(snap.lastError).toBe("failed");

    // Provider returns accounts from eth_requestAccounts but does not report
    // the site as authorized (e.g. locked): never shown as connected.
    provider.setConnectMode("unconfirmed");
    snap = await controller.connect();
    expect(snap.account).toBeNull();
    expect(snap.state).toBe("rejected");
    expect(snap.lastError).toBe("locked-or-unauthorized");
    expect(snap.chainId).toBeNull();

    provider.setConnectMode("approve");
    snap = await controller.connect();
    expect(snap.state).toBe("connected");
    expect(snap.account).toBe(A);
    expect(snap.lastError).toBeNull();
    controller.dispose();
  });

  it("W-T05b wallet-specific lock hint supplements but never gates", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], authorized: false });
    (provider as unknown as { _metamask: unknown })._metamask = {
      isUnlocked: async () => false,
    };
    provider.setConnectMode("unconfirmed");
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    const snap = await controller.connect();
    expect(snap.lockHint).toBe("locked");
    expect(snap.account).toBeNull();
    // Without the wallet-specific API the hint is simply unknown.
    const plain = createMockEip1193Provider({ accounts: [A], authorized: false });
    plain.setConnectMode("unconfirmed");
    const other = createBrowserWalletController({
      provider: plain,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    expect((await other.connect()).lockHint).toBe("unknown");
    controller.dispose();
    other.dispose();
  });

  it("W-T06 empty accounts event clears active account and chain; re-authorization restores", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    await controller.connect();
    const { seen } = track(controller);
    provider.setAuthorized(false);
    const snap = controller.snapshot();
    expect(snap.account).toBeNull();
    expect(snap.chainId).toBeNull();
    expect(snap.state).toBe("disconnected");
    expect(seen.at(-1)?.account).toBeNull();
    provider.setAuthorized(true);
    await flush();
    expect(controller.snapshot().account).toBe(A);
    expect(controller.snapshot().chainId).toBe(SEPOLIA);
    controller.dispose();
  });

  it("W-T07 app-level disconnect: provider events cannot restore; explicit connect can", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const storage = memoryStorage();
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: storage,
      requiredChainId: null,
    });
    await controller.connect();
    const snap = controller.disconnect();
    expect(snap.account).toBeNull();
    expect(storage.store[WALLET_APP_SESSION_STORAGE_KEY]).toBe("disconnected");
    provider.setAccounts([B]);
    provider.setChainId(MAINNET);
    await controller.refresh();
    expect(controller.snapshot().account).toBeNull();
    expect(controller.snapshot().chainId).toBeNull();
    const again = await controller.connect();
    expect(again.account).toBe(B);
    controller.dispose();
  });

  it("W-T08 reload: restores only with provider authorization and no intentional disconnect", async () => {
    const authorized = createMockEip1193Provider({ accounts: [A], chainId: MAINNET });
    const restored = createBrowserWalletController({
      provider: authorized,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    const snap = await restored.refresh();
    expect(snap.account).toBe(A);
    expect(snap.chainId).toBe(MAINNET);
    expect(methodsOf(authorized)).not.toContain("eth_requestAccounts");

    const unauthorized = createMockEip1193Provider({ accounts: [A], authorized: false });
    const none = createBrowserWalletController({
      provider: unauthorized,
      sessionStorage: memoryStorage({ [WALLET_APP_SESSION_STORAGE_KEY]: "connected" }),
      requiredChainId: null,
    });
    expect((await none.refresh()).account).toBeNull();

    const disconnectedByUser = createBrowserWalletController({
      provider: authorized,
      sessionStorage: memoryStorage({ [WALLET_APP_SESSION_STORAGE_KEY]: "disconnected" }),
      requiredChainId: null,
    });
    expect((await disconnectedByUser.refresh()).account).toBeNull();
    restored.dispose();
    none.dispose();
    disconnectedByUser.dispose();
  });
});

describe("D18.4-A account and network sync", () => {
  it("W-T09 account A to B updates the active account without prompting", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: MAINNET });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    await controller.connect();
    const { seen } = track(controller);
    provider.setAccounts([B]);
    expect(controller.snapshot().account).toBe(B);
    expect(seen.at(-1)?.account).toBe(B);
    expect(methodsOf(provider).filter((m) => m === "eth_requestAccounts")).toHaveLength(1);
    controller.dispose();
  });

  it("W-T10 address display, explorer and generation follow the new account", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    const before = await controller.connect();
    provider.setAccounts([B]);
    const after = controller.snapshot();
    expect(shortenAddress(after.account!)).toBe("0x2222…2222");
    expect(shortenAddress(before.account!)).not.toBe(shortenAddress(after.account!));
    expect(explorerAddressUrl(after.chainId, after.account)).toBe(
      `https://sepolia.basescan.org/address/${B}`,
    );
    expect(walletBindingChanged(before, after)).toBe(true);
    expect(walletBindingChanged(after, after)).toBe(false);
    controller.dispose();
  });

  it("W-T11 balances are read for the new account and carry its identity", async () => {
    const provider = createMockEip1193Provider({
      accounts: [A],
      chainId: SEPOLIA,
      ethBalanceWei: 2n * 10n ** 18n,
      usdcBalanceRaw: 5_000_000n,
    });
    const forA = await fetchWalletBalances({ provider, account: A, chainId: SEPOLIA });
    provider.calls.length;
    const forB = await fetchWalletBalances({ provider, account: B, chainId: SEPOLIA });
    expect(forA.account).toBe(A);
    expect(forB.account).toBe(B);
    const balanceCalls = provider.calls.filter((c) => c.method === "eth_getBalance");
    expect((balanceCalls.at(-1)?.params as unknown[])[0]).toBe(B);
    expect(forB.status).toBe("ready");
    expect(forB.usdcHuman).toBe("5");
    // Header refetches whenever account or chain changes (no polling timer).
    const header = read("components/HeaderWalletControl.tsx");
    expect(header).toContain("[wallet.account, wallet.chainId, wallet.state, getProvider]");
    expect(header).not.toMatch(/setInterval/);
  });

  it("W-T12 account change invalidates payment binding; prior payer authorization cannot sign for B", async () => {
    expect(walletBindingChanged({ account: A, chainId: SEPOLIA }, { account: B, chainId: SEPOLIA })).toBe(true);
    const panel = read("components/BrowserWalletPaymentPanel.tsx");
    expect(panel).toContain("invalidateGeneration");
    expect(panel).toContain("actionInvalidateSelfServiceUnpaidQuote");
    expect(panel).toContain("actionInvalidatePerHireManualAuthorization");
    expect(panel).toContain("payerBoundRef.current = false");

    const envelope = JSON.parse(
      readFileSync(
        join(ROOT, "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json"),
        "utf8",
      ),
    ) as PaymentRequiredEnvelope;
    const pinned = pinExactEip3009Offer({
      offer: envelope.accepts[0]!,
      resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    });
    const openGate: LiveExecutionGate = {
      open: true,
      reason: "test-only",
      optionBActive: false,
      realSigningAuthorized: true,
      livePaymentAuthorized: true,
    };
    const provider = createMockEip1193Provider({ accounts: [B] });
    const backendForB = createBrowserTypedDataSignerBackend({
      provider,
      address: B,
      getBoundChainId: () => SEPOLIA,
    });
    const adapter = createGuardedBrowserTypedDataSigner({
      pinned,
      backend: backendForB,
      gate: openGate,
      expectedPayer: B,
    });
    await expect(
      adapter.signTypedData({
        domain: {
          name: String(pinned.extra.name ?? "USDC"),
          version: String(pinned.extra.version ?? "2"),
          chainId: SEPOLIA,
          verifyingContract: pinned.asset,
        },
        types: {
          TransferWithAuthorization: [
            { name: "from", type: "address" },
            { name: "to", type: "address" },
            { name: "value", type: "uint256" },
            { name: "validAfter", type: "uint256" },
            { name: "validBefore", type: "uint256" },
            { name: "nonce", type: "bytes32" },
          ],
        },
        primaryType: "TransferWithAuthorization",
        message: {
          from: A,
          to: pinned.payTo,
          value: pinned.amount,
          validAfter: 0n,
          validBefore: 2n ** 53n,
          nonce: "0x0000000000000000000000000000000000000000000000000000000000000001",
        },
      }),
    ).rejects.toThrow(/payer|from|ACCOUNT/i);
    expect(provider.signTypedDataCalls).toHaveLength(0);
  });

  it("W-T13 Base Mainnet is supported: no wrong-network state or note", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: MAINNET });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    const snap = await controller.connect();
    expect(snap.state).toBe("connected");
    expect(snap.chainSupported).toBe(true);
    expect(snap.chainName).toBe("Base Mainnet");
    expect(isSupportedWalletChain(MAINNET)).toBe(true);
    controller.dispose();
  });

  it("W-T14 Base Sepolia is supported and identified as Base Sepolia", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    const snap = await controller.connect();
    expect(snap.state).toBe("connected");
    expect(snap.chainSupported).toBe(true);
    expect(snap.chainName).toBe("Base Sepolia");
    expect(usdcContractForChain(SEPOLIA)).not.toBeNull();
    controller.dispose();
  });

  it("W-T15 unsupported chain: actual name when known, honest id otherwise, still connected", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: 1 });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    const snap = await controller.connect();
    expect(snap.state).toBe("connected");
    expect(snap.account).toBe(A);
    expect(snap.chainSupported).toBe(false);
    expect(snap.chainName).toBe("Ethereum Mainnet");
    provider.setChainId(999_999);
    const unknown = controller.snapshot();
    expect(unknown.chainSupported).toBe(false);
    expect(unknown.chainName).toBeNull();
    expect(chainDisplayName(999_999)).toBe("Unknown network (chain 999999)");
    expect(knownChainName(MAINNET)).toBe("Base Mainnet");
    expect(unknown.state).toBe("connected");
    controller.dispose();
  });

  it("W-T16 external chain change updates state without reload and notifies subscribers", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    await controller.connect();
    const { seen } = track(controller);
    provider.setChainId(MAINNET);
    expect(controller.snapshot().chainId).toBe(MAINNET);
    expect(seen.at(-1)?.chainName).toBe("Base Mainnet");
    provider.setChainId(1);
    expect(seen.at(-1)?.chainSupported).toBe(false);
    provider.setChainId(SEPOLIA);
    expect(seen.at(-1)?.chainName).toBe("Base Sepolia");
    expect(explorerAddressUrl(MAINNET, A)).toBe(`https://basescan.org/address/${A}`);
    controller.dispose();
  });

  it("W-T17 app-initiated switch waits for provider confirmation and reads the chain back", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    await controller.connect();
    const result = await controller.requestSwitchChain(MAINNET);
    expect(result.outcome).toBe("switched");
    expect(result.snapshot.chainId).toBe(MAINNET);
    const order = methodsOf(provider);
    expect(order.lastIndexOf("eth_chainId")).toBeGreaterThan(
      order.indexOf("wallet_switchEthereumChain"),
    );
    expect(order).not.toContain("wallet_addEthereumChain");
    expect(order).not.toContain("eth_signTypedData_v4");
    controller.dispose();
  });

  it("W-T18 rejected / pending / unsupported switch keeps the actual chain, no optimistic update", async () => {
    for (const [code, outcome] of [
      [4001, "rejected"],
      [-32002, "pending"],
      [4902, "unsupported"],
    ] as const) {
      const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
      provider.setSwitchRejectCode(code);
      const controller = createBrowserWalletController({
        provider,
        sessionStorage: memoryStorage(),
        requiredChainId: null,
      });
      await controller.connect();
      const { seen } = track(controller);
      const result = await controller.requestSwitchChain(MAINNET);
      expect(result.outcome).toBe(outcome);
      expect(result.snapshot.chainId).toBe(SEPOLIA);
      expect(seen.every((s) => s.chainId === SEPOLIA)).toBe(true);
      controller.dispose();
    }
  });

  it("W-T19 balances and explorer are network-specific (approved USDC per chain)", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: MAINNET });
    const mainnet = await fetchWalletBalances({ provider, account: A, chainId: MAINNET });
    expect(mainnet.status).toBe("ready");
    expect(mainnet.usdcContract).toBe(usdcContractForChain(MAINNET));
    provider.setChainId(SEPOLIA);
    const sepolia = await fetchWalletBalances({ provider, account: A, chainId: SEPOLIA });
    expect(sepolia.usdcContract).toBe(usdcContractForChain(SEPOLIA));
    expect(sepolia.usdcContract).not.toBe(mainnet.usdcContract);
    expect(explorerAddressUrl(SEPOLIA, A)).toContain("sepolia.basescan.org");
    expect(explorerAddressUrl(MAINNET, A)).not.toContain("sepolia");
    expect(explorerAddressUrl(1, A)).toBeNull();
    // A chain that moved mid-fetch must never be reported as the requested one.
    const racing = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const origin = racing.request.bind(racing);
    let first = true;
    (racing as { request: Eip1193Provider["request"] }).request = async (args) => {
      const out = await origin(args);
      if (first && args.method === "eth_call") {
        first = false;
        racing.setChainId(MAINNET);
      }
      return out;
    };
    const raced = await fetchWalletBalances({ provider: racing, account: A, chainId: SEPOLIA });
    expect(raced.status).toBe("unavailable");
    expect(raced.error).toBe("stale");
    expect(raced.ethHuman).toBeNull();
    // Unsupported chains never display another chain's native balance as ETH.
    expect(read("components/HeaderWalletControl.tsx")).toContain("isSupportedWalletChain(chainId)");
  });

  it("W-T20 no duplicate provider listeners across refresh / connect / switch", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    const baseline = provider.listenerCount();
    expect(baseline).toBe(4);
    await controller.refresh();
    await controller.connect();
    await controller.requestSwitchChain(MAINNET);
    controller.disconnect();
    await controller.refresh();
    expect(provider.listenerCount()).toBe(baseline);
    for (const event of ["accountsChanged", "chainChanged", "connect", "disconnect"]) {
      expect(provider.listenerCount(event)).toBe(1);
    }
    controller.dispose();
  });

  it("W-T21 dispose removes listeners and silences subscribers", async () => {
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    await controller.connect();
    const { seen } = track(controller);
    controller.dispose();
    expect(provider.listenerCount()).toBe(0);
    const count = seen.length;
    provider.setAccounts([B]);
    provider.setChainId(MAINNET);
    expect(seen).toHaveLength(count);

    // Provider replacement rewires listeners to the new provider.
    const first = createMockEip1193Provider({ accounts: [A] });
    const second = createMockEip1193Provider({ accounts: [B] });
    let current: Eip1193Provider = first;
    const swapping = createBrowserWalletController({
      detect: () => ({ available: true, provider: current, reason: "ok" }),
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    await swapping.refresh();
    expect(swapping.snapshot().account).toBe(A);
    current = second;
    await swapping.refresh();
    expect(first.listenerCount()).toBe(0);
    expect(second.listenerCount()).toBe(4);
    expect(swapping.snapshot().account).toBe(B);
    swapping.dispose();
    expect(second.listenerCount()).toBe(0);
  });

  it("W-T22 stale async results never overwrite newer state", async () => {
    // A slow eth_accounts answer for A must not clobber an accountsChanged event for B.
    const provider = createMockEip1193Provider({ accounts: [A], chainId: SEPOLIA });
    const origin = provider.request.bind(provider);
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let hold = false;
    (provider as { request: Eip1193Provider["request"] }).request = async (args) => {
      const out = await origin(args);
      if (hold && args.method === "eth_accounts") await gate;
      return out;
    };
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    hold = true;
    const slow = controller.refresh();
    await flush();
    provider.setAccounts([B]);
    release!();
    await slow;
    hold = false;
    expect(controller.snapshot().account).toBe(B);

    // Balance results for a previous account / chain are discarded by the guard.
    const stale = await fetchWalletBalances({
      provider: createMockEip1193Provider({ accounts: [A] }),
      account: A,
      chainId: SEPOLIA,
      isCurrent: () => false,
    });
    expect(stale.status).toBe("unavailable");
    expect(stale.error).toBe("stale");
    expect(stale.ethHuman).toBeNull();
    expect(read("components/HeaderWalletControl.tsx")).toContain("balanceGenRef.current !== gen");
    controller.dispose();
  });
});

describe("D18.4-A action-specific network validation", () => {
  it("W-T23 Discover and browsing are independent of wallet network", () => {
    const wallets = [
      "components/DiscoverAgents.tsx",
      "components/DiscoverFilters.tsx",
      "components/AgentDiscoverCard.tsx",
      "components/AgentCard.tsx",
      "components/AgentServiceTabs.tsx",
    ];
    for (const file of wallets) {
      expect(read(file)).not.toMatch(/useWalletSession|useOptionalWalletSession|WalletSession/);
    }
    const appDirs = ["app/discover", "app/agents", "app/categories", "app/capabilities"];
    for (const dir of appDirs) {
      for (const entry of readdirSync(join(ROOT, dir), { recursive: true }) as string[]) {
        if (!/\.(tsx|ts)$/.test(entry)) continue;
        expect(read(join(dir, entry))).not.toMatch(/useWalletSession|useOptionalWalletSession/);
      }
    }
    // With no action requirement a Mainnet wallet is a plain connected wallet.
    const provider = createMockEip1193Provider({ accounts: [A], chainId: MAINNET });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    return controller.connect().then((snap) => {
      expect(snap.state).toBe("connected");
      expect(snap.requiredChainId).toBeNull();
      expect(snap.boundNetworkReady).toBe(false);
      controller.dispose();
    });
  });

  it("W-T24 a network-sensitive action enforces its own required chain", async () => {
    expect(requiredChainIdForServiceNetwork("eip155:84532")).toBe(SEPOLIA);
    expect(requiredChainIdForServiceNetwork("eip155:8453")).toBe(MAINNET);
    const provider = createMockEip1193Provider({ accounts: [A], chainId: MAINNET });
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: null,
    });
    await controller.connect();

    controller.setRequiredChainId(SEPOLIA);
    let snap = controller.snapshot();
    expect(snap.state).toBe("wrong-network");
    expect(snap.boundNetworkReady).toBe(false);
    expect(snap.jamboNetworkReady).toBe(false);

    controller.setRequiredChainId(MAINNET);
    snap = controller.snapshot();
    expect(snap.state).toBe("connected");
    expect(snap.boundNetworkReady).toBe(true);

    // Required chain is only cleared by the action surface; browsing again is neutral.
    controller.setRequiredChainId(null);
    expect(controller.snapshot().state).toBe("connected");
    expect(controller.snapshot().boundNetworkReady).toBe(false);

    // The payment authorize path re-reads the wallet before trusting readiness.
    const panel = read("components/BrowserWalletPaymentPanel.tsx");
    expect(panel).toContain("walletSession.refresh()");
    expect(panel).toContain("!snap.account || !snap.boundNetworkReady");

    // Controller never auto-switches: a mismatch stays a mismatch.
    controller.setRequiredChainId(SEPOLIA);
    await controller.refresh();
    expect(methodsOf(provider)).not.toContain("wallet_switchEthereumChain");
    expect(controller.snapshot().state).toBe("wrong-network");
    controller.dispose();

    // The typed-data signer independently refuses a mismatching chain.
    const refusing = createBrowserTypedDataSignerBackend({
      provider,
      address: A,
      getBoundChainId: () => MAINNET,
    });
    expect(refusing.expectedChainId).toBe(SEPOLIA);
    expect(refusing.getBoundChainId()).not.toBe(refusing.expectedChainId);
  });

  it("W-T25 both Base networks are globally supported without widening payment capability", () => {
    expect([...SUPPORTED_WALLET_CHAIN_IDS].sort()).toEqual([MAINNET, SEPOLIA].sort());
    expect(isSupportedWalletChain(1)).toBe(false);
    expect(isSupportedWalletChain(null)).toBe(false);
    expect(paymentAvailabilityForIdentity("eip155:8453/x/94639")).toMatchObject({
      manualPayment: true,
      autonomousPayment: false,
    });
    expect(paymentAvailabilityForIdentity("eip155:8453/x/1").state).toBe("unavailable");
    expect(paymentAvailabilityForIdentity("eip155:84532/x/94639").state).toBe("unavailable");
    expect(paymentAvailabilityForIdentity("eip155:84532/x/1").manualPayment).toBe(false);
    const html = renderToStaticMarkup(
      createElement(WalletMenuCard, menuProps({ chainId: MAINNET, networkName: "Base Mainnet" })),
    );
    expect(html).not.toMatch(/Wrong network|header-wallet-wrong-network|This page needs/);
    expect(html).toContain("Base Sepolia");
  });

  it("W-T26 existing financial protections are untouched and still enforced", async () => {
    const provider = createMockEip1193Provider({ accounts: [A] });
    const envelope = JSON.parse(
      readFileSync(
        join(ROOT, "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json"),
        "utf8",
      ),
    ) as PaymentRequiredEnvelope;
    const pinned = pinExactEip3009Offer({
      offer: envelope.accepts[0]!,
      resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    });
    const backend = createBrowserTypedDataSignerBackend({
      provider,
      address: A,
      getBoundChainId: () => SEPOLIA,
    });
    const adapter = createGuardedBrowserTypedDataSigner({
      pinned,
      backend,
      gate: CLOSED_LIVE_EXECUTION_GATE,
      expectedPayer: A,
    });
    expect(adapter.realSigningEnabled).toBe(false);
    // The wallet controller never signs or sends transactions on any path.
    const controller = createBrowserWalletController({
      provider,
      sessionStorage: memoryStorage(),
      requiredChainId: SEPOLIA,
    });
    await controller.connect();
    await controller.requestSwitchChain(MAINNET);
    controller.setRequiredChainId(null);
    controller.disconnect();
    for (const m of methodsOf(provider)) {
      expect(m).not.toMatch(/sign|sendTransaction|addEthereumChain|requestPermissions/i);
    }
    expect(provider.signTypedDataCalls).toHaveLength(0);
    // Server-side / operator code is not part of this change.
    const source = read("components/WalletSessionProvider.tsx");
    expect(source).not.toMatch(/eth_signTypedData|sendTransaction|AGENTHIRE_MVP_PAID_X402/);
    controller.dispose();
  });
});

function menuProps(over: Partial<WalletMenuCardProps> = {}): WalletMenuCardProps {
  return {
    id: "menu",
    short: shortenAddress(A),
    chainId: SEPOLIA,
    networkName: "Base Sepolia",
    unsupportedNetwork: false,
    balances: emptyWalletBalances({ status: "ready", account: A, chainId: SEPOLIA }),
    scanUrl: explorerAddressUrl(SEPOLIA, A),
    copied: false,
    pending: false,
    switchingTo: null,
    switchMessage: null,
    onCopy: () => {},
    onSelectChain: () => {},
    onDisconnect: () => {},
    ...over,
  };
}
