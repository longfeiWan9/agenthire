"use client";

/**
 * Day-1 MVP — EIP-3009 autonomous session (operational, offline demo).
 * No Terminal. No private keys in the browser. Mock MetaMask funding labeled DEV.
 */

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import {
  actionMvpActivate,
  actionMvpDisable,
  actionMvpEnableAutonomous,
  actionMvpGetSession,
  actionMvpMockFund,
  actionMvpOfflineHire,
} from "../src/ui/eip3009-mvp-actions.ts";
import type { MvpPublicSessionView } from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import { useWalletSession } from "./WalletSessionProvider.tsx";

function formatUsdc(atomic: string): string {
  try {
    const v = BigInt(atomic);
    const whole = v / 1_000_000n;
    const frac = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
    return frac ? `${whole}.${frac}` : whole.toString();
  } catch {
    return atomic;
  }
}

function humanError(code: string): string {
  if (/Server Action .* was not found/i.test(code)) {
    return "This page is out of date with the running app. Reload to continue.";
  }
  if (code.includes("wrong_network")) {
    return "Wrong network — switch to Base Sepolia (chain 84532) before funding.";
  }
  if (code.includes("insufficient")) {
    const need = code.match(/need_([^_]+(?:\.[^_]+)?)_USDC/);
    if (need?.[1]) {
      return `Insufficient session budget — need ${need[1]} USDC for this hire.`;
    }
    return "Insufficient session budget for this hire.";
  }
  if (code.includes("expired") || code.includes("session_expired")) {
    return "Session expired — create and activate a new session.";
  }
  if (code.includes("uncertain")) {
    return "Uncertain payment outcome — session disabled. Read-only reconcile only; no retry.";
  }
  if (code.includes("payment_fail") || code.includes("payment_failure")) {
    return "Payment failed — session disabled. No automatic retry.";
  }
  if (code.includes("session_exists")) {
    return "A session already exists — disable it first, then enable again.";
  }
  if (code.includes("not_funded")) {
    return "Fund the session before activation.";
  }
  return code;
}

