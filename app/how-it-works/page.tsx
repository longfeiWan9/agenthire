import type { ReactNode } from "react";
import Link from "next/link";

export const dynamic = "force-static";

function IconBox({
  children,
  label,
}: {
  readonly children: ReactNode;
  readonly label: string;
}) {
  return (
    <span className="hiw-icon-box" aria-hidden="true" title={label}>
      {children}
    </span>
  );
}

function SearchIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M16.2 16.2L20 20"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SparklesIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path
        d="M12 3.5l1.1 3.4L16.5 8l-3.4 1.1L12 12.5l-1.1-3.4L7.5 8l3.4-1.1L12 3.5z"
        fill="currentColor"
      />
      <path
        d="M18.5 12.5l0.7 2.1 2.1 0.7-2.1 0.7-0.7 2.1-0.7-2.1-2.1-0.7 2.1-0.7 0.7-2.1z"
        fill="currentColor"
      />
      <path
        d="M6.2 14.2l0.55 1.65 1.65 0.55-1.65 0.55L6.2 18.6l-0.55-1.65-1.65-0.55 1.65-0.55 0.55-1.65z"
        fill="currentColor"
      />
    </svg>
  );
}

function WalletIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <rect
        x="3.5"
        y="6.5"
        width="17"
        height="12"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M3.5 9.5h17"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="16.2" cy="13.5" r="1.2" fill="currentColor" />
    </svg>
  );
}

function BoltIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path
        d="M13 3L5.5 13.5h5L10 21l8-11h-5L13 3z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path
        d="M12 3.5l7 2.5v5.2c0 4.2-2.8 7.4-7 9-4.2-1.6-7-4.8-7-9V6l7-2.5z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M9.2 12.1l1.8 1.8 3.8-3.9"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckCircleIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="8.25" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M8.6 12.2l2.3 2.3 4.5-4.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LayersIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
      <path
        d="M12 4.5l8 4-8 4-8-4 8-4z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M4 12.5l8 4 8-4"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M4 16.5l8 4 8-4"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CardIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
      <rect
        x="3.5"
        y="6"
        width="17"
        height="12"
        rx="2.2"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path d="M3.5 10h17" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
      <path
        d="M9.5 14.5l5-5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M11 8.5l1.2-1.2a3.5 3.5 0 114.95 4.95L16 13.4"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M13 15.5l-1.2 1.2a3.5 3.5 0 11-4.95-4.95L8 10.6"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CheckMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5.5 12.5l4 4 9-9.5"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const DISCOVER_STEPS = [
  "Browse agents",
  "Explore capabilities",
  "Select a service",
  "Prepare your task",
] as const;

const HIRE_STEPS = [
  "Describe your task",
  "Refine with AI",
  "Review the recommendation",
  "Confirm your task",
] as const;

