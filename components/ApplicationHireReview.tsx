"use client";

import type { ApplicationHireActionResult } from "../src/ui/application-hire-actions.ts";
import {
  applicationHireToEvidenceProps,
  applicationHireToLifecycle,
} from "../src/ui/application-hire-view-adapter.ts";
import { EvidenceViewer } from "./EvidenceViewer.tsx";

type OkResult = Extract<ApplicationHireActionResult, { ok: true }>;

function humanPath(pathKind: string): string {
  switch (pathKind) {
    case "jambo-historical-inspect":
      return "Historical Jambo inspection";
    case "jambo-fresh-hire-prep":
      return "Jambo fresh hire preparation";
    case "pga-draft":
      return "PGA wallet-facts draft";
    case "agent402-draft":
      return "Agent402 JSON validation draft";
    default:
      return pathKind;
  }
}

/**
 * User-facing hire review: agent/service, quote, risk, evidence.
 * Technical payloads stay in expandable details.
 */
export function ApplicationHireReview(props: {
  readonly result: OkResult;
  readonly modeLabel: string;
}) {
  const { view, routingLabel, rejectedClientFields, notes } = props.result;
  const lifecycle = applicationHireToLifecycle(view);
  const evidenceProps = applicationHireToEvidenceProps(view);

  const historical = view.evidence.historical === true;
  const draftOk =
    view.draftHire &&
    typeof view.draftHire === "object" &&
    "ok" in view.draftHire &&
    (view.draftHire as { ok: boolean }).ok;

  const quote =
    view.draftHire &&
    typeof view.draftHire === "object" &&
    "quote" in (view.draftHire as object)
      ? (view.draftHire as { quote?: { amountHuman?: string; network?: string } })
          .quote
      : null;

  return (
    <section
      className="application-hire-review"
      data-testid="application-hire-review"
      data-path-kind={view.pathKind}
      data-phase={view.phase}
      data-historical={String(historical)}
    >
      <h3>Hire proposal</h3>
      <p role="status">{humanPath(view.pathKind)}</p>

      {rejectedClientFields.length > 0 ? (
        <div className="callout danger" role="alert">
          Rejected unsafe client fields: {rejectedClientFields.join(", ")}.
          Server ignored trust/payment objects.
        </div>
      ) : null}

      <dl className="hire-review-meta">
        <div>
          <dt>Agent</dt>
          <dd>{view.selectedProviderKey ?? "No match"}</dd>
        </div>
        <div>
          <dt>Service / intent</dt>
          <dd>{view.detectedIntent ?? "—"}</dd>
        </div>
        <div>
          <dt>Payment ready</dt>
          <dd>{view.safety.paymentReady ? "Yes" : "No"}</dd>
        </div>
        <div>
          <dt>Live execution</dt>
          <dd>{view.safety.liveGateOpen ? "Open" : "Blocked"}</dd>
        </div>
      </dl>

      <p>{view.phaseReason}</p>

      {quote?.amountHuman ? (
        <div className="callout" role="note">
          <strong>Payment requirements</strong>
          <p>
            {quote.amountHuman}
            {quote.network ? ` on ${quote.network}` : ""} — unpaid draft for
            review only.
          </p>
        </div>
      ) : null}

      {historical ? (
        <div className="callout" role="note">
          <strong>Historical inspection</strong> — this is not a new hire and
          does not authorize payment. Settlement evidence is read-only.
        </div>
      ) : null}

      {view.pathKind === "jambo-fresh-hire-prep" ? (
        <div className="callout" role="note">
          <strong>Jambo fresh-hire preparation</strong> — unauthorized request
          prep only. A fresh quote is required. Historical success is not this
          session&apos;s payment authorization.
        </div>
      ) : null}

      {draftOk ? (
        <div className="callout" role="note">
          Draft hire present — unpaid quotation / review only. Approval UI is
          display-only unless you use the labeled mock wallet demo.
        </div>
      ) : null}

      <div className="callout danger" role="status">
        Real signing and payment remain inactive. Client trust flags cannot open
        the execution gate.
      </div>

      <EvidenceViewer
        lifecycle={lifecycle}
        ladder={evidenceProps.ladder}
        evidence={evidenceProps.evidence}
        evidenceJson={evidenceProps.evidenceJson}
        fixtureKind={evidenceProps.fixtureKind}
        fixtureOk={evidenceProps.fixtureOk}
        applicationEvidence={view.evidence}
      />

      <details className="application-hire-json">
        <summary>Technical evidence</summary>
        <p className="mono" role="note">
          mode={props.modeLabel} · routing={routingLabel}
        </p>
        <pre className="mono evidence-json" style={{ whiteSpace: "pre-wrap" }}>
          {JSON.stringify(
            {
              applicationHireId: view.applicationHireId,
              pathKind: view.pathKind,
              phase: view.phase,
              detectedIntent: view.detectedIntent,
              selectedProviderKey: view.selectedProviderKey,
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
    </section>
  );
}
