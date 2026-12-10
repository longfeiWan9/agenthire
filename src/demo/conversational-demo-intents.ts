/**
 * Natural-language → known demo hire intents (offline product path).
 * Builds structured requests internally — users never paste JSON-RPC.
 */

import {
  buildQuickNodeJsonRpcBody,
  getCuratedDemoService,
} from "./curated-demo-services.ts";

export type ConversationalDemoIntent =
  | {
      readonly kind: "quicknode-latest-block";
      readonly serviceId: "quicknode-0g-galileo-latest-block";
      readonly title: string;
      readonly purpose: string;
      readonly operator: "QuickNode";
      readonly network: "base-sepolia";
      readonly networkLabel: "Base Sepolia";
      readonly networkCaip2: "eip155:84532";
      readonly endpoint: string;
      readonly identityLabel: "Independent x402 service (no verified ERC-8004 identity)";
      readonly paymentMethods: readonly ("manual" | "autonomous")[];
      readonly quotedPriceLabel: "0.001 USDC";
      readonly requestBody: ReturnType<typeof buildQuickNodeJsonRpcBody>;
      readonly method: "eth_blockNumber";
    }
  | {
      readonly kind: "quicknode-chain-id";
      readonly serviceId: "quicknode-0g-galileo-chain-id";
      readonly title: string;
      readonly purpose: string;
      readonly operator: "QuickNode";
      readonly network: "base-sepolia";
      readonly networkLabel: "Base Sepolia";
      readonly networkCaip2: "eip155:84532";
      readonly endpoint: string;
      readonly identityLabel: "Independent x402 service (no verified ERC-8004 identity)";
      readonly paymentMethods: readonly ("manual" | "autonomous")[];
      readonly quotedPriceLabel: "0.001 USDC";
      readonly requestBody: ReturnType<typeof buildQuickNodeJsonRpcBody>;
      readonly method: "eth_chainId";
    };

export function matchConversationalDemoIntent(
  text: string,
): ConversationalDemoIntent | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;

  const wantsChainId =
    /chain\s*id|which chain|network id/i.test(t) &&
    /sepolia|base|quicknode|block/i.test(t);
  const wantsLatestBlock =
    /(latest|current|newest).{0,24}block|block number|what's the latest block|what is the latest block/i.test(
      t,
    ) ||
    (/base sepolia/i.test(t) && /block/i.test(t));

  if (wantsChainId || (wantsLatestBlock && /chain id/i.test(t))) {
    const svc = getCuratedDemoService("quicknode-0g-galileo-chain-id");
    if (!svc) return null;
    return {
      kind: "quicknode-chain-id",
      serviceId: "quicknode-0g-galileo-chain-id",
      title: svc.title,
      purpose: svc.purpose,
      operator: "QuickNode",
      network: "base-sepolia",
      networkLabel: "Base Sepolia",
      networkCaip2: "eip155:84532",
      endpoint: svc.endpoint,
      identityLabel:
        "Independent x402 service (no verified ERC-8004 identity)",
      paymentMethods: ["manual", "autonomous"],
      quotedPriceLabel: "0.001 USDC",
      requestBody: buildQuickNodeJsonRpcBody("eth_chainId"),
      method: "eth_chainId",
    };
  }

  if (wantsLatestBlock) {
    const svc = getCuratedDemoService("quicknode-0g-galileo-latest-block");
    if (!svc) return null;
    return {
      kind: "quicknode-latest-block",
      serviceId: "quicknode-0g-galileo-latest-block",
      title: svc.title,
      purpose: svc.purpose,
      operator: "QuickNode",
      network: "base-sepolia",
      networkLabel: "Base Sepolia",
      networkCaip2: "eip155:84532",
      endpoint: svc.endpoint,
      identityLabel:
        "Independent x402 service (no verified ERC-8004 identity)",
      paymentMethods: ["manual", "autonomous"],
      quotedPriceLabel: "0.001 USDC",
      requestBody: buildQuickNodeJsonRpcBody("eth_blockNumber"),
      method: "eth_blockNumber",
    };
  }

  return null;
}

export const PENDING_HIRE_STORAGE_KEY = "agenthire.pendingHire.v1" as const;

export type PendingHireSnapshot = {
  readonly version: 1;
  readonly savedAtIso: string;
  readonly userTask: string;
  readonly demoIntent?: ConversationalDemoIntent | null;
  readonly stage: "recommendation" | "payment-review";
  readonly serviceNetwork: string | null;
};
