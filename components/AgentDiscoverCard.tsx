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
  const networkTone =
    agent.registrationNetwork === "eip155:8453" ||
    agent.registrationNetwork.endsWith(":8453")
      ? "mainnet"
      : agent.registrationNetwork === "eip155:84532" ||
          agent.registrationNetwork.endsWith(":84532")
        ? "sepolia"
        : "other";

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
              <span
                className="tag discover-network-badge"
                data-network={networkTone}
                data-testid="discover-network-badge"
              >
                {agent.networkLabel}
              </span>
            </div>
          </div>
        </div>
      </header>

      <div
        className="discover-api-fee-row"
        data-testid="discover-observed-fee"
        data-fee-label={agent.observedFee?.label ?? "none"}
      >
        <div className="discover-api-cell">
          <span className="discover-api-fee-label">API</span>
          <p className="discover-service-summary">{agent.serviceSummary}</p>
        </div>
        <div className="discover-fee-cell">
          <span className="discover-api-fee-label">
            {agent.observedFee
              ? "Previously observed fee"
              : "Fee"}
          </span>
          {agent.observedFee ? (
            <strong>{agent.observedFee.amountHuman}</strong>
          ) : (
            <span className="discreet-meta">Not evidenced in catalog</span>
          )}
        </div>
      </div>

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
