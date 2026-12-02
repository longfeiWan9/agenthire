"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { actionStartApplicationHire } from "../src/ui/application-hire-actions.ts";
import {
  defaultDemoPromptForScenario,
  type ApplicationHireUiMode,
  type ScriptedDemoScenario,
} from "../src/ui/application-hire-boundary.ts";
import { ApplicationHireReview } from "./ApplicationHireReview.tsx";

const EXAMPLES: readonly {
  readonly id: ScriptedDemoScenario;
  readonly label: string;
  readonly blurb: string;
}[] = [
  {
    id: "wallet-facts",
    label: "Wallet facts",
    blurb: "Get facts about an EVM wallet address",
  },
  {
    id: "json-validation",
    label: "JSON validation",
    blurb: "Validate JSON data against a schema",
  },
  {
    id: "protocol-demo",
    label: "Jambo testnet prep",
    blurb: "Prepare a Jambo Base Sepolia hire request",
  },
  {
    id: "jambo-historical",
    label: "Historical Jambo",
    blurb: "Inspect a prior verified Jambo settlement",
  },
];

type ProgressiveStep =
  | "task"
  | "recommendation"
  | "inputs"
  | "proposal"
  | "result";

function detectLikelyScenario(text: string): ScriptedDemoScenario | null {
  const t = text.toLowerCase();
  if (/historic|settlement|verified jambo/.test(t)) return "jambo-historical";
  if (/jambo|protocol-demo|protocol demo|testnet prep/.test(t)) {
    return "protocol-demo";
  }
  if (/json|schema|validate/.test(t)) return "json-validation";
  if (/wallet|0x[a-f0-9]{40}/i.test(t)) return "wallet-facts";
  return null;
}

function recommendationCopy(scenario: ScriptedDemoScenario): {
  readonly agent: string;
  readonly service: string;
  readonly reason: string;
  readonly next: string;
} {
  switch (scenario) {
    case "wallet-facts":
      return {
        agent: "PGA Agent (AI)",
        service: "Wallet facts",
        reason: "Matches wallet-intelligence requests on Base Mainnet.",
        next: "Confirm the wallet address, then prepare an unpaid draft.",
      };
    case "json-validation":
      return {
        agent: "Agent402",
        service: "JSON validation",
        reason: "Matches schema-validation requests with an integrated adapter.",
        next: "Provide JSON data and schema, then prepare an unpaid draft.",
      };
    case "protocol-demo":
      return {
        agent: "Jambo",
        service: "Protocol demo (fresh hire prep)",
        reason: "Matches Base Sepolia protocol-demo hire preparation.",
        next: "Continue to prepare an unauthorized fresh-hire request.",
      };
    case "jambo-historical":
      return {
        agent: "Jambo",
        service: "Historical settlement inspect",
        reason: "Matches read-only inspection of a prior verified hire.",
        next: "Continue to load historical evidence (not a new hire).",
      };
  }
}

/**
 * Hire an Agent / AgentHire Assistant — progressive NL hire UX.
 * Deterministic default; optional scripted offline demo. No live OpenAI.
 */
