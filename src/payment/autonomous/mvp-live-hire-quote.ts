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
import type { PaymentRequiredEnvelope } from "../x402-buyer/types.ts";
export { expectedLiveHireQuotePin } from "./mvp-live-hire-quote-display.ts";

export const MVP_LIVE_QUOTE_VERSION = "d153mvp-live-hire-quote@1" as const;

export type MvpLiveHireQuoteReview = {
  readonly version: typeof MVP_LIVE_QUOTE_VERSION;
  readonly ok: true;
  readonly endpoint: string;
  readonly network: "eip155:84532";
  readonly networkLabel: "Base Sepolia";
  readonly amountAtomic: "1000";
  readonly amountLabel: "0.001 USDC";
  readonly token: typeof G1_BASE_SEPOLIA_USDC;
  readonly payTo: typeof G1_APPROVED_RECIPIENT;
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
}): PaymentRequiredEnvelope {
  return {
    x402Version: 2,
    resource: {
      url: input?.endpoint ?? G1_SERVICE_ENDPOINT,
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: "exact",
        network: input?.network ?? REQUIRED_OFFER.network,
        amount: input?.amountAtomic ?? REQUIRED_OFFER.amountAtomic,
        payTo: input?.payTo ?? G1_APPROVED_RECIPIENT,
        maxTimeoutSeconds: 60,
        asset: input?.token ?? G1_BASE_SEPOLIA_USDC,
        extra: { name: "USDC", version: "2" },
      },
    ],
  };
}

export function reviewLiveHireEnvelope(
  envelope: PaymentRequiredEnvelope,
  endpoint: string = G1_SERVICE_ENDPOINT,
): MvpLiveHireQuoteReview | MvpLiveHireQuoteFailure {
  const selected = selectAuthorizedExactOffer(envelope);
  if (!selected.ok) {
    return {
      version: MVP_LIVE_QUOTE_VERSION,
      ok: false,
      reason: selected.reason,
    };
  }
  try {
    if (getAddress(selected.offer.asset) !== getAddress(G1_BASE_SEPOLIA_USDC)) {
      return {
        version: MVP_LIVE_QUOTE_VERSION,
        ok: false,
        reason: "quote_token_mismatch",
      };
    }
    if (getAddress(selected.offer.payTo) !== getAddress(G1_APPROVED_RECIPIENT)) {
      return {
        version: MVP_LIVE_QUOTE_VERSION,
        ok: false,
        reason: "quote_payTo_mismatch",
      };
    }
  } catch {
    return {
      version: MVP_LIVE_QUOTE_VERSION,
      ok: false,
      reason: "quote_address_parse_failed",
    };
  }
  if (selected.offer.network !== "eip155:84532") {
    return {
      version: MVP_LIVE_QUOTE_VERSION,
      ok: false,
      reason: "quote_network_mismatch",
    };
  }
  if (selected.offer.amount !== "1000") {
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
    network: "eip155:84532",
    networkLabel: "Base Sepolia",
    amountAtomic: "1000",
    amountLabel: "0.001 USDC",
    token: G1_BASE_SEPOLIA_USDC,
    payTo: G1_APPROVED_RECIPIENT,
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
}): Promise<MvpLiveHireQuoteReview | MvpLiveHireQuoteFailure> {
  const endpoint = input?.endpoint ?? G1_SERVICE_ENDPOINT;
  if (input?.envelope) {
    return reviewLiveHireEnvelope(input.envelope, endpoint);
  }
  const fetchImpl = input?.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: input?.method ?? "eth_blockNumber",
        params: [],
        id: 1,
      }),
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

  return reviewLiveHireEnvelope(envelope, endpoint);
}
