"use client";

import { useState } from "react";
import { cleanServiceDescription } from "../src/ui/product-copy.ts";
import type { AdvertisedCapabilityAgentSummary } from "../src/ui/advertised-capabilities.ts";
import {
  HIRING_UNAVAILABLE_DESCRIPTION,
  HIRING_UNAVAILABLE_LABEL,
} from "../src/ui/service-payment-availability.ts";
import {
  AGENT402_ENDPOINT_BASE,
  presentIndependentX402ServiceCard,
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
};

type TabId = "ready" | "other";

/**
 * Discover agent detail — Ready for Hire vs Other services.
 * Ready classification comes from adapter-backed hire-prep services only.
 */
export function AgentServiceTabs(props: AgentServiceTabsProps) {
  const [tab, setTab] = useState<TabId>("ready");
  const ready = props.capabilitySummary?.hirePrepServices ?? [];
  const other = props.capabilitySummary?.advertisedSamples ?? [];
  const historical = props.capabilitySummary?.historicalPaidExecution ?? null;
  const hiringUnavailable = props.hirePrep === "historical-and-hire-prep";
  const independent = isIndependentX402IdentityKey(props.identityKey)
    ? getIndependentX402ServiceByIdentityKey(props.identityKey)
    : null;
  const hasReadyFallback =
    (ready.length === 0 &&
      props.hirePrep === "hire-prep-available" &&
      !independent) ||
    hiringUnavailable;

  const endpointBase =
    props.identityKey.includes("/94639") &&
    props.identityKey.startsWith("eip155:8453/")
      ? AGENT402_ENDPOINT_BASE
      : null;

  return (
    <section
      className="panel agent-service-tabs"
      style={{ marginTop: "1rem" }}
      data-testid="agent-services"
    >
      <h2>Services</h2>
      <p className="lede" role="note">
        Preparing a hire does not pay for it. Ready services can be hired
        through AgentHire; other advertised services are listed for reference
        only.
      </p>

      <div
        className="service-tablist"
        role="tablist"
        aria-label="Service groups"
      >
        <button
          type="button"
          role="tab"
          id="tab-ready"
          aria-selected={tab === "ready"}
          aria-controls="panel-ready"
          className={tab === "ready" ? "service-tab active" : "service-tab"}
          onClick={() => setTab("ready")}
          data-testid="service-tab-ready"
        >
          Ready for Hire
        </button>
        <button
          type="button"
          role="tab"
          id="tab-other"
          aria-selected={tab === "other"}
          aria-controls="panel-other"
          className={tab === "other" ? "service-tab active" : "service-tab"}
          onClick={() => setTab("other")}
          data-testid="service-tab-other"
        >
          Other services
        </button>
      </div>

      {tab === "ready" ? (
        <div
          role="tabpanel"
          id="panel-ready"
          aria-labelledby="tab-ready"
          data-testid="service-panel-ready"
        >
          {independent ? (
            <AgentServiceCard
              card={presentIndependentX402ServiceCard(independent)}
              testId={`ready-service-${independent.serviceId}`}
            />
          ) : null}
          {ready.length > 0 && !hiringUnavailable ? (
            ready.map((service) => (
              <AgentServiceCard
                key={service.id}
                card={presentReadyServiceCard({
                  identityKey: props.identityKey,
                  service,
                  networkLabel: props.networkLabel,
                  historicalQuoteLabel: props.historicalQuoteLabel,
                  absoluteEndpointBase: endpointBase,
                })}
              />
            ))
          ) : hasReadyFallback ? (
            <article className="service-card" data-testid="ready-service-fallback">
              <div className="service-card-header">
                <h3>{props.serviceSummary}</h3>
              </div>
              <p>{props.advertisedDescription}</p>
              <p role="note">
                {hiringUnavailable
                  ? `${HIRING_UNAVAILABLE_LABEL}. ${HIRING_UNAVAILABLE_DESCRIPTION}`
                  : props.hirePrepLabel}
              </p>
            </article>
          ) : !independent ? (
            <div
              className="empty"
              role="status"
              data-testid="ready-services-empty"
            >
              No services on {props.displayName} can be hired through AgentHire
              yet. Browse Other services to see what the agent advertises.
            </div>
          ) : null}
        </div>
      ) : (
        <div
          role="tabpanel"
          id="panel-other"
          aria-labelledby="tab-other"
          data-testid="service-panel-other"
        >
          {independent ? (
            <div className="empty" role="status" data-testid="other-services-empty">
              Independent x402 services do not list additional advertised-only
              samples here.
            </div>
          ) : other.length > 0 ? (
            <>
              {props.capabilitySummary?.totalCapturedX402Resources != null ? (
                <p
                  className="mono discreet-meta"
                  data-testid="advertised-resource-count"
                >
                  {props.capabilitySummary.totalCapturedX402Resources} advertised
                  resources — listed for reference, not available to hire.
                </p>
              ) : null}
              {other.map((service) => (
                <article
                  key={service.id}
                  className="service-card"
                  data-service-status={service.status}
                  data-testid="advertised-service-sample"
                >
                  <h3>{service.name}</h3>
                  <p>{cleanServiceDescription(service.description)}</p>
                  <dl className="service-meta">
                    <div>
                      <dt>Availability</dt>
                      <dd>Advertised only</dd>
                    </div>
                    <div>
                      <dt>Hire preparation</dt>
                      <dd>Not available through AgentHire</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </>
          ) : (
            <div
              className="empty"
              role="status"
              data-testid="other-services-empty"
            >
              No additional advertised service samples are listed for this
              agent.
            </div>
          )}

          {historical ? (
            <article
              className="service-card"
              data-testid="historical-paid-evidence"
            >
              <h3>{historical.label}</h3>
              <p>
                Past payment history for this agent. It does not authorize a new
                payment.
              </p>
            </article>
          ) : null}
        </div>
      )}
    </section>
  );
}
