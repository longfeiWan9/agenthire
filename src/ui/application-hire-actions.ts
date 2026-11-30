/**
 * D10.4 — Server actions for unified application hiring.
 *
 * Calls startApplicationHire only. Scripted mode uses offline scripted LLM
 * transport (zero OpenAI). Client cannot inject trust/payment/coordinator.
 *
 * OFFLINE_ONLY / NO_LLM_API_CALL / NO_PROVIDER_IO / NO_SIGNING / NO_PAYMENT
 */

"use server";

import {
  serializeApplicationHireView,
  startApplicationHire,
} from "../hiring/application-hiring-service.ts";
import type { ApplicationHireView } from "../hiring/application-hire-types.ts";
import {
  createOfflineDemoTransport,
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
  readonly openAiApiCalled: false;
  /** JSON round-tripped ApplicationHireView for client consumption. */
  readonly view: ApplicationHireView;
  readonly notes: readonly string[];
} | {
  readonly ok: false;
  readonly mode: typeof APPLICATION_HIRE_UI_MODE;
  readonly error: string;
  readonly rejectedClientFields: readonly string[];
  readonly openAiApiCalled: false;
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
  mode: "deterministic" | "scripted",
  scenario: ScriptedDemoScenario | undefined,
  view: ApplicationHireView,
): string {
  if (mode === "scripted") {
    return `SCRIPTED_OFFLINE_TRANSPORT / scenario=${scenario ?? "protocol-demo"} / llm.routingKind=${view.llmCoordinator?.routingKind ?? "none"} / transportKind=${view.llmCoordinator?.transportKind ?? "none"}`;
  }
  return `DETERMINISTIC_COORDINATOR / routingKind=deterministic / openAiApiCalled=false`;
}

/**
 * Server-owned application hire entry.
 * Never enables live OpenAI. Never trusts client payment/approval flags.
 */
export async function actionStartApplicationHire(
  payload: ClientApplicationHirePayload,
): Promise<ApplicationHireActionResult> {
  const sanitized = sanitizeClientApplicationHirePayload(payload);
  const rejected = sanitized.rejectedClientFields;

  if (!sanitized.text) {
    return {
      ok: false,
      mode: APPLICATION_HIRE_UI_MODE,
      error: "Task text is required",
      rejectedClientFields: rejected,
      openAiApiCalled: false,
    };
  }

  const repoRoot = process.cwd();

  try {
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
    };
  } catch (err) {
    return {
      ok: false,
      mode: APPLICATION_HIRE_UI_MODE,
      error: err instanceof Error ? err.message : "application_hire_failed",
      rejectedClientFields: rejected,
      openAiApiCalled: false,
    };
  }
}
