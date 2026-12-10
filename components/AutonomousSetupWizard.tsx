"use client";

/**
 * Autonomous Payments — 3-step guided setup (Configure → Fund → Activate).
 * Offline Day-1: mock MetaMask funding is clearly labeled SIMULATED.
 */

import { useEffect, useState, useTransition } from "react";
import {
  actionMvpActivate,
  actionMvpEnableAutonomous,
  actionMvpMockFund,
} from "../src/ui/eip3009-mvp-actions.ts";
import type { MvpPublicSessionView } from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import { useWalletSession } from "./WalletSessionProvider.tsx";

export type WizardStep = 1 | 2 | 3;

function formatUsdc(atomic: string): string {
  try {
    const v = BigInt(atomic);
    const whole = v / 1_000_000n;
    const frac = (v % 1_000_000n)
      .toString()
      .padStart(6, "0")
      .replace(/0+$/, "");
    return frac ? `${whole}.${frac}` : whole.toString();
  } catch {
    return atomic;
  }
}

function shorten(addr: string): string {
  if (addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function humanError(code: string): string {
  if (code.includes("wrong_network")) {
    return "Wrong network — switch to Base Sepolia before funding.";
  }
  if (code.includes("not_funded")) {
    return "Fund the session before activation.";
  }
  if (code.includes("session_exists")) {
    return "A session already exists — disable it first, then create a new one.";
  }
  if (code.includes("insufficient")) {
    return "Insufficient funding for activation.";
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

  useEffect(() => {
    if (props.open) {
      setStep(props.initialStep ?? 1);
      setError(null);
      setNotice(null);
      setForceReplace(false);
    }
  }, [props.open, props.initialStep]);

  useEffect(() => {
    if (wallet.requiredChainId !== 84532) {
      wallet.setRequiredChainId(84532);
    }
  }, [wallet]);

  if (!props.open) return null;

  const record = props.view?.record ?? null;
  const sessionAddress = record?.sessionAddress ?? null;
  const budgetDisplay = record
    ? `${formatUsdc(record.approvedFundingExposureAtomic)} USDC`
    : "0.001 USDC";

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
    startTransition(() => {
      void fn().then((res) => {
        if (!res.ok) {
          setError(humanError(res.error ?? "unknown"));
          return;
        }
        if (res.data) props.onUpdated(res.data);
        setNotice(label);
        if (next) setStep(next);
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
              Recommended one-shot budget. AgentHire checks amount and recipient
              in software before each payment — these are operational limits, not
              a smart-contract ceiling.
            </p>
            <dl className="ap-wizard-facts">
              <div>
                <dt>Session budget</dt>
                <dd>0.001 USDC</dd>
              </div>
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
            </dl>
            <button
              type="button"
              className="primary-button ap-cta"
              data-testid="ap-wizard-create-session"
              disabled={pending}
              onClick={() => {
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
                      forceDisableFirst: forceReplace || Boolean(sessionAddress),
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
              Send exactly <strong>0.001 USDC</strong> to the dedicated session
              wallet using your connected header wallet. No token approval
              needed — a plain transfer only.
            </p>
            <div className="ap-fund-panel">
              <p className="ap-fund-label">Session wallet</p>
              <code data-testid="ap-wizard-session-address">
                {sessionAddress ?? "—"}
              </code>
              <p className="ap-fund-label">Exact amount</p>
              <p className="ap-fund-amount" data-testid="ap-wizard-fund-amount">
                0.001 USDC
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
              className="ap-simulated-fund"
              data-testid="ap-wizard-simulated-fund"
            >
              <span className="ap-sim-badge">SIMULATED</span>
              <p>
                Offline demo: confirm a mock MetaMask USDC transfer. This does
                not broadcast an on-chain transaction.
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
                    ? `${formatUsdc(props.view.mockBalanceAtomic)} USDC`
                    : "0 USDC"}
                </dd>
              </div>
              <div>
                <dt>Budget</dt>
                <dd>{budgetDisplay}</dd>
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
          <p className="payment-mode-blocked" role="alert" data-testid="ap-wizard-error">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
