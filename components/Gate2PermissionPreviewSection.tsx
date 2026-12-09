"use client";

/**
 * D15.3-D4A — Gate 2 spending-permission review (offline / prepared-unsigned).
 * Never displays an offline preview as an active permission.
 * No developer logs on the normal product surface.
 */

import { useMemo, useState, useTransition } from "react";
import {
  actionGetGate2OfflinePreview,
  actionGetGate2bAuthorizationPackage,
  type Gate2PreviewActionResult,
} from "../src/ui/browser-x402-actions.ts";

type LifecycleUi =
  | "offline-simulated"
  | "prepared-unsigned"
  | "signed"
  | "active-verified-public";

function lifecycleLabel(state: LifecycleUi): string {
  switch (state) {
    case "offline-simulated":
      return "Offline simulated";
    case "prepared-unsigned":
      return "Prepared but unsigned";
    case "signed":
      return "Signed";
    case "active-verified-public":
      return "Active verified public permission";
  }
}

function lifecyclePill(state: LifecycleUi): string {
  if (state === "active-verified-public") return "status-pill status-pill-active";
  if (state === "signed") return "status-pill status-pill-pending";
  if (state === "prepared-unsigned") return "status-pill status-pill-pending";
  return "status-pill status-pill-unverified";
}

export function Gate2PermissionPreviewSection() {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<Gate2PreviewActionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lifecycle, setLifecycle] = useState<LifecycleUi>("offline-simulated");
  const [gate2b, setGate2b] = useState<Awaited<
    ReturnType<typeof actionGetGate2bAuthorizationPackage>
  > | null>(null);

  const preview = result?.ok ? result.preview : null;

  const identityBanner = useMemo(() => {
    if (!preview) return null;
    return {
      controller: preview.controllerEoa,
      hybrid: preview.delegatorHybrid,
      delegate: preview.delegate,
    };
  }, [preview]);

  function loadPreview(next: "offline-simulated" | "prepared-unsigned") {
    setError(null);
    setLifecycle(next);
    startTransition(() => {
      void actionGetGate2OfflinePreview({ lifecycleState: next }).then((res) => {
        if (!res.ok) {
          setError(res.error);
          setResult(null);
          return;
        }
        setResult(res);
      });
    });
  }

  return (
    <section
      className="card gate2-preview-section"
      data-testid="gate2-permission-preview"
    >
      <div className="gate2-preview-header">
        <div>
          <h2>Base Sepolia spending permission review</h2>
          <p className="gate2-preview-lede">
            Review who can spend, how much, where, and how to stop — before any
            real owner signature. This is preparation only.
          </p>
        </div>
        <span
          className={lifecyclePill(lifecycle)}
          data-testid="gate2-lifecycle-pill"
        >
          {lifecycleLabel(lifecycle)}
        </span>
      </div>

      <p className="gate2-not-active" data-testid="gate2-not-active-banner">
        Offline or prepared previews are never an active on-chain permission.
        Gate 2B authorization remains separately required.
      </p>

      <div className="gate2-actions">
        <button
          type="button"
          className="btn-primary"
          data-testid="gate2-load-offline"
          disabled={pending}
          onClick={() => loadPreview("offline-simulated")}
        >
          {pending ? "Building preview…" : "Show offline fixture preview"}
        </button>
        <button
          type="button"
          className="btn-secondary"
          data-testid="gate2-load-prepared"
          disabled={pending}
          onClick={() => loadPreview("prepared-unsigned")}
        >
          Mark prepared (unsigned)
        </button>
      </div>

      {error ? (
        <p className="sp-error" data-testid="gate2-preview-error">
          {error}
        </p>
      ) : null}

      {preview && identityBanner ? (
        <div className="gate2-preview-body" data-testid="gate2-preview-body">
          <div
            className="gate2-identity-banner"
            data-testid="gate2-identity-banner"
          >
            <p>
              <strong>Who controls the money</strong>
              <span>
                You — Hybrid smart account {identityBanner.hybrid}
              </span>
            </p>
            <p>
              <strong>Controller wallet (owner)</strong>
              <span>{identityBanner.controller}</span>
            </p>
            <p>
              <strong>Who may spend (delegate)</strong>
              <span>{identityBanner.delegate}</span>
            </p>
            <p className="gate2-separation-note">
              Owner EOA authorizes; Hybrid account is the delegator. They are
              not the same role.
            </p>
          </div>

          <dl className="gate2-terms" data-testid="gate2-terms">
            <div>
              <dt>What</dt>
              <dd>
                {preview.paymentToken.symbol} on {preview.chain.label} · period
                ceiling{" "}
                <strong>{preview.amounts.aggregatePerPeriodUsdc} USDC</strong>{" "}
                ({preview.amounts.aggregatePerPeriodAtomic} atomic)
              </dd>
            </div>
            <div>
              <dt>Per payment</dt>
              <dd>
                Preference {preview.amounts.maxPerPaymentUsdc} USDC —{" "}
                <strong>not</strong> enforced by the parent permission on-chain.
                Contract-enforced parent ceiling is the period aggregate only.
                Leaf redemptions may add a separate transfer-amount caveat later.
              </dd>
            </div>
            <div>
              <dt>Where</dt>
              <dd>Recipient {preview.payTo}</dd>
            </div>
            <div>
              <dt>Redeemer</dt>
              <dd>{preview.redeemer}</dd>
            </div>
            <div>
              <dt>How long</dt>
              <dd>
                Starts {preview.period.startIsoUtc} · Expires{" "}
                {preview.period.expiryIsoUtc} · resets every{" "}
                {preview.period.durationSeconds}s
              </dd>
            </div>
            <div>
              <dt>How to stop</dt>
              <dd>{preview.revocation.mechanism}</dd>
            </div>
            <div>
              <dt>Signature effect</dt>
              <dd>{preview.signing.effectOfSignature}</dd>
            </div>
          </dl>

          <ul className="gate2-review-lines" data-testid="gate2-review-lines">
            {preview.humanReviewLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>

          <p className="gate2-fixture-label" data-testid="gate2-fixture-label">
            {preview.fixtureLabel}
          </p>

          <div className="gate2-state-legend" data-testid="gate2-state-legend">
            <p>
              <span className="status-pill status-pill-unverified">
                Offline simulated
              </span>{" "}
              Local fixture preview only
            </p>
            <p>
              <span className="status-pill status-pill-pending">
                Prepared but unsigned
              </span>{" "}
              Ready for review — no signature requested here
            </p>
            <p>
              <span className="status-pill status-pill-pending">Signed</span>{" "}
              Requires separate Gate 2B authorization (not available in this
              panel)
            </p>
            <p>
              <span className="status-pill status-pill-active">
                Active verified public permission
              </span>{" "}
              Only after verified public permission evidence — never shown for
              offline fixtures
            </p>
          </div>
        </div>
      ) : (
        <p className="sp-empty-copy">
          Load the offline fixture preview to review the proposed Hybrid-bound
          spending permission. No wallet popup will open.
        </p>
      )}

      <div className="gate2b-readiness" data-testid="gate2b-readiness">
        <h3>Gate 2B authorization readiness</h3>
        <p className="gate2-not-active">
          Prepared — unsigned — no public spending authority. Signing is blocked
          until seller payTo and final session delegate are pinned and the PO
          issues a separate written Gate 2B approval.
        </p>
        <button
          type="button"
          className="btn-secondary"
          data-testid="gate2b-load-package"
          disabled={pending}
          onClick={() => {
            setError(null);
            startTransition(() => {
              void actionGetGate2bAuthorizationPackage().then((res) => {
                setGate2b(res);
                if (!res.ok) setError(res.error);
              });
            });
          }}
        >
          Show Gate 2B decision package
        </button>
        {gate2b?.ok ? (
          <div data-testid="gate2b-package-body">
            <p>
              <span className="status-pill status-pill-unverified">
                {gate2b.package.productLabel}
              </span>{" "}
              · signable={String(gate2b.package.signable)} ·{" "}
              {gate2b.package.label}
            </p>
            <dl className="gate2-terms">
              <div>
                <dt>Who controls the money</dt>
                <dd>Hybrid {gate2b.package.delegatorHybrid}</dd>
              </div>
              <div>
                <dt>Controller (owner)</dt>
                <dd>{gate2b.package.controllerEoa}</dd>
              </div>
              <div>
                <dt>Session delegate</dt>
                <dd>
                  {gate2b.package.proposedDelegateStatus === "PINNED"
                    ? gate2b.package.proposedDelegate
                    : "UNRESOLVED — PO keygen required"}
                </dd>
              </div>
              <div>
                <dt>Recipient (lab seller payTo)</dt>
                <dd>
                  {gate2b.package.payToStatus === "PINNED"
                    ? gate2b.package.payTo
                    : "UNRESOLVED — PO confirms AgentHire-controlled address"}
                </dd>
              </div>
              <div>
                <dt>Period ceiling (on-chain)</dt>
                <dd>{gate2b.package.periodAmountUsdc} USDC / day</dd>
              </div>
              <div>
                <dt>Theoretical lifetime exposure</dt>
                <dd>
                  {gate2b.package.theoreticalLifetimeExposureUsdc} USDC over 7d
                  if continuously funded — not the same as the daily ceiling
                </dd>
              </div>
              <div>
                <dt>Per-payment preference</dt>
                <dd>
                  {gate2b.package.perPaymentPreferenceUsdc} USDC — not parent
                  on-chain
                </dd>
              </div>
              <div>
                <dt>Signable in principle</dt>
                <dd>
                  {String(gate2b.package.signableInPrinciple)} (wallet signing
                  still blocked)
                </dd>
              </div>
              <div>
                <dt>Blocking unresolved fields</dt>
                <dd>{gate2b.package.unresolvedBlockingFields.join(", ")}</dd>
              </div>
            </dl>
            <ul className="gate2-review-lines">
              {gate2b.package.humanReviewLines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
