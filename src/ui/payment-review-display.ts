/**
 * D13.7-A — Shared hire proposal / payment-review display facts.
 *
 * Derives product-facing payment context from the hire view + optional fresh
 * authorization context. Never invents live terms from Jambo mock fixtures.
 * OFFLINE_SAFE / NO_LIVE_QUOTE / GATE_CLOSED
 */

import type { ApplicationHireView } from "../hiring/application-hire-types.ts";
import type { DraftHireResult } from "../hiring/draft-hire-proposal.ts";
import type { NormalizedQuotePreview } from "../hiring/quote-types.ts";

/** Synthetic mock recipient used only by labeled Jambo offline demos — never product terms. */
export const SYNTHETIC_MOCK_RECIPIENT =
  "0x2222222222222222222222222222222222222222" as const;

export type FeeDisplayKind = "fresh" | "historical-estimate" | "unavailable";
export type RecipientDisplayKind =
  | "fresh"
  | "historical-estimate"
  | "unavailable";

export type PaymentFeeDisplay = {
  readonly kind: FeeDisplayKind;
  /** Single human fee string including asset once, e.g. "0.001 USDC". */
  readonly amountLabel: string | null;
  readonly assetSymbol: "USDC" | null;
};

export type PaymentNetworkDisplay = {
  readonly caip2: string | null;
  readonly label: string;
};

export type PaymentRecipientDisplay = {
  readonly kind: RecipientDisplayKind;
  readonly address: string | null;
  readonly label: string;
};

export type PaymentQuoteStatusDisplay = {
  readonly kind: "fresh" | "expired" | "unavailable" | "historical-estimate";
  readonly label: string;
};

export type CompactHireProposalDisplay = {
  readonly agent: string;
  readonly service: string;
  readonly inputsReady: string;
  readonly network: PaymentNetworkDisplay;
  readonly fee: PaymentFeeDisplay;
  readonly nextAction: string;
  readonly pathKind: ApplicationHireView["pathKind"];
  readonly historicalInspect: boolean;
};

export type CompactPaymentReviewDisplay = {
  readonly agent: string;
  readonly service: string;
  readonly fee: PaymentFeeDisplay;
  readonly network: PaymentNetworkDisplay;
  readonly recipient: PaymentRecipientDisplay;
  readonly authMethod: string;
  readonly quoteStatus: PaymentQuoteStatusDisplay;
  readonly freshQuotePresent: boolean;
  /** One product-facing unavailable message when live terms cannot be confirmed. */
  readonly unavailableMessage: string | null;
};

export type FreshAuthTerms = {
  readonly amountHuman: string;
  readonly network: string;
  readonly wirePayTo: string;
  readonly scheme?: string | null;
  readonly quoteFreshUntilCst?: string;
  readonly quoteStillFresh: boolean;
};

function isOkDraft(
  draft: ApplicationHireView["draftHire"],
): draft is Extract<DraftHireResult, { ok: true }> {
  return Boolean(draft && typeof draft === "object" && draft.ok === true);
}

function draftQuote(
  view: ApplicationHireView,
): NormalizedQuotePreview | null {
  if (!isOkDraft(view.draftHire)) return null;
  return view.draftHire.quote ?? null;
}

function draftSelectedOffer(view: ApplicationHireView): {
  readonly network: string | null;
  readonly payTo: string | null;
  readonly amountAtomic: string | null;
} | null {
  if (!isOkDraft(view.draftHire)) return null;
  const offer = view.draftHire.selectedOffer;
  if (!offer) return null;
  return {
    network: offer.network ?? null,
    payTo: offer.payTo ?? null,
    amountAtomic: offer.amountAtomic ?? null,
  };
}

/** Human-readable CAIP-2 / chain labels for product surfaces. */
export function humanNetworkLabel(
  caip2OrLabel: string | null | undefined,
): string {
  if (!caip2OrLabel) return "Network not bound";
  const raw = caip2OrLabel.trim();
  if (raw === "eip155:8453" || raw.endsWith(":8453") || raw === "8453") {
    return "Base Mainnet";
  }
  if (raw === "eip155:84532" || raw.endsWith(":84532") || raw === "84532") {
    return "Base Sepolia";
  }
  if (/^base mainnet$/i.test(raw)) return "Base Mainnet";
  if (/^base sepolia$/i.test(raw)) return "Base Sepolia";
  return raw;
}

/**
 * Format a fee once. Avoids "0.001 USDC USDC" when amount already includes the asset.
 */
