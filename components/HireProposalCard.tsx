"use client";

import { useState } from "react";
import type { CompactHireProposalDisplay } from "../src/ui/payment-review-display.ts";

/**
 * Shared Review Hire card (Discover direct hire + conversational hire).
 * Shows Service API with safe copy (never triggers a request).
 */
export function HireProposalCard(props: {
  readonly display: CompactHireProposalDisplay;
  readonly stageLabel?: string;
  readonly onContinueToPayment?: () => void;
  readonly onEdit?: () => void;
}) {
  const { display } = props;
  const [copied, setCopied] = useState(false);
  const feeLabel =
    display.fee.kind === "historical-estimate" && display.fee.amountLabel
      ? display.fee.amountLabel
      : display.fee.kind === "fresh" && display.fee.amountLabel
        ? display.fee.amountLabel
        : "No fee on record";
  const feeCaption =
    display.fee.kind === "historical-estimate"
      ? "Estimated fee"
      : display.fee.kind === "fresh"
        ? "Exact quote"
        : "Fee unavailable";

  async function onCopyApi() {
    if (!display.serviceApi) return;
    try {
      await navigator.clipboard.writeText(display.serviceApi.copyValue);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section
      className="application-hire-review hire-proposal-card payment-review-card"
      data-testid="application-hire-review"
      data-path-kind={display.pathKind}
      data-stage={display.historicalInspect ? "result" : "hire-prep"}
      data-historical={String(display.historicalInspect)}
      tabIndex={-1}
      id="hire-review-heading-region"
    >
      <h3 id="hire-review-heading">Review Hire</h3>
      <p role="status" data-testid="hire-stage-label">
        {props.stageLabel ??
          (display.historicalInspect
            ? "Historical result (read-only)"
            : "Prepared hire — preparing a hire does not authorize payment")}
      </p>

      <div className="hire-review-service-row">
        <div className="service-card-icon" aria-hidden="true">
          {"{}"}
        </div>
        <div>
          <h4 className="hire-review-service-name">{display.service}</h4>
          <p className="discreet-meta">{display.agent}</p>
        </div>
        <div className="service-card-fee" data-testid="hire-proposal-fee" data-fee-kind={display.fee.kind}>
          <strong>{feeLabel}</strong>
          <span>{feeCaption}</span>
        </div>
      </div>

      <dl className="hire-review-meta" data-testid="hire-proposal-meta">
        <div>
          <dt>Network</dt>
          <dd data-testid="hire-proposal-network" data-caip2={display.network.caip2 ?? ""}>
            {display.network.label}
          </dd>
        </div>
        <div>
          <dt>Payment</dt>
          <dd data-testid="hire-proposal-payment-protocol">{display.paymentProtocol}</dd>
        </div>
        {display.serviceApi ? (
          <div>
            <dt>Service API</dt>
            <dd data-testid="hire-proposal-service-api">
              <span className="mono">{display.serviceApi.pathLabel}</span>{" "}
              <button
                type="button"
                className="btn soft service-row-copy"
                onClick={() => void onCopyApi()}
                data-testid="hire-proposal-service-api-copy"
                aria-label={copied ? "Copied" : "Copy service API"}
                title={copied ? "Copied" : "Copy"}
              >
                {copied ? "✓" : "⎘"}
              </button>
            </dd>
          </div>
        ) : null}
        <div>
          <dt>Task inputs</dt>
          <dd data-testid="hire-proposal-inputs">
            <div className="hire-review-inputs-scroll">{display.inputsReady}</div>
          </dd>
        </div>
      </dl>

      <p data-testid="hire-next-action">
        <strong>Next:</strong> {display.nextAction}
      </p>

      {(props.onContinueToPayment || props.onEdit) && !display.historicalInspect ? (
        <div className="hire-review-actions">
          {props.onEdit ? (
            <button
              type="button"
              className="btn secondary"
              onClick={props.onEdit}
              data-testid="hire-review-edit"
            >
              Edit
            </button>
          ) : null}
          {props.onContinueToPayment ? (
            <button
              type="button"
              className="btn-primary"
              onClick={props.onContinueToPayment}
              data-testid="hire-continue-to-payment"
            >
              Continue to Payment
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
