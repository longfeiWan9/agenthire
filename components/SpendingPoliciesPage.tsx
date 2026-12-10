"use client";

/**
 * D14.3-C — Spending Policies page matched to PO reference mock.
 * Card 1: Autonomous spending metrics + utilization.
 * Card 2: Policy details + Replace / Revoke.
 * Create dialog when empty; real local contract create/replace/revoke.
 */

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  actionCreateLocalSpendingPolicy,
  actionGetSpendingActivity,
  actionGetSpendingPreferences,
  actionRefreshLocalSpendingPolicy,
  actionRevokeLocalSpendingPolicy,
  actionUpdateLocalSpendingBudget,
} from "../src/ui/browser-x402-actions.ts";
import type { SpendingPreferencesRecord } from "../src/payment/autonomous/spending-policy-store.ts";
import type { SpendingActivityRecord } from "../src/payment/autonomous/spending-activity-store.ts";
import {
  formatMockUsdcAtomic,
  LOCAL_ANVIL_PRODUCT_LABEL,
} from "../src/payment/autonomous/humanize.ts";
import { presentSpendingPolicy } from "../src/payment/autonomous/policy-view-model.ts";
import { PeriodicPermissionSection } from "./PeriodicPermissionSection.tsx";
import { Gate2PermissionPreviewSection } from "./Gate2PermissionPreviewSection.tsx";
import { Eip3009SessionSection } from "./Eip3009SessionSection.tsx";

function shorten(value: string | null | undefined, left = 10): string {
  if (!value) return "—";
  if (value.length <= left + 4) return value;
  return `${value.slice(0, left)}…${value.slice(-4)}`;
}

/** Numeric mock USDC without unit suffix (e.g. "0.003"); keep 3 decimals for metrics. */
function formatMockUsdcNumber(
  atomic: string | bigint | null | undefined,
): string {
  const raw = formatMockUsdcAtomic(atomic).replace(/ USDC$/, "");
  if (raw === "—" || raw.includes("e") || raw.includes("E")) return raw;
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  return n.toFixed(3);
}

function statusPillClass(statusLabel: string): string {
  if (statusLabel === "Active") return "status-pill status-pill-active";
  if (statusLabel === "Pending confirmation") {
    return "status-pill status-pill-pending";
  }
  if (
    statusLabel === "Revoked" ||
    statusLabel === "Expired" ||
    statusLabel.startsWith("Exhausted") ||
    statusLabel === "Exhausted"
  ) {
    return "status-pill status-pill-inactive";
  }
  return "status-pill status-pill-unverified";
}

function utilizationPctFromPresented(input: {
  spentAtomic: bigint | null;
  ceilingAtomic: bigint | null;
}): number {
  const spent = input.spentAtomic ?? 0n;
  const total = input.ceilingAtomic ?? 0n;
  if (total <= 0n) return 0;
  return Math.min(100, Math.max(0, Number((spent * 10000n) / total) / 100));
}

