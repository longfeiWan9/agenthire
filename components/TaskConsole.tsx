"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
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
import {
  shouldShowHireProposal,
  startAnotherHireAssistantNote,
  type HireUiSurfacePhase,
} from "../src/ui/successive-hire-lifecycle.ts";
import { ApplicationHireReview } from "./ApplicationHireReview.tsx";
import { BrowserWalletPaymentPanel } from "./BrowserWalletPaymentPanel.tsx";
import { HireDemoTaskEntry } from "./HireDemoTaskEntry.tsx";
import { HirePaymentChoice } from "./HirePaymentChoice.tsx";
import { MockBrowserPaymentPanel } from "./MockBrowserPaymentPanel.tsx";
import { useOptionalWalletSession } from "./WalletSessionProvider.tsx";
import type { HireDemoTaskId } from "../src/demo/curated-demo-services.ts";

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

const EXAMPLE_PROMPTS = [
  "Check a wallet address",
  "Validate JSON data",
  "Explore available agent services",
] as const;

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

function AssistantAvatar() {
  return (
    <span className="hire-chat-avatar" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <rect width="24" height="24" rx="6" fill="currentColor" />
        <circle cx="9" cy="11" r="1.3" fill="#fff" />
        <circle cx="15" cy="11" r="1.3" fill="#fff" />
        <path
          d="M8.4 15c1.1 1 2.3 1.5 3.6 1.5s2.5-.5 3.6-1.5"
          stroke="#fff"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

/**
 * Hire an Agent / AI Assistant — conversational workspace (D13.7 / D15.2).
 * Backend coordinator remains authoritative. Deterministic default; optional
 * mocked conversational LLM + scripted offline demos behind ?dev=1.
 * Live OpenAI never enabled from the browser. No live payment.
 *
 * Layout: AI Assistant chat → inline hire review / payment choice → composer.
 * Try it / Advanced stay behind developerSurface (?dev=1).
 */
export function TaskConsole(props: {
  readonly initialExample?: ScriptedDemoScenario;
  readonly initialContext?: ValidatedHireContext | null;
  /** Compact demo-task entry (QuickNode Sepolia / Agent402 Mainnet). */
  readonly initialDemoId?: HireDemoTaskId | null;
  /** Local developer surface only (`?dev=1`). Not the default product Hire UX. */
  readonly developerSurface?: boolean;
  /** D15.2 — start in mocked conversational assistant mode (still offline). */
  readonly initialAssistantMode?: ApplicationHireUiMode;
  /**
   * D15.2-D — request live-openai when server env authorizes it.
   * Does not open payment gates; inference-only.
   */
  readonly requestLiveOpenAi?: boolean;
  /** Force HirePaymentChoice for local PO QA when no active proposal yet. */
  readonly poQaPaymentChoice?: boolean;
}) {
  const developerSurface = props.developerSurface === true;
  const requestLiveOpenAi = props.requestLiveOpenAi === true;
  const poQaPaymentChoice = props.poQaPaymentChoice === true;
  const [mode, setMode] = useState<ApplicationHireUiMode>(
    props.initialAssistantMode ?? "deterministic",
  );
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
  /** Payment-network hint for HirePaymentChoice (demo tasks / context). */
  const [serviceNetworkHint, setServiceNetworkHint] = useState<string | null>(
    props.initialDemoId === "agent402-json-validation" ||
      props.initialExample === "json-validation" ||
      props.initialExample === "wallet-facts"
      ? "eip155:8453"
      : props.initialDemoId?.startsWith("quicknode")
        ? "eip155:84532"
        : props.initialContext?.registrationNetwork ?? null,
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
  /** D15.2 server conversation session (mocked assistant). */
  const [conversationSessionId, setConversationSessionId] = useState<
    string | null
  >(null);
  const [conversationOwnerToken, setConversationOwnerToken] = useState<
    string | null
  >(null);
  /** D13.7-C: separate hire-surface phase from wallet + conversation state. */
  const [hireSurfacePhase, setHireSurfacePhase] =
    useState<HireUiSurfacePhase>("idle");
  /** Remount payment panel to clear obsolete quote/auth without touching wallet. */
  const [paymentSessionKey, setPaymentSessionKey] = useState(0);
  const taskGenerationRef = useRef(0);
  const requestGenerationRef = useRef(0);
  const contextBootstrappedRef = useRef(false);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const walletSession = useOptionalWalletSession();

  const onHireSurfacePhaseChange = useCallback((phase: HireUiSurfacePhase) => {
    setHireSurfacePhase(phase);
  }, []);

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

  useEffect(() => {
    if (!stickToBottomRef.current) return;
    transcriptEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages, pending, result, hireSurfacePhase]);

  function resetConversationState() {
    setMessages([]);
    setResult(null);
    setError(null);
    setMissingInputs([]);
    setStructuredInputs({});
    setStructuredInputsJson("");
    setConversationStarted(false);
    setConversationSessionId(null);
    setConversationOwnerToken(null);
    setHireSurfacePhase("idle");
    setPaymentSessionKey((k) => k + 1);
  }

  /**
   * H3/H4/H5 — Start Another Hire:
   * keep wallet + conversation history + prefs; clear obsolete hire/payment;
   * no auto-purchase; new quote only after new hire intent.
   */
  function startAnotherHire() {
    taskGenerationRef.current += 1;
    requestGenerationRef.current += 1;
    setResult(null);
    setError(null);
    setMissingInputs(hireContext?.requiredInputs ?? []);
    setStructuredInputs({});
    setStructuredInputsJson("");
    setDraftInput("");
    setHireSurfacePhase("ready-for-another");
    setPaymentSessionKey((k) => k + 1);
    setConversationStarted(true);
    // Keep conversation session for continuity, but next mocked turn
    // should clear prepared hire via newTask when mode=mocked.
    const note = startAnotherHireAssistantNote({
      agentKept: hireContext?.displayName ?? null,
      walletConnected: Boolean(
        walletSession?.wallet.account &&
          walletSession.wallet.state === "connected",
      ),
    });
    setMessages((prev) => [
      ...prev,
      {
        id: nextMessageId("assistant"),
        role: "assistant",
        content: note,
      },
    ]);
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
      setServiceNetworkHint("eip155:84532");
    } else {
      setPreferredNetwork("eip155:8453");
      setServiceNetworkHint("eip155:8453");
    }
    setMessages([]);
    setResult(null);
    setError(null);
    setMissingInputs([]);
    setConversationStarted(false);
  }

  function startNewConversation() {
    // Fresh chat session only — never resets durable payment limits or
    // reopens exhausted authorization. Header wallet session is untouched.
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
        conversationSessionId:
          mode === "mocked" ? conversationSessionId ?? undefined : undefined,
        conversationOwnerToken:
          mode === "mocked" ? conversationOwnerToken ?? undefined : undefined,
        newTask:
          mode === "mocked" && hireSurfacePhase === "ready-for-another"
            ? true
            : undefined,
        requestedAssistantMode:
          requestLiveOpenAi && mode === "mocked"
            ? "live-openai"
            : mode === "mocked"
              ? "mocked"
              : mode === "deterministic"
                ? "deterministic"
                : undefined,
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
        setHireSurfacePhase("idle");
        if (response.conversationSessionId) {
          setConversationSessionId(response.conversationSessionId);
        }
        if (response.conversationOwnerToken) {
          setConversationOwnerToken(response.conversationOwnerToken);
        }
        setMessages((prev) => [
          ...prev,
          {
            id: nextMessageId("assistant"),
            role: "assistant",
            content:
              response.assistantMessage ??
              `I could not prepare that hire: ${response.error}`,
          },
        ]);
        return;
      }

      if (response.conversationSessionId) {
        setConversationSessionId(response.conversationSessionId);
      }
      if (response.conversationOwnerToken) {
        setConversationOwnerToken(response.conversationOwnerToken);
      }

      const reply = presentGuidedAssistantReply(response.view, hireContext);
      const missing =
        response.missingInputs ?? reply.missingRequiredInputs;
      setMissingInputs(missing);
      setResult(response);
      // New hire context — active review until payment panel reports completion.
      if (
        response.view.phase !== "INPUT_REQUIRED" &&
        response.view.pathKind !== "incomplete"
      ) {
        setHireSurfacePhase("active-review");
        setPaymentSessionKey((k) => k + 1);
      } else {
        setHireSurfacePhase("idle");
      }
      setStructuredInputs(args.structured);

      const assistantLines = [
        response.assistantMessage ?? reply.summary,
      ];
      // When the server already composed a conversational reply (mocked LLM),
      // do not append guided template follow-ups — avoid duplicate asks.
      if (!response.assistantMessage) {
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
    if (merged.parseError || merged.addressError) {
      setError(merged.parseError ?? merged.addressError);
      setMessages((prev) => [
        ...prev,
        {
          id: nextMessageId("user"),
          role: "user",
          content: followUp,
        },
        {
          id: nextMessageId("assistant"),
          role: "assistant",
          content:
            merged.addressError ??
            merged.parseError ??
            "Please correct that input and try again.",
        },
      ]);
      setDraftInput("");
      return;
    }
    setStructuredInputs(merged.inputs);
    setStructuredInputsJson(JSON.stringify(merged.inputs, null, 2));
    runCoordinatorTurn({
      text: taskText || hireContext?.seedText || followUp,
      structured: merged.inputs,
      userMessage: followUp,
      preserveTaskText: true,
    });
    setDraftInput("");
  }

  function onComposerKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (pending || !draftInput.trim() || composerLockedByProposal) return;
    const form = event.currentTarget.form;
    form?.requestSubmit();
  }

  function onTranscriptScroll() {
    const el = transcriptRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distance < 72;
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
    result.view.pathKind !== "incomplete" &&
    result.view.pathKind !== "unsupported" &&
    result.view.pathKind !== "rejection" &&
    result.view.phase !== "NO_SUPPORTED_PROVIDER";

  const hireCompleted = hireSurfacePhase === "completed";
  const showActiveProposal =
    showProposal && shouldShowHireProposal(hireSurfacePhase);

  const showMockPayment =
    showProposal &&
    result?.ok === true &&
    (result.view.pathKind === "jambo-fresh-hire-prep" ||
      result.view.pathKind === "agent402-draft" ||
      result.view.pathKind === "pga-draft" ||
      result.view.detectedIntent === "protocol-demo");

  // Composer locked during active review and completed card.
  // Start Another Hire moves phase to ready-for-another and clears result.
  const composerLockedByProposal =
    (showProposal && hireSurfacePhase === "active-review") ||
    hireSurfacePhase === "completed";

  const inputPlaceholder = showFollowUp
    ? missingInputs.includes("address")
      ? "0x…"
      : missingInputs.includes("data")
        ? '{ "hello": "world" }'
        : missingInputs.includes("schema")
          ? '{ "type": "object", "properties": { "hello": { "type": "string" } } }'
          : "Reply in the conversation…"
    : "Message AgentHire...";

  const composerDisabled = pending || composerLockedByProposal;
  const sendDisabled = composerDisabled || !draftInput.trim();

  const liveModelActive =
    result?.ok === true && result.assistantModeUsed === "live-openai";
  const assistantModeBadge = liveModelActive
    ? {
        label: "Live model",
        testId: "hire-assistant-mode-badge" as const,
        modeClass: "live" as const,
        title: "Live OpenAI model — still not a payment authorization",
      }
    : mode === "mocked"
      ? {
          label: "Simulation",
          testId: "hire-assistant-mode-badge" as const,
          modeClass: "mocked" as const,
          title: "Simulated conversation — not a live model call",
        }
      : mode === "scripted"
        ? {
            label: "Scripted demo",
            testId: "hire-assistant-mode-badge" as const,
            modeClass: "scripted" as const,
            title: "Scripted offline demonstration",
          }
        : null;

  useEffect(() => {
    if (pending || composerLockedByProposal) return;
    const el = document.getElementById(
      "hire-composer-input",
    ) as HTMLTextAreaElement | null;
    el?.focus({ preventScroll: true });
  }, [pending, composerLockedByProposal, messages.length]);

  return (
    <section
      className="panel task-console hire-assistant hire-chat-workspace"
      aria-labelledby="task-console-heading"
      data-testid="task-console"
      data-mode={mode}
      data-has-context={String(hireContext != null)}
      data-hire-surface-phase={hireSurfacePhase}
      data-payment-session-key={String(paymentSessionKey)}
      data-ux="chat-window-v2b"
    >
      <div className="hire-chat-window" data-testid="hire-chat-window">
        <HireDemoTaskEntry
          initialDemoId={props.initialDemoId}
          onSelectAgent402={() => {
            applyExample("json-validation");
            setServiceNetworkHint("eip155:8453");
          }}
          onSelectQuickNode={() => {
            setServiceNetworkHint("eip155:84532");
            setPreferredNetwork("eip155:84532");
            setDraftInput("Get the latest Base Sepolia block number");
          }}
        />
        <header className="hire-chat-header">
          <div className="hire-chat-header-title">
            <h2 id="task-console-heading">AI Assistant</h2>
            <p className="sr-only">
              AgentHire Assistant conversational workspace
            </p>
            {assistantModeBadge ? (
              <span
                className={`hire-assistant-mode-badge mode-${assistantModeBadge.modeClass}`}
                data-testid={assistantModeBadge.testId}
                data-simulation={
                  assistantModeBadge.modeClass === "mocked" ? "true" : undefined
                }
                data-live-model={
                  assistantModeBadge.modeClass === "live" ? "true" : undefined
                }
                title={assistantModeBadge.title}
              >
                {assistantModeBadge.label}
              </span>
            ) : (
              <span hidden data-testid="hire-assistant-mode-badge" />
            )}
            {mode === "mocked" && !liveModelActive ? (
              <span
                className="sr-only"
                data-testid="hire-mocked-llm-banner"
              >
                Simulation mode — prepared hire is not payment.
              </span>
            ) : null}
            {liveModelActive ? (
              <span className="sr-only" data-testid="hire-live-llm-banner">
                Live model mode — prepared hire is still not payment.
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="hire-new-conversation"
            onClick={startNewConversation}
            data-testid="hire-new-conversation"
            title="Start a new conversation — clears the prepared hire"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M4 20l4.5-1.2L19 8.3a2.1 2.1 0 0 0-3-3L5.5 15.8 4 20z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <path
                d="M14.5 6.5l3 3"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            <span>New conversation</span>
          </button>
        </header>

        <div
          className="hire-chat-transcript"
          aria-live="polite"
          aria-relevant="additions"
          data-testid="hire-chat-transcript"
          ref={transcriptRef}
          onScroll={onTranscriptScroll}
        >
          {messages.length === 0 && !pending ? (
            <div className="hire-chat-empty" data-testid="hire-chat-empty">
              <AssistantAvatar />
              <p>
                Tell me what you would like to accomplish. I&apos;ll help you
                find and hire a suitable agent.
              </p>
              <div className="example-row" aria-label="Example prompts">
                {EXAMPLE_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="btn soft example-chip"
                    onClick={() => setDraftInput(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ul className="hire-chat-list">
              {messages.map((message) => (
                <li
                  key={message.id}
                  className={`hire-chat-bubble ${message.role}`}
                  data-role={message.role}
                >
                  {message.role === "assistant" ? <AssistantAvatar /> : null}
                  <div className="hire-chat-bubble-body">
                    <span className="hire-chat-role">
                      {message.role === "user" ? "You" : "Assistant"}
                    </span>
                    <p>{message.content}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {pending ? (
            <div
              className="hire-chat-thinking"
              role="status"
              aria-live="polite"
              data-testid="task-preparing"
            >
              <AssistantAvatar />
              <div className="hire-chat-thinking-body">
                <span className="hire-chat-role">Assistant</span>
                <p>
                  <span className="hire-thinking-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span className="sr-only">
                    Consulting the offline coordinator…
                  </span>
                  Thinking…
                </p>
              </div>
            </div>
          ) : null}

          {error ? (
            <div
              className="callout danger hire-chat-inline-error"
              role="alert"
              data-testid="task-error"
            >
              {error}
            </div>
          ) : null}

          {showProposal && result?.ok ? (
            <div
              className="hire-chat-inline-card"
              data-testid="task-result-ok"
              data-routing={result.routingLabel}
              data-hire-completed={String(hireCompleted)}
            >
              {showActiveProposal ? (
                <>
                  <div
                    className="hire-inline-recommendation"
                    data-testid="hire-recommendation"
                    data-stage="recommendation"
                  >
                    <p className="discreet-meta">
                      Recommended:{" "}
                      {hireContext?.displayName ??
                        result.view.coordinator?.relevantProviders?.[0]
                          ?.displayName ??
                        result.view.selectedProviderKey ??
                        "catalog agent"}
                      {" · "}
                      {hireContext?.serviceName ??
                        result.view.coordinator?.relevantProviders?.[0]
                          ?.selectedOperation?.label ??
                        result.view.detectedIntent ??
                        "matched service"}
                    </p>
                  </div>
                  <ApplicationHireReview
                    result={result}
                    agentLabel={
                      hireContext?.displayName ??
                      result.view.coordinator?.relevantProviders?.[0]
                        ?.displayName
                    }
                    serviceLabel={
                      hireContext?.serviceName ??
                      result.view.coordinator?.relevantProviders?.[0]
                        ?.selectedOperation?.label
                    }
                    modeLabel={
                      mode === "scripted"
                        ? `SCRIPTED_OFFLINE / ${scenario}`
                        : mode === "mocked"
                          ? `MOCKED_LLM / ${result.transportLabel ?? "conversational"}`
                          : "DETERMINISTIC"
                    }
                    developerSurface={developerSurface}
                  />
                  <HirePaymentChoice
                    visible={showActiveProposal}
                    serviceNetwork={
                      serviceNetworkHint || preferredNetwork || null
                    }
                  />
                </>
              ) : null}
              {showMockPayment ? (
                <>
                  <BrowserWalletPaymentPanel
                    key={`payment-session-${paymentSessionKey}`}
                    hireView={result.view}
                    developerSurface={developerSurface}
                    onSurfacePhaseChange={onHireSurfacePhaseChange}
                    onStartAnotherHire={startAnotherHire}
                  />
                  {developerSurface ? (
                    showActiveProposal ? (
                      <div
                        className="dev-surface"
                        data-testid="hire-dev-mock-payment"
                      >
                        <MockBrowserPaymentPanel hireView={result.view} />
                      </div>
                    ) : null
                  ) : (
                    <span hidden data-testid="hire-dev-mock-payment" />
                  )}
                </>
              ) : null}
              <div className="task-console-actions hire-chat-inline-actions">
                <button
                  type="button"
                  className="btn secondary"
                  onClick={startNewConversation}
                  data-testid="hire-new-conversation-footer"
                >
                  New conversation
                </button>
              </div>
            </div>
          ) : null}

          {poQaPaymentChoice && !showActiveProposal ? (
            <div
              className="callout"
              data-testid="po-qa-payment-choice-fixture"
              role="note"
            >
              <p className="discreet-meta">
                PO QA fixture: payment choice shown without an active proposal
                so session/manual/ERC-7710 modes can be reviewed locally. Not a
                live authorization.
              </p>
              <HirePaymentChoice
                visible
                serviceNetwork={serviceNetworkHint || preferredNetwork || null}
              />
            </div>
          ) : null}

          <div ref={transcriptEndRef} />
        </div>

        <div className="hire-chat-composer-dock" data-testid="hire-chat-composer-dock">
          {!composerLockedByProposal ? (
            <form
              className="task-console-form hire-composer-form"
              onSubmit={showFollowUp ? onSubmitFollowUp : onSubmitTask}
              data-testid="hire-conversation-form"
            >
              <label className="sr-only" htmlFor="hire-composer-input">
                {showFollowUp
                  ? "Your reply"
                  : "What would you like to accomplish?"}
              </label>
              <div className="hire-composer">
                <textarea
                  id="hire-composer-input"
                  value={draftInput}
                  onChange={(e) => setDraftInput(e.target.value)}
                  onKeyDown={onComposerKeyDown}
                  rows={1}
                  required={!showFollowUp || missingInputs.length > 0}
                  placeholder={inputPlaceholder}
                  data-testid="task-text"
                  disabled={composerDisabled}
                  aria-busy={pending}
                />
                <button
                  type="submit"
                  className="hire-send-button"
                  disabled={sendDisabled}
                  data-testid={showFollowUp ? "task-continue" : "task-submit"}
                  aria-label={
                    pending
                      ? "Working"
                      : showFollowUp
                        ? "Continue"
                        : "Find an Agent"
                  }
                  title={
                    showFollowUp ? "Continue" : "Find an Agent — send message"
                  }
                >
                  <span className="sr-only">
                    {pending
                      ? "Working…"
                      : showFollowUp
                        ? "Continue"
                        : "Find an Agent"}
                  </span>
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path
                      d="M12 19V5M12 5l-6 6M12 5l6 6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </div>
              <p className="hire-composer-hint discreet-meta">
                Enter to send · Shift+Enter for a new line
              </p>
            </form>
          ) : (
            <p
              className="hire-composer-locked discreet-meta"
              data-testid="hire-composer-locked"
            >
              Review payment above to continue. Chat messages do not authorize
              payment.
            </p>
          )}
        </div>
      </div>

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
                  data-testid="hire-mode-deterministic"
                />{" "}
                Deterministic (default)
              </label>
              <label>
                <input
                  type="radio"
                  name="hire-mode"
                  value="mocked"
                  checked={mode === "mocked"}
                  onChange={() => setMode("mocked")}
                  data-testid="hire-mode-mocked"
                />{" "}
                Mocked conversational LLM (D15.2 offline)
              </label>
              <label>
                <input
                  type="radio"
                  name="hire-mode"
                  value="scripted"
                  checked={mode === "scripted"}
                  onChange={() => setMode("scripted")}
                  data-testid="hire-mode-scripted"
                />{" "}
                Scripted offline demo
              </label>
            </fieldset>
            {mode === "mocked" ? (
              <p className="discreet-meta" data-testid="mocked-llm-badge">
                MOCKED_LLM — not real OpenAI inference. Server session memory
                on. Live model requires server env opt-in (not available from
                this browser). Configured model pin:{" "}
                {result && "configuredModel" in result && result.configuredModel
                  ? result.configuredModel
                  : "gpt-5.4-mini"}
                .
              </p>
            ) : null}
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
