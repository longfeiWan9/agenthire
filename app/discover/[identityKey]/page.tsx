import Link from "next/link";
import { notFound } from "next/navigation";
import { AgentDetailsHeader } from "../../../components/AgentDetailsHeader.tsx";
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

  const hiringUnavailable = agent.hirePrep === "historical-and-hire-prep";
  const readyCount = independent
    ? 1
    : hiringUnavailable
      ? 0
      : (capabilitySummary?.hirePrepServices.length ??
        (agent.hirePrep === "hire-prep-available" ? 1 : 0));
  const otherCount = independent
    ? 0
    : (capabilitySummary?.advertisedSamples.length ?? 0);

  return (
    <>
      <AgentDetailsHeader
        displayName={agent.displayName}
        description={agent.advertisedDescription}
        agent={agent}
      />

      <div className="detail-grid agent-details-grid">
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
          readyCount={readyCount}
          otherCount={otherCount}
        />

        {identity ? <AgentIdentityPanel identity={identity} /> : null}
      </div>

      <p className="agent-details-back">
        <Link href="/">← Back to Discover Agents</Link>
      </p>
    </>
  );
}
