"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useTransition,
} from "react";
import type { ConversationalDemoIntent } from "../src/demo/conversational-demo-intents.ts";
import {
  buildQuickNodeDirectDemoIntent,
  directHireFormSpecFor,
  parseDirectHireInputs,
  type DirectHireFormSpec,
} from "../src/ui/direct-hire-form.ts";
import {
  actionPrepareDirectHire,
  type DirectHireActionResult,
} from "../src/ui/direct-hire-actions.ts";
import { APPLICATION_HIRE_UI_MODE } from "../src/ui/application-hire-boundary.ts";
import type { ValidatedHireContext } from "../src/ui/hire-context.ts";
import {
  paymentAvailabilityForHireServiceKind,
  paymentAvailabilityForPathKind,
} from "../src/ui/service-payment-availability.ts";
import {
  PENDING_HIRE_STORAGE_KEY,
  type PendingHireSnapshot,
} from "../src/demo/conversational-demo-intents.ts";
import {
  actionMvpGetSession,
  actionMvpLiveHire,
} from "../src/ui/eip3009-mvp-actions.ts";
import type { MvpPublicSessionView } from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import {
  AGENTHIRE_MVP_SESSION_CHANGED,
} from "../src/ui/payment-mode-events.ts";
import { ApplicationHireReview } from "./ApplicationHireReview.tsx";
import { BrowserWalletPaymentPanel } from "./BrowserWalletPaymentPanel.tsx";
import { CompletedHireCard } from "./CompletedHireCard.tsx";
import { HirePaymentChoice } from "./HirePaymentChoice.tsx";
import { HireRecommendationCard } from "./HireRecommendationCard.tsx";
import { PaymentReviewFacts } from "./PaymentReviewFacts.tsx";
import { QuickNodeWalletPayment } from "./QuickNodeWalletPayment.tsx";
import { decideExecuteHireRoute } from "../src/ui/execute-hire-routing.ts";
import {
  buildDirectHireAutonomousCompletion,
  type DirectHireAutonomousCompletion,
} from "../src/ui/direct-hire-autonomous-completion.ts";
import { friendlyOperationName } from "../src/ui/product-copy.ts";
import {
  buildCompactPaymentReviewDisplay,
  formatFeeAmountLabel,
} from "../src/ui/payment-review-display.ts";
import { formatUsdcAtomic } from "../src/payment/autonomous/mvp-session-budget.ts";
import {
  AGENT402_MAINNET_PINS,
  autonomousMainnetSessionReady,
} from "../src/payment/autonomous/mvp-session-pins.ts";

type Stage = "form" | "recommendation" | "payment-review" | "completed";

