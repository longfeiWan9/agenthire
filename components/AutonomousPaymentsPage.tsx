"use client";

/**
 * Autonomous Payments / Payment Policies product page (D18.4-D).
 * Current session vs history separation; empty metrics are dashes, never defaults.
 */

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useTransition,
  type ReactNode,
} from "react";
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

function historyNetworkLabel(row: Eip3009SessionProductRecord): string {
  if (row.chainId === 8453) return "Base Mainnet";
  if (row.chainId === 84532) return "Base Sepolia";
  return row.networkLabel;
}

function historyStatusLabel(row: Eip3009SessionProductRecord): string {
  if (row.status === "completed") return "Completed";
  if (row.status === "disabled" || row.status === "disabled_uncertain") {
    return "Revoked";
  }
  if (row.expiresAtUnix && row.expiresAtUnix <= Math.floor(Date.now() / 1000)) {
    return "Expired";
  }
  return "Replaced";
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
    return `${Math.floor(ttl / 60)} min`;
  }
  const expires = view?.record.expiresAtUnix;
  if (!expires) return "—";
  const left = expires - Math.floor(Date.now() / 1000);
  if (left <= 0) return "Expired";
  const mins = Math.max(1, Math.ceil(left / 60));
  return `${mins} min`;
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

function sepoliaExplorerAddress(address: string, chainId?: number): string {
  if (chainId === 8453) return `https://basescan.org/address/${address}`;
  return `https://sepolia.basescan.org/address/${address}`;
}

function CopyIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <rect
        x="5.2"
        y="5.2"
        width="8"
        height="8"
        rx="1.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <path
        d="M3.2 10.6V3.4A1.2 1.2 0 0 1 4.4 2.2h7.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ExternalIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M6.2 3.4H3.6A1.2 1.2 0 0 0 2.4 4.6v7.8A1.2 1.2 0 0 0 3.6 13.6h7.8a1.2 1.2 0 0 0 1.2-1.2V9.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M8.4 2.4h5.2V7.6M13.4 2.6 7.2 8.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FoldSection(props: {
  readonly title: string;
  readonly titleId: string;
  readonly testId: string;
  readonly toggleTestId: string;
  readonly panelTestId: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = `${props.titleId}-panel`;
  return (
    <section
      className={`card ap-fold-card ${props.className}`}
      data-testid={props.testId}
      data-open={open ? "true" : "false"}
      aria-labelledby={props.titleId}
    >
      <h2 id={props.titleId} className="ap-fold-heading">
        <button
          type="button"
          className="ap-fold-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          data-testid={props.toggleTestId}
          onClick={() => setOpen((value) => !value)}
        >
          <span>{props.title}</span>
          <svg
            className="ap-fold-chevron"
            width="16"
            height="16"
            viewBox="0 0 16 16"
            aria-hidden="true"
          >
            <path
              d="M6 3.5 10.5 8 6 12.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </h2>
      {open ? (
        <div id={panelId} data-testid={props.panelTestId}>
          {props.children}
        </div>
      ) : null}
    </section>
  );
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

  const history = view?.sessionHistory ?? [];

  const state = useMemo(() => deriveUiState(view), [view]);
  const showAsCurrent = isCurrentApplicable(state);
  const emptyCurrent = state === "not_setup" || isTerminalState(state);
  const chip = statusChip(emptyCurrent ? "not_setup" : state);

  const sessionNetworkLabel =
    view?.record.chainId === 8453
      ? "Base Mainnet"
      : view?.record.networkLabel;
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

  const usagePct = useMemo(() => {
    if (!budgetAtomic || spentAtomic == null) return 0;
    try {
      const budget = BigInt(budgetAtomic);
      if (budget <= 0n) return 0;
      const spent = BigInt(spentAtomic);
      const hundredths = Number((spent * 10000n) / budget);
      return Math.min(100, hundredths / 100);
    } catch {
      return 0;
    }
  }, [budgetAtomic, spentAtomic]);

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
            <div>
              <h2 id="ap-session-title">Your payment session</h2>
              <p className="ap-session-subtitle">
                Manage your autonomous spending
              </p>
            </div>
            <span
              className={`ap-status-chip ap-status-${chip.tone}`}
              data-testid="ap-session-status"
              data-state={emptyCurrent ? "not_setup" : state}
            >
              {chip.tone === "active" && !emptyCurrent ? (
                <svg
                  className="ap-status-check"
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                >
                  <circle cx="8" cy="8" r="7" fill="#DCFCE7" />
                  <path
                    d="M4.8 8.2 6.8 10.2 11.2 5.8"
                    fill="none"
                    stroke="#16A34A"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <span className="ap-status-dot" aria-hidden="true" />
              )}
              {emptyCurrent ? "No active session" : chip.label}
            </span>
          </div>

          {showAsCurrent ? (
            <div className="ap-allowance-panel" data-testid="ap-session-metrics">
              <div className="ap-allowance-grid">
                <div>
                  <p className="ap-metric-label">Available allowance</p>
                  <p className="ap-figure" data-testid="ap-available-balance">
                    {balanceAtomic == null ? "—" : formatUsdc(balanceAtomic)}
                    {balanceAtomic != null ? <span>USDC</span> : null}
                  </p>
                </div>
                <div>
                  <p className="ap-metric-label">Session budget</p>
                  <p className="ap-figure" data-testid="ap-session-budget">
                    {!budgetAtomic || budgetAtomic === "0"
                      ? "—"
                      : formatUsdc(budgetAtomic)}
                    {budgetAtomic && budgetAtomic !== "0" ? (
                      <span>USDC</span>
                    ) : null}
                  </p>
                </div>
              </div>
              <div
                className="ap-usage-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(usagePct)}
                aria-label="Session budget used"
                data-testid="ap-usage-bar"
              >
                <span
                  className="ap-usage-fill"
                  style={{ width: `${usagePct}%` }}
                />
              </div>
              <div className="ap-usage-meta" data-testid="ap-spend-progress">
                <span>
                  {spentAtomic != null ? formatUsdc(spentAtomic) : "0.000"} USDC
                  spent
                </span>
                <span>{Math.round(usagePct)}% used</span>
              </div>
            </div>
          ) : null}

          {showAsCurrent ? (
            <div className="ap-meta-trio">
              <div>
                <p className="ap-metric-label">Network</p>
                <p className="ap-metric-value ap-network" data-testid="ap-network">
                  <span className="ap-network-dot" aria-hidden="true" />
                  {sessionNetworkLabel}
                </p>
              </div>
              <div>
                <p className="ap-metric-label">Wallet balance</p>
                <p className="ap-metric-value" data-testid="ap-wallet-balance">
                  {balanceAtomic == null
                    ? "—"
                    : `${formatUsdc(balanceAtomic)} USDC`}
                </p>
              </div>
              <div>
                <p className="ap-metric-label">Remaining time</p>
                <p className="ap-metric-value ap-remaining" data-testid="ap-session-duration">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 16 16"
                    aria-hidden="true"
                  >
                    <circle
                      cx="8"
                      cy="8"
                      r="6.2"
                      fill="none"
                      stroke="#94A3B8"
                      strokeWidth="1.4"
                    />
                    <path
                      d="M8 4.6V8l2.2 1.4"
                      fill="none"
                      stroke="#64748B"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  </svg>
                  {remainingDurationLabel(view, state)}
                </p>
              </div>
            </div>
          ) : (
            <p className="discreet-meta" data-testid="ap-empty-session-copy">
              Create a payment session with your own spending limit and duration.
            </p>
          )}

          {showAsCurrent && view?.record.sessionId ? (
            <div className="ap-id-block" data-testid="ap-session-details-compact">
              <div className="ap-id-row" data-testid="ap-session-id">
                <span>Session ID</span>
                <span className="ap-id-actions">
                  <span className="ap-id-value">{view.record.sessionId}</span>
                  <button
                    type="button"
                    className="ap-icon-btn"
                    aria-label="Copy session ID"
                    data-testid="ap-copy-session-id"
                    onClick={() =>
                      void onCopy("sessionId", view.record.sessionId!)
                    }
                  >
                    {copied === "sessionId" ? "✓" : <CopyIcon />}
                  </button>
                </span>
              </div>
              {view.record.sessionAddress ? (
                <div className="ap-id-row" data-testid="ap-session-address">
                  <span>Session wallet</span>
                  <span className="ap-id-actions">
                    <span className="ap-id-value">
                      {view.record.sessionAddress}
                    </span>
                    <button
                      type="button"
                      className="ap-icon-btn"
                      aria-label="Copy session wallet"
                      data-testid="ap-copy-session-address"
                      onClick={() =>
                        void onCopy(
                          "sessionAddress",
                          view.record.sessionAddress!,
                        )
                      }
                    >
                      {copied === "sessionAddress" ? "✓" : <CopyIcon />}
                    </button>
                    <a
                      className="ap-icon-btn"
                      href={sepoliaExplorerAddress(
                        view.record.sessionAddress,
                        view.record.chainId,
                      )}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="View session wallet on Basescan"
                      data-testid="ap-session-explorer"
                    >
                      <ExternalIcon />
                    </a>
                  </span>
                </div>
              ) : null}
              <details
                className="ap-session-details"
                data-testid="ap-session-details-expand"
              >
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

          <div className="ap-action-row">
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
              className="ap-revoke-btn"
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
          </div>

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

      <FoldSection
        title="Session History"
        titleId="ap-history-title"
        testId="spending-policies-history"
        toggleTestId="ap-history-toggle"
        panelTestId="ap-history-panel"
        className="ap-history-card"
      >
        {history.length === 0 ? (
          <p className="discreet-meta" data-testid="ap-history-empty">
            No completed, expired, or revoked sessions yet.
          </p>
        ) : (
          <ul className="ap-history-list" data-testid="ap-history-list">
            {history.map((row) => {
              const status = historyStatusLabel(row);
              const network = historyNetworkLabel(row);
              return (
                <li
                  key={row.sessionId ?? row.updatedAtIso}
                  className="ap-history-item"
                  data-testid="ap-history-item"
                  data-session-id={row.sessionId ?? ""}
                >
                  <div>
                    <strong data-testid="ap-history-status">{status}</strong>
                    <p className="discreet-meta" data-testid="ap-history-summary">
                      <span data-testid="ap-history-network">{network}</span>
                      {" · "}
                      <span data-testid="ap-history-id">
                        {row.sessionId ?? "—"}
                      </span>
                      {" · budget "}
                      <span data-testid="ap-history-budget">
                        {formatUsdc(row.approvedFundingExposureAtomic)} USDC
                      </span>
                    </p>
                    {row.sessionAddress ? (
                      <p className="discreet-meta">
                        Wallet {shortenAddress(row.sessionAddress)}{" "}
                        <a
                          href={sepoliaExplorerAddress(
                            row.sessionAddress,
                            row.chainId,
                          )}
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
      </FoldSection>

      <FoldSection
        title="Spending Activity"
        titleId="ap-activity-title"
        testId="spending-policies-activity"
        toggleTestId="ap-activity-toggle"
        panelTestId="ap-activity-panel"
        className="ap-activity-card"
      >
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
      </FoldSection>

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
