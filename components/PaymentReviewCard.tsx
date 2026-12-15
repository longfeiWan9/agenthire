"use client";

import type { ReactNode } from "react";
import type { CompactPaymentReviewDisplay } from "../src/ui/payment-review-display.ts";
import { humanPaymentMethodLabel } from "../src/ui/payment-review-display.ts";
import { CopyableCompactAddress } from "./CopyableCompactAddress.tsx";

/**
 * Shared compact Payment Review card (D18.4-C).
 * Prominent exact amount; details collapsed by default; no duplicate warnings.
 */
export function PaymentReviewCard(props: {
  readonly display: CompactPaymentReviewDisplay;
  readonly payingAccount: string | null;
  readonly walletStateLabel: string;
  /** When true, suppress expiry/unavailable banners (terminal hire completed). */
  readonly suppressExpiryWarning?: boolean;
  readonly children?: ReactNode;
}) {
  const { display } = props;
  const feeText =
    display.fee.amountLabel ??
    (display.fee.kind === "unavailable" ? "Unavailable" : "—");
  const feeKindLabel =
    display.fee.kind === "fresh"
      ? "Exact current quote"
      : display.fee.kind === "historical-estimate"
        ? "Estimate — not a fresh quote"
        : "No fresh quote";
  const showUnavailable =
    Boolean(display.unavailableMessage) && props.suppressExpiryWarning !== true;
  const recipientSuffix =
    display.recipient.kind === "historical-estimate"
      ? " (estimate — not a fresh destination)"
      : null;
  const paymentMethod = humanPaymentMethodLabel(display.authMethod);

  return (
    <div
      className="payment-review-card payment-review-compact"
      data-testid="browser-wallet-live-auth-context"
      data-confirmation-required="true"
      data-executable-signing-issued="false"
      data-fresh-quote={String(display.freshQuotePresent)}
      data-fee-kind={display.fee.kind}
      data-network-caip2={display.network.caip2 ?? ""}
      data-recipient-kind={display.recipient.kind}
      role="region"
      aria-labelledby="live-auth-confirm-heading"
      id="payment-review-heading-region"
      tabIndex={-1}
    >
      <h3 id="live-auth-confirm-heading">Payment review</h3>

      <div className="payment-review-amount-hero" data-testid="payment-review-amount-hero">
        <strong data-testid="payment-review-fee">
          <span data-testid="payment-review-price">{feeText}</span>
        </strong>
        <span className="payment-review-amount-meta">
          {display.network.label} · x402
          {feeKindLabel ? ` · ${feeKindLabel}` : ""}
        </span>
      </div>

      <p className="discreet-meta">
        {display.agent} · {display.service}
      </p>

      <details
        className="payment-review-details"
        data-testid="payment-review-details"
      >
        <summary>Payment details</summary>
        <dl
          className="hire-review-meta"
          data-testid="browser-wallet-live-auth-terms"
        >
          <div>
            <dt>Network</dt>
            <dd data-testid="payment-review-network">{display.network.label}</dd>
          </div>
          <div>
            <dt>Payment method</dt>
            <dd>{paymentMethod}</dd>
          </div>
          <div>
            <dt>Paying account</dt>
            <dd data-testid="browser-wallet-account">
              {props.payingAccount ? (
                <CopyableCompactAddress
                  address={props.payingAccount}
                  testId="payment-review-paying-account"
                />
              ) : (
                "Connect wallet in the header"
              )}
            </dd>
          </div>
          <div>
            <dt>Quote</dt>
            <dd
              data-testid={
                display.quoteStatus.kind === "expired" &&
                props.suppressExpiryWarning !== true
                  ? "browser-wallet-quote-expired"
                  : "browser-wallet-quote-status"
              }
              data-quote-kind={
                props.suppressExpiryWarning &&
                display.quoteStatus.kind === "expired"
                  ? "completed"
                  : display.quoteStatus.kind
              }
            >
              {props.suppressExpiryWarning &&
              display.quoteStatus.kind === "expired"
                ? "Hire completed — prior quote no longer applicable"
                : display.quoteStatus.label}
            </dd>
          </div>
          <div className="sr-only">
            <dt>Wallet</dt>
            <dd data-testid="browser-wallet-state">{props.walletStateLabel}</dd>
          </div>
          <div>
            <dt>Recipient</dt>
            <dd
              data-testid="payment-review-recipient"
              data-recipient-kind={display.recipient.kind}
            >
              {display.recipient.address ? (
                <>
                  <CopyableCompactAddress
                    address={display.recipient.address}
                    testId="payment-review-recipient-address"
                  />
                  {recipientSuffix ? (
                    <span className="discreet-meta">{recipientSuffix}</span>
                  ) : null}
                </>
              ) : (
                display.recipient.label
              )}
            </dd>
          </div>
        </dl>
      </details>

      {showUnavailable ? (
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
