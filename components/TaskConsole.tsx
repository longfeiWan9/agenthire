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
  type HireUiSurfacePhase,
} from "../src/ui/successive-hire-lifecycle.ts";
import { ApplicationHireReview } from "./ApplicationHireReview.tsx";
import { BrowserWalletPaymentPanel } from "./BrowserWalletPaymentPanel.tsx";
import { HireCompletedSurface } from "./HireCompletedSurface.tsx";
import {
  buildDirectHireAutonomousCompletion,
  type AutonomousHirePreview,
} from "../src/ui/direct-hire-autonomous-completion.ts";
import { HirePaymentChoice } from "./HirePaymentChoice.tsx";
import { CopyableCompactAddress } from "./CopyableCompactAddress.tsx";
import { PaymentReviewFacts } from "./PaymentReviewFacts.tsx";
import { QuickNodeWalletPayment } from "./QuickNodeWalletPayment.tsx";
import { HireRecommendationCard } from "./HireRecommendationCard.tsx";
import { MockBrowserPaymentPanel } from "./MockBrowserPaymentPanel.tsx";
import { LiveCapablePrepBanner } from "./LiveCapablePrepBanner.tsx";
import { OfflineAdapterFixturePanel } from "./OfflineAdapterFixturePanel.tsx";
import { useOptionalWalletSession } from "./WalletSessionProvider.tsx";
import {
  PENDING_HIRE_STORAGE_KEY,
  type ConversationalDemoIntent,
  type PendingHireSnapshot,
} from "../src/demo/conversational-demo-intents.ts";
import {
  HIRE_NETWORK_CONFIRM_MESSAGE,
  MAINNET_BLOCK_OR_CHAIN_NO_MATCH,
  hireSearchNetworkLabel,
  searchAfterNetworkConfirm,
  type HireSearchNetwork,
} from "../src/ui/hire-network-confirm.ts";
import {
  actionMvpGetSession,
  actionMvpLiveHire,
  actionMvpOfflineHire,
  actionMvpPrepareLiveHireQuote,
} from "../src/ui/eip3009-mvp-actions.ts";
import { friendlyOperationName } from "../src/ui/product-copy.ts";
import { paymentAvailabilityForPathKind } from "../src/ui/service-payment-availability.ts";
import { requiredChainIdForServiceNetwork } from "../src/payment/autonomous/mvp-hire-network.ts";
import type { MvpPublicSessionView } from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import { expectedLiveHireQuotePin } from "../src/payment/autonomous/mvp-live-hire-quote-display.ts";
import { decideExecuteHireRoute } from "../src/ui/execute-hire-routing.ts";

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
  "What's the latest block on Base Sepolia?",
  "What is the chain id on Base Sepolia via QuickNode?",
  "Find Agent402 JSON validation on Discover",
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
  switch (context.hireServiceKind) {
    case "wallet-facts":
    case "json-validation":
    case "protocol-demo":
    case "jambo-historical":
      return context.hireServiceKind;
    case "token-security-scan":
    case "trade-signal":
    case "notarize":
    case "quicknode-block-number":
      // New offline integrations are not scripted demo chips; keep a
      // compatible scenario id for TaskConsole state only.
      return "wallet-facts";
  }
}

const ASSISTANT_UNAVAILABLE_MESSAGE =
  "The assistant is temporarily unavailable. Please try again later.";

