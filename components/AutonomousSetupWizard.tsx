"use client";

/**
 * Autonomous Payments — 3-step guided setup (Configure → Fund → Activate).
 * Offline Day-1: mock MetaMask funding is clearly labeled SIMULATED.
 * Session budget is user-editable (default / recommended 0.001 USDC).
 */

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  actionMvpActivate,
  actionMvpEnableAutonomous,
  actionMvpMockFund,
} from "../src/ui/eip3009-mvp-actions.ts";
import type { MvpPublicSessionView } from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import {
  budgetSoftWarning,
  formatUsdcAtomic,
  MVP_DEFAULT_BUDGET_HUMAN,
  parseUsdcToAtomic,
} from "../src/payment/autonomous/mvp-session-budget.ts";
import {
  buildUsdcTransferFundingTx,
  submitUsdcFundingViaEip1193,
} from "../src/payment/autonomous/mvp-real-funding.ts";
import {
  friendlyActionFailure,
  isStaleServerActionError,
  STALE_SERVER_ACTION_MESSAGE,
} from "../src/ui/stale-server-action.ts";
import { useWalletSession } from "./WalletSessionProvider.tsx";

export type WizardStep = 1 | 2 | 3;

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
  return code;
}

export function AutonomousSetupWizard(props: {
  readonly open: boolean;
  readonly initialStep?: WizardStep;
  readonly view: MvpPublicSessionView | null;
  readonly onClose: () => void;
  readonly onUpdated: (view: MvpPublicSessionView) => void;
}) {
  const wallet = useWalletSession();
  const [step, setStep] = useState<WizardStep>(props.initialStep ?? 1);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [forceReplace, setForceReplace] = useState(false);
  const [budgetHuman, setBudgetHuman] = useState(MVP_DEFAULT_BUDGET_HUMAN);
  const [needsReload, setNeedsReload] = useState(false);

  const parsedBudget = useMemo(
    () => parseUsdcToAtomic(budgetHuman),
    [budgetHuman],
  );
  const softWarn =
    parsedBudget.ok ? budgetSoftWarning(parsedBudget.atomic) : null;

  const wasOpen = useRef(false);
  useEffect(() => {
    // Initialize only when the wizard opens — do not reset mid-flow when
    // the parent session view refreshes after create/fund/activate.
    if (props.open && !wasOpen.current) {
      setStep(props.initialStep ?? 1);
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
    }
    wasOpen.current = props.open;
  }, [props.open, props.initialStep, props.view?.record?.approvedFundingExposureAtomic]);

  useEffect(() => {
    if (wallet.requiredChainId !== 84532) {
      wallet.setRequiredChainId(84532);
    }
  }, [wallet]);

  if (!props.open) return null;

  const record = props.view?.record ?? null;
  const sessionAddress = record?.sessionAddress ?? null;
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
          if (res.data) props.onUpdated(res.data);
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
        className="ap-wizard"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ap-wizard-title"
      >
        <header className="ap-wizard-header">
          <div>
            <p className="ap-wizard-kicker">Guided setup</p>
            <h2 id="ap-wizard-title">Set up autonomous payments</h2>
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

        <ol className="ap-wizard-steps" aria-label="Setup steps">
          <li data-active={step === 1 ? "true" : "false"} data-done={step > 1 ? "true" : "false"}>
            Configure
          </li>
          <li data-active={step === 2 ? "true" : "false"} data-done={step > 2 ? "true" : "false"}>
            Fund
          </li>
          <li data-active={step === 3 ? "true" : "false"}>Activate</li>
        </ol>

        {step === 1 ? (
          <div className="ap-wizard-body" data-testid="ap-wizard-step-configure">
            <p className="ap-wizard-lede">
              Choose a one-shot session budget. AgentHire checks amount and
              recipient in software before each payment — these are operational
              limits, not a smart-contract ceiling.
            </p>
            <label className="ap-budget-field" htmlFor="ap-budget-input">
              <span>Session budget (USDC)</span>
              <input
                id="ap-budget-input"
                data-testid="ap-budget-input"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={budgetHuman}
                onChange={(e) => setBudgetHuman(e.target.value)}
                aria-invalid={parsedBudget.ok ? undefined : "true"}
                aria-describedby="ap-budget-hint"
              />
            </label>
            <p id="ap-budget-hint" className="discreet-meta">
              Recommended default: {MVP_DEFAULT_BUDGET_HUMAN} USDC. Up to 6
              decimal places.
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
            {softWarn ? (
              <p className="ap-budget-warn" data-testid="ap-budget-soft-warn">
                {softWarn}
              </p>
            ) : null}
            <dl className="ap-wizard-facts">
              <div>
                <dt>Network</dt>
                <dd>Base Sepolia</dd>
              </div>
              <div>
                <dt>Token</dt>
                <dd>USDC</dd>
              </div>
              <div>
                <dt>Duration</dt>
                <dd>30 minutes after activation</dd>
              </div>
              <div>
                <dt>Budget</dt>
                <dd data-testid="ap-configure-budget-preview">
                  {parsedBudget.ok
                    ? `${parsedBudget.human} USDC`
                    : "—"}
                </dd>
              </div>
            </dl>
            <button
              type="button"
              className="primary-button ap-cta"
              data-testid="ap-wizard-create-session"
              disabled={pending || !parsedBudget.ok}
              onClick={() => {
                if (!parsedBudget.ok) return;
                if (sessionAddress && !forceReplace) {
                  const terminal =
                    record?.status === "completed" ||
                    record?.status === "disabled" ||
                    record?.status === "disabled_uncertain" ||
                    props.view?.lifecyclePhase === "expired" ||
                    props.view?.lifecyclePhase === "disabled";
                  if (!terminal) {
                    setForceReplace(true);
                    setError(
                      "A session already exists — click again to replace it.",
                    );
                    return;
                  }
                }
                run(
                  "Session created",
                  () =>
                    actionMvpEnableAutonomous({
                      forceDisableFirst:
                        forceReplace || Boolean(sessionAddress),
                      budgetAtomic: parsedBudget.atomic.toString(),
                    }),
                  2,
                );
              }}
            >
              {forceReplace ? "Confirm & create session" : "Continue"}
            </button>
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
                  Connect MetaMask in the header to fund in real mode.
                </p>
              )}
            </div>
            {wallet.wallet.account && wallet.wallet.chainId !== 84532 ? (
              <div role="alert" className="ap-inline-alert">
                Wrong network. Switch to Base Sepolia.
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
                Real MetaMask path (Base Sepolia): plain USDC transfer to the
                session address above — <strong>no token approval</strong>, exact
                budget only, wallet confirmation only after you click, wait for
                on-chain receipt. First public live ceiling remains{" "}
                <strong>0.001 USDC</strong> even if offline demos use other
                budgets. No automatic retry or refill.
              </p>
              <button
                type="button"
                className="secondary-button"
                data-testid="ap-wizard-real-fund"
                disabled={
                  pending ||
                  !sessionAddress ||
                  !wallet.wallet.account ||
                  !props.view?.record?.sessionId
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
                      "Connect MetaMask on Base Sepolia before real funding.",
                    );
                    return;
                  }
                  const built = buildUsdcTransferFundingTx({
                    sessionId,
                    sessionAddress: sessionAddress as `0x${string}`,
                    amountAtomic: BigInt(amount),
                    from: account,
                    // Offline UI may demo higher budgets; live gate still blocks
                    // above 0.001 unless allowAboveLiveCeiling is set — only allow
                    // when the product view is explicitly offline.
                    allowAboveLiveCeiling: props.view?.offline === true,
                  });
                  if (!built.ok) {
                    setError(humanError(built.reason));
                    return;
                  }
                  setError(null);
                  setNotice("Waiting for wallet confirmation…");
                  startTransition(() => {
                    void submitUsdcFundingViaEip1193({
                      provider,
                      built,
                      waitForReceipt: true,
                      getReceipt: async () => "pending",
                    }).then((res) => {
                      if (res.status === "rejected") {
                        setNotice(null);
                        setError(res.message);
                        return;
                      }
                      if (res.status === "pending") {
                        setNotice(res.message);
                        return;
                      }
                      if (res.status !== "confirmed") {
                        setNotice(null);
                        setError(res.message);
                        return;
                      }
                      setNotice(
                        "Funding confirmed on-chain. Refreshing session balance…",
                      );
                      // Live balance verification is a separate gate; offline
                      // demos continue to use the simulated fund path.
                    });
                  });
                }}
              >
                Fund with MetaMask (USDC transfer)
              </button>
            </div>
            <div
              className="ap-simulated-fund"
              data-testid="ap-wizard-simulated-fund"
            >
              <span className="ap-sim-badge">SIMULATED</span>
              <p>
                Offline demo: confirm a mock MetaMask USDC transfer of{" "}
                <strong>{sessionBudgetDisplay}</strong> scoped to this session
                id only. This does not broadcast an on-chain transaction.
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
          </div>
        ) : null}

        {step === 3 ? (
          <div className="ap-wizard-body" data-testid="ap-wizard-step-activate">
            <p className="ap-wizard-lede">
              Confirm funding, arm the session signer, and start the 30-minute
              window. Activation is blocked if funding or the signer is missing.
            </p>
            <dl className="ap-wizard-facts">
              <div>
                <dt>Funding</dt>
                <dd data-testid="ap-wizard-funding-status">
                  {record?.fundingStatus === "funded_confirmed"
                    ? props.view?.offline
                      ? "Confirmed (simulated)"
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
