import Link from "next/link";
import { notFound } from "next/navigation";
import { AgentServiceTabs } from "../../../components/AgentServiceTabs.tsx";
import { getAdvertisedCapabilitySummaryForIdentity } from "../../../src/ui/advertised-capabilities.ts";
import {
  getDiscoverAgentByIdentityKey,
  isSafeDiscoverIdentityKey,
  loadDay9ExplorerCatalog,
} from "../../../src/ui/day9-explorer.ts";

export const dynamic = "force-dynamic";

type Params = Promise<{ identityKey: string }>;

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
  const historicalQuote = entry?.historicalQuote;
  const capabilitySummary = getAdvertisedCapabilitySummaryForIdentity(
    identityKey,
  );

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
          <h2>Hiring notes</h2>
          {agent.hirePrep === "hire-prep-available" ? (
            <p title="Services currently supported for hiring through AgentHire.">
              Services currently supported for hiring through AgentHire. Use{" "}
              <strong>Prepare a hire</strong> on a Ready service to keep agent
              and service context. Prepared drafts are unpaid quotations — not
              completed payments and not a guarantee of success.
            </p>
          ) : null}
          {agent.hirePrep === "historical-and-hire-prep" ? (
            <p>
              Offline demo path only — not part of ordinary live hire-ready
              inventory. Historical verified settlement can be inspected, and
              unauthorized fresh-hire preparation remains available. Historical
              proof is not reusable authorization for a new hire.
            </p>
          ) : null}
          {agent.hirePrep === "advertised-only" ? (
            <p>
              Hiring through AgentHire is not yet supported. This agent remains
              browsable from ERC-8004 registry discovery; missing integration
              does not mean the agent is inactive or that x402 is unsupported
              elsewhere.
            </p>
          ) : null}
        </aside>
      </div>

      <AgentServiceTabs
        identityKey={agent.identityKey}
        displayName={agent.displayName}
        hirePrep={agent.hirePrep}
        serviceSummary={agent.serviceSummary}
        advertisedDescription={agent.advertisedDescription}
        hirePrepLabel={agent.hirePrepLabel}
        historicalQuoteLabel={
          historicalQuote
            ? `${historicalQuote.amountHuman} (${historicalQuote.label})`
            : null
        }
        capabilitySummary={capabilitySummary}
      />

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
          <dt>Catalog snapshot</dt>
          <dd className="mono">{catalog.snapshotAsOf}</dd>
        </dl>
      </details>

      <p style={{ marginTop: "1rem" }}>
        <Link href="/">← Back to Discover Agents</Link>
      </p>
    </>
  );
}
