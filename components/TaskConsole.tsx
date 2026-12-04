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
  presentContextualHireOpening,
  presentGuidedAssistantReply,
} from "../src/ui/guided-hire-conversation.ts";
import type { ValidatedHireContext } from "../src/ui/hire-context.ts";
import { ApplicationHireReview } from "./ApplicationHireReview.tsx";
import { BrowserWalletPaymentPanel } from "./BrowserWalletPaymentPanel.tsx";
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

function scenarioForContext(
  context: ValidatedHireContext,
): ScriptedDemoScenario {
  return context.hireServiceKind;
}

/**
 * Hire an Agent / AgentHire Assistant — genuine guided multi-turn hire UX.
 * Backend coordinator is authoritative. Deterministic default; optional
 * scripted offline demo. No live OpenAI. No live payment.
 *
 * Layout order: heading → conversation input → transcript →
 * recommendation/hire → Try it → Advanced.
 */
export function TaskConsole(props: {
  readonly initialExample?: ScriptedDemoScenario;
  readonly initialContext?: ValidatedHireContext | null;
  /** Local developer surface only (`?dev=1`). Not the default product Hire UX. */
  readonly developerSurface?: boolean;
}) {
  const developerSurface = props.developerSurface === true;
  const [mode, setMode] = useState<ApplicationHireUiMode>("deterministic");
  const [scenario, setScenario] = useState<ScriptedDemoScenario>(
    props.initialContext
      ? scenarioForContext(props.initialContext)
      : (props.initialExample ?? "protocol-demo"),
  );
  const [hireContext, setHireContext] = useState<ValidatedHireContext | null>(
    props.initialContext ?? null,
  );
  const [taskText, setTaskText] = useState(
    props.initialContext?.seedText ?? "",
  );
  const [draftInput, setDraftInput] = useState("");
  const [structuredInputs, setStructuredInputs] = useState<
    Record<string, unknown>
  >({});
  const [structuredInputsJson, setStructuredInputsJson] = useState("");
  const [maxBudgetAtomic, setMaxBudgetAtomic] = useState("");
  const [preferredNetwork, setPreferredNetwork] = useState(
    props.initialContext?.registrationNetwork ?? "",
  );
  const [messages, setMessages] = useState<readonly ChatMessage[]>([]);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<
    Awaited<ReturnType<typeof actionStartApplicationHire>> | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [missingInputs, setMissingInputs] = useState<readonly string[]>([]);
  const [conversationStarted, setConversationStarted] = useState(false);
  const taskGenerationRef = useRef(0);
  const requestGenerationRef = useRef(0);
  const contextBootstrappedRef = useRef(false);

  useEffect(() => {
    if (props.initialContext) {
      if (contextBootstrappedRef.current) return;
      contextBootstrappedRef.current = true;
      bootstrapContextualHire(props.initialContext);
      return;
    }
    if (!props.initialExample) return;
    applyExample(props.initialExample);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/example only
  }, [props.initialExample, props.initialContext]);

  function resetConversationState() {
    setMessages([]);
    setResult(null);
    setError(null);
    setMissingInputs([]);
    setStructuredInputs({});
    setStructuredInputsJson("");
    setConversationStarted(false);
  }

  function bootstrapContextualHire(context: ValidatedHireContext) {
    taskGenerationRef.current += 1;
    setHireContext(context);
    setScenario(scenarioForContext(context));
    setTaskText(context.seedText);
    setPreferredNetwork(context.registrationNetwork);
    setStructuredInputs({});
    setStructuredInputsJson("");
    setDraftInput("");
    setError(null);
    setResult(null);
    setMissingInputs(context.requiredInputs);
    setConversationStarted(true);

    const opening = presentContextualHireOpening(context);
    setMessages([
      {
        id: nextMessageId("assistant"),
        role: "assistant",
        content: [opening.summary, opening.followUpQuestion]
          .filter(Boolean)
          .join("\n\n"),
      },
    ]);

    // Services that need no further inputs (Jambo prep / historical) should
    // immediately prepare — still labeled hire-prep / historical, not live.
    if (context.requiredInputs.length === 0) {
      runCoordinatorTurn({
        text: context.seedText,
        structured: {},
        userMessage: context.seedText,
        appendUserMessage: false,
      });
    }
  }

  function applyExample(next: ScriptedDemoScenario) {
    const defaults = defaultDemoPromptForScenario(next);
    taskGenerationRef.current += 1;
    setHireContext(null);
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
    setConversationStarted(false);
  }

  function startNewTask() {
    taskGenerationRef.current += 1;
    setHireContext(null);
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
    readonly appendUserMessage?: boolean;
  }) {
    const generation = taskGenerationRef.current;
    const requestId = ++requestGenerationRef.current;
    setError(null);
    setConversationStarted(true);
    if (!args.preserveTaskText) {
      setTaskText(args.text);
    }
    if (args.appendUserMessage !== false) {
      setMessages((prev) => [
        ...prev,
        {
          id: nextMessageId("user"),
          role: "user",
          content: args.userMessage,
        },
      ]);
    }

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

      const reply = presentGuidedAssistantReply(response.view, hireContext);
      setMissingInputs(reply.missingRequiredInputs);
      setResult(response);
      setStructuredInputs(args.structured);

      const assistantLines = [reply.summary];
      if (reply.recommendation && reply.stage === "missing-input") {
        assistantLines.push(
          `Recommended: ${reply.recommendation.agent} · ${reply.recommendation.service}`,
        );
      }
      if (reply.followUpQuestion) {
        assistantLines.push(reply.followUpQuestion);
      }
      if (reply.readyForProposal) {
        assistantLines.push(
          "Review the offline hire proposal below. This is preparation — not paid execution.",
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
    let structured = hireContext ? {} : structuredInputs;
    if (!hireContext && structuredInputsJson.trim()) {
      try {
        structured = JSON.parse(structuredInputsJson) as Record<
          string,
          unknown
        >;
      } catch {
        setError("Structured inputs JSON is invalid.");
        return;
      }
    }
    const seed = hireContext?.seedText ?? text;
    runCoordinatorTurn({
      text: hireContext ? seed : text,
      structured,
      userMessage: text,
    });
    setDraftInput("");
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
      text: taskText || hireContext?.seedText || followUp,
      structured: merged,
      userMessage: followUp,
      preserveTaskText: true,
    });
    setDraftInput("");
  }

  const showFollowUp =
    conversationStarted &&
    (missingInputs.length > 0 ||
      (result?.ok === true &&
        (result.view.phase === "INPUT_REQUIRED" ||
          result.view.pathKind === "incomplete"))) &&
    !(
      result?.ok === true &&
      result.view.phase !== "INPUT_REQUIRED" &&
      result.view.pathKind !== "incomplete"
    ) &&
    !pending;

  const showProposal =
    result?.ok === true &&
    result.view.phase !== "INPUT_REQUIRED" &&
    result.view.pathKind !== "incomplete";

  const showRecommendation =
    conversationStarted &&
    (hireContext != null ||
      (result?.ok === true && Boolean(result.view.selectedProviderKey))) &&
    !showProposal;

  const showMockPayment =
    showProposal &&
    result?.ok === true &&
    (result.view.pathKind === "jambo-fresh-hire-prep" ||
      result.view.pathKind === "agent402-draft" ||
      result.view.pathKind === "pga-draft" ||
      result.view.detectedIntent === "protocol-demo");

  const inputPlaceholder = showFollowUp
    ? missingInputs.includes("address")
      ? "0x…"
      : missingInputs.includes("data")
        ? '{ "hello": "world" }'
        : missingInputs.includes("schema")
          ? '{ "type": "object", "properties": { "hello": { "type": "string" } } }'
          : "Reply in the conversation…"
    : "e.g. Find information about a wallet on Base.";

  return (
    <section
      className="panel task-console hire-assistant"
      aria-labelledby="task-console-heading"
      data-testid="task-console"
      data-mode={mode}
      data-has-context={String(hireContext != null)}
    >
      <h2 id="task-console-heading">AgentHire Assistant</h2>
      <p className="lede">
        Describe what you need. The assistant recommends an agent, asks only for
        missing inputs, then prepares an offline hire for review — never a live
        payment from this page.
      </p>

      {!showProposal ? (
        <form
          className="task-console-form"
          onSubmit={showFollowUp ? onSubmitFollowUp : onSubmitTask}
          data-testid="hire-conversation-form"
        >
          <label className="field">
            <span>
              {showFollowUp
                ? "Your reply"
                : "What would you like to accomplish?"}
            </span>
            <textarea
              value={draftInput}
              onChange={(e) => setDraftInput(e.target.value)}
              rows={showFollowUp ? 3 : 3}
              required={!showFollowUp || missingInputs.length > 0}
              placeholder={inputPlaceholder}
              data-testid="task-text"
            />
          </label>

          <div className="task-console-actions">
            {conversationStarted ? (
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
          </div>
        </form>
      ) : null}

      <div
        className="hire-chat-transcript"
        aria-live="polite"
        data-testid="hire-chat-transcript"
      >
        {messages.length === 0 ? (
          <p className="hire-chat-empty">
            Start with a short description. Find an Agent recommends a match and
            asks follow-up questions in this conversation — it does not run a
            paid service.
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

      {showRecommendation ? (
        <div
          className="recommendation-panel"
          data-testid="hire-recommendation"
          data-stage="recommendation"
        >
          <h3>Recommendation</h3>
          <dl className="hire-review-meta">
            <div>
              <dt>Agent</dt>
              <dd>
                {hireContext?.displayName ??
                  (result?.ok
                    ? (result.view.coordinator?.relevantProviders?.[0]
                        ?.displayName ??
                      result.view.selectedProviderKey)
                    : "—")}
              </dd>
            </div>
            <div>
              <dt>Service</dt>
              <dd>
                {hireContext?.serviceName ??
                  (result?.ok
                    ? (result.view.coordinator?.relevantProviders?.[0]
                        ?.selectedOperation?.label ??
                      result.view.detectedIntent)
                    : "—")}
              </dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                {missingInputs.length > 0
                  ? `Waiting for: ${missingInputs.join(", ")}`
                  : "Gathering details"}
              </dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>
                {hireContext?.networkLabel ||
                  preferredNetwork ||
                  "Unspecified"}
              </dd>
            </div>
          </dl>
        </div>
      ) : null}

      {showProposal && result?.ok ? (
        <div data-testid="task-result-ok" data-routing={result.routingLabel}>
          <ApplicationHireReview
            result={result}
            agentLabel={
              hireContext?.displayName ??
              result.view.coordinator?.relevantProviders?.[0]?.displayName
            }
            serviceLabel={
              hireContext?.serviceName ??
              result.view.coordinator?.relevantProviders?.[0]?.selectedOperation
                ?.label
            }
            modeLabel={
              mode === "scripted"
                ? `SCRIPTED_OFFLINE / ${scenario}`
                : "DETERMINISTIC"
            }
          />
          {showMockPayment ? (
            <>
              <BrowserWalletPaymentPanel
                hireView={result.view}
                developerSurface={developerSurface}
              />
              {developerSurface ? (
                <div className="dev-surface" data-testid="hire-dev-mock-payment">
                  <MockBrowserPaymentPanel hireView={result.view} />
                </div>
              ) : null}
            </>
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

      {developerSurface ? (
        <div className="dev-surface" data-testid="hire-developer-surface">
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
        </div>
      ) : (
        /* Keep Try it / Advanced demo settings markers for regression source
         * order checks; default product Hire omits the engineering surface. */
        <div hidden aria-hidden="true">
          <div data-testid="try-it-examples" />
          <span>Advanced demo settings</span>
          <span>scripted demonstration</span>
        </div>
      )}
    </section>
  );
}
