"use client";

/**
 * D14.3-B — Product Spending Policies page.
 * Authoritative local create / view / replace / revoke / activity via
 * SpendingPolicyDelegationManager + MockERC20 on Local Anvil.
 * Not a relocated engineering dashed panel.
 */

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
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
import type { LocalDemoStackSnapshot } from "../src/payment/autonomous/local-demo-runtime.ts";
import {
  formatMockUsdcAtomic,
  LOCAL_ANVIL_PRODUCT_LABEL,
  LOCAL_DEMO_HONEST_COPY,
} from "../src/payment/autonomous/humanize.ts";

function shorten(value: string | null | undefined, left = 10): string {
  if (!value) return "—";
  if (value.length <= left + 4) return value;
  return `${value.slice(0, left)}…${value.slice(-4)}`;
}

export function SpendingPoliciesPage() {
  const [prefs, setPrefs] = useState<SpendingPreferencesRecord | null>(null);
  const [activity, setActivity] = useState<SpendingActivityRecord[]>([]);
  const [stack, setStack] = useState<LocalDemoStackSnapshot | null>(null);
  const [maxPerHuman, setMaxPerHuman] = useState("0.002");
  const [ceilingHuman, setCeilingHuman] = useState("0.003");
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [txNote, setTxNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function refresh() {
    return Promise.all([
      actionGetSpendingPreferences(),
      actionGetSpendingActivity(),
    ]).then(([prefsRes, activityRes]) => {
      setPrefs(prefsRes.preferences);
      setActivity(activityRes.records);
      if (prefsRes.preferences.policy) {
        setMaxPerHuman(
          formatMockUsdcAtomic(prefsRes.preferences.policy.maxPerPaymentAtomic)
            .replace(" USDC", ""),
        );
        setCeilingHuman(
          formatMockUsdcAtomic(
            prefsRes.preferences.policy.aggregateCeilingAtomic,
          ).replace(" USDC", ""),
        );
      }
    });
  }

  useEffect(() => {
    let cancelled = false;
    void refresh().then(() => {
      if (cancelled) return;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const policy = prefs?.policy ?? null;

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
        setStack(res.stack);
        setTxNote(res.txNote);
        setStatusNote(
          "Spending policy created on Local Anvil. Autonomous mode is armed.",
        );
        void actionGetSpendingActivity().then((a) => setActivity(a.records));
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
        setStack(res.stack);
        setTxNote(res.txNote);
        setStatusNote(
          res.revokedPrevious
            ? "Previous policy revoked and replaced with a new budget."
            : "Spending policy replaced with a new budget.",
        );
        void actionGetSpendingActivity().then((a) => setActivity(a.records));
      });
    });
  }

  function viewPolicy() {
    setError(null);
    setStatusNote(null);
    setTxNote(null);
    startTransition(() => {
      void actionRefreshLocalSpendingPolicy().then((res) => {
        if (!res.ok) {
          setError(res.error);
          setPrefs(res.preferences);
          return;
        }
        setPrefs(res.preferences);
        setStack(res.stack);
        setStatusNote("Refreshed on-chain policy snapshot from Local Anvil.");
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
          "Policy revoked on-chain. Further autonomous settles must reject.",
        );
        void actionGetSpendingActivity().then((a) => setActivity(a.records));
      });
    });
  }

  return (
    <div className="spending-policies-page" data-testid="spending-policies-page">
      <section className="hero spending-policies-hero">
        <p className="eyebrow" data-testid="spending-policies-eyebrow">
          Wallet · Spending Policies
        </p>
        <h1>Spending Policies</h1>
        <p className="lede">
          Set a bounded local spending policy once. Eligible Autonomous hires
          settle under the contract without a per-hire owner signature.
        </p>
        <p className="payment-mode-local-badge" data-testid="local-demo-badge">
          {LOCAL_DEMO_HONEST_COPY}
        </p>
        <p className="payment-mode-network-label" data-testid="network-label">
          Network: <strong>{LOCAL_ANVIL_PRODUCT_LABEL}</strong>
        </p>
      </section>

      <section
        className="panel spending-policies-overview"
        data-testid="spending-policies-overview"
      >
        <h2>Overview</h2>
        {policy ? (
          <div
            className="spending-policy-summary"
            data-testid="spending-policy-summary"
          >
            <p>
              <strong>Status</strong>{" "}
              <span data-testid="policy-status">
                {policy.active ? "Active" : "Inactive / revoked"}
              </span>
            </p>
            <ul>
              <li data-testid="policy-remaining">
                Remaining: {formatMockUsdcAtomic(policy.remainingAtomic)}
              </li>
              <li data-testid="policy-ceiling">
                Aggregate ceiling:{" "}
                {formatMockUsdcAtomic(policy.aggregateCeilingAtomic)}
              </li>
              <li data-testid="policy-per-payment">
                Max per payment:{" "}
                {formatMockUsdcAtomic(policy.maxPerPaymentAtomic)}
              </li>
              <li data-testid="policy-spent">
                Spent: {formatMockUsdcAtomic(policy.spentAtomic)}
              </li>
              <li data-testid="policy-id">
                Policy id: {shorten(policy.policyId, 12)}
              </li>
              <li data-testid="policy-manager">
                Manager: {shorten(policy.managerAddress)}
              </li>
            </ul>
            <p className="discreet-meta">
              Mock USDC on Local Anvil — not BaseScan.{" "}
              <Link href="/hire">Back to Hire</Link>
            </p>
          </div>
        ) : (
          <p data-testid="spending-policy-empty">
            No spending policy yet. Create one below to arm Autonomous on Hire.
          </p>
        )}
        {stack ? (
          <p className="discreet-meta" data-testid="local-stack-summary">
            Stack ready · token {shorten(stack.token)} · manager{" "}
            {shorten(stack.manager)} · RPC {stack.rpcUrl}
          </p>
        ) : null}
      </section>

      <section
        className="panel spending-policies-form"
        data-testid="spending-policies-form"
      >
        <h2>{policy ? "Replace policy" : "Create policy"}</h2>
        <p>
          Amounts are human-readable mock USDC. Creating or replacing talks to
          the local SpendingPolicyDelegationManager (auto-ensures Anvil stack).
        </p>
        <label className="local-demo-field">
          <span>Max per payment (USDC)</span>
          <input
            data-testid="policy-max-per-human"
            inputMode="decimal"
            value={maxPerHuman}
            disabled={pending}
            onChange={(e) => setMaxPerHuman(e.target.value)}
          />
        </label>
        <label className="local-demo-field">
          <span>Aggregate ceiling (USDC)</span>
          <input
            data-testid="policy-ceiling-human"
            inputMode="decimal"
            value={ceilingHuman}
            disabled={pending}
            onChange={(e) => setCeilingHuman(e.target.value)}
          />
        </label>
        <div className="local-demo-actions">
          <button
            type="button"
            className="btn-primary"
            data-testid="create-spending-policy"
            disabled={pending}
            onClick={createPolicy}
          >
            Create policy
          </button>
          <button
            type="button"
            className="btn-secondary"
            data-testid="view-spending-policy"
            disabled={pending || !policy}
            onClick={viewPolicy}
          >
            View / refresh
          </button>
          <button
            type="button"
            className="btn-secondary"
            data-testid="replace-spending-policy"
            disabled={pending}
            onClick={replacePolicy}
          >
            Replace policy
          </button>
          <button
            type="button"
            className="btn-secondary"
            data-testid="revoke-spending-policy"
            disabled={pending || !policy}
            onClick={revokePolicy}
          >
            Revoke policy
          </button>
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
        {error ? (
          <p
            className="payment-mode-blocked"
            data-testid="spending-policies-error"
            role="alert"
          >
            {error}
          </p>
        ) : null}
      </section>

      <section
        className="panel spending-policies-activity"
        data-testid="spending-policies-activity"
      >
        <h2>Activity</h2>
        <p>From real local create / replace / revoke / settle records.</p>
        {activity.length === 0 ? (
          <p data-testid="spending-activity-empty">No activity yet.</p>
        ) : (
          <ul className="spending-activity-list" data-testid="spending-activity-list">
            {activity.map((row) => (
              <li key={row.id} data-testid="spending-activity-row">
                <strong>{row.kind.replace(/_/g, " ")}</strong>
                <span className="discreet-meta">
                  {" "}
                  · {new Date(row.atIso).toLocaleString("en-US", {
                    timeZone: "Asia/Shanghai",
                  })}{" "}
                  Asia/Shanghai
                </span>
                <p>{row.summary}</p>
                {row.txHash ? (
                  <p className="discreet-meta">
                    Local tx {shorten(row.txHash, 12)} (not BaseScan)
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
    </div>
  );
}
