"use client";

import { useState, useTransition } from "react";
import { d173LivePrepForPathKind } from "../src/payment/execution-prep/d173-live-capable-prep.ts";
import {
  actionAcquireQuickIntelUnpaidQuote,
  type QuickIntelUnpaidQuoteResult,
} from "../src/ui/d173-unpaid-quote-actions.ts";

/**
 * D17.3 — Honesty banner for QI / SYS84 / AgentKoin live-prep status.
 * Never presents fixture-only or blocked paths as available real payment.
 */
export function LiveCapablePrepBanner(props: {
  readonly pathKind: string;
  readonly structuredInputs: Record<string, unknown> | null;
}) {
  const prep = d173LivePrepForPathKind(props.pathKind);
  const [pending, startTransition] = useTransition();
  const [quote, setQuote] = useState<QuickIntelUnpaidQuoteResult | null>(null);

  if (!prep) return null;

  function onLoadQiUnpaid() {
    setQuote(null);
    startTransition(async () => {
      const next = await actionAcquireQuickIntelUnpaidQuote({
        pathKind: props.pathKind,
        structuredInputs: props.structuredInputs,
        allowNetwork: true,
      });
      setQuote(next);
    });
  }

  return (
    <section
      className="panel"
      data-testid="live-capable-prep-banner"
      data-disposition={prep.disposition}
      data-live-unpaid={String(prep.liveCapableUnpaidPrep)}
    >
      <h3>Live-capable preparation status</h3>
      <p className="lede" role="note">
        {prep.honesty}
      </p>
      <dl className="hire-review-meta">
        <div>
          <dt>Disposition</dt>
          <dd data-testid="live-prep-disposition">{prep.disposition}</dd>
        </div>
        <div>
          <dt>Paid Authorize</dt>
          <dd data-testid="live-prep-authorize">
            Unavailable — live gate closed
          </dd>
        </div>
        <div>
          <dt>Historically verified live paid</dt>
          <dd>false</dd>
        </div>
      </dl>
      {prep.blockers.length > 0 ? (
        <ul className="discreet-meta" data-testid="live-prep-blockers">
          {prep.blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      ) : null}
      {prep.liveCapableUnpaidPrep && prep.pathKind === "quickintel-draft" ? (
        <div className="task-console-actions">
          <button
            type="button"
            className="btn secondary"
            data-testid="qi-unpaid-quote-load"
            disabled={pending}
            onClick={onLoadQiUnpaid}
          >
            {pending ? "Loading unpaid quote…" : "Load fresh unpaid quote (GET)"}
          </button>
        </div>
      ) : null}
      {quote?.ok ? (
        <dl
          className="hire-review-meta"
          data-testid="qi-unpaid-quote-result"
          data-source={quote.source}
        >
          <div>
            <dt>Unpaid quote</dt>
            <dd data-testid="qi-unpaid-amount">{quote.amountHuman}</dd>
          </div>
          <div>
            <dt>payTo</dt>
            <dd className="mono">{quote.payTo}</dd>
          </div>
          <div>
            <dt>Network</dt>
            <dd>{quote.network}</dd>
          </div>
          <div>
            <dt>Paid execution authorized</dt>
            <dd>{String(quote.paidExecutionAuthorized)}</dd>
          </div>
        </dl>
      ) : null}
      {quote && !quote.ok ? (
        <p className="callout danger" role="alert" data-testid="qi-unpaid-quote-error">
          {quote.error}
        </p>
      ) : null}
    </section>
  );
}
