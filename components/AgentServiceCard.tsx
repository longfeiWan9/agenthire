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

  const statusLabel =
    card.statusKind === "ready" ? "Ready for hire" : "Other Service";
  const statusClass =
    card.statusKind === "ready"
      ? "tag ok discover-eligibility service-row-status"
      : "tag discover-eligibility service-row-status";

  return (
    <article
      className={
        card.highlighted
          ? "service-row service-row-highlighted"
          : "service-row"
      }
      data-service-id={card.serviceId}
      data-status-kind={card.statusKind}
      data-highlighted={String(card.highlighted)}
      data-testid={props.testId ?? `ready-service-${card.serviceId}`}
      data-live-execution={String(card.liveExecutionAvailable)}
      data-fee-provenance={card.fee.provenance}
    >
      <div className="service-row-main">
        <div className="service-card-icon" aria-hidden="true">
          {card.iconGlyph}
        </div>
        <div className="service-row-body">
          <div className="service-row-title">
            <h3>{card.name}</h3>
            <span
              className={statusClass}
              data-testid="service-row-status"
            >
              {statusLabel}
            </span>
          </div>
          <p className="service-row-description">
            {cleanServiceDescription(card.description)}
          </p>
          <div className="service-row-meta" aria-label="Service attributes">
            <span>
              Payment{" "}
              <strong data-testid="service-card-protocol">
                {card.paymentProtocol}
              </strong>
            </span>
            {card.endpoint ? (
              <>
                <span className="service-row-meta-sep" aria-hidden="true">
                  |
                </span>
                <span
                  className="service-row-endpoint"
                  data-testid="service-card-endpoint"
                >
                  Service API{" "}
                  {card.endpoint.docsHref ? (
                    <a
                      href={card.endpoint.docsHref}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="service-card-endpoint-link mono"
                      data-testid="service-card-endpoint-link"
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                    >
                      {card.endpoint.pathLabel}
                    </a>
                  ) : (
                    <span className="mono">{card.endpoint.pathLabel}</span>
                  )}
                  <button
                    type="button"
                    className="btn soft service-row-copy"
                    onClick={() => void onCopyEndpoint()}
                    data-testid="service-card-copy-endpoint"
                    aria-label={copied ? "Copied" : "Copy service API"}
                    title={copied ? "Copied" : "Copy"}
                  >
                    {copied ? "✓" : "⎘"}
                  </button>
                </span>
              </>
            ) : null}
            <span className="visually-hidden" data-testid="service-card-network">
              {card.networkLabel}
            </span>
            <span
              className="visually-hidden"
              data-testid="service-card-payment-method"
            >
              {card.paymentMethodLabel}
            </span>
            <span
              className="visually-hidden"
              data-testid="service-payment-availability"
            >
              {card.availability.label}
            </span>
          </div>
          {card.availability.limitation ? (
            <p
              className="service-row-limitation"
              role="note"
              data-testid="service-payment-limitation"
            >
              {card.availability.limitation}
            </p>
          ) : null}
        </div>
      </div>

      <div className="service-row-aside">
        <div
          className="service-card-fee"
          title={card.fee.provenanceLabel}
          data-testid="service-row-fee-block"
        >
          <strong data-testid="service-card-fee">{card.fee.amountHuman}</strong>
          <span data-testid="service-card-fee-caption">{card.fee.caption}</span>
        </div>
        {card.prepareHref ? (
          <Link
            className={
              card.highlighted ? "btn-primary service-row-cta" : "btn secondary service-row-cta"
            }
            href={card.prepareHref}
            data-testid={`prepare-hire-${card.serviceId}`}
          >
            Prepare a Hire <span aria-hidden="true">→</span>
          </Link>
        ) : (
          <button
            type="button"
            className="btn secondary service-row-cta"
            disabled
            title={card.prepareDisabledReason ?? "Not available through AgentHire"}
            data-testid={`prepare-hire-disabled-${card.serviceId}`}
          >
            Prepare a Hire
          </button>
        )}
      </div>
    </article>
  );
}
