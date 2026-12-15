/**
 * D13.8 — Read-only ETH + network USDC balances via EIP-1193.
 * No quote / sign / pay side effects. Fail ≠ fake zero.
 */

import {
  APPROVED_USDC_BY_NETWORK,
  type ApprovedPaymentNetwork,
} from "../x402/challenge-types.ts";
import type { Eip1193Provider } from "./browser-wallet-eip1193.ts";

export const BROWSER_WALLET_BALANCES_MODE =
  "D138_READ_ONLY_BALANCES / NO_QUOTE / NO_SIGN / NO_PAY" as const;

const ERC20_BALANCE_OF_SELECTOR = "0x70a08231"; // balanceOf(address)

export type WalletBalanceStatus =
  | "idle"
  | "loading"
  | "ready"
  | "unavailable"
  | "unsupported-network";

export type WalletBalanceSnapshot = {
  readonly status: WalletBalanceStatus;
  readonly account: `0x${string}` | null;
  readonly chainId: number | null;
  readonly ethWei: string | null;
  readonly ethHuman: string | null;
  readonly usdcRaw: string | null;
  readonly usdcHuman: string | null;
  readonly usdcContract: `0x${string}` | null;
  readonly observedAtIso: string | null;
  readonly error: string | null;
  readonly mode: typeof BROWSER_WALLET_BALANCES_MODE;
};

export function emptyWalletBalances(
  overrides?: Partial<WalletBalanceSnapshot>,
): WalletBalanceSnapshot {
  return {
    status: "idle",
    account: null,
    chainId: null,
    ethWei: null,
    ethHuman: null,
    usdcRaw: null,
    usdcHuman: null,
    usdcContract: null,
    observedAtIso: null,
    error: null,
    mode: BROWSER_WALLET_BALANCES_MODE,
    ...overrides,
  };
}

export function usdcContractForChain(
  chainId: number | null,
): `0x${string}` | null {
  if (chainId == null) return null;
  const key = `eip155:${chainId}` as ApprovedPaymentNetwork;
  return APPROVED_USDC_BY_NETWORK[key] ?? null;
}

/**
 * Format atomic token amounts without Number precision loss.
 * Trims trailing zeros; keeps enough fraction so 0.001 stays visible.
 */
export function formatAtomicAmount(
  raw: bigint,
  decimals: number,
  maxFractionDigits = 6,
): string {
  if (decimals < 0) throw new Error("decimals must be >= 0");
  const negative = raw < 0n;
  const value = negative ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  let fraction = (value % base).toString().padStart(decimals, "0");
  if (maxFractionDigits < decimals) {
    fraction = fraction.slice(0, maxFractionDigits);
  }
  fraction = fraction.replace(/0+$/, "");
  const sign = negative ? "-" : "";
  if (!fraction) return `${sign}${whole.toString()}`;
  return `${sign}${whole.toString()}.${fraction}`;
}

function encodeBalanceOfData(account: `0x${string}`): `0x${string}` {
  const addr = account.slice(2).toLowerCase().padStart(64, "0");
  return `${ERC20_BALANCE_OF_SELECTOR}${addr}` as `0x${string}`;
}

function parseHexQuantity(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]*$/.test(value)) {
    return null;
  }
  if (value === "0x" || value === "0x0") return 0n;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

export type FetchWalletBalancesInput = {
  readonly provider: Eip1193Provider;
  readonly account: `0x${string}`;
  readonly chainId: number;
  /** Optional abort / generation guard checked after awaits. */
  readonly isCurrent?: () => boolean;
};

/**
 * eth_getBalance + USDC balanceOf for the connected chain only.
 * Does not request accounts, switch chains, or sign.
 */