export function Eip3009SessionSection(props?: {
  readonly showNegativeDemo?: boolean;
}) {
  const wallet = useWalletSession();
  const [view, setView] = useState<MvpPublicSessionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hireResult, setHireResult] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [confirmReplace, setConfirmReplace] = useState(false);

  const refresh = useCallback(() => {
    void actionMvpGetSession().then((res) => {
      if (res.ok) setView(res.data);
    });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Prefer Base Sepolia for this session funding path.
  const setRequiredChainId = wallet.setRequiredChainId;
  useEffect(() => {
    setRequiredChainId(84532);
    return () => setRequiredChainId(null);
  }, [setRequiredChainId]);

  const record = view?.record ?? null;
  const hasLiveSession =
    Boolean(record?.sessionAddress) &&
    record?.signerRuntimeStatus !== "disabled" &&
    record?.status !== "disabled" &&
    record?.status !== "completed" &&
    record?.status !== "disabled_uncertain";

  function run(label: string, fn: () => Promise<{ ok: boolean; error?: string; data?: MvpPublicSessionView }>) {
    setError(null);
    setNotice(null);
    startTransition(() => {
      void fn()
        .then((res) => {
          if (!res.ok) {
            setError(humanError(res.error ?? "unknown"));
            return;
          }
          if (res.data) setView(res.data);
          setNotice(label);
          setConfirmReplace(false);
        })
        .catch((err: unknown) => {
          setError(
            humanError(err instanceof Error ? err.message : String(err)),
          );
        });
    });
  }

  return (
    <section
      className="spending-policy-card eip3009-mvp-card"
      data-testid="eip3009-session-section"
      data-controls="operational-not-erc7710"
      data-mvp="day1-offline"
      aria-labelledby="eip3009-session-heading"
    >
      <h2 id="eip3009-session-heading">Autonomous payments (EIP-3009 session)</h2>
      <p className="discreet-meta">
        One-shot session budget for independent x402 hires. Limits are{" "}
        <strong>operational</strong> (app-enforced), not contract-enforced
        periodic ceilings. ERC-7710 remains a separate section below. No
        Terminal. Keys never leave the local app backend.
      </p>

      <div className="eip3009-mvp-grid" data-testid="eip3009-mvp-controls">
        <div>
          <h3>1. Enable</h3>
          <p className="discreet-meta">
            Creates a dedicated demo session address in local runtime storage
            (offline throwaway key).
          </p>
          <button
            type="button"
            className="primary-button"
            data-testid="eip3009-enable-autonomous"
            disabled={pending}
            onClick={() => {
              if (hasLiveSession && !confirmReplace) {
                setConfirmReplace(true);
                setError(
                  "Session already exists — click again to disable it and create a new one.",
                );
                return;
              }
              run("Autonomous payments enabled", () =>
                actionMvpEnableAutonomous({
                  forceDisableFirst: confirmReplace || hasLiveSession,
                }),
              );
            }}
          >
            {confirmReplace
              ? "Confirm: disable & create new session"
              : "Enable Autonomous Payments"}
          </button>
        </div>

        <div>
          <h3>2. Session budget & expiration</h3>
          <dl className="eip3009-session-status">
            <div>
              <dt>Session budget</dt>
              <dd data-testid="eip3009-budget">
                {record
                  ? `${formatUsdc(record.approvedFundingExposureAtomic)} USDC`
                  : "0.001 USDC (default)"}
              </dd>
            </div>
            <div>
              <dt>Expiration</dt>
              <dd data-testid="eip3009-expiry">
                {record?.expiresAtUnix
                  ? new Date(record.expiresAtUnix * 1000).toLocaleString()
                  : "60 minutes after Activation (not at creation)"}
              </dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd
                data-testid="eip3009-demo-lifecycle"
                data-phase={view?.lifecyclePhase ?? "unconfigured"}
                data-ready={view?.ready ? "true" : "false"}
              >
                {view?.lifecycleLabel ?? "unconfigured"}
              </dd>
            </div>
          </dl>
        </div>

        <div>
          <h3>3. Wallet funding</h3>
          <p className="discreet-meta">
            Plain USDC transfer to the session address — <strong>no approve</strong>.
            Requires Base Sepolia (84532).
          </p>
          <p data-testid="eip3009-session-address">
            Session address:{" "}
            <code>{record?.sessionAddress ?? "—"}</code>
          </p>
          <p data-testid="eip3009-fund-amount">
            Exact amount:{" "}
            <strong>
              {record
                ? `${formatUsdc(record.approvedFundingExposureAtomic)} USDC`
                : "0.001 USDC (default)"}
            </strong>
          </p>
          {wallet.wallet.account && wallet.wallet.chainId !== 84532 ? (
            <div data-testid="eip3009-wrong-network" role="alert">
              <p className="payment-mode-blocked">
                Wrong network (chain {wallet.wallet.chainId ?? "unknown"}). Switch
                to Base Sepolia.
              </p>
              <button
                type="button"
                className="secondary-button"
                data-testid="eip3009-switch-network"
                onClick={() => {
                  void wallet.requestSwitchNetwork();
                }}
              >
                Switch network
              </button>
            </div>
          ) : null}
          <div
            className="eip3009-dev-mock-fund"
            data-testid="eip3009-dev-mock-fund"
            data-dev-only="true"
          >
            <p className="discreet-meta">
              <strong>DEV offline mock:</strong> simulates a confirmed MetaMask
              USDC transfer (not on-chain). Hidden from production live mode.
            </p>
            <button
              type="button"
              className="primary-button"
              data-testid="eip3009-mock-fund"
              disabled={pending || !record?.sessionAddress}
              onClick={() =>
                run("Funding confirmed (offline mock)", () =>
                  actionMvpMockFund({
                    chainId: wallet.wallet.chainId ?? 84532,
                    amountAtomic: record?.approvedFundingExposureAtomic,
                  }),
                )
              }
            >
              Review &amp; confirm mock USDC transfer
            </button>
          </div>
          <p data-testid="eip3009-funding-status">
            Funding: {record?.fundingStatus ?? "not_funded"} · mock balance{" "}
            {view ? formatUsdc(view.mockBalanceAtomic) : "0"} USDC
          </p>
        </div>

        <div>
          <h3>4. Activate</h3>
          <p className="discreet-meta">
            Arms the constrained signer and starts the 60-minute clock. After
            activation, hires need no per-payment MetaMask signature.
          </p>
          <button
            type="button"
            className="primary-button"
            data-testid="eip3009-activate"
            disabled={pending || record?.fundingStatus !== "funded_confirmed"}
            onClick={() =>
              run("Session activated", () => actionMvpActivate())
            }
          >
            Activate session
          </button>
          <p data-testid="eip3009-signer-runtime">
            Signer: {record?.signerRuntimeLabel ?? "no signer / not armed"}
          </p>
        </div>

        <div>
          <h3>5. Hire (offline fixture)</h3>
          <p className="discreet-meta">
            One paid fixture request → local settlement → result → auto-disable.
            Use Hire assistant for the conversational path, or run a fixture hire
            here.
          </p>
          <button
            type="button"
            className="primary-button"
            data-testid="eip3009-fixture-hire"
            disabled={pending || !view?.ready}
            onClick={() => {
              setError(null);
              setHireResult(null);
              startTransition(() => {
                void actionMvpOfflineHire().then((res) => {
                  if (!res.ok) {
                    setError(humanError(res.error));
                    return;
                  }
                  setView(res.data.view);
                  if (!res.data.ok) {
                    setError(humanError(res.data.reason ?? "hire_failed"));
                    return;
                  }
                  setHireResult(
                    `Completed · receipt ${res.data.txHash?.slice(0, 12)}… · service OK`,
                  );
                });
              });
            }}
          >
            Run offline fixture hire
          </button>
          <p>
            Or continue in{" "}
            <Link href="/hire?assistant=deterministic">Hire assistant</Link> with
            EIP-3009 session mode selected.
          </p>
          {hireResult ? (
            <p data-testid="eip3009-hire-result" className="eip3009-success">
              {hireResult}
            </p>
          ) : null}
        </div>

        <div>
          <h3>Disable session</h3>
          <button
            type="button"
            className="secondary-button"
            data-testid="eip3009-disable"
            disabled={pending || !record?.sessionAddress}
            onClick={() =>
              run("Session disabled", () =>
                actionMvpDisable({ reason: "operator_disable" }),
              )
            }
          >
            Disable session
          </button>
        </div>
      </div>

      {props?.showNegativeDemo ? (
        <div
          className="eip3009-negative-demos"
          data-testid="eip3009-negative-demos"
          data-dev-only="true"
        >
          <h3>Negative UI demos (DEV)</h3>
          <button
            type="button"
            data-testid="eip3009-neg-insufficient"
            disabled={pending}
            onClick={() => {
              startTransition(() => {
                void actionMvpOfflineHire({
                  simulateFailure: "insufficient",
                }).then((res) => {
                  if (res.ok && !res.data.ok) {
                    setError(humanError(res.data.reason ?? "insufficient"));
                  }
                });
              });
            }}
          >
            Simulate insufficient budget
          </button>
          <button
            type="button"
            data-testid="eip3009-neg-expired"
            disabled={pending}
            onClick={() => {
              startTransition(() => {
                void actionMvpOfflineHire({ simulateFailure: "expired" }).then(
                  (res) => {
                    if (res.ok) setView(res.data.view);
                    setError(humanError("session_expired"));
                  },
                );
              });
            }}
          >
            Simulate expired session
          </button>
          <button
            type="button"
            data-testid="eip3009-neg-fail"
            disabled={pending}
            onClick={() => {
              startTransition(() => {
                void actionMvpOfflineHire({
                  simulateFailure: "payment_fail",
                }).then((res) => {
                  if (res.ok) setView(res.data.view);
                  setError(humanError("payment_failure"));
                });
              });
            }}
          >
            Simulate payment failure
          </button>
          <button
            type="button"
            data-testid="eip3009-neg-uncertain"
            disabled={pending}
            onClick={() => {
              startTransition(() => {
                void actionMvpOfflineHire({
                  simulateFailure: "uncertain",
                }).then((res) => {
                  if (res.ok) setView(res.data.view);
                  setError(humanError("uncertain"));
                });
              });
            }}
          >
            Simulate uncertain outcome
          </button>
        </div>
      ) : null}

      {notice ? (
        <p className="discreet-meta" data-testid="eip3009-notice">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p
          className="payment-mode-blocked"
          role="alert"
          data-testid="eip3009-error"
        >
          {error}
        </p>
      ) : null}
    </section>
  );
}
