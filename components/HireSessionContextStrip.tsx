"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { actionMvpGetSession } from "../src/ui/eip3009-mvp-actions.ts";
import { formatUsdcAtomic } from "../src/payment/autonomous/mvp-session-budget.ts";
import type { MvpPublicSessionView } from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import {
  AGENTHIRE_MVP_SESSION_CHANGED,
  AGENTHIRE_PAYMENT_MODE_CHANGED,
} from "../src/ui/payment-mode-events.ts";
import { describeHireSessionNetwork } from "../src/payment/autonomous/mvp-session-pins.ts";

/**
 * Autonomous session readiness — only when autonomous is selected and supported.
 * Render BELOW payment-method selection (D18.4-C H03).
 */
export function HireSessionContextStrip(props: {
  readonly servicePriceLabel?: string | null;
  readonly serviceNetwork?: string | null;
  readonly onSavePendingAndOpenPolicies?: () => void;
  /** When false, render nothing (manual mode or unsupported). */
  readonly visible?: boolean;
}) {
  const visible = props.visible !== false;
  const [session, setSession] = useState<MvpPublicSessionView | null>(null);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const refresh = () => {
      void actionMvpGetSession().then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setSession(null);
          return;
        }
        setSession(res.data);
      });
    };
    refresh();
    const poll = window.setInterval(refresh, 2000);
    const stopPoll = window.setTimeout(() => window.clearInterval(poll), 12_000);
    const onChanged = () => refresh();
    window.addEventListener(AGENTHIRE_PAYMENT_MODE_CHANGED, onChanged);
    window.addEventListener(AGENTHIRE_MVP_SESSION_CHANGED, onChanged);
    window.addEventListener("focus", onChanged);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.clearTimeout(stopPoll);
      window.removeEventListener(AGENTHIRE_PAYMENT_MODE_CHANGED, onChanged);
      window.removeEventListener(AGENTHIRE_MVP_SESSION_CHANGED, onChanged);
      window.removeEventListener("focus", onChanged);
    };
  }, [visible]);

  if (!visible) return null;

  const ready = Boolean(session?.ready);
  const budget = session?.record.approvedFundingExposureAtomic
    ? `${formatUsdcAtomic(session.record.approvedFundingExposureAtomic)} USDC`
    : null;
  const available = session?.mockBalanceAtomic
    ? `${formatUsdcAtomic(session.mockBalanceAtomic)} USDC`
    : null;
  const described = describeHireSessionNetwork({
    ready,
    serviceNetwork: props.serviceNetwork,
    record: session?.record
      ? {
          chainId: session.record.chainId,
          sessionId: session.record.sessionId,
          sessionAddress: session.record.sessionAddress,
        }
      : null,
  });

  return (
    <div
      className="hire-session-context"
      data-testid="hire-session-context"
      data-ready={described.tone === "ready" ? "true" : "false"}
      data-network={described.networkLabel ?? ""}
      role="status"
    >
      {described.tone === "ready" ? (
        <p>
          Active payment session
          {budget ? ` · allowance ${budget}` : ""}
          {available ? ` · available ${available}` : ""}
          {props.servicePriceLabel
            ? ` · required ${props.servicePriceLabel}`
            : ""}
          . Network {described.networkLabel}.
        </p>
      ) : (
        <p data-testid="autonomous-session-not-active">
          {described.tone === "missing"
            ? "No active payment session — "
            : described.lead.endsWith("— ")
              ? described.lead
              : `${described.lead} `}
          {described.lead.endsWith("— ") || described.tone === "missing"
            ? "Set up an autonomous payment session to continue. "
            : null}
          {props.onSavePendingAndOpenPolicies ? (
            <button
              type="button"
              className="linkish"
              data-testid="hire-open-payment-policies"
              onClick={props.onSavePendingAndOpenPolicies}
            >
              Set up Payment Policies
            </button>
          ) : (
            <Link
              href="/spending-policies"
              data-testid="hire-open-payment-policies"
            >
              Set up Payment Policies
            </Link>
          )}
          . Your pending hire will be restored when you return.
        </p>
      )}
    </div>
  );
}
