import type {
  ApplicationHirePhase,
  ApplicationPathKind,
} from "../src/hiring/application-hire-types.ts";
import {
  MARKETPLACE_PHASES,
  MARKETPLACE_PHASE_LABELS,
  phaseIndex,
  type ExecutionLifecycleView,
  type MarketplacePhase,
} from "../src/marketplace/execution-lifecycle.ts";

export function LifecycleStrip(props: {
  readonly lifecycle: ExecutionLifecycleView;
  /** Optional override when browsing Discover/Evaluate outside hire. */
  readonly highlightPhase?: MarketplacePhase;
  /** D10.4 — ApplicationHireView phase/path when present. */
  readonly applicationPhase?: ApplicationHirePhase;
  readonly pathKind?: ApplicationPathKind;
}) {
  const active = props.highlightPhase ?? props.lifecycle.phase;
  const activeIdx = phaseIndex(active);

  return (
    <div className="lifecycle-panel" data-testid="lifecycle-strip">
      <ol className="hire-steps lifecycle-steps" aria-label="Marketplace vertical slice">
        {MARKETPLACE_PHASES.map((phase, index) => (
          <li
            key={phase}
            className={
              index === activeIdx ? "active" : index < activeIdx ? "done" : undefined
            }
            aria-current={index === activeIdx ? "step" : undefined}
          >
            <span className="hire-step-index">{index + 1}</span>
            {MARKETPLACE_PHASE_LABELS[phase]}
          </li>
        ))}
      </ol>
      <p className="lifecycle-meta">
        {props.lifecycle.simulationOnly
          ? "Simulation / offline preparation only — UI approval is not live authorization."
          : "Offline preparation review."}
        {props.pathKind === "jambo-historical-inspect"
          ? " Historical evidence is not a new hire."
          : ""}
        {props.pathKind === "jambo-fresh-hire-prep"
          ? " Fresh hire prep remains unauthorized."
          : ""}
      </p>
      <details className="lifecycle-tech">
        <summary>Lifecycle details</summary>
        <p className="mono">
          status={props.lifecycle.status}; evidenceLadder=
          {props.lifecycle.evidenceLadder}; simulationOnly=
          {String(props.lifecycle.simulationOnly)}
          {props.applicationPhase
            ? `; applicationPhase=${props.applicationPhase}`
            : ""}
          {props.pathKind ? `; pathKind=${props.pathKind}` : ""}
        </p>
      </details>
    </div>
  );
}
