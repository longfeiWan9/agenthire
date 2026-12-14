/**
 * D10.4 / D15.2 — Server actions for unified application hiring.
 *
 * Calls startApplicationHire / runConversationalTurn.
 * Scripted mode uses offline scripted LLM transport (zero OpenAI).
 * Mocked mode uses capability-aware mocked LLM + bounded session store.
 * Live OpenAI requires server-side D15.2 auth — never from browser flags.
 * Client cannot inject trust/payment/coordinator.
 *
 * OFFLINE_ONLY default / NO_PROVIDER_IO / NO_SIGNING / NO_PAYMENT
 */

"use server";

import {
  serializeApplicationHireView,
  startApplicationHire,
} from "../hiring/application-hiring-service.ts";
import type { ApplicationHireView } from "../hiring/application-hire-types.ts";
import {
  createOfflineDemoTransport,
  DEFAULT_AGENTHIRE_OPENAI_MODEL,
  isD152LiveAuthorized,
  loadLlmConfig,
  runConversationalTurn,
  runLlmCoordinator,
} from "../hiring/llm/index.ts";
import {
  APPLICATION_HIRE_UI_MODE,
  defaultDemoPromptForScenario,
  sanitizeClientApplicationHirePayload,
  type ClientApplicationHirePayload,
  type ScriptedDemoScenario,
} from "./application-hire-boundary.ts";

export type ApplicationHireActionResult = {
  readonly ok: true;
  readonly mode: typeof APPLICATION_HIRE_UI_MODE;
  readonly routingLabel: string;
  readonly rejectedClientFields: readonly string[];
  readonly openAiApiCalled: boolean;
  /** JSON round-tripped ApplicationHireView for client consumption. */
  readonly view: ApplicationHireView;
  readonly notes: readonly string[];
  readonly conversationSessionId?: string;
  readonly conversationOwnerToken?: string;
  readonly assistantMessage?: string;
  readonly missingInputs?: readonly string[];
  readonly transportLabel?: string;
  readonly assistantModeUsed?: string;
  readonly configuredModel?: string;
  readonly apiKeyConfigured?: boolean;
  readonly liveModeAuthorized?: boolean;
  readonly rejectedLiveRequest?: boolean;
} | {
  readonly ok: false;
  readonly mode: typeof APPLICATION_HIRE_UI_MODE;
  readonly error: string;
  readonly rejectedClientFields: readonly string[];
  readonly openAiApiCalled: false;
  readonly conversationSessionId?: string;
  readonly conversationOwnerToken?: string;
  readonly assistantMessage?: string;
  readonly configuredModel?: string;
  readonly apiKeyConfigured?: boolean;
  readonly liveModeAuthorized?: boolean;
};

function scriptedTransportScenario(
  scenario: ScriptedDemoScenario,
): Parameters<typeof createOfflineDemoTransport>[0] {
  switch (scenario) {
    case "wallet-facts":
      return "wallet-facts";
    case "json-validation":
      return "json-validation";
    case "protocol-demo":
      return "protocol-demo";
    case "jambo-historical":
      return "jambo";
  }
}

function routingLabel(
  mode: "deterministic" | "scripted" | "mocked",
  scenario: ScriptedDemoScenario | undefined,
  view: ApplicationHireView,
  extras?: { readonly transportLabel?: string; readonly assistantMode?: string },
): string {
  if (mode === "scripted") {
    return `SCRIPTED_OFFLINE_TRANSPORT / scenario=${scenario ?? "protocol-demo"} / llm.routingKind=${view.llmCoordinator?.routingKind ?? "none"} / transportKind=${view.llmCoordinator?.transportKind ?? "none"}`;
  }
  if (mode === "mocked") {
    return `MOCKED_LLM_CONVERSATIONAL / modeUsed=${extras?.assistantMode ?? "mocked"} / transport=${extras?.transportLabel ?? "MOCKED_LLM_TRANSPORT"} / llm.routingKind=${view.llmCoordinator?.routingKind ?? "none"} / openAiApiCalled=false`;
  }
  return `DETERMINISTIC_COORDINATOR / routingKind=deterministic / openAiApiCalled=false`;
}

/**
 * Server-owned application hire entry.
 * Never enables live OpenAI from client flags.
 * Never trusts client payment/approval flags.
 */
