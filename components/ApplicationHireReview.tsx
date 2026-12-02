"use client";

import type { ApplicationHireActionResult } from "../src/ui/application-hire-actions.ts";
import {
  applicationHireToEvidenceProps,
  applicationHireToLifecycle,
} from "../src/ui/application-hire-view-adapter.ts";

type OkResult = Extract<ApplicationHireActionResult, { ok: true }>;

function humanPath(pathKind: string): string {
  switch (pathKind) {
    case "jambo-historical-inspect":
      return "Historical inspection";
    case "jambo-fresh-hire-prep":
      return "Jambo fresh hire preparation";
    case "pga-draft":
      return "Wallet facts hire preparation";
    case "agent402-draft":
      return "JSON validation hire preparation";
    default:
      return "Hire preparation";
  }
}

function humanStage(pathKind: string, historical: boolean): string {
  if (pathKind === "jambo-historical-inspect") {
    return "Historical result (read-only)";
  }
  if (historical) {
    return "Hire preparation — quote evidence is historical, not a live result";
  }
  return "Hire preparation — not paid execution";
}

function summarizeInputs(
  structured: Record<string, unknown> | null | undefined,
): string {
  if (!structured || Object.keys(structured).length === 0) return "None yet";
  const parts: string[] = [];
  if (typeof structured.address === "string") {
    parts.push(`address ${structured.address}`);
  }
  if (structured.data !== undefined) parts.push("JSON data supplied");
  if (structured.schema !== undefined) parts.push("JSON schema supplied");
  if (parts.length === 0) {
    return `${Object.keys(structured).length} field(s) supplied`;
  }
  return parts.join(" · ");
}

/**
 * User-facing hire review: agent/service/inputs/quote/next action.
 * Technical payloads stay collapsed. Not an execution-result dump.
 */
export function ApplicationHireReview(props: {
  readonly result: OkResult;
  readonly modeLabel: string;
  readonly agentLabel?: string | null;
  readonly serviceLabel?: string | null;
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

  const agentLabel =
    props.agentLabel ??
    view.coordinator?.relevantProviders?.[0]?.displayName ??
    view.selectedProviderKey ??
    "Matched agent";
  const serviceLabel =
    props.serviceLabel ??
    view.coordinator?.relevantProviders?.[0]?.selectedOperation?.label ??
    view.detectedIntent ??
    "Matched service";

  const nextAction = historical
    ? "Review the historical settlement evidence below. This does not authorize a new payment."
    : draftOk || view.pathKind === "jambo-fresh-hire-prep"
      ? "Review the unpaid quotation. Live payment remains closed in this demo."
      : "Continue the conversation if more inputs are needed.";

  return (
    <section
      className="application-hire-review"
      data-testid="application-hire-review"
      data-path-kind={view.pathKind}
      data-phase={view.phase}
      data-historical={String(historical)}
      data-stage={historical ? "result" : "hire-prep"}
    >
      <h3>Hire proposal</h3>
      <p role="status" data-testid="hire-stage-label">
        {humanStage(view.pathKind, historical)} · {humanPath(view.pathKind)}
      </p>

      {rejectedClientFields.length > 0 ? (
        <div className="callout danger" role="alert">
          Rejected unsafe client fields: {rejectedClientFields.join(", ")}.
          Server ignored trust/payment objects.
        </div>
      ) : null}

      <dl className="hire-review-meta">
        <div>
          <dt>Agent</dt>
          <dd>{agentLabel}</dd>
        </div>
        <div>
          <dt>Service</dt>
          <dd>{serviceLabel}</dd>
        </div>
        <div>
          <dt>Inputs</dt>
          <dd>
            {summarizeInputs(
              view.coordinator?.suppliedStructuredInputs ?? undefined,
            )}
          </dd>
        </div>
        <div>
          <dt>Quote status</dt>
          <dd>
            {quote?.amountHuman
              ? `${quote.amountHuman}${quote.network ? ` on ${quote.network}` : ""} (unpaid draft)`
              : historical
                ? "Historical settlement on record"
                : "No live quote — offline preparation only"}
          </dd>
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

      <p data-testid="hire-next-action">
        <strong>Next:</strong> {nextAction}
      </p>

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

      {view.pathKind === "jambo-historical-inspect" ? (
        <div className="callout" role="note" data-testid="historical-result-banner">
          <strong>Historical inspection</strong> — meaningful prior settlement
          evidence, labeled historical. Not a new hire and not reusable
          authorization.
          {view.evidence.settlementTxHash
            ? ` Settlement tx: ${view.evidence.settlementTxHash}`
            : ""}
        </div>
      ) : null}

      {historical && view.pathKind !== "jambo-historical-inspect" ? (
        <div className="callout" role="note">
          Quote/reference evidence may come from a historical fixture. This
          session is still unpaid hire preparation — not a completed service
          result.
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

      <details className="application-hire-json" data-testid="hire-tech-evidence">
        <summary>Technical evidence</summary>
        <p className="mono" role="note">
          mode={props.modeLabel} · routing={routingLabel} · lifecycle=
          {lifecycle.status}/{lifecycle.phase} · ladder=
          {evidenceProps.ladder.current}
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
              evidenceFixture: evidenceProps.fixtureKind,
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
