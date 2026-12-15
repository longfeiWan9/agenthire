/**
 * Shared agent status / network / source badges used by Discover cards and
 * Agent Details so both surfaces stay on the same tag color theme.
 */

export type AgentStatusBadgeModel = {
  readonly categoryLabel: string;
  readonly networkLabel: string;
  readonly registrationNetwork: string;
  readonly hirePrepLabel: string;
  readonly integrationKind:
    | "adapter-integrated"
    | "jambo-offline-bridge"
    | "unintegrated"
    | "independent-x402";
  readonly catalogSourceKind: "erc-8004" | "independent-x402";
  readonly x402Advertised?: boolean;
};

function networkTone(registrationNetwork: string): "mainnet" | "sepolia" | "other" {
  if (
    registrationNetwork === "eip155:8453" ||
    registrationNetwork.endsWith(":8453")
  ) {
    return "mainnet";
  }
  if (
    registrationNetwork === "eip155:84532" ||
    registrationNetwork.endsWith(":84532")
  ) {
    return "sepolia";
  }
  return "other";
}

export function AgentStatusBadges(props: {
  readonly agent: AgentStatusBadgeModel;
  /** When true, also render category (+ optional x402 declared) like Discover cards. */
  readonly includeCategory?: boolean;
  readonly includeX402Declared?: boolean;
  readonly className?: string;
  readonly "aria-label"?: string;
}) {
  const { agent } = props;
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
  const tone = networkTone(agent.registrationNetwork);
  const includeCategory = props.includeCategory === true;
  const includeX402Declared = props.includeX402Declared === true;

  return (
    <div
      className={props.className ?? "discover-card-badges"}
      aria-label={props["aria-label"] ?? "Agent tags"}
      data-testid="agent-status-badges"
    >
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
      {!ready && !offlineDemo ? (
        <span
          className={statusClass}
          data-testid="discover-eligibility"
          title="Hiring through AgentHire is not yet supported."
        >
          Not integrated
        </span>
      ) : null}
      <span
        className="tag discover-network-badge"
        data-network={tone}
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
      {includeCategory ? (
        <span className="tag" data-testid="detail-category-tag">
          {agent.categoryLabel}
        </span>
      ) : null}
      {includeX402Declared && agent.x402Advertised ? (
        <span className="tag" data-testid="detail-x402-declared-tag">
          x402 declared
        </span>
      ) : null}
    </div>
  );
}
