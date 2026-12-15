import { AgentStatusBadges } from "./AgentStatusBadges.tsx";
import type { AgentStatusBadgeModel } from "./AgentStatusBadges.tsx";

function initials(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\s]/g, " ").trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "A";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function AgentDetailsHeader(props: {
  readonly displayName: string;
  readonly description: string;
  readonly agent: AgentStatusBadgeModel;
  readonly readyCount: number;
  readonly otherCount: number;
}) {
  const { displayName, description, agent, readyCount, otherCount } = props;

  return (
    <header className="agent-details-header" data-testid="agent-details-header">
      <div className="agent-details-header-main">
        <div className="agent-details-icon" aria-hidden="true">
          {initials(displayName)}
        </div>
        <div className="agent-details-header-copy">
          <h1>{displayName}</h1>
          <p className="lede">{description}</p>
          <AgentStatusBadges
            agent={agent}
            includeCategory
            includeX402Declared
            className="facts-row discover-card-badges"
            aria-label="Agent facts"
          />
        </div>
      </div>
      <div
        className="agent-details-summary-pills"
        aria-label="Service summary"
        data-testid="agent-details-summary"
      >
        <span
          className="agent-summary-pill agent-summary-pill-ready"
          data-testid="summary-ready-count"
        >
          <span className="agent-summary-dot" aria-hidden="true" />
          Ready for hire ({readyCount})
        </span>
        <span
          className="agent-summary-pill agent-summary-pill-other"
          data-testid="summary-other-count"
        >
          <span className="agent-summary-dot" aria-hidden="true" />
          Other Services ({otherCount})
        </span>
      </div>
    </header>
  );
}
