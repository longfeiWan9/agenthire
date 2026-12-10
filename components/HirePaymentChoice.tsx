"use client";

/**
 * D15.2-B — Payment choice shown only when a valid hire is ready for review.
 * Two options: pay manually, or use spending policy. Policy errors appear only
 * after the autonomous route is selected (or when already relevant).
 */

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import {
  actionGetSpendingPreferences,
  actionListPeriodicPermissions,
  actionSetPaymentAuthorizationMode,
} from "../src/ui/browser-x402-actions.ts";
import {
  AGENTHIRE_PAYMENT_MODE_CHANGED,
  notifyPaymentModeChanged,
} from "../src/ui/payment-mode-events.ts";
import type { PaymentAuthorizationMode } from "../src/payment/autonomous/types.ts";
import type { SpendingPreferencesRecord } from "../src/payment/autonomous/spending-policy-store.ts";
import {
  periodicPermissionCanFundHire,
  type PeriodicProductPermissionRecord,
} from "../src/payment/autonomous/periodic-product-types.ts";
import {
  legacyLifetimePolicyUsable,
  resolveAutonomousLocalFunder,
} from "../src/payment/autonomous/autonomous-local-funder.ts";

export function HirePaymentChoice(props?: {
  readonly className?: string;
  /** When false, omit the choice surface entirely. */
  readonly visible?: boolean;
}) {
  const visible = props?.visible !== false;
  const className = ["hire-payment-choice", props?.className]
    .filter(Boolean)
    .join(" ");
  const [prefs, setPrefs] = useState<SpendingPreferencesRecord | null>(null);
  const [periodic, setPeriodic] =
    useState<PeriodicProductPermissionRecord | null>(null);
  const [periodicStore, setPeriodicStore] = useState<{
    readonly selectedPermissionId: string | null;
    readonly permissions: readonly PeriodicProductPermissionRecord[];
  }>({ selectedPermissionId: null, permissions: [] });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [autonomousSelected, setAutonomousSelected] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void actionGetSpendingPreferences().then((res) => {
        if (cancelled) return;
        setPrefs(res.preferences);
        setAutonomousSelected(
          res.preferences.authorizationMode === "delegatedPolicy" ||
            res.preferences.authorizationMode === "eip3009Session",
        );
      });
      void actionListPeriodicPermissions().then((res) => {
        if (cancelled) return;
        setPeriodicStore({
          selectedPermissionId: res.store.selectedPermissionId,
          permissions: res.store.permissions,
        });
        const selected =
          res.store.permissions.find(
            (p) => p.id === res.store.selectedPermissionId,
          ) ??
          res.store.permissions.find((p) => p.status === "active") ??
          null;
        setPeriodic(selected);
      });
    };
    refresh();
    const onModeChanged = () => refresh();
    if (typeof window !== "undefined") {
      window.addEventListener(AGENTHIRE_PAYMENT_MODE_CHANGED, onModeChanged);
      window.addEventListener("focus", onModeChanged);
    }
    return () => {
      cancelled = true;
      if (typeof window !== "undefined") {
        window.removeEventListener(
          AGENTHIRE_PAYMENT_MODE_CHANGED,
          onModeChanged,
        );
        window.removeEventListener("focus", onModeChanged);
      }
    };
  }, []);

  if (!visible) return null;

  const mode: PaymentAuthorizationMode =
    prefs?.authorizationMode ?? "manualApproval";
  const policy = prefs?.policy ?? null;
  const legacyReady = legacyLifetimePolicyUsable(policy);
  const periodicReady = periodicPermissionCanFundHire(periodic);
  const funder = resolveAutonomousLocalFunder({
    lifetimePolicy: policy,
    periodicStore,
  });
  const blocked =
    mode === "delegatedPolicy" &&
    funder.kind === "none" &&
    !legacyReady &&
    !periodicReady;
  const showPolicyStatus =
    autonomousSelected || mode === "delegatedPolicy";

  function switchMode(next: PaymentAuthorizationMode) {
    setError(null);
    setAutonomousSelected(
      next === "delegatedPolicy" || next === "eip3009Session",
    );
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

  const dataMode =
    mode === "eip3009Session"
      ? "eip3009-session"
      : mode === "delegatedPolicy"
        ? "autonomous-local"
        : "manual";

  return (
    <div
      className={className}
      data-testid="payment-mode-banner"
      data-mode={dataMode}
      data-compact="true"
      data-local-demo="true"
      data-hire-ready="true"
      role="region"
      aria-label="Payment choice"
    >
      <h3 className="hire-payment-choice-title">How do you want to pay?</h3>
      <p className="discreet-meta">
        Choose a payment path for this prepared hire. Authorization still
        requires an explicit confirm — chat is not payment.
      </p>

      <div
        className="hire-payment-choice-options"
        data-testid="payment-mode-prefs-panel"
        role="group"
        aria-label="Payment method"
      >
        <button
          type="button"
          className="hire-payment-choice-option"
          data-testid="mode-manual"
          data-active={mode === "manualApproval" ? "true" : "false"}
          disabled={pending}
          onClick={() => switchMode("manualApproval")}
        >
          <strong>Pay manually</strong>
          <span>Approve this hire with your wallet (per hire)</span>
        </button>
        <button
          type="button"
          className="hire-payment-choice-option"
          data-testid="mode-autonomous"
          data-active={mode === "delegatedPolicy" ? "true" : "false"}
          disabled={pending}
          onClick={() => switchMode("delegatedPolicy")}
        >
          <strong>Use spending policy</strong>
          <span>
            Local demo only — settle under an Anvil policy / periodic permission
            (not live Mainnet)
          </span>
        </button>
        <button
          type="button"
          className="hire-payment-choice-option"
          data-testid="mode-eip3009-session"
          data-active={mode === "eip3009Session" ? "true" : "false"}
          disabled={pending}
          onClick={() => switchMode("eip3009Session")}
        >
          <strong>EIP-3009 session</strong>
          <span>
            Operational one-shot session controls — not contract-enforced
            periodic ceilings
          </span>
        </button>
      </div>

      {/* Keep legacy toggle test marker for regression suites */}
      <div
        className="sr-only"
        data-testid="payment-mode-toggle"
        aria-hidden="true"
      />
      <span className="sr-only" data-testid="payment-mode-label">
        {mode === "eip3009Session"
          ? "EIP-3009 session"
          : mode === "delegatedPolicy"
            ? "Autonomous"
            : "Manual approval"}
      </span>

      {showPolicyStatus && blocked ? (
        <p
          className="payment-mode-blocked"
          data-testid="autonomous-blocked"
          role="status"
        >
          Spending policy missing, inactive, or exhausted — autonomous settle is
          blocked.{" "}
          <Link
            href="/spending-policies"
            data-testid="blocked-spending-policies-link"
          >
            Review Spending Policies
          </Link>
        </p>
      ) : null}
      {showPolicyStatus && !blocked && mode === "delegatedPolicy" ? (
        <p
          className="discreet-meta"
          role="status"
          data-testid="autonomous-funder-label"
          data-funder={funder.kind}
        >
          {funder.label}. Simulated local settlement is never a public chain
          payment.
        </p>
      ) : null}
      {mode === "eip3009Session" ? (
        <div
          className="discreet-meta"
          role="status"
          data-testid="eip3009-session-status"
          data-controls="operational-not-erc7710"
        >
          <p>
            <strong>Session mode:</strong> operational one-shot controls on an
            isolated session EOA (Base Sepolia USDC). Not ERC-7710 periodic
            contract ceilings.
          </p>
          <p>
            Enable, fund (mock), and activate on{" "}
            <Link href="/spending-policies">Spending Policies</Link>. Day-1
            settles use an offline fixture only — no Terminal, no per-hire
            MetaMask signature after activation, no live public x402.
          </p>
          <ul
            className="discreet-meta"
            data-testid="eip3009-session-warnings"
          >
            <li>Insufficient budget: settle blocked until funded.</li>
            <li>Wrong network: Base Sepolia (84532) required for funding.</li>
            <li>Expired / one-shot consumed: no second payment, no automatic retry.</li>
            <li>Uncertain payment: session disables; read-only reconcile only.</li>
          </ul>
        </div>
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
  );
}
