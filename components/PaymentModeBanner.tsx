"use client";

/**
 * D14.3-B — Compact Manual / Autonomous payment-mode surface on Hire.
 * Engineering controls live on /spending-policies (not here).
 * Autonomous uses local-demo contract-enforced spending policy only.
 * Live Mainnet / Agent402 autonomous remains CLOSED / unverified.
 */

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import {
  actionGetSpendingPreferences,
  actionSetPaymentAuthorizationMode,
} from "../src/ui/browser-x402-actions.ts";
import type { PaymentAuthorizationMode } from "../src/payment/autonomous/types.ts";
import type { SpendingPreferencesRecord } from "../src/payment/autonomous/spending-policy-store.ts";
import {
  formatMockUsdcAtomic,
  LOCAL_ANVIL_PRODUCT_LABEL,
  LOCAL_DEMO_HONEST_COPY,
} from "../src/payment/autonomous/humanize.ts";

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
            {mode === "delegatedPolicy"
              ? "Autonomous (local demo)"
              : "Manual approval"}
          </strong>
          <p>
            {mode === "delegatedPolicy"
              ? autonomousArmed
                ? "Eligible local hires settle under your contract-enforced spending policy — no per-hire owner signature."
                : "Autonomous selected — set up a local spending policy to proceed."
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
        <p className="payment-mode-local-badge" data-testid="local-demo-badge">
          Local demo labeling — live Mainnet autonomous payment is CLOSED.{" "}
          {LOCAL_DEMO_HONEST_COPY}
        </p>
        <p className="payment-mode-network-label" data-testid="network-label">
          Network: <strong>{LOCAL_ANVIL_PRODUCT_LABEL}</strong> — not Mainnet,
          not Sepolia, not live Agent402.
        </p>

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

        {policy ? (
          <div
            className="spending-policy-summary spending-policy-summary-compact"
            data-testid="spending-policy-summary"
          >
            <p>
              <strong>Spending policy</strong>{" "}
              <span className="discreet-meta">
                {policy.active ? "active" : "inactive"}
              </span>
            </p>
            <ul>
              <li data-testid="policy-remaining">
                Remaining: {formatMockUsdcAtomic(policy.remainingAtomic)}
              </li>
              <li data-testid="policy-ceiling">
                Ceiling: {formatMockUsdcAtomic(policy.aggregateCeilingAtomic)}
              </li>
              <li data-testid="policy-per-payment">
                Per payment max:{" "}
                {formatMockUsdcAtomic(policy.maxPerPaymentAtomic)}
              </li>
            </ul>
            <p className="payment-mode-manage-link">
              <Link
                href="/spending-policies"
                data-testid="manage-spending-policies-link"
              >
                Manage spending policy
              </Link>
            </p>
          </div>
        ) : (
          <p data-testid="spending-policy-empty">
            No local spending policy armed.{" "}
            <Link
              href="/spending-policies"
              data-testid="setup-spending-policies-link"
            >
              Set up spending policy
            </Link>
            .
          </p>
        )}

        {blocked ? (
          <p
            className="payment-mode-blocked"
            data-testid="autonomous-blocked"
            role="status"
          >
            Autonomous payments blocked — policy missing, inactive, or
            exhausted.{" "}
            <Link href="/spending-policies">Manage spending policy</Link>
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
