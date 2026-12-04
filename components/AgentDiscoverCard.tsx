import Link from "next/link";
import type {
  Day9ExplorerPresentation,
  Day9UserFacingStatus,
} from "../src/ui/day9-explorer.ts";

function initials(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\s]/g, " ").trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "A";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function AgentDiscoverCard(props: {
  readonly agent: Day9ExplorerPresentation & Day9UserFacingStatus;
}) {
  const { agent } = props;
  const href = `/discover/${encodeURIComponent(agent.identityKey)}`;
  const statusClass =
    agent.hirePrep === "advertised-only" ? "tag" : "tag ok";

  return (
    <article
      className="agent-card discover-agent-card"
      data-testid="day9-provider"
      data-provider-key={agent.providerKey}
      data-integrated={String(agent.adapterImplemented)}
      data-integration-kind={agent.integrationKind}
      data-hire-prep={agent.hirePrep}
    >
      <header className="discover-card-header">
        <div className="agent-avatar" aria-hidden="true">
          {initials(agent.displayName)}
        </div>
        <div className="discover-card-main">
          <div className="discover-card-title-row">
            <div>
              <h3>
                <Link href={href}>{agent.displayName}</Link>
              </h3>
              <p className="discover-service-summary">{agent.serviceSummary}</p>
              <p className="agent-card-origin">{agent.networkLabel}</p>
            </div>
          </div>
        </div>
      </header>

      {agent.observedFee ? (
        <div
          className="discover-observed-fee"
          data-testid="discover-observed-fee"
          data-fee-label={agent.observedFee.label}
        >
          <span className="discover-observed-fee-label">
            Previously observed fee
          </span>
          <strong>{agent.observedFee.amountHuman}</strong>
        </div>
      ) : (
        <div className="discover-observed-fee discover-observed-fee-empty">
          <span className="discover-observed-fee-label">Fee</span>
          <span className="discreet-meta">Not evidenced in catalog</span>
        </div>
      )}

      <div className="meta-tags" aria-label="Agent labels">
        <span className="tag">{agent.categoryLabel}</span>
        <span className={statusClass}>{agent.hirePrepLabel}</span>
      </div>

      <Link
        className="btn-primary discover-view-agent"
        href={href}
        data-testid="discover-view-details"
      >
        View Agent
      </Link>
    </article>
  );
}
