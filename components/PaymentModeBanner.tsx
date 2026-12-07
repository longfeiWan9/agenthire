"use client";

/**
 * D13.7 → D14.3 — Manual / Autonomous payment-mode surface.
 * Autonomous uses local-demo contract-enforced spending policy only.
 * Live Mainnet autonomous payment remains CLOSED.
 */

import { useEffect, useState, useTransition } from "react";
import {
  actionGetSpendingPreferences,
  actionSetPaymentAuthorizationMode,
  actionClearLocalSpendingPolicy,
} from "../src/ui/browser-x402-actions.ts";
import type { PaymentAuthorizationMode } from "../src/payment/autonomous/types.ts";
import type { SpendingPreferencesRecord } from "../src/payment/autonomous/spending-policy-store.ts";

function formatUsdcAtomic(atomic: string | undefined): string {
  if (!atomic) return "—";
  const n = Number(atomic);
  if (!Number.isFinite(n)) return atomic;
  return `${(n / 1e6).toFixed(3)} USDC`;
}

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

  function clearPolicy() {
    setError(null);
    startTransition(() => {
      void actionClearLocalSpendingPolicy().then((res) => {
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
                ? "Eligible local hires settle under your contract-enforced spending policy."
                : "Autonomous selected — arm a local spending policy to proceed."
              : "Each paid hire requires your wallet confirmation."}
          </p>
        </div>
      </div>
      <details className="payment-mode-details">
        <summary
          className="payment-mode-prefs"
          data-testid="payment-mode-prefs"
          title="Payment preferences"
        >
          <span className="sr-only">Payment preferences</span>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <path
              d="M19.4 13a7.8 7.8 0 0 0 .1-2l2-1.5-2-3.5-2.4 1a7.7 7.7 0 0 0-1.7-1L15 3h-6l-.4 2.9a7.7 7.7 0 0 0-1.7 1L4.5 6.5l-2 3.5 2 1.5a7.8 7.8 0 0 0 .1 2l-2 1.5 2 3.5 2.4-1a7.7 7.7 0 0 0 1.7 1L9 21h6l.4-2.9a7.7 7.7 0 0 0 1.7-1l2.4 1 2-3.5-2-1.5z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
        </summary>
        <div
          className="payment-mode-prefs-panel"
          data-testid="payment-mode-prefs-panel"
          role="region"
          aria-label="Payment mode preferences"
        >
          <p className="payment-mode-local-badge" data-testid="local-demo-badge">
            Local demo labeling — live Mainnet autonomous payment is CLOSED.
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

          <p>
            <strong>Manual:</strong> you confirm every paid hire in your wallet
            before authorization (D14.1 path).
          </p>
          <p>
            <strong>Autonomous (local demo):</strong> contract-enforced spending
            policy on a local chain. No per-hire owner signature. Not live
            Mainnet.
          </p>

          {policy ? (
            <div
              className="spending-policy-summary"
              data-testid="spending-policy-summary"
            >
              <p>
                <strong>Policy</strong>{" "}
                <span className="discreet-meta">
                  {policy.active ? "active" : "inactive"}
                </span>
              </p>
              <ul>
                <li data-testid="policy-remaining">
                  Remaining: {formatUsdcAtomic(policy.remainingAtomic)}
                </li>
                <li data-testid="policy-ceiling">
                  Ceiling: {formatUsdcAtomic(policy.aggregateCeilingAtomic)}
                </li>
                <li data-testid="policy-per-payment">
                  Per payment max: {formatUsdcAtomic(policy.maxPerPaymentAtomic)}
                </li>
              </ul>
              <button
                type="button"
                className="btn-secondary"
                data-testid="clear-spending-policy"
                disabled={pending}
                onClick={clearPolicy}
              >
                Clear local policy
              </button>
            </div>
          ) : (
            <p data-testid="spending-policy-empty">
              No local spending policy armed. Run the local vertical slice or
              create a policy from wallet settings to enable autonomous demos.
            </p>
          )}

          {blocked ? (
            <p
              className="payment-mode-blocked"
              data-testid="autonomous-blocked"
              role="status"
            >
              Autonomous payments blocked — policy missing, inactive, or
              exhausted.
            </p>
          ) : null}
          {error ? (
            <p className="payment-mode-blocked" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </details>
    </div>
  );
}
