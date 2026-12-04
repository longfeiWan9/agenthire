"use client";

import type { CompactHireProposalDisplay } from "../src/ui/payment-review-display.ts";

/**
 * Shared compact hire proposal card (Discover direct hire + conversational hire).
 */
export function HireProposalCard(props: {
  readonly display: CompactHireProposalDisplay;
  readonly stageLabel?: string;
}) {
  const { display } = props;
  const feeLabel =
    display.fee.kind === "historical-estimate" && display.fee.amountLabel
      ? `${display.fee.amountLabel} (previously observed)`
      : display.fee.kind === "fresh" && display.fee.amountLabel
        ? display.fee.amountLabel
        : "No fee on record";

  return (
    <section
      className="application-hire-review hire-proposal-card payment-review-card"
      data-testid="application-hire-review"
      data-path-kind={display.pathKind}
      data-stage={display.historicalInspect ? "result" : "hire-prep"}
      data-historical={String(display.historicalInspect)}
    >
      <h3>Hire proposal</h3>
      <p role="status" data-testid="hire-stage-label">
        {props.stageLabel ??
          (display.historicalInspect
            ? "Historical result (read-only)"
            : "Hire preparation — not paid execution")}
      </p>

      <dl className="hire-review-meta" data-testid="hire-proposal-meta">
        <div>
          <dt>Agent</dt>
          <dd>{display.agent}</dd>
        </div>
        <div>
          <dt>Service</dt>
          <dd>{display.service}</dd>
        </div>
        <div>
          <dt>Inputs</dt>
          <dd>{display.inputsReady}</dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd data-testid="hire-proposal-network" data-caip2={display.network.caip2 ?? ""}>
            {display.network.label}
          </dd>
        </div>
        <div>
          <dt>Known fee</dt>
          <dd data-testid="hire-proposal-fee" data-fee-kind={display.fee.kind}>
            {feeLabel}
          </dd>
        </div>
      </dl>

      <p data-testid="hire-next-action">
        <strong>Next:</strong> {display.nextAction}
      </p>
    </section>
  );
}
