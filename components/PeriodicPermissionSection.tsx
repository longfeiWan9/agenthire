"use client";

/**
 * D15.3-C2 — Primary periodic ERC-7710 lab permission UI for Spending Policies.
 * Preserves blue identity; no new top-level route. Local Anvil only.
 */

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  actionCreatePeriodicPermission,
  actionDevLabHireWithPeriodicPermission,
  actionGetPeriodicCreateReview,
  actionListPeriodicPermissions,
  actionRefreshPeriodicPermission,
  actionReplacePeriodicPermission,
  actionRevokePeriodicPermission,
  actionSelectPeriodicPermission,
} from "../src/ui/browser-x402-actions.ts";
import type { PeriodicProductPermissionRecord } from "../src/payment/autonomous/periodic-product-types.ts";
import { formatUsdcAtomic } from "../src/payment/autonomous/policy-presentation.ts";

function statusLabel(p: PeriodicProductPermissionRecord): string {
  if (p.pendingConfirmation) return "Pending confirmation";
  switch (p.status) {
    case "active":
      return "Active";
    case "exhausted":
      return "Exhausted";
    case "pending":
      return "Pending confirmation";
    case "revoked":
      return "Revoked";
    case "expired":
      return "Expired";
    case "unverified":
    case "replacement-failed":
      return "Unverified";
    default:
      return "Unverified";
  }
}

function pillClass(label: string): string {
  if (label === "Active") return "status-pill status-pill-active";
  if (label === "Pending confirmation") return "status-pill status-pill-pending";
  if (label === "Unverified") return "status-pill status-pill-unverified";
  return "status-pill status-pill-inactive";
}

