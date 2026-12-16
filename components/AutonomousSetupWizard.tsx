"use client";

/**
 * Autonomous Payments — 3-step guided setup (Configure → Fund → Activate).
 * Step track uses text labels as markers (no numbered circles).
 * Review Session is a local review — it does not create or fund a session.
 */

import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import {
  actionMvpActivate,
  actionMvpConfirmOnChainFunding,
  actionMvpEnableAutonomous,
  actionMvpMockFund,
} from "../src/ui/eip3009-mvp-actions.ts";
import type { MvpPublicSessionView } from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import {
  budgetSoftWarning,
  formatUsdcAtomic,
  MVP_BUDGET_SOFT_WARN_HUMAN,
  MVP_DEFAULT_BUDGET_HUMAN,
  MVP_LIVE_SPEND_CEILING_ATOMIC,
  MVP_LIVE_SPEND_CEILING_HUMAN,
  MVP_PRODUCT_MIN_BUDGET_HUMAN,
  parseUsdcToAtomic,
} from "../src/payment/autonomous/mvp-session-budget.ts";
import {
  MVP_ALLOWED_DURATION_MINUTES,
  MVP_DEFAULT_DURATION_MINUTES,
  type MvpDurationMinutes,
} from "../src/payment/autonomous/mvp-session-duration.ts";
import {
  buildUsdcTransferFundingTx,
  submitUsdcFundingViaEip1193,
} from "../src/payment/autonomous/mvp-real-funding.ts";
import { waitForEip1193FundingReceipt } from "../src/payment/autonomous/mvp-session-usdc-balance.ts";
import {
  friendlyActionFailure,
  isStaleServerActionError,
  STALE_SERVER_ACTION_MESSAGE,
} from "../src/ui/stale-server-action.ts";
import { notifyMvpSessionChanged } from "../src/ui/payment-mode-events.ts";
import {
  AGENT402_MAINNET_PINS,
  SEPOLIA_QUICKNODE_PINS,
} from "../src/payment/autonomous/mvp-session-pins.ts";
import { useWalletSession } from "./WalletSessionProvider.tsx";

export type WizardStep = 1 | 2 | 3;
type ConfigurePhase = "edit" | "review";

