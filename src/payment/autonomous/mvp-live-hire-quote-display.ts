/**
 * Browser-safe live hire quote display pin (no node: imports).
 */

import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.ts";

export const MVP_LIVE_QUOTE_DISPLAY_VERSION =
  "d153mvp-live-hire-quote-display@1" as const;

export type MvpLiveHireQuoteDisplayPin = {
  readonly version: typeof MVP_LIVE_QUOTE_DISPLAY_VERSION;
  readonly ok: true;
  readonly endpoint: string;
  readonly network: "eip155:84532";
  readonly networkLabel: "Base Sepolia";
  readonly amountAtomic: "1000";
  readonly amountLabel: "0.001 USDC";
  readonly token: typeof G1_BASE_SEPOLIA_USDC;
  readonly payTo: typeof G1_APPROVED_RECIPIENT;
};

export function expectedLiveHireQuotePin(): MvpLiveHireQuoteDisplayPin {
  return {
    version: MVP_LIVE_QUOTE_DISPLAY_VERSION,
    ok: true,
    endpoint: G1_SERVICE_ENDPOINT,
    network: "eip155:84532",
    networkLabel: "Base Sepolia",
    amountAtomic: "1000",
    amountLabel: "0.001 USDC",
    token: G1_BASE_SEPOLIA_USDC,
    payTo: G1_APPROVED_RECIPIENT,
  };
}
