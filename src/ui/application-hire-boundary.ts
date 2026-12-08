/**
 * D10.4 / D15.2 — Untrusted client → server boundary for ApplicationHire.
 *
 * Allowlists only task fields. Rejects client-injected coordinator results,
 * paymentReady, approvals, trust objects, and live OpenAI flags.
 * Conversation session ids are opaque handles; owner tokens are server-issued.
 *
 * OFFLINE_ONLY default / NO_LLM_API_CALL from browser / NO_PAYMENT
 */

export const APPLICATION_HIRE_UI_MODE =
  "FRONTEND_INTEGRATION / OFFLINE_ONLY / LOCAL_BROWSER_VALIDATION / NO_LLM_API_CALL / NO_PROVIDER_IO / NO_RPC / NO_SIGNING / NO_PAYMENT" as const;

export type ApplicationHireUiMode =
  | "deterministic"
  | "scripted"
  | "mocked";

export type ScriptedDemoScenario =
  | "wallet-facts"
  | "json-validation"
  | "protocol-demo"
  | "jambo-historical";

/** Allowlisted client payload — everything else is dropped. */
export type ClientApplicationHirePayload = {
  readonly text?: unknown;
  readonly structuredInputsJson?: unknown;
  readonly maxBudgetAtomic?: unknown;
  readonly preferredNetwork?: unknown;
  readonly mode?: unknown;
  readonly scriptedScenario?: unknown;
  /** Opaque server session id from a prior conversational turn. */
  readonly conversationSessionId?: unknown;
  /** Server-issued owner token; required to resume a session. */
  readonly conversationOwnerToken?: unknown;
  /** When true, clear prepared-hire/objective within the session. */
  readonly newTask?: unknown;
  /**
   * Client may *request* live-openai, but the server never honors it from
   * browser flags alone — live requires server env opt-in.
   */
  readonly requestedAssistantMode?: unknown;
  /** Rejected if present — documented for tests. */
  readonly injectedCoordinator?: unknown;
  readonly injectedLlmResult?: unknown;
  readonly injectedDraftHire?: unknown;
  readonly paymentReady?: unknown;
  readonly activeApprovalCreated?: unknown;
  readonly liveGateOpen?: unknown;
  readonly optionBActive?: unknown;
  readonly enableLiveModel?: unknown;
  readonly allowLiveOpenAi?: unknown;
  readonly openAiApiKey?: unknown;
  readonly coordinator?: unknown;
  readonly trust?: unknown;
  readonly approvals?: unknown;
  /** Rejected — client cannot inject conversation history as authority. */
  readonly injectedConversationHistory?: unknown;
  readonly conversationHistory?: unknown;
};

export type SanitizedApplicationHireInput = {
  readonly text: string;
  readonly structuredInputs: Record<string, unknown> | undefined;
  readonly maxBudgetAtomic: string | undefined;
  readonly preferredNetwork: string | undefined;
  readonly mode: ApplicationHireUiMode;
  readonly scriptedScenario: ScriptedDemoScenario | undefined;
  readonly conversationSessionId: string | undefined;
  readonly conversationOwnerToken: string | undefined;
  readonly newTask: boolean;
  readonly requestedAssistantMode: "mocked" | "live-openai" | "deterministic";
  readonly rejectedClientFields: readonly string[];
};

const REJECT_IF_PRESENT = [
  "injectedCoordinator",
  "injectedLlmResult",
  "injectedDraftHire",
  "paymentReady",
  "activeApprovalCreated",
  "liveGateOpen",
  "optionBActive",
  "enableLiveModel",
  "allowLiveOpenAi",
  "openAiApiKey",
  "coordinator",
  "trust",
  "approvals",
  "injectedConversationHistory",
  "conversationHistory",
] as const;

const SCRIPTED_SCENARIOS: readonly ScriptedDemoScenario[] = [
  "wallet-facts",
  "json-validation",
  "protocol-demo",
  "jambo-historical",
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStructuredInputsJson(
  raw: unknown,
): Record<string, unknown> | undefined {
  if (raw == null || raw === "") return undefined;
  if (typeof raw !== "string") return undefined;
  if (raw.length > 16_000) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return undefined;
    // Strip nested injection attempts
    const {
      paymentReady: _p,
      activeApprovalCreated: _a,
      liveGateOpen: _l,
      optionBActive: _o,
      injectedCoordinator: _ic,
      injectedLlmResult: _il,
      ...safe
    } = parsed;
    void _p;
    void _a;
    void _l;
    void _o;
    void _ic;
    void _il;
    return safe;
  } catch {
    return undefined;
  }
}