export function DirectHirePrepare(props: {
  readonly context: ValidatedHireContext;
  readonly backHref: string;
  /** Isolated preview only. The live page leaves this unset. */
  readonly initialCompletion?: DirectHireAutonomousCompletion | null;
}) {
  const formSpec = useMemo(
    () => directHireFormSpecFor(props.context),
    [props.context],
  );
  const payCapability = useMemo(
    () => paymentAvailabilityForHireServiceKind(props.context.hireServiceKind),
    [props.context.hireServiceKind],
  );
  const [rawInputs, setRawInputs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>(
    props.initialCompletion ? "completed" : "form",
  );
  const [completion, setCompletion] =
    useState<DirectHireAutonomousCompletion | null>(
      props.initialCompletion ?? null,
    );
  const [result, setResult] = useState<Extract<
    DirectHireActionResult,
    { ok: true }
  > | null>(null);
  const [demoIntent, setDemoIntent] = useState<ConversationalDemoIntent | null>(
    null,
  );
  const [paymentMode, setPaymentMode] = useState<"manual" | "autonomous">(
    payCapability.manualPayment ? "manual" : "autonomous",
  );
  const [executeNote, setExecuteNote] = useState<string | null>(null);
  const [autonomousResult, setAutonomousResult] = useState<{
    readonly summary: string;
    readonly output: string;
    readonly paidLabel: string;
    readonly txHash?: string | null;
    readonly explorerUrl?: string | null;
  } | null>(null);
  const [mvpSessionView, setMvpSessionView] =
    useState<MvpPublicSessionView | null>(null);
  const [pending, startTransition] = useTransition();

  const refreshMvpSession = useCallback(() => {
    void actionMvpGetSession().then((res) => {
      if (res.ok) setMvpSessionView(res.data);
    });
  }, []);

  useEffect(() => {
    refreshMvpSession();
    const onChanged = () => refreshMvpSession();
    window.addEventListener(AGENTHIRE_MVP_SESSION_CHANGED, onChanged);
    window.addEventListener("focus", onChanged);
    const poll = window.setInterval(refreshMvpSession, 5_000);
    return () => {
      window.removeEventListener(AGENTHIRE_MVP_SESSION_CHANGED, onChanged);
      window.removeEventListener("focus", onChanged);
      window.clearInterval(poll);
    };
  }, [refreshMvpSession]);

  useEffect(() => {
    if (stage === "recommendation") {
      document.getElementById("hire-review-heading-region")?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
      document.getElementById("hire-review-heading")?.focus?.();
    }
    if (stage === "payment-review") {
      document.getElementById("payment-review-heading-region")?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
      document.getElementById("live-auth-confirm-heading")?.focus?.();
    }
  }, [stage]);

  const unavailableForHire =
    props.context.hireServiceKind === "protocol-demo" ||
    props.context.hireServiceKind === "jambo-historical";

  function onStartAnotherAutonomousHire() {
    setCompletion(null);
    setAutonomousResult(null);
    setExecuteNote(null);
    setResult(null);
    setDemoIntent(null);
    setError(null);
    setStage("form");
    try {
      window.sessionStorage.removeItem(PENDING_HIRE_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  function onFieldChange(id: string, value: string) {
    setRawInputs((prev) => ({ ...prev, [id]: value }));
  }

  function onReview() {
    setError(null);
    if (unavailableForHire) {
      setError("Hiring unavailable through AgentHire for this service.");
      return;
    }

    if (props.context.hireServiceKind === "quicknode-block-number") {
      const intent = buildQuickNodeDirectDemoIntent();
      if (!intent) {
        setError("QuickNode preparation is unavailable.");
        return;
      }
      setDemoIntent(intent);
      setResult(null);
      setStage("recommendation");
      return;
    }

    startTransition(async () => {
      const res = await actionPrepareDirectHire({
        agentIdentityKey: props.context.identityKey,
        serviceId: props.context.serviceId,
        rawInputs,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.openAiApiCalled || res.llmProviderCalled) {
        setError("Direct hire unexpectedly invoked an LLM provider.");
        return;
      }
      setDemoIntent(null);
      setResult(res);
      setStage("recommendation");
    });
  }

  return (
    <section
      className="direct-hire-prepare"
      data-testid="direct-hire-prepare"
      data-stage={stage}
      data-service-kind={props.context.hireServiceKind}
      data-llm="never"
    >
      {stage === "completed" && completion ? (
        <div data-testid="direct-hire-autonomous-completed">
          <div
            className="execution-state"
            data-tone={completion.summary.tone}
            role="status"
            data-testid="hire-execution-state"
          >
            {completion.banner}
          </div>
          <CompletedHireCard
            summary={completion.summary}
            onStartAnotherHire={onStartAnotherAutonomousHire}
            walletConnected={false}
          />
        </div>
      ) : null}

      {stage !== "completed" ? (
      <header className="page-heading">
        <h1>Prepare a Hire</h1>
        <p className="lede">
          Direct preparation — no AI conversation. Review details, then continue
          to the shared payment review. Nothing is paid until you approve.
        </p>
      </header>
      ) : null}

      {stage !== "completed" ? (
      <div className="panel" data-testid="direct-hire-summary">
        <dl className="service-meta">
          <div>
            <dt>Provider</dt>
            <dd>{props.context.displayName}</dd>
          </div>
          <div>
            <dt>Service</dt>
            <dd>{props.context.serviceName}</dd>
          </div>
          <div>
            <dt>Network</dt>
            <dd>{props.context.networkLabel}</dd>
          </div>
        </dl>
        <p>{props.context.serviceDescription}</p>
      </div>
      ) : null}

      {unavailableForHire ? (
        <div className="callout danger" role="alert" data-testid="direct-hire-unavailable">
          Hiring unavailable through AgentHire for this agent.
        </div>
      ) : null}

      {stage === "form" && !unavailableForHire ? (
        <DirectHireForm
          spec={formSpec}
          rawInputs={rawInputs}
          error={error}
          pending={pending}
          onChange={onFieldChange}
          onReview={onReview}
          onCancelHref={props.backHref}
        />
      ) : null}

      {stage === "recommendation" && demoIntent ? (
        <HireRecommendationCard
          facts={{
            operatorName: demoIntent.operator,
            serviceName: demoIntent.title,
            purpose: demoIntent.purpose,
            networkLabel: demoIntent.networkLabel,
            identityLabel: demoIntent.identityLabel,
            identityKind: "independent-x402",
            paymentMethodLabel:
              payCapability.manualPayment && payCapability.autonomousPayment
                ? "Pay with your wallet or a payment session"
                : payCapability.manualPayment
                  ? "Pay with your wallet"
                  : payCapability.autonomousPayment
                    ? "Pay with a payment session"
                    : "Currently unavailable for payment",
            paymentOptions: [
              { label: "Manual", available: payCapability.manualPayment },
              {
                label: "Autonomous",
                available: payCapability.autonomousPayment,
              },
            ],
            priceLabel: demoIntent.quotedPriceLabel,
            quoteFresh: false,
          }}
          onReviewHire={() => {
            setExecuteNote(null);
            setStage("payment-review");
          }}
        />
      ) : null}

      {stage === "recommendation" && result ? (
        <HireRecommendationCard
          facts={{
            operatorName: result.displayName,
            serviceName: result.serviceName,
            purpose:
              paymentAvailabilityForPathKind(result.view.pathKind).limitation ??
              "Review the details and the quote, then approve the payment yourself with your wallet.",
            networkLabel: result.networkLabel,
            identityLabel: `ERC-8004 ${result.identityKey}`,
            identityKind: "erc8004-verified",
            paymentMethodLabel: paymentAvailabilityForPathKind(
              result.view.pathKind,
            ).manualPayment
              ? "Pay with your wallet"
              : "Currently unavailable for payment",
            paymentOptions: [
              {
                label: "Manual",
                available: paymentAvailabilityForPathKind(result.view.pathKind)
                  .manualPayment,
              },
              {
                label: "Autonomous",
                available: paymentAvailabilityForPathKind(result.view.pathKind)
                  .autonomousPayment,
              },
            ],
            priceLabel: "See fresh quote on Review hire",
            quoteFresh: true,
          }}
          onReviewHire={() => {
            setExecuteNote(null);
            setStage("payment-review");
          }}
        />
      ) : null}

      {stage === "payment-review" && result ? (
        <div data-testid="direct-hire-payment-review">
          <ApplicationHireReview
            result={{
              ok: true,
              mode: APPLICATION_HIRE_UI_MODE,
              routingLabel: "DIRECT_HIRE / DETERMINISTIC / NO_LLM",
              rejectedClientFields: [],
              openAiApiCalled: false,
              view: result.view,
              notes: result.notes,
            }}
            modeLabel="DIRECT_HIRE / DETERMINISTIC"
            agentLabel={result.displayName}
            serviceLabel={result.serviceName}
          />
          <HirePaymentChoice
            visible
            manualSupported={payCapability.manualPayment}
            autonomousSupported={payCapability.autonomousPayment}
            serviceNetwork={props.context.registrationNetwork}
            onModeChange={setPaymentMode}
            onSavePendingAndOpenPolicies={() => {
              const snap: PendingHireSnapshot = {
                version: 1,
                savedAtIso: new Date().toISOString(),
                userTask: "direct-hire",
                stage: "payment-review",
                serviceNetwork: props.context.registrationNetwork,
              };
              window.sessionStorage.setItem(
                PENDING_HIRE_STORAGE_KEY,
                JSON.stringify(snap),
              );
              window.location.href = "/spending-policies";
            }}
          />
          {paymentMode === "autonomous" ? (
            <div className="payment-review-actions">
              <button
                type="button"
                className="btn-primary"
                data-testid="hire-execute-hire"
                data-payment-mode={paymentMode}
                disabled={pending}
                onClick={() => {
                  setExecuteNote(null);
                  setAutonomousResult(null);
                  const parsed = parseDirectHireInputs({
                    kind: "json-validation",
                    raw: rawInputs,
                  });
                  if (!parsed.ok) {
                    setExecuteNote(parsed.error);
                    return;
                  }
                  startTransition(async () => {
                    const latest = await actionMvpGetSession();
                    if (latest.ok) setMvpSessionView(latest.data);
                    const view = latest.ok ? latest.data : mvpSessionView;
                    if (
                      view?.record.chainId === 84532 &&
                      (view.record.sessionId != null ||
                        view.record.sessionAddress != null)
                    ) {
                      setExecuteNote("The active session is on Base Sepolia.");
                      return;
                    }
                    const armed =
                      autonomousMainnetSessionReady(view?.record) &&
                      view?.realOpsEnabled === true;
                    if (!armed) {
                      setExecuteNote(
                        "No active payment session — set up, fund, and activate a session under Payment Policies, then return here and click Execute Hire again. This hire will not auto-execute when you return.",
                      );
                      return;
                    }
                    const res = await actionMvpLiveHire({
                      hireId: `hire-direct-json-${Date.now().toString(36)}`,
                      chargeAmountAtomic: "1000",
                      serviceEndpoint: AGENT402_MAINNET_PINS.endpoint,
                      methodLabel: "json-validate",
                      requestBody: parsed.structuredInputs,
                    });
                    const hireFailed =
                      !res.ok ||
                      (res.ok && "ok" in res.data && res.data.ok === false);
                    if (hireFailed) {
                      const err = !res.ok
                        ? res.error
                        : "reason" in res.data &&
                            typeof res.data.reason === "string"
                          ? res.data.reason
                          : "autonomous_hire_failed";
                      setExecuteNote(
                        `Autonomous hire did not complete: ${err}. Check Payment Policies for session status — no automatic retry.`,
                      );
                      refreshMvpSession();
                      return;
                    }
                    if (!res.ok) return;
                    const labels = result
                      ? buildCompactPaymentReviewDisplay({ view: result.view })
                      : null;
                    const built = buildDirectHireAutonomousCompletion({
                      ok: res.data.ok,
                      serviceResult: res.data.serviceResult,
                      explorerUrl: res.data.explorerUrl,
                      verifiedOnChain:
                        res.data.runner?.settlement.verifiedOnChain ?? null,
                      txHash: res.data.txHash,
                      agent: labels?.agent || props.context.displayName,
                      service:
                        labels?.service ||
                        friendlyOperationName(
                          result?.serviceName || props.context.serviceName,
                        ),
                      feeLabel: formatFeeAmountLabel(
                        formatUsdcAtomic(res.data.chargeAmountAtomic),
                        "USDC",
                      ),
                      networkLabel: "Base Mainnet",
                    });
                    if (!built) {
                      setExecuteNote(
                        "Autonomous hire did not complete: completion_display_unavailable. Check Payment Policies for session status — no automatic retry.",
                      );
                      refreshMvpSession();
                      return;
                    }
                    setAutonomousResult(null);
                    setExecuteNote(null);
                    setCompletion(built);
                    setStage("completed");
                    try {
                      window.sessionStorage.removeItem(PENDING_HIRE_STORAGE_KEY);
                    } catch {
                      /* ignore */
                    }
                    refreshMvpSession();
                  });
                }}
              >
                {pending ? "Executing…" : "Execute Hire"}
              </button>
            </div>
          ) : payCapability.manualPayment ? (
            <BrowserWalletPaymentPanel
              hireView={result.view}
              developerSurface={false}
            />
          ) : (
            <div
              className="callout"
              role="status"
              data-testid="direct-hire-execute-blocked"
            >
              <p>
                Manual wallet payment is not available for this service. Use the
                supported payment method above.
              </p>
            </div>
          )}
          {executeNote ? (
            <p
              className="payment-mode-blocked"
              role="status"
              data-testid="hire-execute-blocked-reason"
            >
              {executeNote}
            </p>
          ) : null}
          <p className="discreet-meta" role="note" data-testid="direct-hire-no-llm">
            This page prepares the hire directly.
          </p>
        </div>
      ) : null}

      {stage === "payment-review" && demoIntent ? (
        <div
          className="panel"
          data-testid="direct-hire-payment-review"
          data-provider="quicknode"
        >
          <h2>Payment review</h2>
          <PaymentReviewFacts
            testId="direct-hire-payment-summary"
            rows={[
              { label: "Provider", value: demoIntent.operator },
              { label: "Service", value: demoIntent.title },
              { label: "Payment network", value: demoIntent.networkLabel },
              {
                label: "Service API",
                value: <span className="mono">{demoIntent.method}</span>,
              },
              {
                label: "Estimated fee",
                value: demoIntent.quotedPriceLabel,
                caption: "Previously observed",
              },
            ]}
          />
          <HirePaymentChoice
            visible
            manualSupported={payCapability.manualPayment}
            autonomousSupported={payCapability.autonomousPayment}
            serviceNetwork={demoIntent.networkCaip2}
            servicePriceLabel={demoIntent.quotedPriceLabel}
            onModeChange={setPaymentMode}
            onSavePendingAndOpenPolicies={() => {
              const snap: PendingHireSnapshot = {
                version: 1,
                savedAtIso: new Date().toISOString(),
                userTask: demoIntent.purpose || demoIntent.title,
                demoIntent,
                stage: "payment-review",
                serviceNetwork: demoIntent.networkCaip2,
              };
              window.sessionStorage.setItem(
                PENDING_HIRE_STORAGE_KEY,
                JSON.stringify(snap),
              );
              window.location.href = "/spending-policies";
            }}
          />
          {paymentMode === "manual" && payCapability.manualPayment ? (
            <QuickNodeWalletPayment
              method={demoIntent.method}
              serviceLabel={demoIntent.title}
            />
          ) : (
          <div className="payment-review-actions">
            <button
              type="button"
              className="btn-primary"
              data-testid="hire-execute-hire"
              data-payment-mode={paymentMode}
              disabled={pending}
              onClick={() => {
                setExecuteNote(null);
                setAutonomousResult(null);
                const decision = decideExecuteHireRoute({
                  paymentMode,
                  capability: {
                    manualPayment: payCapability.manualPayment,
                    autonomousPayment: payCapability.autonomousPayment,
                  },
                });
                if (decision.action === "block" || decision.action === "invoke_manual") {
                  setExecuteNote(
                    decision.action === "block"
                      ? decision.reason
                      : "Approve this payment in your wallet. Nothing is sent until you confirm.",
                  );
                  return;
                }
                // Autonomous: Category C requires an active armed live session.
                // Refresh first so a session just activated in Payment Policies is seen.
                startTransition(async () => {
                  const intent = demoIntent;
                  if (!intent) return;
                  const latest = await actionMvpGetSession();
                  if (latest.ok) setMvpSessionView(latest.data);
                  const view = latest.ok ? latest.data : mvpSessionView;
                  const armed =
                    view?.record.sessionMode === "live" &&
                    view.record.signerRuntimeStatus === "armed" &&
                    view.realOpsEnabled === true;
                  const spentPath =
                    view?.record.sessionMode === "live" &&
                    view.realOpsEnabled === true &&
                    (view.record.signerRuntimeStatus === "disabled" ||
                      view.record.status === "completed" ||
                      view.record.status === "disabled" ||
                      view.record.status === "disabled_uncertain" ||
                      view.record.oneShotExecutionStatus === "completed" ||
                      view.record.oneShotExecutionStatus === "disabled" ||
                      view.record.oneShotExecutionStatus ===
                        "disabled_uncertain");
                  if (!armed) {
                    setExecuteNote(
                      spentPath
                        ? "Your authorized session has already been used. Set up a new session in Payment Policies to continue."
                        : "No active payment session — set up, fund, and activate a session under Payment Policies, then return here and click Execute Hire again. This hire will not auto-execute when you return.",
                    );
                    return;
                  }
                  const hireId = `hire-direct-${intent.serviceId}-${Date.now().toString(36)}`;
                  const res = await actionMvpLiveHire({
                    hireId,
                    chargeAmountAtomic: "1000",
                    serviceEndpoint: intent.endpoint,
                    methodLabel: intent.method,
                  });
                  const hireFailed =
                    !res.ok ||
                    (res.ok && "ok" in res.data && res.data.ok === false);
                  if (hireFailed) {
                    const err =
                      !res.ok
                        ? res.error
                        : "reason" in res.data &&
                            typeof res.data.reason === "string"
                          ? res.data.reason
                          : "autonomous_hire_failed";
                    setExecuteNote(
                      `Autonomous hire did not complete: ${err}. Check Payment Policies for session status — no automatic retry.`,
                    );
                    refreshMvpSession();
                    return;
                  }
                  if (!res.ok) return;
                  const seller =
                    "sellerResult" in res.data && res.data.sellerResult
                      ? (res.data.sellerResult as {
                          ok?: boolean;
                          displayLabel?: string;
                          resultHex?: string;
                          resultDecoded?: string | null;
                        })
                      : null;
                  const output =
                    seller?.ok && seller.displayLabel
                      ? seller.displayLabel
                      : intent.method === "eth_blockNumber"
                        ? "Latest block hire completed via live autonomous session."
                        : "Autonomous hire completed via live session.";
                  setAutonomousResult({
                    summary: "Hire completed",
                    output,
                    paidLabel: intent.quotedPriceLabel,
                    txHash: res.data.txHash,
                    explorerUrl:
                      "explorerUrl" in res.data
                        ? (res.data.explorerUrl as string | null)
                        : null,
                  });
                  setExecuteNote(null);
                  try {
                    window.sessionStorage.removeItem(PENDING_HIRE_STORAGE_KEY);
                  } catch {
                    /* ignore */
                  }
                  refreshMvpSession();
                });
              }}
            >
              {pending ? "Executing…" : "Execute Hire"}
            </button>
          </div>
          )}
          {executeNote ? (
            <p
              className="payment-mode-blocked"
              role="status"
              data-testid="hire-execute-blocked-reason"
            >
              {executeNote}
            </p>
          ) : null}
          {autonomousResult ? (
            <div
              className="callout success"
              role="status"
              data-testid="direct-hire-autonomous-result"
            >
              <p>
                <strong>{autonomousResult.summary}</strong> —{" "}
                {autonomousResult.output}
              </p>
              <p className="discreet-meta">
                Paid {autonomousResult.paidLabel} on Base Sepolia via your active
                payment session.
              </p>
              {autonomousResult.explorerUrl ? (
                <p>
                  <a
                    href={autonomousResult.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View settlement on Basescan
                  </a>
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {stage !== "form" && stage !== "completed" ? (
        <div className="direct-hire-nav">
          <button
            type="button"
            className="btn secondary"
            onClick={() => {
              setStage("form");
              setResult(null);
              setDemoIntent(null);
              setError(null);
            }}
            data-testid="direct-hire-back"
          >
            Back
          </button>
          <Link className="btn ghost" href={props.backHref} data-testid="direct-hire-cancel">
            Cancel
          </Link>
        </div>
      ) : null}
    </section>
  );
}

function DirectHireForm(props: {
  readonly spec: DirectHireFormSpec;
  readonly rawInputs: Record<string, string>;
  readonly error: string | null;
  readonly pending: boolean;
  readonly onChange: (id: string, value: string) => void;
  readonly onReview: () => void;
  readonly onCancelHref: string;
}) {
  return (
    <form
      className="panel direct-hire-form"
      data-testid="direct-hire-form"
      onSubmit={(e) => {
        e.preventDefault();
        props.onReview();
      }}
    >
      <h2>Service inputs</h2>
      {props.spec.notes.map((note) => (
        <p key={note} className="discreet-meta" role="note">
          {note}
        </p>
      ))}
      {props.spec.fields.length === 0 ? (
        <p data-testid="direct-hire-no-params">
          No additional parameters are required for this operation.
        </p>
      ) : (
        props.spec.fields.map((field) => (
          <label key={field.id} className="direct-hire-field">
            <span>{field.label}</span>
            <span className="discreet-meta">{field.hint}</span>
            {field.kind === "select" ? (
              <select
                value={props.rawInputs[field.id] ?? ""}
                onChange={(e) => props.onChange(field.id, e.target.value)}
                data-testid={`direct-hire-field-${field.id}`}
                required={field.required}
              >
                <option value="">Select…</option>
                {field.options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            ) : field.kind === "json" ? (
              <textarea
                value={props.rawInputs[field.id] ?? ""}
                onChange={(e) => props.onChange(field.id, e.target.value)}
                placeholder={field.placeholder}
                rows={6}
                spellCheck={false}
                data-testid={`direct-hire-field-${field.id}`}
                required={field.required}
              />
            ) : (
              <input
                type="text"
                value={props.rawInputs[field.id] ?? ""}
                onChange={(e) => props.onChange(field.id, e.target.value)}
                placeholder={field.placeholder}
                data-testid={`direct-hire-field-${field.id}`}
                required={field.required}
              />
            )}
          </label>
        ))
      )}
      {props.error ? (
        <div className="callout danger" role="alert" data-testid="direct-hire-error">
          {props.error}
        </div>
      ) : null}
      <div className="direct-hire-actions">
        <Link className="btn secondary" href={props.onCancelHref} data-testid="direct-hire-cancel">
          Cancel
        </Link>
        <button
          type="submit"
          className="btn-primary"
          disabled={props.pending}
          data-testid="direct-hire-review"
        >
          {props.pending ? "Preparing…" : props.spec.reviewLabel}
        </button>
      </div>
    </form>
  );
}
