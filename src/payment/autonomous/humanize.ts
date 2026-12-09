/**
 * D14.3-B — Human-readable mock USDC amounts + spending-policy error copy.
 * LOCAL_DEMO only. Atomic units are 6-decimal mock USDC.
 */

const USDC_DECIMALS = 6n;
const SCALE = 10n ** USDC_DECIMALS;

export function formatMockUsdcAtomic(
  atomic: string | bigint | null | undefined,
): string {
  if (atomic == null || atomic === "") return "—";
  try {
    const value = typeof atomic === "bigint" ? atomic : BigInt(String(atomic));
    const negative = value < 0n;
    const abs = negative ? -value : value;
    const whole = abs / SCALE;
    const frac = abs % SCALE;
    let fracStr = frac.toString().padStart(6, "0");
    fracStr = fracStr.replace(/0+$/, "");
    const body =
      fracStr.length > 0
        ? `${whole.toString()}.${fracStr}`
        : whole.toString();
    return `${negative ? "-" : ""}${body} USDC`;
  } catch {
    return String(atomic);
  }
}

/** Parse a human USDC amount (e.g. "0.002") into atomic bigint. */
export function parseHumanMockUsdc(raw: string): bigint {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Enter a USDC amount.");
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error("Use a number like 0.002 (mock USDC).");
  }
  const [wholePart, fracPart = ""] = trimmed.split(".");
  if (fracPart.length > 6) {
    throw new Error("Mock USDC supports at most 6 decimal places.");
  }
  const whole = BigInt(wholePart || "0");
  const frac = BigInt(fracPart.padEnd(6, "0") || "0");
  return whole * SCALE + frac;
}

export function humanizeSpendingError(
  errorName: string | null | undefined,
  fallback?: string | null,
): string {
  switch (errorName) {
    case "AggregateCeilingExceeded":
      return "This payment would exceed your remaining spending budget.";
    case "PerPaymentExceeded":
    case "PER_PAYMENT_CEILING_EXCEEDED":
      return "This payment is larger than your per-payment limit.";
    case "PolicyInactive":
      return "This spending policy is revoked or inactive.";
    case "PolicyExpired":
      return "This spending policy has expired.";
    case "PolicyMissing":
      return "No spending policy is set up yet. Create one under Spending Policies.";
    case "PayToNotAllowed":
      return "This payee is not allowed by your spending policy.";
    case "NonceAlreadyUsed":
      return "This payment was already processed (replay blocked).";
    case "InvalidSignature":
      return "The delegated signature was rejected by the spending policy.";
    case "ModeIsolation":
      return "Payment mode mismatch — Manual and Autonomous do not fall back into each other.";
    case "LocalChainRequired":
      return "The local demo spending network is not ready.";
    case "LiveGateClosed":
      return "Live network payment is closed for this demo.";
    case "UseManualBrowserPath":
      return "Manual approval settles in your browser wallet, not the local autonomous path.";
    case "DelegateNotAuthorized":
      return "The constrained delegate is not authorized for this policy.";
    case "AmountInvalid":
      return "Enter a valid amount greater than zero.";
    case "TxReverted":
      return "The local spending transaction reverted.";
    case "RedeemFailed":
      return "Local autonomous settle failed under the spending policy.";
    default:
      return (
        fallback?.trim() ||
        (errorName
          ? `Spending policy blocked this payment (${errorName}).`
          : "Spending policy blocked this payment.")
      );
  }
}

/** Product-facing network label (no Anvil / Solidity / AggregateCeiling jargon). */
export const LOCAL_DEMO_NETWORK_LABEL = "Local demo network" as const;
/** Advanced / honesty label that may still mention Local Anvil for operators. */
export const LOCAL_ANVIL_PRODUCT_LABEL = "Local Anvil (31337)" as const;
export const LOCAL_DEMO_HONEST_COPY =
  "Local demo — mock USDC spending limits. Not live Agent402 / Base Mainnet." as const;
