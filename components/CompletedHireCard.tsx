"use client";

import type { HireCompletionSummary } from "../src/ui/successive-hire-lifecycle.ts";
import { PaymentReviewFacts } from "./PaymentReviewFacts.tsx";

/**
 * D13.7-C — Terminal hire result card.
 * Replaces active Hire proposal + Payment review after completion.
 */
export function CompletedHireCard(props: {
  readonly summary: HireCompletionSummary;
  readonly onStartAnotherHire: () => void;
  /** Full navigation. Hire an Agent uses "/" so the click is not a client-router no-op. */
  readonly startAnotherHref?: string;
  readonly walletConnected?: boolean;
}) {
  const { summary } = props;
  const errorCaption = formatValidationErrors(summary.validationErrors);

  return (
    <div
      className="service-result-card completed-hire-card"
      data-testid="completed-hire-card"
      data-tone={summary.tone}
      data-kind={summary.kind}
      data-offline={String(summary.offline)}
      data-definitive-success={String(summary.definitiveSuccess)}
      data-uncertain-payment={String(summary.uncertainPayment)}
      data-validation-valid={
        summary.validationValid == null ? "absent" : String(summary.validationValid)
      }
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

      <PaymentReviewFacts
        testId="completed-hire-facts"
        rows={[
          { label: "Agent", value: summary.agent, testId: "completed-hire-agent" },
          {
            label: "Service",
            value: summary.service,
            testId: "completed-hire-service",
          },
          ...(summary.feeLabel
            ? [
                {
                  label: "Fee",
                  value: summary.feeLabel,
                  testId: "completed-hire-fee",
                },
              ]
            : []),
          {
            label: "Network",
            value: summary.networkLabel,
            testId: "completed-hire-network",
          },
          {
            label: "Service result",
            value: summary.serviceLabel,
            caption: errorCaption ?? undefined,
            testId: "completed-hire-service-result",
          },
          {
            label: "Settlement",
            value: summary.settlementLabel,
            testId: "completed-hire-settlement",
          },
        ]}
      />

      {summary.explorerUrl ? (
        <div className="completed-hire-tx" data-testid="completed-hire-tx">
          <span className="completed-hire-tx-label">Transaction</span>
          <a
            className="completed-hire-tx-link"
            href={summary.explorerUrl}
            target="_blank"
            rel="noreferrer"
            data-testid="completed-hire-tx-link"
          >
            View Transaction
          </a>
        </div>
      ) : null}

      <div className="completed-hire-actions">
        {props.startAnotherHref ? (
          <a
            href={props.startAnotherHref}
            className="btn-primary"
            data-testid="start-another-hire"
            title="Start another hire"
          >
            Start Another Hire
          </a>
        ) : (
          <button
            type="button"
            className="btn-primary"
            onClick={props.onStartAnotherHire}
            data-testid="start-another-hire"
            title="Start another hire"
          >
            Start Another Hire
          </button>
        )}
        {props.walletConnected ? (
          <p className="discreet-meta" data-testid="start-another-hire-wallet-note">
            Wallet stays connected — no refresh or reconnect required.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function formatValidationErrors(errors: readonly unknown[] | null): string | null {
  if (!errors || errors.length === 0) return null;
  const parts = errors.slice(0, 3).map((item) => {
    if (typeof item === "string") return item;
    if (
      item != null &&
      typeof item === "object" &&
      "message" in item &&
      typeof (item as { message?: unknown }).message === "string"
    ) {
      return (item as { message: string }).message;
    }
    return JSON.stringify(item);
  });
  return parts.join("; ");
}
