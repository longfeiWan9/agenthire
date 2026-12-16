"use client";

import type { HireCompletionSummary } from "../src/ui/successive-hire-lifecycle.ts";
import { CompletedHireCard } from "./CompletedHireCard.tsx";

/** Isolated display of a hire that already completed. Does not start a payment. */
export function CompletedHirePreview(props: {
  readonly summary: HireCompletionSummary;
  readonly banner: string;
}) {
  return (
    <section data-testid="completed-hire-preview">
      <div
        className="execution-state"
        data-tone={props.summary.tone}
        role="status"
        data-testid="completed-hire-banner"
      >
        {props.banner}
      </div>
      <CompletedHireCard
        summary={props.summary}
        onStartAnotherHire={() => {}}
        walletConnected={false}
      />
    </section>
  );
}
