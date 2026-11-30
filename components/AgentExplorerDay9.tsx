import {
  DAY9_EXPLORER_MODE,
  DAY9_EXPLORER_SOURCE,
  listDay9ExplorerProviders,
  type Day9ExplorerPresentation,
} from "../src/ui/day9-explorer.ts";

function ProviderRow(props: { readonly provider: Day9ExplorerPresentation }) {
  const p = props.provider;
  return (
    <article
      className="day9-provider-card"
      data-testid="day9-provider"
      data-provider-key={p.providerKey}
      data-integrated={String(p.adapterImplemented)}
    >
      <header>
        <h3>{p.displayName}</h3>
        <p className="mono">
          {p.providerKey} · agentId={p.agentId}
        </p>
      </header>
      <p>{p.advertisedDescription}</p>
      <dl className="day9-provider-meta">
        <div>
          <dt>Network</dt>
          <dd>{p.networkLabel}</dd>
        </div>
        <div>
          <dt>Category</dt>
          <dd>{p.serviceCategory}</dd>
        </div>
        <div>
          <dt>Integration</dt>
          <dd>{p.integrationLabel}</dd>
        </div>
        <div>
          <dt>Proof</dt>
          <dd>{p.executionProofLevel}</dd>
        </div>
        <div>
          <dt>Operation</dt>
          <dd>{p.selectedOperationLabel}</dd>
        </div>
        <div>
          <dt>paymentReady</dt>
          <dd>{String(p.paymentReady)}</dd>
        </div>
      </dl>
      {p.historicalVerifiedHire ? (
        <p className="mono" role="note">
          Historical verified hire on record — not reusable authorization for a
          new hire.
        </p>
      ) : null}
      {!p.adapterImplemented ? (
        <p className="mono unintegrated-badge" role="status">
          Unintegrated — visible in catalog; hire prep not adapter-backed.
        </p>
      ) : null}
    </article>
  );
}

/**
 * Agent Explorer backed by tracked Day 9 catalog (8 providers, both networks).
 * Does not read gitignored docs/marketplace/evidence.
 */
export function AgentExplorerDay9() {
  const explorer = listDay9ExplorerProviders({ includeUnintegrated: true });

  return (
    <section
      className="panel day9-explorer"
      aria-labelledby="day9-explorer-heading"
      data-testid="day9-agent-explorer"
      data-source={explorer.source}
      data-mode={explorer.mode}
    >
      <h2 id="day9-explorer-heading">Day 9 Agent Explorer</h2>
      <p className="lede">
        Tracked catalog of {explorer.counts.total} providers (
        {explorer.counts.baseMainnet} Base Mainnet ·{" "}
        {explorer.counts.baseSepolia} Base Sepolia). Unintegrated providers stay
        visible. Source:{" "}
        <span className="mono">{DAY9_EXPLORER_SOURCE}</span>.
      </p>
      <p className="mono filter-note" role="note">
        {DAY9_EXPLORER_MODE} · paymentReady=false · liveGateOpen=false · Option
        B inactive · {explorer.counts.unintegrated} unintegrated /{" "}
        {explorer.counts.integrated} adapter-integrated
      </p>
      <div className="day9-provider-list">
        {explorer.providers.map((p) => (
          <ProviderRow key={p.providerKey} provider={p} />
        ))}
      </div>
    </section>
  );
}
