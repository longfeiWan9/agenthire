/**
 * Fresh unpaid x402 quote for MVP live autonomous hire (Base Sepolia QuickNode).
 * Injectable fetch for offline tests — production path uses global fetch only
 * when AGENTHIRE_MVP_PAID_X402=YES (separate GO).
 */

import { getAddress } from "viem";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.ts";
import {
  REQUIRED_OFFER,
  selectAuthorizedExactOffer,
} from "./eip3009-autonomous-hire-runner.ts";
import {
  pinsForServiceEndpoint,
  SEPOLIA_QUICKNODE_PINS,
  type MvpSessionPins,
} from "./mvp-session-pins.ts";
import {
  formatUsdcAtomic,
  quoteAmountWithinLiveCeiling,
} from "./mvp-session-budget.ts";
import type { PaymentRequiredEnvelope } from "../x402-buyer/types.ts";
export { expectedLiveHireQuotePin } from "./mvp-live-hire-quote-display.ts";

export const MVP_LIVE_QUOTE_VERSION = "d153mvp-live-hire-quote@1" as const;

export type MvpLiveHireQuoteReview = {
  readonly version: typeof MVP_LIVE_QUOTE_VERSION;
  readonly ok: true;
  readonly endpoint: string;
  readonly network: MvpSessionPins["network"];
  readonly networkLabel: MvpSessionPins["networkLabel"];
  readonly amountAtomic: string;
  readonly amountLabel: string;
  readonly token: `0x${string}`;
  readonly payTo: `0x${string}`;
  readonly envelope: PaymentRequiredEnvelope;
  readonly offerIndex: number;
};

export type MvpLiveHireQuoteFailure = {
  readonly version: typeof MVP_LIVE_QUOTE_VERSION;
  readonly ok: false;
  readonly reason: string;
};

function decodePaymentRequiredHeader(raw: string): PaymentRequiredEnvelope {
  const pad = "=".repeat((4 - (raw.length % 4)) % 4);
  const json = Buffer.from(
    raw.replace(/-/g, "+").replace(/_/g, "/") + pad,
    "base64",
  ).toString("utf8");
  return JSON.parse(json) as PaymentRequiredEnvelope;
}

/** Build the canonical authorized envelope used by offline mocks. */
export function buildAuthorizedLiveHireEnvelope(input?: {
  readonly endpoint?: string;
  readonly amountAtomic?: string;
  readonly payTo?: `0x${string}`;
  readonly token?: `0x${string}`;
  readonly network?: string;
  readonly domainName?: "USDC" | "USD Coin";
}): PaymentRequiredEnvelope {
  const network = input?.network ?? REQUIRED_OFFER.network;
  const domainName =
    input?.domainName ?? (network === "eip155:8453" ? "USD Coin" : "USDC");
  return {
    x402Version: 2,
    resource: {
      url: input?.endpoint ?? G1_SERVICE_ENDPOINT,
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: "exact",
        network,
        amount: input?.amountAtomic ?? REQUIRED_OFFER.amountAtomic,
        payTo: input?.payTo ?? G1_APPROVED_RECIPIENT,
        maxTimeoutSeconds: 60,
        asset: input?.token ?? G1_BASE_SEPOLIA_USDC,
        extra: { name: domainName, version: "2" },
      },
    ],
  };
}

function explainQuoteMismatch(
  envelope: PaymentRequiredEnvelope,
  pins: MvpSessionPins,
): string | null {
  const accepts = Array.isArray(envelope.accepts) ? envelope.accepts : [];
  const onNetwork = accepts.filter(
    (offer) => offer.scheme === "exact" && offer.network === pins.network,
  );
  if (onNetwork.length === 0) {
    return accepts.some((offer) => offer.scheme === "exact")
      ? "quote_network_mismatch"
      : null;
  }
  let sawAsset = false;
  let sawPayTo = false;
  let sawAmount = false;
  for (const offer of onNetwork) {
    let assetOk = false;
    let payToOk = false;
    try {
      assetOk = getAddress(String(offer.asset)) === getAddress(pins.asset);
      payToOk = getAddress(String(offer.payTo)) === getAddress(pins.recipient);
    } catch {
      return "quote_address_parse_failed";
    }
    if (!assetOk) continue;
    sawAsset = true;
    if (!payToOk) continue;
    sawPayTo = true;
    if (!quoteAmountWithinLiveCeiling(String(offer.amount))) continue;
    sawAmount = true;
  }
  if (!sawAsset) return "quote_token_mismatch";
  if (!sawPayTo) return "quote_payTo_mismatch";
  if (!sawAmount) return "quote_amount_mismatch";
  return null;
}

