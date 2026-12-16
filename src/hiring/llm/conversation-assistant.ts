/**
 * D15.2 — Multi-turn capability-aware conversational hiring assistant.
 *
 * Extends the D10.2 LLM coordinator with bounded server session state.
 * Default path is MOCKED LLM. Live OpenAI requires server-side opt-in only.
 * Financial execution is never an LLM tool.
 *
 * MOCK_LLM_ONLY default / NO_PAYMENT / NO_SIGNING / NO_GATE_OPEN
 */

import {
  paymentAvailabilityForIdentity,
  paymentAvailabilityForPathKind,
} from "../../ui/service-payment-availability.ts";
import {
  describeEvmAddressError,
  looksLikeEvmAddressCandidate,
  validateEvmAddress,
} from "../../adapters/evm-address.ts";
import {
  serializeApplicationHireView,
  startApplicationHire,
} from "../application-hiring-service.ts";
import type { ApplicationHireView } from "../application-hire-types.ts";
import {
  isFactsClarification,
  isFormatClarification,
} from "../wallet-request-kind.ts";
import {
  AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV,
  isD152LiveAuthorized,
  loadLlmConfig,
  type AgentHireLlmConfig,
} from "./config.ts";
import {
  ConversationSessionStore,
  describeConversationSessionLimitations,
  fingerprintTask,
  getDefaultConversationSessionStore,
  type ConversationSessionState,
  type PreparedHireSessionRef,
} from "./conversation-session.ts";
import { runLlmCoordinator, type RunLlmCoordinatorOptions } from "./llm-coordinator.ts";
import {
  analyzeMockedHireRequest,
  createCapabilityAwareMockTransport,
} from "./mocked-transport.ts";
import {
  resolveSmokeBudgetFromEnv,
  type SmokeBudgetController,
} from "./smoke-budget.ts";
import type { LlmCoordinatorResult } from "./types.ts";
import type { LlmTransport } from "./transport.ts";

export type ConversationalAssistantMode = "mocked" | "live-openai" | "deterministic";

export type ConversationalTurnRequest = {
  readonly text: string;
  readonly structuredInputs?: Record<string, unknown>;
  readonly sessionId?: string | null;
  readonly ownerToken?: string | null;
  /** Start a fresh task within the same session (clears prepared hire + objective). */
  readonly newTask?: boolean;
  readonly maxBudgetAtomic?: string;
  readonly preferredNetwork?: string;
  /**
   * Requested mode. "live-openai" is honored ONLY when server env authorizes it.
   * Client cannot force live mode — missing auth falls back to mocked with error note.
   */
  readonly requestedMode?: ConversationalAssistantMode;
};

export type ConversationalTurnResult = {
  readonly ok: boolean;
  readonly error?: string;
  readonly sessionId: string;
  readonly ownerToken: string;
  readonly modeUsed: "mocked" | "live-openai" | "deterministic" | "scripted-fallback";
  readonly transportLabel: string;
  readonly openAiApiCalled: boolean;
  readonly liveModeAuthorized: boolean;
  readonly model: string | null;
  readonly assistantMessage: string;
  readonly missingInputs: readonly string[];
  readonly preparedHire: PreparedHireSessionRef | null;
  readonly view: ApplicationHireView | null;
  readonly llm: LlmCoordinatorResult | null;
  readonly rejectedLiveRequest: boolean;
  readonly concurrentBlocked: boolean;
  readonly sessionExpired: boolean;
  readonly notes: readonly string[];
  readonly sessionLimitations: readonly string[];
  readonly diagnostics: {
    readonly sessionModelRequests: number;
    readonly sessionToolCalls: number;
    readonly sessionDraftHires: number;
    readonly configuredModel: string;
    readonly apiKeyConfigured: boolean;
    readonly liveGateOpen: false;
    readonly optionBActive: false;
    readonly paymentReady: false;
  };
};

