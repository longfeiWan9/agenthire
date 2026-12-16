/**
 * Browser-safe USDC budget helpers for Autonomous Payments sessions.
 * Operational limits only — not contract-enforced.
 */

/** Recommended default one-shot budget (0.001 USDC). */
export const MVP_DEFAULT_BUDGET_ATOMIC = 1000n;
export const MVP_DEFAULT_BUDGET_HUMAN = "0.001";

/**
 * Live execution ceiling (0.01 USDC). Offline demo budgets may exceed this;
 * live/real ops must never authorize above it.
 */
export const MVP_LIVE_SPEND_CEILING_ATOMIC = 10000n;

/** Soft warning threshold (1 USDC) — still allowed offline. */
export const MVP_BUDGET_SOFT_WARN_ATOMIC = 1_000_000n;
/** Product-facing soft guidance max (1 USDC) for offline/demo forms. */
export const MVP_BUDGET_SOFT_WARN_HUMAN = "1";
/** Product-facing recommended minimum (matches default / live ceiling). */
export const MVP_PRODUCT_MIN_BUDGET_HUMAN = MVP_DEFAULT_BUDGET_HUMAN;
export const MVP_LIVE_SPEND_CEILING_HUMAN = "0.01";

/** Seller quotes above this are refused. The known 0.001 USDC quote still matches. */
export function quoteAmountWithinLiveCeiling(amount: string): boolean {
  try {
    const atomic = BigInt(amount);
    return atomic > 0n && atomic <= MVP_LIVE_SPEND_CEILING_ATOMIC;
  } catch {
    return false;
  }
}

const MAX_ATOMIC = 10_000_000_000_000n; // 10M USDC hard sanity (invalid above)

export function formatUsdcAtomic(atomic: string | bigint): string {
  try {
    const v = typeof atomic === "bigint" ? atomic : BigInt(atomic);
    const whole = v / 1_000_000n;
    const frac = (v % 1_000_000n)
      .toString()
      .padStart(6, "0")
      .replace(/0+$/, "");
    return frac ? `${whole}.${frac}` : whole.toString();
  } catch {
    return String(atomic);
  }
}

export type ParseUsdcResult =
  | { readonly ok: true; readonly atomic: bigint; readonly human: string }
  | { readonly ok: false; readonly reason: string };

/** Parse human USDC (up to 6 decimals) into atomic units. */
export function parseUsdcToAtomic(raw: string): ParseUsdcResult {
  const trimmed = raw.trim().replace(/,/g, "");
  if (!trimmed) {
    return { ok: false, reason: "Enter a budget greater than 0." };
  }
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return {
      ok: false,
      reason: "Use a number with up to 6 decimal places (USDC).",
    };
  }
  const [wholePart, fracPart = ""] = trimmed.split(".");
  if (fracPart.length > 6) {
    return {
      ok: false,
      reason: "USDC supports at most 6 decimal places.",
    };
  }
  const fracPadded = fracPart.padEnd(6, "0");
  try {
    const atomic = BigInt(wholePart || "0") * 1_000_000n + BigInt(fracPadded);
    if (atomic <= 0n) {
      return { ok: false, reason: "Budget must be greater than 0." };
    }
    if (atomic > MAX_ATOMIC) {
      return { ok: false, reason: "Budget is too large." };
    }
    return {
      ok: true,
      atomic,
      human: formatUsdcAtomic(atomic),
    };
  } catch {
    return { ok: false, reason: "Invalid budget amount." };
  }
}

export function assertPositiveBudgetAtomic(atomic: bigint): void {
  if (atomic <= 0n) throw new Error("invalid_budget_amount");
  if (atomic > MAX_ATOMIC) throw new Error("invalid_budget_amount");
}

export function budgetSoftWarning(atomic: bigint): string | null {
  if (atomic >= MVP_BUDGET_SOFT_WARN_ATOMIC) {
    return "This is a demo session wallet with software-enforced operational limits. Fund only what you need for this session.";
  }
  return null;
}
