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

export function HireSessionContextStrip(props: {
  readonly servicePriceLabel?: string | null;
  readonly serviceNetwork?: string | null;
  readonly onSavePendingAndOpenPolicies?: () => void;
}) {
  const [session, setSession] = useState<MvpPublicSessionView | null>(null);

  useEffect(() => {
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
  }, []);

  const ready = Boolean(session?.ready);
  const budget = session?.record.approvedFundingExposureAtomic
    ? `${formatUsdcAtomic(session.record.approvedFundingExposureAtomic)} USDC`
    : null;
  const available = session?.mockBalanceAtomic
    ? `${formatUsdcAtomic(session.mockBalanceAtomic)} USDC`
    : null;
  const sepoliaCompatible =
    !props.serviceNetwork ||
    props.serviceNetwork === "eip155:84532" ||
    /sepolia/i.test(props.serviceNetwork);

  return (
    <div
      className="hire-session-context"
      data-testid="hire-session-context"
      data-ready={ready ? "true" : "false"}
      role="status"
    >
      {ready && sepoliaCompatible ? (
        <p>
          Autonomous session available
          {budget ? ` · budget ${budget}` : ""}
          {available ? ` · available ${available}` : ""}
          {props.servicePriceLabel
            ? ` · service ${props.servicePriceLabel}`
            : ""}
          . Hire fits the Base Sepolia session scope when the quote is within
          budget.
        </p>
      ) : (
        <p>
          Autonomous session{" "}
          {!sepoliaCompatible
            ? "unavailable for this service’s network"
            : "not active"}
          {props.servicePriceLabel
            ? ` · quoted ${props.servicePriceLabel}`
            : ""}
          .{" "}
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
            <Link href="/spending-policies" data-testid="hire-open-payment-policies">
              Open Payment Policies
            </Link>
          )}{" "}
          — your pending hire will be restored when you return.
        </p>
      )}
    </div>
  );
}