function shorten(addr: string): string {
  if (addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function humanError(code: string): string {
  if (isStaleServerActionError(code)) return STALE_SERVER_ACTION_MESSAGE;
  if (code.includes("wrong_network")) {
    return "Wrong network — switch to Base Sepolia before funding.";
  }
  if (code.includes("not_funded")) {
    return "Fund the session before activation.";
  }
  if (code.includes("session_exists")) {
    return "A session already exists — disable it first, then create a new one.";
  }
  if (code.includes("insufficient_budget")) {
    const need = code.match(/need_([^_]+(?:\.[^_]+)?)_USDC/);
    if (need?.[1]) {
      return `Insufficient session budget — this hire needs ${need[1]} USDC.`;
    }
    return "Insufficient session budget for this action.";
  }
  if (code.includes("amount_must_match_session_budget")) {
    return "Funding amount must match the session budget you configured.";
  }
  if (code.includes("invalid_budget")) {
    return "Enter a valid budget greater than 0 (up to 6 decimals).";
  }
  if (code.includes("mock_fund_refused_for_live_session")) {
    return "This is a live session — fund with MetaMask only (simulated funding is blocked).";
  }
  if (code.includes("live_session_requires_on_chain_funding")) {
    return "Live sessions require a confirmed on-chain USDC transfer before activation.";
  }
  if (code.includes("on_chain_balance_below_budget")) {
    return "On-chain session USDC balance is still below the approved budget.";
  }
  if (code.includes("wrong_session_address")) {
    return "Funding confirmation targeted the wrong session address.";
  }
  if (code.includes("live_budget_exceeds_approved_ceiling")) {
    return `Live funding is capped at ${MVP_LIVE_SPEND_CEILING_HUMAN} USDC.`;
  }
  if (code.includes("real_ops_required")) {
    return "Live session ops are gated — AGENTHIRE_MVP_REAL_SESSION_OPS is not enabled.";
  }
  return code;
}

function WalletTileIcon() {
  return (
    <div className="ap-wizard-icon-tile" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
        <rect
          x="3"
          y="6"
          width="18"
          height="13"
          rx="3"
          stroke="#2563EB"
          strokeWidth="1.8"
        />
        <path
          d="M3 10h18"
          stroke="#2563EB"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <circle cx="16.5" cy="14.5" r="1.4" fill="#2563EB" />
      </svg>
    </div>
  );
}

function BaseNetworkGlyph() {
  return (
    <span className="ap-network-glyph" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="10" fill="#2563EB" />
        <path
          d="M7 12h10"
          stroke="#fff"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

export function AutonomousSetupWizard(props: {
  readonly open: boolean;
  readonly initialStep?: WizardStep;
  readonly view: MvpPublicSessionView | null;
  /**
   * Category B capability bit from the latest public session probe.
   * Required when `view` is intentionally null (terminal/fresh setup) so
   * production does not treat a missing record as "gates closed".
   */
  readonly realOpsEnabled?: boolean;
  readonly onClose: () => void;
  readonly onUpdated: (view: MvpPublicSessionView) => void;
}) {
  const wallet = useWalletSession();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [step, setStep] = useState<WizardStep>(props.initialStep ?? 1);
  const [configurePhase, setConfigurePhase] = useState<ConfigurePhase>("edit");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [forceReplace, setForceReplace] = useState(false);
  const [budgetHuman, setBudgetHuman] = useState(MVP_DEFAULT_BUDGET_HUMAN);
  const [durationMinutes, setDurationMinutes] = useState<MvpDurationMinutes>(
    MVP_DEFAULT_DURATION_MINUTES,
  );
  const [networkChoice, setNetworkChoice] = useState<"84532" | "8453">(
    "84532",
  );
  const [needsReload, setNeedsReload] = useState(false);

  const parsedBudget = useMemo(
    () => parseUsdcToAtomic(budgetHuman),
    [budgetHuman],
  );
  const softWarn =
    parsedBudget.ok ? budgetSoftWarning(parsedBudget.atomic) : null;

  const wasOpen = useRef(false);
  useEffect(() => {
    if (props.open && !wasOpen.current) {
      setStep(props.initialStep ?? 1);
      setConfigurePhase("edit");
      setError(null);
      setNotice(null);
      setForceReplace(false);
      setNeedsReload(false);
      const existing = props.view?.record?.approvedFundingExposureAtomic;
      if (
        props.initialStep &&
        props.initialStep > 1 &&
        existing &&
        existing !== "0"
      ) {
        setBudgetHuman(formatUsdcAtomic(existing));
      } else {
        setBudgetHuman(MVP_DEFAULT_BUDGET_HUMAN);
      }
      setDurationMinutes(MVP_DEFAULT_DURATION_MINUTES);
      setNetworkChoice("84532");
    }
    wasOpen.current = props.open;
  }, [
    props.open,
    props.initialStep,
    props.view?.record?.approvedFundingExposureAtomic,
  ]);

  const setRequiredChainId = wallet.setRequiredChainId;
  const walletChainTarget =
    step >= 2
      ? props.view?.record?.chainId === 8453
        ? 8453
        : 84532
      : networkChoice === "8453"
        ? 8453
        : 84532;
  useEffect(() => {
    setRequiredChainId(walletChainTarget);
    return () => setRequiredChainId(null);
  }, [setRequiredChainId, walletChainTarget]);

  // Esc closes; simple focus trap within the dialog.
  useEffect(() => {
    if (!props.open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const root = dialogRef.current;
    const focusables = () =>
      root
        ? Array.from(
            root.querySelectorAll<HTMLElement>(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((el) => !el.hasAttribute("disabled") && el.tabIndex !== -1)
        : [];
    window.setTimeout(() => {
      const first = focusables()[0];
      first?.focus();
    }, 0);
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        props.onClose();
        return;
      }
      if (e.key !== "Tab" || !root) return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [props.open, props.onClose, step, configurePhase]);

  if (!props.open) return null;

  const record = props.view?.record ?? null;
  const sessionAddress = record?.sessionAddress ?? null;
  const fundChainId = record?.chainId === 8453 ? 8453 : 84532;
  const fundNetworkLabel =
    record?.chainId === 8453 ? "Base Mainnet" : "Base Sepolia";
  const sessionBudgetDisplay = record
    ? `${formatUsdcAtomic(record.approvedFundingExposureAtomic)} USDC`
    : parsedBudget.ok
      ? `${parsedBudget.human} USDC`
      : `${MVP_DEFAULT_BUDGET_HUMAN} USDC`;

  function run(
    label: string,
    fn: () => Promise<{
      ok: boolean;
      error?: string;
      data?: MvpPublicSessionView;
    }>,
    next?: WizardStep,
  ) {
    setError(null);
    setNotice(null);
    setNeedsReload(false);
    startTransition(() => {
      void fn()
        .then((res) => {
          if (!res.ok) {
            const msg = humanError(res.error ?? "unknown");
            setError(msg);
            if (isStaleServerActionError(res.error ?? "")) setNeedsReload(true);
            return;
          }
          if (res.data) {
            props.onUpdated(res.data);
            notifyMvpSessionChanged();
          }
          setNotice(label);
          if (next) setStep(next);
        })
        .catch((err: unknown) => {
          const msg = friendlyActionFailure(err);
          setError(msg);
          if (isStaleServerActionError(err)) setNeedsReload(true);
        });
    });
  }

  // Capability comes from the server env probe (AGENTHIRE_MVP_REAL_SESSION_OPS),
  // not from whether a current session record is mounted into the wizard.
  const liveOpsReady =
    props.realOpsEnabled === true || props.view?.realOpsEnabled === true;
  const isLiveSession = props.view?.record?.sessionMode === "live";
  const devSurface = process.env.NODE_ENV !== "production";
  const showSimulatedFund = !isLiveSession && devSurface;
  // Production: unavailable only when we know live ops are off. Missing view
  // (fresh setup after a terminal session) must not look like a closed gate.
  const autonomousUnavailable = !liveOpsReady && !devSurface;
  const budgetMaxHuman = liveOpsReady
    ? MVP_LIVE_SPEND_CEILING_HUMAN
    : MVP_BUDGET_SOFT_WARN_HUMAN;
  const budgetHint = `Min: ${MVP_PRODUCT_MIN_BUDGET_HUMAN} USDC · Max: ${budgetMaxHuman} USDC`;
  const liveBudgetTooHigh =
    liveOpsReady &&
    parsedBudget.ok &&
    parsedBudget.atomic > MVP_LIVE_SPEND_CEILING_ATOMIC;

  function createSessionFromReview() {
    if (!parsedBudget.ok || autonomousUnavailable) return;
    if (networkChoice === "8453" && !liveOpsReady) {
      setError(
        "Base Mainnet autonomous payments need a live payment session.",
      );
      return;
    }
    if (liveBudgetTooHigh) {
      setError(
        `Live session budget cannot exceed ${MVP_LIVE_SPEND_CEILING_HUMAN} USDC.`,
      );
      return;
    }
    if (sessionAddress && !forceReplace) {
      const terminal =
        record?.status === "completed" ||
        record?.status === "disabled" ||
        record?.status === "disabled_uncertain" ||
        props.view?.lifecyclePhase === "expired" ||
        props.view?.lifecyclePhase === "disabled";
      if (!terminal) {
        setForceReplace(true);
        setError("A session already exists — click again to replace it.");
        return;
      }
    }
    run(
      liveOpsReady ? "Live session created" : "Session created",
      () =>
        actionMvpEnableAutonomous({
          forceDisableFirst: forceReplace || Boolean(sessionAddress),
          budgetAtomic: parsedBudget.atomic.toString(),
          durationMinutes,
          ownerWalletAddress: wallet.wallet.account ?? undefined,
          liveMode: liveOpsReady === true,
          network:
            networkChoice === "8453" ? "eip155:8453" : "eip155:84532",
        }),
      2,
    );
  }

  return (
    <div
      className="ap-wizard-backdrop"
      role="presentation"
      data-testid="autonomous-setup-wizard"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="ap-wizard ap-wizard-designed"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="ap-wizard-header ap-wizard-header-designed">
          <div className="ap-wizard-header-main">
            <WalletTileIcon />
            <div>
              <h2 id={titleId}>Set up Autonomous Payments</h2>
              <p className="ap-wizard-subtitle">
                Create a payment session with your own spending limit and
                duration.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="ap-icon-button"
            aria-label="Close setup"
            data-testid="ap-wizard-close"
            onClick={props.onClose}
          >
            ×
          </button>
        </header>

        <ol
          className="ap-wizard-steps ap-wizard-steps-designed"
          aria-label="Setup steps"
        >
          {(
            [
              [1, "Configure"],
              [2, "Fund"],
              [3, "Activate"],
            ] as const
          ).map(([n, label], idx, arr) => (
            <Fragment key={label}>
              {idx > 0 ? (
                <li className="ap-step-connector-item" aria-hidden="true">
                  <span className="ap-step-connector" />
                </li>
              ) : null}
              <li
                data-active={step === n ? "true" : "false"}
                data-done={step > n ? "true" : "false"}
                data-pos={
                  idx === 0 ? "start" : idx === arr.length - 1 ? "end" : "mid"
                }
                aria-current={step === n ? "step" : undefined}
              >
                <span className="ap-step-label">{label}</span>
              </li>
            </Fragment>
          ))}
        </ol>

        {step === 1 && configurePhase === "edit" ? (
          <div className="ap-wizard-body" data-testid="ap-wizard-step-configure">
            <section className="ap-wizard-section" aria-labelledby="ap-net-label">
              <h3 id="ap-net-label">Network</h3>
              <p className="ap-section-hint">
                Select the network for this payment session.
              </p>
              <div
                className="ap-network-cards"
                role="radiogroup"
                aria-label="Network"
                data-testid="ap-wizard-network"
              >
                <button
                  type="button"
                  className="ap-network-card"
                  data-selected={networkChoice === "8453" ? "true" : "false"}
                  data-testid="ap-network-mainnet"
                  aria-pressed={networkChoice === "8453"}
                  aria-label="Base Mainnet"
                  title="Base Mainnet"
                  onClick={() => setNetworkChoice("8453")}
                >
                  <span
                    className="ap-radio"
                    data-checked={networkChoice === "8453" ? "true" : "false"}
                    aria-hidden="true"
                  />
                  <BaseNetworkGlyph />
                  <span className="ap-network-copy">
                    <strong>Base Mainnet</strong>
                  </span>
                </button>
                <button
                  type="button"
                  className="ap-network-card"
                  data-selected={networkChoice === "84532" ? "true" : "false"}
                  data-testid="ap-network-sepolia"
                  aria-pressed={networkChoice === "84532"}
                  aria-label="Base Sepolia — Test network (supported)"
                  title="Base Sepolia (supported)"
                  onClick={() => setNetworkChoice("84532")}
                >
                  <span
                    className="ap-radio"
                    data-checked={networkChoice === "84532" ? "true" : "false"}
                    aria-hidden="true"
                  />
                  <BaseNetworkGlyph />
                  <span className="ap-network-copy">
                    <strong>Base Sepolia</strong>
                  </span>
                </button>
              </div>
            </section>

            <section
              className="ap-wizard-section"
              aria-labelledby="ap-budget-label"
            >
              <h3 id="ap-budget-label">Session budget</h3>
              <p className="ap-section-hint">
                Maximum amount that can be spent during this session.
              </p>
              <div className="ap-budget-input-wrap">
                <input
                  id="ap-budget-input"
                  data-testid="ap-budget-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  className="ap-budget-mono"
                  value={budgetHuman}
                  onChange={(e) => setBudgetHuman(e.target.value)}
                  aria-invalid={
                    !parsedBudget.ok || liveBudgetTooHigh ? "true" : undefined
                  }
                  aria-describedby="ap-budget-hint"
                />
                <span className="ap-budget-token" aria-hidden="true">
                  <span className="ap-usdc-dot">$</span>
                  USDC
                </span>
              </div>
              <p
                id="ap-budget-hint"
                className="ap-budget-limit-hint"
                data-testid="ap-budget-limit-hint"
              >
                <span aria-hidden="true">ⓘ</span> {budgetHint}
              </p>
              {!parsedBudget.ok ? (
                <p
                  className="payment-mode-blocked"
                  role="alert"
                  data-testid="ap-budget-validation"
                >
                  {parsedBudget.reason}
                </p>
              ) : null}
              {liveBudgetTooHigh ? (
                <p
                  className="payment-mode-blocked"
                  role="alert"
                  data-testid="ap-budget-validation"
                >
                  Live session budget cannot exceed{" "}
                  {MVP_LIVE_SPEND_CEILING_HUMAN} USDC.
                </p>
              ) : null}
              {softWarn ? (
                <p className="ap-budget-warn" data-testid="ap-budget-soft-warn">
                  {softWarn}
                </p>
              ) : null}
            </section>

            <section
              className="ap-wizard-section"
              aria-labelledby="ap-duration-label"
            >
              <h3 id="ap-duration-label">Session duration</h3>
              <p className="ap-section-hint">
                How long this session can be used for (maximum 60 minutes).
              </p>
              <div
                className="ap-duration-grid"
                role="group"
                aria-label="Session duration"
                data-testid="ap-wizard-duration"
              >
                {MVP_ALLOWED_DURATION_MINUTES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="ap-duration-option"
                    data-selected={durationMinutes === m ? "true" : "false"}
                    data-testid={`ap-duration-${m}`}
                    aria-pressed={durationMinutes === m}
                    onClick={() => setDurationMinutes(m)}
                  >
                    {m} min
                  </button>
                ))}
              </div>
              <span className="sr-only" data-testid="ap-configure-duration-preview">
                {durationMinutes} minutes after activation
              </span>
            </section>

            {autonomousUnavailable ? (
              <p
                className="discreet-meta"
                role="status"
                data-testid="ap-wizard-unavailable"
              >
                Autonomous payments are currently unavailable (gates closed).
                You can still review your configuration.
              </p>
            ) : null}

            <div className="ap-wizard-footer">
              <button
                type="button"
                className="btn secondary"
                data-testid="ap-wizard-cancel"
                onClick={props.onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button ap-cta"
                data-testid="ap-wizard-review-session"
                disabled={!parsedBudget.ok || liveBudgetTooHigh}
                onClick={() => {
                  setError(null);
                  setConfigurePhase("review");
                }}
              >
                Review Session →
              </button>
            </div>
          </div>
        ) : null}

        {step === 1 && configurePhase === "review" ? (
          <div className="ap-wizard-body" data-testid="ap-wizard-step-review">
            <p className="ap-wizard-lede">
              Confirm these session settings. Nothing is created or funded until
              you continue.
            </p>
            <dl className="ap-wizard-facts" data-testid="ap-wizard-review-facts">
              <div>
                <dt>Network</dt>
                <dd data-testid="ap-configure-network-preview">
                  {networkChoice === "8453"
                    ? AGENT402_MAINNET_PINS.networkLabel
                    : SEPOLIA_QUICKNODE_PINS.networkLabel}
                </dd>
              </div>
              <div>
                <dt>Token</dt>
                <dd>USDC</dd>
              </div>
              <div>
                <dt>Duration</dt>
                <dd data-testid="ap-configure-duration-preview">
                  {durationMinutes} minutes after activation
                </dd>
              </div>
              <div>
                <dt>Budget</dt>
                <dd data-testid="ap-configure-budget-preview">
                  {parsedBudget.ok ? `${parsedBudget.human} USDC` : "—"}
                </dd>
              </div>
              <div>
                <dt>Limits</dt>
                <dd>
                  Software-enforced ceilings · no smart-contract spending lock
                </dd>
              </div>
            </dl>
            <div className="ap-wizard-footer">
              <button
                type="button"
                className="btn secondary"
                data-testid="ap-wizard-back-edit"
                onClick={() => setConfigurePhase("edit")}
              >
                Back
              </button>
              <button
                type="button"
                className="primary-button ap-cta"
                data-testid="ap-wizard-create-session"
                disabled={
                  pending ||
                  !parsedBudget.ok ||
                  autonomousUnavailable ||
                  liveBudgetTooHigh
                }
                onClick={createSessionFromReview}
              >
                {forceReplace
                  ? "Confirm & create session"
                  : "Continue to Fund →"}
              </button>
            </div>
            {autonomousUnavailable ? (
              <p
                className="discreet-meta"
                role="status"
                data-testid="ap-wizard-unavailable"
              >
                Autonomous payments are currently unavailable — session creation
                stays gated.
              </p>
            ) : null}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="ap-wizard-body" data-testid="ap-wizard-step-fund">
            <p className="ap-wizard-lede">
              Send exactly <strong>{sessionBudgetDisplay}</strong> to the
              dedicated session wallet using your connected header wallet. No
              token approval needed — a plain transfer only.
            </p>
            <div className="ap-fund-panel">
              <p className="ap-fund-label">Session wallet</p>
              <code data-testid="ap-wizard-session-address">
                {sessionAddress ?? "—"}
              </code>
              <p className="ap-fund-label">Exact amount</p>
              <p className="ap-fund-amount" data-testid="ap-wizard-fund-amount">
                {sessionBudgetDisplay}
              </p>
              {wallet.wallet.account ? (
                <p className="discreet-meta" data-testid="ap-wizard-owner-wallet">
                  Funding from {shorten(wallet.wallet.account)}
                </p>
              ) : (
                <p className="discreet-meta">
                  Connect your wallet in the header to fund the session.
                </p>
              )}
            </div>
            {wallet.wallet.account && wallet.wallet.chainId !== fundChainId ? (
              <div role="alert" className="ap-inline-alert">
                {fundChainId === 8453
                  ? "Wrong network. Switch to Base Mainnet."
                  : "Wrong network. Switch to Base Sepolia."}
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void wallet.requestSwitchNetwork()}
                >
                  Switch network
                </button>
              </div>
            ) : null}
            <div
              className="ap-real-fund-ready"
              data-testid="ap-wizard-real-fund-ready"
            >
              <p className="discreet-meta">
                {fundNetworkLabel}: a plain USDC transfer to the session address
                above — <strong>no token approval</strong>, exact budget only,
                confirmed in your wallet only after you click. The session
                spending ceiling is <strong>{MVP_LIVE_SPEND_CEILING_HUMAN} USDC</strong>. No automatic
                retry or refill.
                {fundChainId === 8453
                  ? " A Base Sepolia balance does not fund this session."
                  : ""}
              </p>
              <button
                type="button"
                className="secondary-button"
                data-testid="ap-wizard-real-fund"
                disabled={
                  pending ||
                  !sessionAddress ||
                  !wallet.wallet.account ||
                  !props.view?.record?.sessionId ||
                  (isLiveSession &&
                    BigInt(record?.approvedFundingExposureAtomic ?? "0") >
                      MVP_LIVE_SPEND_CEILING_ATOMIC)
                }
                onClick={() => {
                  const account = wallet.wallet.account;
                  const sessionId = props.view?.record?.sessionId;
                  const amount =
                    props.view?.record?.approvedFundingExposureAtomic;
                  const provider = wallet.getProvider();
                  if (
                    !account ||
                    !sessionAddress ||
                    !sessionId ||
                    !amount ||
                    !provider
                  ) {
                    setError(
                      `Connect MetaMask on ${fundNetworkLabel} before real funding.`,
                    );
                    return;
                  }
                  if (wallet.wallet.chainId !== fundChainId) {
                    setError(`Switch to ${fundNetworkLabel} before funding.`);
                    return;
                  }
                  const built = buildUsdcTransferFundingTx({
                    sessionId,
                    sessionAddress: sessionAddress as `0x${string}`,
                    amountAtomic: BigInt(amount),
                    from: account,
                    chainId: fundChainId,
                    allowAboveLiveCeiling:
                      props.view?.record?.sessionMode !== "live" &&
                      props.view?.offline === true,
                  });
                  if (!built.ok) {
                    setError(humanError(built.reason));
                    return;
                  }
                  setError(null);
                  setNotice("Waiting for wallet confirmation…");
                  startTransition(() => {
                    void (async () => {
                      const submitted = await submitUsdcFundingViaEip1193({
                        provider,
                        built,
                      });
                      if (submitted.status === "rejected") {
                        setNotice(null);
                        setError(submitted.message);
                        return;
                      }
                      if (
                        submitted.status === "insufficient" ||
                        submitted.status === "wrong_network" ||
                        submitted.status === "unknown"
                      ) {
                        setNotice(null);
                        setError(submitted.message);
                        return;
                      }
                      if (!submitted.txHash) {
                        setNotice(null);
                        setError("No funding transaction hash returned.");
                        return;
                      }
                      setNotice(
                        "Funding transaction submitted — waiting for confirmation…",
                      );
                      const receiptStatus = await waitForEip1193FundingReceipt({
                        provider,
                        txHash: submitted.txHash,
                        timeoutMs: 45_000,
                        pollMs: 1_200,
                      });
                      if (receiptStatus === "reverted") {
                        setNotice(null);
                        setError("Funding transaction reverted on-chain.");
                        return;
                      }
                      if (receiptStatus === "pending") {
                        setNotice(
                          `Funding still pending on ${fundNetworkLabel} — no automatic retry. Check MetaMask / explorer, then try again.`,
                        );
                        return;
                      }
                      setNotice(
                        "Funding confirmed on-chain. Verifying session USDC balance…",
                      );
                      let observedBalance: string | undefined;
                      const fundAsset =
                        fundChainId === 8453
                          ? AGENT402_MAINNET_PINS.asset
                          : SEPOLIA_QUICKNODE_PINS.asset;
                      try {
                        const balHex = (await provider.request({
                          method: "eth_call",
                          params: [
                            {
                              to: fundAsset,
                              data: `0x70a08231000000000000000000000000${sessionAddress
                                .slice(2)
                                .toLowerCase()}`,
                            },
                            "latest",
                          ],
                        })) as string;
                        if (
                          typeof balHex === "string" &&
                          /^0x[0-9a-fA-F]+$/.test(balHex)
                        ) {
                          observedBalance = BigInt(balHex).toString();
                        }
                      } catch {
                        observedBalance = undefined;
                      }
                      const confirmed = await actionMvpConfirmOnChainFunding({
                        txHash: submitted.txHash,
                        expectedSessionAddress: sessionAddress,
                        balanceAtomic: observedBalance,
                      });
                      if (!confirmed.ok) {
                        setNotice(null);
                        setError(humanError(confirmed.error));
                        return;
                      }
                      props.onUpdated(confirmed.data);
                      notifyMvpSessionChanged();
                      setNotice("Funding confirmed — session balance verified.");
                      setStep(3);
                    })().catch((err: unknown) => {
                      setNotice(null);
                      setError(friendlyActionFailure(err));
                    });
                  });
                }}
              >
                Fund with MetaMask (USDC transfer)
              </button>
            </div>
            {showSimulatedFund ? (
              <div
                className="ap-simulated-fund"
                data-testid="ap-wizard-simulated-fund"
              >
                <span className="ap-sim-badge">SIMULATED</span>
                <p>
                  Offline demo: confirm a mock MetaMask USDC transfer of{" "}
                  <strong>{sessionBudgetDisplay}</strong> scoped to this session
                  id only. This does not broadcast an on-chain transaction and
                  cannot activate a live session.
                </p>
                <button
                  type="button"
                  className="primary-button ap-cta"
                  data-testid="ap-wizard-mock-fund"
                  disabled={pending || !sessionAddress}
                  onClick={() =>
                    run(
                      "Funding confirmed (simulated)",
                      () =>
                        actionMvpMockFund({
                          chainId: wallet.wallet.chainId ?? 84532,
                          amountAtomic:
                            record?.approvedFundingExposureAtomic ?? undefined,
                        }),
                      3,
                    )
                  }
                >
                  Review &amp; confirm mock transfer
                </button>
              </div>
            ) : (
              <p className="discreet-meta" data-testid="ap-wizard-live-fund-only">
                Fund with your wallet only (exact budget, {fundNetworkLabel} USDC, no
                approval, no automatic retry).
                {fundChainId === 8453
                  ? " A Base Sepolia balance does not fund this session."
                  : ""}
              </p>
            )}
            <div className="ap-wizard-footer">
              <button
                type="button"
                className="btn secondary"
                onClick={props.onClose}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="ap-wizard-body" data-testid="ap-wizard-step-activate">
            <p className="ap-wizard-lede">
              Confirm funding, arm the session signer, and start the activation
              window. Activation is blocked if funding or the signer is missing.
            </p>
            <dl className="ap-wizard-facts">
              <div>
                <dt>Funding</dt>
                <dd data-testid="ap-wizard-funding-status">
                  {record?.fundingStatus === "funded_confirmed"
                    ? record.fundingSource === "on_chain"
                      ? "Confirmed (on-chain)"
                      : "Confirmed"
                    : "Missing"}
                </dd>
              </div>
              <div>
                <dt>Available balance</dt>
                <dd>
                  {props.view
                    ? `${formatUsdcAtomic(props.view.mockBalanceAtomic)} USDC`
                    : "0 USDC"}
                </dd>
              </div>
              <div>
                <dt>Budget</dt>
                <dd data-testid="ap-wizard-activate-budget">
                  {sessionBudgetDisplay}
                </dd>
              </div>
              <div>
                <dt>Signer</dt>
                <dd>
                  {record?.signerRuntimeStatus === "armed"
                    ? "Ready"
                    : "Waiting for activation"}
                </dd>
              </div>
            </dl>
            <button
              type="button"
              className="primary-button ap-cta"
              data-testid="ap-wizard-activate"
              disabled={
                pending || record?.fundingStatus !== "funded_confirmed"
              }
              onClick={() => {
                run("Session activated", () => actionMvpActivate());
              }}
            >
              Activate session
            </button>
            {props.view?.ready ? (
              <div className="ap-wizard-success" data-testid="ap-wizard-success">
                <p>
                  <strong>Session active.</strong> Hire an agent next — no
                  per-hire wallet signature needed for this one-shot budget.
                </p>
                <button
                  type="button"
                  className="primary-button ap-cta"
                  data-testid="ap-wizard-done"
                  onClick={props.onClose}
                >
                  Done
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {notice ? (
          <p className="discreet-meta" data-testid="ap-wizard-notice">
            {notice}
          </p>
        ) : null}
        {error ? (
          <div
            className="ap-action-error"
            role="alert"
            data-testid="ap-wizard-error"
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
      </div>
    </div>
  );
}