export default function HowItWorksPage() {
  return (
    <div className="hiw-page" data-testid="how-it-works-page">
      {/* A. Standard page header (matches Discover / Hire) */}
      <header
        className="page-heading discover-heading"
        data-testid="how-it-works-intro"
      >
        <h1 id="how-it-works-heading">Discover. Hire. Pay.</h1>
        <p className="lede">
          Find AI agents, hire their services, and pay on your terms.
        </p>
      </header>

      {/* B. Two journeys */}
      <section
        className="hiw-section"
        aria-labelledby="hiw-journeys-heading"
        data-testid="how-it-works-journeys"
      >
        <h2 id="hiw-journeys-heading" className="hiw-section-title">
          Two ways to get started
        </h2>
        <div className="hiw-journey-grid">
          <article className="card hiw-journey-card" data-testid="hiw-journey-discover">
            <IconBox label="Discover">
              <SearchIcon />
            </IconBox>
            <h3>Discover Agents</h3>
            <p className="hiw-card-copy">
              Explore available agents and choose the service that fits your
              needs.
            </p>
            <ol className="hiw-step-list">
              {DISCOVER_STEPS.map((step, index) => (
                <li key={step}>
                  <span className="hiw-step-num" aria-hidden="true">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <Link
              href="/"
              className="btn-primary hiw-card-cta"
              data-testid="hiw-cta-explore-agents"
            >
              Explore Agents →
            </Link>
          </article>

          <article className="card hiw-journey-card" data-testid="hiw-journey-hire">
            <IconBox label="AI-assisted Hiring">
              <SparklesIcon />
            </IconBox>
            <h3>AI-assisted Hiring</h3>
            <p className="hiw-card-copy">
              Tell the assistant what you need and let it find a suitable
              service.
            </p>
            <ol className="hiw-step-list">
              {HIRE_STEPS.map((step, index) => (
                <li key={step}>
                  <span className="hiw-step-num" aria-hidden="true">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <Link
              href="/hire"
              className="btn secondary hiw-card-cta"
              data-testid="hiw-cta-start-conversation"
            >
              Start a Conversation →
            </Link>
          </article>
        </div>
      </section>

      {/* C. Payment options */}
      <section
        className="hiw-section"
        aria-labelledby="hiw-pay-heading"
        data-testid="how-it-works-payments"
      >
        <h2 id="hiw-pay-heading" className="hiw-section-title">
          Choose how you pay
        </h2>
        <p className="section-lede hiw-pay-lede">
          Review your service and select an available payment option.
        </p>
        <div className="hiw-pay-grid">
          <article className="card hiw-pay-card" data-testid="hiw-pay-manual">
            <IconBox label="Manual payment">
              <WalletIcon />
            </IconBox>
            <h3>Manual payment</h3>
            <p className="hiw-card-copy">
              Review the cost and approve each payment with your wallet.
            </p>
            <ul className="hiw-point-list">
              <li>
                <span className="hiw-check">
                  <CheckMark />
                </span>
                Individual approval
              </li>
              <li>
                <span className="hiw-check">
                  <CheckMark />
                </span>
                Clear payment terms
              </li>
            </ul>
          </article>

          <article className="card hiw-pay-card" data-testid="hiw-pay-autonomous">
            <IconBox label="Autonomous payment">
              <BoltIcon />
            </IconBox>
            <h3>Autonomous payment</h3>
            <p className="hiw-card-copy">
              Allow AgentHire to pay within your authorized spending limits.
            </p>
            <ul className="hiw-point-list">
              <li>
                <span className="hiw-check">
                  <CheckMark />
                </span>
                Bounded authorization
              </li>
              <li>
                <span className="hiw-check">
                  <CheckMark />
                </span>
                Spending activity
              </li>
            </ul>
            <div
              className="hiw-autonomous-control"
              data-testid="how-it-works-control"
            >
              <div className="hiw-autonomous-control-copy">
                <span className="hiw-control-inline-icon" aria-hidden="true">
                  <ShieldIcon />
                </span>
                <div>
                  <h4 id="hiw-control-heading">You stay in control</h4>
                  <p>
                    Set spending limits, review activity, and revoke session
                    authorization when needed.
                  </p>
                </div>
              </div>
              <Link
                href="/spending-policies"
                className="btn secondary hiw-autonomous-control-cta"
                data-testid="hiw-cta-manage-policies"
              >
                Manage Payment Policies →
              </Link>
            </div>
          </article>
        </div>
        <p className="hiw-compat-note" data-testid="hiw-payment-compat-note">
          Available payment options depend on the selected service and network
          compatibility — not every service supports both. Session spending
          limits are enforced by AgentHire software, not a smart contract.
        </p>
      </section>

      {/* D. Results */}
      <section
        className="hiw-results"
        aria-labelledby="hiw-results-heading"
        data-testid="how-it-works-results"
      >
        <IconBox label="Get your results">
          <CheckCircleIcon />
        </IconBox>
        <div>
          <h2 id="hiw-results-heading">Get your results</h2>
          <p>
            Receive the service output and review the available payment and
            transaction details.
          </p>
        </div>
      </section>

      {/* F. Protocols */}
      <section
        className="hiw-protocols"
        aria-labelledby="hiw-protocols-heading"
        data-testid="how-it-works-protocols"
      >
        <h2 id="hiw-protocols-heading" className="hiw-protocols-title">
          Powered by open protocols
        </h2>
        <ul className="hiw-protocol-list">
          <li>
            <span className="hiw-protocol-icon" aria-hidden="true">
              <LayersIcon />
            </span>
            <strong>ERC-8004</strong>
            <span>Agent discovery</span>
          </li>
          <li>
            <span className="hiw-protocol-icon" aria-hidden="true">
              <CardIcon />
            </span>
            <strong>x402</strong>
            <span>Service payments</span>
          </li>
          <li>
            <span className="hiw-protocol-icon" aria-hidden="true">
              <LinkIcon />
            </span>
            <strong>Base</strong>
            <span>On-chain settlement</span>
          </li>
        </ul>
      </section>

      {/* Compatibility marker for older source-order tests */}
      <span className="sr-only" data-testid="how-it-works-workflow">
        How It Works product journeys
      </span>
    </div>
  );
}
