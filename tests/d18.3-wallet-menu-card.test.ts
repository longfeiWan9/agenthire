/**
 * D18.3 v2 — Header wallet pill + dropdown card (banner, network grid, balances, link rows).
 * Render-state tests only: no wallet signatures, no transactions, no LLM.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  balanceAmount,
  balanceLine,
  shortenAddress,
  switchOutcomeMessage,
  walletNetworkName,
  WalletMenuCard,
  type WalletMenuCardProps,
} from "../components/WalletMenuCard.tsx";
import {
  classifySwitchChainError,
  createBrowserWalletController,
  type Eip1193Provider,
} from "../src/ui/browser-wallet-eip1193.ts";
import {
  compactNetworkLabel,
  emptyWalletBalances,
  explorerAddressUrl,
} from "../src/ui/browser-wallet-balances.ts";

const ACCOUNT = "0xd388aB098ed3E84c0D808776440B48F685198498" as const;
const noop = () => {};

function props(over: Partial<WalletMenuCardProps> = {}): WalletMenuCardProps {
  return {
    id: "menu-1",
    short: shortenAddress(ACCOUNT),
    chainId: 84532,
    networkName: "Base Sepolia",
    unsupportedNetwork: false,
    balances: {
      ...emptyWalletBalances({ status: "ready", account: ACCOUNT, chainId: 84532 }),
      ethHuman: "0.022616",
      usdcHuman: "10.983",
    },
    scanUrl: explorerAddressUrl(84532, ACCOUNT),
    copied: false,
    pending: false,
    switchingTo: null,
    switchMessage: null,
    onCopy: noop,
    onSelectChain: noop,
    onDisconnect: noop,
    ...over,
  };
}

const render = (over?: Partial<WalletMenuCardProps>) =>
  renderToStaticMarkup(createElement(WalletMenuCard, props(over)));

function requestingProvider(
  handler: (method: string, params?: unknown) => unknown,
): Eip1193Provider & { readonly methods: string[] } {
  const methods: string[] = [];
  return {
    methods,
    async request(args: { method: string; params?: unknown }) {
      methods.push(args.method);
      return handler(args.method, args.params);
    },
  } as unknown as Eip1193Provider & { readonly methods: string[] };
}

describe("D18.3 wallet menu card", () => {
  it("shortens the address as 0xd388…8498", () => {
    expect(shortenAddress(ACCOUNT)).toBe("0xd388…8498");
  });

  it("renders the connected Base Sepolia card in design order", () => {
    const html = render();
    const order = [
      "0xd388…8498",
      'aria-label="Copy wallet address"',
      "Connected",
      "Network",
      "Base Mainnet",
      "Base Sepolia",
      "Balances",
      "ETH",
      "0.022616",
      "USDC",
      "10.983",
      "View on BaseScan",
      "Disconnect",
    ].map((t) => html.indexOf(t));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Disconnect wallet"');
    expect(html).not.toContain("Payment Policies");
    expect(html).not.toContain("spending-policies");
  });

  it("highlights only the active network with a check badge", () => {
    const sepolia = render();
    expect(sepolia).toMatch(
      /data-testid="header-wallet-network-84532"[^>]*|aria-pressed="true"[^>]*data-testid="header-wallet-network-84532"/,
    );
    expect(sepolia).toContain('aria-label="Base Sepolia, current network"');
    expect(sepolia).toContain('aria-label="Switch to Base Mainnet"');
    expect(sepolia.match(/wallet-network-check/g)?.length).toBe(1);
    expect(sepolia.match(/aria-pressed="true"/g)?.length).toBe(1);

    const mainnet = render({ chainId: 8453, networkName: "Base Mainnet" });
    expect(mainnet).toContain('aria-label="Base Mainnet, current network"');
    expect(mainnet).toContain('aria-label="Switch to Base Sepolia"');
    expect(mainnet.match(/aria-pressed="true"/g)?.length).toBe(1);
  });

  it("no network is highlighted on an unsupported chain", () => {
    const html = render({
      chainId: 1,
      networkName: "Ethereum",
      unsupportedNetwork: true,
    });
    expect(html).not.toContain('aria-pressed="true"');
    expect(html).not.toContain("wallet-network-check");
    expect(html).toContain("This network isn&#x27;t supported.");
  });

  it("renders the connected Base Mainnet card with the mainnet explorer", () => {
    const html = render({
      chainId: 8453,
      networkName: "Base Mainnet",
      scanUrl: explorerAddressUrl(8453, ACCOUNT),
      balances: {
        ...emptyWalletBalances({ status: "ready", account: ACCOUNT, chainId: 8453 }),
        ethHuman: "0.5",
        usdcHuman: "2",
      },
    });
    expect(html).toContain(`href="https://basescan.org/address/${ACCOUNT}"`);
    expect(html).not.toContain("sepolia.basescan.org");
    expect(html).toContain(">0.5<");
    expect(html).toContain(">2<");
  });

  it("opens the Sepolia explorer in a new tab for chain 84532", () => {
    const html = render();
    expect(html).toContain(
      `href="https://sepolia.basescan.org/address/${ACCOUNT}"`,
    );
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer"');
  });

  it("unsupported network shows a concise note, no Switch Network action", () => {
    const html = render({
      chainId: 1,
      networkName: "Ethereum Mainnet",
      unsupportedNetwork: true,
    });
    expect(html).toContain('data-testid="header-wallet-unsupported-network"');
    expect(html).toContain("Base Mainnet or Base");
    expect(html).not.toContain("Switch Network");
    expect(html).not.toContain("This page needs");
  });

  it("Base Mainnet and Base Sepolia never show a wrong-network note", () => {
    for (const chainId of [8453, 84532]) {
      const html = render({ chainId });
      expect(html).not.toContain("header-wallet-unsupported-network");
      expect(html).not.toContain("Wrong network");
      expect(html).not.toContain("header-wallet-wrong-network");
    }
  });

  it("no Switch Network action on the right network", () => {
    expect(render()).not.toContain("Switch Network");
  });

  it("copy feedback swaps the icon, label and shows Copied", () => {
    const html = render({ copied: true });
    expect(html).toContain(">Copied<");
    expect(html).toContain('aria-label="Wallet address copied"');
    expect(html).not.toContain('aria-label="Copy wallet address"');
  });

  it("omits the explorer link for unsupported chains", () => {
    const html = render({ scanUrl: explorerAddressUrl(1, ACCOUNT) });
    expect(html).not.toContain("View on BaseScan");
  });

  it("shows pending and outcome messages inline; disables the other network while switching", () => {
    const switching = render({ switchingTo: 8453 });
    expect(switching).toContain("Check your wallet to approve the network switch");
    expect(switching).toContain("disabled");
    const rejected = render({
      switchMessage: switchOutcomeMessage("rejected", "Base Mainnet"),
    });
    expect(rejected).toContain("Network switch was cancelled in your wallet.");
    expect(rejected).toContain('data-tone="error"');
  });

  it("balance loading / unavailable / unsupported states", () => {
    expect(balanceLine("ETH", null, "loading")).toBe("ETH …");
    expect(balanceLine("USDC", null, "unavailable")).toBe("USDC unavailable");
    expect(balanceLine("USDC", null, "unsupported-network")).toBe("USDC —");
    expect(balanceLine("ETH", "1.5", "ready")).toBe("ETH 1.5");
    expect(balanceAmount("USDC", "3", "ready")).toBe("3");
  });

  it("network names: full pill label per chain", () => {
    expect(walletNetworkName(84532, "Base Sepolia", compactNetworkLabel)).toBe(
      "Base Sepolia",
    );
    expect(walletNetworkName(8453, "Base Mainnet", compactNetworkLabel)).toBe(
      "Base Mainnet",
    );
    expect(walletNetworkName(1, "Ethereum", compactNetworkLabel)).toBe(
      "Ethereum",
    );
  });
});

describe("D18.3 chain switch (wallet_switchEthereumChain only)", () => {
  it("classifies rejection, pending and unsupported-chain errors", () => {
    expect(classifySwitchChainError({ code: 4001 })).toBe("rejected");
    expect(classifySwitchChainError({ code: -32002 })).toBe("pending");
    expect(classifySwitchChainError({ code: 4902 })).toBe("unsupported");
    expect(classifySwitchChainError(new Error("boom"))).toBe("error");
    expect(switchOutcomeMessage("switched", "Base Mainnet")).toBeNull();
    expect(switchOutcomeMessage("pending", "Base Mainnet")?.text).toContain(
      "already open",
    );
    expect(switchOutcomeMessage("unsupported", "Base Mainnet")?.text).toContain(
      "Base Mainnet",
    );
  });

  async function connected(chainId: number, failWith?: unknown) {
    let chain = chainId;
    const provider = requestingProvider((method, params) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") {
        return [ACCOUNT];
      }
      if (method === "eth_chainId") return `0x${chain.toString(16)}`;
      if (method === "wallet_switchEthereumChain") {
        if (failWith) throw failWith;
        chain = Number.parseInt(
          (params as [{ chainId: string }])[0].chainId,
          16,
        );
        return null;
      }
      throw new Error(`unexpected method ${method}`);
    });
    const controller = createBrowserWalletController({
      provider,
      requiredChainId: 84532,
    });
    await controller.connect();
    return { controller, provider };
  }

  it("switches to the chosen chain with a single wallet_switchEthereumChain", async () => {
    const { controller, provider } = await connected(84532);
    const result = await controller.requestSwitchChain(8453);
    expect(result.outcome).toBe("switched");
    expect(result.snapshot.chainId).toBe(8453);
    expect(provider.methods.filter((m) => m === "wallet_switchEthereumChain")).toHaveLength(1);
    expect(provider.methods).not.toContain("wallet_addEthereumChain");
    for (const m of provider.methods) {
      expect(m).not.toMatch(/sign|sendTransaction|addEthereumChain/);
    }
  });

  it("reports rejected / pending / unsupported without changing the chain", async () => {
    for (const [code, outcome] of [
      [4001, "rejected"],
      [-32002, "pending"],
      [4902, "unsupported"],
    ] as const) {
      const { controller, provider } = await connected(84532, { code });
      const result = await controller.requestSwitchChain(8453);
      expect(result.outcome).toBe(outcome);
      expect(result.snapshot.chainId).toBe(84532);
      expect(provider.methods).not.toContain("wallet_addEthereumChain");
    }
  });

  it("does nothing after an intentional disconnect", async () => {
    const { controller, provider } = await connected(84532);
    controller.disconnect();
    const result = await controller.requestSwitchChain(8453);
    expect(result.outcome).toBe("unavailable");
    expect(provider.methods).not.toContain("wallet_switchEthereumChain");
  });
});

describe("D18.3 header wallet control wiring (source)", () => {
  const src = readFileSync(
    join(process.cwd(), "components/HeaderWalletControl.tsx"),
    "utf8",
  );

  it("keeps disconnected / unavailable connect states and wallet-session hooks", () => {
    expect(src).toContain("header-wallet-connect");
    expect(src).toContain("Connect Wallet");
    expect(src).toContain("useWalletSession");
    expect(src).toContain("requestSwitchChain");
  });

  it("closes on outside click and Escape and returns focus to the pill", () => {
    expect(src).toContain('addEventListener("mousedown"');
    expect(src).toContain('event.key === "Escape"');
    expect(src).toContain("pillRef.current?.focus()");
  });

  it("pill shows network icon, address, status dot, network chip and chevron with an aria-label", () => {
    expect(src).toContain("<BaseIcon");
    expect(src).toContain("wallet-compact-address");
    expect(src).toContain("wallet-dot");
    expect(src).toContain("wallet-compact-chip");
    expect(src).toContain("<ChevronDownIcon");
    expect(src).toContain("wallet menu`");
  });

  it("does not render a Payment Policies link in the wallet menu", () => {
    expect(src).not.toContain("Payment Policies");
    expect(src).not.toContain("spending-policies");
    expect(src).not.toContain("next/link");
  });

  it("network buttons call requestSwitchChain only on an explicit click", () => {
    expect(src).toContain("requestSwitchChain(targetChainId)");
    expect(src).toContain("onSelectChain");
    expect(src).not.toMatch(/useEffect\([^)]*requestSwitchChain/s);
  });

  it("is read-only: no signing, sending, or typed-data calls", () => {
    for (const f of [
      "components/HeaderWalletControl.tsx",
      "components/WalletMenuCard.tsx",
    ]) {
      const t = readFileSync(join(process.cwd(), f), "utf8");
      expect(t).not.toMatch(
        /eth_sendTransaction|eth_signTypedData|personal_sign|eth_sign\b|signMessage|writeContract/,
      );
    }
  });
});