function formatExpiry(unix: number): string {
  return new Date(unix * 1000).toLocaleString("en-US", {
    timeZone: "Asia/Shanghai",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function hoursLabel(seconds: number): string {
  const h = Math.max(1, Math.round(seconds / 3600));
  return `${h} hour${h === 1 ? "" : "s"}`;
}

type Props = {
  readonly devMode: boolean;
};

export function PeriodicPermissionSection({ devMode }: Props) {
  const [permissions, setPermissions] = useState<
    PeriodicProductPermissionRecord[]
  >([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [periodAmount, setPeriodAmount] = useState("0.003");
  const [perPayment, setPerPayment] = useState("0.002");
  const [periodDuration, setPeriodDuration] = useState(86_400);
  const [ttlSeconds, setTtlSeconds] = useState(3_600);
  const [reviewLines, setReviewLines] = useState<string[]>([]);
  const [dialog, setDialog] = useState<"create" | "replace" | "revoke" | null>(
    null,
  );
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [labNote, setLabNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await actionListPeriodicPermissions();
    setPermissions(res.store.permissions);
    setSelectedId(res.store.selectedPermissionId);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selected =
    permissions.find((p) => p.id === selectedId) ??
    permissions.find((p) => p.status === "active") ??
    permissions[0] ??
    null;

  function openCreate() {
    setError(null);
    startTransition(() => {
      void actionGetPeriodicCreateReview({
        periodAmountHuman: periodAmount,
        perPaymentHuman: perPayment,
        periodDurationSeconds: periodDuration,
        ttlSeconds,
      }).then((res) => {
        setReviewLines([...res.review.lines]);
        setDialog("create");
      });
    });
  }

  function confirmCreate() {
    setError(null);
    startTransition(() => {
      void actionCreatePeriodicPermission({
        periodAmountHuman: periodAmount,
        perPaymentHuman: perPayment,
        periodDurationSeconds: periodDuration,
        ttlSeconds,
      }).then((res) => {
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setPermissions(res.store.permissions);
        setSelectedId(res.store.selectedPermissionId);
        setStatusNote(
          "Periodic permission active after local owner-signature verification. Off-chain delegation signed; no on-chain registration tx required.",
        );
        setDialog(null);
      });
    });
  }

  function confirmReplace() {
    if (!selected) return;
    setError(null);
    startTransition(() => {
      void actionReplacePeriodicPermission({
        existingId: selected.id,
        periodAmountHuman: periodAmount,
        perPaymentHuman: perPayment,
        periodDurationSeconds: periodDuration,
        ttlSeconds,
      }).then((res) => {
        if (!res.ok) {
          setError(res.error);
          if (res.store) setPermissions(res.store.permissions);
          return;
        }
        setPermissions(res.store.permissions);
        setSelectedId(res.store.selectedPermissionId);
        setStatusNote("Periodic permission replaced after verified revoke + new issuance.");
        setDialog(null);
      });
    });
  }

  function confirmRevoke() {
    if (!selected) return;
    setError(null);
    startTransition(() => {
      void actionRevokePeriodicPermission({ permissionId: selected.id }).then(
        (res) => {
          if (!res.ok) {
            setError(res.error);
            if (res.store) setPermissions(res.store.permissions);
            return;
          }
          setPermissions(res.store.permissions);
          setStatusNote(
            "Periodic permission revoked after verified owner UserOp. Settled payments are not reversed.",
          );
          setDialog(null);
        },
      );
    });
  }

  function syncSelected() {
    if (!selected) return;
    startTransition(() => {
      void actionRefreshPeriodicPermission({ permissionId: selected.id }).then(
        (res) => {
          if (!res.ok) {
            setError(res.error);
            setPermissions(res.store.permissions);
            return;
          }
          setPermissions(res.store.permissions);
          setStatusNote("Synced current-period allowance from period enforcer.");
        },
      );
    });
  }

  function runDevLabHire() {
    if (!selected || !devMode) return;
    setLabNote(null);
    setError(null);
    startTransition(() => {
      void actionSelectPeriodicPermission({ permissionId: selected.id }).then(
        () =>
          actionDevLabHireWithPeriodicPermission({
            permissionId: selected.id,
            amountHuman: "0.001",
            acknowledgeGateClosed: true,
            unlockDevLab: true,
          }).then((res) => {
            if (!res.ok) {
              setError(res.error);
              if (res.store) setPermissions(res.store.permissions);
              return;
            }
            setPermissions(res.store.permissions);
            setLabNote(
              `Lab hire settled via ${res.sellerLabel}. Tx ${res.hire.settle.txHash.slice(0, 12)}… Remaining ${res.permission.remainingAtomic ?? "—"} atomic.`,
            );
          }),
      );
    });
  }

  const label = selected ? statusLabel(selected) : "Inactive";
  const remainingDisplay =
    selected?.remainingAvailability === "verified" && selected.remainingAtomic
      ? formatUsdcAtomic(BigInt(selected.remainingAtomic))
      : "Unavailable";
  const spentDisplay =
    selected?.spentInCurrentPeriodAtomic != null
      ? formatUsdcAtomic(BigInt(selected.spentInCurrentPeriodAtomic))
      : "—";
  const periodAmountDisplay = selected
    ? formatUsdcAtomic(BigInt(selected.periodAmountAtomic))
    : "—";

  return (
    <section
      className="card sp-autonomous-card"
      data-testid="periodic-permission-section"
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
            <strong data-testid="periodic-permission-title">
              Agent spending permission
            </strong>
            <p>Periodic · MetaMask ERC-7710 lab (Local Anvil)</p>
          </div>
        </div>
        <span className={pillClass(label)} data-testid="periodic-status">
          {label === "Active" ? (
            <>
              <span aria-hidden="true">✓</span> Active
            </>
          ) : (
            label
          )}
        </span>
      </div>

      {selected ? (
        <>
          <dl className="sp-details-grid" data-testid="periodic-details">
            <div>
              <dt>Type</dt>
              <dd data-testid="periodic-type">Periodic</dd>
            </div>
            <div>
              <dt>Allowance</dt>
              <dd data-testid="periodic-allowance">
                {periodAmountDisplay} mock USDC per{" "}
                {hoursLabel(selected.periodDurationSeconds)}
              </dd>
            </div>
            <div>
              <dt>Current period</dt>
              <dd data-testid="periodic-window">
                {selected.currentPeriodStartUnix && selected.currentPeriodEndUnix
                  ? `${formatExpiry(selected.currentPeriodStartUnix)} → ${formatExpiry(selected.currentPeriodEndUnix)}`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Spent this period</dt>
              <dd data-testid="periodic-spent">{spentDisplay}</dd>
            </div>
            <div>
              <dt>Remaining</dt>
              <dd data-testid="periodic-remaining">{remainingDisplay}</dd>
            </div>
            <div>
              <dt>Per-payment maximum</dt>
              <dd data-testid="periodic-per-payment">
                {formatUsdcAtomic(BigInt(selected.perPaymentMaxAtomic))} USDC
                <span className="sp-guarantee-copy">
                  {" "}
                  App + leaf check (not the parent period enforcer). On-chain
                  parent ceiling is the period allowance above.
                </span>
              </dd>
            </div>
            <div>
              <dt>Expires</dt>
              <dd data-testid="periodic-expiry">
                {formatExpiry(selected.expiresAtUnix)}
              </dd>
            </div>
            <div>
              <dt>Scope</dt>
              <dd data-testid="periodic-scope">
                One parent permission, not a wallet-global budget
              </dd>
            </div>
          </dl>
          {selected.remainingAvailability === "unavailable" ? (
            <p className="sp-guarantee-copy" data-testid="periodic-unavailable">
              Remaining allowance unavailable / unverified
              {selected.remainingAvailabilityReason
                ? `: ${selected.remainingAvailabilityReason}`
                : "."}
            </p>
          ) : (
            <p className="sp-guarantee-copy">
              Permission-specific periodic limit on this smart account and
              delegated authority. Wallet balance is separate.
            </p>
          )}
          <div className="sp-details-actions">
            <button
              type="button"
              className="btn secondary"
              data-testid="periodic-view-details"
              disabled={pending}
              onClick={syncSelected}
            >
              View details
            </button>
            <button
              type="button"
              className="btn-primary"
              data-testid="periodic-open-replace"
              disabled={pending || selected.pendingConfirmation}
              onClick={() => {
                setReviewLines([]);
                setDialog("replace");
              }}
            >
              Replace
            </button>
            <button
              type="button"
              className="btn sp-btn-revoke"
              data-testid="periodic-open-revoke"
              disabled={
                pending ||
                selected.status === "revoked" ||
                selected.pendingConfirmation
              }
              onClick={() => setDialog("revoke")}
            >
              Revoke
            </button>
          </div>
          {devMode ? (
            <div className="sp-details-actions" data-testid="periodic-dev-lab">
              <button
                type="button"
                className="btn secondary"
                data-testid="periodic-dev-lab-hire"
                disabled={pending || selected.status !== "active"}
                onClick={runDevLabHire}
              >
                Dev lab hire (402 fixture)
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <div data-testid="periodic-empty">
          <p className="sp-empty-copy">
            No periodic permission yet. Create one on Local Anvil with mock USDC
            (public networks disabled).
          </p>
          <div className="sp-details-actions">
            <button
              type="button"
              className="btn-primary"
              data-testid="periodic-open-create"
              disabled={pending}
              onClick={openCreate}
            >
              Create periodic permission
            </button>
          </div>
        </div>
      )}

      {statusNote ? (
        <p className="payment-mode-status" role="status">
          {statusNote}
        </p>
      ) : null}
      {labNote ? (
        <p className="discreet-meta" data-testid="periodic-lab-note">
          {labNote}
        </p>
      ) : null}
      {error && !dialog ? (
        <p className="payment-mode-blocked" role="alert">
          {error}
        </p>
      ) : null}

      {dialog === "create" || dialog === "replace" ? (
        <div className="modal-backdrop" data-testid="periodic-dialog">
          <div className="modal-card sp-policy-dialog" role="dialog">
            <h2>
              {dialog === "create"
                ? "Create periodic permission"
                : "Replace periodic permission"}
            </h2>
            <p className="sp-dialog-lede">
              Network: Local Anvil · Token: Mock USDC (6 decimals) · Type:
              Periodic. Public networks disabled. Owner Hybrid SA signs the
              parent delegation locally — this is not MetaMask browser-wallet
              Base Sepolia integration.
            </p>
            <label className="sp-dialog-field">
              <span>Allowance per period</span>
              <input
                data-testid="periodic-dialog-amount"
                value={periodAmount}
                disabled={pending}
                onChange={(e) => setPeriodAmount(e.target.value)}
              />
            </label>
            <label className="sp-dialog-field">
              <span>Maximum per payment</span>
              <input
                data-testid="periodic-dialog-per-payment"
                value={perPayment}
                disabled={pending}
                onChange={(e) => setPerPayment(e.target.value)}
              />
            </label>
            <label className="sp-dialog-field">
              <span>Period duration</span>
              <select
                data-testid="periodic-dialog-duration"
                value={periodDuration}
                disabled={pending}
                onChange={(e) => setPeriodDuration(Number(e.target.value))}
              >
                <option value={3600}>1 hour</option>
                <option value={86_400}>24 hours</option>
              </select>
            </label>
            <label className="sp-dialog-field">
              <span>Expiration</span>
              <select
                data-testid="periodic-dialog-ttl"
                value={ttlSeconds}
                disabled={pending}
                onChange={(e) => setTtlSeconds(Number(e.target.value))}
              >
                <option value={3600}>1 hour</option>
                <option value={86_400}>24 hours</option>
              </select>
            </label>
            {reviewLines.length > 0 ? (
              <ul data-testid="periodic-review-lines">
                {reviewLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : null}
            {dialog === "replace" ? (
              <p className="sp-dialog-note">
                Old permission will be revoked via owner UserOp before the new
                one activates. If issuance fails after revoke, the UI reports
                replacement failed without inventing a restore.
              </p>
            ) : null}
            {error ? (
              <p className="payment-mode-blocked" role="alert">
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
                data-testid="periodic-confirm"
                disabled={pending}
                onClick={dialog === "create" ? confirmCreate : confirmReplace}
              >
                {dialog === "create" ? "Authorize locally" : "Replace"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {dialog === "revoke" ? (
        <div className="modal-backdrop" data-testid="periodic-revoke-dialog">
          <div className="modal-card" role="dialog">
            <h2>Revoke periodic permission?</h2>
            <p className="section-lede">
              Owner authorizes disableDelegation via Hybrid smart-account UserOp
              (no anvil impersonation). Future redemptions under this parent —
              including outstanding leaves — must fail. Settled payments are not
              reversed. Status stays Pending until verified disabled. Framework
              privileged re-enable is possible; irrevocability is not promised.
            </p>
            {error ? (
              <p className="payment-mode-blocked" role="alert">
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
                Keep permission
              </button>
              <button
                type="button"
                className="btn sp-btn-revoke"
                data-testid="periodic-confirm-revoke"
                disabled={pending}
                onClick={confirmRevoke}
              >
                Revoke
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {!selected ? null : (
        <button
          type="button"
          className="btn-primary"
          data-testid="periodic-open-create"
          style={{ display: "none" }}
          onClick={openCreate}
        />
      )}
    </section>
  );
}
