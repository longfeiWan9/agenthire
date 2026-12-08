/**
 * D15.2-C — Bounded wallet-request classification.
 *
 * Distinguishes:
 * - local free address format/checksum checks
 * - chargeable catalog wallet-facts (PGA) lookups
 * - ambiguous "check a wallet address" phrasing that needs clarification
 *
 * No large NLP engine — keyword / phrase rules only.
 * OFFLINE / NO_NETWORK
 */

export type WalletRequestKind =
  | "address-format"
  | "wallet-facts"
  | "ambiguous-wallet";

const FORMAT_RE =
  /\b((is|check|validate|verify)\s+.{0,48}\bvalid\b.{0,24}\baddress\b|\bvalid(ate)?\s+(this\s+|my\s+)?(ethereum\s+|evm\s+)?address\b|\baddress\s+(format|checksum)\b|\b(eip-?55|checksum)\b|\bformat\s+check\b)/i;

const FACTS_RE =
  /\b(wallet[- ]?facts?|account\s+facts?|balances?\b|\bholdings?\b|\beth\s*\/\s*usdc\b|\bbalance\b|\b(look\s*up|lookup|get|fetch|find)\b.{0,40}\b(wallet|address)\b|\b(wallet|address)\b.{0,40}\b(information|info|details?|facts?|balances?)\b)/i;

const AMBIGUOUS_CHECK_RE =
  /\b(check|inspect|review)\b.{0,32}\b(wallet|address)\b|\b(wallet|address)\b.{0,24}\b(check|inspect|review)\b/i;

/**
 * Classify a natural-language wallet/address request.
 * Returns null when the text is not wallet/address related.
 */
export function classifyWalletRequest(text: string): WalletRequestKind | null {
  const t = text.trim();
  if (!t) return null;
  const lower = t.toLowerCase();

  if (FORMAT_RE.test(t)) return "address-format";

  // Explicit facts / lookup cues win over bare "check".
  if (FACTS_RE.test(t)) return "wallet-facts";

  // "Check a wallet address" / similar → clarify format vs facts.
  if (AMBIGUOUS_CHECK_RE.test(t)) return "ambiguous-wallet";

  // Broader residual: wallet+address subjects with info-seeking verbs already
  // covered by FACTS_RE; leftover wallet-only phrasing without check stays null
  // for other detectors.
  if (
    /\b(wallet|address)\b/.test(lower) &&
    /\b(information|info|details?|facts?|balances?|eth|usdc)\b/.test(lower)
  ) {
    return "wallet-facts";
  }

  return null;
}

/** Follow-up replies that choose local format checking. */
export function isFormatClarification(text: string): boolean {
  const t = text.trim().toLowerCase();
  return (
    /\b(format|checksum|eip-?55|syntactic|syntax)\b/.test(t) ||
    /\b(just|only)\b.{0,20}\b(valid|validation|check)\b/.test(t) ||
    /\bvalid(ity)?\s+(check|only)\b/.test(t) ||
    /^(format|checksum|validity)(\s+only)?[.!?]*$/.test(t)
  );
}

/** Follow-up replies that choose chargeable wallet-facts. */
export function isFactsClarification(text: string): boolean {
  const t = text.trim().toLowerCase();
  return (
    /\b(wallet[- ]?facts?|balances?|holdings?|activity|look\s*up|lookup|facts?)\b/.test(
      t,
    ) ||
    /\b(full|complete)\s+(wallet\s+)?(check|lookup)\b/.test(t) ||
    /^(facts?|balances?)[.!?]*$/.test(t)
  );
}