export type RunConversationalTurnOptions = {
  readonly repoRoot?: string;
  readonly store?: ConversationSessionStore;
  readonly config?: AgentHireLlmConfig;
  /** Injected transport (tests). When set, skips mock/live resolution. */
  readonly transport?: LlmTransport;
  /** Force allowLiveOpenAi for injected live tests — still requires config.mode=openai. */
  readonly allowLiveOpenAi?: boolean;
  readonly bounds?: RunLlmCoordinatorOptions["bounds"];
  /** D15.2-D smoke budget (Stage B). Live path also resolves from env when unset. */
  readonly smokeBudget?: import("./smoke-budget.ts").SmokeBudgetController;
};

function readBalancedJson(text: string, from: number): unknown | undefined {
  const start = text.slice(from).search(/[{[]/);
  if (start < 0) return undefined;
  const open = from + start;
  const closeFor = text[open] === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === text[open]) depth++;
    else if (ch === closeFor && --depth === 0) {
      try {
        return JSON.parse(text.slice(open, i + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function looksLikeJsonSchema(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const o = value as Record<string, unknown>;
  return "$schema" in o || "properties" in o || "required" in o || ("type" in o && typeof o.type === "string");
}

/** Pulls JSON task inputs the user typed into chat (labelled, or a bare reply to a pending question). */
function extractChatJsonInputs(
  text: string | undefined,
  pending: readonly string[],
  known: Record<string, unknown>,
): Record<string, unknown> {
  const found: Record<string, unknown> = {};
  if (!text) return found;
  const wantsData = pending.includes("data") && !("data" in known);
  const wantsSchema = pending.includes("schema") && !("schema" in known);
  for (const m of text.matchAll(/\b(data|schema)\s*[:=]\s*/gi)) {
    const key = m[1]!.toLowerCase();
    if (key in known || key in found) continue;
    const value = readBalancedJson(text, (m.index ?? 0) + m[0].length);
    if (value !== undefined) found[key] = value;
  }
  if (Object.keys(found).length > 0) return found;
  if (!wantsData && !wantsSchema) return found;
  let whole: unknown;
  try {
    whole = JSON.parse(text.trim());
  } catch {
    return found;
  }
  if (whole === null || typeof whole !== "object") return found;
  if (wantsSchema && looksLikeJsonSchema(whole)) found.schema = whole;
  else if (wantsData) found.data = whole;
  return found;
}

function mergeKnownInputs(
  session: ConversationSessionState,
  incoming?: Record<string, unknown>,
  latestUserText?: string,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {
    ...session.knownInputs,
    ...(incoming ?? {}),
  };
  Object.assign(
    merged,
    extractChatJsonInputs(latestUserText, session.missingInputs ?? [], merged),
  );
  // Never retain an invalid address as "known" — keep asking for a correction.
  if ("address" in merged) {
    const validated = validateEvmAddress(merged.address);
    if (!validated.ok) {
      delete merged.address;
    } else {
      merged.address = validated.value;
    }
  }
  // Persist format-vs-facts clarification across turns.
  if (
    merged.walletCheckKind !== "format" &&
    merged.walletCheckKind !== "facts" &&
    latestUserText
  ) {
    if (isFormatClarification(latestUserText)) {
      merged.walletCheckKind = "format";
    } else if (isFactsClarification(latestUserText)) {
      merged.walletCheckKind = "facts";
    }
  }
  return merged;
}

function collectInputIssues(args: {
  readonly text: string;
  readonly structuredInputs?: Record<string, unknown>;
  readonly view: ApplicationHireView | null;
}): readonly { readonly field: string; readonly code: string; readonly message: string }[] {
  const fromCoordinator = args.view?.coordinator?.inputIssues ?? [];
  if (fromCoordinator.length > 0) return fromCoordinator;
  const analysis = analyzeMockedHireRequest({
    text: args.text,
    structuredInputs: args.structuredInputs,
  });
  return analysis.inputIssues;
}

function withConfirmedNetwork(text: string, network?: string): string {
  if (network === "eip155:8453") {
    return `${text}\n\nSearch only on Base Mainnet (eip155:8453). Do not include Base Sepolia agents. Do not invent a seller if none match.`;
  }
  if (network === "eip155:84532") {
    return `${text}\n\nSearch only on Base Sepolia (eip155:84532). Do not include Base Mainnet agents. Do not invent a seller if none match.`;
  }
  return text;
}

function buildContextAwareText(
  session: ConversationSessionState,
  latestText: string,
): string {
  const priorUser = session.messages
    .filter((m) => m.role === "user")
    .map((m) => m.content)
    .slice(-4);
  if (priorUser.length === 0) return latestText;
  if (session.objective) {
    return [
      `Ongoing hire objective: ${session.objective}`,
      priorUser.length > 1
        ? `Earlier user clarifications: ${priorUser.slice(0, -1).join(" | ")}`
        : null,
      `Latest user message: ${latestText}`,
    ]
      .filter(Boolean)
      .join("\n");
  }
  return latestText;
}

const FRIENDLY_SERVICE_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/json[-_ ]?valid/i, "JSON validation"],
  [/wallet/i, "wallet facts lookup"],
  [/scan|token[-_ ]?security/i, "token security scan"],
  [/signal|trade/i, "trade signal"],
  [/notar/i, "notarization"],
];

function friendlyServiceName(
  label: string | null,
  capabilityId: string | null,
): string {
  const haystack = `${capabilityId ?? ""} ${label ?? ""}`;
  for (const [pattern, name] of FRIENDLY_SERVICE_NAMES) {
    if (pattern.test(haystack)) return name;
  }
  const stripped = (label ?? "").replace(/^(GET|POST|PUT|PATCH)\s+/i, "").trim();
  return stripped.startsWith("/") || stripped === "" ? "the requested service" : stripped;
}

function plainBlockedReason(reason: string | null | undefined): string {
  const text = (reason ?? "").trim();
  if (text === "" || /^[a-z0-9_]+$/.test(text)) {
    return "I couldn't match that to a service AgentHire can hire yet. Tell me more about what you need, such as validating JSON or checking a wallet address.";
  }
  return text;
}

function presentAssistantMessageCore(args: {
  readonly view: ApplicationHireView | null;
  readonly llm: LlmCoordinatorResult | null;
  readonly modeUsed: ConversationalTurnResult["modeUsed"];
  readonly missingInputs: readonly string[];
  readonly inputIssues?: readonly {
    readonly field: string;
    readonly code: string;
    readonly message: string;
  }[];
  readonly latestUserText?: string;
}): string {
  const label =
    args.modeUsed === "mocked"
      ? "Mocked LLM assistant"
      : args.modeUsed === "live-openai"
        ? ""
        : args.modeUsed === "deterministic"
          ? "Deterministic coordinator"
          : "Offline assistant";

  const prefix = label === "" ? "" : `${label}: `;

  if (!args.view) {
    return `${prefix}I could not prepare a hire from that request.`;
  }

  const provider = args.view.coordinator?.relevantProviders?.[0];
  const agent =
    provider?.displayName ??
    args.view.selectedProviderKey ??
    "a catalog agent";
  const service = friendlyServiceName(
    provider?.selectedOperation?.label ?? null,
    args.view.detectedCapabilityId,
  );

  const blockers = args.view.coordinator?.blockers ?? [];
  const localFormatOnly =
    args.view.detectedIntent === "address-format-check" ||
    blockers.includes("local_address_format_check_only") ||
    args.llm?.plan?.intentKind === "address-format-check";

  if (args.view.phase === "INPUT_REQUIRED" || args.view.pathKind === "incomplete") {
    const missing = args.missingInputs;
    const addressIssue = args.inputIssues?.find((i) => i.field === "address");

    if (missing.includes("walletCheckKind")) {
      return `${prefix}I can help with a wallet address in two ways — a free local format/checksum check, or a chargeable catalog wallet-facts lookup (balances/activity on a network via PGA). Which do you want?`;
    }

    if (localFormatOnly) {
      if (addressIssue || (missing.includes("address") && args.latestUserText && looksLikeEvmAddressCandidate(args.latestUserText))) {
        const detail = addressIssue
          ? describeEvmAddressError(addressIssue.code, addressIssue.message)
          : "That does not look like a valid 0x EVM address.";
        return `${prefix}Local address check (free, no hire): ${detail} A valid format does not mean the wallet is active, and I will not invent ENS resolution.`;
      }
      if (missing.includes("address")) {
        return `${prefix}Local address check (free, no hire): paste the 0x EVM address to validate format/checksum.`;
      }
      const normalized =
        typeof args.view.coordinator?.suppliedStructuredInputs?.address ===
        "string"
          ? args.view.coordinator.suppliedStructuredInputs.address
          : null;
      return `${prefix}Local address check (free, no hire): ${
        normalized
          ? `format/checksum OK (normalized ${normalized}).`
          : "format/checksum looks valid."
      } This is not a wallet-facts hire — no chargeable request was prepared.`;
    }

    if (addressIssue || (missing.includes("address") && args.latestUserText && looksLikeEvmAddressCandidate(args.latestUserText))) {
      const detail = addressIssue
        ? describeEvmAddressError(addressIssue.code, addressIssue.message)
        : "That does not look like a valid 0x EVM address.";
      return `${prefix}${agent} can still help with wallet information (${service}). ${detail} Please paste a corrected 0x address — I will keep this wallet-facts task open. A valid format does not mean the wallet is active, and I will not invent ENS resolution.`;
    }
    if (missing.includes("address")) {
      return `${prefix}${agent} can help with wallet information (${service}). Which wallet address should I look up?`;
    }
    const jsonIssue = args.inputIssues?.find(
      (i) => i.field === "data" || i.field === "schema",
    );
    if (jsonIssue) {
      return `${prefix}${agent} can still validate JSON (${service}). ${jsonIssue.message} Please send a corrected ${jsonIssue.field} — I will keep this task open.`;
    }
    if (missing.includes("data")) {
      return `${prefix}${agent} can validate JSON (${service}). Paste the JSON data you want checked.`;
    }
    if (missing.includes("schema")) {
      return `${prefix}Thanks — I have the data. Now paste the JSON Schema to validate against.`;
    }
    if (missing.length > 0) {
      return `${prefix}I still need: ${missing.join(", ")}.`;
    }
    return `${prefix}I need a bit more information before I can prepare this hire.`;
  }

  if (
    args.view.pathKind === "unsupported" ||
    args.view.pathKind === "rejection" ||
    args.view.phase === "NO_SUPPORTED_PROVIDER"
  ) {
    return `${prefix}I can't prepare a hire for that request. ${plainBlockedReason(args.view.phaseReason)} You can still browse agents on Discover Agents.`;
  }

  if (args.llm?.plan?.rationale?.includes("not in the catalog")) {
    return `${prefix}I couldn't find that agent or service in the registry, and I won't invent one. Try a service such as wallet facts or JSON validation.`;
  }

  const prepared =
    args.view.draftHire?.ok === true ||
    args.view.phase === "HIRE_DRAFTED" ||
    args.view.phase === "FRESH_QUOTE_REQUIRED" ||
    args.view.phase === "AWAITING_HUMAN_APPROVAL" ||
    args.view.phase === "OPERATOR_HANDOFF_READY" ||
    args.view.pathKind === "pga-draft" ||
    args.view.pathKind === "agent402-draft" ||
    args.view.pathKind === "jambo-fresh-hire-prep";

  if (args.view.pathKind === "jambo-fresh-hire-prep") {
    return `${prefix}${agent} cannot currently be hired through AgentHire. It remains listed on Discover Agents for reference.`;
  }

  if (prepared) {
    const availability = paymentAvailabilityForPathKind(args.view.pathKind);
    if (availability.state === "unavailable") {
      return [
        `${prefix}${agent} · ${service}: ${availability.limitation}`,
        "I can prepare the task details, but you will not be able to pay for it right now, and I will not offer another paid service as a substitute.",
      ].join(" ");
    }
    return [
      `${prefix}I've prepared a hire proposal for ${agent} · ${service}.`,
      "Nothing has been paid yet — review the details and the payment terms below, then approve the payment yourself if you want to continue. Saying “go ahead” here does not authorize a payment.",
    ].join(" ");
  }

  return `${prefix}${args.view.phaseReason || args.llm?.plan?.rationale || "Here is the current hiring status."}`;
}

const AUTONOMOUS_REQUEST =
  /\b(autonomous\w*|automatic(?:ally)?|auto[- ]?pay|on my behalf|without (?:asking|approval))\b/i;

/**
 * Leads with the real execution state of the matched service so the user
 * learns about a blocked payment path before supplying task inputs.
 */
function presentAssistantMessage(
  args: Parameters<typeof presentAssistantMessageCore>[0],
): string {
  const core = presentAssistantMessageCore(args);
  const view = args.view;
  if (!view) return core;
  const provider = view.coordinator?.relevantProviders?.[0];
  const key = provider?.identityKey ?? view.selectedProviderKey ?? null;
  if (!key) return core;
  const agent = provider?.displayName ?? "This agent";
  const notes: string[] = [];
  if (
    view.pathKind === "jambo-fresh-hire-prep" ||
    view.pathKind === "jambo-historical-inspect"
  ) {
    return core;
  }
  const availability = paymentAvailabilityForIdentity(key);
  const alreadyStated =
    core.includes(availability.limitation ?? "\u0000") ||
    core.includes("cannot currently be hired");
  if (availability.state === "unavailable" && !alreadyStated) {
    notes.push(`${agent}: ${availability.limitation}`);
    if (view.phase === "INPUT_REQUIRED" || view.pathKind === "incomplete") {
      notes.push(
        "You can still prepare the task details, but you will not be able to pay for it right now.",
      );
    }
  }
  if (
    args.latestUserText &&
    AUTONOMOUS_REQUEST.test(args.latestUserText) &&
    !availability.autonomousPayment
  ) {
    notes.push("This service does not support autonomous payments.");
  }
  if (notes.length === 0) return core;
  return `${notes.join(" ")} ${core}`;
}

function resolveMode(args: {
  readonly requested: ConversationalAssistantMode;
  readonly config: AgentHireLlmConfig;
  readonly allowLiveOpenAi: boolean;
}): {
  readonly modeUsed: ConversationalTurnResult["modeUsed"];
  readonly rejectedLiveRequest: boolean;
  readonly allowLive: boolean;
  readonly note: string | null;
} {
  if (args.requested === "deterministic") {
    return {
      modeUsed: "deterministic",
      rejectedLiveRequest: false,
      allowLive: false,
      note: null,
    };
  }
  if (args.requested === "live-openai") {
    const authorized =
      args.allowLiveOpenAi &&
      isD152LiveAuthorized() &&
      args.config.mode === "openai" &&
      args.config.apiKeyConfigured;
    if (!authorized) {
      return {
        modeUsed: "mocked",
        rejectedLiveRequest: true,
        allowLive: false,
        note: `Live OpenAI refused — requires server ${AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV}=YES, AGENTHIRE_LLM_MODE=openai, and OPENAI_API_KEY. Falling back to MOCKED_LLM.`,
      };
    }
    return {
      modeUsed: "live-openai",
      rejectedLiveRequest: false,
      allowLive: true,
      note: null,
    };
  }
  return {
    modeUsed: "mocked",
    rejectedLiveRequest: false,
    allowLive: false,
    note: null,
  };
}

/**
 * Run one multi-turn conversational hire step with server session memory.
 */
export async function runConversationalTurn(
  request: ConversationalTurnRequest,
  options: RunConversationalTurnOptions = {},
): Promise<ConversationalTurnResult> {
  const repoRoot = options.repoRoot ?? process.cwd();
  const store = options.store ?? getDefaultConversationSessionStore();
  const config = options.config ?? loadLlmConfig();
  const limitations = describeConversationSessionLimitations();
  const requested = request.requestedMode ?? "mocked";

  let session: ConversationSessionState | null = null;
  let sessionExpired = false;

  if (request.sessionId) {
    if (request.ownerToken) {
      session = store.getAuthorized(request.sessionId, request.ownerToken);
    } else {
      // Without owner token, never accept a client session id.
      session = null;
    }
    if (!session) {
      const existing = store.get(request.sessionId);
      sessionExpired = existing === null && Boolean(request.sessionId);
    }
  }

  let sessionCreatedThisTurn = false;
  if (!session) {
    session = store.create({
      ownerToken: request.ownerToken ?? undefined,
      transportLabel: requested === "live-openai" ? "openai" : "mocked",
    });
    sessionCreatedThisTurn = true;
  }

  if (request.newTask) {
    store.resetForNewTask(session);
    store.appendMessage(
      session,
      "assistant",
      "Starting a new task in this conversation. Previous prepared hire was cleared and will not be reused.",
    );
  }

  if (!store.tryBeginTurn(session)) {
    return {
      ok: false,
      error: "concurrent_turn_in_flight",
      sessionId: session.sessionId,
      ownerToken: session.ownerToken,
      modeUsed: "mocked",
      transportLabel: "MOCKED_LLM_TRANSPORT",
      openAiApiCalled: false,
      liveModeAuthorized: isD152LiveAuthorized(),
      model: null,
      assistantMessage:
        "Please wait — a previous reply is still in progress for this conversation.",
      missingInputs: session.missingInputs,
      preparedHire: session.preparedHire,
      view: null,
      llm: null,
      rejectedLiveRequest: false,
      concurrentBlocked: true,
      sessionExpired,
      notes: ["concurrent_request_protection"],
      sessionLimitations: limitations,
      diagnostics: {
        sessionModelRequests: session.sessionModelRequests,
        sessionToolCalls: session.sessionToolCalls,
        sessionDraftHires: session.sessionDraftHires,
        configuredModel: config.model,
        apiKeyConfigured: config.apiKeyConfigured,
        liveGateOpen: false,
        optionBActive: false,
        paymentReady: false,
      },
    };
  }

  try {
    const modeResolution = resolveMode({
      requested,
      config,
      allowLiveOpenAi: options.allowLiveOpenAi === true,
    });

    const text = request.text.trim().slice(0, 4_000);
    if (!text) {
      return {
        ok: false,
        error: "empty_text",
        sessionId: session.sessionId,
        ownerToken: session.ownerToken,
        modeUsed: modeResolution.modeUsed,
        transportLabel: "none",
        openAiApiCalled: false,
        liveModeAuthorized: isD152LiveAuthorized(),
        model: null,
        assistantMessage: "Please describe what you would like to hire an agent for.",
        missingInputs: session.missingInputs,
        preparedHire: session.preparedHire,
        view: null,
        llm: null,
        rejectedLiveRequest: modeResolution.rejectedLiveRequest,
        concurrentBlocked: false,
        sessionExpired,
        notes: modeResolution.note ? [modeResolution.note] : [],
        sessionLimitations: limitations,
        diagnostics: {
          sessionModelRequests: session.sessionModelRequests,
          sessionToolCalls: session.sessionToolCalls,
          sessionDraftHires: session.sessionDraftHires,
          configuredModel: config.model,
          apiKeyConfigured: config.apiKeyConfigured,
          liveGateOpen: false,
          optionBActive: false,
          paymentReady: false,
        },
      };
    }

    store.appendMessage(session, "user", text);
    if (!session.objective) {
      session.objective = text;
    }

    const knownInputs = mergeKnownInputs(
      session,
      request.structuredInputs,
      text,
    );
    session.knownInputs = knownInputs;

    const contextText = withConfirmedNetwork(
      buildContextAwareText(session, text),
      request.preferredNetwork,
    );
    const taskFp = fingerprintTask({
      text: session.objective ?? text,
      structuredInputs: knownInputs,
      selectedProviderKey: session.selectedProviderKey,
      capabilityId: session.selectedCapabilityId,
    });

    // Stale prepared hire must not apply to a different task fingerprint.
    if (
      session.preparedHire &&
      session.preparedHire.taskFingerprint !== taskFp
    ) {
      store.clearPreparedHire(session);
    }

    let llm: LlmCoordinatorResult | null = null;
    let transportLabel = "DETERMINISTIC";
    let openAiApiCalled = false;

    if (modeResolution.modeUsed === "deterministic") {
      llm = await runLlmCoordinator(
        { text: contextText, structuredInputs: knownInputs },
        {
          repoRoot,
          config: { ...config, mode: "deterministic" },
          allowLiveOpenAi: false,
          bounds: options.bounds,
          requiredNetwork: request.preferredNetwork ?? null,
        },
      );
      transportLabel = "DETERMINISTIC_COORDINATOR";
    } else if (modeResolution.modeUsed === "live-openai") {
      // Stage B: live inference requires an active smoke budget controller.
      let smoke: SmokeBudgetController | undefined = options.smokeBudget;
      if (!smoke) {
        const resolved = resolveSmokeBudgetFromEnv();
        if (!resolved.active) {
          throw new Error(
            "Safety refusal: live OpenAI requires AGENTHIRE_D152D_SMOKE_RUN_ID smoke budget",
          );
        }
        if ("error" in resolved) {
          throw new Error(
            `Safety refusal: smoke budget unavailable (${resolved.error}): ${resolved.message}`,
          );
        }
        smoke = resolved.controller;
      }
      const began = smoke.beginUserTurn({
        conversationId: session.sessionId,
        isNewConversation: sessionCreatedThisTurn || Boolean(request.newTask),
      });
      if (!began.ok) {
        throw new Error(`Safety refusal: smoke budget refused (${began.code})`);
      }
      try {
        llm = await runLlmCoordinator(
          { text: contextText, structuredInputs: knownInputs },
          {
            repoRoot,
            config,
            transport: options.transport,
            allowLiveOpenAi: true,
            bounds: options.bounds,
            smokeBudget: smoke,
            requiredNetwork: request.preferredNetwork ?? null,
          },
        );
      } finally {
        smoke.endUserTurn();
      }
      transportLabel = "LIVE_OPENAI_RESPONSES";
      openAiApiCalled = llm.safety.openAiApiCalled;
      if (!openAiApiCalled) {
        throw new Error(
          "Safety refusal: live OpenAI path produced no provider call (refusing mocked fallback as live evidence)",
        );
      }
      if (config.model !== "gpt-5.4-mini" && !config.model.startsWith("gpt-5.4-mini")) {
        throw new Error(
          `Safety refusal: unexpected live model ${config.model}; required gpt-5.4-mini`,
        );
      }
    } else {
      const transport =
        options.transport ??
        createCapabilityAwareMockTransport({
          text: contextText,
          structuredInputs: knownInputs,
        });
      llm = await runLlmCoordinator(
        { text: contextText, structuredInputs: knownInputs },
        {
          repoRoot,
          config: { ...config, mode: "openai" },
          transport,
          allowLiveOpenAi: false,
          bounds: options.bounds,
          requiredNetwork: request.preferredNetwork ?? null,
        },
      );
      transportLabel = "MOCKED_LLM_TRANSPORT";
      openAiApiCalled = false;
      if (llm.safety.openAiApiCalled) {
        throw new Error("Safety refusal: mocked path called OpenAI");
      }
    }

    session.sessionModelRequests += llm.bounds.modelRequests;
    session.sessionToolCalls += llm.bounds.toolCalls;
    session.sessionDraftHires += llm.bounds.draftHires;
    session.sessionEstimatedCostUsd += llm.bounds.estimatedCostUsd;
    session.transportLabel =
      modeResolution.modeUsed === "live-openai"
        ? "openai"
        : modeResolution.modeUsed === "deterministic"
          ? "deterministic"
          : "mocked";

    if (llm.plan?.selectedProviderKey) {
      session.selectedProviderKey = llm.plan.selectedProviderKey;
    }
    if (llm.plan?.capabilityId) {
      session.selectedCapabilityId = llm.plan.capabilityId;
    }
    if (llm.plan?.missingInputs) {
      session.missingInputs = [...llm.plan.missingInputs];
    }

    const view = startApplicationHire(
      {
        text: contextText,
        structuredInputs: knownInputs,
        maxBudgetAtomic: request.maxBudgetAtomic,
        preferredNetwork: request.preferredNetwork,
        requestJamboFreshHirePrep:
          llm.plan?.intentKind === "protocol-demo" &&
          llm.plan.selectedProviderKey === "eip155:84532/jambo/368",
        injectedLlmResult: llm,
      },
      {
        repoRoot,
        includeFixtureQuoteHandoff: llm.plan?.intentKind === "protocol-demo",
      },
    );

    const fromCoordinator = view.coordinator?.missingRequiredInputs ?? [];
    const fromPlan = llm.plan?.missingInputs ?? [];
    // Prefer non-empty sources — empty coordinator arrays must not erase plan asks.
    const missing =
      fromCoordinator.length > 0
        ? fromCoordinator
        : fromPlan.length > 0
          ? fromPlan
          : session.missingInputs.filter((key) => !(key in knownInputs));
    session.missingInputs = [...missing];

    const provider = view.coordinator?.relevantProviders?.[0];
    if (provider) {
      session.selectedAgentLabel = provider.displayName;
      session.selectedServiceLabel =
        provider.selectedOperation?.label ?? session.selectedServiceLabel;
    }

    let preparedHire: PreparedHireSessionRef | null = session.preparedHire;
    const draftOk = view.draftHire?.ok === true;
    const ready =
      draftOk ||
      view.phase === "HIRE_DRAFTED" ||
      view.phase === "FRESH_QUOTE_REQUIRED" ||
      view.phase === "AWAITING_HUMAN_APPROVAL" ||
      view.phase === "OPERATOR_HANDOFF_READY" ||
      view.pathKind === "pga-draft" ||
      view.pathKind === "agent402-draft" ||
      view.pathKind === "jambo-fresh-hire-prep";

    if (ready) {
      preparedHire = {
        hireJobId:
          view.draftHire && view.draftHire.ok
            ? view.draftHire.hireJob.hireJobId
            : null,
        applicationHireId: view.applicationHireId,
        selectedProviderKey:
          view.selectedProviderKey ?? session.selectedProviderKey,
        capabilityId:
          view.detectedCapabilityId ?? session.selectedCapabilityId,
        taskFingerprint: taskFp,
        preparedAt: new Date().toISOString(),
        paymentReady: false,
        signingPerformed: false,
      };
      session.preparedHire = preparedHire;
      session.lastTaskFingerprint = taskFp;
    }

    const inputIssues = collectInputIssues({
      text: contextText,
      structuredInputs: knownInputs,
      view,
    });

    // Invalid inputs must never leave an eligible prepared hire on the session.
    if (
      inputIssues.length > 0 ||
      view.phase === "INPUT_REQUIRED" ||
      view.pathKind === "incomplete" ||
      !ready
    ) {
      if (!ready) {
        store.clearPreparedHire(session);
        preparedHire = null;
      }
    }

    const assistantMessage = presentAssistantMessage({
      view,
      llm,
      modeUsed: modeResolution.modeUsed,
      missingInputs: missing,
      inputIssues,
      latestUserText: text,
    });
    store.appendMessage(session, "assistant", assistantMessage);

    const notes = [
      `modeUsed=${modeResolution.modeUsed}`,
      `transport=${transportLabel}`,
      `openAiApiCalled=${openAiApiCalled}`,
      "paymentReady=false",
      "signingPerformed=false",
      "liveGateOpen=false",
      "Chat affirmation is not financial authorization",
      ...limitations,
    ];
    if (modeResolution.note) notes.unshift(modeResolution.note);
    if (!config.apiKeyConfigured && requested === "live-openai") {
      notes.push(
        "OPENAI_API_KEY missing — live mode unavailable; mocked assistant remains useful offline",
      );
    }

    return {
      ok: true,
      sessionId: session.sessionId,
      ownerToken: session.ownerToken,
      modeUsed: modeResolution.modeUsed,
      transportLabel,
      openAiApiCalled,
      liveModeAuthorized: isD152LiveAuthorized(),
      model: llm.model,
      assistantMessage,
      missingInputs: missing,
      preparedHire,
      view: serializeApplicationHireView(view) as ApplicationHireView,
      llm,
      rejectedLiveRequest: modeResolution.rejectedLiveRequest,
      concurrentBlocked: false,
      sessionExpired,
      notes,
      sessionLimitations: limitations,
      diagnostics: {
        sessionModelRequests: session.sessionModelRequests,
        sessionToolCalls: session.sessionToolCalls,
        sessionDraftHires: session.sessionDraftHires,
        configuredModel: config.model,
        apiKeyConfigured: config.apiKeyConfigured,
        liveGateOpen: false,
        optionBActive: false,
        paymentReady: false,
      },
    };
  } finally {
    store.endTurn(session);
  }
}
