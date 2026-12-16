/**
 * After a user message, Hire an Agent confirms the network before any search.
 * The QuickNode demo matcher must not run before that choice, and it must not
 * attach the Base Sepolia seller to a Base Mainnet request.
 */

import {
  matchConversationalDemoIntent,
  type ConversationalDemoIntent,
} from "../demo/conversational-demo-intents.ts";

export type HireSearchNetwork = "eip155:8453" | "eip155:84532";

export function hireSearchNetworkLabel(network: HireSearchNetwork): string {
  return network === "eip155:8453" ? "Base Mainnet" : "Base Sepolia";
}

export const HIRE_NETWORK_CONFIRM_MESSAGE =
  "Which network should I search? I will only look for agents on the network you choose.";

export type ConfirmedNetworkSearch =
  | {
      readonly action: "sepolia-quicknode";
      readonly intent: ConversationalDemoIntent;
    }
  | { readonly action: "no-match-on-mainnet" }
  | { readonly action: "live-assistant" };

/**
 * Decide the search after the user has confirmed a network.
 * Latest block and chain id have a real seller only on Base Sepolia.
 * A Base Mainnet choice does not invent one.
 */
export function searchAfterNetworkConfirm(
  text: string,
  network: HireSearchNetwork,
): ConfirmedNetworkSearch {
  const intent = matchConversationalDemoIntent(text);
  if (intent && network === "eip155:84532") {
    return { action: "sepolia-quicknode", intent };
  }
  if (intent && network === "eip155:8453") {
    return { action: "no-match-on-mainnet" };
  }
  return { action: "live-assistant" };
}

export const MAINNET_BLOCK_OR_CHAIN_NO_MATCH =
  "I searched Base Mainnet only. No agent on Base Mainnet offers latest block or chain id. I will not use the Base Sepolia QuickNode service for a Mainnet request.";