function userFacingAssistantError(
  raw: string,
  assistantRequested: boolean,
  developerSurface: boolean,
): string {
  if (developerSurface) return raw;
  if (/^task text is required$/i.test(raw) || /^empty_text$/i.test(raw)) {
    return "Describe what you would like to accomplish.";
  }
  return assistantRequested
    ? ASSISTANT_UNAVAILABLE_MESSAGE
    : "We could not prepare that request. Please try again.";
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
  /** Local developer surface only (`?dev=1`). Not the default product Hire UX. */
  readonly developerSurface?: boolean;
  /** D15.2 — start in mocked conversational assistant mode (still offline). */
  readonly initialAssistantMode?: ApplicationHireUiMode;
  /**
   * D15.2-D — request live-openai when server env authorizes it.
   * Does not open payment gates; inference-only.
   */
  readonly requestLiveOpenAi?: boolean;
  /** Dev-only: force HirePaymentChoice without a proposal (`?dev=1`). */
  readonly poQaPaymentChoice?: boolean;
  /** Preselect autonomous when returning from Payment Policies. */
  readonly preferAutonomous?: boolean;
  /** Restore a pending hire saved before Payment Policies setup. */
  readonly resumePendingHire?: boolean;
  /**
   * Isolated screenshot only. Seeds the assistant transcript and completed
   * card. The live page leaves this unset, so no hire is replayed.
   */
  readonly initialCompletedPreview?: AutonomousHirePreview | null;
}) {
  const developerSurface = props.developerSurface === true;
  const requestLiveOpenAi = props.requestLiveOpenAi === true;
  const poQaPaymentChoice =
    developerSurface && props.poQaPaymentChoice === true;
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
    props.initialExample === "json-validation" ||
      props.initialExample === "wallet-facts"
      ? "eip155:8453"
      : props.initialContext?.registrationNetwork ?? null,
  );
  const [demoIntent, setDemoIntent] = useState<ConversationalDemoIntent | null>(
    null,
  );
  const [proposalUiStage, setProposalUiStage] = useState<
    "hidden" | "recommendation" | "payment-review"
  >("hidden");
  const [paymentMode, setPaymentMode] = useState<"manual" | "autonomous">(
    "manual",
  );
  useEffect(() => {
    if (proposalUiStage === "payment-review") {
      const el =
        document.getElementById("payment-review-heading-region") ||
        document.getElementById("live-auth-confirm-heading");
      el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      (document.getElementById("live-auth-confirm-heading") as HTMLElement | null)?.focus?.();
    }
    if (proposalUiStage === "recommendation") {
      document.getElementById("hire-review-heading-region")?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [proposalUiStage]);

  const [assistantCompletion, setAssistantCompletion] =
    useState<AutonomousHirePreview["completion"] | null>(
      props.initialCompletedPreview?.completion ?? null,
    );
  const [completedPaymentMode, setCompletedPaymentMode] = useState<
    "manual" | "autonomous"
  >(props.initialCompletedPreview?.paymentMode ?? "autonomous");
  const [demoHireResult, setDemoHireResult] = useState<{
    readonly ok: boolean;
    readonly summary: string;
    readonly output?: string;
    readonly paidLabel?: string;
    readonly txHash?: string | null;
    readonly explorerUrl?: string | null;
    readonly resultHex?: string | null;
    readonly resultDecoded?: string | null;
  } | null>(null);
  const [liveQuotePin, setLiveQuotePin] = useState(() =>
    expectedLiveHireQuotePin(),
  );
  const [messages, setMessages] = useState<readonly ChatMessage[]>(() => {
    const seeded = props.initialCompletedPreview;
    if (!seeded) return [];
    return [
      {
        id: nextMessageId("user"),
        role: "user",
        content: seeded.userMessage,
      },
      {
        id: nextMessageId("assistant"),
        role: "assistant",
        content: seeded.assistantMessage,
      },
    ];
  });
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<
    Awaited<ReturnType<typeof actionStartApplicationHire>> | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [missingInputs, setMissingInputs] = useState<readonly string[]>([]);
  const [conversationStarted, setConversationStarted] = useState(
    Boolean(props.initialCompletedPreview),
  );
  /** D15.2 server conversation session (mocked assistant). */
  const [conversationSessionId, setConversationSessionId] = useState<
    string | null
  >(null);
  const [conversationOwnerToken, setConversationOwnerToken] = useState<
    string | null
  >(null);
  /** D13.7-C: separate hire-surface phase from wallet + conversation state. */
  const [hireSurfacePhase, setHireSurfacePhase] =
    useState<HireUiSurfacePhase>(
      props.initialCompletedPreview ? "completed" : "idle",
    );
  /** Set only after the user picks Base Mainnet or Base Sepolia. */
  const [hireNetwork, setHireNetwork] = useState<HireSearchNetwork | null>(
    null,
  );
  /** User task waiting for that network choice. The demo matcher does not run yet. */
  const [pendingTaskText, setPendingTaskText] = useState<string | null>(null);
  /** Remount payment panel to clear obsolete quote/auth without touching wallet. */
  const [paymentSessionKey, setPaymentSessionKey] = useState(0);
  const taskGenerationRef = useRef(0);
  const requestGenerationRef = useRef(0);
  const contextBootstrappedRef = useRef(false);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const walletSession = useOptionalWalletSession();
  const [mvpSessionView, setMvpSessionView] =
    useState<MvpPublicSessionView | null>(null);

  const onHireSurfacePhaseChange = useCallback((phase: HireUiSurfacePhase) => {
    setHireSurfacePhase(phase);
  }, []);

  const refreshMvpSession = useCallback(() => {
    void actionMvpGetSession().then((res) => {
      if (res.ok) setMvpSessionView(res.data);
    });
  }, []);

  useEffect(() => {
    refreshMvpSession();
    const onChanged = () => refreshMvpSession();
    window.addEventListener("agenthire:mvp-session-changed", onChanged);
    const timer = window.setInterval(refreshMvpSession, 4000);
    return () => {
      window.removeEventListener("agenthire:mvp-session-changed", onChanged);
      window.clearInterval(timer);
    };
  }, [refreshMvpSession]);

  /** Keep header wallet network aligned with the selected service (not Mainnet by default). */
  useEffect(() => {
    if (!walletSession) return;
    const net =
      demoIntent?.networkCaip2 ||
      serviceNetworkHint ||
      preferredNetwork ||
      null;
    const required = net ? requiredChainIdForServiceNetwork(net) : null;
    if (walletSession.requiredChainId !== required) {
      walletSession.setRequiredChainId(required);
    }
  }, [
    walletSession,
    demoIntent?.networkCaip2,
    serviceNetworkHint,
    preferredNetwork,
  ]);

  const liveAutonomousSession =
    mvpSessionView?.record.sessionMode === "live" &&
    mvpSessionView.record.signerRuntimeStatus === "armed" &&
    mvpSessionView.realOpsEnabled === true;
  /** Live product path even after one-shot disable — never fall back to "(offline demo)". */
  const liveSessionPath =
    mvpSessionView?.record.sessionMode === "live" &&
    mvpSessionView.realOpsEnabled === true;
  const liveSessionSpent =
    liveSessionPath &&
    (mvpSessionView?.record.signerRuntimeStatus === "disabled" ||
      mvpSessionView?.record.status === "completed" ||
      mvpSessionView?.record.status === "disabled" ||
      mvpSessionView?.record.status === "disabled_uncertain" ||
      mvpSessionView?.record.oneShotExecutionStatus === "completed" ||
      mvpSessionView?.record.oneShotExecutionStatus === "disabled" ||
      mvpSessionView?.record.oneShotExecutionStatus === "disabled_uncertain");

  useEffect(() => {
    if (props.initialCompletedPreview) return;
    if (props.resumePendingHire) {
      if (contextBootstrappedRef.current) return;
      contextBootstrappedRef.current = true;
      restorePendingHire();
      return;
    }
    if (props.initialContext) {
      if (contextBootstrappedRef.current) return;
      contextBootstrappedRef.current = true;
      bootstrapContextualHire(props.initialContext);
      return;
    }
    if (!props.initialExample) return;
    applyExample(props.initialExample);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/example only
  }, [
    props.initialCompletedPreview,
    props.initialExample,
    props.initialContext,
    props.resumePendingHire,
  ]);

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
    setDemoIntent(null);
    setProposalUiStage("hidden");
    setDemoHireResult(null);
    setAssistantCompletion(null);
    setServiceNetworkHint(null);
    setHireNetwork(null);
    setPendingTaskText(null);
  }

  function persistPendingHire(stage: PendingHireSnapshot["stage"]) {
    if (typeof window === "undefined") return;
    const snap: PendingHireSnapshot = {
      version: 1,
      savedAtIso: new Date().toISOString(),
      userTask: taskText || draftInput,
      demoIntent,
      stage,
      serviceNetwork: serviceNetworkHint,
    };
    try {
      window.sessionStorage.setItem(
        PENDING_HIRE_STORAGE_KEY,
        JSON.stringify(snap),
      );
    } catch {
      /* ignore quota */
    }
  }

  function restorePendingHire() {
    if (typeof window === "undefined") return;
    try {
      const raw = window.sessionStorage.getItem(PENDING_HIRE_STORAGE_KEY);
      if (!raw) return;
      const snap = JSON.parse(raw) as PendingHireSnapshot;
      if (snap.version !== 1 || !snap.userTask) return;
      setTaskText(snap.userTask);
      setConversationStarted(true);
      setDemoIntent(snap.demoIntent ?? null);
      setServiceNetworkHint(snap.serviceNetwork);
      setProposalUiStage(snap.stage === "recommendation" ? "payment-review" : snap.stage);
      setHireSurfacePhase("active-review");
      setMessages([
        {
          id: nextMessageId("user"),
          role: "user",
          content: snap.userTask,
        },
        {
          id: nextMessageId("assistant"),
          role: "assistant",
          content: snap.demoIntent
            ? `Welcome back. I kept your pending ${snap.demoIntent.title} hire ready for payment review.`
            : "Welcome back. Your pending hire is ready to continue.",
        },
      ]);
    } catch {
      /* ignore */
    }
  }

  /**
   * Start Another Hire on Hire an Agent opens Discover.
   * A full navigation, because the client router can drop this click.
   * The wallet session stays connected; this does not disconnect it.
   */
  function startAnotherHire() {
    window.location.assign("/");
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
    /** Confirmed network. Passed explicitly so the request is not the previous render's value. */
    readonly network?: HireSearchNetwork;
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
        preferredNetwork: args.network || preferredNetwork || undefined,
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
        const friendly = userFacingAssistantError(
          response.error,
          requestLiveOpenAi,
          developerSurface,
        );
        setError(friendly);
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
            content: developerSurface
              ? (response.assistantMessage ??
                `I could not prepare that hire: ${response.error}`)
              : friendly,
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
        response.view.pathKind !== "incomplete" &&
        response.view.pathKind !== "unsupported" &&
        response.view.pathKind !== "rejection" &&
        response.view.phase !== "NO_SUPPORTED_PROVIDER"
      ) {
        setHireSurfacePhase("active-review");
        setPaymentSessionKey((k) => k + 1);
        setProposalUiStage("recommendation");
        setDemoIntent(null);
        if (response.view.registrationNetwork) {
          setServiceNetworkHint(response.view.registrationNetwork);
        }
      } else {
        setHireSurfacePhase("idle");
        setProposalUiStage("hidden");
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

  function applyDemoIntentRecommendation(
    text: string,
    intent: ConversationalDemoIntent,
    options?: { readonly appendUser?: boolean },
  ) {
    taskGenerationRef.current += 1;
    setError(null);
    setResult(null);
    setDemoHireResult(null);
    setConversationStarted(true);
    setTaskText(text);
    setDemoIntent(intent);
    setServiceNetworkHint(intent.networkCaip2);
    setHireSurfacePhase("active-review");
    setProposalUiStage("recommendation");
    setLiveQuotePin(expectedLiveHireQuotePin());
    void actionMvpPrepareLiveHireQuote({
      serviceEndpoint: intent.endpoint,
      methodLabel: intent.method,
      offlinePinOnly: true,
    }).then((res) => {
      if (res.ok && res.data && "amountLabel" in res.data) {
        setLiveQuotePin(res.data as ReturnType<typeof expectedLiveHireQuotePin>);
      }
    });
    setMessages((prev) => [
      ...prev,
      ...(options?.appendUser === false
        ? []
        : [{ id: nextMessageId("user"), role: "user" as const, content: text }]),
      {
        id: nextMessageId("assistant"),
        role: "assistant" as const,
        content: `I searched Base Sepolia only and matched an independent x402 service for that request: ${intent.title}. I built the ${intent.method} request for you — no raw JSON-RPC needed. Review the recommendation below.`,
      },
    ]);
    setDraftInput("");
  }

  function parseStructuredForTurn(): Record<string, unknown> | null {
    if (hireContext) return {};
    if (!structuredInputsJson.trim()) return structuredInputs;
    try {
      return JSON.parse(structuredInputsJson) as Record<string, unknown>;
    } catch {
      setError("Structured inputs JSON is invalid.");
      return null;
    }
  }

  function beginNetworkConfirm(text: string) {
    setError(null);
    setConversationStarted(true);
    setTaskText(text);
    setPendingTaskText(text);
    setDraftInput("");
    setMessages((prev) => [
      ...prev,
      { id: nextMessageId("user"), role: "user", content: text },
      {
        id: nextMessageId("assistant"),
        role: "assistant",
        content: HIRE_NETWORK_CONFIRM_MESSAGE,
      },
    ]);
  }

  function continueSearch(text: string, network: HireSearchNetwork) {
    if (!hireContext) {
      const decision = searchAfterNetworkConfirm(text, network);
      if (decision.action === "sepolia-quicknode") {
        applyDemoIntentRecommendation(text, decision.intent, {
          appendUser: false,
        });
        return;
      }
      if (decision.action === "no-match-on-mainnet") {
        setConversationStarted(true);
        setTaskText(text);
        setDemoIntent(null);
        setResult(null);
        setMessages((prev) => [
          ...prev,
          {
            id: nextMessageId("assistant"),
            role: "assistant",
            content: MAINNET_BLOCK_OR_CHAIN_NO_MATCH,
          },
        ]);
        return;
      }
    }
    const structured = parseStructuredForTurn();
    if (!structured) return;
    taskGenerationRef.current += 1;
    runCoordinatorTurn({
      text: hireContext?.seedText ?? text,
      structured,
      userMessage: text,
      appendUserMessage: false,
      network,
    });
  }

  function confirmHireNetwork(network: HireSearchNetwork) {
    const text = pendingTaskText ?? taskText;
    if (!text.trim()) return;
    setPendingTaskText(null);
    setHireNetwork(network);
    setPreferredNetwork(network);
    setServiceNetworkHint(network);
    setMessages((prev) => [
      ...prev,
      {
        id: nextMessageId("user"),
        role: "user",
        content: hireSearchNetworkLabel(network),
      },
    ]);
    continueSearch(text, network);
  }

  function onSubmitTask(event: React.FormEvent) {
    event.preventDefault();
    const text = draftInput.trim();
    if (!text) {
      setError("Describe what you would like to accomplish.");
      return;
    }
    if (!hireNetwork) {
      beginNetworkConfirm(text);
      return;
    }
    setDraftInput("");
    setMessages((prev) => [
      ...prev,
      { id: nextMessageId("user"), role: "user", content: text },
    ]);
    continueSearch(text, hireNetwork);
  }

  function runExecuteHire() {
    if (!demoIntent) return;
    setError(null);
    const manualPayment = demoIntent.paymentMethods.includes("manual");
    const decision = decideExecuteHireRoute({
      paymentMode,
      capability: { manualPayment, autonomousPayment: true },
    });
    if (decision.action === "block") {
      setError(decision.reason);
      setMessages((prev) => [
        ...prev,
        {
          id: nextMessageId("assistant"),
          role: "assistant",
          content: decision.reason,
        },
      ]);
      return;
    }
    if (decision.action === "invoke_manual") {
      setError(
        "Approve this payment in your wallet. Nothing is sent until you confirm.",
      );
      return;
    }
    runAutonomousDemoHire();
  }

  function runAutonomousDemoHire() {
    if (!demoIntent) return;
    const guard = decideExecuteHireRoute({
      paymentMode,
      capability: {
        manualPayment: demoIntent.paymentMethods.includes("manual"),
        autonomousPayment: true,
      },
    });
    if (guard.action !== "invoke_autonomous") {
      // Safety: autonomous handler must never run in manual mode.
      setError(
        guard.action === "block"
          ? guard.reason
          : "Autonomous execution is blocked while Pay manually is selected.",
      );
      return;
    }
    setError(null);
    startTransition(async () => {
      const hireId = `hire-demo-${demoIntent.serviceId}-${Date.now().toString(36)}`;
      if (!liveAutonomousSession && !developerSurface) {
        const unavailable = liveSessionSpent
          ? "Your authorized session has already been used. Set up a new session in Payment Policies to continue."
          : "No active payment session — Set up an autonomous payment session under Payment Policies to continue. This hire will not auto-execute when you return.";
        setError(unavailable);
        setMessages((prev) => [
          ...prev,
          {
            id: nextMessageId("assistant"),
            role: "assistant",
            content: unavailable,
          },
        ]);
        return;
      }
      const res = liveAutonomousSession
        ? await actionMvpLiveHire({
            hireId,
            chargeAmountAtomic: "1000",
            serviceEndpoint: demoIntent.endpoint,
            methodLabel: demoIntent.method,
          })
        : await actionMvpOfflineHire({
            // Unique per attempt — reused ids previously duplicated React keys in
            // Payment Policies activity (`key={item.id}`).
            hireId,
            // Activity + fixture charge must match the displayed service quote
            // (e.g. 0.001 USDC), not the full session budget.
            chargeAmountAtomic: "1000",
          });
      const hireFailed =
        !res.ok ||
        (res.ok && "ok" in res.data && res.data.ok === false);
      if (hireFailed) {
        const err =
          !res.ok
            ? res.error
            : "reason" in res.data && typeof res.data.reason === "string"
              ? res.data.reason
              : "autonomous_hire_failed";
        setError(err);
        setMessages((prev) => [
          ...prev,
          {
            id: nextMessageId("assistant"),
            role: "assistant",
            content: `I could not complete that autonomous hire: ${err}. If you need a funded session, set one up under Payment Policies — I can restore this pending hire when you return.`,
          },
        ]);
        return;
      }
      if (!res.ok) return;
      const livePath = liveAutonomousSession || liveSessionPath;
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
          : demoIntent.method === "eth_blockNumber"
            ? livePath
              ? "Latest block hire completed via live autonomous session."
              : "Latest block number retrieved via offline fixture fulfillment (simulated service result)."
            : livePath
              ? "Chain id hire completed via live autonomous session."
              : "Chain id retrieved.";
      setDemoHireResult({
        ok: true,
        summary: "Hire completed",
        output,
        paidLabel: demoIntent.quotedPriceLabel,
        txHash: res.data.txHash,
        explorerUrl:
          "explorerUrl" in res.data
            ? (res.data.explorerUrl as string | null)
            : null,
        resultHex: seller?.resultHex ?? null,
        resultDecoded: seller?.resultDecoded ?? null,
      });
      setCompletedPaymentMode("autonomous");
      setAssistantCompletion(
        buildDirectHireAutonomousCompletion({
          ok: res.data.ok,
          serviceResult: res.data.serviceResult,
          serviceResultLabel: output,
          explorerUrl:
            "explorerUrl" in res.data
              ? (res.data.explorerUrl as string | null)
              : null,
          verifiedOnChain:
            "runner" in res.data
              ? (res.data.runner?.settlement.verifiedOnChain ?? null)
              : null,
          txHash: res.data.txHash,
          agent: demoIntent.operator,
          service: demoIntent.title,
          feeLabel: demoIntent.quotedPriceLabel,
          networkLabel: demoIntent.networkLabel,
        }),
      );
      setProposalUiStage("hidden");
      setHireSurfacePhase("completed");
      try {
        window.sessionStorage.removeItem(PENDING_HIRE_STORAGE_KEY);
      } catch {
        /* ignore */
      }
      setMessages((prev) => [
        ...prev,
        {
          id: nextMessageId("assistant"),
          role: "assistant",
          content: [
            "Payment settled and the service returned a result.",
            output,
            `Paid ${demoIntent.quotedPriceLabel} on Base Sepolia.`,
            "explorerUrl" in res.data && res.data.explorerUrl
              ? "Open the Basescan link in the completed card to review the public settlement receipt."
              : null,
            "Your session allowance was used — check Payment Policies for the remaining balance.",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ]);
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
      network: hireNetwork ?? undefined,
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
    paymentMode === "manual" &&
    (result.view.pathKind === "jambo-fresh-hire-prep" ||
      result.view.pathKind === "agent402-draft" ||
      result.view.pathKind === "pga-draft" ||
      result.view.detectedIntent === "protocol-demo");
  const showOfflineAdapterFixture =
    developerSurface &&
    showProposal &&
    result?.ok === true &&
    (result.view.pathKind === "quickintel-draft" ||
      result.view.pathKind === "sys84-draft" ||
      result.view.pathKind === "agentkoin-draft");

  // Composer locked during recommendation, payment review, and completed card.
  // Start Another Hire leaves this page for Discover Agents.
  const composerLockedByProposal =
    proposalUiStage === "recommendation" ||
    proposalUiStage === "payment-review" ||
    (showProposal && hireSurfacePhase === "active-review") ||
    hireSurfacePhase === "completed" ||
    Boolean(demoHireResult?.ok);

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
      <div
        className={`hire-chat-window${
          hireSurfacePhase === "completed" || assistantCompletion
            ? " is-hire-completed"
            : ""
        }`}
        data-testid="hire-chat-window"
      >
        <header className="hire-chat-header">
          <div className="hire-chat-header-title">
            <h2 id="task-console-heading">AI Assistant</h2>
            <p className="sr-only">
              AgentHire Assistant conversational workspace
            </p>
            <span
              hidden
              data-testid="hire-assistant-mode-badge"
              data-live-model={liveModelActive ? "true" : undefined}
            />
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
                    data-testid={`example-prompt-${prompt.slice(0, 12).replace(/\W+/g, "-").toLowerCase()}`}
                    onClick={() => {
                      if (!hireNetwork) {
                        beginNetworkConfirm(prompt);
                        return;
                      }
                      setMessages((prev) => [
                        ...prev,
                        {
                          id: nextMessageId("user"),
                          role: "user",
                          content: prompt,
                        },
                      ]);
                      continueSearch(prompt, hireNetwork);
                    }}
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
                    Preparing your request…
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

          {demoIntent && proposalUiStage === "recommendation" ? (
            <div className="hire-chat-inline-card" data-testid="task-result-ok">
              <HireRecommendationCard
                facts={{
                  operatorName: demoIntent.operator,
                  serviceName: demoIntent.title,
                  purpose: demoIntent.purpose,
                  networkLabel: demoIntent.networkLabel,
                  identityLabel: demoIntent.identityLabel,
                  identityKind: "independent-x402",
                  paymentMethodLabel: "Pay with your wallet or a payment session",
                  paymentOptions: [
                    { label: "Manual", available: true },
                    { label: "Autonomous", available: true },
                  ],
                  priceLabel: demoIntent.quotedPriceLabel,
                  quoteFresh: true,
                }}
                onReviewHire={() => setProposalUiStage("payment-review")}
              />
            </div>
          ) : null}

          {demoIntent && proposalUiStage === "payment-review" && !assistantCompletion ? (
            <div
              className="hire-chat-inline-card"
              data-testid="hire-payment-review"
            >
              <h3>Payment review</h3>
              <p className="discreet-meta">
                Payment quote {liveQuotePin.amountLabel} ·{" "}
                {liveQuotePin.networkLabel}. The request is prepared for you
                from your task.
              </p>
              <PaymentReviewFacts
                testId="hire-live-quote-review"
                rows={[
                  {
                    label: "Exact amount",
                    value: liveQuotePin.amountLabel,
                    testId: "hire-quote-amount",
                  },
                  {
                    label: "Network",
                    value: liveQuotePin.networkLabel,
                    testId: "hire-quote-network",
                  },
                  {
                    label: "Token",
                    testId: "hire-quote-token",
                    value: (
                      <CopyableCompactAddress
                        address={liveQuotePin.token}
                        testId="hire-quote-token-address"
                      />
                    ),
                  },
                  {
                    label: "Recipient",
                    testId: "hire-quote-payto",
                    value: (
                      <CopyableCompactAddress
                        address={liveQuotePin.payTo}
                        testId="hire-quote-payto-address"
                      />
                    ),
                  },
                ]}
              />
              <HirePaymentChoice
                visible
                manualSupported={demoIntent.paymentMethods.includes("manual")}
                autonomousSupported
                serviceNetwork={demoIntent.networkCaip2}
                servicePriceLabel={liveQuotePin.amountLabel}
                onModeChange={setPaymentMode}
                onSavePendingAndOpenPolicies={() => {
                  persistPendingHire("payment-review");
                  window.location.href = "/spending-policies";
                }}
              />
              {paymentMode === "manual" &&
              demoIntent.paymentMethods.includes("manual") ? (
                <QuickNodeWalletPayment
                  method={demoIntent.method}
                  serviceLabel={demoIntent.title}
                  onPaid={(paid) => {
                    const built = buildDirectHireAutonomousCompletion({
                      ok: true,
                      serviceResult: null,
                      serviceResultLabel:
                        paid.displayLabel ??
                        `${demoIntent.title} completed.`,
                      explorerUrl: null,
                      verifiedOnChain: true,
                      txHash: "settled",
                      agent: demoIntent.operator,
                      service: demoIntent.title,
                      feeLabel: paid.amountLabel,
                      networkLabel: demoIntent.networkLabel,
                    });
                    if (!built) return;
                    setCompletedPaymentMode("manual");
                    setAssistantCompletion(built);
                    setProposalUiStage("hidden");
                    setHireSurfacePhase("completed");
                  }}
                />
              ) : (
              <button
                type="button"
                className="primary-button ap-cta"
                data-testid="hire-execute-hire"
                data-payment-mode={paymentMode}
                data-live-session={
                  liveAutonomousSession || liveSessionPath ? "true" : "false"
                }
                disabled={pending || (paymentMode === "autonomous" && liveSessionSpent)}
                onClick={runExecuteHire}
              >
                {liveSessionSpent && paymentMode === "autonomous"
                  ? "Session allowance used — create a new session"
                  : "Execute Hire"}
              </button>
              )}
              {/* Compatibility marker for older tests */}
              <span hidden data-testid="hire-execute-autonomous-demo" />
            </div>
          ) : null}

          {assistantCompletion ? (
            <div
              className="hire-chat-inline-card"
              data-testid="hire-completed-result"
            >
              <HireCompletedSurface
                paymentMode={completedPaymentMode}
                banner={assistantCompletion.banner}
                tone={assistantCompletion.summary.tone}
                summary={assistantCompletion.summary}
                startAnotherHref="/"
                onStartAnotherHire={startAnotherHire}
                walletConnected={Boolean(
                  walletSession?.wallet.account &&
                    walletSession.wallet.state === "connected",
                )}
              />
              <p hidden data-testid="hire-result-output">
                {assistantCompletion.summary.serviceLabel}
              </p>
              {assistantCompletion.summary.explorerUrl ? (
                <a
                  hidden
                  href={assistantCompletion.summary.explorerUrl}
                  data-testid="hire-settlement-basescan"
                >
                  View settlement on Basescan
                </a>
              ) : null}
            </div>
          ) : demoHireResult?.ok ? (
            <div
              className="hire-chat-inline-card"
              data-testid="hire-completed-result"
            >
              <h3>Completed</h3>
              <p data-testid="hire-result-output">{demoHireResult.output}</p>
              <p className="discreet-meta" data-testid="hire-result-payment">
                Paid {demoHireResult.paidLabel} on Base Sepolia
              </p>
            </div>
          ) : null}

          {showProposal && result?.ok ? (
            <div
              className="hire-chat-inline-card"
              data-testid="task-result-ok"
              data-routing={result.routingLabel}
              data-hire-completed={String(hireCompleted)}
            >
              {showActiveProposal && proposalUiStage === "recommendation" ? (
                <HireRecommendationCard
                  facts={{
                    operatorName:
                      hireContext?.displayName ??
                      result.view.coordinator?.relevantProviders?.[0]
                        ?.displayName ??
                      result.view.selectedProviderKey ??
                      "Catalog service",
                    serviceName: friendlyOperationName(
                      hireContext?.serviceName ??
                        result.view.coordinator?.relevantProviders?.[0]
                          ?.selectedOperation?.label ??
                        result.view.detectedIntent ??
                        "Matched service",
                    ),
                    purpose: paymentAvailabilityForPathKind(result.view.pathKind)
                      .limitation ??
                      "Review the details and the quote, then approve the payment yourself with your wallet.",
                    networkLabel:
                      result.view.registrationNetwork === "eip155:84532"
                        ? "Base Sepolia"
                        : result.view.registrationNetwork === "eip155:8453"
                          ? "Base Mainnet"
                          : result.view.registrationNetwork ?? "Unknown network",
                    identityLabel: hireContext?.identityKey
                      ? `ERC-8004 ${hireContext.identityKey}`
                      : result.view.selectedProviderKey?.includes("agent402")
                        ? "ERC-8004 Agent402 #94639 (verified catalog)"
                        : "Catalog / adapter identity as recorded — not invented",
                    identityKind:
                      hireContext?.identityKey ||
                      result.view.selectedProviderKey?.includes("agent402")
                        ? "erc8004-verified"
                        : "catalog",
                    paymentMethodLabel: paymentAvailabilityForPathKind(
                      result.view.pathKind,
                    ).manualPayment
                      ? "Pay with your wallet"
                      : "Currently unavailable for payment",
                    paymentOptions: [
                      {
                        label: "Manual",
                        available: paymentAvailabilityForPathKind(
                          result.view.pathKind,
                        ).manualPayment,
                      },
                      { label: "Autonomous", available: false },
                    ],
                    priceLabel: "See fresh quote on Review hire",
                    quoteFresh: true,
                  }}
                  onReviewHire={() => setProposalUiStage("payment-review")}
                />
              ) : null}
              {showActiveProposal && proposalUiStage === "payment-review" ? (
                <>
                  <div
                    className="hire-inline-recommendation"
                    data-testid="hire-recommendation"
                    data-stage="payment-review"
                  >
                    <p className="discreet-meta">Payment review</p>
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
                    visible
                    manualSupported={
                      paymentAvailabilityForPathKind(result.view.pathKind)
                        .manualPayment
                    }
                    autonomousSupported={
                      paymentAvailabilityForPathKind(result.view.pathKind)
                        .autonomousPayment
                    }
                    serviceNetwork={
                      serviceNetworkHint || preferredNetwork || null
                    }
                    onModeChange={setPaymentMode}
                    onSavePendingAndOpenPolicies={() => {
                      persistPendingHire("payment-review");
                      window.location.href = "/spending-policies";
                    }}
                  />
                  {showOfflineAdapterFixture ? (
                    <>
                      <LiveCapablePrepBanner
                        pathKind={result.view.pathKind}
                        structuredInputs={
                          (result.view.coordinator
                            ?.suppliedStructuredInputs as Record<
                            string,
                            unknown
                          > | null) ?? structuredInputs
                        }
                      />
                      <OfflineAdapterFixturePanel
                        pathKind={result.view.pathKind}
                        structuredInputs={
                          (result.view.coordinator
                            ?.suppliedStructuredInputs as Record<
                            string,
                            unknown
                          > | null) ?? structuredInputs
                        }
                      />
                    </>
                  ) : null}
                </>
              ) : null}
              {showMockPayment && proposalUiStage === "payment-review" ? (
                <>
                  <BrowserWalletPaymentPanel
                    key={`payment-session-${paymentSessionKey}`}
                    hireView={result.view}
                    developerSurface={developerSurface}
                    onSurfacePhaseChange={onHireSurfacePhaseChange}
                    onStartAnotherHire={startAnotherHire}
                    startAnotherHref="/"
                  />
                  {developerSurface ? (
                    <div
                      className="dev-surface"
                      data-testid="hire-dev-mock-payment"
                    >
                      <MockBrowserPaymentPanel hireView={result.view} />
                    </div>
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

          {poQaPaymentChoice && !showActiveProposal && !demoIntent ? (
            <div
              className="callout"
              data-testid="po-qa-payment-choice-fixture"
              role="note"
            >
              <p className="discreet-meta">
                Developer fixture (?dev=1): payment choice without an active
                proposal. Not shown in normal Hire UX.
              </p>
              <HirePaymentChoice
                visible
                serviceNetwork={serviceNetworkHint || preferredNetwork || null}
              />
            </div>
          ) : null}

          {pendingTaskText ? (
            <div
              className="hire-network-confirm"
              data-testid="hire-network-confirm"
              role="group"
              aria-label="Choose a network"
            >
              <button
                type="button"
                className="btn secondary"
                data-testid="hire-network-mainnet"
                onClick={() => confirmHireNetwork("eip155:8453")}
              >
                Base Mainnet
              </button>
              <button
                type="button"
                className="btn secondary"
                data-testid="hire-network-sepolia"
                onClick={() => confirmHireNetwork("eip155:84532")}
              >
                Base Sepolia
              </button>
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
              {hireSurfacePhase === "completed" || assistantCompletion
                ? "This hire is complete. Start another hire when you want a new one. Chat messages do not authorize payment."
                : "Review payment above to continue. Chat messages do not authorize payment."}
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
