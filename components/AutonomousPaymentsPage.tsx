"use client";

/**
 * Autonomous Payments product page.
 * EIP-3009 session is the only primary setup path.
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
import { formatUsdcAtomic } from "../src/payment/autonomous/mvp-session-budget.ts";
import {
  friendlyActionFailure,
  isStaleServerActionError,
} from "../src/ui/stale-server-action.ts";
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

/** Soften legacy JSON-RPC style seller labels in normal product mode. */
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

function formatUsdc(atomic: string): string {
  try {
    const n = formatUsdcAtomic(atomic);
    // Keep three fractional digits for metric display when whole.
    if (!n.includes(".")) return `${n}.000`;
    const [w, f = ""] = n.split(".");
    return `${w}.${f.padEnd(3, "0").slice(0, Math.max(3, f.length))}`;
  } catch {
    return "0.000";
  }
}

function deriveUiState(view: MvpPublicSessionView | null): UiSessionState {
  if (!view) return "not_setup";
  const { record, lifecyclePhase, ready } = view;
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
      return { label: "Funded", tone: "warning" };
    case "unfunded":
      return { label: "Awaiting funds", tone: "warning" };
    case "expired":
      return { label: "Expired", tone: "neutral" };
    case "disabled":
      return { label: "Disabled", tone: "neutral" };
    default:
      return { label: "Not set up", tone: "neutral" };
  }
}

function remainingLabel(view: MvpPublicSessionView | null, state: UiSessionState): string {
  if (state === "completed") return "Ended";
  if (state === "disabled") return "Disabled";
  if (state === "expired") return "Expired";
  if (state === "not_setup" || state === "unfunded" || state === "funded_inactive") {
    return "60 minutes";
  }
  const expires = view?.record.expiresAtUnix;
  if (!expires) return "60 minutes";
  const left = expires - Math.floor(Date.now() / 1000);
  if (left <= 0) return "Expired";
  const mins = Math.max(1, Math.ceil(left / 60));
  return `${mins} min remaining`;
}

function WalletIllustration() {
  return (
    <div className="ap-illustration" aria-hidden="true">
      <svg viewBox="0 0 180 160" width="160" height="142">
        <defs>
          <linearGradient id="apWalletFace" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#3B82F6" />
            <stop offset="100%" stopColor="#1D4ED8" />
          </linearGradient>
        </defs>
        <ellipse cx="96" cy="138" rx="52" ry="10" fill="#DBEAFE" opacity="0.9" />
        <rect x="34" y="42" width="108" height="78" rx="18" fill="url(#apWalletFace)" />
        <rect x="34" y="42" width="108" height="28" rx="14" fill="#1E40AF" opacity="0.35" />
        <rect x="98" y="68" width="44" height="28" rx="10" fill="#93C5FD" />
        <circle cx="120" cy="82" r="7" fill="#1D4ED8" />
        <circle cx="58" cy="118" r="22" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="3" />
        <text
          x="58"
          y="124"
          textAnchor="middle"
          fontSize="18"
          fontFamily="Avenir Next, Segoe UI, sans-serif"
          fontWeight="700"
          fill="#2563EB"
        >
          $
        </text>
      </svg>
    </div>
  );
}

