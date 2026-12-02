"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { actionStartApplicationHire } from "../src/ui/application-hire-actions.ts";
import {
  defaultDemoPromptForScenario,
  type ApplicationHireUiMode,
  type ScriptedDemoScenario,
} from "../src/ui/application-hire-boundary.ts";
import {
  mergeStructuredInputs,
  presentGuidedAssistantReply,
} from "../src/ui/guided-hire-conversation.ts";
import { ApplicationHireReview } from "./ApplicationHireReview.tsx";
import { MockBrowserPaymentPanel } from "./MockBrowserPaymentPanel.tsx";

const EXAMPLES: readonly {
  readonly id: ScriptedDemoScenario;
  readonly label: string;
  readonly blurb: string;
  readonly scriptedOnly?: boolean;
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
    scriptedOnly: true,
  },
];

type ChatMessage = {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
};

function nextMessageId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Hire an Agent / AgentHire Assistant — guided multi-turn hire UX.
 * Backend coordinator is authoritative. Deterministic default; optional
 * scripted offline demo. No live OpenAI. No live payment.
 */
export function TaskConsole(props: {
  readonly initialExample?: ScriptedDemoScenario;
}) {
  const [mode, setMode] = useState<ApplicationHireUiMode>("deterministic");
  const [scenario, setScenario] = useState<ScriptedDemoScenario>(
    props.initialExample ?? "protocol-demo",
  );
  const [taskText, setTaskText] = useState("");
  const [draftInput, setDraftInput] = useState("");
  const [structuredInputs, setStructuredInputs] = useState<
    Record<string, unknown>
  >({});
  const [structuredInputsJson, setStructuredInputsJson] = useState("");
  const [maxBudgetAtomic, setMaxBudgetAtomic] = useState("");
  const [preferredNetwork, setPreferredNetwork] = useState("");
  const [messages, setMessages] = useState<readonly ChatMessage[]>([]);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<
    Awaited<ReturnType<typeof actionStartApplicationHire>> | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [missingInputs, setMissingInputs] = useState<readonly string[]>([]);
  const taskGenerationRef = useRef(0);
  const requestGenerationRef = useRef(0);

  useEffect(() => {
    if (!props.initialExample) return;
    applyExample(props.initialExample);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/example only
  }, [props.initialExample]);

  function resetConversationState() {
    setMessages([]);
    setResult(null);
    setError(null);
    setMissingInputs([]);
    setStructuredInputs({});
    setStructuredInputsJson("");
  }

  function applyExample(next: ScriptedDemoScenario) {
    const defaults = defaultDemoPromptForScenario(next);
    taskGenerationRef.current += 1;
    setScenario(next);
    // Examples follow the currently selected coordinator mode unless the
    // example itself is explicitly labeled as a scripted demonstration.
    if (next === "jambo-historical" && mode !== "scripted") {
      setMode("scripted");
    }
    setTaskText(defaults.text);
    setDraftInput(defaults.text);
    setStructuredInputs(defaults.structuredInputs ?? {});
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
    setMessages([]);
    setResult(null);
    setError(null);
    setMissingInputs([]);
  }

  function startNewTask() {
    taskGenerationRef.current += 1;
    resetConversationState();
    setTaskText("");
    setDraftInput("");
    setPreferredNetwork("");
  }

  function runCoordinatorTurn(args: {
    readonly text: string;
    readonly structured: Record<string, unknown>;
    readonly userMessage: string;
    readonly preserveTaskText?: boolean;
  }) {
    const generation = taskGenerationRef.current;
    const requestId = ++requestGenerationRef.current;
    setError(null);
    if (!args.preserveTaskText) {
      setTaskText(args.text);
    }
    setMessages((prev) => [
      ...prev,
      {
        id: nextMessageId("user"),
        role: "user",
        content: args.userMessage,
      },
    ]);

    startTransition(async () => {
      const response = await actionStartApplicationHire({
        text: args.text,
        structuredInputsJson:
          Object.keys(args.structured).length > 0
            ? JSON.stringify(args.structured)
            : structuredInputsJson || undefined,
        maxBudgetAtomic: maxBudgetAtomic || undefined,
        preferredNetwork: preferredNetwork || undefined,
        mode,
        scriptedScenario: mode === "scripted" ? scenario : undefined,
      });

      // Ignore stale responses from an older task or superseded request.
      if (
        generation !== taskGenerationRef.current ||
        requestId !== requestGenerationRef.current
      ) {
        return;
      }

      if (!response.ok) {
        setError(response.error);
        setResult(response);
        setMessages((prev) => [
          ...prev,
          {
            id: nextMessageId("assistant"),
            role: "assistant",
            content: `I could not prepare that hire: ${response.error}`,
          },
        ]);
        return;
      }

      const reply = presentGuidedAssistantReply(response.view);
      setMissingInputs(reply.missingRequiredInputs);
      setResult(response);
      setStructuredInputs(args.structured);

      const assistantLines = [reply.summary];
      if (reply.recommendation) {
        assistantLines.push(
          `Recommended agent: ${reply.recommendation.agent} · ${reply.recommendation.service}`,
        );
      }
      if (reply.followUpQuestion) {
        assistantLines.push(reply.followUpQuestion);
      }
      if (reply.readyForProposal) {
        assistantLines.push(
          "Review the offline hire proposal below. Live payment remains closed unless you run the labeled mock wallet demo for Jambo.",
        );
      }

      setMessages((prev) => [
        ...prev,
        {
          id: nextMessageId("assistant"),
          role: "assistant",
          content: assistantLines.join("\n\n"),
        },
      ]);
    });
  }

  function onSubmitTask(event: React.FormEvent) {
    event.preventDefault();
    const text = draftInput.trim();
    if (!text) {
      setError("Describe what you would like to accomplish.");
      return;
    }
    taskGenerationRef.current += 1;
    let structured = structuredInputs;
    if (structuredInputsJson.trim()) {
      try {
        structured = JSON.parse(structuredInputsJson) as Record<string, unknown>;
      } catch {
        setError("Structured inputs JSON is invalid.");
        return;
      }
    }
    runCoordinatorTurn({
      text,
      structured,
      userMessage: text,
    });
  }

  function onSubmitFollowUp(event: React.FormEvent) {
    event.preventDefault();
    const followUp = draftInput.trim();
    if (!followUp) {
      setError("Provide the missing input to continue.");
      return;
    }
    const merged = mergeStructuredInputs({
      existing: structuredInputs,
      followUpText: followUp,
      missingRequiredInputs: missingInputs,
    });
    setStructuredInputs(merged);
    setStructuredInputsJson(JSON.stringify(merged, null, 2));
    runCoordinatorTurn({
      text: taskText || followUp,
      structured: merged,
      userMessage: followUp,
      preserveTaskText: true,
    });
    setDraftInput("");
  }

  const showFollowUp =
    result?.ok === true &&
    (result.view.phase === "INPUT_REQUIRED" ||
      result.view.pathKind === "incomplete") &&
    !pending;

  const showProposal =
    result?.ok === true &&
    result.view.phase !== "INPUT_REQUIRED" &&
    result.view.pathKind !== "incomplete";

  const showMockPayment =
    showProposal &&
    result?.ok === true &&
    (result.view.pathKind === "jambo-fresh-hire-prep" ||
      result.view.detectedIntent === "protocol-demo");

  return (
    <section
      className="panel task-console hire-assistant"
      aria-labelledby="task-console-heading"
      data-testid="task-console"
      data-mode={mode}
    >
      <h2 id="task-console-heading">AgentHire Assistant</h2>
      <p className="lede">
        Guided hiring help with offline preparation. The backend coordinator
        chooses the agent and required inputs. Live payment stays closed.
      </p>

      <div className="try-it-block" data-testid="try-it-examples">
        <h3>Try it</h3>
        <p>
          Load an example task. Examples follow the currently selected
          coordinator mode. Historical Jambo is a scripted demonstration.
        </p>
        <div className="example-row" aria-label="Try it examples">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.id}
              type="button"
              className="btn secondary example-chip"
              onClick={() => applyExample(ex.id)}
              data-testid={`example-${ex.id}`}
              title={
                ex.scriptedOnly
                  ? `${ex.blurb} (scripted demonstration)`
                  : ex.blurb
              }
            >
              {ex.label}
              {ex.scriptedOnly ? " · scripted" : ""}
            </button>
          ))}
        </div>
      </div>

      <details
        className="advanced-mode"
        open={showAdvanced}
        onToggle={(e) =>
          setShowAdvanced((e.target as HTMLDetailsElement).open)
        }
      >
        <summary>Advanced demo settings</summary>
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
              onChange={() => setMode("scripted")}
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
        <label className="field">
          <span>Structured inputs (JSON escape hatch)</span>
          <textarea
            value={structuredInputsJson}
            onChange={(e) => setStructuredInputsJson(e.target.value)}
            rows={4}
            className="mono"
            data-testid="task-structured-inputs"
          />
        </label>
      </details>

      <div
        className="hire-chat-transcript"
        aria-live="polite"
        data-testid="hire-chat-transcript"
      >
        {messages.length === 0 ? (
          <p className="hire-chat-empty">
            Describe a task to start a guided conversation. The assistant will
            ask only for missing required inputs.
          </p>
        ) : (
          <ul className="hire-chat-list">
            {messages.map((message) => (
              <li
                key={message.id}
                className={`hire-chat-bubble ${message.role}`}
                data-role={message.role}
              >
                <span className="hire-chat-role">
                  {message.role === "user" ? "You" : "Assistant"}
                </span>
                <p>{message.content}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {result?.ok && result.view.selectedProviderKey ? (
        <div
          className="recommendation-panel"
          data-testid="hire-recommendation"
        >
          <h3>Backend recommendation</h3>
          <dl className="hire-review-meta">
            <div>
              <dt>Agent / provider</dt>
              <dd>{result.view.selectedProviderKey}</dd>
            </div>
            <div>
              <dt>Intent</dt>
              <dd>{result.view.detectedIntent ?? "—"}</dd>
            </div>
            <div>
              <dt>Phase</dt>
              <dd>{result.view.phase}</dd>
            </div>
            <div>
              <dt>Routing</dt>
              <dd>
                {mode === "scripted"
                  ? `Scripted offline demo · ${scenario}`
                  : "Deterministic coordinator"}
              </dd>
            </div>
          </dl>
        </div>
      ) : null}

      {!showProposal ? (
        <form
          className="task-console-form"
          onSubmit={showFollowUp ? onSubmitFollowUp : onSubmitTask}
        >
          <label className="field">
            <span>
              {showFollowUp
                ? "Reply with the missing input"
                : "What would you like to accomplish?"}
            </span>
            <textarea
              value={draftInput}
              onChange={(e) => setDraftInput(e.target.value)}
              rows={showFollowUp ? 2 : 3}
              required
              placeholder={
                showFollowUp
                  ? missingInputs.includes("address")
                    ? "0x…"
                    : "Provide the missing value"
                  : "e.g. Find information about a wallet on Base."
              }
              data-testid="task-text"
            />
          </label>

          {showFollowUp && missingInputs.includes("address") ? (
            <label className="field">
              <span>Wallet address</span>
              <input
                value={String(structuredInputs.address ?? "")}
                onChange={(e) => {
                  const next = {
                    ...structuredInputs,
                    address: e.target.value,
                  };
                  setStructuredInputs(next);
                  setStructuredInputsJson(JSON.stringify(next, null, 2));
                  setDraftInput(e.target.value);
                }}
                placeholder="0x…"
                data-testid="task-wallet-address"
              />
            </label>
          ) : null}

          <div className="task-console-actions">
            {messages.length > 0 ? (
              <button
                type="button"
                className="btn secondary"
                onClick={startNewTask}
              >
                Start new task
              </button>
            ) : null}
            <button
              type="submit"
              className="btn-primary"
              disabled={pending}
              data-testid={showFollowUp ? "task-continue" : "task-submit"}
            >
              {pending
                ? "Working…"
                : showFollowUp
                  ? "Continue"
                  : "Find an Agent"}
            </button>
            {showFollowUp ? (
              <button
                type="button"
                className="btn-primary"
                disabled={pending}
                data-testid="task-prepare"
                onClick={() => {
                  const merged = mergeStructuredInputs({
                    existing: structuredInputs,
                    followUpText: draftInput,
                    missingRequiredInputs: missingInputs,
                  });
                  setStructuredInputs(merged);
                  runCoordinatorTurn({
                    text: taskText,
                    structured: merged,
                    userMessage:
                      draftInput.trim() ||
                      "Prepare hire with supplied inputs",
                    preserveTaskText: true,
                  });
                  setDraftInput("");
                }}
              >
                Prepare hire
              </button>
            ) : null}
          </div>
        </form>
      ) : null}

      {error ? (
        <div className="callout danger" role="alert" data-testid="task-error">
          {error}
        </div>
      ) : null}

      {pending ? (
        <p role="status" data-testid="task-preparing">
          Consulting the offline coordinator…
        </p>
      ) : null}

      {showProposal && result?.ok ? (
        <div data-testid="task-result-ok" data-routing={result.routingLabel}>
          <ApplicationHireReview
            result={result}
            modeLabel={
              mode === "scripted"
                ? `SCRIPTED_OFFLINE / ${scenario}`
                : "DETERMINISTIC"
            }
          />
          {showMockPayment ? (
            <MockBrowserPaymentPanel hireView={result.view} />
          ) : null}
          <div className="task-console-actions" style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="btn secondary"
              onClick={startNewTask}
            >
              Start another task
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
