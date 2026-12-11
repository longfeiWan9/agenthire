/**
 * D17.2 — Observed-fee presentation rules for Discover cards.
 *
 * Historical observations only. Never invents live quotes or probes endpoints.
 * OFFLINE_PURE / NO_PAYMENT / NO_SIGNING
 */

export type ObservedFeeObservation = {
  readonly amountAtomic: string;
  readonly amountHuman: string;
  readonly asset: string;
  readonly paymentNetwork: string;
  readonly label?: string;
};

export type DiscoverFeePresentation =
  | {
      readonly kind: "single";
      readonly amountHuman: string;
      readonly feeLabel: "Last observed fee";
      readonly provenanceLabel: "Observed fees from catalog evidence";
    }
  | {
      readonly kind: "from-lowest";
      readonly amountHuman: string;
      readonly feeLabel: "Last observed fee";
      readonly provenanceLabel: "Observed fees from catalog evidence (lowest shown)";
    }
  | {
      readonly kind: "request-quote";
      readonly amountHuman: "Request quote";
      readonly feeLabel: "Fee";
      readonly provenanceLabel: "Dynamic pricing — no observed fee recorded";
    }
  | {
      readonly kind: "unavailable";
      readonly amountHuman: "Not available";
      readonly feeLabel: "Fee";
      readonly provenanceLabel: "No observed fee in catalog";
    }
  | {
      readonly kind: "incompatible";
      readonly amountHuman: "Not available";
      readonly feeLabel: "Fee";
      readonly provenanceLabel: "Observed fees use incompatible assets — not aggregated";
    };

function normalizeAsset(asset: string): string {
  return asset.trim().toLowerCase();
}

function parseAtomic(value: string): bigint | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  try {
    return BigInt(trimmed);
  } catch {
    return null;
  }
}

/**
 * Present one or more comparable observed fees.
 * - single observation → that amount
 * - multiple equal → common amount
 * - multiple different comparable → "From [lowest]"
 * - incompatible assets/networks → not aggregated
 * - dynamic quote mechanism without observation → Request quote
 * - missing → Not available
 */
export function presentObservedFees(input: {
  readonly observations: readonly ObservedFeeObservation[];
  readonly supportsDynamicQuote?: boolean;
}): DiscoverFeePresentation {
  const observations = input.observations.filter(
    (o) =>
      o.amountHuman.trim() !== "" &&
      o.amountAtomic.trim() !== "" &&
      o.asset.trim() !== "" &&
      o.paymentNetwork.trim() !== "",
  );

  if (observations.length === 0) {
    if (input.supportsDynamicQuote) {
      return {
        kind: "request-quote",
        amountHuman: "Request quote",
        feeLabel: "Fee",
        provenanceLabel: "Dynamic pricing — no observed fee recorded",
      };
    }
    return {
      kind: "unavailable",
      amountHuman: "Not available",
      feeLabel: "Fee",
      provenanceLabel: "No observed fee in catalog",
    };
  }

  const asset0 = normalizeAsset(observations[0]!.asset);
  const network0 = observations[0]!.paymentNetwork;
  const comparable = observations.every(
    (o) =>
      normalizeAsset(o.asset) === asset0 && o.paymentNetwork === network0,
  );
  if (!comparable) {
    return {
      kind: "incompatible",
      amountHuman: "Not available",
      feeLabel: "Fee",
      provenanceLabel:
        "Observed fees use incompatible assets — not aggregated",
    };
  }

  if (observations.length === 1) {
    return {
      kind: "single",
      amountHuman: observations[0]!.amountHuman,
      feeLabel: "Last observed fee",
      provenanceLabel: "Observed fees from catalog evidence",
    };
  }

  const atomics = observations.map((o) => parseAtomic(o.amountAtomic));
  if (atomics.some((a) => a == null)) {
    // Fall back to human equality without claiming a numeric minimum.
    const humans = new Set(observations.map((o) => o.amountHuman.trim()));
    if (humans.size === 1) {
      return {
        kind: "single",
        amountHuman: observations[0]!.amountHuman,
        feeLabel: "Last observed fee",
        provenanceLabel: "Observed fees from catalog evidence",
      };
    }
    return {
      kind: "unavailable",
      amountHuman: "Not available",
      feeLabel: "Fee",
      provenanceLabel: "No observed fee in catalog",
    };
  }

  const unique = new Set(atomics.map((a) => String(a)));
  if (unique.size === 1) {
    return {
      kind: "single",
      amountHuman: observations[0]!.amountHuman,
      feeLabel: "Last observed fee",
      provenanceLabel: "Observed fees from catalog evidence",
    };
  }

  let lowestIdx = 0;
  for (let i = 1; i < atomics.length; i += 1) {
    if (atomics[i]! < atomics[lowestIdx]!) lowestIdx = i;
  }
  const lowest = observations[lowestIdx]!;
  return {
    kind: "from-lowest",
    amountHuman: `From ${lowest.amountHuman}`,
    feeLabel: "Last observed fee",
    provenanceLabel: "Observed fees from catalog evidence (lowest shown)",
  };
}