export async function fetchWalletBalances(
  input: FetchWalletBalancesInput,
): Promise<WalletBalanceSnapshot> {
  const { provider, account, chainId } = input;
  const usdc = usdcContractForChain(chainId);
  const base = emptyWalletBalances({
    status: "loading",
    account,
    chainId,
    usdcContract: usdc,
  });

  try {
    const ethHex = await provider.request({
      method: "eth_getBalance",
      params: [account, "latest"],
    });
    if (input.isCurrent && !input.isCurrent()) {
      return emptyWalletBalances({
        status: "unavailable",
        account,
        chainId,
        usdcContract: usdc,
        error: "stale",
      });
    }
    const ethWei = parseHexQuantity(ethHex);
    if (ethWei == null) {
      return {
        ...base,
        status: "unavailable",
        error: "eth_getBalance_parse_failed",
      };
    }

    if (usdc == null) {
      return {
        ...base,
        status: "unsupported-network",
        ethWei: ethWei.toString(),
        ethHuman: formatAtomicAmount(ethWei, 18, 6),
        usdcRaw: null,
        usdcHuman: null,
        observedAtIso: new Date().toISOString(),
        error: "no_approved_usdc_for_chain",
      };
    }

    const usdcHex = await provider.request({
      method: "eth_call",
      params: [
        {
          to: usdc,
          data: encodeBalanceOfData(account),
        },
        "latest",
      ],
    });
    if (input.isCurrent && !input.isCurrent()) {
      return emptyWalletBalances({
        status: "unavailable",
        account,
        chainId,
        usdcContract: usdc,
        error: "stale",
      });
    }
    const usdcRaw = parseHexQuantity(usdcHex);
    if (usdcRaw == null) {
      return {
        ...base,
        status: "unavailable",
        ethWei: ethWei.toString(),
        ethHuman: formatAtomicAmount(ethWei, 18, 6),
        error: "usdc_balanceOf_parse_failed",
      };
    }

    // The wallet answers for whichever chain it is on now. If it moved while
    // these reads were in flight the values belong to another chain: discard.
    try {
      const nowChain = await provider.request({ method: "eth_chainId" });
      const parsed =
        typeof nowChain === "string" && nowChain.startsWith("0x")
          ? Number.parseInt(nowChain, 16)
          : Number(nowChain);
      if (Number.isFinite(parsed) && parsed !== chainId) {
        return emptyWalletBalances({
          status: "unavailable",
          account,
          chainId,
          usdcContract: usdc,
          error: "stale",
        });
      }
    } catch {
      // Provider without eth_chainId: rely on the isCurrent guard alone.
    }
    if (input.isCurrent && !input.isCurrent()) {
      return emptyWalletBalances({
        status: "unavailable",
        account,
        chainId,
        usdcContract: usdc,
        error: "stale",
      });
    }

    return {
      status: "ready",
      account,
      chainId,
      ethWei: ethWei.toString(),
      ethHuman: formatAtomicAmount(ethWei, 18, 6),
      usdcRaw: usdcRaw.toString(),
      usdcHuman: formatAtomicAmount(usdcRaw, 6, 6),
      usdcContract: usdc,
      observedAtIso: new Date().toISOString(),
      error: null,
      mode: BROWSER_WALLET_BALANCES_MODE,
    };
  } catch (err) {
    return {
      ...base,
      status: "unavailable",
      error: err instanceof Error ? err.message : "balance_fetch_failed",
    };
  }
}

export function explorerAddressUrl(
  chainId: number | null,
  account: `0x${string}` | null,
): string | null {
  if (account == null || chainId == null) return null;
  if (chainId === 8453) return `https://basescan.org/address/${account}`;
  if (chainId === 84532) {
    return `https://sepolia.basescan.org/address/${account}`;
  }
  return null;
}

/** Compact header network chip: Base Mainnet → Base. */
export function compactNetworkLabel(
  chainId: number | null,
  fullLabel: string | null,
): string {
  if (chainId === 8453) return "Base";
  if (chainId === 84532) return "Base Sepolia";
  return fullLabel ?? (chainId != null ? `chain ${chainId}` : "Unknown");
}