export function reviewLiveHireEnvelope(
  envelope: PaymentRequiredEnvelope,
  endpoint: string = G1_SERVICE_ENDPOINT,
  pins: MvpSessionPins = SEPOLIA_QUICKNODE_PINS,
): MvpLiveHireQuoteReview | MvpLiveHireQuoteFailure {
  const selected = selectAuthorizedExactOffer(envelope, pins);
  if (!selected.ok) {
    return {
      version: MVP_LIVE_QUOTE_VERSION,
      ok: false,
      reason: explainQuoteMismatch(envelope, pins) ?? selected.reason,
    };
  }
  if (!quoteAmountWithinLiveCeiling(selected.offer.amount)) {
    return {
      version: MVP_LIVE_QUOTE_VERSION,
      ok: false,
      reason: "quote_amount_mismatch",
    };
  }
  return {
    version: MVP_LIVE_QUOTE_VERSION,
    ok: true,
    endpoint,
    network: pins.network,
    networkLabel: pins.networkLabel,
    amountAtomic: selected.offer.amount,
    amountLabel: `${formatUsdcAtomic(selected.offer.amount)} USDC`,
    token: pins.asset,
    payTo: pins.recipient,
    envelope,
    offerIndex: selected.offer.index,
  };
}

export async function fetchFreshLiveHireQuote(input?: {
  readonly endpoint?: string;
  readonly method?: string;
  readonly fetchImpl?: typeof fetch;
  /** Offline/tests: supply envelope without network I/O. */
  readonly envelope?: PaymentRequiredEnvelope;
  readonly pins?: MvpSessionPins;
  /** Agent402 hire JSON `{ data, schema }`. Ignored on the QuickNode path. */
  readonly requestBody?: unknown;
}): Promise<MvpLiveHireQuoteReview | MvpLiveHireQuoteFailure> {
  const endpoint = input?.endpoint ?? G1_SERVICE_ENDPOINT;
  const pins =
    input?.pins ?? pinsForServiceEndpoint(endpoint) ?? SEPOLIA_QUICKNODE_PINS;
  if (input?.envelope) {
    return reviewLiveHireEnvelope(input.envelope, endpoint, pins);
  }
  if (pins.kind === "agent402-mainnet" && input?.requestBody == null) {
    return {
      version: MVP_LIVE_QUOTE_VERSION,
      ok: false,
      reason: "hire_json_required",
    };
  }
  const fetchImpl = input?.fetchImpl ?? fetch;
  const body =
    pins.kind === "agent402-mainnet"
      ? input?.requestBody
      : {
          jsonrpc: "2.0",
          method: input?.method ?? "eth_blockNumber",
          params: [],
          id: 1,
        };
  let res: Response;
  try {
    res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return {
      version: MVP_LIVE_QUOTE_VERSION,
      ok: false,
      reason: `quote_fetch_failed:${e instanceof Error ? e.message : "unknown"}`,
    };
  }

  const header =
    res.headers.get("PAYMENT-REQUIRED") ??
    res.headers.get("payment-required");
  let envelope: PaymentRequiredEnvelope | null = null;
  if (header) {
    try {
      envelope = decodePaymentRequiredHeader(header);
    } catch {
      return {
        version: MVP_LIVE_QUOTE_VERSION,
        ok: false,
        reason: "payment_required_header_decode_failed",
      };
    }
  } else if (res.status === 402) {
    try {
      const body = (await res.json()) as PaymentRequiredEnvelope;
      envelope = body;
    } catch {
      return {
        version: MVP_LIVE_QUOTE_VERSION,
        ok: false,
        reason: "payment_required_body_parse_failed",
      };
    }
  } else {
    return {
      version: MVP_LIVE_QUOTE_VERSION,
      ok: false,
      reason: `unexpected_quote_http_${res.status}`,
    };
  }

  return reviewLiveHireEnvelope(envelope, endpoint, pins);
}
