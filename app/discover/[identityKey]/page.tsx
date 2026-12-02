import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getDiscoverAgentByIdentityKey,
  isSafeDiscoverIdentityKey,
  loadDay9ExplorerCatalog,
} from "../../../src/ui/day9-explorer.ts";

export const dynamic = "force-dynamic";

type Params = Promise<{ identityKey: string }>;

function hireActionHref(providerKey: string): string | null {
  const key = providerKey.toLowerCase();
  if (key.includes("agent402")) {
    return "/hire?example=json-validation";
  }
  if (key.includes("pga")) {
    return "/hire?example=wallet-facts";
  }
  if (key.includes("jambo")) {
    return "/hire?example=protocol-demo";
  }
  return null;
}

export default async function DiscoverAgentDetailPage({
  params,
}: {
  readonly params: Params;
}) {
  const { identityKey: raw } = await params;
  const identityKey = decodeURIComponent(raw);
  if (!isSafeDiscoverIdentityKey(identityKey)) {
    notFound();
  }
  const agent = getDiscoverAgentByIdentityKey(identityKey);
  if (agent == null) {
    notFound();
  }

  const catalog = loadDay9ExplorerCatalog();
  const entry = catalog.providers.find((p) => p.identityKey === identityKey);
  const hireHref = hireActionHref(agent.providerKey);
  const historicalQuote = entry?.historicalQuote;
  const capabilities = entry?.canonicalCapabilityIds ?? [];
  const advertisedMeta = entry?.rawCapabilityMetadata ?? [];

  return (
    <>
      <section className="hero">
        <p className="hero-brand">AgentHire</p>
        <h1>{agent.displayName}</h1>
        <p className="lede">{agent.advertisedDescription}</p>
        <div className="facts-row" aria-label="Agent facts">
          <span className="chip">{agent.categoryLabel}</span>
          <span className="chip">{agent.networkLabel}</span>
          <span className="chip">{agent.hirePrepLabel}</span>
        </div>
      </section>

      <div className="detail-grid">
        <section className="panel">
          <h2>Overview</h2>
          <dl>
            <dt>Agent</dt>
            <dd>{agent.displayName}</dd>
            <dt>Category</dt>
            <dd>{agent.categoryLabel}</dd>
            <dt>Registration network</dt>
            <dd>{agent.networkLabel}</dd>
            <dt>Primary service</dt>
            <dd>{agent.serviceSummary}</dd>
          </dl>
          <p className="mono" role="note">
            Registration network is not the payment network and does not imply
            settlement readiness.
          </p>
        </section>

        <aside className="panel">
          <h2>Hire preparation</h2>
          {agent.hirePrep === "hire-prep-available" ? (
            <>
              <p>
                Offline hire preparation is available for this agent&apos;s
                integrated service. Prepared drafts are unpaid quotations for
                review — not completed payments.
              </p>
              {hireHref ? (
                <p>
                  <Link className="btn-primary" href={hireHref}>
                    Prepare a hire
                  </Link>
                </p>
              ) : null}
            </>
          ) : null}
          {agent.hirePrep === "historical-and-hire-prep" ? (
            <>
              <p>
                Historical verified settlement can be inspected, and unauthorized
                fresh-hire preparation is available. Historical proof is not
                reusable authorization for a new hire.
              </p>
              <p>
                <Link className="btn-primary" href="/hire?example=jambo-historical">
                  Inspect historical result
                </Link>
              </p>
              <p>
                <Link className="btn secondary" href="/hire?example=protocol-demo">
                  Prepare fresh hire (unauthorized)
                </Link>
              </p>
            </>
          ) : null}
          {agent.hirePrep === "advertised-only" ? (
            <p>
              This agent is visible from discovery evidence but has no
              hire-preparation adapter in this demo. There is no unrestricted
              Hire action here.
            </p>
          ) : null}
        </aside>
      </div>

      <section className="panel" style={{ marginTop: "1rem" }}>
        <h2>Services</h2>
        <article className="service-card">
          <h3>{agent.serviceSummary}</h3>
          <p>{agent.advertisedDescription}</p>
          <dl className="service-meta">
            <div>
              <dt>Status</dt>
              <dd>{agent.hirePrepLabel}</dd>
            </div>
            <div>
              <dt>Historical quote</dt>
              <dd>
                {historicalQuote
                  ? `${historicalQuote.amountHuman} (${historicalQuote.label})`
                  : "None recorded"}
              </dd>
            </div>
            <div>
              <dt>Capability ids</dt>
              <dd className="mono">
                {capabilities.length > 0 ? capabilities.join(", ") : "Advertised metadata only"}
              </dd>
            </div>
          </dl>
          {advertisedMeta.length > 0 ? (
            <p className="mono">Advertised tags: {advertisedMeta.join(", ")}</p>
          ) : null}
        </article>
      </section>

      <details className="panel tech-details" style={{ marginTop: "1rem" }}>
        <summary>Technical details</summary>
        <dl>
          <dt>Identity key</dt>
          <dd className="mono">{agent.identityKey}</dd>
          <dt>Provider key</dt>
          <dd className="mono">{agent.providerKey}</dd>
          <dt>Agent id</dt>
          <dd className="mono">{agent.agentId}</dd>
          <dt>Registration network id</dt>
          <dd className="mono">{agent.registrationNetwork}</dd>
          <dt>Integration</dt>
          <dd>{agent.integrationLabel}</dd>
          <dt>Execution proof level</dt>
          <dd className="mono">{agent.executionProofLevel}</dd>
        </dl>
      </details>

      <p style={{ marginTop: "1rem" }}>
        <Link href="/">← Back to Discover Agents</Link>
      </p>
    </>
  );
}
