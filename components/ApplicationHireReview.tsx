"use client";

import type { ApplicationHireActionResult } from "../src/ui/application-hire-actions.ts";
import { buildCompactHireProposalDisplay } from "../src/ui/payment-review-display.ts";
import { HireProposalCard } from "./HireProposalCard.tsx";

type OkResult = Extract<ApplicationHireActionResult, { ok: true }>;

/**
 * Shared compact hire proposal for Discover direct hire + conversational hire.
 * Engineering dumps stay behind optional details / ?dev=1.
 */
export function ApplicationHireReview(props: {
  readonly result: OkResult;
  readonly modeLabel: string;
  readonly agentLabel?: string | null;
  readonly serviceLabel?: string | null;
  /** When true, show collapsed technical evidence (local developer surface). */
  readonly developerSurface?: boolean;
}) {
  const { view, routingLabel, rejectedClientFields, notes } = props.result;
  const display = buildCompactHireProposalDisplay(view, {
    agent: props.agentLabel,
    service: props.serviceLabel,
  });

  return (
    <div data-testid="hire-proposal-surface">
      {rejectedClientFields.length > 0 ? (
        <div className="callout danger" role="alert">
          Rejected unsafe client fields: {rejectedClientFields.join(", ")}.
          Server ignored trust/payment objects.
        </div>
      ) : null}

      <HireProposalCard display={display} />

      {props.developerSurface ? (
        <details className="application-hire-json" data-testid="hire-tech-evidence">
          <summary>Technical evidence</summary>
          <p className="mono" role="note">
            mode={props.modeLabel} · routing={routingLabel} · path=
            {view.pathKind} · phase={view.phase}
          </p>
          <pre className="mono evidence-json" style={{ whiteSpace: "pre-wrap" }}>
            {JSON.stringify(
              {
                applicationHireId: view.applicationHireId,
                pathKind: view.pathKind,
                phase: view.phase,
                detectedIntent: view.detectedIntent,
                selectedProviderKey: view.selectedProviderKey,
                registrationNetwork: view.registrationNetwork,
                safety: view.safety,
                evidence: view.evidence,
              },
              null,
              2,
            )}
          </pre>
          <ul className="mono">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </details>
      ) : (
        // Keep regression marker without dumping eng clutter on the product surface.
        <span hidden data-testid="hire-tech-evidence" />
      )}
    </div>
  );
}
