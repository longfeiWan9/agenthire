"use client";

/**
 * Conversational recommendation card — shown before payment review.
 * Layout: header + badges, full-width description, clean key/value grid, CTA.
 */

export type HireRecommendationFacts = {
  readonly operatorName: string;
  readonly serviceName: string;
  readonly purpose: string;
  readonly networkLabel: string;
  readonly identityLabel: string;
  readonly paymentMethodLabel: string;
  readonly priceLabel: string;
  readonly quoteFresh: boolean;
  /** Optional structured payment chips; falls back to parsing paymentMethodLabel. */
  readonly paymentOptions?: readonly {
    readonly label: string;
    readonly available: boolean;
  }[];
  /** Badge / identity presentation variant. */
  readonly identityKind?:
    | "independent-x402"
    | "erc8004-verified"
    | "catalog";
};

function resolveIdentityKind(
  facts: HireRecommendationFacts,
): NonNullable<HireRecommendationFacts["identityKind"]> {
  if (facts.identityKind) return facts.identityKind;
  if (/ERC-8004/i.test(facts.identityLabel) && /verif/i.test(facts.identityLabel)) {
    return "erc8004-verified";
  }
  if (/ERC-8004/i.test(facts.identityLabel)) return "erc8004-verified";
  if (/Independent x402/i.test(facts.identityLabel)) return "independent-x402";
  return "catalog";
}

function identityBadgeLabel(
  kind: NonNullable<HireRecommendationFacts["identityKind"]>,
): string {
  switch (kind) {
    case "independent-x402":
      return "Independent x402 service";
    case "erc8004-verified":
      return "ERC-8004 verified";
    default:
      return "Catalog service";
  }
}

function shortIdentityCopy(facts: HireRecommendationFacts): string {
  const kind = resolveIdentityKind(facts);
  if (kind === "independent-x402") {
    return "Independent x402 service, no verified ERC-8004 identity";
  }
  // Keep verified / catalog text readable but compact.
  return facts.identityLabel.replace(/\s+/g, " ").trim();
}

function resolvePaymentOptions(
  facts: HireRecommendationFacts,
): readonly { readonly label: string; readonly available: boolean }[] {
  if (facts.paymentOptions && facts.paymentOptions.length > 0) {
    return facts.paymentOptions;
  }
  const label = facts.paymentMethodLabel.toLowerCase();
  const hasManual = /manual/i.test(label);
  const hasAuto = /autonomous/i.test(label);
  if (hasManual || hasAuto) {
    return [
      { label: "Manual", available: hasManual },
      {
        label: "Autonomous",
        available: hasAuto && !/when compatible|unavailable/i.test(label),
      },
    ];
  }
  return [{ label: facts.paymentMethodLabel, available: true }];
}

export function HireRecommendationCard(props: {
  readonly facts: HireRecommendationFacts;
  readonly onReviewHire: () => void;
  readonly reviewDisabled?: boolean;
}) {
  const { facts } = props;
  const identityKind = resolveIdentityKind(facts);
  const paymentOptions = resolvePaymentOptions(facts);

  return (
    <section
      className="hire-recommendation-card"
      data-testid="hire-recommendation-card"
      data-identity-kind={identityKind}
      aria-label="Service recommendation"
    >
      <header className="hire-rec-header">
        <div className="hire-rec-header-copy">
          <h3 data-testid="hire-rec-title">{facts.serviceName}</h3>
          <p className="hire-rec-operator" data-testid="hire-rec-operator">
            Operator: {facts.operatorName}
          </p>
        </div>
        <div className="hire-rec-badges" aria-label="Service badges">
          <span
            className="ap-status-chip hire-rec-badge"
            data-testid="hire-rec-network"
          >
            {facts.networkLabel}
          </span>
          <span
            className={`ap-status-chip hire-rec-badge${
              identityKind === "erc8004-verified" ? " ap-status-active" : ""
            }`}
            data-testid="hire-rec-identity-badge"
          >
            {identityBadgeLabel(identityKind)}
          </span>
        </div>
      </header>

      <p className="hire-rec-description" data-testid="hire-rec-purpose">
        {facts.purpose}
      </p>

      <dl className="hire-rec-facts" data-testid="hire-rec-facts">
        <div className="hire-rec-fact hire-rec-fact-price">
          <dt>Price</dt>
          <dd data-testid="hire-rec-price" data-fresh={String(facts.quoteFresh)}>
            <span className="hire-rec-price-value">{facts.priceLabel}</span>
            {facts.quoteFresh ? (
              <span className="hire-rec-price-helper">fresh quote</span>
            ) : null}
          </dd>
        </div>
        <div className="hire-rec-fact">
          <dt>Payment options</dt>
          <dd data-testid="hire-rec-payment">
            <p className="hire-rec-payment-summary">
              {paymentOptions.some((opt) => opt.available)
                ? paymentOptions
                    .filter((opt) => opt.available)
                    .map((opt) => opt.label)
                    .join(" · ")
                : "Currently unavailable for payment"}
            </p>
            <div className="hire-rec-payment-chips" aria-label="Payment availability">
              {paymentOptions.map((opt) => (
                <span
                  key={opt.label}
                  className={`ap-status-chip hire-rec-pay-chip${
                    opt.available ? " ap-status-active" : ""
                  }`}
                  data-available={opt.available ? "true" : "false"}
                >
                  {opt.label}
                  {opt.available ? "" : " unavailable"}
                </span>
              ))}
            </div>
          </dd>
        </div>
        <div className="hire-rec-fact hire-rec-fact-identity">
          <dt>Identity</dt>
          <dd data-testid="hire-rec-identity">{shortIdentityCopy(facts)}</dd>
        </div>
      </dl>

      <div className="hire-rec-actions">
        <button
          type="button"
          className="primary-button ap-cta"
          data-testid="hire-review-hire"
          disabled={props.reviewDisabled}
          onClick={props.onReviewHire}
        >
          Review hire
        </button>
      </div>
    </section>
  );
}
