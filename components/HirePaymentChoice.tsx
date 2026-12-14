"use client";

/**
 * Hire payment choice — normal UX: Pay manually | Pay autonomously.
 * ERC-7710 / Anvil / legacy modes only via ?dev=1.
 */

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import {
  actionGetSpendingPreferences,
  actionListPeriodicPermissions,
  actionSetPaymentAuthorizationMode,
} from "../src/ui/browser-x402-actions.ts";
import { actionMvpGetSession } from "../src/ui/eip3009-mvp-actions.ts";
import {
  AGENTHIRE_MVP_SESSION_CHANGED,
  AGENTHIRE_PAYMENT_MODE_CHANGED,
  notifyPaymentModeChanged,
} from "../src/ui/payment-mode-events.ts";
import type { PaymentAuthorizationMode } from "../src/payment/autonomous/types.ts";
import type { SpendingPreferencesRecord } from "../src/payment/autonomous/spending-policy-store.ts";
import type { MvpPublicSessionView } from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import { formatUsdcAtomic } from "../src/payment/autonomous/mvp-session-budget.ts";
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
  readonly visible?: boolean;
  /** Optional service payment network hint (eip155:84532 / eip155:8453). */
  readonly serviceNetwork?: string | null;
  /** False when the selected service has no autonomous payment path. */
  readonly autonomousSupported?: boolean;
}) {
  const visible = props?.visible !== false;
  const className = ["hire-payment-choice", props?.className]
    .filter(Boolean)
    .join(" ");
  const [prefs, setPrefs] = useState<SpendingPreferencesRecord | null>(null);
  const [session, setSession] = useState<MvpPublicSessionView | null>(null);
  const [periodic, setPeriodic] =
    useState<PeriodicProductPermissionRecord | null>(null);
  const [periodicStore, setPeriodicStore] = useState<{
    readonly selectedPermissionId: string | null;
    readonly permissions: readonly PeriodicProductPermissionRecord[];
  }>({ selectedPermissionId: null, permissions: [] });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [devMode, setDevMode] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setDevMode(new URLSearchParams(window.location.search).get("dev") === "1");
  }, []);

  useEffect(() => {
    let cancelled = false;
    const preferAutonomous =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("payment") ===
        "autonomous";
    const refresh = () => {
      void actionGetSpendingPreferences().then((res) => {
        if (cancelled) return;
        setPrefs(res.preferences);
      });
      void actionMvpGetSession().then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          // Do not silently keep a stale ready session.
          setSession(null);
          return;
        }
        setSession(res.data);
        if (preferAutonomous && res.data.ready) {
          void actionSetPaymentAuthorizationMode({
            mode: "eip3009Session",
          }).then((modeRes) => {
            if (cancelled || !modeRes.ok) return;
            setPrefs(modeRes.preferences);
            notifyPaymentModeChanged();
          });
        }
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
    // Remount / delayed server-action readiness: short poll while visible.
    const poll = window.setInterval(refresh, 2000);
    const stopPoll = window.setTimeout(() => window.clearInterval(poll), 12_000);
    const onModeChanged = () => refresh();
    if (typeof window !== "undefined") {
      window.addEventListener(AGENTHIRE_PAYMENT_MODE_CHANGED, onModeChanged);
      window.addEventListener(AGENTHIRE_MVP_SESSION_CHANGED, onModeChanged);
      window.addEventListener("focus", onModeChanged);
      window.addEventListener("visibilitychange", onModeChanged);
    }
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.clearTimeout(stopPoll);
      if (typeof window !== "undefined") {
        window.removeEventListener(
          AGENTHIRE_PAYMENT_MODE_CHANGED,
          onModeChanged,
        );
        window.removeEventListener(
          AGENTHIRE_MVP_SESSION_CHANGED,
          onModeChanged,
        );
        window.removeEventListener("focus", onModeChanged);
        window.removeEventListener("visibilitychange", onModeChanged);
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

  const serviceNetwork = props?.serviceNetwork ?? null;
  const serviceIsMainnet =
    serviceNetwork === "eip155:8453" ||
    serviceNetwork === "base" ||
    /mainnet/i.test(serviceNetwork ?? "");
  const serviceIsSepolia =
    serviceNetwork == null ||
    serviceNetwork === "eip155:84532" ||
    /sepolia/i.test(serviceNetwork);

  const sessionReady = Boolean(session?.ready);
  const sessionBudget = session?.record.approvedFundingExposureAtomic
    ? `${formatUsdcAtomic(session.record.approvedFundingExposureAtomic)} USDC`
    : null;

  let autonomousDisabledReason: string | null = null;
  if (props?.autonomousSupported === false || serviceIsMainnet) {
    autonomousDisabledReason =
      "This service does not support autonomous payments.";
  } else if (!sessionReady) {
    autonomousDisabledReason =
      "No active autonomous session. Set up and activate one under Payment Policies first.";
  } else if (!serviceIsSepolia) {
    autonomousDisabledReason =
      "This service’s payment network is not compatible with the active Base Sepolia session.";
  }

  const autonomousEnabled = autonomousDisabledReason == null;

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
          data-active={
            mode === "eip3009Session" || mode === "delegatedPolicy"
              ? "true"
              : "false"
          }
          disabled={pending || !autonomousEnabled}
          title={autonomousDisabledReason ?? undefined}
          onClick={() => {
            if (!autonomousEnabled) return;
            switchMode("eip3009Session");
          }}
        >
          <strong>Pay autonomously</strong>
          <span>
            {sessionReady && sessionBudget
              ? `Use your active Payment Policies session (${sessionBudget})`
              : "Use an active Payment Policies session budget"}
          </span>
        </button>
        {devMode ? (
          <button
            type="button"
            className="hire-payment-choice-option"
            data-testid="mode-eip3009-session"
            data-dev-only="true"
            data-active={mode === "delegatedPolicy" ? "true" : "false"}
            disabled={pending}
            onClick={() => switchMode("delegatedPolicy")}
          >
            <strong>Use local demo policy (dev)</strong>
            <span>
              ERC-7710 / Anvil legacy path — developer only (?dev=1)
            </span>
          </button>
        ) : (
          // Keep testid for regressions but hide from normal UX
          <span className="sr-only" data-testid="mode-eip3009-session" />
        )}
      </div>

      <div
        className="sr-only"
        data-testid="payment-mode-toggle"
        aria-hidden="true"
      />
      <span className="sr-only" data-testid="payment-mode-label">
        {mode === "eip3009Session"
          ? "Autonomous session"
          : mode === "delegatedPolicy"
            ? "Autonomous"
            : "Manual approval"}
      </span>

      {!autonomousEnabled ? (
        <p
          className="discreet-meta"
          data-testid="autonomous-unavailable-reason"
          role="status"
        >
          {autonomousDisabledReason}{" "}
          <Link
            href="/spending-policies"
            data-testid="blocked-spending-policies-link"
          >
            Open Payment Policies
          </Link>
        </p>
      ) : null}

      {mode === "eip3009Session" && sessionReady ? (
        <div
          className="discreet-meta"
          role="status"
          data-testid="eip3009-session-status"
          data-controls="operational-not-erc7710"
          data-session-id={session?.record.sessionId ?? ""}
        >
          <p>
            <strong>Autonomous session selected.</strong> Budget{" "}
            {sessionBudget}. Session {session?.record.sessionId}. Limits are
            enforced by AgentHire software.
          </p>
        </div>
      ) : null}

      {devMode && mode === "delegatedPolicy" ? (
        <p
          className="discreet-meta"
          role="status"
          data-testid="autonomous-funder-label"
          data-funder={funder.kind}
        >
          {funder.label}
          {!legacyReady && !periodicReady
            ? " — no usable local demo policy."
            : ""}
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
  );
}
