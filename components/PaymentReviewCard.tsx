"use client";

import type { ReactNode } from "react";
import type { CompactPaymentReviewDisplay } from "../src/ui/payment-review-display.ts";
import { CopyableCompactAddress } from "./CopyableCompactAddress.tsx";

/**
 * Shared compact payment review card (blue system).
 * Shows fresh terms when available; otherwise labeled estimates + one unavailable message.
 * Compact typography: shortened addresses + copy (D13.7-C H7).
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
      ? null
      : display.fee.kind === "historical-estimate"
        ? "Previously observed estimate"
        : "No fresh quote";
  const showUnavailable =
    Boolean(display.unavailableMessage) && props.suppressExpiryWarning !== true;
  const recipientSuffix =
    display.recipient.kind === "historical-estimate"
      ? " (previously observed — not a fresh destination)"
      : display.recipient.kind === "unavailable"
        ? null
        : null;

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
          <dt>Price</dt>
          <dd data-testid="payment-review-price">{feeText}</dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd data-testid="payment-review-network">
            {display.network.label}
          </dd>
        </div>
        <div>
          <dt>Payment method</dt>
          <dd>
            {display.authMethod.includes("EIP-3009")
              ? "Wallet authorization (USDC transfer)"
              : display.authMethod}
          </dd>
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
          <dt>Quote status</dt>
          <dd
            data-testid={
              display.quoteStatus.kind === "expired" &&
              props.suppressExpiryWarning !== true
                ? "browser-wallet-quote-expired"
                : "browser-wallet-quote-status"
            }
            data-quote-kind={
              props.suppressExpiryWarning && display.quoteStatus.kind === "expired"
                ? "completed"
                : display.quoteStatus.kind
            }
          >
            {props.suppressExpiryWarning && display.quoteStatus.kind === "expired"
              ? "Hire completed — prior quote no longer applicable"
              : display.quoteStatus.label}
          </dd>
        </div>
        <div>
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