function formatExpiry(expiresAt: number | null | undefined): string {
  if (!expiresAt || expiresAt <= 0) return "View policy expiry";
  return new Date(expiresAt * 1000).toLocaleString("en-US", {
    timeZone: "Asia/Shanghai",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function activityTitle(kind: string): string {
  switch (kind) {
    case "policy_created":
      return "Policy created";
    case "policy_replaced":
    case "budget_updated":
      return "Policy replaced";
    case "policy_revoked":
      return "Policy revoked";
    case "autonomous_settle":
    case "settle":
      return "Autonomous settle";
    default:
      return kind.replace(/_/g, " ");
  }
}

type DialogMode = "create" | "replace" | null;

const POLICY_DURATION_OPTIONS = [
  { label: "1 hour", seconds: 3600 },
  { label: "24 hours", seconds: 86_400 },
  { label: "7 days", seconds: 604_800 },
  { label: "30 days", seconds: 2_592_000 },
] as const;

export function SpendingPoliciesPage() {
  const [prefs, setPrefs] = useState<SpendingPreferencesRecord | null>(null);
  const [activity, setActivity] = useState<SpendingActivityRecord[]>([]);
  const [maxPerHuman, setMaxPerHuman] = useState("0.002");
  const [ceilingHuman, setCeilingHuman] = useState("0.003");
  const [ttlSeconds, setTtlSeconds] = useState<number>(86_400);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [txNote, setTxNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<DialogMode>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [devDetails, setDevDetails] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    setDevDetails(params.get("dev") === "1");
  }, []);

  const refreshStore = useCallback(async () => {
    const [prefsRes, activityRes] = await Promise.all([
      actionGetSpendingPreferences(),
      actionGetSpendingActivity(),
    ]);
    setPrefs(prefsRes.preferences);
    setActivity(activityRes.records);
    setLastSyncedAt(new Date().toISOString());
    const policy = prefsRes.preferences.policy;
    if (policy && !dialog) {
      setMaxPerHuman(
        formatMockUsdcNumber(policy.maxPerPaymentAtomic),
      );
      setCeilingHuman(
        formatMockUsdcNumber(policy.aggregateCeilingAtomic),
      );
    }
  }, [dialog]);

  useEffect(() => {
    let cancelled = false;
    void refreshStore().then(() => {
      if (cancelled) return;
    });
    const timer = setInterval(() => {
      void refreshStore();
    }, 12_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [refreshStore]);

  const policy = prefs?.policy ?? null;
  const presented = policy ? presentSpendingPolicy(policy) : null;
  const utilizationPct = presented
    ? utilizationPctFromPresented({
        spentAtomic: presented.allowance.spentAtomic,
        ceilingAtomic: presented.allowance.ceilingAtomic,
      })
    : 0;

  function createPolicy() {
    setError(null);
    setStatusNote(null);
    setTxNote(null);
    startTransition(() => {
      void actionCreateLocalSpendingPolicy({
        maxPerPaymentHuman: maxPerHuman,
        aggregateCeilingHuman: ceilingHuman,
        ttlSeconds,
      }).then((res) => {
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setPrefs(res.preferences);
        setTxNote(res.txNote);
        setStatusNote("Spending policy created. Autonomous mode is ready.");
        setDialog(null);
        void actionGetSpendingActivity().then((a) => setActivity(a.records));
        setLastSyncedAt(new Date().toISOString());
      });
    });
  }

  function replacePolicy() {
    setError(null);
    setStatusNote(null);
    setTxNote(null);
    startTransition(() => {
      void actionUpdateLocalSpendingBudget({
        maxPerPaymentHuman: maxPerHuman,
        aggregateCeilingHuman: ceilingHuman,
        ttlSeconds,
      }).then((res) => {
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setPrefs(res.preferences);
        setTxNote(res.txNote);
        setStatusNote(
          res.revokedPrevious
            ? "Previous policy replaced with a new budget."
            : "Spending policy updated with a new budget.",
        );
        setDialog(null);
        void actionGetSpendingActivity().then((a) => setActivity(a.records));
        setLastSyncedAt(new Date().toISOString());
      });
    });
  }

  function revokePolicy() {
    setError(null);
    setStatusNote(null);
    setTxNote(null);
    startTransition(() => {
      void actionRevokeLocalSpendingPolicy().then((res) => {
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setPrefs(res.preferences);
        setTxNote(res.txNote);
        setStatusNote(
          "Policy revoked after verified confirmation. Future autonomous settles under this permission are blocked; settled payments are not reversed.",
        );
        setRevokeOpen(false);
        void actionGetSpendingActivity().then((a) => setActivity(a.records));
        setLastSyncedAt(new Date().toISOString());
      });
    });
  }

  function syncNow() {
    setError(null);
    startTransition(() => {
      void actionRefreshLocalSpendingPolicy()
        .then(async (res) => {
          if (!res.ok) {
            setError(res.error);
            setPrefs(res.preferences);
            return;
          }
          setPrefs(res.preferences);
          await actionGetSpendingActivity().then((a) => setActivity(a.records));
          setLastSyncedAt(new Date().toISOString());
          setStatusNote("Synced latest budget and activity.");
        })
        .catch(async () => {
          await refreshStore();
          setStatusNote("Synced stored budget and activity.");
        });
    });
  }

  function openCreateDialog() {
    setError(null);
    setMaxPerHuman("0.002");
    setCeilingHuman("0.003");
    setTtlSeconds(86_400);
    setDialog("create");
  }

  function openReplaceDialog() {
    setError(null);
    if (policy) {
      setMaxPerHuman(formatMockUsdcNumber(policy.maxPerPaymentAtomic));
      setCeilingHuman(formatMockUsdcNumber(policy.aggregateCeilingAtomic));
    }
    setTtlSeconds(86_400);
    setDialog("replace");
  }

  return (
    <div className="spending-policies-page" data-testid="spending-policies-page">
      <header className="sp-hero" data-testid="spending-policies-hero">
        <div className="sp-hero-copy">
          <h1>Spending Policies</h1>
          <p className="lede">
            Manage your agent&apos;s spending authority and track autonomous
            payments.
          </p>
        </div>
        <span className="sp-local-badge" data-testid="local-demo-badge">
          Local demo
        </span>
      </header>
      <p className="sr-only" data-testid="network-label">
        Network: {LOCAL_ANVIL_PRODUCT_LABEL}
      </p>

      <Eip3009SessionSection showNegativeDemo={devDetails} />

      <h2 className="sp-legacy-heading" data-testid="erc7710-separate-heading">
        ERC-7710 periodic (separate — unchanged)
      </h2>
      <p className="sp-legacy-lede">
        Contract-enforced Hybrid / periodic permissions remain available below.
        They are not required for the EIP-3009 autonomous session path above.
      </p>
      <PeriodicPermissionSection devMode={devDetails} />

      <Gate2PermissionPreviewSection />

      <h2 className="sp-legacy-heading" data-testid="legacy-lifetime-heading">
        Lifetime aggregate — Local demo
      </h2>
      <p className="sp-legacy-lede">
        Legacy D14.2/14.3 demo manager path. Not a MetaMask periodic parent and
        not auto-migrated.
      </p>

      {policy && presented ? (
        <>
          <section
            className="card sp-autonomous-card"
            data-testid="spending-policies-overview"
          >
            <div className="sp-autonomous-header">
              <div className="sp-autonomous-title">
                <span className="sp-shield-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3z"
                      fill="currentColor"
                    />
                    <path
                      d="M9.2 12.1l1.8 1.8 3.8-3.8"
                      stroke="#fff"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <div>
                  <strong data-testid="policy-permission-name">
                    {presented.permissionName}
                  </strong>
                  <p>
                    {presented.budgetKindLabel} · contract-enforced delegated
                    authority
                  </p>
                </div>
              </div>
              <span
                className={statusPillClass(presented.statusLabel)}
                data-testid="policy-status"
              >
                {presented.statusLabel === "Active" ? (
                  <>
                    <span aria-hidden="true">✓</span> Active
                  </>
                ) : (
                  presented.statusLabel
                )}
              </span>
            </div>

            <div className="sp-metric-grid">
              <div className="sp-metric">
                <p className="sp-metric-label">{presented.remainingLabel}</p>
                <p
                  className="sp-metric-value sp-metric-available"
                  data-testid="policy-remaining"
                >
                  {presented.remainingDisplay}
                </p>
                <p className="sp-metric-unit">Mock USDC</p>
              </div>
              <div className="sp-metric">
                <p className="sp-metric-label">{presented.ceilingLabel}</p>
                <p
                  className="sp-metric-value"
                  data-testid="policy-ceiling"
                >
                  {presented.ceilingDisplay}
                </p>
                <p className="sp-metric-unit">Mock USDC</p>
              </div>
              <div className="sp-metric">
                <p className="sp-metric-label">{presented.spentLabel}</p>
                <p className="sp-metric-value" data-testid="policy-spent">
                  {presented.spentDisplay}
                </p>
                <p className="sp-metric-unit">Mock USDC</p>
              </div>
            </div>

            <div className="sp-utilization">
              <div className="sp-utilization-labels">
                <span>Permission utilization</span>
                <span data-testid="budget-utilization-pct">
                  {Math.round(utilizationPct)}%
                </span>
              </div>
              <div
                className="budget-progress"
                data-testid="budget-progress"
                role="meter"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(utilizationPct)}
                aria-label="Permission utilization"
              >
                <div
                  className="budget-progress-fill"
                  style={{ width: `${utilizationPct}%` }}
                />
              </div>
            </div>
            <p
              className="sp-guarantee-copy"
              data-testid="policy-guarantee-copy"
            >
              {presented.guaranteeCopy}
            </p>
            <p
              className="sp-wallet-separate-note"
              data-testid="wallet-balance-separate-note"
            >
              {presented.walletBalanceSeparateNote}
            </p>
          </section>

          <section
            className="card sp-details-card"
            data-testid="spending-policy-details"
          >
            <div className="sp-details-header">
              <h2>Policy details</h2>
              <span className="sp-details-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3z"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    fill="none"
                  />
                </svg>
              </span>
            </div>

            <dl className="sp-details-grid">
              <div>
                <dt>Type</dt>
                <dd data-testid="policy-budget-kind">
                  {presented.budgetKindLabel}
                </dd>
              </div>
              <div>
                <dt>Maximum per payment</dt>
                <dd data-testid="policy-per-payment">
                  {presented.perPaymentDisplay} USDC
                </dd>
              </div>
              <div>
                <dt>Payment network</dt>
                <dd data-testid="policy-payment-network">
                  {presented.networkLabel}
                </dd>
              </div>
              <div>
                <dt>Token</dt>
                <dd data-testid="policy-token">{presented.tokenLabel}</dd>
              </div>
              <div>
                <dt>Delegated authority</dt>
                <dd data-testid="policy-authorization">
                  Session delegate · payee-scoped
                </dd>
              </div>
              <div>
                <dt>Recipient scope</dt>
                <dd data-testid="policy-recipient-scope">
                  {shorten(policy.allowedPayTo)}
                </dd>
              </div>
              <div>
                <dt>Expiry</dt>
                <dd data-testid="policy-expiry">
                  {formatExpiry(policy.expiresAt)}
                </dd>
              </div>
              {presented.budgetKind === "periodic" ? (
                <div>
                  <dt>Period duration</dt>
                  <dd data-testid="policy-period-duration">
                    {policy.periodDurationSeconds
                      ? `${policy.periodDurationSeconds}s`
                      : "—"}
                  </dd>
                </div>
              ) : null}
            </dl>

            <p className="sp-lock-note">
              <span className="sp-lock-icon" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                  <rect
                    x="5"
                    y="10"
                    width="14"
                    height="10"
                    rx="2"
                    stroke="currentColor"
                    strokeWidth="1.7"
                  />
                  <path
                    d="M8 10V7a4 4 0 018 0v3"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
              This page shows permission allowance, not wallet balance.
            </p>

            <div className="sp-details-actions">
              <button
                type="button"
                className="btn-primary"
                data-testid="open-replace-policy"
                disabled={pending || presented.statusLabel === "Pending confirmation"}
                onClick={openReplaceDialog}
              >
                Replace policy
              </button>
              <button
                type="button"
                className="btn sp-btn-revoke"
                data-testid="open-revoke-policy"
                disabled={
                  pending ||
                  !policy.active ||
                  presented.statusLabel === "Pending confirmation"
                }
                onClick={() => {
                  setError(null);
                  setRevokeOpen(true);
                }}
              >
                Revoke policy
              </button>
            </div>
          </section>
        </>
      ) : (
        <section
          className="card sp-autonomous-card"
          data-testid="spending-policies-overview"
        >
          <div
            className="spending-summary-empty"
            data-testid="spending-policy-empty"
          >
            <div className="sp-autonomous-header">
              <div className="sp-autonomous-title">
                <span className="sp-shield-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3z"
                      fill="currentColor"
                    />
                  </svg>
                </span>
                <div>
                  <strong>Autonomous spending</strong>
                  <p>Smart contract enforced</p>
                </div>
              </div>
              <span
                className="status-pill status-pill-inactive"
                data-testid="policy-status"
              >
                Inactive
              </span>
            </div>
            <p className="sp-empty-copy">
              No spending policy yet. Create one to arm Autonomous on Hire.
            </p>
            <div className="sp-details-actions">
              <button
                type="button"
                className="btn-primary"
                data-testid="open-create-policy"
                disabled={pending}
                onClick={openCreateDialog}
              >
                Create policy
              </button>
              <button
                type="button"
                className="btn secondary"
                data-testid="sync-spending-policy"
                disabled={pending}
                onClick={syncNow}
              >
                Sync now
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Compat aliases for suite / automation selectors */}
      <div className="sr-only" aria-hidden="true">
        <button
          type="button"
          data-testid="create-spending-policy"
          tabIndex={-1}
          onClick={openCreateDialog}
        />
        <button
          type="button"
          data-testid="replace-spending-policy"
          tabIndex={-1}
          onClick={openReplaceDialog}
        />
        <button
          type="button"
          data-testid="revoke-spending-policy"
          tabIndex={-1}
          onClick={() => {
            setError(null);
            setRevokeOpen(true);
          }}
        />
        <span data-testid="spending-policies-form">dialog-driven</span>
        <span data-testid="policy-max-per-human">{maxPerHuman}</span>
        <span data-testid="policy-ceiling-human">{ceilingHuman}</span>
        <span data-testid="spending-auto-sync">
          {lastSyncedAt ? `auto-sync ${lastSyncedAt}` : "auto-sync pending"}
        </span>
      </div>

      {statusNote ? (
        <p
          className="payment-mode-status"
          data-testid="spending-policies-status"
          role="status"
        >
          {statusNote}
        </p>
      ) : null}
      {txNote ? (
        <p className="discreet-meta" data-testid="spending-policies-tx-note">
          {txNote}
        </p>
      ) : null}
      {error && !dialog && !revokeOpen ? (
        <p
          className="payment-mode-blocked"
          data-testid="spending-policies-error"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <section className="card spending-policies-activity">
        <button
          type="button"
          className="advanced-toggle"
          data-testid="activity-toggle"
          aria-expanded={activityOpen}
          onClick={() => setActivityOpen((v) => !v)}
        >
          {activityOpen ? "Hide activity" : "Show activity"}
        </button>
        {activityOpen ? (
          <div data-testid="spending-policies-activity">
            <h2>Activity</h2>
            <p className="section-lede">
              Create, replace, revoke, and settle events from this local demo.
              Local tx notes only — not BaseScan.
            </p>
            {activity.length === 0 ? (
              <p data-testid="spending-activity-empty">No activity yet.</p>
            ) : (
              <ul
                className="spending-activity-list"
                data-testid="spending-activity-list"
              >
                {activity.map((row) => (
                  <li key={row.id} data-testid="spending-activity-row">
                    <strong>{activityTitle(row.kind)}</strong>
                    <span className="discreet-meta">
                      {" "}
                      ·{" "}
                      {new Date(row.atIso).toLocaleString("en-US", {
                        timeZone: "Asia/Shanghai",
                      })}{" "}
                      Asia/Shanghai
                    </span>
                    <p>{row.summary}</p>
                    {row.txHash ? (
                      <p className="discreet-meta">
                        Local tx {shorten(row.txHash, 12)}
                      </p>
                    ) : null}
                    {row.amountAtomic ? (
                      <p className="discreet-meta">
                        Amount {formatMockUsdcAtomic(row.amountAtomic)}
                        {row.remainingAtomic
                          ? ` · remaining ${formatMockUsdcAtomic(row.remainingAtomic)}`
                          : ""}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <span className="sr-only" data-testid="spending-policies-activity">
            activity collapsed
          </span>
        )}
      </section>

      <section className="card spending-policies-advanced">
        <button
          type="button"
          className="advanced-toggle"
          data-testid="advanced-toggle"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((v) => !v)}
        >
          {advancedOpen ? "Hide advanced details" : "Show advanced details"}
        </button>
        {advancedOpen ? (
          <div
            className="advanced-panel"
            data-testid="spending-policies-advanced"
          >
            <p className="discreet-meta">
              Technical identifiers for local debugging. Not required for normal
              use.
            </p>
            {policy ? (
              <ul>
                <li data-testid="policy-id">
                  Policy id: {shorten(policy.policyId, 12)}
                </li>
                <li data-testid="policy-manager">
                  Manager: {shorten(policy.managerAddress)}
                </li>
                <li>Delegate: {shorten(policy.delegate)}</li>
                <li>Asset: {shorten(policy.asset)}</li>
                <li>Chain id: {policy.chainId}</li>
                <li>Budget kind: {policy.budgetKind ?? "lifetime-local-demo"}</li>
              </ul>
            ) : (
              <p className="discreet-meta">No policy bound yet.</p>
            )}
            {devDetails && policy ? (
              <div data-testid="policy-dev-details">
                <p className="discreet-meta">
                  Developer details (?dev=1) — raw identifiers only.
                </p>
                <ul>
                  <li>Full policy id: {policy.policyId}</li>
                  <li>Owner: {policy.owner}</li>
                  <li>Delegate: {policy.delegate}</li>
                  <li>Manager: {policy.managerAddress}</li>
                  <li>Allowed payTo: {policy.allowedPayTo}</li>
                  <li>Asset: {policy.asset}</li>
                  <li>active(raw): {String(policy.active)}</li>
                  <li>remainingAvailability: {policy.remainingAvailability}</li>
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {dialog ? (
        <div
          className="modal-backdrop"
          data-testid="spending-policy-dialog"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !pending) setDialog(null);
          }}
        >
          <div
            className="modal-card sp-policy-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="spending-policy-dialog-title"
            data-dialog={dialog}
          >
            <div className="sp-dialog-header">
              <h2 id="spending-policy-dialog-title">
                {dialog === "create"
                  ? "Create spending policy"
                  : "Replace spending policy"}
              </h2>
              <button
                type="button"
                className="sp-dialog-close"
                aria-label="Close"
                data-testid="close-spending-policy-dialog"
                disabled={pending}
                onClick={() => setDialog(null)}
              >
                ×
              </button>
            </div>
            <p className="sp-dialog-lede">
              Local demo uses a lifetime-aggregate ceiling (not a MetaMask
              periodic parent). Wallet balance is separate from permission
              allowance.
            </p>

            <label className="sp-dialog-field">
              <span>Lifetime ceiling</span>
              <div className="sp-input-with-suffix">
                <input
                  data-testid="dialog-policy-ceiling-human"
                  inputMode="decimal"
                  value={ceilingHuman}
                  disabled={pending}
                  onChange={(e) => setCeilingHuman(e.target.value)}
                />
                <span className="sp-input-suffix">USDC</span>
              </div>
            </label>

            <label className="sp-dialog-field">
              <span>Maximum per payment</span>
              <div className="sp-input-with-suffix">
                <input
                  data-testid="dialog-policy-max-per-human"
                  inputMode="decimal"
                  value={maxPerHuman}
                  disabled={pending}
                  onChange={(e) => setMaxPerHuman(e.target.value)}
                />
                <span className="sp-input-suffix">USDC</span>
              </div>
            </label>

            <label className="sp-dialog-field">
              <span>Validity / expiry duration</span>
              <select
                data-testid="dialog-policy-duration"
                value={ttlSeconds}
                disabled={pending}
                onChange={(e) => setTtlSeconds(Number(e.target.value))}
              >
                {POLICY_DURATION_OPTIONS.map((opt) => (
                  <option key={opt.seconds} value={opt.seconds}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <div
              className="sp-network-box"
              data-testid="dialog-network-box"
            >
              <span className="sp-network-box-label">Network</span>
              <strong>Local Anvil · Mock USDC</strong>
            </div>

            {dialog === "replace" ? (
              <p className="sp-dialog-note" data-testid="dialog-replace-note">
                Safe replacement: the existing managed permission is revoked
                before the new one becomes active. This is not a second stacked
                parent and not a silent budget “update” that keeps both alive.
                If replacement fails, the earlier permission is preserved when
                possible.
              </p>
            ) : (
              <p className="sp-dialog-note" data-testid="dialog-create-note">
                Creates one AgentHire-managed lifetime-local-demo permission on
                Local Anvil. A second overlapping create is blocked — use
                Replace instead. AgentHire cannot revoke unknown external
                permissions.
              </p>
            )}

            {error ? (
              <p
                className="payment-mode-blocked"
                data-testid="spending-policies-error"
                role="alert"
              >
                {error}
              </p>
            ) : null}

            <div className="modal-actions sp-dialog-actions">
              <button
                type="button"
                className="btn secondary"
                disabled={pending}
                onClick={() => setDialog(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                data-testid={
                  dialog === "create"
                    ? "confirm-create-spending-policy"
                    : "confirm-replace-spending-policy"
                }
                disabled={pending}
                onClick={dialog === "create" ? createPolicy : replacePolicy}
              >
                {dialog === "create" ? "Create policy" : "Replace policy"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {revokeOpen ? (
        <div
          className="modal-backdrop"
          data-testid="revoke-confirm-dialog"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !pending) setRevokeOpen(false);
          }}
        >
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="revoke-dialog-title"
          >
            <h2 id="revoke-dialog-title">Revoke spending policy?</h2>
            <p className="section-lede" data-testid="revoke-explain">
              Revocation uses owner-controlled local smart-account / manager
              authority on Anvil. It prevents future autonomous redemptions
              under this permission. Settled payments are not reversed.
              Outstanding leaves (if any on MetaMask Option B) would also lose
              parent authority when a parent is revoked — this local demo
              revokes the managed policy itself. Status stays Pending
              confirmation until on-chain inactivity is verified; failure
              preserves the prior policy. Framework privileged re-enable is
              possible — irrevocability is not promised.
            </p>
            {error ? (
              <p
                className="payment-mode-blocked"
                data-testid="spending-policies-error"
                role="alert"
              >
                {error}
              </p>
            ) : null}
            <div className="modal-actions">
              <button
                type="button"
                className="btn secondary"
                disabled={pending}
                onClick={() => setRevokeOpen(false)}
              >
                Keep policy
              </button>
              <button
                type="button"
                className="btn sp-btn-revoke"
                data-testid="confirm-revoke-spending-policy"
                disabled={pending}
                onClick={revokePolicy}
              >
                Revoke policy
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
