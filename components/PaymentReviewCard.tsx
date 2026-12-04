"use client";

import type { ReactNode } from "react";
import type { CompactPaymentReviewDisplay } from "../src/ui/payment-review-display.ts";

/**
 * Shared compact payment review card (blue system).
 * Shows fresh terms when available; otherwise labeled estimates + one unavailable message.
 */
export function PaymentReviewCard(props: {
  readonly display: CompactPaymentReviewDisplay;
  readonly payingAccount: string | null;
  readonly walletStateLabel: string;
  readonly children?: ReactNode;
}) {
  const { display } = props;
  const feeText =
    display.fee.amountLabel ??
    (display.fee.kind === "unavailable" ? "Unavailable" : "—");
  const feeKindLabel =
    display.fee.kind === "fresh"
      ? null
      : display.fee.kind === "historical-estimate"
        ? "Previously observed estimate"
        : "No fresh quote";

  return (
    <div
      className="payment-review-card"
      data-testid="browser-wallet-live-auth-context"
      data-confirmation-required="true"
      data-executable-signing-issued="false"
      data-fresh-quote={String(display.freshQuotePresent)}
      data-fee-kind={display.fee.kind}
      data-network-caip2={display.network.caip2 ?? ""}
      data-recipient-kind={display.recipient.kind}
      role="region"
      aria-labelledby="live-auth-confirm-heading"
    >
      <h3 id="live-auth-confirm-heading">Payment review</h3>

      <dl className="hire-review-meta" data-testid="browser-wallet-live-auth-terms">
        <div>
          <dt>Agent</dt>
          <dd>{display.agent}</dd>
        </div>
        <div>
          <dt>Service</dt>
          <dd>{display.service}</dd>
        </div>
        <div>
          <dt>Service fee</dt>
          <dd data-testid="payment-review-fee">
            {feeText}
            {feeKindLabel ? (
              <span className="discreet-meta"> · {feeKindLabel}</span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd data-testid="payment-review-network">
            {display.network.label}
            {display.network.caip2 ? (
              <span className="discreet-meta"> · {display.network.caip2}</span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt>Paying account</dt>
          <dd className="mono" data-testid="browser-wallet-account">
            {props.payingAccount ?? "Connect wallet in the header"}
          </dd>
        </div>
        <div>
          <dt>Authorization</dt>
          <dd>{display.authMethod}</dd>
        </div>
        <div>
          <dt>Quote status</dt>
          <dd
            data-testid={
              display.quoteStatus.kind === "expired"
                ? "browser-wallet-quote-expired"
                : "browser-wallet-quote-status"
            }
            data-quote-kind={display.quoteStatus.kind}
          >
            {display.quoteStatus.label}
          </dd>
        </div>
        <div>
          <dt>Wallet</dt>
          <dd data-testid="browser-wallet-state">{props.walletStateLabel}</dd>
        </div>
        <div>
          <dt>Recipient</dt>
          <dd
            className={display.recipient.address ? "mono" : undefined}
            data-testid="payment-review-recipient"
            data-recipient-kind={display.recipient.kind}
          >
            {display.recipient.label}
          </dd>
        </div>
      </dl>

      {display.unavailableMessage ? (
        <div
          className="callout"
          role="status"
          data-testid="browser-wallet-live-auth-pending"
          data-confirmation-required="true"
          data-executable-signing-issued="false"
        >
          <p>{display.unavailableMessage}</p>
        </div>
      ) : null}

      {props.children}
    </div>
  );
}
