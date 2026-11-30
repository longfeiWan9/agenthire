"use client";

import { useState, useTransition } from "react";
import { actionStartApplicationHire } from "../src/ui/application-hire-actions.ts";
import {
  APPLICATION_HIRE_UI_MODE,
  defaultDemoPromptForScenario,
  type ApplicationHireUiMode,
  type ScriptedDemoScenario,
} from "../src/ui/application-hire-boundary.ts";
import { ApplicationHireReview } from "./ApplicationHireReview.tsx";

const SCRIPTED_OPTIONS: readonly {
  readonly id: ScriptedDemoScenario;
  readonly label: string;
}[] = [
  {
    id: "protocol-demo",
    label: "Scripted · Jambo protocol-demo fresh hire prep",
  },
  { id: "json-validation", label: "Scripted · Agent402 JSON validation" },
  { id: "wallet-facts", label: "Scripted · PGA wallet facts" },
  { id: "jambo-historical", label: "Scripted · Jambo historical inspect" },
];

/**
 * Task Console — NL task + structured inputs → server startApplicationHire.
 * Deterministic default; explicit scripted model demo (no live OpenAI).
 */
export function TaskConsole() {
  const [mode, setMode] = useState<ApplicationHireUiMode>("deterministic");
  const [scenario, setScenario] =
    useState<ScriptedDemoScenario>("protocol-demo");
  const [text, setText] = useState(
    "Prepare Jambo protocol-demo fresh hire request",
  );
  const [structuredInputsJson, setStructuredInputsJson] = useState("");
  const [maxBudgetAtomic, setMaxBudgetAtomic] = useState("");
  const [preferredNetwork, setPreferredNetwork] = useState("eip155:84532");
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<
    Awaited<ReturnType<typeof actionStartApplicationHire>> | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  function applyScenarioDefaults(next: ScriptedDemoScenario) {
    const defaults = defaultDemoPromptForScenario(next);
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
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const response = await actionStartApplicationHire({
        text,
        structuredInputsJson: structuredInputsJson || undefined,
        maxBudgetAtomic: maxBudgetAtomic || undefined,
        preferredNetwork: preferredNetwork || undefined,
        mode,
        scriptedScenario: mode === "scripted" ? scenario : undefined,
        // Injection probes — server must reject / discard these:
        // (omitted unless testing; boundary tests cover rejection)
      });
      setResult(response);
      if (!response.ok) {
        setError(response.error);
      }
    });
  }

  return (
    <section
      className="panel task-console"
      aria-labelledby="task-console-heading"
      data-testid="task-console"
      data-mode={APPLICATION_HIRE_UI_MODE}
    >
      <h2 id="task-console-heading">Task Console</h2>
      <p className="lede">
        Natural-language hire request with optional structured inputs, budget,
        and network. Server calls{" "}
        <span className="mono">startApplicationHire</span> only — no live OpenAI
        from the browser.
      </p>
      <p className="mono filter-note" role="note">
        Default mode = DETERMINISTIC. Scripted mode uses labeled offline
        SCRIPTED_OFFLINE_TRANSPORT (zero model API calls).
      </p>

      <form className="task-console-form" onSubmit={onSubmit}>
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
                applyScenarioDefaults(scenario);
              }}
            />{" "}
            Scripted model demo (offline)
          </label>
        </fieldset>

        {mode === "scripted" ? (
          <label className="field">
            <span>Scripted demo scenario</span>
            <select
              value={scenario}
              onChange={(e) => {
                const next = e.target.value as ScriptedDemoScenario;
                setScenario(next);
                applyScenarioDefaults(next);
              }}
              data-testid="scripted-scenario"
            >
              {SCRIPTED_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label className="field">
          <span>Natural-language task</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            required
            data-testid="task-text"
          />
        </label>

        <label className="field">
          <span>Structured inputs (JSON, optional)</span>
          <textarea
            value={structuredInputsJson}
            onChange={(e) => setStructuredInputsJson(e.target.value)}
            rows={4}
            placeholder='{"address":"0x…"} or {"data":…,"schema":…}'
            data-testid="task-structured-inputs"
            className="mono"
          />
        </label>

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
              <option value="eip155:84532">Base Sepolia (eip155:84532)</option>
              <option value="eip155:8453">Base Mainnet (eip155:8453)</option>
            </select>
          </label>
        </div>

        <div className="task-console-actions">
          <button
            type="submit"
            className="btn-primary"
            disabled={pending}
            data-testid="task-submit"
          >
            {pending ? "Running…" : "Run application hire"}
          </button>
        </div>
      </form>

      {error ? (
        <div className="callout danger" role="alert" data-testid="task-error">
          {error}
        </div>
      ) : null}

      {result?.ok ? (
        <div data-testid="task-result-ok" data-routing={result.routingLabel}>
          <ApplicationHireReview
            result={result}
            modeLabel={
              mode === "scripted"
                ? `SCRIPTED_OFFLINE / ${scenario}`
                : "DETERMINISTIC"
            }
          />
        </div>
      ) : null}
    </section>
  );
}
