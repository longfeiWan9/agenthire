"use client";

import type { ApplicationHireActionResult } from "../src/ui/application-hire-actions.ts";
import {
  applicationHireToEvidenceProps,
  applicationHireToLifecycle,
} from "../src/ui/application-hire-view-adapter.ts";
import { EvidenceViewer } from "./EvidenceViewer.tsx";
import { LifecycleStrip } from "./LifecycleStrip.tsx";

type OkResult = Extract<ApplicationHireActionResult, { ok: true }>;

function humanPhase(phase: string): string {
  return phase
    .replace(/([A-Z])/g, " $1")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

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
  const handoff = view.operatorHandoff;
  const jamboPrep = view.jamboFreshPrep;
  const draftOk =
    view.draftHire &&
    typeof view.draftHire === "object" &&
    "ok" in view.draftHire &&
    (view.draftHire as { ok: boolean }).ok;

  return (
    <section
      className="application-hire-review"
      data-testid="application-hire-review"
      data-path-kind={view.pathKind}
      data-phase={view.phase}
      data-historical={String(historical)}
    >
      <h3>Hire proposal</h3>
      <p role="status">
        {humanPath(view.pathKind)} · {humanPhase(view.phase)}
      </p>

      {rejectedClientFields.length > 0 ? (
        <div className="callout danger" role="alert">
          Rejected unsafe client fields: {rejectedClientFields.join(", ")}.
          Server ignored trust/payment/coordinator objects.
        </div>
      ) : null}

      <LifecycleStrip
        lifecycle={lifecycle}
        applicationPhase={view.phase}
        pathKind={view.pathKind}
      />

      <dl className="hire-review-meta">
        <div>
          <dt>Agent</dt>
          <dd>{view.selectedProviderKey ?? "No match"}</dd>
        </div>
        <div>
          <dt>Intent</dt>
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

      {historical ? (
        <div className="callout" role="note">
          <strong>Historical inspection</strong> — this is not a new hire and
          does not authorize payment. Settlement evidence is read-only.
        </div>
      ) : null}

      {view.pathKind === "jambo-fresh-hire-prep" ? (
        <div className="callout" role="note">
          <strong>Jambo fresh-hire preparation</strong> — unauthorized request
          prep only. A fresh quote is required. This does not authorize
          execution.
          {jamboPrep && typeof jamboPrep === "object" && "ok" in jamboPrep
            ? ` Preparation ${
                (jamboPrep as { ok: boolean }).ok ? "succeeded" : "failed"
              }.`
            : ""}
        </div>
      ) : null}

      {draftOk ? (
        <div className="callout" role="note">
          Draft hire present — unpaid quotation / review only. Mainnet drafts
          are not payment-executable here. Approval UI is display-only.
        </div>
      ) : null}

      {handoff ? (
        <div className="operator-handoff-preview" data-testid="operator-handoff">
          <h4>Operator handoff</h4>
          <p>
            Unauthorized preview for integrity review. Live payment gate remains
            closed.
          </p>
          <details>
            <summary>Handoff details</summary>
            <p className="mono">
              state={String((handoff as { state?: string }).state ?? "—")} ·
              authorized=
              {String(
                (handoff as { authorized?: boolean }).authorized ?? false,
              )}
            </p>
          </details>
        </div>
      ) : null}

      <div className="callout danger" role="status">
        Approval and execution controls are not live-capable in this UI. No
        signing, RPC, or payment from the browser.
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
          {JSON.stringify(view, null, 2)}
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
