/**
 * D18.4-B — Server actions for direct hiring (zero LLM).
 *
 * Always uses deterministic startApplicationHire. Never opens live OpenAI,
 * never signs, never pays.
 *
 * NO_REAL_LLM / NO_LIVE_PAYMENT / NO_SIGNING
 */

"use server";

import {
  serializeApplicationHireView,
  startApplicationHire,
} from "../hiring/application-hiring-service.ts";
import type { ApplicationHireView } from "../hiring/application-hire-types.ts";
import { isD152LiveAuthorized, loadLlmConfig } from "../hiring/llm/index.ts";
import { resolveDirectHireContext } from "./direct-hire.ts";
import { parseDirectHireInputs } from "./direct-hire-form.ts";
import type { HireServiceKind } from "./hire-context.ts";

export type DirectHireActionResult =
  | {
      readonly ok: true;
      readonly openAiApiCalled: false;
      readonly llmProviderCalled: false;
      readonly view: ApplicationHireView;
      readonly identityKey: string;
      readonly serviceId: string;
      readonly serviceName: string;
      readonly displayName: string;
      readonly networkLabel: string;
      readonly hireServiceKind: HireServiceKind;
      readonly notes: readonly string[];
    }
  | {
      readonly ok: false;
      readonly openAiApiCalled: false;
      readonly llmProviderCalled: false;
      readonly error: string;
      readonly fieldId?: string;
    };

/**
 * Prepare a hire from Agent Details without creating an assistant conversation.
 */
export async function actionPrepareDirectHire(payload: {
  readonly agentIdentityKey?: string;
  readonly serviceId?: string;
  readonly rawInputs?: Record<string, string>;
}): Promise<DirectHireActionResult> {
  const config = loadLlmConfig();
  void config;
  void isD152LiveAuthorized;

  const resolved = resolveDirectHireContext({
    agentIdentityKey: payload.agentIdentityKey,
    serviceId: payload.serviceId,
  });
  if (!resolved.ok) {
    return {
      ok: false,
      openAiApiCalled: false,
      llmProviderCalled: false,
      error: `Hire context rejected: ${resolved.reason}`,
    };
  }

  if (
    resolved.hireServiceKind === "protocol-demo" ||
    resolved.hireServiceKind === "jambo-historical"
  ) {
    return {
      ok: false,
      openAiApiCalled: false,
      llmProviderCalled: false,
      error: "Hiring unavailable through AgentHire for this service.",
    };
  }

  if (resolved.hireServiceKind === "quicknode-block-number") {
    // QuickNode uses the curated demo recommendation path in the client.
    // This action refuses to invent an ApplicationHireView for it.
    return {
      ok: false,
      openAiApiCalled: false,
      llmProviderCalled: false,
      error: "quicknode_uses_demo_intent_path",
    };
  }

  const parsed = parseDirectHireInputs({
    kind: resolved.hireServiceKind,
    raw: payload.rawInputs ?? {},
  });
  if (!parsed.ok) {
    return {
      ok: false,
      openAiApiCalled: false,
      llmProviderCalled: false,
      error: parsed.error,
      fieldId: parsed.fieldId,
    };
  }

  const view = startApplicationHire({
    text: resolved.seedText,
    structuredInputs: parsed.structuredInputs,
    preferredNetwork: resolved.registrationNetwork,
  });

  // Round-trip through JSON serializer used by other hire actions.
  const serialized = serializeApplicationHireView(
    view,
  ) as ApplicationHireView;

  return {
    ok: true,
    openAiApiCalled: false,
    llmProviderCalled: false,
    view: serialized,
    identityKey: resolved.identityKey,
    serviceId: resolved.serviceId,
    serviceName: resolved.serviceName,
    displayName: resolved.displayName,
    networkLabel: resolved.networkLabel,
    hireServiceKind: resolved.hireServiceKind,
    notes: [
      "DIRECT_HIRE / DETERMINISTIC / NO_LLM",
      `pathKind=${view.pathKind}`,
      `phase=${view.phase}`,
      `openAiApiCalled=${String(view.safety.openAiApiCalled)}`,
    ],
  };
}
