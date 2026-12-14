/**
 * D18.3 — Header wallet dropdown card (design: pill + anchored card).
 * Render-state tests only: no wallet signatures, no transactions, no LLM.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  balanceLine,
  shortenAddress,
  walletNetworkName,
  WalletMenuCard,
  type WalletMenuCardProps,
} from "../components/WalletMenuCard.tsx";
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
    networkName: "Base Sepolia",
    wrongNetwork: false,
    requiredLabel: "Base Sepolia",
    balances: {
      ...emptyWalletBalances({ status: "ready", account: ACCOUNT, chainId: 84532 }),
      ethHuman: "0.022616",
      usdcHuman: "10.983",
    },
    scanUrl: explorerAddressUrl(84532, ACCOUNT),
    copied: false,
    pending: false,
    onCopy: noop,
    onSwitch: noop,
    onDisconnect: noop,
    policiesLink: createElement(
      "a",
      { href: "/spending-policies", "data-testid": "header-wallet-spending-policies" },
      "Payment Policies",
    ),
    ...over,
  };
}

const render = (over?: Partial<WalletMenuCardProps>) =>
  renderToStaticMarkup(createElement(WalletMenuCard, props(over)));

describe("D18.3 wallet menu card", () => {
  it("shortens the address as 0xd388…8498", () => {
    expect(shortenAddress(ACCOUNT)).toBe("0xd388…8498");
  });

  it("renders the connected Base Sepolia card in design order", () => {
    const html = render();
    const order = [
      "0xd388…8498",
      "Copy",
      "Connected",
      "Network",
      "Base Sepolia",
      "Balances",
      "ETH 0.022616",
      "USDC 10.983",
      "Payment Policies",
      "View on BaseScan",
      "Disconnect",
    ].map((t) => html.indexOf(t));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Copy wallet address"');
    expect(html).toContain('aria-label="Disconnect wallet"');
    expect(html).toContain('href="/spending-policies"');
  });

  it("renders the connected Base Mainnet card with the mainnet explorer", () => {
    const html = render({
      networkName: "Base Mainnet",
      requiredLabel: "Base Mainnet",
      scanUrl: explorerAddressUrl(8453, ACCOUNT),
      balances: {
        ...emptyWalletBalances({ status: "ready", account: ACCOUNT, chainId: 8453 }),
        ethHuman: "0.5",
        usdcHuman: "2",
      },
    });
    expect(html).toContain("Base Mainnet");
    expect(html).toContain(`href="https://basescan.org/address/${ACCOUNT}"`);
    expect(html).not.toContain("sepolia.basescan.org");
    expect(html).toContain("ETH 0.5");
    expect(html).toContain("USDC 2");
  });

  it("opens the Sepolia explorer in a new tab for chain 84532", () => {
    const html = render();
    expect(html).toContain(
      `href="https://sepolia.basescan.org/address/${ACCOUNT}"`,
    );
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer"');
  });

  it("wrong network shows the required chain and a Switch Network action", () => {
    const html = render({
      networkName: "Base Sepolia",
      wrongNetwork: true,
      requiredLabel: "Base Mainnet",
    });
    expect(html).toContain("Base Sepolia (need Base Mainnet)");
    expect(html).toContain("Switch Network");
  });

  it("no Switch Network action on the right network", () => {
    expect(render()).not.toContain("Switch Network");
  });

  it("copy feedback swaps Copy for Copied", () => {
    const html = render({ copied: true });
    expect(html).toContain(">Copied<");
    expect(html).toContain('aria-label="Wallet address copied"');
    expect(html).not.toContain(">Copy<");
  });

  it("omits the explorer link for unsupported chains", () => {
    const html = render({ scanUrl: explorerAddressUrl(1, ACCOUNT) });
    expect(html).not.toContain("View on BaseScan");
  });

  it("balance loading / unavailable / unsupported states", () => {
    expect(balanceLine("ETH", null, "loading")).toBe("ETH …");
    expect(balanceLine("USDC", null, "unavailable")).toBe("USDC unavailable");
    expect(balanceLine("USDC", null, "unsupported-network")).toBe("USDC —");
    expect(balanceLine("ETH", "1.5", "ready")).toBe("ETH 1.5");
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

describe("D18.3 header wallet control wiring (source)", () => {
  const src = readFileSync(
    join(process.cwd(), "components/HeaderWalletControl.tsx"),
    "utf8",
  );

  it("keeps disconnected / unavailable connect states and wallet-session hooks", () => {
    expect(src).toContain("header-wallet-connect");
    expect(src).toContain("Connect Wallet");
    expect(src).toContain("useWalletSession");
    expect(src).toContain("requestSwitchNetwork");
  });

  it("closes on outside click and Escape and returns focus to the pill", () => {
    expect(src).toContain('addEventListener("mousedown"');
    expect(src).toContain('event.key === "Escape"');
    expect(src).toContain("pillRef.current?.focus()");
  });

  it("pill shows address, middle dot, network name with an aria-label", () => {
    expect(src).toContain('<span aria-hidden="true">·</span>');
    expect(src).toContain("wallet menu`");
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
