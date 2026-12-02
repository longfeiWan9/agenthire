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
    agent.hirePrep === "advertised-only"
      ? "tag"
      : agent.hirePrep === "historical-and-hire-prep"
        ? "tag"
        : "tag ok";

  return (
    <article
      className="agent-card discover-agent-card"
      data-testid="day9-provider"
      data-provider-key={agent.providerKey}
      data-integrated={String(agent.adapterImplemented)}
      data-integration-kind={agent.integrationKind}
      data-hire-prep={agent.hirePrep}
    >
      <header className="agent-card-header discover-card-header">
        <div className="agent-avatar" aria-hidden="true">
          {initials(agent.displayName)}
        </div>
        <div className="discover-card-main">
          <div className="discover-card-title-row">
            <div>
              <h3>
                <Link href={href}>{agent.displayName}</Link>
              </h3>
              <p className="agent-card-origin">{agent.advertisedDescription}</p>
            </div>
            <Link
              className="btn secondary discover-view-details"
              href={href}
              data-testid="discover-view-details"
            >
              View details
            </Link>
          </div>
        </div>
      </header>

      <div className="meta-tags" aria-label="Agent labels">
        <span className="tag">{agent.categoryLabel}</span>
        <span className="tag">{agent.networkLabel}</span>
        <span className={statusClass}>{agent.hirePrepLabel}</span>
      </div>

      <p className="discover-service-summary">
        Service: {agent.serviceSummary}
      </p>
    </article>
  );
}