export function formatFeeAmountLabel(
  amountHumanOrNumeric: string | null | undefined,
  assetSymbol: string | null | undefined = "USDC",
): string | null {
  if (!amountHumanOrNumeric || !amountHumanOrNumeric.trim()) return null;
  const trimmed = amountHumanOrNumeric.trim();
  const symbol = (assetSymbol ?? "USDC").trim();
  if (!symbol) return trimmed;
  const symbolRe = new RegExp(
    `(?:\\s+${escapeRegExp(symbol)})+$`,
    "i",
  );
  if (symbolRe.test(trimmed)) {
    // Collapse accidental repeats: "0.001 USDC USDC" → "0.001 USDC"
    const numeric = trimmed.replace(symbolRe, "").trim();
    return numeric ? `${numeric} ${symbol}` : symbol;
  }
  // Pure numeric / displayUsdc (e.g. "0.001000")
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const compact = trimmed.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
    return `${compact} ${symbol}`;
  }
  return `${trimmed} ${symbol}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function intendedNetworkCaip2(view: ApplicationHireView): string | null {
  const offer = draftSelectedOffer(view);
  if (offer?.network) return offer.network;
  const quote = draftQuote(view);
  if (quote?.network) return quote.network;
  if (view.registrationNetwork) return view.registrationNetwork;
  if (view.pathKind === "agent402-draft" || view.pathKind === "pga-draft") {
    return "eip155:8453";
  }
  if (
    view.pathKind === "jambo-fresh-hire-prep" ||
    view.pathKind === "jambo-historical-inspect"
  ) {
    return "eip155:84532";
  }
  return null;
}

function historicalFeeLabel(view: ApplicationHireView): string | null {
  const quote = draftQuote(view);
  if (quote?.amount?.displayUsdc) {
    return formatFeeAmountLabel(quote.amount.displayUsdc, "USDC");
  }
  const offer = draftSelectedOffer(view);
  if (offer?.amountAtomic && /^\d+$/.test(offer.amountAtomic)) {
    // Best-effort 6-decimal USDC when draft offer carries atomic only.
    try {
      const bi = BigInt(offer.amountAtomic);
      const whole = bi / 1000000n;
      const frac = bi % 1000000n;
      const display = `${whole.toString()}.${frac.toString().padStart(6, "0")}`;
      return formatFeeAmountLabel(display, "USDC");
    } catch {
      return null;
    }
  }
  return null;
}

function historicalRecipient(view: ApplicationHireView): string | null {
  const offer = draftSelectedOffer(view);
  if (offer?.payTo && !isSyntheticMockRecipient(offer.payTo)) {
    return offer.payTo;
  }
  const quote = draftQuote(view);
  if (quote?.recipient && !isSyntheticMockRecipient(quote.recipient)) {
    return quote.recipient;
  }
  return null;
}

export function isSyntheticMockRecipient(address: string | null | undefined): boolean {
  if (!address) return false;
  return address.toLowerCase() === SYNTHETIC_MOCK_RECIPIENT.toLowerCase();
}

function agentServiceLabels(
  view: ApplicationHireView,
  overrides?: { readonly agent?: string | null; readonly service?: string | null },
): { readonly agent: string; readonly service: string } {
  if (view.pathKind === "agent402-draft") {
    return {
      agent: overrides?.agent?.trim() || "Agent402 #94639",
      service: overrides?.service?.trim() || "JSON validation",
    };
  }
  if (view.pathKind === "pga-draft") {
    return {
      agent: overrides?.agent?.trim() || "PGA",
      service: overrides?.service?.trim() || "Wallet facts",
    };
  }
  if (view.pathKind === "jambo-fresh-hire-prep") {
    return {
      agent: overrides?.agent?.trim() || "Jambo",
      service: overrides?.service?.trim() || "Protocol demo",
    };
  }
  if (view.pathKind === "jambo-historical-inspect") {
    return {
      agent: overrides?.agent?.trim() || "Jambo",
      service: overrides?.service?.trim() || "Historical inspect",
    };
  }
  return {
    agent:
      overrides?.agent?.trim() ||
      view.coordinator?.relevantProviders?.[0]?.displayName ||
      view.selectedProviderKey ||
      "Selected agent",
    service:
      overrides?.service?.trim() ||
      view.coordinator?.relevantProviders?.[0]?.selectedOperation?.label ||
      view.detectedIntent ||
      "Prepared service",
  };
}

function summarizeInputs(view: ApplicationHireView): string {
  const structured = view.coordinator?.suppliedStructuredInputs;
  if (!structured || Object.keys(structured).length === 0) {
    return view.phase === "INPUT_REQUIRED" ? "Inputs incomplete" : "None yet";
  }
  const parts: string[] = [];
  if (typeof structured.address === "string") {
    parts.push(`address ${structured.address}`);
  }
  if (structured.data !== undefined) parts.push("JSON data ready");
  if (structured.schema !== undefined) parts.push("schema ready");
  if (parts.length === 0) {
    return `${Object.keys(structured).length} field(s) ready`;
  }
  return parts.join(" · ");
}

export function buildCompactHireProposalDisplay(
  view: ApplicationHireView,
  overrides?: { readonly agent?: string | null; readonly service?: string | null },
): CompactHireProposalDisplay {
  const { agent, service } = agentServiceLabels(view, overrides);
  const networkCaip2 = intendedNetworkCaip2(view);
  const feeLabel = historicalFeeLabel(view);
  const historicalInspect = view.pathKind === "jambo-historical-inspect";
  const fee: PaymentFeeDisplay = feeLabel
    ? {
        kind: "historical-estimate",
        amountLabel: feeLabel,
        assetSymbol: "USDC",
      }
    : { kind: "unavailable", amountLabel: null, assetSymbol: null };

  let nextAction: string;
  if (historicalInspect) {
    nextAction =
      "Review historical settlement evidence. This does not authorize a new payment.";
  } else if (fee.kind === "historical-estimate") {
    nextAction =
      "Review the payment card. A fresh quote is required before any authorization.";
  } else {
    nextAction =
      "Continue if more inputs are needed, or wait for a fresh executable quote.";
  }

  return {
    agent,
    service,
    inputsReady: summarizeInputs(view),
    network: {
      caip2: networkCaip2,
      label: humanNetworkLabel(networkCaip2),
    },
    fee,
    nextAction,
    pathKind: view.pathKind,
    historicalInspect,
  };
}

export function buildCompactPaymentReviewDisplay(args: {
  readonly view: ApplicationHireView;
  readonly freshAuth?: FreshAuthTerms | null;
  readonly agent?: string | null;
  readonly service?: string | null;
  /** When true, avoid “Connect Wallet” copy — auto-bind path already has a session. */
  readonly walletConnectedOnRequiredNetwork?: boolean;
}): CompactPaymentReviewDisplay {
  const { view, freshAuth } = args;
  const { agent, service } = agentServiceLabels(view, {
    agent: args.agent,
    service: args.service,
  });
  const intended = intendedNetworkCaip2(view);

  if (freshAuth) {
    const feeLabel = formatFeeAmountLabel(freshAuth.amountHuman, "USDC");
    return {
      agent,
      service,
      fee: {
        kind: "fresh",
        amountLabel: feeLabel,
        assetSymbol: "USDC",
      },
      network: {
        caip2: freshAuth.network,
        label: humanNetworkLabel(freshAuth.network),
      },
      recipient: {
        kind: "fresh",
        address: freshAuth.wirePayTo,
        label: freshAuth.wirePayTo,
      },
      authMethod: freshAuth.scheme
        ? String(freshAuth.scheme)
        : "exact (EIP-3009 TransferWithAuthorization)",
      quoteStatus: freshAuth.quoteStillFresh
        ? {
            kind: "fresh",
            label: freshAuth.quoteFreshUntilCst
              ? `Fresh until ${freshAuth.quoteFreshUntilCst}`
              : "Fresh quote loaded",
          }
        : {
            kind: "expired",
            label: freshAuth.quoteFreshUntilCst
              ? `Expired (${freshAuth.quoteFreshUntilCst})`
              : "Quote expired",
          },
      freshQuotePresent: true,
      unavailableMessage: freshAuth.quoteStillFresh
        ? null
        : "This quote expired. Confirm stays unavailable until a new fresh quote is authorized.",
    };
  }

  const histFee = historicalFeeLabel(view);
  const histPayTo = historicalRecipient(view);
  const networkCaip2 = intended;
  const unavailableMessage =
    view.pathKind === "pga-draft"
      ? "Live quote unavailable — PGA Mainnet hire is not executable in this demo."
      : view.pathKind === "agent402-draft"
        ? args.walletConnectedOnRequiredNetwork
          ? "Wallet connected on Base Mainnet — a hire-scoped unpaid quote loads automatically when unpaid-quote policy permits (simulated by default). Paid execution stays separately gated and closed. Offline demo hire stays available. No reconnect required."
          : "Connect Wallet in the header on Base Mainnet (8453) to auto-bind and load a hire-scoped Agent402 quote. Paid execution stays closed. Offline demo hire stays available. No invented payment terms."
        : "Live quote unavailable — confirm and authorize stay closed without a fresh server quote.";

  return {
    agent,
    service,
    fee: histFee
      ? {
          kind: "historical-estimate",
          amountLabel: histFee,
          assetSymbol: "USDC",
        }
      : { kind: "unavailable", amountLabel: null, assetSymbol: null },
    network: {
      caip2: networkCaip2,
      label: humanNetworkLabel(networkCaip2),
    },
    recipient: histPayTo
      ? {
          kind: "historical-estimate",
          address: histPayTo,
          label: `${histPayTo} (previously observed — not a fresh destination)`,
        }
      : {
          kind: "unavailable",
          address: null,
          label: "Requires a fresh quote",
        },
    authMethod: "exact (EIP-3009 TransferWithAuthorization)",
    quoteStatus: {
      kind: histFee ? "historical-estimate" : "unavailable",
      label: histFee
        ? "Previously observed estimate — not a fresh executable offer"
        : "No fresh quote loaded",
    },
    freshQuotePresent: false,
    unavailableMessage,
  };
}
