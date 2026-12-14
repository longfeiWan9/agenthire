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
  if (INTERNAL_TERMS.test(text)) {
    return /fail|error|refus|reject|denied|mismatch|timed out|unavailable/i.test(
      text,
    ) && !/disabled|closed|not enabled|stays/i.test(text)
      ? PAYMENT_FAILED_MESSAGE
      : PAYMENT_UNAVAILABLE_MESSAGE;
  }
  return text;
}
