"use client";

import Link from "next/link";
import { useState } from "react";
import type { AdvertisedCapabilityAgentSummary } from "../src/ui/advertised-capabilities.ts";

function prepareHireHref(identityKey: string, serviceId: string): string {
  const params = new URLSearchParams();
  params.set("agent", identityKey);
  params.set("service", serviceId);
  return `/hire?${params.toString()}`;
}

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
  const hasReadyFallback =
    ready.length === 0 &&
    (props.hirePrep === "hire-prep-available" ||
      props.hirePrep === "historical-and-hire-prep");

  return (
    <section
      className="panel agent-service-tabs"
      style={{ marginTop: "1rem" }}
      data-testid="agent-services"
    >
      <h2>Services</h2>
      <p className="lede" role="note">
        Hire preparation is not paid execution. Ready services use a validated
        adapter; advertised samples alone are not hireable here.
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
          {ready.length > 0 ? (
            ready.map((service) => (
              <article
                key={service.id}
                className="service-card"
                data-service-status={service.status}
                data-testid={`ready-service-${service.id}`}
              >
                <div className="service-card-header">
                  <h3>{service.name}</h3>
                  <Link
                    className="btn-primary"
                    href={prepareHireHref(props.identityKey, service.id)}
                    data-testid={`prepare-hire-${service.id}`}
                  >
                    Prepare a hire
                  </Link>
                </div>
                <p>{service.description}</p>
                <dl className="service-meta">
                  <div>
                    <dt>Availability</dt>
                    <dd>Hire preparation available</dd>
                  </div>
                  <div>
                    <dt>Paid execution</dt>
                    <dd>Not authorized from this page</dd>
                  </div>
                  <div>
                    <dt>Quote evidence</dt>
                    <dd>{props.historicalQuoteLabel ?? "None recorded"}</dd>
                  </div>
                </dl>
                {service.status === "historical-and-hire-prep" ? (
                  <p>
                    <Link
                      className="btn secondary"
                      href={prepareHireHref(
                        props.identityKey,
                        "jambo-historical",
                      )}
                      data-testid="prepare-hire-jambo-historical"
                    >
                      Inspect historical result
                    </Link>
                  </p>
                ) : null}
              </article>
            ))
          ) : hasReadyFallback ? (
            <article className="service-card" data-testid="ready-service-fallback">
              <div className="service-card-header">
                <h3>{props.serviceSummary}</h3>
              </div>
              <p>{props.advertisedDescription}</p>
              <p role="note">{props.hirePrepLabel}</p>
            </article>
          ) : (
            <div
              className="empty"
              role="status"
              data-testid="ready-services-empty"
            >
              No services on {props.displayName} are ready for hire preparation
              in this demo. Browse Other services for advertised evidence.
            </div>
          )}
        </div>
      ) : (
        <div
          role="tabpanel"
          id="panel-other"
          aria-labelledby="tab-other"
          data-testid="service-panel-other"
        >
          {other.length > 0 ? (
            <>
              {props.capabilitySummary?.totalCapturedX402Resources != null ? (
                <p
                  className="mono discreet-meta"
                  data-testid="advertised-resource-count"
                >
                  Offline evidence total:{" "}
                  {props.capabilitySummary.totalCapturedX402Resources} captured
                  resources — not verified executable services.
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
                  <p>{service.description}</p>
                  <dl className="service-meta">
                    <div>
                      <dt>Availability</dt>
                      <dd>Advertised only</dd>
                    </div>
                    <div>
                      <dt>Hire preparation</dt>
                      <dd>Not integrated</dd>
                    </div>
                    <div>
                      <dt>Endpoint (evidence)</dt>
                      <dd className="mono">
                        {service.method} {service.path}
                      </dd>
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
                Historical paid-execution evidence only. It does not authorize a
                new payment or mark a service Ready for Hire by itself.
              </p>
            </article>
          ) : null}
        </div>
      )}
    </section>
  );
}
