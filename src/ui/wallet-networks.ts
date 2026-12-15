/**
 * D18.4-A — Network classification for the shared wallet session.
 *
 * Global wallet support is independent of any one page or payment action:
 * Base Mainnet (8453) and Base Sepolia (84532) are both supported. Whether a
 * specific payment may run on the connected chain is decided per action by the
 * action surface (service / session required chain), never here.
 */

export const BASE_MAINNET_CHAIN_ID = 8453 as const;
export const BASE_SEPOLIA_CHAIN_ID = 84532 as const;

export const SUPPORTED_WALLET_CHAIN_IDS: readonly number[] = [
  BASE_MAINNET_CHAIN_ID,
  BASE_SEPOLIA_CHAIN_ID,
];

export function isSupportedWalletChain(chainId: number | null): boolean {
  return chainId != null && SUPPORTED_WALLET_CHAIN_IDS.includes(chainId);
}

/** Base Sepolia is a test network; Base Mainnet is real value. */
export function isTestWalletChain(chainId: number | null): boolean {
  return chainId === BASE_SEPOLIA_CHAIN_ID;
}

/**
 * Public, well-known EVM chain names (chain id → name). Only ids whose names
 * are stable and unambiguous are listed; anything else is reported as an
 * unknown network by id rather than guessed.
 */
const KNOWN_CHAIN_NAMES: Readonly<Record<number, string>> = {
  1: "Ethereum Mainnet",
  10: "OP Mainnet",
  56: "BNB Smart Chain",
  137: "Polygon",
  324: "zkSync Era",
  42161: "Arbitrum One",
  43114: "Avalanche C-Chain",
  59144: "Linea",
  534352: "Scroll",
  11155111: "Sepolia",
  11155420: "OP Sepolia",
  421614: "Arbitrum Sepolia",
};

/** Reliable display name for a chain, or null when the id is not known. */
export function knownChainName(chainId: number | null): string | null {
  if (chainId == null) return null;
  if (chainId === BASE_MAINNET_CHAIN_ID) return "Base Mainnet";
  if (chainId === BASE_SEPOLIA_CHAIN_ID) return "Base Sepolia";
  return KNOWN_CHAIN_NAMES[chainId] ?? null;
}

/** Name shown for any chain; unknown ids are labelled by id, never guessed. */
export function chainDisplayName(chainId: number | null): string | null {
  if (chainId == null) return null;
  return knownChainName(chainId) ?? `Unknown network (chain ${chainId})`;
}
