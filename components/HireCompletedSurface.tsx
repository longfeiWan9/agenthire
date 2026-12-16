"use client";

import type { HireCompletionSummary } from "../src/ui/successive-hire-lifecycle.ts";
import { CompletedHireCard } from "./CompletedHireCard.tsx";

/**
 * Manual-pay completed hire layout: status banner plus the completed card.
 * Hire an Agent uses this for manual and autonomous results on both networks.
 * `framed` wraps it in the payment-panel chrome. The payment panel already
 * provides that chrome, so it passes framed={false}.
 */
export function HireCompletedSurface(props: {
  readonly banner: string;
  readonly tone: "success" | "warning" | "error" | "default";
  readonly summary: HireCompletionSummary;
  readonly onStartAnotherHire: () => void;
  readonly startAnotherHref?: string;
  readonly walletConnected?: boolean;
  readonly paymentMode?: "manual" | "autonomous";
  readonly framed?: boolean;
}) {
  const body = (
    <>
      <h3 className="sr-only">Hire result</h3>
      <div
        className="execution-state"
        data-tone={props.tone === "default" ? undefined : props.tone}
        data-testid="hire-execution-state"
        role="status"
      >
        {props.banner}
      </div>
      <CompletedHireCard
        summary={props.summary}
        onStartAnotherHire={props.onStartAnotherHire}
        startAnotherHref={props.startAnotherHref}
        walletConnected={props.walletConnected}
      />
    </>
  );
  if (props.framed === false) return body;
  return (
    <section
      className="panel mock-browser-payment"
      data-testid="hire-completed-surface"
      data-hire-surface-phase="completed"
      data-payment-mode={props.paymentMode}
    >
      {body}
    </section>
  );
}
