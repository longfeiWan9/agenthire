"use client";

import { useState } from "react";
import type { AgentIdentityView } from "../src/ui/agent-identity.ts";

export function AgentIdentityPanel(props: {
  readonly identity: AgentIdentityView;
}) {
  const { identity } = props;
  const [copied, setCopied] = useState(false);

  async function copyRegistry(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  if (identity.kind === "independent-x402") {
    return (
      <aside
        className="panel agent-identity-panel"
        data-testid="agent-identity"
        data-identity-kind="independent-x402"
      >
        <h2>{identity.heading}</h2>
        <p className="tag ok" data-testid="independent-x402-badge">
          {identity.sourceLabel}
        </p>
        <dl>
          <dt>Provider</dt>
          <dd>{identity.providerName}</dd>
          <dt>Service identity</dt>
          <dd className="mono">{identity.serviceIdentity}</dd>
          <dt>Discovery source</dt>
          <dd>{identity.discoverySource}</dd>
          <dt>Payment network</dt>
          <dd>{identity.paymentNetwork}</dd>
          <dt>Payment protocol</dt>
          <dd>{identity.paymentProtocol}</dd>
          <dt>Supported operation</dt>
          <dd className="mono">{identity.supportedOperation}</dd>
        </dl>
        {identity.links.length > 0 ? (
          <ul className="agent-identity-links" data-testid="agent-identity-links">
            {identity.links.map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  target="_blank"
                  rel="noreferrer noopener"
                  data-link-kind={link.kind}
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="discreet-meta" role="note">
          {identity.endorsementNote}
        </p>
      </aside>
    );
  }

  return (
    <aside
      className="panel agent-identity-panel"
      data-testid="agent-identity"
      data-identity-kind="erc-8004"
    >
      <h2>{identity.heading}</h2>
      <dl>
        <dt>Agent ID</dt>
        <dd data-testid="identity-agent-id">#{identity.agentId}</dd>
        <dt>Identity standard</dt>
        <dd>{identity.identityStandard}</dd>
        <dt>Registration network</dt>
        <dd data-testid="identity-registration-network">
          {identity.networkLabel}
        </dd>
        <dt>Identity registry</dt>
        <dd>
          <span className="mono" title={identity.identityRegistry}>
            {identity.identityRegistryShort}
          </span>{" "}
          <button
            type="button"
            className="btn soft"
            onClick={() => void copyRegistry(identity.identityRegistry)}
            data-testid="identity-registry-copy"
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </dd>
        {identity.registrationOwner ? (
          <>
            <dt>Registration owner</dt>
            <dd className="mono">{identity.registrationOwner}</dd>
          </>
        ) : null}
        <dt>Discovery source</dt>
        <dd>{identity.discoverySource}</dd>
        {identity.officialWebsite ? (
          <>
            <dt>Official website</dt>
            <dd>
              <a
                href={identity.officialWebsite}
                target="_blank"
                rel="noreferrer noopener"
              >
                {identity.officialWebsite}
              </a>
            </dd>
          </>
        ) : null}
        {identity.supportedInterfaces.length > 0 ? (
          <>
            <dt>Supported interfaces</dt>
            <dd>{identity.supportedInterfaces.join(", ")}</dd>
          </>
        ) : null}
      </dl>
      {identity.links.length > 0 ? (
        <ul className="agent-identity-links" data-testid="agent-identity-links">
          {identity.links.map((link) => (
            <li key={`${link.kind}-${link.href}`}>
              <a
                href={link.href}
                target="_blank"
                rel="noreferrer noopener"
                data-link-kind={link.kind}
                data-testid={`identity-link-${link.kind}`}
              >
                {link.label}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="discreet-meta" role="note" data-testid="identity-endorsement-note">
        {identity.endorsementNote}
      </p>
    </aside>
  );
}
