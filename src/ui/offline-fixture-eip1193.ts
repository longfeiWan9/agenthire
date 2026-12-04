/**
 * D12.3-A1 — Client-safe offline fixture EIP-1193 provider + ephemeral signer.
 *
 * Used only by the Architecture A offline prep→sign→complete harness in the
 * browser. Does NOT import server modules that pull node:crypto.
 * ISOLATED_TEST_SIGNER_ONLY / NO_SECRET_ACCESS / NO_LIVE_PAYMENT / GATE_CLOSED.
 */

"use client";

import { getAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  createMockEip1193Provider,
  type MockEip1193Provider,
} from "./browser-wallet-eip1193.ts";

export type OfflineFixtureEip1193Bundle = {
  readonly address: `0x${string}`;
  readonly provider: MockEip1193Provider;
  signTypedData(typedData: {
    readonly domain: Record<string, unknown>;
    readonly types: Record<string, unknown>;
    readonly primaryType: string;
    readonly message: Record<string, unknown>;
  }): Promise<`0x${string}`>;
};

/**
 * Create an ephemeral isolated fixture key + mock EIP-1193 that answers
 * eth_signTypedData_v4 with a real crypto signature for that key.
 */
export function createOfflineFixtureEip1193(options?: {
  readonly chainId?: number;
}): OfflineFixtureEip1193Bundle {
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  const address = getAddress(account.address) as `0x${string}`;
  const chainId = options?.chainId ?? 84532;

  async function signTypedData(typedData: {
    readonly domain: Record<string, unknown>;
    readonly types: Record<string, unknown>;
    readonly primaryType: string;
    readonly message: Record<string, unknown>;
  }): Promise<`0x${string}`> {
    const sign = account.signTypedData.bind(account) as (
      args: unknown,
    ) => Promise<`0x${string}`>;
    return sign({
      domain: typedData.domain,
      types: typedData.types,
      primaryType: typedData.primaryType,
      message: typedData.message,
    });
  }

  const provider = createMockEip1193Provider({
    accounts: [address],
    chainId,
    signResponse: async (args) => {
      const params = args.params as unknown[] | undefined;
      const raw = params?.[1];
      const typedData =
        typeof raw === "string"
          ? (JSON.parse(raw) as {
              domain: Record<string, unknown>;
              types: Record<string, unknown>;
              primaryType: string;
              message: Record<string, unknown>;
            })
          : (raw as {
              domain: Record<string, unknown>;
              types: Record<string, unknown>;
              primaryType: string;
              message: Record<string, unknown>;
            });
      return signTypedData(typedData);
    },
  });

  return { address, provider, signTypedData };
}
