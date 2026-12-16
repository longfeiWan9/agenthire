"use client";

/**
 * Hire payment choice — Pay manually | Pay autonomously.
 * Unsupported methods are disabled with explanations (D18.4-C).
 * Session readiness renders BELOW the method selection, only in autonomous mode.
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
import { HireSessionContextStrip } from "./HireSessionContextStrip.tsx";
import { autonomousMainnetSessionReady } from "../src/payment/autonomous/mvp-session-pins.ts";

export function HirePaymentChoice(props?: {
  readonly className?: string;
  readonly visible?: boolean;
  /** Optional service payment network hint (eip155:84532 / eip155:8453). */
  readonly serviceNetwork?: string | null;
  /** False when the selected service has no autonomous payment path. */
  readonly autonomousSupported?: boolean;
  /** False when the selected service has no manual payment path. */
  readonly manualSupported?: boolean;
  readonly servicePriceLabel?: string | null;
  readonly onSavePendingAndOpenPolicies?: () => void;
  /** Notifies parents when the effective product mode changes. */
  readonly onModeChange?: (mode: "manual" | "autonomous") => void;
}) {
  const visible = props?.visible !== false;
  const className = ["hire-payment-choice", props?.className]
    .filter(Boolean)
    .join(" ");
  const manualSupported = props?.manualSupported !== false;
  const autonomousCapability = props?.autonomousSupported !== false;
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
    const refresh = () => {
      void actionGetSpendingPreferences().then((res) => {
        if (cancelled) return;
        setPrefs(res.preferences);
      });
      void actionMvpGetSession().then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setSession(null);
          return;
        }
        setSession(res.data);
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

  const serviceNetwork = props?.serviceNetwork ?? null;
  const serviceIsMainnet =
    serviceNetwork === "eip155:8453" ||
    serviceNetwork === "base" ||
    /mainnet/i.test(serviceNetwork ?? "");
  const serviceIsSepolia =
    serviceNetwork == null ||
    serviceNetwork === "eip155:84532" ||
    /sepolia/i.test(serviceNetwork);

  let autonomousDisabledReason: string | null = null;
  if (serviceIsMainnet) {
    if (!autonomousCapability) {
      autonomousDisabledReason =
        "This service does not support autonomous payments.";
    } else if (
      session?.record?.chainId === 84532 &&
      (session.record.sessionId != null || session.record.sessionAddress != null)
    ) {
      autonomousDisabledReason = "The active session is on Base Sepolia.";
    } else if (!autonomousMainnetSessionReady(session?.record)) {
      autonomousDisabledReason =
        "Fund a Base Mainnet payment session with mainnet USDC before paying autonomously.";
    }
  } else if (!autonomousCapability) {
    autonomousDisabledReason =
      "This service does not support autonomous payments.";
  } else if (!serviceIsSepolia) {
    autonomousDisabledReason =
      "This service’s payment network is not compatible with Base Sepolia autonomous sessions.";
  }

  const autonomousSupported = autonomousDisabledReason == null;

  let manualDisabledReason: string | null = null;
  if (!manualSupported) {
    manualDisabledReason =
      "Manual wallet approval is not supported for this service. Use an autonomous payment session.";
  }

  const mode: PaymentAuthorizationMode =
    prefs?.authorizationMode ?? "manualApproval";
  const productMode: "manual" | "autonomous" =
    mode === "eip3009Session" || mode === "delegatedPolicy"
      ? "autonomous"
      : "manual";

  // Preselect sole supported method / clear incompatible mode for this hire.
  useEffect(() => {
    if (!visible) return;
    let target: PaymentAuthorizationMode | null = null;
    if (manualSupported && !autonomousSupported) {
      target = "manualApproval";
    } else if (!manualSupported && autonomousSupported) {
      target = "eip3009Session";
    } else if (productMode === "autonomous" && !autonomousSupported && manualSupported) {
      target = "manualApproval";
    } else if (productMode === "manual" && !manualSupported && autonomousSupported) {
      target = "eip3009Session";
    }
    if (target == null) return;
    if (
      (target === "manualApproval" && mode === "manualApproval") ||
      (target === "eip3009Session" && mode === "eip3009Session")
    ) {
      props?.onModeChange?.(
        target === "manualApproval" ? "manual" : "autonomous",
      );
      return;
    }
    void actionSetPaymentAuthorizationMode({ mode: target }).then((res) => {
      if (!res.ok) return;
      setPrefs(res.preferences);
      notifyPaymentModeChanged();
      props?.onModeChange?.(
        target === "manualApproval" ? "manual" : "autonomous",
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- bind on capability change
  }, [visible, manualSupported, autonomousSupported, serviceNetwork]);

  useEffect(() => {
    props?.onModeChange?.(productMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- notify mode only
  }, [productMode]);

  if (!visible) return null;

  const policy = prefs?.policy ?? null;
  const legacyReady = legacyLifetimePolicyUsable(policy);
  const periodicReady = periodicPermissionCanFundHire(periodic);
  const funder = resolveAutonomousLocalFunder({
    lifetimePolicy: policy,
    periodicStore,
  });

  const sessionReady = Boolean(session?.ready);
  const sessionBudget = session?.record.approvedFundingExposureAtomic
    ? `${formatUsdcAtomic(session.record.approvedFundingExposureAtomic)} USDC`
    : null;

  const autonomousEnabled = autonomousDisabledReason == null;
  const manualEnabled = manualDisabledReason == null;

  function switchMode(next: PaymentAuthorizationMode) {
    if (next === "manualApproval" && !manualEnabled) return;
    if (
      (next === "eip3009Session" || next === "delegatedPolicy") &&
      !autonomousEnabled
    ) {
      return;
    }
    setError(null);
    startTransition(() => {
      void actionSetPaymentAuthorizationMode({ mode: next }).then((res) => {
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setPrefs(res.preferences);
        notifyPaymentModeChanged();
        props?.onModeChange?.(
          next === "manualApproval" ? "manual" : "autonomous",
        );
      });
    });
  }

  const dataMode =
    mode === "eip3009Session"
      ? "eip3009-session"
      : mode === "delegatedPolicy"
        ? "autonomous-local"
        : "manual";

  const neitherAvailable = !manualEnabled && !autonomousEnabled;

  return (
    <div
      className={className}
      data-testid="payment-mode-banner"
      data-mode={dataMode}
      data-compact="true"
      data-local-demo="true"
      data-hire-ready="true"
      data-manual-supported={String(manualSupported)}
      data-autonomous-supported={String(autonomousSupported)}
      role="region"
      aria-label="Payment choice"
    >
      <h3 className="hire-payment-choice-title">How do you want to pay?</h3>
      <p className="discreet-meta">
        Choose how to pay for this hire. Nothing is sent until you confirm.
      </p>

      {neitherAvailable ? (
        <p
          className="payment-mode-blocked"
          role="status"
          data-testid="payment-methods-unavailable"
        >
          No payment method is currently available for this service.
        </p>
      ) : null}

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
          data-supported={String(manualEnabled)}
          disabled={pending || !manualEnabled}
          title={manualDisabledReason ?? undefined}
          onClick={() => switchMode("manualApproval")}
        >
          <strong>Pay manually</strong>
          <span>
            {manualEnabled
              ? "Approve this payment with your connected wallet."
              : manualDisabledReason}
          </span>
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
          data-supported={String(autonomousEnabled)}
          disabled={pending || !autonomousEnabled}
          title={autonomousDisabledReason ?? undefined}
          onClick={() => {
            if (!autonomousEnabled) return;
            switchMode("eip3009Session");
          }}
        >
          <strong>Pay autonomously</strong>
          <span>
            {autonomousEnabled
              ? sessionReady && sessionBudget
                ? `Use an active payment session (${sessionBudget})`
                : "Use an active payment session."
              : autonomousDisabledReason}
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

      {/* Session readiness ONLY below method selection, autonomous mode only */}
      {productMode === "autonomous" && autonomousSupported ? (
        <HireSessionContextStrip
          visible
          serviceNetwork={serviceNetwork}
          servicePriceLabel={props?.servicePriceLabel}
          onSavePendingAndOpenPolicies={props?.onSavePendingAndOpenPolicies}
        />
      ) : null}

      {autonomousDisabledReason && !manualEnabled ? null : null}
      {autonomousDisabledReason && productMode !== "autonomous" ? (
        <p
          className="discreet-meta"
          data-testid="autonomous-unavailable-reason"
          role="status"
        >
          {autonomousDisabledReason}
        </p>
      ) : null}
      {manualDisabledReason ? (
        <p
          className="discreet-meta"
          data-testid="manual-unavailable-reason"
          role="status"
        >
          {manualDisabledReason}
        </p>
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

      {/* Keep policies link reachable when autonomous capability exists but is not selected */}
      {autonomousSupported && productMode !== "autonomous" ? (
        <p className="sr-only">
          <Link
            href="/spending-policies"
            data-testid="blocked-spending-policies-link"
          >
            Open Payment Policies
          </Link>
        </p>
      ) : autonomousSupported ? (
        <span hidden data-testid="blocked-spending-policies-link" />
      ) : (
        <p className="sr-only">
          <Link
            href="/spending-policies"
            data-testid="blocked-spending-policies-link"
          >
            Open Payment Policies
          </Link>
        </p>
      )}
    </div>
  );
}