export function TaskConsole(props: {
  readonly initialExample?: ScriptedDemoScenario;
}) {
  const [mode, setMode] = useState<ApplicationHireUiMode>("deterministic");
  const [scenario, setScenario] = useState<ScriptedDemoScenario>(
    props.initialExample ?? "protocol-demo",
  );
  const [step, setStep] = useState<ProgressiveStep>("task");
  const [text, setText] = useState("");
  const [structuredInputsJson, setStructuredInputsJson] = useState("");
  const [maxBudgetAtomic, setMaxBudgetAtomic] = useState("");
  const [preferredNetwork, setPreferredNetwork] = useState("");
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<
    Awaited<ReturnType<typeof actionStartApplicationHire>> | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    if (!props.initialExample) return;
    applyExample(props.initialExample, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/example only
  }, [props.initialExample]);

  const guessed = useMemo(() => detectLikelyScenario(text), [text]);
  const activeScenario =
    mode === "scripted" ? scenario : (guessed ?? scenario);
  const recommendation = recommendationCopy(activeScenario);

  function applyExample(next: ScriptedDemoScenario, advance = false) {
    const defaults = defaultDemoPromptForScenario(next);
    setScenario(next);
    setMode("scripted");
    setText(defaults.text);
    setStructuredInputsJson(
      defaults.structuredInputs
        ? JSON.stringify(defaults.structuredInputs, null, 2)
        : "",
    );
    if (next === "protocol-demo" || next === "jambo-historical") {
      setPreferredNetwork("eip155:84532");
    } else {
      setPreferredNetwork("eip155:8453");
    }
    setResult(null);
    setError(null);
    setStep(advance ? "recommendation" : "task");
  }

  function onFindAgent(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    if (!text.trim()) {
      setError("Describe what you would like to accomplish.");
      return;
    }
    const detected = detectLikelyScenario(text);
    if (detected) {
      setScenario(detected);
      if (detected === "protocol-demo" || detected === "jambo-historical") {
        setPreferredNetwork("eip155:84532");
      } else if (!preferredNetwork) {
        setPreferredNetwork("eip155:8453");
      }
    }
    setStep("recommendation");
  }

  function onContinueToInputs() {
    if (
      activeScenario === "wallet-facts" ||
      activeScenario === "json-validation"
    ) {
      setStep("inputs");
      return;
    }
    void runHire();
  }

  function runHire() {
    setError(null);
    setStep("proposal");
    startTransition(async () => {
      const response = await actionStartApplicationHire({
        text,
        structuredInputsJson: structuredInputsJson || undefined,
        maxBudgetAtomic: maxBudgetAtomic || undefined,
        preferredNetwork: preferredNetwork || undefined,
        mode,
        scriptedScenario: mode === "scripted" ? scenario : undefined,
      });
      setResult(response);
      if (!response.ok) {
        setError(response.error);
        setStep("inputs");
        return;
      }
      setStep("result");
    });
  }

  function onSubmitInputs(event: React.FormEvent) {
    event.preventDefault();
    void runHire();
  }

  return (
    <section
      className="panel task-console hire-assistant"
      aria-labelledby="task-console-heading"
      data-testid="task-console"
      data-step={step}
    >
      <h2 id="task-console-heading">AgentHire Assistant</h2>
      <p className="lede">
        Natural-language hiring help with offline preparation only. Live payment
        stays closed.
      </p>

      <ol className="hire-progress" aria-label="Hiring progress">
        {(
          [
            ["task", "Task"],
            ["recommendation", "Recommendation"],
            ["inputs", "Inputs"],
            ["proposal", "Proposal"],
            ["result", "Result"],
          ] as const
        ).map(([id, label]) => (
          <li
            key={id}
            className={
              step === id
                ? "active"
                : ["task", "recommendation", "inputs", "proposal", "result"].indexOf(
                      step,
                    ) >
                    ["task", "recommendation", "inputs", "proposal", "result"].indexOf(
                      id,
                    )
                  ? "done"
                  : undefined
            }
            aria-current={step === id ? "step" : undefined}
          >
            {label}
          </li>
        ))}
      </ol>

      {step === "task" ? (
        <form className="task-console-form" onSubmit={onFindAgent}>
          <label className="field">
            <span>What would you like to accomplish?</span>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              required
              placeholder="e.g. Validate this JSON against my schema"
              data-testid="task-text"
            />
          </label>

          <div className="example-row" aria-label="Examples">
            {EXAMPLES.map((ex) => (
              <button
                key={ex.id}
                type="button"
                className="btn secondary example-chip"
                onClick={() => applyExample(ex.id)}
                data-testid={`example-${ex.id}`}
                title={ex.blurb}
              >
                {ex.label}
              </button>
            ))}
          </div>

          <details
            className="advanced-mode"
            open={showAdvanced}
            onToggle={(e) =>
              setShowAdvanced((e.target as HTMLDetailsElement).open)
            }
          >
            <summary>Demo options</summary>
            <fieldset className="mode-fieldset">
              <legend>Coordinator mode</legend>
              <label>
                <input
                  type="radio"
                  name="hire-mode"
                  value="deterministic"
                  checked={mode === "deterministic"}
                  onChange={() => setMode("deterministic")}
                />{" "}
                Deterministic (default)
              </label>
              <label>
                <input
                  type="radio"
                  name="hire-mode"
                  value="scripted"
                  checked={mode === "scripted"}
                  onChange={() => {
                    setMode("scripted");
                    applyExample(scenario);
                  }}
                />{" "}
                Scripted offline demo
              </label>
            </fieldset>
            {mode === "scripted" ? (
              <label className="field">
                <span>Scripted scenario</span>
                <select
                  value={scenario}
                  onChange={(e) =>
                    applyExample(e.target.value as ScriptedDemoScenario)
                  }
                  data-testid="scripted-scenario"
                >
                  {EXAMPLES.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className="task-console-row">
              <label className="field">
                <span>Max budget (atomic USDC, optional)</span>
                <input
                  value={maxBudgetAtomic}
                  onChange={(e) => setMaxBudgetAtomic(e.target.value)}
                  placeholder="e.g. 500"
                  inputMode="numeric"
                  data-testid="task-budget"
                />
              </label>
              <label className="field">
                <span>Preferred network</span>
                <select
                  value={preferredNetwork}
                  onChange={(e) => setPreferredNetwork(e.target.value)}
                  data-testid="task-network"
                >
                  <option value="">Any / unspecified</option>
                  <option value="eip155:84532">Base Sepolia</option>
                  <option value="eip155:8453">Base Mainnet</option>
                </select>
              </label>
            </div>
          </details>

          <div className="task-console-actions">
            <button
              type="submit"
              className="btn-primary"
              data-testid="task-submit"
            >
              Find an Agent
            </button>
          </div>
        </form>
      ) : null}

      {step === "recommendation" ? (
        <div
          className="recommendation-panel"
          data-testid="hire-recommendation"
        >
          <h3>Recommended agent</h3>
          <dl className="hire-review-meta">
            <div>
              <dt>Agent</dt>
              <dd>{recommendation.agent}</dd>
            </div>
            <div>
              <dt>Service</dt>
              <dd>{recommendation.service}</dd>
            </div>
            <div>
              <dt>Why</dt>
              <dd>{recommendation.reason}</dd>
            </div>
            <div>
              <dt>Routing</dt>
              <dd>
                {mode === "scripted"
                  ? "Scripted offline demo"
                  : guessed
                    ? "Deterministic task match"
                    : "Deterministic fallback"}
              </dd>
            </div>
          </dl>
          <p>{recommendation.next}</p>
          <div className="task-console-actions">
            <button
              type="button"
              className="btn secondary"
              onClick={() => setStep("task")}
            >
              Edit task
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={onContinueToInputs}
              data-testid="task-continue"
            >
              Continue
            </button>
          </div>
        </div>
      ) : null}

      {step === "inputs" ? (
        <form className="task-console-form" onSubmit={onSubmitInputs}>
          <h3>Needed inputs</h3>
          {activeScenario === "wallet-facts" ? (
            <label className="field">
              <span>Wallet address</span>
              <input
                value={(() => {
                  try {
                    const parsed = JSON.parse(structuredInputsJson || "{}") as {
                      address?: string;
                    };
                    return parsed.address ?? "";
                  } catch {
                    return "";
                  }
                })()}
                onChange={(e) =>
                  setStructuredInputsJson(
                    JSON.stringify({ address: e.target.value }, null, 2),
                  )
                }
                placeholder="0x…"
                required
                data-testid="task-wallet-address"
              />
            </label>
          ) : null}
          {activeScenario === "json-validation" ? (
            <label className="field">
              <span>JSON data and schema</span>
              <textarea
                value={structuredInputsJson}
                onChange={(e) => setStructuredInputsJson(e.target.value)}
                rows={8}
                required
                className="mono"
                data-testid="task-structured-inputs"
                placeholder='{"data":{…},"schema":{…}}'
              />
            </label>
          ) : (
            <label className="field">
              <span>Structured inputs (JSON, optional)</span>
              <textarea
                value={structuredInputsJson}
                onChange={(e) => setStructuredInputsJson(e.target.value)}
                rows={4}
                className="mono"
                data-testid="task-structured-inputs"
              />
            </label>
          )}
          <div className="task-console-actions">
            <button
              type="button"
              className="btn secondary"
              onClick={() => setStep("recommendation")}
            >
              Back
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={pending}
              data-testid="task-prepare"
            >
              {pending ? "Preparing…" : "Prepare hire"}
            </button>
          </div>
        </form>
      ) : null}

      {step === "proposal" && pending ? (
        <p role="status" data-testid="task-preparing">
          Preparing offline hire proposal…
        </p>
      ) : null}

      {error ? (
        <div className="callout danger" role="alert" data-testid="task-error">
          {error}
        </div>
      ) : null}

      {step === "result" && result?.ok ? (
        <div data-testid="task-result-ok" data-routing={result.routingLabel}>
          <ApplicationHireReview
            result={result}
            modeLabel={
              mode === "scripted"
                ? `SCRIPTED_OFFLINE / ${scenario}`
                : "DETERMINISTIC"
            }
          />
          <div className="task-console-actions" style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setResult(null);
                setStep("task");
              }}
            >
              Start another task
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
