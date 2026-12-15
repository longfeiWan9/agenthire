"use client";

import { useState } from "react";
import type { AgentIdentityView } from "../src/ui/agent-identity.ts";

function CopyButton(props: {
  readonly value: string;
  readonly testId: string;
  readonly label: string;
}) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(props.value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      className="btn soft identity-copy-btn"
      onClick={() => void onCopy()}
      data-testid={props.testId}
      aria-label={copied ? "Copied" : props.label}
      title={copied ? "Copied" : "Copy"}
    >
      {copied ? "✓" : "⎘"}
    </button>
  );
}

function networkTone(networkLabel: string): "mainnet" | "sepolia" | "other" {
  const lower = networkLabel.toLowerCase();
  if (lower.includes("mainnet")) return "mainnet";
  if (lower.includes("sepolia")) return "sepolia";
  return "other";
}

export function AgentIdentityPanel(props: {
  readonly identity: AgentIdentityView;
}) {
  const { identity } = props;

  if (identity.kind === "independent-x402") {
    return (
      <aside
        className="panel agent-identity-panel"
        data-testid="agent-identity"
        data-identity-kind="independent-x402"
      >
        <h2>{identity.heading}</h2>
        <p className="tag" data-testid="independent-x402-badge">
          {identity.sourceLabel}
        </p>
        <dl className="identity-rows">
          <div className="identity-row">
            <dt>Provider</dt>
            <dd>{identity.providerName}</dd>
          </div>
          <div className="identity-row">
            <dt>Service identity</dt>
            <dd className="mono">{identity.serviceIdentity}</dd>
          </div>
          <div className="identity-row">
            <dt>Discovery source</dt>
            <dd>{identity.discoverySource}</dd>
          </div>
          <div className="identity-row">
            <dt>Payment network</dt>
            <dd>
              <span
                className="identity-network"
                data-network={networkTone(identity.paymentNetwork)}
              >
                <span className="identity-network-dot" aria-hidden="true" />
                {identity.paymentNetwork}
              </span>
            </dd>
          </div>
          <div className="identity-row">
            <dt>Payment protocol</dt>
            <dd>{identity.paymentProtocol}</dd>
          </div>
          <div className="identity-row">
            <dt>Supported operation</dt>
            <dd className="mono">{identity.supportedOperation}</dd>
          </div>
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
        <p
          className="identity-endorsement"
          role="note"
          data-testid="identity-endorsement-note"
        >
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
      <dl className="identity-rows">
        <div className="identity-row">
          <dt>Agent ID</dt>
          <dd data-testid="identity-agent-id">
            <span>#{identity.agentId}</span>
            <CopyButton
              value={identity.agentId}
              testId="identity-agent-id-copy"
              label="Copy agent ID"
            />
          </dd>
        </div>
        <div className="identity-row">
          <dt>Identity standard</dt>
          <dd>{identity.identityStandard}</dd>
        </div>
        <div className="identity-row">
          <dt>Registration network</dt>
          <dd data-testid="identity-registration-network">
            <span
              className="identity-network"
              data-network={networkTone(identity.networkLabel)}
            >
              <span className="identity-network-dot" aria-hidden="true" />
              {identity.networkLabel}
            </span>
          </dd>
        </div>
        <div className="identity-row">
          <dt>Registry contract</dt>
          <dd>
            <span className="mono" title={identity.identityRegistry}>
              {identity.identityRegistryShort}
            </span>
            <CopyButton
              value={identity.identityRegistry}
              testId="identity-registry-copy"
              label="Copy registry contract"
            />
          </dd>
        </div>
        {identity.registrationOwner ? (
          <div className="identity-row">
            <dt>Registration owner</dt>
            <dd className="mono">{identity.registrationOwner}</dd>
          </div>
        ) : null}
        <div className="identity-row">
          <dt>Discovery source</dt>
          <dd>{identity.discoverySource}</dd>
        </div>
        {identity.supportedInterfaces.length > 0 ? (
          <div className="identity-row">
            <dt>Supported interfaces</dt>
            <dd>{identity.supportedInterfaces.join(", ")}</dd>
          </div>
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
      <p
        className="identity-endorsement"
        role="note"
        data-testid="identity-endorsement-note"
      >
        {identity.endorsementNote}
      </p>
    </aside>
  );
}
