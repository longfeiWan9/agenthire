"use client";

import { cleanServiceDescription } from "../src/ui/product-copy.ts";
import type { AdvertisedCapabilityAgentSummary } from "../src/ui/advertised-capabilities.ts";
import {
  HIRING_UNAVAILABLE_DESCRIPTION,
  HIRING_UNAVAILABLE_LABEL,
} from "../src/ui/service-payment-availability.ts";
import {
  AGENT402_ENDPOINT_BASE,
  presentIndependentX402ServiceCard,
  presentOtherServiceCard,
  presentReadyServiceCard,
} from "../src/ui/service-card-presentation.ts";
import {
  getIndependentX402ServiceByIdentityKey,
  isIndependentX402IdentityKey,
} from "../src/marketplace/independent-x402-catalog.ts";
import { AgentServiceCard } from "./AgentServiceCard.tsx";

export type AgentServiceTabsProps = {
  readonly identityKey: string;
  readonly displayName: string;
  readonly hirePrep:
    | "hire-prep-available"
    | "historical-and-hire-prep"
    | "advertised-only";
  readonly serviceSummary: string;
  readonly advertisedDescription: string;
  readonly hirePrepLabel: string;
  readonly historicalQuoteLabel: string | null;
  readonly networkLabel: string;
  readonly capabilitySummary: AdvertisedCapabilityAgentSummary | null;
  readonly readyCount: number;
  readonly otherCount: number;
};

/**
 * Discover agent detail — unified Services list (ready + other).
 * Ready classification comes from adapter-backed hire-prep services only.
 * Tabs removed in favor of Services-card summary pills + one Services list.
 */
export function AgentServiceTabs(props: AgentServiceTabsProps) {
  const ready = props.capabilitySummary?.hirePrepServices ?? [];
  const other = props.capabilitySummary?.advertisedSamples ?? [];
  const historical = props.capabilitySummary?.historicalPaidExecution ?? null;
  const hiringUnavailable = props.hirePrep === "historical-and-hire-prep";
  const independent = isIndependentX402IdentityKey(props.identityKey)
    ? getIndependentX402ServiceByIdentityKey(props.identityKey)
    : null;

  const endpointBase =
    props.identityKey.includes("/94639") &&
    props.identityKey.startsWith("eip155:8453/")
      ? AGENT402_ENDPOINT_BASE
      : null;

  const readyCards =
    independent != null
      ? [presentIndependentX402ServiceCard(independent)]
      : !hiringUnavailable
        ? ready.map((service, index) =>
            presentReadyServiceCard({
              identityKey: props.identityKey,
              service,
              networkLabel: props.networkLabel,
              historicalQuoteLabel: props.historicalQuoteLabel,
              absoluteEndpointBase: endpointBase,
              highlighted: index === 0,
            }),
          )
        : [];

  const otherCards = independent
    ? []
    : other.map((service) =>
        presentOtherServiceCard({
          service,
          networkLabel: props.networkLabel,
          historicalQuoteLabel: props.historicalQuoteLabel,
          absoluteEndpointBase: endpointBase,
        }),
      );

  const hasReadyFallback =
    readyCards.length === 0 &&
    (hiringUnavailable ||
      (props.hirePrep === "hire-prep-available" && !independent));

  const totalCount =
    readyCards.length +
    otherCards.length +
    (hasReadyFallback ? 1 : 0) +
    (historical ? 1 : 0);

  return (
    <section
      className="panel agent-services-panel"
      data-testid="agent-services"
    >
      <div className="agent-services-title-row">
        <h2>
          Services{totalCount > 0 ? ` (${totalCount})` : ""}
        </h2>
        <div
          className="agent-details-summary-pills"
          aria-label="Service summary"
          data-testid="agent-details-summary"
        >
          <span
            className="agent-summary-pill agent-summary-pill-ready"
            data-testid="summary-ready-count"
          >
            <span className="agent-summary-dot" aria-hidden="true" />
            Ready for hire ({props.readyCount})
          </span>
          <span
            className="agent-summary-pill agent-summary-pill-other"
            data-testid="summary-other-count"
          >
            <span className="agent-summary-dot" aria-hidden="true" />
            Other Services ({props.otherCount})
          </span>
        </div>
      </div>
      <p className="lede agent-services-lede" role="note">
        Preparing a hire does not pay for it. Ready services can be hired
        through AgentHire; other advertised services are listed for reference
        only.
      </p>

      <div
        className="service-rows"
        data-testid="service-panel-ready"
        role="list"
      >
        {readyCards.map((card) => (
          <div key={card.serviceId} role="listitem">
            <AgentServiceCard
              card={card}
              testId={`ready-service-${card.serviceId}`}
            />
          </div>
        ))}

        {hasReadyFallback ? (
          <article
            className="service-row"
            data-testid="ready-service-fallback"
            role="listitem"
          >
            <div className="service-row-main">
              <div className="service-card-icon" aria-hidden="true">
                —
              </div>
              <div className="service-row-body">
                <div className="service-row-title">
                  <h3>{props.serviceSummary}</h3>
                  <span className="tag discover-eligibility discover-eligibility-offline service-row-status">
                    {hiringUnavailable
                      ? HIRING_UNAVAILABLE_LABEL
                      : props.hirePrepLabel}
                  </span>
                </div>
                <p className="service-row-description">
                  {cleanServiceDescription(props.advertisedDescription)}
                </p>
                <p className="discreet-meta" role="note">
                  {hiringUnavailable
                    ? HIRING_UNAVAILABLE_DESCRIPTION
                    : props.hirePrepLabel}
                </p>
              </div>
            </div>
          </article>
        ) : null}

        {otherCards.map((card) => (
          <div key={card.serviceId} role="listitem">
            <AgentServiceCard
              card={card}
              testId="advertised-service-sample"
            />
          </div>
        ))}

        {readyCards.length === 0 &&
        otherCards.length === 0 &&
        !hasReadyFallback &&
        !independent ? (
          <div
            className="empty"
            role="status"
            data-testid="ready-services-empty"
          >
            No services on {props.displayName} can be hired through AgentHire
            yet.
          </div>
        ) : null}

        {independent && otherCards.length === 0 ? (
          <p
            className="discreet-meta"
            role="note"
            data-testid="other-services-empty"
          >
            Independent x402 services do not list additional advertised-only
            samples here.
          </p>
        ) : null}

        {historical ? (
          <article
            className="service-row"
            data-testid="historical-paid-evidence"
            role="listitem"
          >
            <div className="service-row-main">
              <div className="service-card-icon" aria-hidden="true">
                Hx
              </div>
              <div className="service-row-body">
                <div className="service-row-title">
                  <h3>{historical.label}</h3>
                  <span className="tag discover-eligibility service-row-status">
                    Historical
                  </span>
                </div>
                <p className="service-row-description">
                  Past payment history for this agent. It does not authorize a
                  new payment.
                </p>
              </div>
            </div>
          </article>
        ) : null}
      </div>

      {/* Keep legacy testids for tab-era empty states when other samples exist. */}
      {!independent && other.length === 0 && !historical ? (
        <span className="visually-hidden" data-testid="other-services-empty">
          No additional advertised service samples are listed for this agent.
        </span>
      ) : null}
      {props.capabilitySummary?.totalCapturedX402Resources != null &&
      other.length > 0 ? (
        <p
          className="mono discreet-meta"
          data-testid="advertised-resource-count"
        >
          {props.capabilitySummary.totalCapturedX402Resources} advertised
          resources — listed for reference, not available to hire.
        </p>
      ) : null}
    </section>
  );
}