export function AutonomousPaymentsPage() {
  const [view, setView] = useState<MvpPublicSessionView | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsReload, setNeedsReload] = useState(false);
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

  const state = useMemo(() => deriveUiState(view), [view]);
  const chip = statusChip(state);
  const budgetAtomic =
    view?.record.approvedFundingExposureAtomic &&
    view.record.approvedFundingExposureAtomic !== "0"
      ? view.record.approvedFundingExposureAtomic
      : "1000";
  // Available balance is always the active session's scoped mock/on-chain
  // balance — never a previous session's residual, and never the budget itself.
  const balanceAtomic = (() => {
    if (
      state === "not_setup" ||
      state === "unfunded" ||
      state === "completed" ||
      state === "disabled" ||
      state === "expired"
    ) {
      return "0";
    }
    return view?.mockBalanceAtomic ?? "0";
  })();

  function openWizard(step: WizardStep = 1) {
    setError(null);
    setWizardStep(step);
    setWizardOpen(true);
  }

  function primaryAction() {
    switch (state) {
      case "not_setup":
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
      case "completed":
      case "expired":
      case "disabled":
        openWizard(1);
        return;
    }
  }

  const primaryLabel = (() => {
    switch (state) {
      case "not_setup":
        return "Set up autonomous payments →";
      case "unfunded":
        return "Fund session →";
      case "funded_inactive":
        return "Activate session →";
      case "active":
        return "Hire an agent →";
      case "completed":
        return "Create new session →";
      case "expired":
      case "disabled":
        return "Create new session →";
    }
  })();

  const showDisable =
    state === "active" || state === "funded_inactive" || state === "unfunded";

  const activity = useMemo(() => {
    const listedRaw = view?.paymentActivity ?? [];
    // Defend against legacy duplicate activity ids in persisted JSON.
    const seen = new Set<string>();
    const devSurface = process.env.NODE_ENV !== "production";
    const listed = listedRaw.filter((item) => {
      if (!devSurface && /offline|fixture|simulat|mock/i.test(item.settlementLabel ?? "")) {
        return false;
      }
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
    if (listed.length > 0) return listed;
    // Backfill a readable receipt when a completed session predates activity logging.
    if (
      process.env.NODE_ENV !== "production" &&
      view?.record.status === "completed" &&
      view.record.settlementResult
    ) {
      const hashMatch = view.record.settlementResult.match(/0x[a-fA-F0-9]{64}/);
      return [
        {
          id: view.record.sessionId ?? "completed-session",
          serviceName: "Offline fixture hire",
          amountAtomic: view.record.perHireMaximumAtomic,
          amountDisplay: `${formatUsdc(view.record.perHireMaximumAtomic)} USDC`,
          atIso: view.record.updatedAtIso,
          settlementStatus: "settled" as const,
          settlementLabel: "Settled (offline fixture)",
          txHash: hashMatch?.[0] ?? null,
          explorerUrl: null,
          offlineFixture: true as const,
        },
      ];
    }
    return listed;
  }, [view]);

  return (
    <div
      className="spending-policies-page ap-page"
      data-testid="spending-policies-page"
      data-page="autonomous-payments"
    >
      <header className="ap-hero" data-testid="spending-policies-hero">
        <div className="ap-hero-copy">
          <h1>Autonomous Payments</h1>
          <p className="lede">
            Give AgentHire a small budget to pay for services on your behalf.
          </p>
        </div>
      </header>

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
              data-state={state}
            >
              <span className="ap-status-dot" aria-hidden="true" />
              {chip.label}
            </span>
          </div>

          <div className="ap-metric-row" data-testid="ap-session-metrics">
            <div>
              <p className="ap-metric-label">Available balance</p>
              <p className="ap-metric-value" data-testid="ap-available-balance">
                {formatUsdc(balanceAtomic)} USDC
              </p>
            </div>
            <div>
              <p className="ap-metric-label">Session budget</p>
              <p className="ap-metric-value" data-testid="ap-session-budget">
                {formatUsdc(budgetAtomic)} USDC
              </p>
            </div>
            <div>
              <p className="ap-metric-label">Network</p>
              <p className="ap-metric-value ap-network" data-testid="ap-network">
                <span className="ap-network-dot" aria-hidden="true" />
                Base Sepolia
              </p>
            </div>
            <div>
              <p className="ap-metric-label">Session duration</p>
              <p className="ap-metric-value" data-testid="ap-session-duration">
                {remainingLabel(view, state)}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="primary-button ap-cta"
            data-testid="ap-primary-cta"
            data-state={state}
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
                      "Disabling wipes the local session key. AgentHire does not provide withdrawal/sweep — residual test USDC can become stranded until a separate recovery GO.",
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
                          ? "Session disabled. Residual on-chain balance may remain on the session wallet (no sweep)."
                          : "Session disabled.",
                      );
                    })
                    .catch((err: unknown) => {
                      setError(friendlyActionFailure(err));
                      if (isStaleServerActionError(err)) setNeedsReload(true);
                    });
                });
              }}
            >
              Disable session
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

          {view?.record.sessionId ? (
            <p className="discreet-meta" data-testid="ap-session-id">
              Session {view.record.sessionId}
            </p>
          ) : null}
          {view?.record.sessionAddress ? (
            <p className="discreet-meta" data-testid="ap-session-address">
              Session wallet {view.record.sessionAddress}
              {view.record.fundingSource === "on_chain"
                ? " · funded on-chain"
                : ""}
            </p>
          ) : null}
          <p className="ap-limits-note" data-testid="ap-limits-note">
            <span aria-hidden="true">ⓘ</span>
            Limits are enforced by AgentHire software, not a smart contract.
          </p>
        </div>
        <WalletIllustration />
      </section>

      <section
        className="card ap-activity-card"
        data-testid="spending-policies-activity"
        aria-labelledby="ap-activity-title"
      >
        <h2 id="ap-activity-title">Payment activity</h2>
        {activity.length === 0 ? (
          <div className="ap-activity-empty" data-testid="ap-activity-empty">
            <div className="ap-empty-icon" aria-hidden="true">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
                <rect
                  x="5"
                  y="3"
                  width="14"
                  height="18"
                  rx="2"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <path
                  d="M8 8h8M8 12h8M8 16h5"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <p className="ap-empty-title">No payments yet</p>
            <p className="ap-empty-copy">
              Your autonomous hires and payment receipts will appear here.
            </p>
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
                  {item.txHash ? (
                    <p
                      className="discreet-meta"
                      data-testid="ap-activity-tx-hash"
                      title={item.txHash}
                    >
                      {`${item.txHash.slice(0, 10)}…${item.txHash.slice(-4)}`}
                    </p>
                  ) : null}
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

      {/* Compatibility markers for earlier suites */}
      <span className="sr-only" data-testid="spending-policies-form">
        Payment policies
      </span>
      <span className="sr-only" data-testid="spending-policies-status">
        {chip.label}
      </span>
      <Link className="sr-only" href="/hire">
        Assistant
      </Link>

      <AutonomousSetupWizard
        open={wizardOpen}
        initialStep={wizardStep}
        view={view}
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
