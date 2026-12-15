"use client";

import Link from "next/link";
import { useState } from "react";
import { cleanServiceDescription } from "../src/ui/product-copy.ts";
import type { ServiceCardModel } from "../src/ui/service-card-presentation.ts";

export function AgentServiceCard(props: {
  readonly card: ServiceCardModel;
  readonly testId?: string;
}) {
  const { card } = props;
  const [copied, setCopied] = useState(false);

  async function onCopyEndpoint() {
    if (!card.endpoint) return;
    try {
      await navigator.clipboard.writeText(card.endpoint.copyValue);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <article
      className="service-card service-card-purchase"
      data-service-id={card.serviceId}
      data-testid={props.testId ?? `ready-service-${card.serviceId}`}
      data-live-execution={String(card.liveExecutionAvailable)}
      data-fee-provenance={card.fee.provenance}
    >
      <div className="service-card-top">
        <div className="service-card-identity">
          <div className="service-card-icon" aria-hidden="true">
            {card.iconGlyph}
          </div>
          <div>
            <h3>{card.name}</h3>
            <p>{cleanServiceDescription(card.description)}</p>
          </div>
        </div>
        <div className="service-card-fee" title={card.fee.provenanceLabel}>
          <strong data-testid="service-card-fee">{card.fee.amountHuman}</strong>
          <span data-testid="service-card-fee-caption">{card.fee.caption}</span>
        </div>
      </div>

      <dl className="service-card-attrs" aria-label="Service attributes">
        <div>
          <dt>Network</dt>
          <dd data-testid="service-card-network">{card.networkLabel}</dd>
        </div>
        <div>
          <dt>Payment protocol</dt>
          <dd data-testid="service-card-protocol">{card.paymentProtocol}</dd>
        </div>
        <div>
          <dt>Payment method</dt>
          <dd data-testid="service-card-payment-method">
            {card.paymentMethodLabel}
          </dd>
        </div>
      </dl>

      {card.endpoint ? (
        <div className="service-card-endpoint" data-testid="service-card-endpoint">
          <span className="service-card-endpoint-label">Service API</span>
          <div className="service-card-endpoint-row">
            {card.endpoint.docsHref ? (
              <a
                href={card.endpoint.docsHref}
                target="_blank"
                rel="noreferrer noopener"
                className="service-card-endpoint-link"
                data-testid="service-card-endpoint-link"
                onClick={(e) => {
                  // Selecting a link must never invoke the service.
                  e.stopPropagation();
                }}
              >
                {card.endpoint.pathLabel}
              </a>
            ) : (
              <span className="service-card-endpoint-link mono">
                {card.endpoint.pathLabel}
              </span>
            )}
            <button
              type="button"
              className="btn soft service-card-copy"
              onClick={() => void onCopyEndpoint()}
              data-testid="service-card-copy-endpoint"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      ) : null}

      <div className="service-card-footer">
        <div
          className={
            card.liveExecutionAvailable
              ? "service-card-availability ok"
              : "service-card-availability"
          }
          data-testid="service-payment-availability"
        >
          <span className="service-card-availability-dot" aria-hidden="true" />
          <span>{card.availability.label}</span>
        </div>
        {card.prepareHref ? (
          <Link
            className="btn-primary"
            href={card.prepareHref}
            data-testid={`prepare-hire-${card.serviceId}`}
          >
            Prepare a Hire
          </Link>
        ) : (
          <button type="button" className="btn-primary" disabled>
            Prepare a Hire
          </button>
        )}
      </div>

      {card.availability.limitation ? (
        <p
          className="discreet-meta"
          role="note"
          data-testid="service-payment-limitation"
        >
          {card.availability.limitation}
        </p>
      ) : null}
      <p className="discreet-meta" role="note" title={card.fee.provenanceLabel}>
        {card.fee.provenanceLabel}
      </p>
    </article>
  );
}
