import Link from "next/link";
import { notFound } from "next/navigation";
import { AgentIdentityPanel } from "../../../components/AgentIdentityPanel.tsx";
import { AgentServiceTabs } from "../../../components/AgentServiceTabs.tsx";
import { getAdvertisedCapabilitySummaryForIdentity } from "../../../src/ui/advertised-capabilities.ts";
import { resolveAgentIdentityView } from "../../../src/ui/agent-identity.ts";
import {
  getDiscoverAgentByIdentityKey,
  isSafeDiscoverIdentityKey,
  loadDay9ExplorerCatalog,
} from "../../../src/ui/day9-explorer.ts";
import {
  getIndependentX402ServiceByIdentityKey,
  isIndependentX402IdentityKey,
} from "../../../src/marketplace/independent-x402-catalog.ts";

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
  const independent = isIndependentX402IdentityKey(identityKey)
    ? getIndependentX402ServiceByIdentityKey(identityKey)
    : null;
  const historicalQuote = entry?.historicalQuote;
  const historicalQuoteLabel = independent
    ? `${independent.observedFee.amountHuman} (${independent.observedFee.label})`
    : historicalQuote
      ? `${historicalQuote.amountHuman} (${historicalQuote.label})`
      : null;
  const capabilitySummary = independent
    ? null
    : getAdvertisedCapabilitySummaryForIdentity(identityKey);
  const identity = resolveAgentIdentityView({
    identityKey,
    agent,
  });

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
          {agent.catalogSourceKind === "independent-x402" ? (
            <span className="chip" data-testid="detail-source-chip">
              Independent x402 service
            </span>
          ) : null}
        </div>
      </section>

      <div className="detail-grid">
        <section className="panel">
          <h2>Overview</h2>
          <dl>
            <dt>{independent ? "Provider" : "Agent"}</dt>
            <dd>{agent.displayName}</dd>
            <dt>Category</dt>
            <dd>{agent.categoryLabel}</dd>
            {independent ? (
              <>
                <dt>Source</dt>
                <dd>Independent x402 service</dd>
                <dt>Payment network</dt>
                <dd>{agent.networkLabel}</dd>
                <dt>Primary service</dt>
                <dd>{agent.serviceSummary}</dd>
              </>
            ) : (
              <>
                <dt>Agent ID</dt>
                <dd>#{agent.agentId}</dd>
                <dt>Registration network</dt>
                <dd>{agent.networkLabel}</dd>
                <dt>Primary service</dt>
                <dd>{agent.serviceSummary}</dd>
              </>
            )}
          </dl>
          <p className="mono" role="note">
            {independent
              ? "Payment network is enforced at authorization and execution — browsing does not auto-switch your wallet."
              : "Registration network is not the payment network and does not imply settlement readiness."}
          </p>
        </section>

        {identity ? <AgentIdentityPanel identity={identity} /> : null}
      </div>

      <AgentServiceTabs
        identityKey={agent.identityKey}
        displayName={agent.displayName}
        hirePrep={agent.hirePrep}
        serviceSummary={agent.serviceSummary}
        advertisedDescription={agent.advertisedDescription}
        hirePrepLabel={agent.hirePrepLabel}
        historicalQuoteLabel={historicalQuoteLabel}
        networkLabel={agent.networkLabel}
        capabilitySummary={capabilitySummary}
      />

      <p style={{ marginTop: "1rem" }}>
        <Link href="/">← Back to Discover Agents</Link>
      </p>
    </>
  );
}
