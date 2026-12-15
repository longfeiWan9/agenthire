import Link from "next/link";
import type { DiscoverAgentCardModel } from "../src/ui/discover-client.ts";

function initials(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\s]/g, " ").trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "A";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function AgentDiscoverCard(props: {
  readonly agent: DiscoverAgentCardModel;
}) {
  const { agent } = props;
  const href = `/discover/${encodeURIComponent(agent.identityKey)}`;
  const ready =
    agent.integrationKind === "adapter-integrated" ||
    agent.integrationKind === "independent-x402";
  const offlineDemo = agent.integrationKind === "jambo-offline-bridge";
  const independent = agent.catalogSourceKind === "independent-x402";
  const statusClass = ready
    ? "tag ok discover-eligibility"
    : offlineDemo
      ? "tag discover-eligibility discover-eligibility-offline"
      : "tag discover-eligibility";
  const eligibility = ready
    ? "ready-to-hire"
    : offlineDemo
      ? "hiring-unavailable"
      : "not-integrated";
  const networkTone =
    agent.registrationNetwork === "eip155:8453" ||
    agent.registrationNetwork.endsWith(":8453")
      ? "mainnet"
      : agent.registrationNetwork === "eip155:84532" ||
          agent.registrationNetwork.endsWith(":84532")
        ? "sepolia"
        : "other";
  const fee = agent.observedFee;

  return (
    <article
      className="agent-card discover-agent-card"
      data-testid="day9-provider"
      data-provider-key={agent.providerKey}
      data-integrated={String(agent.adapterImplemented)}
      data-integration-kind={agent.integrationKind}
      data-catalog-source={agent.catalogSourceKind}
      data-hire-prep={agent.hirePrep}
      data-eligibility={eligibility}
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
              <div className="discover-card-badges">
                {ready ? (
                  <span
                    className={statusClass}
                    data-testid="discover-eligibility"
                    title="Services currently supported for hiring through AgentHire."
                  >
                    Ready to hire
                  </span>
                ) : null}
                {offlineDemo ? (
                  <span
                    className={statusClass}
                    data-testid="discover-eligibility"
                    title="This agent cannot currently be hired through AgentHire."
                  >
                    Hiring unavailable
                  </span>
                ) : null}
                <span
                  className="tag discover-network-badge"
                  data-network={networkTone}
                  data-testid="discover-network-badge"
                >
                  {agent.networkLabel}
                </span>
                {independent ? (
                  <span
                    className="tag"
                    data-testid="discover-source-badge"
                    title="Independent x402 service — not an ERC-8004 registration"
                  >
                    Independent x402
                  </span>
                ) : null}
                {!ready && !offlineDemo ? (
                  <span
                    className={statusClass}
                    data-testid="discover-eligibility"
                    title="Hiring through AgentHire is not yet supported."
                  >
                    Not integrated
                  </span>
                ) : null}
              </div>
            </div>
          </div>
          <p
            className="discover-card-description"
            data-testid="discover-card-description"
          >
            {agent.shortDescription}
          </p>
        </div>
      </header>

      <div
        className="discover-api-fee-row"
        data-testid="discover-observed-fee"
        data-fee-label={fee?.label ?? "none"}
      >
        <div className="discover-api-cell">
          <span className="discover-api-fee-label">Services</span>
          <p className="discover-service-summary">{agent.servicesLabel}</p>
        </div>
        <div className="discover-fee-cell">
          <span className="discover-api-fee-label">
            {fee?.feeLabel ?? "Fee"}
          </span>
          {fee && fee.label !== "unavailable" ? (
            <strong title={fee.provenanceLabel}>{fee.amountHuman}</strong>
          ) : (
            <span className="discreet-meta">Not available</span>
          )}
        </div>
      </div>

      <div className="meta-tags" aria-label="Agent labels">
        <span className="tag">{agent.categoryLabel}</span>
        {agent.x402Advertised ? (
          <span className="tag">x402 declared</span>
        ) : null}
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