/**
 * Sanitize untrusted client payload. Never forwards trust/payment/coordinator
 * injection fields into startApplicationHire.
 */
export function sanitizeClientApplicationHirePayload(
  payload: ClientApplicationHirePayload,
): SanitizedApplicationHireInput {
  const rejected: string[] = [];
  for (const key of REJECT_IF_PRESENT) {
    if (payload[key] !== undefined) {
      rejected.push(key);
    }
  }

  const text =
    typeof payload.text === "string" ? payload.text.trim().slice(0, 4_000) : "";

  const maxBudgetAtomic =
    typeof payload.maxBudgetAtomic === "string" &&
    /^\d{1,78}$/.test(payload.maxBudgetAtomic.trim())
      ? payload.maxBudgetAtomic.trim()
      : undefined;

  const preferredNetwork =
    typeof payload.preferredNetwork === "string" &&
    payload.preferredNetwork.trim().length > 0 &&
    payload.preferredNetwork.trim().length <= 64
      ? payload.preferredNetwork.trim()
      : undefined;

  const mode: ApplicationHireUiMode =
    payload.mode === "scripted"
      ? "scripted"
      : payload.mode === "mocked"
        ? "mocked"
        : "deterministic";

  const scriptedScenario =
    typeof payload.scriptedScenario === "string" &&
    SCRIPTED_SCENARIOS.includes(payload.scriptedScenario as ScriptedDemoScenario)
      ? (payload.scriptedScenario as ScriptedDemoScenario)
      : mode === "scripted"
        ? "protocol-demo"
        : undefined;

  const conversationSessionId =
    typeof payload.conversationSessionId === "string" &&
    /^cs_[a-f0-9]{16,64}$/i.test(payload.conversationSessionId.trim())
      ? payload.conversationSessionId.trim()
      : undefined;

  const conversationOwnerToken =
    typeof payload.conversationOwnerToken === "string" &&
    /^own_[a-f0-9]{16,64}$/i.test(payload.conversationOwnerToken.trim())
      ? payload.conversationOwnerToken.trim()
      : undefined;

  const newTask = payload.newTask === true;

  // Client request is advisory only — server env decides live eligibility.
  const requestedAssistantMode =
    payload.requestedAssistantMode === "live-openai"
      ? ("live-openai" as const)
      : payload.requestedAssistantMode === "deterministic"
        ? ("deterministic" as const)
        : mode === "mocked"
          ? ("mocked" as const)
          : mode === "deterministic"
            ? ("deterministic" as const)
            : ("mocked" as const);

  return {
    text,
    structuredInputs: parseStructuredInputsJson(payload.structuredInputsJson),
    maxBudgetAtomic,
    preferredNetwork,
    mode,
    scriptedScenario,
    conversationSessionId,
    conversationOwnerToken,
    newTask,
    requestedAssistantMode,
    rejectedClientFields: rejected,
  };
}

export function defaultDemoPromptForScenario(
  scenario: ScriptedDemoScenario,
): { text: string; structuredInputs?: Record<string, unknown> } {
  switch (scenario) {
    case "wallet-facts":
      return {
        text: "Get wallet facts for 0x5932e2003d309d478Bc80F301faCc84e2BB2c605",
        structuredInputs: {
          address: "0x5932e2003d309d478Bc80F301faCc84e2BB2c605",
        },
      };
    case "json-validation":
      return {
        text: "Validate this JSON against my schema",
        structuredInputs: {
          data: { hello: "world" },
          schema: {
            type: "object",
            properties: { hello: { type: "string" } },
            required: ["hello"],
          },
        },
      };
    case "protocol-demo":
      return {
        text: "Prepare Jambo protocol-demo fresh hire request",
      };
    case "jambo-historical":
      return {
        text: "Inspect historical verified Jambo hire",
      };
  }
}
