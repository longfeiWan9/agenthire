/**
 * D12.3-B Stage B1 — Client-safe live UI handler-chain metadata.
 * No Node builtins — safe to import from browser components.
 */

export const LIVE_UI_HANDLER_CHAIN_MODE =
  "D12.3B_B1_LIVE_UI_HANDLER_CHAIN / BEYOND_ASSESSOR / GATE_CLOSED / NO_SIGN / NO_PAID" as const;

export const LIVE_UI_HANDLER_CHAIN_IDS = [
  "authorize",
  "prep",
  "typed-data",
  "wallet",
  "complete",
  "sdk-resume",
  "live-transport",
] as const;

export type LiveUiHandlerChainId = (typeof LIVE_UI_HANDLER_CHAIN_IDS)[number];

export type LiveUiHandlerLink = {
  readonly id: LiveUiHandlerChainId;
  readonly title: string;
  readonly handlerSymbol: string;
  readonly modulePath: string;
  readonly beyondAssessor: true;
  readonly stageBExecutable: boolean;
  readonly present: true;
};

/**
 * Canonical live UI handler chain — real function symbols, not assessor docs alone.
 */
export const LIVE_UI_HANDLER_CHAIN: readonly LiveUiHandlerLink[] = [
  {
    id: "authorize",
    title: "Authorize boundary (disabled until B2)",
    handlerSymbol: "assessBrowserPaymentSigningAvailability + panel Authorize",
    modulePath:
      "browser-typed-data-signer.ts + BrowserWalletPaymentPanel Authorize",
    beyondAssessor: true,
    stageBExecutable: true,
    present: true,
  },
  {
    id: "prep",
    title: "Server prepareBrowserX402Signing (pin + durable reserve + SDK suspend)",
    handlerSymbol: "prepareBrowserX402Signing",
    modulePath: "browser-x402-bridge.ts",
    beyondAssessor: true,
    stageBExecutable: false,
    present: true,
  },
  {
    id: "typed-data",
    title: "Exact EIP-3009 typed-data issued from prep (not to real wallet in B1)",
    handlerSymbol: "PreparedBrowserX402Signing.typedData",
    modulePath: "browser-x402-bridge.ts",
    beyondAssessor: true,
    stageBExecutable: false,
    present: true,
  },
  {
    id: "wallet",
    title: "Browser EIP-1193 eth_signTypedData_v4 backend",
    handlerSymbol: "createBrowserTypedDataSignerBackend",
    modulePath: "browser-typed-data-signer.ts",
    beyondAssessor: true,
    stageBExecutable: true,
    present: true,
  },
  {
    id: "complete",
    title: "Server completeBrowserX402Signing (EIP-712 verify + durable consume)",
    handlerSymbol: "completeBrowserX402Signing",
    modulePath: "browser-x402-bridge.ts",
    beyondAssessor: true,
    stageBExecutable: true,
    present: true,
  },
  {
    id: "sdk-resume",
    title: "ExactEvmScheme / x402Client.createPaymentPayload deferred resume",
    handlerSymbol: "completeBrowserX402Signing → SDK continuation",
    modulePath: "browser-x402-bridge.ts (@x402 ExactEvmScheme)",
    beyondAssessor: true,
    stageBExecutable: true,
    present: true,
  },
  {
    id: "live-transport",
    title: "ControlledPaidTransport.submitLivePaid (max 1) + guarded live buyer",
    handlerSymbol: "submitLivePaid + attemptGuardedLiveBrowserBuyer",
    modulePath:
      "controlled-paid-transport.ts + guarded-live-browser-buyer.ts",
    beyondAssessor: true,
    stageBExecutable: true,
    present: true,
  },
] as const;
