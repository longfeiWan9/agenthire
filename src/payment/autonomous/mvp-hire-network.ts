/**
 * Hire wallet-network gating for Base Sepolia vs Base Mainnet services.
 * Agent402 Mainnet stays separate; Sepolia services must not demand Mainnet.
 */

export const MVP_BASE_SEPOLIA_CHAIN_ID = 84532 as const;
export const MVP_BASE_MAINNET_CHAIN_ID = 8453 as const;

export type MvpServiceNetworkCaip2 =
  | "eip155:84532"
  | "eip155:8453"
  | string
  | null
  | undefined;

/** Product-facing required chain for the wallet chip / switch prompt. */
export function requiredChainIdForServiceNetwork(
  serviceNetwork: MvpServiceNetworkCaip2,
): typeof MVP_BASE_SEPOLIA_CHAIN_ID | typeof MVP_BASE_MAINNET_CHAIN_ID {
  if (
    serviceNetwork === "eip155:8453" ||
    serviceNetwork === "8453" ||
    serviceNetwork === "base" ||
    serviceNetwork === "base-mainnet"
  ) {
    return MVP_BASE_MAINNET_CHAIN_ID;
  }
  // Default MVP hire surface is Base Sepolia (QuickNode 0g-galileo, etc.).
  return MVP_BASE_SEPOLIA_CHAIN_ID;
}

export function requiredNetworkLabel(chainId: number): string {
  if (chainId === MVP_BASE_MAINNET_CHAIN_ID) return "Base Mainnet";
  if (chainId === MVP_BASE_SEPOLIA_CHAIN_ID) return "Base Sepolia";
  return `chain ${chainId}`;
}

export function isBaseSepoliaServiceNetwork(
  serviceNetwork: MvpServiceNetworkCaip2,
): boolean {
  return requiredChainIdForServiceNetwork(serviceNetwork) === MVP_BASE_SEPOLIA_CHAIN_ID;
}
