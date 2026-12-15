"use client";

/**
 * Autonomous Payments — 3-step guided setup (Configure → Fund → Activate).
 * Offline Day-1: mock MetaMask funding is clearly labeled SIMULATED.
 * Session budget is user-editable (default / recommended 0.001 USDC).
 */

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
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
  MVP_DEFAULT_BUDGET_HUMAN,
  MVP_LIVE_SPEND_CEILING_ATOMIC,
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
    return "Live funding is capped at 0.001 USDC for the first public test.";
  }
  if (code.includes("real_ops_required")) {
    return "Live session ops are gated — AGENTHIRE_MVP_REAL_SESSION_OPS is not enabled.";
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
      setDurationMinutes(MVP_DEFAULT_DURATION_MINUTES);
      setNetworkChoice("84532");
    }
    wasOpen.current = props.open;
  }, [props.open, props.initialStep, props.view?.record?.approvedFundingExposureAtomic]);

  const setRequiredChainId = wallet.setRequiredChainId;
  useEffect(() => {
    setRequiredChainId(84532);
    return () => setRequiredChainId(null);
  }, [setRequiredChainId]);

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

  const liveOpsReady = props.view?.realOpsEnabled === true;
  const isLiveSession = props.view?.record?.sessionMode === "live";
  const devSurface = process.env.NODE_ENV !== "production";
  const showSimulatedFund = !isLiveSession && devSurface;
  const autonomousUnavailable = !liveOpsReady && !devSurface;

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
            <fieldset
              className="ap-wizard-network"
              data-testid="ap-wizard-network"
            >
              <legend>Network</legend>
              <label className="ap-choice">
                <input
                  type="radio"
                  name="ap-network"
                  value="84532"
                  checked={networkChoice === "84532"}
                  onChange={() => setNetworkChoice("84532")}
                  data-testid="ap-network-sepolia"
                />
                <span>Base Sepolia (84532)</span>
              </label>
              <label className="ap-choice ap-choice-disabled">
                <input
                  type="radio"
                  name="ap-network"
                  value="8453"
                  disabled
                  checked={false}
                  data-testid="ap-network-mainnet"
                />
                <span>
                  Base Mainnet (8453) — Autonomous payments are not currently
                  supported on Base Mainnet.
                </span>
              </label>
            </fieldset>

            <label className="ap-wizard-field">
              <span>Session duration</span>
              <select
                data-testid="ap-wizard-duration"
                value={durationMinutes}
                onChange={(e) =>
                  setDurationMinutes(Number(e.target.value) as MvpDurationMinutes)
                }
              >
                {MVP_ALLOWED_DURATION_MINUTES.map((m) => (
                  <option key={m} value={m}>
                    {m} minutes
                  </option>
                ))}
              </select>
              <span className="discreet-meta">
                Maximum 60 minutes. Expiry starts when the session is activated.
              </span>
            </label>

            <dl className="ap-wizard-facts" data-testid="ap-wizard-review-facts">
              <div>
                <dt>Network</dt>
                <dd data-testid="ap-configure-network-preview">Base Sepolia</dd>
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
                  {parsedBudget.ok
                    ? `${parsedBudget.human} USDC`
                    : "—"}
                </dd>
              </div>
              <div>
                <dt>Limits</dt>
                <dd>
                  Software-enforced ceilings · no smart-contract spending lock
                </dd>
              </div>
            </dl>
            <button
              type="button"
              className="primary-button ap-cta"
              data-testid="ap-wizard-create-session"
              disabled={
                pending ||
                !parsedBudget.ok ||
                autonomousUnavailable ||
                networkChoice !== "84532"
              }
              onClick={() => {
                if (!parsedBudget.ok || autonomousUnavailable) return;
                if (networkChoice !== "84532") {
                  setError(
                    "Autonomous payments are not currently supported on Base Mainnet.",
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
                    setError(
                      "A session already exists — click again to replace it.",
                    );
                    return;
                  }
                }
                run(
                  liveOpsReady
                    ? "Live session created"
                    : "Session created",
                  () =>
                    actionMvpEnableAutonomous({
                      forceDisableFirst:
                        forceReplace || Boolean(sessionAddress),
                      budgetAtomic: parsedBudget.atomic.toString(),
                      durationMinutes,
                      ownerWalletAddress: wallet.wallet.account ?? undefined,
                      liveMode: liveOpsReady === true,
                    }),
                  2,
                );
              }}
            >
              {forceReplace
                ? "Confirm & create session"
                : "Review Payment Session"}
            </button>
            {autonomousUnavailable ? (
              <p
                className="discreet-meta"
                role="status"
                data-testid="ap-wizard-unavailable"
              >
                Autonomous payments are currently unavailable.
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
                Base Sepolia: a plain USDC transfer to the session address
                above — <strong>no token approval</strong>, exact budget only,
                confirmed in your wallet only after you click. The session
                spending ceiling is <strong>0.001 USDC</strong>. No automatic
                retry or refill.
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
                      "Connect MetaMask on Base Sepolia before real funding.",
                    );
                    return;
                  }
                  if (wallet.wallet.chainId !== 84532) {
                    setError("Switch to Base Sepolia before funding.");
                    return;
                  }
                  const built = buildUsdcTransferFundingTx({
                    sessionId,
                    sessionAddress: sessionAddress as `0x${string}`,
                    amountAtomic: BigInt(amount),
                    from: account,
                    // Live mode never raises the ceiling; offline demos may.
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
                          "Funding still pending on Base Sepolia — no automatic retry. Check MetaMask / explorer, then try again.",
                        );
                        return;
                      }
                      setNotice(
                        "Funding confirmed on-chain. Verifying session USDC balance…",
                      );
                      // Offline browser mocks may expose a test balance via the provider.
                      let observedBalance: string | undefined;
                      try {
                        const balHex = (await provider.request({
                          method: "eth_call",
                          params: [
                            {
                              to: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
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
                Fund with your wallet only (exact budget, Base Sepolia USDC, no
                approval, no automatic retry).
              </p>
            )}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="ap-wizard-body" data-testid="ap-wizard-step-activate">
            <p className="ap-wizard-lede">
              Confirm funding, arm the session signer, and start the 60-minute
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
