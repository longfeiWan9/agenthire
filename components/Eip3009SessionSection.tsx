"use client";

/**
 * D15.3-D4D-F — EIP-3009 session status on Spending Policies.
 * Operational controls only — not ERC-7710 periodic contract ceilings.
 * No developer logs / raw JSON.
 */

import { useEffect, useState, useTransition } from "react";
import {
  actionDraftEip3009SessionProduct,
  actionGetEip3009SessionProduct,
} from "../src/ui/browser-x402-actions.ts";
import type { Eip3009SessionProductRecord } from "../src/payment/autonomous/eip3009-session-product-types.ts";
import { deriveDemoSessionLifecycle } from "../src/payment/autonomous/eip3009-demo-session-lifecycle-core.ts";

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

export function Eip3009SessionSection() {
  const [record, setRecord] = useState<Eip3009SessionProductRecord | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    void actionGetEip3009SessionProduct().then((res) => {
      if (!cancelled && res.ok) setRecord(res.record);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function onDraft() {
    setError(null);
    startTransition(() => {
      void actionDraftEip3009SessionProduct().then((res) => {
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setRecord(res.record);
      });
    });
  }

  return (
    <section
      className="spending-policy-card"
      data-testid="eip3009-session-section"
      data-controls="operational-not-erc7710"
      aria-labelledby="eip3009-session-heading"
    >
      <h2 id="eip3009-session-heading">EIP-3009 session (operational)</h2>
      <p className="discreet-meta">
        Isolated low-balance session path for independent x402 hires. Limits
        shown here are <strong>operational session controls</strong>, not
        contract-enforced periodic ceilings. ERC-7710 Hybrid remains a separate
        architecture.
      </p>

      {record && record.status !== "unconfigured" ? (
        <dl className="eip3009-session-status" data-testid="eip3009-session-dl">
          {(() => {
            const life = deriveDemoSessionLifecycle(record);
            return (
              <>
          <div>
            <dt>Session status</dt>
            <dd data-testid="eip3009-status">{record.status}</dd>
          </div>
          <div>
            <dt>Demo lifecycle</dt>
            <dd
              data-testid="eip3009-demo-lifecycle"
              data-phase={life.phase}
              data-ready={life.ready ? "true" : "false"}
            >
              {life.phaseLabel}
            </dd>
          </div>
          <div>
            <dt>Funding</dt>
            <dd data-testid="eip3009-funding-status">{life.fundingStatus}</dd>
          </div>
          <div>
            <dt>Signer runtime</dt>
            <dd
              data-testid="eip3009-signer-runtime"
              data-armed={
                record.signerRuntimeStatus === "armed" ? "true" : "false"
              }
            >
              {record.signerRuntimeLabel}
            </dd>
          </div>
          <div>
            <dt>Network / asset</dt>
            <dd>
              {record.networkLabel} · {record.assetSymbol}
            </dd>
          </div>
          <div>
            <dt>Approved funding exposure</dt>
            <dd>{formatUsdc(record.approvedFundingExposureAtomic)} USDC</dd>
          </div>
          <div>
            <dt>Per-hire maximum</dt>
            <dd>{formatUsdc(record.perHireMaximumAtomic)} USDC</dd>
          </div>
          <div>
            <dt>Allowed recipient / service</dt>
            <dd>
              {record.allowedRecipient ?? "—"}
              <br />
              <span className="discreet-meta">
                {record.allowedServiceEndpoint ?? "—"}
              </span>
            </dd>
          </div>
          <div>
            <dt>Session public address</dt>
            <dd data-testid="eip3009-session-address">
              {record.sessionAddress ?? "— (not recorded)"}
            </dd>
          </div>
          <div>
            <dt>Remaining session balance</dt>
            <dd>{record.remainingSessionBalanceLabel}</dd>
          </div>
          <div>
            <dt>Expiration</dt>
            <dd data-testid="eip3009-expiry">
              {record.expiresAtUnix
                ? new Date(record.expiresAtUnix * 1000).toLocaleString()
                : "— (starts 30m clock at activation, not creation)"}
            </dd>
          </div>
          <div>
            <dt>One-shot execution</dt>
            <dd>{record.oneShotExecutionStatus}</dd>
          </div>
          <div>
            <dt>Settlement result</dt>
            <dd>{record.settlementResult ?? "No public settlement this milestone"}</dd>
          </div>
          {record.demoCustodyNote ? (
            <div>
              <dt>Demo custody note</dt>
              <dd className="discreet-meta" data-testid="eip3009-custody-note">
                {record.demoCustodyNote}
              </dd>
            </div>
          ) : null}
              </>
            );
          })()}
        </dl>
      ) : (
        <p className="discreet-meta" data-testid="eip3009-session-empty">
          No session draft yet. Drafting records the selected QuickNode 0.001
          USDC Sepolia accept scope only — it does not generate keys, fund, or
          arm a signer. Runtime remains <strong>no signer / not armed</strong>.
        </p>
      )}

      <button
        type="button"
        className="primary-button"
        data-testid="eip3009-session-draft"
        disabled={pending}
        onClick={onDraft}
      >
        Draft session scope (no keys)
      </button>
      {error ? (
        <p className="payment-mode-blocked" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
