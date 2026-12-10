"use client";

/**
 * Conversational recommendation card — shown before payment review.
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
};

export function HireRecommendationCard(props: {
  readonly facts: HireRecommendationFacts;
  readonly onReviewHire: () => void;
  readonly reviewDisabled?: boolean;
}) {
  const { facts } = props;
  return (
    <section
      className="hire-recommendation-card"
      data-testid="hire-recommendation-card"
      aria-label="Service recommendation"
    >
      <h3 data-testid="hire-rec-title">{facts.serviceName}</h3>
      <p className="discreet-meta" data-testid="hire-rec-operator">
        Operator: {facts.operatorName}
      </p>
      <dl className="hire-review-meta">
        <div>
          <dt>What it does</dt>
          <dd data-testid="hire-rec-purpose">{facts.purpose}</dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd data-testid="hire-rec-network">{facts.networkLabel}</dd>
        </div>
        <div>
          <dt>Identity</dt>
          <dd data-testid="hire-rec-identity">{facts.identityLabel}</dd>
        </div>
        <div>
          <dt>Payment</dt>
          <dd data-testid="hire-rec-payment">{facts.paymentMethodLabel}</dd>
        </div>
        <div>
          <dt>Quoted price</dt>
          <dd data-testid="hire-rec-price" data-fresh={String(facts.quoteFresh)}>
            {facts.priceLabel}
            {facts.quoteFresh ? " · fresh unpaid quote" : ""}
          </dd>
        </div>
      </dl>
      <button
        type="button"
        className="primary-button ap-cta"
        data-testid="hire-review-hire"
        disabled={props.reviewDisabled}
        onClick={props.onReviewHire}
      >
        Review hire
      </button>
    </section>
  );
}
