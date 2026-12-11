"use client";

import { useState, useTransition } from "react";
import {
  actionLoadOfflineAdapterFixture,
  type OfflineAdapterFixtureResult,
} from "../src/ui/offline-adapter-fixture-actions.ts";

/**
 * D17.2-C — Show labelled offline fixture results for QI / SYS84 / AgentKoin.
 * Never opens payment gates or contacts providers.
 */
export function OfflineAdapterFixturePanel(props: {
  readonly pathKind: string;
  readonly structuredInputs: Record<string, unknown> | null;
}) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<OfflineAdapterFixtureResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  function onLoad() {
    setError(null);
    startTransition(async () => {
      const next = await actionLoadOfflineAdapterFixture({
        pathKind: props.pathKind,
        structuredInputs: props.structuredInputs,
      });
      if (!next.ok) {
        setResult(null);
        setError(next.error);
        return;
      }
      setResult(next);
    });
  }

  return (
    <section
      className="panel"
      data-testid="offline-adapter-fixture-panel"
      aria-labelledby="offline-adapter-fixture-heading"
    >
      <h3 id="offline-adapter-fixture-heading">Offline fixture result</h3>
      <p className="lede" role="note">
        Labelled offline fixture only — not a live provider response, not a paid
        settlement, and not a safety guarantee. This control is never a real
        payment option; Authorize stays closed unless a separate live path is
        explicitly enabled by the Product Owner.
      </p>
      <button
        type="button"
        className="btn secondary"
        data-testid="offline-adapter-fixture-load"
        disabled={pending}
        onClick={onLoad}
      >
        {pending ? "Loading fixture…" : "Show labelled offline fixture"}
      </button>
      {error ? (
        <p className="callout danger" role="alert" data-testid="offline-adapter-fixture-error">
          {error}
        </p>
      ) : null}
      {result ? (
        <dl className="hire-review-meta" data-testid="offline-adapter-fixture-result">
          <div>
            <dt>Fixture label</dt>
            <dd className="mono" data-testid="offline-adapter-fixture-label">
              {result.fixtureLabel}
            </dd>
          </div>
          <div>
            <dt>Meaning</dt>
            <dd data-testid="offline-adapter-fixture-meaning">{result.meaning}</dd>
          </div>
          <div>
            <dt>Adapter</dt>
            <dd className="mono">{result.adapterId}</dd>
          </div>
          <div>
            <dt>Payment ready</dt>
            <dd>{String(result.paymentReady)}</dd>
          </div>
          <div>
            <dt>Live gate</dt>
            <dd>{String(result.liveGateOpen)}</dd>
          </div>
        </dl>
      ) : null}
    </section>
  );
}
