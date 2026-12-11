/**
 * D17.4-A — Authorized live OpenAI handoff through actionStartApplicationHire.
 * MOCK_ONLY for provider I/O in these unit tests (no paid OpenAI).
 * Verifies the server action no longer rejects an authorized live path as
 * "unexpected OpenAI call", and still refuses unexpected live I/O.
 */

import { afterEach, describe, expect, it } from "vitest";
import { actionStartApplicationHire } from "../src/ui/application-hire-actions.ts";
import {
  AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV,
  AGENTHIRE_LLM_MODE_ENV,
} from "../src/hiring/llm/config.ts";
import { AGENTHIRE_D152D_SMOKE_RUN_ID_ENV } from "../src/hiring/llm/smoke-budget.ts";

const DEMO_ADDRESS = "0x0000000000000000000000000000000000000001";

const originalEnv: Record<string, string | undefined> = {};

function stashEnv(keys: string[]): void {
  for (const key of keys) {
    originalEnv[key] = process.env[key];
  }
}

function restoreEnv(): void {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

afterEach(() => {
  restoreEnv();
});

describe("D17.4-A live LLM action handoff", () => {
  it("live request without D152 auth still returns mocked success (no OpenAI)", async () => {
    stashEnv([
      AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV,
      AGENTHIRE_LLM_MODE_ENV,
      AGENTHIRE_D152D_SMOKE_RUN_ID_ENV,
    ]);
    delete process.env[AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV];
    delete process.env[AGENTHIRE_D152D_SMOKE_RUN_ID_ENV];
    process.env[AGENTHIRE_LLM_MODE_ENV] = "deterministic";

    const result = await actionStartApplicationHire({
      text: `Get wallet facts for ${DEMO_ADDRESS}`,
      structuredInputsJson: JSON.stringify({ address: DEMO_ADDRESS }),
      mode: "mocked",
      requestedAssistantMode: "live-openai",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.openAiApiCalled).toBe(false);
    expect(result.assistantModeUsed).toBe("mocked");
    expect(result.rejectedLiveRequest).toBe(true);
    expect(result.liveModeAuthorized).toBe(false);
    expect(result.notes.some((n) => /MOCKED_LLM/i.test(n))).toBe(true);
    expect(result.notes.some((n) => /LIVE_OPENAI_RESPONSES/i.test(n))).toBe(
      false,
    );
  });

  it("authorized live without smoke run id fails closed (no mocked-as-live)", async () => {
    stashEnv([
      AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV,
      AGENTHIRE_LLM_MODE_ENV,
      AGENTHIRE_D152D_SMOKE_RUN_ID_ENV,
      "OPENAI_API_KEY",
      "AGENTHIRE_OPENAI_MODEL",
    ]);
    process.env[AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI_ENV] = "YES";
    process.env[AGENTHIRE_LLM_MODE_ENV] = "openai";
    process.env.AGENTHIRE_OPENAI_MODEL = "gpt-5.4-mini";
    process.env.OPENAI_API_KEY = "sk-test-not-used-for-live";
    delete process.env[AGENTHIRE_D152D_SMOKE_RUN_ID_ENV];

    const result = await actionStartApplicationHire({
      text: "I would like to validate a JSON object",
      mode: "mocked",
      requestedAssistantMode: "live-openai",
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.openAiApiCalled).toBe(false);
    expect(result.liveModeAuthorized).toBe(true);
    expect(result.error).toMatch(/smoke budget|AGENTHIRE_D152D_SMOKE_RUN_ID/i);
  });
});
