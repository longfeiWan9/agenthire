/**
 * Product-facing wording for payment status notes (browser-safe).
 *
 * Internal status strings carry engineering vocabulary (gates, policies,
 * fixtures). Ordinary sessions see plain language instead; the developer
 * surface keeps the raw text.
 */

export const PAYMENT_UNAVAILABLE_MESSAGE = "Payment is currently unavailable.";
export const CONNECT_WALLET_MESSAGE = "Connect your wallet to continue.";
export const QUOTE_EXPIRED_MESSAGE = "The payment quote has expired.";
export const PAYMENT_FAILED_MESSAGE =
  "The payment could not be completed. Please try again.";

const INTERNAL_TERMS =
  /\b(gate|acceptance|isolated|fixture|offline|simulat\w*|mock\w*|demo|experiment\w*|scope[ds]?|fingerprint|provenance|policy|orchestration|one-shot|handler|adapter|pathKind|AGENTHIRE_\w+|D1\d\.\d\w*|Option B|durable|ledger|facilitator|EIP-1193|coding agent)\b/i;

export function productStatusNote(raw: string): string {
  const text = raw.trim();
  if (text === "") return text;
  if (/expired|stale/i.test(text) && /quote/i.test(text)) {
    return QUOTE_EXPIRED_MESSAGE;
  }
  if (/connect/i.test(text) && /wallet|payer/i.test(text) && !INTERNAL_TERMS.test(text)) {
    return CONNECT_WALLET_MESSAGE;
  }
  if (/no payment request was submitted|nothing was paid/i.test(text)) {
    return "The payment was not sent.";
  }
  if (INTERNAL_TERMS.test(text)) {
    return /fail|error|refus|reject|denied|mismatch|timed out|unavailable/i.test(
      text,
    ) && !/disabled|closed|not enabled|stays/i.test(text)
      ? PAYMENT_FAILED_MESSAGE
      : PAYMENT_UNAVAILABLE_MESSAGE;
  }
  return text;
}

/** Removes internal evidence/revalidation commentary from catalog descriptions. */
export function cleanCatalogDescription(raw: string): string {
  const cleaned = raw
    .replace(/\s*\([^)]*\bhistorically\b[^)]*\)/gi, "")
    .replace(/[;,]?\s*[^.;,]*\bhistorically (?:challenged|observed)\b[^.;]*/gi, "")
    .replace(/\s*(?:observed )?during Day ?\d+[^.]*/gi, "")
    .replace(/\s*[A-Za-z-]+ endpoint observed\.?/gi, "")
    .replace(/\s+([.;,])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/[;,]\s*$/, "")
    .trim();
  if (cleaned === "") return cleaned;
  return /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`;
}

/** Plain-language service descriptions for catalog entries authored with engineering wording. */
export function cleanServiceDescription(raw: string): string {
  return raw
    .replace(/^(?:GET|POST|PUT)\s+\/\S+\s+/i, "")
    .replace(/^via the integrated [\w\s]+? adapter\.?\s*/i, "")
    .replace(/\s+via the integrated [\w\s]+? adapter/gi, "")
    .replace(
      /\s*\(advertised offline; no hire-prep adapter\)/gi,
      " (listed by the provider; not yet available through AgentHire)",
    )
    .replace(
      /Base Sepolia protocol-demo hire preparation \(unauthorized; fresh quote required\)/i,
      "Protocol service on Base Sepolia. A fresh quote is required before any payment",
    )
    .replace(/\s*\(manual prep; autonomous deferred\)/gi, "")
    .replace(/\s+([.;,])/g, "$1")
    .replace(/^([a-z])/, (m) => m.toUpperCase())
    .trim();
}

const OPERATION_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/json[-_ ]?valid/i, "JSON validation"],
  [/wallet/i, "Wallet facts"],
  [/scan|token[-_ ]?security/i, "Token security scan"],
  [/signal|trade/i, "Trade signal"],
  [/notar/i, "Notarization"],
];

/** Service title for a technical operation label such as "POST /api/json-validate". */
export function friendlyOperationName(label: string): string {
  for (const [pattern, name] of OPERATION_NAMES) {
    if (pattern.test(label)) return name;
  }
  const stripped = label.replace(/^(GET|POST|PUT|PATCH)\s+/i, "").trim();
  return stripped.startsWith("/") || stripped === "" ? "Matched service" : stripped;
}
