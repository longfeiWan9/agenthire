"use client";

/**
 * D14.3-C — Hire payment-mode surface: Manual / Autonomous only.
 * No permanent spending-policy budget/status/forms/activity/infra here.
 * Blocked Autonomous: short error + optional Spending Policies link.
 * Live Mainnet / Agent402 autonomous remains CLOSED / unverified.
 */

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import {
  actionGetSpendingPreferences,
  actionSetPaymentAuthorizationMode,
} from "../src/ui/browser-x402-actions.ts";
import { notifyPaymentModeChanged } from "../src/ui/payment-mode-events.ts";
import type { PaymentAuthorizationMode } from "../src/payment/autonomous/types.ts";
import type { SpendingPreferencesRecord } from "../src/payment/autonomous/spending-policy-store.ts";

export function PaymentModeBanner(props?: {
  readonly compact?: boolean;
  readonly className?: string;
}) {
  const className = ["payment-mode-banner", props?.className]
    .filter(Boolean)
    .join(" ");
  const [prefs, setPrefs] = useState<SpendingPreferencesRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    void actionGetSpendingPreferences().then((res) => {
      if (cancelled) return;
      setPrefs(res.preferences);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const mode: PaymentAuthorizationMode =
    prefs?.authorizationMode ?? "manualApproval";
  const policy = prefs?.policy ?? null;
  const autonomousArmed = mode === "delegatedPolicy" && policy?.active === true;
  const blocked =
    mode === "delegatedPolicy" &&
    (!policy || !policy.active || BigInt(policy.remainingAtomic || "0") <= 0n);

  function switchMode(next: PaymentAuthorizationMode) {
    setError(null);
    startTransition(() => {
      void actionSetPaymentAuthorizationMode({ mode: next }).then((res) => {
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setPrefs(res.preferences);
        notifyPaymentModeChanged();
      });
    });
  }

  return (
    <div
      className={className}
      data-testid="payment-mode-banner"
      data-mode={mode === "delegatedPolicy" ? "autonomous-local" : "manual"}
      data-compact={props?.compact ? "true" : "false"}
      data-local-demo="true"
    >
      <div className="payment-mode-banner-main">
        <span className="payment-mode-icon" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3z"
              fill="currentColor"
              opacity="0.15"
            />
            <path
              d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3z"
              stroke="currentColor"
              strokeWidth="1.6"
              fill="none"
            />
            <path
              d="M9.2 12.1l1.8 1.8 3.8-3.8"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <div className="payment-mode-copy">
          <strong data-testid="payment-mode-label">
            {mode === "delegatedPolicy" ? "Autonomous" : "Manual approval"}
          </strong>
          <p>
            {mode === "delegatedPolicy"
              ? autonomousArmed
                ? "Eligible local hires settle under your spending policy — no per-hire owner signature."
                : "Autonomous selected — a spending policy is required before settle."
              : "Each paid hire requires your wallet confirmation."}
          </p>
        </div>
      </div>

      <div
        className="payment-mode-prefs-panel payment-mode-prefs-panel-compact"
        data-testid="payment-mode-prefs-panel"
        role="region"
        aria-label="Payment mode"
      >
        <div
          className="payment-mode-toggle"
          data-testid="payment-mode-toggle"
          role="group"
          aria-label="Authorization mode"
        >
          <button
            type="button"
            data-testid="mode-manual"
            data-active={mode === "manualApproval" ? "true" : "false"}
            disabled={pending}
            onClick={() => switchMode("manualApproval")}
          >
            Manual
          </button>
          <button
            type="button"
            data-testid="mode-autonomous"
            data-active={mode === "delegatedPolicy" ? "true" : "false"}
            disabled={pending}
            onClick={() => switchMode("delegatedPolicy")}
          >
            Autonomous
          </button>
        </div>

        {blocked ? (
          <p
            className="payment-mode-blocked"
            data-testid="autonomous-blocked"
            role="status"
          >
            Autonomous payments blocked — spending policy missing, inactive, or
            exhausted.{" "}
            <Link
              href="/spending-policies"
              data-testid="blocked-spending-policies-link"
            >
              Autonomous Payments
            </Link>
          </p>
        ) : null}
        {error ? (
          <p
            className="payment-mode-blocked"
            data-testid="payment-mode-error"
            role="alert"
          >
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
