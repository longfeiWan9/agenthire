/**
 * D9.3-A A7 — Compare a fresh PaymentRequired accept to Jambo smoke scope.
 */

import { getAddress, isAddressEqual } from "viem";
import { JAMBO_SEPOLIA_SMOKE_SCOPE } from "./experimental-permission.ts";

export type OfferScopeCompare = {
  readonly ok: boolean;
  readonly materialChange: boolean;
  readonly reasons: readonly string[];
  readonly selected: {
    readonly scheme: unknown;
    readonly network: unknown;
    readonly amount: unknown;
    readonly asset: unknown;
    readonly payTo: unknown;
    readonly maxTimeoutSeconds: unknown;
  };
};

export function compareOfferToJamboScope(offer: Record<string, unknown>): OfferScopeCompare {
  const reasons: string[] = [];
  if (offer.scheme !== JAMBO_SEPOLIA_SMOKE_SCOPE.scheme) {
    reasons.push(`scheme ${String(offer.scheme)} ≠ exact`);
  }
  if (offer.network !== JAMBO_SEPOLIA_SMOKE_SCOPE.network) {
    reasons.push(`network ${String(offer.network)} ≠ eip155:84532`);
  }
  if (String(offer.amount) !== JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic) {
    reasons.push(
      `amount ${String(offer.amount)} ≠ ${JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic}`,
    );
  }
  try {
    if (
      !isAddressEqual(
        getAddress(String(offer.asset)),
        getAddress(JAMBO_SEPOLIA_SMOKE_SCOPE.asset),
      )
    ) {
      reasons.push("asset mismatch vs scoped Sepolia USDC");
    }
  } catch {
    reasons.push("asset invalid");
  }
  try {
    if (
      !isAddressEqual(
        getAddress(String(offer.payTo)),
        getAddress(JAMBO_SEPOLIA_SMOKE_SCOPE.payTo),
      )
    ) {
      reasons.push("payTo mismatch vs recovered Jambo recipient");
    }
  } catch {
    reasons.push("payTo invalid");
  }
  const amountOk =
    typeof offer.amount === "string" &&
    /^[0-9]+$/.test(offer.amount) &&
    BigInt(offer.amount) <= BigInt(JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic);
  if (!amountOk) {
    reasons.push("amount exceeds or invalid vs maxAmountAtomic");
  }

  return {
    ok: reasons.length === 0,
    materialChange: reasons.length > 0,
    reasons,
    selected: {
      scheme: offer.scheme,
      network: offer.network,
      amount: offer.amount,
      asset: offer.asset,
      payTo: offer.payTo,
      maxTimeoutSeconds: offer.maxTimeoutSeconds,
    },
  };
}
