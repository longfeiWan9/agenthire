"use client";

/**
 * D14.3-C — Product Spending Policies page.
 * Summary card (available budget + progress), Create/Replace dialogs,
 * Revoke confirm, auto sync, activity, advanced expandable.
 * Product copy only — human budget labels; engineering jargon stays out of UI.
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
  LOCAL_DEMO_HONEST_COPY,
  LOCAL_DEMO_NETWORK_LABEL,
} from "../src/payment/autonomous/humanize.ts";

function shorten(value: string | null | undefined, left = 10): string {
  if (!value) return "—";
  if (value.length <= left + 4) return value;
  return `${value.slice(0, left)}…${value.slice(-4)}`;
}

function budgetProgress(policy: {
  remainingAtomic: string;
  aggregateCeilingAtomic: string;
  spentAtomic: string;
}): {
  pct: number;
  remainingLabel: string;
  totalLabel: string;
  spentLabel: string;
} {
  const remaining = BigInt(policy.remainingAtomic || "0");
  const total = BigInt(policy.aggregateCeilingAtomic || "0");
  const spent = BigInt(policy.spentAtomic || "0");
  const pct =
    total > 0n
      ? Math.min(100, Math.max(0, Number((remaining * 10000n) / total) / 100))
      : 0;
  return {
    pct,
    remainingLabel: formatMockUsdcAtomic(remaining),
    totalLabel: formatMockUsdcAtomic(total),
    spentLabel: formatMockUsdcAtomic(spent),
  };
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

export function SpendingPoliciesPage() {
  const [prefs, setPrefs] = useState<SpendingPreferencesRecord | null>(null);
  const [activity, setActivity] = useState<SpendingActivityRecord[]>([]);
  const [maxPerHuman, setMaxPerHuman] = useState("0.002");
  const [ceilingHuman, setCeilingHuman] = useState("0.003");
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [txNote, setTxNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<DialogMode>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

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
        formatMockUsdcAtomic(policy.maxPerPaymentAtomic).replace(" USDC", ""),
      );
      setCeilingHuman(
        formatMockUsdcAtomic(policy.aggregateCeilingAtomic).replace(
          " USDC",
          "",
        ),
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
  const progress = policy ? budgetProgress(policy) : null;

  function createPolicy() {
    setError(null);
    setStatusNote(null);
    setTxNote(null);
    startTransition(() => {
      void actionCreateLocalSpendingPolicy({
        maxPerPaymentHuman: maxPerHuman,
        aggregateCeilingHuman: ceilingHuman,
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
          "Policy revoked. Further autonomous settles will be blocked.",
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
    setDialog("create");
  }

  function openReplaceDialog() {
    setError(null);
    if (policy) {
      setMaxPerHuman(
        formatMockUsdcAtomic(policy.maxPerPaymentAtomic).replace(" USDC", ""),
      );
      setCeilingHuman(
        formatMockUsdcAtomic(policy.aggregateCeilingAtomic).replace(
          " USDC",
          "",
        ),
      );
    }
    setDialog("replace");
  }

  return (
    <div className="spending-policies-page" data-testid="spending-policies-page">
      <header className="page-heading spending-policies-hero">
        <h1>Spending Policies</h1>
        <p className="lede">
          Set a spending budget once. Eligible Autonomous hires settle under
          that budget without a per-hire owner signature.
        </p>
        <p className="page-honesty" data-testid="local-demo-badge">
          {LOCAL_DEMO_HONEST_COPY}
        </p>
        <p className="page-network" data-testid="network-label">
          Network: <strong>{LOCAL_DEMO_NETWORK_LABEL}</strong>
        </p>
      </header>

      <section
        className="card spending-summary-card"
        data-testid="spending-policies-overview"
      >
        {policy && progress ? (
          <>
            <div className="spending-summary-top">
              <div>
                <p className="spending-summary-kicker">Available budget</p>
                <p
                  className="spending-summary-available"
                  data-testid="policy-remaining"
                >
                  {progress.remainingLabel}
                </p>
                <p className="spending-summary-meta">
                  of {progress.totalLabel} total · spent {progress.spentLabel}
                </p>
              </div>
              <span
                className={
                  policy.active
                    ? "status-pill status-pill-active"
                    : "status-pill status-pill-inactive"
                }
                data-testid="policy-status"
              >
                {policy.active ? "Active" : "Inactive"}
              </span>
            </div>
            <div
              className="budget-progress"
              data-testid="budget-progress"
              role="meter"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress.pct)}
              aria-label="Available budget remaining"
            >
              <div
                className="budget-progress-fill"
                style={{ width: `${progress.pct}%` }}
              />
            </div>
            <ul className="spending-summary-stats">
              <li data-testid="policy-ceiling">
                Total budget: {progress.totalLabel}
              </li>
              <li data-testid="policy-per-payment">
                Per payment max:{" "}
                {formatMockUsdcAtomic(policy.maxPerPaymentAtomic)}
              </li>
              <li data-testid="policy-spent">Spent: {progress.spentLabel}</li>
            </ul>
            <div className="spending-summary-actions">
              <button
                type="button"
                className="btn-primary"
                data-testid="open-replace-policy"
                disabled={pending}
                onClick={openReplaceDialog}
              >
                Replace policy
              </button>
              <button
                type="button"
                className="btn secondary"
                data-testid="open-revoke-policy"
                disabled={pending || !policy.active}
                onClick={() => {
                  setError(null);
                  setRevokeOpen(true);
                }}
              >
                Revoke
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
          </>
        ) : (
          <div
            className="spending-summary-empty"
            data-testid="spending-policy-empty"
          >
            <p className="spending-summary-kicker">Available budget</p>
            <p className="spending-summary-available">No policy yet</p>
            <p className="spending-summary-meta">
              Create a spending policy to arm Autonomous on Hire.
            </p>
            <div className="spending-summary-actions">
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
        )}
        {lastSyncedAt ? (
          <p className="discreet-meta" data-testid="spending-auto-sync">
            Auto-sync on · last updated{" "}
            {new Date(lastSyncedAt).toLocaleString("en-US", {
              timeZone: "Asia/Shanghai",
            })}{" "}
            Asia/Shanghai
          </p>
        ) : null}
      </section>

      {/* Compat aliases for suite selectors that still name create/replace/revoke */}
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

      <section
        className="card spending-policies-activity"
        data-testid="spending-policies-activity"
      >
        <h2>Activity</h2>
        <p className="section-lede">
          Create, replace, revoke, and settle events from this local demo.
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
              </ul>
            ) : (
              <p className="discreet-meta">No policy bound yet.</p>
            )}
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
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="spending-policy-dialog-title"
          >
            <h2 id="spending-policy-dialog-title">
              {dialog === "create"
                ? "Create spending policy"
                : "Replace spending policy"}
            </h2>
            <p className="section-lede">
              Amounts are mock USDC on the local demo network. Replacing creates
              a fresh budget for Autonomous hires.
            </p>
            <label className="field-label">
              <span>Per payment max (USDC)</span>
              <input
                data-testid="dialog-policy-max-per-human"
                inputMode="decimal"
                value={maxPerHuman}
                disabled={pending}
                onChange={(e) => setMaxPerHuman(e.target.value)}
              />
            </label>
            <label className="field-label">
              <span>Total budget (USDC)</span>
              <input
                data-testid="dialog-policy-ceiling-human"
                inputMode="decimal"
                value={ceilingHuman}
                disabled={pending}
                onChange={(e) => setCeilingHuman(e.target.value)}
              />
            </label>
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
            <p className="section-lede">
              Autonomous hires will stop settling until you create a new policy.
              This cannot be undone for the current budget.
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
                className="btn-primary"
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
