"use client";

/**
 * Autonomous Payments / Payment Policies product page (D18.4-D).
 * Current session vs history separation; empty metrics are dashes, never defaults.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import {
  actionMvpDisable,
  actionMvpGetSession,
  actionMvpRearmLiveSession,
} from "../src/ui/eip3009-mvp-actions.ts";
import { actionSetPaymentAuthorizationMode } from "../src/ui/browser-x402-actions.ts";
import {
  notifyMvpSessionChanged,
  notifyPaymentModeChanged,
} from "../src/ui/payment-mode-events.ts";
import type { MvpPublicSessionView } from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import type { Eip3009SessionProductRecord } from "../src/payment/autonomous/eip3009-session-product-types.ts";
import { formatUsdcAtomic } from "../src/payment/autonomous/mvp-session-budget.ts";
import { resolveActivationTtlSec } from "../src/payment/autonomous/mvp-session-duration.ts";
import {
  friendlyActionFailure,
  isStaleServerActionError,
} from "../src/ui/stale-server-action.ts";
import {
  PENDING_HIRE_STORAGE_KEY,
  type PendingHireSnapshot,
} from "../src/demo/conversational-demo-intents.ts";
import {
  AutonomousSetupWizard,
  type WizardStep,
} from "./AutonomousSetupWizard.tsx";

type UiSessionState =
  | "not_setup"
  | "unfunded"
  | "funded_inactive"
  | "active"
  | "completed"
  | "expired"
  | "disabled";

function formatUsdc(atomic: string): string {
  try {
    const n = formatUsdcAtomic(atomic);
    if (!n.includes(".")) return `${n}.000`;
    const [w, f = ""] = n.split(".");
    return `${w}.${f.padEnd(3, "0").slice(0, Math.max(3, f.length))}`;
  } catch {
    return "unavailable";
  }
}

function shortenId(value: string): string {
  if (value.length <= 12) return value;
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

function shortenAddress(value: string): string {
  if (value.length < 12) return value;
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

function deriveUiState(view: MvpPublicSessionView | null): UiSessionState {
  if (!view) return "not_setup";
  const { record, lifecyclePhase, ready } = view;
  if (!record.sessionId && !record.sessionAddress) return "not_setup";
  if (record.status === "completed") return "completed";
  if (lifecyclePhase === "expired") return "expired";
  if (
    record.status === "disabled" ||
    record.status === "disabled_uncertain" ||
    lifecyclePhase === "disabled"
  ) {
    return "disabled";
  }
  if (ready && record.signerRuntimeStatus === "armed") return "active";
  if (
    record.sessionAddress &&
    record.fundingStatus === "funded_confirmed" &&
    record.signerRuntimeStatus !== "armed"
  ) {
    return "funded_inactive";
  }
  if (record.sessionAddress) return "unfunded";
  return "not_setup";
}

function isTerminalState(state: UiSessionState): boolean {
  return (
    state === "completed" || state === "expired" || state === "disabled"
  );
}

function isCurrentApplicable(state: UiSessionState): boolean {
  return (
    state === "unfunded" ||
    state === "funded_inactive" ||
    state === "active"
  );
}

function statusChip(state: UiSessionState): {
  label: string;
  tone: "neutral" | "active" | "warning" | "done";
} {
  switch (state) {
    case "active":
      return { label: "Active", tone: "active" };
    case "completed":
      return { label: "Completed", tone: "done" };
    case "funded_inactive":
      return { label: "Awaiting activation", tone: "warning" };
    case "unfunded":
      return { label: "Awaiting funds", tone: "warning" };
    case "expired":
      return { label: "Expired", tone: "neutral" };
    case "disabled":
      return { label: "Revoked", tone: "neutral" };
    default:
      return { label: "No active session", tone: "neutral" };
  }
}

function remainingDurationLabel(
  view: MvpPublicSessionView | null,
  state: UiSessionState,
): string {
  if (!isCurrentApplicable(state) && state !== "not_setup") {
    if (state === "completed") return "Ended";
    if (state === "disabled") return "Revoked";
    if (state === "expired") return "Expired";
  }
  if (state === "not_setup") return "—";
  if (state === "unfunded" || state === "funded_inactive") {
    const ttl = resolveActivationTtlSec(view?.record.activationTtlSec);
    return `${Math.floor(ttl / 60)} min after activation`;
  }
  const expires = view?.record.expiresAtUnix;
  if (!expires) return "—";
  const left = expires - Math.floor(Date.now() / 1000);
  if (left <= 0) return "Expired";
  const mins = Math.max(1, Math.ceil(left / 60));
  return `${mins} min remaining`;
}

function friendlySellerResultLabel(label: string | null | undefined): string | null {
  if (!label) return null;
  const block = label.match(
    /eth_blockNumber\s*→\s*(0x[0-9a-fA-F]+)\s*\((\d+)\)/i,
  );
  if (block) return `Latest Base Sepolia block is ${block[2]}.`;
  const chain = label.match(
    /eth_chainId\s*→\s*(0x[0-9a-fA-F]+)\s*\((\d+)\)/i,
  );
  if (chain) return `Base Sepolia chain id is ${chain[2]}.`;
  if (/^\s*\{/.test(label) || /"jsonrpc"\s*:/.test(label)) {
    return "Service completed successfully.";
  }
  return label;
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

function sepoliaExplorerAddress(address: string): string {
  return `https://sepolia.basescan.org/address/${address}`;
}

export function AutonomousPaymentsPage() {
  const [view, setView] = useState<MvpPublicSessionView | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsReload, setNeedsReload] = useState(false);
  const [pendingHire, setPendingHire] = useState<PendingHireSnapshot | null>(
    null,
  );
  const [copied, setCopied] = useState<string | null>(null);
  const [history, setHistory] = useState<readonly Eip3009SessionProductRecord[]>(
    [],
  );
  const [pending, startTransition] = useTransition();

  const refresh = useCallback(() => {
    void actionMvpGetSession()
      .then((res) => {
        if (res.ok) {
          setView(res.data);
          return;
        }
        if (isStaleServerActionError(res.error)) {
          setError(friendlyActionFailure(res.error));
          setNeedsReload(true);
        }
      })
      .catch((err: unknown) => {
        if (isStaleServerActionError(err)) {
          setError(friendlyActionFailure(err));
          setNeedsReload(true);
        }
      });
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 10_000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(PENDING_HIRE_STORAGE_KEY);
      if (!raw) {
        setPendingHire(null);
        return;
      }
      const parsed = JSON.parse(raw) as PendingHireSnapshot;
      if (parsed?.version === 1 && parsed.userTask) {
        setPendingHire(parsed);
      }
    } catch {
      setPendingHire(null);
    }
  }, []);

  // Best-effort history from terminal current record only (no fabricated list).
  // Archives exist in runtime storage; browser cannot list them without an action.
  useEffect(() => {
    if (!view) {
      setHistory([]);
      return;
    }
    const state = deriveUiState(view);
    if (isTerminalState(state) && view.record.sessionId) {
      setHistory([view.record]);
    } else {
      setHistory([]);
    }
  }, [view]);

  const state = useMemo(() => deriveUiState(view), [view]);
  const showAsCurrent = isCurrentApplicable(state);
  const emptyCurrent = state === "not_setup" || isTerminalState(state);
  const chip = statusChip(emptyCurrent ? "not_setup" : state);

  const budgetAtomic = showAsCurrent
    ? view?.record.approvedFundingExposureAtomic ?? null
    : null;
  const balanceAtomic = showAsCurrent
    ? view?.mockBalanceAtomic ?? null
    : null;
  const spentAtomic = useMemo(() => {
    if (!showAsCurrent || !budgetAtomic || balanceAtomic == null) return null;
    try {
      const budget = BigInt(budgetAtomic);
      const bal = BigInt(balanceAtomic);
      if (budget <= 0n) return "0";
      return (budget > bal ? budget - bal : 0n).toString();
    } catch {
      return null;
    }
  }, [showAsCurrent, budgetAtomic, balanceAtomic]);

  function openWizard(step: WizardStep = 1) {
    setError(null);
    setWizardStep(step);
    // Refresh capability/session probe before opening so realOpsEnabled is known
    // even when the wizard mounts without a current session record.
    void actionMvpGetSession()
      .then((res) => {
        if (res.ok) setView(res.data);
        setWizardOpen(true);
      })
      .catch(() => {
        setWizardOpen(true);
      });
  }

  function primaryAction() {
    switch (state) {
      case "not_setup":
      case "completed":
      case "expired":
      case "disabled":
        openWizard(1);
        return;
      case "unfunded":
        openWizard(2);
        return;
      case "funded_inactive":
        openWizard(3);
        return;
      case "active":
        startTransition(() => {
          void actionSetPaymentAuthorizationMode({
            mode: "eip3009Session",
          })
            .then((res) => {
              if (!res.ok) {
                setError(friendlyActionFailure(res.error));
                if (isStaleServerActionError(res.error)) setNeedsReload(true);
                return;
              }
              notifyPaymentModeChanged();
              window.location.assign(
                process.env.NODE_ENV !== "production"
                  ? "/hire?assistant=deterministic&payment=autonomous&resume=1"
                  : "/hire?payment=autonomous&resume=1",
              );
            })
            .catch((err: unknown) => {
              setError(friendlyActionFailure(err));
              if (isStaleServerActionError(err)) setNeedsReload(true);
            });
        });
        return;
    }
  }

  const primaryLabel = (() => {
    switch (state) {
      case "not_setup":
        return "Create Payment Session";
      case "unfunded":
        return "Fund session →";
      case "funded_inactive":
        return "Activate session →";
      case "active":
        return "Hire an agent →";
      case "completed":
      case "expired":
      case "disabled":
        return "Create Payment Session";
    }
  })();

  const showDisable =
    state === "active" || state === "funded_inactive" || state === "unfunded";

  const activity = useMemo(() => {
    const listedRaw = view?.paymentActivity ?? [];
    const seen = new Set<string>();
    const devSurface = process.env.NODE_ENV !== "production";
    return listedRaw.filter((item) => {
      if (!devSurface && /offline|fixture|simulat|mock/i.test(item.settlementLabel ?? "")) {
        return false;
      }
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [view]);

  async function onCopy(kind: string, value: string) {
    const ok = await copyText(value);
    setCopied(ok ? kind : null);
    if (ok) window.setTimeout(() => setCopied(null), 1600);
  }

  const returnToHireHref = useMemo(() => {
    if (!pendingHire) return null;
    if (pendingHire.demoIntent?.serviceId?.includes("quicknode")) {
      return `/hire/prepare?agent=${encodeURIComponent("independent-x402/quicknode/0g-galileo")}&service=${encodeURIComponent("quicknode-eth-block-number")}&resume=1`;
    }
    return process.env.NODE_ENV !== "production"
      ? "/hire?assistant=deterministic&payment=autonomous&resume=1"
      : "/hire?payment=autonomous&resume=1";
  }, [pendingHire]);

  return (
    <div
      className="spending-policies-page ap-page"
      data-testid="spending-policies-page"
      data-page="autonomous-payments"
    >
      <header className="ap-hero" data-testid="spending-policies-hero">
        <div className="ap-hero-copy">
          <h1>Payment Policies</h1>
          <p className="lede">
            Manage your autonomous payment session, limits, and spending
            activity.
          </p>
        </div>
      </header>

      {pendingHire && returnToHireHref ? (
        <div
          className="callout"
          role="status"
          data-testid="ap-return-to-hire"
        >
          <p>
            You have a pending hire waiting. Returning never auto-executes —
            you must press Execute Hire after readiness is revalidated.
          </p>
          <Link
            className="primary-button ap-cta"
            href={returnToHireHref}
            data-testid="ap-return-to-hire-link"
          >
            Return to Hire
          </Link>
        </div>
      ) : null}

      <section
        className="card ap-session-card"
        data-testid="spending-policies-overview"
        aria-labelledby="ap-session-title"
      >
        <div className="ap-session-main">
          <div className="ap-session-top">
            <h2 id="ap-session-title">Your payment session</h2>
            <span
              className={`ap-status-chip ap-status-${chip.tone}`}
              data-testid="ap-session-status"
              data-state={emptyCurrent ? "not_setup" : state}
            >
              <span className="ap-status-dot" aria-hidden="true" />
              {emptyCurrent ? "No active session" : chip.label}
            </span>
          </div>

          <div className="ap-metric-row" data-testid="ap-session-metrics">
            <div>
              <p className="ap-metric-label">Available allowance</p>
              <p className="ap-metric-value" data-testid="ap-available-balance">
                {emptyCurrent || balanceAtomic == null
                  ? "—"
                  : `${formatUsdc(balanceAtomic)} USDC`}
              </p>
            </div>
            <div>
              <p className="ap-metric-label">Session budget</p>
              <p className="ap-metric-value" data-testid="ap-session-budget">
                {emptyCurrent || !budgetAtomic || budgetAtomic === "0"
                  ? "—"
                  : `${formatUsdc(budgetAtomic)} USDC`}
              </p>
            </div>
            <div>
              <p className="ap-metric-label">Network</p>
              <p className="ap-metric-value ap-network" data-testid="ap-network">
                {emptyCurrent ? (
                  "—"
                ) : (
                  <>
                    <span className="ap-network-dot" aria-hidden="true" />
                    Base Sepolia
                  </>
                )}
              </p>
            </div>
            <div>
              <p className="ap-metric-label">Remaining duration</p>
              <p className="ap-metric-value" data-testid="ap-session-duration">
                {emptyCurrent ? "—" : remainingDurationLabel(view, state)}
              </p>
            </div>
          </div>

          {showAsCurrent && budgetAtomic && spentAtomic != null ? (
            <p
              className="discreet-meta"
              data-testid="ap-spend-progress"
            >
              {formatUsdc(spentAtomic)} of {formatUsdc(budgetAtomic)} USDC spent
              {balanceAtomic != null
                ? ` · session wallet ${formatUsdc(balanceAtomic)} USDC`
                : ""}
            </p>
          ) : null}

          {emptyCurrent ? (
            <p className="discreet-meta" data-testid="ap-empty-session-copy">
              Create a payment session with your own spending limit and duration.
            </p>
          ) : null}

          {showAsCurrent && view?.record.sessionId ? (
            <div className="ap-compact-ids" data-testid="ap-session-details-compact">
              <p data-testid="ap-session-id">
                Session {shortenId(view.record.sessionId)}{" "}
                <button
                  type="button"
                  className="btn soft"
                  data-testid="ap-copy-session-id"
                  onClick={() =>
                    void onCopy("sessionId", view.record.sessionId!)
                  }
                >
                  {copied === "sessionId" ? "Copied" : "Copy"}
                </button>
              </p>
              {view.record.sessionAddress ? (
                <p data-testid="ap-session-address">
                  Wallet {shortenAddress(view.record.sessionAddress)}{" "}
                  <button
                    type="button"
                    className="btn soft"
                    data-testid="ap-copy-session-address"
                    onClick={() =>
                      void onCopy("sessionAddress", view.record.sessionAddress!)
                    }
                  >
                    {copied === "sessionAddress" ? "Copied" : "Copy"}
                  </button>{" "}
                  <a
                    href={sepoliaExplorerAddress(view.record.sessionAddress)}
                    target="_blank"
                    rel="noreferrer"
                    data-testid="ap-session-explorer"
                  >
                    Explorer
                  </a>
                </p>
              ) : null}
              <details data-testid="ap-session-details-expand">
                <summary>Session details</summary>
                <dl className="hire-review-meta">
                  <div>
                    <dt>Full session ID</dt>
                    <dd className="mono">{view.record.sessionId}</dd>
                  </div>
                  {view.record.sessionAddress ? (
                    <div>
                      <dt>Session wallet</dt>
                      <dd className="mono">{view.record.sessionAddress}</dd>
                    </div>
                  ) : null}
                  {view.record.ownerWalletAddress ? (
                    <div>
                      <dt>Owner</dt>
                      <dd className="mono">{view.record.ownerWalletAddress}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>Configured duration</dt>
                    <dd>
                      {Math.floor(
                        resolveActivationTtlSec(view.record.activationTtlSec) /
                          60,
                      )}{" "}
                      minutes
                    </dd>
                  </div>
                  <div>
                    <dt>Funding</dt>
                    <dd>{view.fundingLabel}</dd>
                  </div>
                </dl>
              </details>
            </div>
          ) : null}

          <button
            type="button"
            className="primary-button ap-cta"
            data-testid="ap-primary-cta"
            data-state={emptyCurrent ? "not_setup" : state}
            disabled={pending}
            onClick={primaryAction}
          >
            {primaryLabel}
          </button>

          {showDisable ? (
            <button
              type="button"
              className="ap-secondary-link"
              data-testid="ap-disable-session"
              disabled={pending}
              onClick={() => {
                const liveResidual =
                  view?.record.sessionMode === "live" &&
                  view.record.fundingSource === "on_chain" &&
                  view.record.fundingStatus === "funded_confirmed" &&
                  view.record.oneShotExecutionStatus !== "completed" &&
                  BigInt(view.mockBalanceAtomic || "0") > 0n;
                if (liveResidual) {
                  const ok = window.confirm(
                    [
                      "Disable this funded live session?",
                      "",
                      `About ${formatUsdc(view.mockBalanceAtomic)} USDC may remain on session wallet ${view.record.sessionAddress ?? "(unknown)"}.`,
                      "Disabling stops further authorized spending. Residual funds are not moved automatically.",
                      "",
                      "Completed/disabled ledger history is preserved.",
                    ].join("\n"),
                  );
                  if (!ok) return;
                }
                setError(null);
                setNeedsReload(false);
                startTransition(() => {
                  void actionMvpDisable({ reason: "operator_disable" })
                    .then((res) => {
                      if (!res.ok) {
                        setError(friendlyActionFailure(res.error, "disable_failed"));
                        if (isStaleServerActionError(res.error)) {
                          setNeedsReload(true);
                        }
                        return;
                      }
                      setView(res.data);
                      notifyMvpSessionChanged();
                      setNotice(
                        liveResidual
                          ? "Session revoked. Residual on-chain balance may remain on the session wallet (no automatic recovery)."
                          : "Session revoked.",
                      );
                    })
                    .catch((err: unknown) => {
                      setError(friendlyActionFailure(err));
                      if (isStaleServerActionError(err)) setNeedsReload(true);
                    });
                });
              }}
            >
              Revoke session
            </button>
          ) : null}

          {state === "disabled" &&
          view?.record.sessionMode === "live" &&
          view.record.fundingSource === "on_chain" &&
          view.record.fundingStatus === "funded_confirmed" &&
          view.record.oneShotExecutionStatus !== "completed" ? (
            <button
              type="button"
              className="ap-secondary-link"
              data-testid="ap-rearm-live-session"
              disabled={pending}
              onClick={() => {
                setError(null);
                setNeedsReload(false);
                startTransition(() => {
                  void actionMvpRearmLiveSession()
                    .then(async (res) => {
                      if (!res.ok) {
                        setError(
                          friendlyActionFailure(res.error, "rearm_failed"),
                        );
                        if (isStaleServerActionError(res.error)) {
                          setNeedsReload(true);
                        }
                        return;
                      }
                      if (!res.data.ok) {
                        setError(
                          res.data.reason ??
                            "Could not re-arm this session. Create a new session if the key was removed.",
                        );
                        return;
                      }
                      const next = await actionMvpGetSession();
                      if (next.ok) setView(next.data);
                      notifyMvpSessionChanged();
                      setNotice(
                        "Session re-armed. On-chain balance verified for the same wallet.",
                      );
                    })
                    .catch((err: unknown) => {
                      setError(friendlyActionFailure(err));
                      if (isStaleServerActionError(err)) setNeedsReload(true);
                    });
                });
              }}
            >
              Re-arm funded session
            </button>
          ) : null}

          <p className="ap-limits-note" data-testid="ap-limits-note">
            <span aria-hidden="true">ⓘ</span>
            Spending limits are enforced by AgentHire software, not a smart
            contract.
          </p>
        </div>
      </section>

      <section
        className="card ap-history-card"
        data-testid="spending-policies-history"
        aria-labelledby="ap-history-title"
      >
        <h2 id="ap-history-title">Session History</h2>
        {history.length === 0 ? (
          <p className="discreet-meta" data-testid="ap-history-empty">
            No completed, expired, or revoked sessions yet.
          </p>
        ) : (
          <ul className="ap-history-list" data-testid="ap-history-list">
            {history.map((row) => {
              const status =
                row.status === "completed"
                  ? "Completed"
                  : row.status === "disabled" ||
                      row.status === "disabled_uncertain"
                    ? "Revoked"
                    : row.expiresAtUnix &&
                        row.expiresAtUnix <= Math.floor(Date.now() / 1000)
                      ? "Expired"
                      : row.status;
              return (
                <li key={row.sessionId ?? row.updatedAtIso} className="ap-history-item">
                  <div>
                    <strong>{status}</strong>
                    <p className="discreet-meta">
                      {row.networkLabel} ·{" "}
                      {row.sessionId ? shortenId(row.sessionId) : "—"} · budget{" "}
                      {formatUsdc(row.approvedFundingExposureAtomic)} USDC
                    </p>
                    {row.sessionAddress ? (
                      <p className="discreet-meta">
                        Wallet {shortenAddress(row.sessionAddress)}{" "}
                        <a
                          href={sepoliaExplorerAddress(row.sessionAddress)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Explorer
                        </a>
                        {" · residual funds may remain; revocation does not recover them"}
                      </p>
                    ) : null}
                  </div>
                  <details>
                    <summary>View details</summary>
                    <p className="mono discreet-meta">{row.sessionId}</p>
                    {row.sessionAddress ? (
                      <p className="mono discreet-meta">{row.sessionAddress}</p>
                    ) : null}
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section
        className="card ap-activity-card"
        data-testid="spending-policies-activity"
        aria-labelledby="ap-activity-title"
      >
        <h2 id="ap-activity-title">Spending Activity</h2>
        {activity.length === 0 ? (
          <div className="ap-activity-empty" data-testid="ap-activity-empty">
            <p className="ap-empty-title">No spending activity yet.</p>
          </div>
        ) : (
          <ul className="ap-activity-list" data-testid="ap-activity-list">
            {activity.map((item) => (
              <li key={item.id} className="ap-activity-item">
                <div>
                  <strong>{item.serviceName}</strong>
                  <p className="discreet-meta">
                    {new Date(item.atIso).toLocaleString("en-US", {
                      timeZone: "Asia/Shanghai",
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}{" "}
                    · {item.settlementLabel}
                  </p>
                  {friendlySellerResultLabel(item.sellerResultLabel) ? (
                    <p
                      className="discreet-meta"
                      data-testid="ap-activity-seller-result"
                    >
                      {friendlySellerResultLabel(item.sellerResultLabel)}
                    </p>
                  ) : null}
                </div>
                <div className="ap-activity-aside">
                  <span>{item.amountDisplay}</span>
                  {item.explorerUrl ? (
                    <a
                      href={item.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      data-testid="ap-activity-explorer"
                    >
                      Basescan
                    </a>
                  ) : (
                    <span className="discreet-meta">No on-chain receipt</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {notice ? (
        <p className="discreet-meta" data-testid="ap-notice">
          {notice}
        </p>
      ) : null}
      {error ? (
        <div
          className="ap-action-error"
          role="alert"
          data-testid="ap-error"
          data-stale-action={needsReload ? "true" : "false"}
        >
          <p className="payment-mode-blocked">{error}</p>
          {needsReload ? (
            <button
              type="button"
              className="primary-button ap-cta"
              data-testid="ap-reload-page"
              onClick={() => window.location.reload()}
            >
              Reload page
            </button>
          ) : null}
        </div>
      ) : null}

      <span className="sr-only" data-testid="spending-policies-form">
        Payment policies
      </span>
      <span className="sr-only" data-testid="spending-policies-status">
        {emptyCurrent ? "No active session" : chip.label}
      </span>
      <Link className="sr-only" href="/hire">
        Assistant
      </Link>

      <AutonomousSetupWizard
        open={wizardOpen}
        initialStep={wizardStep}
        // Terminal sessions intentionally omit the stale record from the wizard
        // so setup starts clean — but realOpsEnabled must still be passed or
        // production UI falsely claims "session creation stays gated".
        view={showAsCurrent ? view : null}
        realOpsEnabled={view?.realOpsEnabled === true}
        onClose={() => {
          setWizardOpen(false);
          refresh();
        }}
        onUpdated={(next) => {
          setView(next);
          notifyMvpSessionChanged();
        }}
      />
    </div>
  );
}
