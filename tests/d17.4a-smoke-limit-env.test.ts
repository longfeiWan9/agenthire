/**
 * D17.4-A — Optional smoke-limit env overrides (defaults unchanged).
 * MOCK_ONLY — no OpenAI calls.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENTHIRE_D152D_SMOKE_AGGREGATE_CEILING_USD_ENV,
  AGENTHIRE_D152D_SMOKE_LEDGER_PATH_ENV,
  AGENTHIRE_D152D_SMOKE_MAX_CONVERSATIONS_ENV,
  AGENTHIRE_D152D_SMOKE_MAX_MODEL_REQUESTS_ENV,
  AGENTHIRE_D152D_SMOKE_MAX_USER_TURNS_ENV,
  AGENTHIRE_D152D_SMOKE_RUN_ID_ENV,
  D152D_SMOKE_BUDGET_LIMITS,
  D152D_SMOKE_DEFAULT_MAX_MODEL_REQUESTS_AGGREGATE,
  parseSmokeLimitOverridesFromEnv,
  resolveSmokeBudgetFromEnv,
} from "../src/hiring/llm/smoke-budget.ts";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length > 0) {
    const d = dirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("D17.4-A smoke limit env overrides", () => {
  it("defaults remain unchanged when env overrides are unset", () => {
    expect(D152D_SMOKE_BUDGET_LIMITS.aggregateCeilingUsd).toBe(1.0);
    expect(D152D_SMOKE_BUDGET_LIMITS.maxConversations).toBe(5);
    expect(D152D_SMOKE_BUDGET_LIMITS.maxUserTurns).toBe(15);
    expect(D152D_SMOKE_BUDGET_LIMITS.maxModelRequestsAggregate).toBe(
      D152D_SMOKE_DEFAULT_MAX_MODEL_REQUESTS_AGGREGATE,
    );
    expect(parseSmokeLimitOverridesFromEnv({})).toEqual({});
  });

  it("resolveSmokeBudgetFromEnv applies reduced ceiling / turn / conversation / request caps", () => {
    const dir = mkdtempSync(join(tmpdir(), "d174a-smoke-limits-"));
    dirs.push(dir);
    const runId = "d174a-limits-test";
    const ledgerPath = join(dir, `${runId}.ledger.json`);
    const resolved = resolveSmokeBudgetFromEnv({
      [AGENTHIRE_D152D_SMOKE_RUN_ID_ENV]: runId,
      [AGENTHIRE_D152D_SMOKE_LEDGER_PATH_ENV]: ledgerPath,
      [AGENTHIRE_D152D_SMOKE_AGGREGATE_CEILING_USD_ENV]: "0.85",
      [AGENTHIRE_D152D_SMOKE_MAX_CONVERSATIONS_ENV]: "3",
      [AGENTHIRE_D152D_SMOKE_MAX_USER_TURNS_ENV]: "8",
      [AGENTHIRE_D152D_SMOKE_MAX_MODEL_REQUESTS_ENV]: "16",
    });
    expect(resolved.active).toBe(true);
    if (!resolved.active || !("controller" in resolved)) {
      throw new Error("expected active controller");
    }
    expect(resolved.controller.limits.aggregateCeilingUsd).toBe(0.85);
    expect(resolved.controller.limits.maxConversations).toBe(3);
    expect(resolved.controller.limits.maxUserTurns).toBe(8);
    expect(resolved.controller.limits.maxModelRequestsAggregate).toBe(16);
    expect(resolved.diagnostics.remainingAggregateUsd).toBe(0.85);

    const began = resolved.controller.beginUserTurn({
      conversationId: "cs_test_1",
      isNewConversation: true,
    });
    expect(began.ok).toBe(true);
    // Exhaust the aggregate request cap (respect per-turn request limit of 4).
    for (let i = 0; i < 16; i++) {
      if (i > 0 && i % 4 === 0) {
        resolved.controller.endUserTurn();
        const next = resolved.controller.beginUserTurn({
          conversationId: "cs_test_1",
          isNewConversation: false,
        });
        expect(next.ok).toBe(true);
      }
      const reserved = resolved.controller.reserveModelRequest();
      expect(reserved.ok).toBe(true);
      if (!reserved.ok) return;
      const committed = resolved.controller.commitModelRequest({
        reservationId: reserved.reservationId,
        inputTokens: 10,
        outputTokens: 1,
      });
      expect(committed.ok).toBe(true);
    }
    const blocked = resolved.controller.reserveModelRequest();
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.code).toBe("model_requests_exhausted");
    }
  });
});
