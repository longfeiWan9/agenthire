"use client";

import type { HireCompletionSummary } from "../src/ui/successive-hire-lifecycle.ts";

/**
 * D13.7-C — Terminal hire result card.
 * Replaces active Hire proposal + Payment review after completion.
 */
export function CompletedHireCard(props: {
  readonly summary: HireCompletionSummary;
  readonly onStartAnotherHire: () => void;
  readonly walletConnected?: boolean;
}) {
  const { summary } = props;

  return (
    <div
      className="service-result-card completed-hire-card"
      data-testid="completed-hire-card"
      data-tone={summary.tone}
      data-kind={summary.kind}
      data-offline={String(summary.offline)}
      data-definitive-success={String(summary.definitiveSuccess)}
      data-uncertain-payment={String(summary.uncertainPayment)}
      role="status"
    >
      <h3 data-testid="completed-hire-title">{summary.title}</h3>

      {summary.uncertainPayment ? (
        <div
          className="callout"
          role="alert"
          data-testid="completed-hire-uncertain-payment"
        >
          Payment or settlement certainty is incomplete. This is not hidden —
          confirm explorer / reconciliation before treating funds as settled.
        </div>
      ) : null}

      <dl className="hire-review-meta completed-hire-meta">
        <div>
          <dt>Agent</dt>
          <dd>{summary.agent}</dd>
        </div>
        <div>
          <dt>Service</dt>
          <dd>{summary.service}</dd>
        </div>
        {summary.feeLabel ? (
          <div>
            <dt>Fee</dt>
            <dd>{summary.feeLabel}</dd>
          </div>
        ) : null}
        <div>
          <dt>Network</dt>
          <dd>{summary.networkLabel}</dd>
        </div>
        <div>
          <dt>Service result</dt>
          <dd>{summary.serviceLabel}</dd>
        </div>
        <div>
          <dt>Settlement</dt>
          <dd data-testid="completed-hire-settlement">{summary.settlementLabel}</dd>
        </div>
        {summary.explorerUrl ? (
          <div className="completed-hire-tx-row">
            <dt>Transaction</dt>
            <dd>
              <a
                className="completed-hire-tx-link"
                href={summary.explorerUrl}
                target="_blank"
                rel="noreferrer"
                data-testid="completed-hire-tx-link"
              >
                View Transaction
              </a>
            </dd>
          </div>
        ) : null}
      </dl>

      <div className="completed-hire-actions">
        <button
          type="button"
          className="btn-primary"
          onClick={props.onStartAnotherHire}
          data-testid="start-another-hire"
          title="Keep wallet and chat history; clear obsolete hire/payment state"
        >
          Start Another Hire
        </button>
        {props.walletConnected ? (
          <p className="discreet-meta" data-testid="start-another-hire-wallet-note">
            Wallet stays connected — no refresh or reconnect required.
          </p>
        ) : null}
      </div>
    </div>
  );
}
