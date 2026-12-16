"use client";

/**
 * Manual payment for the existing QuickNode x402 service.
 * Shows the exact terms and asks the connected wallet to approve them.
 * Does not pay until that approval returns.
 */

import { useEffect, useRef, useState, useTransition } from "react";
import { createBrowserTypedDataSignerBackend } from "../src/payment/execution-prep/browser-typed-data-signer.ts";
import type { TypedDataSignRequest } from "../src/payment/execution-prep/guarded-signer-adapter.ts";
import type { QuickNodeManualTerms } from "../src/payment/manual/quicknode-wallet-payment.ts";
import { productStatusNote } from "../src/ui/product-copy.ts";
import {
  actionCompleteQuickNodeWalletPayment,
  actionPrepareQuickNodeWalletPayment,
  actionPreviewQuickNodeManualTerms,
} from "../src/ui/quicknode-manual-actions.ts";
import { CopyableCompactAddress } from "./CopyableCompactAddress.tsx";
import { PaymentReviewFacts } from "./PaymentReviewFacts.tsx";
import { useOptionalWalletSession } from "./WalletSessionProvider.tsx";

function plainPaymentError(code: string): string {
  switch (code) {
    case "quote_amount_mismatch":
    case "typed_data_amount_mismatch":
      return "The quote is not 0.001 USDC. Nothing was paid.";
    case "quote_payTo_mismatch":
    case "typed_data_recipient_mismatch":
      return "The quote recipient does not match this service. Nothing was paid.";
    case "quote_token_mismatch":
      return "The quote token does not match USDC on Base Sepolia. Nothing was paid.";
    case "quote_network_mismatch":
    case "typed_data_chain_mismatch":
    case "quote_endpoint_mismatch":
      return "The quote is not for this Base Sepolia service. Nothing was paid.";
    case "one_attempt_already_used":
      return "This hire already used its one payment attempt. Start a new hire to pay again.";
    case "unsupported_method":
      return "This service is not available for payment.";
    default:
      return productStatusNote(code);
  }
}

export function QuickNodeWalletPayment(props: {
  readonly method: string;
  readonly serviceLabel: string;
  /**
   * Hire an Agent uses this to show the shared completed card.
   * Prepare a Hire leaves it unset and keeps the inline result.
   */
  readonly onPaid?: (result: {
    readonly displayLabel: string | null;
    readonly amountLabel: string;
  }) => void;
}) {
  const walletSession = useOptionalWalletSession();
  const hireIdRef = useRef(
    `hire-qn-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`,
  );
  const [terms, setTerms] = useState<QuickNodeManualTerms | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [doneLabel, setDoneLabel] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    void actionPreviewQuickNodeManualTerms({ method: props.method }).then(
      (res) => {
        if (cancelled) return;
        if (!res.ok) {
          setNote(plainPaymentError(res.error));
          return;
        }
        setTerms(res.terms);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [props.method]);

  function onPay() {
    setNote(null);
    const account = walletSession?.wallet.account ?? null;
    if (!account || !walletSession) {
      setNote("Connect your wallet to pay. Nothing is sent until you approve it.");
      return;
    }
    if (walletSession.wallet.chainId !== 84532) {
      setNote("Switch your wallet to Base Sepolia before paying.");
      return;
    }
    const provider = walletSession.getProvider();
    if (!provider) {
      setNote("Connect your wallet to pay. Nothing is sent until you approve it.");
      return;
    }
    startTransition(async () => {
      const prepared = await actionPrepareQuickNodeWalletPayment({
        hireId: hireIdRef.current,
        payer: account,
        method: props.method,
      });
      if (!prepared.ok) {
        setNote(plainPaymentError(prepared.error));
        return;
      }
      setTerms(prepared.terms);
      let signature: `0x${string}`;
      try {
        const backend = createBrowserTypedDataSignerBackend({
          provider,
          address: account,
          expectedChainId: 84532,
          getBoundChainId: () => walletSession.wallet.chainId,
        });
        signature = await backend.signTypedData(
          prepared.typedData as TypedDataSignRequest,
        );
      } catch (err) {
        setNote(
          plainPaymentError(
            err instanceof Error ? err.message : "wallet_confirmation_rejected",
          ),
        );
        return;
      }
      const completed = await actionCompleteQuickNodeWalletPayment({
        hireId: hireIdRef.current,
        sessionId: prepared.sessionId,
        payer: account,
        signature,
      });
      if (!completed.ok) {
        setNote(plainPaymentError(completed.error));
        return;
      }
      if (completed.uncertain) {
        setNote(
          "The payment may have been sent and will not be retried. Check your wallet before starting another hire.",
        );
        return;
      }
      if (!completed.paid) {
        setNote("Your wallet approved the terms. No payment was sent.");
        return;
      }
      if (props.onPaid) {
        props.onPaid({
          displayLabel: completed.displayLabel,
          amountLabel: prepared.terms.amountLabel,
        });
        return;
      }
      setDoneLabel(
        completed.displayLabel ??
          `${props.serviceLabel} completed. Paid ${prepared.terms.amountLabel} on Base Sepolia.`,
      );
    });
  }

  return (
    <div data-testid="quicknode-manual-payment">
      <p className="discreet-meta">
        Pay with your wallet on Base Sepolia. You approve the exact amount,
        token, and recipient. This hire can be paid once.
        {terms && !terms.freshQuote
          ? " The amount shown is the known price; a fresh quote is checked before your wallet opens."
          : " The amount below is from a fresh quote."}
      </p>
      <PaymentReviewFacts
        testId="quicknode-manual-terms"
        rows={[
          { label: "Amount", value: terms?.amountLabel ?? "0.001 USDC" },
          { label: "Network", value: "Base Sepolia" },
          {
            label: "Token",
            value: (
              <CopyableCompactAddress
                address={terms?.token ?? null}
                testId="quicknode-manual-token"
              />
            ),
          },
          {
            label: "Recipient",
            value: (
              <CopyableCompactAddress
                address={terms?.payTo ?? null}
                testId="quicknode-manual-recipient"
              />
            ),
          },
        ]}
      />
      <div className="payment-review-actions">
        <button
          type="button"
          className="btn-primary"
          data-testid="hire-execute-hire"
          data-payment-mode="manual"
          disabled={pending || doneLabel != null}
          onClick={onPay}
        >
          {pending ? "Waiting for your wallet…" : "Execute Hire"}
        </button>
      </div>
      {note ? (
        <p
          className="payment-mode-blocked"
          role="status"
          data-testid="hire-execute-blocked-reason"
        >
          {note}
        </p>
      ) : null}
      {doneLabel ? (
        <p className="callout success" role="status" data-testid="quicknode-manual-result">
          {doneLabel}
        </p>
      ) : null}
    </div>
  );
}