export async function actionStartApplicationHire(
  payload: ClientApplicationHirePayload,
): Promise<ApplicationHireActionResult> {
  const sanitized = sanitizeClientApplicationHirePayload(payload);
  const rejected = sanitized.rejectedClientFields;
  const config = loadLlmConfig();

  if (!sanitized.text) {
    return {
      ok: false,
      mode: APPLICATION_HIRE_UI_MODE,
      error: "Task text is required",
      rejectedClientFields: rejected,
      openAiApiCalled: false,
      configuredModel: config.model,
      apiKeyConfigured: config.apiKeyConfigured,
      liveModeAuthorized: isD152LiveAuthorized(),
    };
  }

  const repoRoot = process.cwd();

  try {
    // D15.2 mocked conversational assistant path
    if (sanitized.mode === "mocked") {
      // A live-model request must never silently degrade to the offline
      // assistant: refuse visibly instead of answering with simulated text.
      if (
        sanitized.requestedAssistantMode === "live-openai" &&
        !(
          isD152LiveAuthorized() &&
          config.mode === "openai" &&
          config.apiKeyConfigured
        )
      ) {
        return {
          ok: false,
          mode: APPLICATION_HIRE_UI_MODE,
          error: "assistant_unavailable: live model not authorized on this server",
          rejectedClientFields: rejected,
          openAiApiCalled: false,
          configuredModel: config.model,
          apiKeyConfigured: config.apiKeyConfigured,
          liveModeAuthorized: isD152LiveAuthorized(),
        };
      }
      const turn = await runConversationalTurn(
        {
          text: sanitized.text,
          structuredInputs: sanitized.structuredInputs,
          sessionId: sanitized.conversationSessionId,
          ownerToken: sanitized.conversationOwnerToken,
          newTask: sanitized.newTask,
          maxBudgetAtomic: sanitized.maxBudgetAtomic,
          preferredNetwork: sanitized.preferredNetwork,
          requestedMode: sanitized.requestedAssistantMode,
        },
        {
          repoRoot,
          // Live OpenAI only when server D15.2 auth + openai mode are set AND
          // the client explicitly requested live-openai. Browser flags alone
          // never open payment gates; this authorizes inference only.
          allowLiveOpenAi:
            isD152LiveAuthorized() &&
            config.mode === "openai" &&
            sanitized.requestedAssistantMode === "live-openai",
        },
      );

      if (
        sanitized.requestedAssistantMode === "live-openai" &&
        turn.modeUsed !== "live-openai"
      ) {
        return {
          ok: false,
          mode: APPLICATION_HIRE_UI_MODE,
          error: "assistant_unavailable: live model request was not served live",
          rejectedClientFields: rejected,
          openAiApiCalled: false,
          conversationSessionId: turn.sessionId,
          conversationOwnerToken: turn.ownerToken,
          configuredModel: config.model,
          apiKeyConfigured: config.apiKeyConfigured,
          liveModeAuthorized: isD152LiveAuthorized(),
        };
      }

      if (!turn.ok || !turn.view) {
        return {
          ok: false,
          mode: APPLICATION_HIRE_UI_MODE,
          error: turn.error ?? "conversational_turn_failed",
          rejectedClientFields: rejected,
          openAiApiCalled: false,
          conversationSessionId: turn.sessionId,
          conversationOwnerToken: turn.ownerToken,
          assistantMessage: turn.assistantMessage,
          configuredModel: turn.diagnostics.configuredModel,
          apiKeyConfigured: turn.diagnostics.apiKeyConfigured,
          liveModeAuthorized: turn.liveModeAuthorized,
        };
      }

      // Authorized live-openai may call OpenAI. Any other path that hits the
      // provider is a safety refusal (never disguise mocked as live, and never
      // accept unexpected live I/O on a non-live request).
      const authorizedLive =
        turn.modeUsed === "live-openai" &&
        sanitized.requestedAssistantMode === "live-openai" &&
        isD152LiveAuthorized() &&
        config.mode === "openai";
      if (turn.openAiApiCalled && !authorizedLive) {
        return {
          ok: false,
          mode: APPLICATION_HIRE_UI_MODE,
          error: "Safety refusal: unexpected OpenAI call on mocked conversational path",
          rejectedClientFields: rejected,
          openAiApiCalled: false,
          conversationSessionId: turn.sessionId,
          conversationOwnerToken: turn.ownerToken,
          configuredModel: config.model,
          apiKeyConfigured: config.apiKeyConfigured,
          liveModeAuthorized: isD152LiveAuthorized(),
        };
      }
      if (authorizedLive && !turn.openAiApiCalled) {
        return {
          ok: false,
          mode: APPLICATION_HIRE_UI_MODE,
          error:
            "Safety refusal: live OpenAI path produced no provider call (refusing mocked fallback as live evidence)",
          rejectedClientFields: rejected,
          openAiApiCalled: false,
          conversationSessionId: turn.sessionId,
          conversationOwnerToken: turn.ownerToken,
          configuredModel: config.model,
          apiKeyConfigured: config.apiKeyConfigured,
          liveModeAuthorized: isD152LiveAuthorized(),
        };
      }

      const liveNotes = authorizedLive
        ? [
            "LIVE_OPENAI_RESPONSES — real model inference (not payment authorization)",
            "LLM authorization ≠ payment authorization; gates remain closed",
          ]
        : ["MOCKED_LLM — not a real OpenAI inference"];

      const notes = [
        APPLICATION_HIRE_UI_MODE,
        routingLabel("mocked", undefined, turn.view, {
          transportLabel: turn.transportLabel,
          assistantMode: turn.modeUsed,
        }),
        `pathKind=${turn.view.pathKind}`,
        `phase=${turn.view.phase}`,
        `configuredModel=${turn.diagnostics.configuredModel}`,
        `defaultModel=${DEFAULT_AGENTHIRE_OPENAI_MODEL}`,
        ...liveNotes,
        "Prepared hire ≠ paid; quote ≠ authorization; chat ≠ financial auth",
        "Client trust/payment/coordinator injection fields discarded when present",
        ...turn.notes,
      ];
      if (rejected.length > 0) {
        notes.push(`rejectedClientFields=${rejected.join(",")}`);
      }

      return {
        ok: true,
        mode: APPLICATION_HIRE_UI_MODE,
        routingLabel: routingLabel("mocked", undefined, turn.view, {
          transportLabel: turn.transportLabel,
          assistantMode: turn.modeUsed,
        }),
        rejectedClientFields: rejected,
        openAiApiCalled: turn.openAiApiCalled,
        view: turn.view,
        notes,
        conversationSessionId: turn.sessionId,
        conversationOwnerToken: turn.ownerToken,
        assistantMessage: turn.assistantMessage,
        missingInputs: turn.missingInputs,
        transportLabel: turn.transportLabel,
        assistantModeUsed: turn.modeUsed,
        configuredModel: turn.diagnostics.configuredModel,
        apiKeyConfigured: turn.diagnostics.apiKeyConfigured,
        liveModeAuthorized: turn.liveModeAuthorized,
        rejectedLiveRequest: turn.rejectedLiveRequest,
      };
    }

    let view: ApplicationHireView;

    if (sanitized.mode === "scripted") {
      const scenario = sanitized.scriptedScenario ?? "protocol-demo";
      // If client sent empty structured inputs, fill demo defaults for scripted demos.
      const defaults = defaultDemoPromptForScenario(scenario);
      const text = sanitized.text || defaults.text;
      const structuredInputs =
        sanitized.structuredInputs ?? defaults.structuredInputs;

      const llm = await runLlmCoordinator(
        {
          text,
          structuredInputs,
        },
        {
          repoRoot,
          transport: createOfflineDemoTransport(
            scriptedTransportScenario(scenario),
          ),
          allowLiveOpenAi: false,
        },
      );

      if (llm.safety.openAiApiCalled) {
        return {
          ok: false,
          mode: APPLICATION_HIRE_UI_MODE,
          error: "Safety refusal: unexpected OpenAI call flag on scripted path",
          rejectedClientFields: rejected,
          openAiApiCalled: false,
          configuredModel: config.model,
          apiKeyConfigured: config.apiKeyConfigured,
          liveModeAuthorized: isD152LiveAuthorized(),
        };
      }

      view = startApplicationHire(
        {
          text,
          structuredInputs,
          maxBudgetAtomic: sanitized.maxBudgetAtomic,
          preferredNetwork: sanitized.preferredNetwork,
          requestJamboFreshHirePrep: scenario === "protocol-demo",
          injectedLlmResult: llm,
        },
        {
          repoRoot,
          includeFixtureQuoteHandoff: scenario === "protocol-demo",
        },
      );
    } else {
      view = startApplicationHire(
        {
          text: sanitized.text,
          structuredInputs: sanitized.structuredInputs,
          maxBudgetAtomic: sanitized.maxBudgetAtomic,
          preferredNetwork: sanitized.preferredNetwork,
        },
        { repoRoot },
      );
    }

    const notes = [
      APPLICATION_HIRE_UI_MODE,
      routingLabel(sanitized.mode, sanitized.scriptedScenario, view),
      `pathKind=${view.pathKind}`,
      `phase=${view.phase}`,
      `configuredModel=${config.model}`,
      "Client trust/payment/coordinator injection fields discarded when present",
      "Historical inspection ≠ new hire; handoff ≠ authorization",
      "Approval/execution not live-capable in this UI",
    ];
    if (rejected.length > 0) {
      notes.push(`rejectedClientFields=${rejected.join(",")}`);
    }

    return {
      ok: true,
      mode: APPLICATION_HIRE_UI_MODE,
      routingLabel: routingLabel(
        sanitized.mode,
        sanitized.scriptedScenario,
        view,
      ),
      rejectedClientFields: rejected,
      openAiApiCalled: false,
      view: serializeApplicationHireView(view) as ApplicationHireView,
      notes,
      configuredModel: config.model,
      apiKeyConfigured: config.apiKeyConfigured,
      liveModeAuthorized: isD152LiveAuthorized(),
    };
  } catch (err) {
    return {
      ok: false,
      mode: APPLICATION_HIRE_UI_MODE,
      error: err instanceof Error ? err.message : "application_hire_failed",
      rejectedClientFields: rejected,
      openAiApiCalled: false,
      configuredModel: config.model,
      apiKeyConfigured: config.apiKeyConfigured,
      liveModeAuthorized: isD152LiveAuthorized(),
    };
  }
}
