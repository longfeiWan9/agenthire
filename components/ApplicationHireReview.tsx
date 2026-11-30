"use client";

import type { ApplicationHireActionResult } from "../src/ui/application-hire-actions.ts";
import {
  applicationHireToEvidenceProps,
  applicationHireToLifecycle,
} from "../src/ui/application-hire-view-adapter.ts";
import { EvidenceViewer } from "./EvidenceViewer.tsx";
import { LifecycleStrip } from "./LifecycleStrip.tsx";

type OkResult = Extract<ApplicationHireActionResult, { ok: true }>;

/**
 * Renders ApplicationHireView via LifecycleStrip + EvidenceViewer.
 * Distinguishes historical ≠ new hire; approval/execution not live-capable.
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

  return (
    <section
      className="application-hire-review"
      data-testid="application-hire-review"
      data-path-kind={view.pathKind}
      data-phase={view.phase}
      data-historical={String(historical)}
    >
      <h3>Application hire review</h3>
      <p className="mono" role="status">
        modeLabel={props.modeLabel} · {routingLabel}
      </p>
      {rejectedClientFields.length > 0 ? (
        <div className="callout danger" role="alert">
          Rejected client injection fields: {rejectedClientFields.join(", ")}.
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
          <dt>phase</dt>
          <dd>{view.phase}</dd>
        </div>
        <div>
          <dt>pathKind</dt>
          <dd>{view.pathKind}</dd>
        </div>
        <div>
          <dt>detectedIntent</dt>
          <dd>{view.detectedIntent ?? "—"}</dd>
        </div>
        <div>
          <dt>selectedProvider</dt>
          <dd>{view.selectedProviderKey ?? "—"}</dd>
        </div>
        <div>
          <dt>paymentReady</dt>
          <dd>{String(view.safety.paymentReady)}</dd>
        </div>
        <div>
          <dt>activeApprovalCreated</dt>
          <dd>{String(view.safety.activeApprovalCreated)}</dd>
        </div>
        <div>
          <dt>openAiApiCalled</dt>
          <dd>{String(view.safety.openAiApiCalled)}</dd>
        </div>
        <div>
          <dt>liveGateOpen</dt>
          <dd>{String(view.safety.liveGateOpen)}</dd>
        </div>
      </dl>

      <p className="mono">{view.phaseReason}</p>

      {historical ? (
        <div className="callout" role="note">
          <strong>Historical inspection</strong> — this is not a new hire and
          does not authorize payment. Settlement evidence is read-only from
          tracked fixtures.
        </div>
      ) : null}

      {view.pathKind === "jambo-fresh-hire-prep" ? (
        <div className="callout" role="note">
          <strong>Jambo fresh-hire preparation</strong> — unauthorized request
          prep only. Fresh quote required. Does not authorize execution. Operator
          handoff is for Day 11 integrity review, not payment.
          {jamboPrep && typeof jamboPrep === "object" && "ok" in jamboPrep
            ? ` prep.ok=${String((jamboPrep as { ok: boolean }).ok)}`
            : ""}
        </div>
      ) : null}

      {handoff ? (
        <div className="operator-handoff-preview" data-testid="operator-handoff">
          <h4>Operator handoff preview</h4>
          <p className="mono">
            state={String((handoff as { state?: string }).state ?? "—")} ·
            authorized=
            {String((handoff as { authorized?: boolean }).authorized ?? false)}
          </p>
          <p role="note">
            This handoff does not authorize execution. Integrity review for Day
            11 only. Live payment gate remains closed; Option B inactive.
          </p>
        </div>
      ) : null}

      {view.draftHire &&
      typeof view.draftHire === "object" &&
      "ok" in view.draftHire &&
      (view.draftHire as { ok: boolean }).ok ? (
        <div className="callout" role="note">
          Draft hire present — unpaid quotation / review only. Never claims
          paid. Mainnet drafts are not payment-executable here. Approval UI is
          display-only (activeApprovalCreated=false).
        </div>
      ) : null}

      <div className="callout danger" role="status">
        Approval / execution controls are not live-capable in this UI. No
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
        <summary>Serialized ApplicationHireView</summary>
        <pre className="mono evidence-json" style={{ whiteSpace: "pre-wrap" }}>
          {JSON.stringify(view, null, 2)}
        </pre>
      </details>

      <ul className="mono">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </section>
  );
}
