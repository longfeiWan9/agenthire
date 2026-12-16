/**
 * D17.4-A — Optional smoke-limit env overrides (defaults unchanged).
 * MOCK_ONLY — no OpenAI calls.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENTHIRE_D152D_SMOKE_AGGREGATE_CEILING_USD_ENV,
  AGENTHIRE_D152D_SMOKE_LEDGER_PATH_ENV,
  AGENTHIRE_D152D_SMOKE_MAX_CONVERSATIONS_ENV,
  AGENTHIRE_D152D_SMOKE_MAX_MODEL_REQUESTS_ENV,
  AGENTHIRE_D152D_SMOKE_MAX_SESSION_MINUTES_ENV,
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

  it("refuses new turns and model requests after the session window elapses", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d18-smoke-window-"));
    dirs.push(dir);
    const runId = "d18-window-test";
    const resolved = resolveSmokeBudgetFromEnv({
      [AGENTHIRE_D152D_SMOKE_RUN_ID_ENV]: runId,
      [AGENTHIRE_D152D_SMOKE_LEDGER_PATH_ENV]: join(dir, `${runId}.ledger.json`),
      [AGENTHIRE_D152D_SMOKE_MAX_SESSION_MINUTES_ENV]: "0.0005",
    });
    if (!resolved.active || !("controller" in resolved)) {
      throw new Error("expected active controller");
    }
    expect(resolved.controller.limits.maxSessionMinutes).toBe(0.0005);
    await new Promise((r) => setTimeout(r, 120));
    const began = resolved.controller.beginUserTurn({
      conversationId: "cs_window_1",
      isNewConversation: true,
    });
    expect(began.ok).toBe(false);
    if (!began.ok) expect(began.code).toBe("session_expired");
    const reserved = resolved.controller.reserveModelRequest();
    expect(reserved.ok).toBe(false);
    if (!reserved.ok) expect(reserved.code).toBe("session_expired");
  });

  it("applies no session window when the knob is unset", () => {
    expect(parseSmokeLimitOverridesFromEnv({}).maxSessionMinutes).toBeUndefined();
  });

  it("reopens an elapsed window once per process and keeps spend", () => {
    const dir = mkdtempSync(join(tmpdir(), "d18-smoke-reopen-"));
    dirs.push(dir);
    const ledgerPath = join(dir, "ledger.json");
    const runId = "d18-window-reopen";
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    writeFileSync(
      ledgerPath,
      JSON.stringify({
        schemaVersion: "d152d-smoke-budget@1",
        runId,
        createdAt: old,
        updatedAt: old,
        conversationsStarted: 1,
        conversationIds: ["cs_old"],
        userTurns: 1,
        modelRequests: 2,
        toolCalls: 1,
        draftHires: 0,
        spentUsd: 0.01599,
        reservedUsd: 0,
        turnSpentUsd: 0,
        turnReservedUsd: 0,
        turnModelRequests: 0,
        turnToolCalls: 0,
        turnDraftHires: 0,
        currentTurnIndex: 1,
        reservations: [],
        lastRefusalCode: "session_expired",
        events: ["refuse:session_expired"],
      }),
    );
    const env = {
      [AGENTHIRE_D152D_SMOKE_RUN_ID_ENV]: runId,
      [AGENTHIRE_D152D_SMOKE_LEDGER_PATH_ENV]: ledgerPath,
      [AGENTHIRE_D152D_SMOKE_MAX_SESSION_MINUTES_ENV]: "120",
    };
    const resolved = resolveSmokeBudgetFromEnv(env);
    if (!resolved.active || !("controller" in resolved)) {
      throw new Error("expected active controller");
    }
    const began = resolved.controller.beginUserTurn({
      conversationId: "cs_new",
      isNewConversation: true,
    });
    expect(began.ok).toBe(true);
    const saved = JSON.parse(readFileSync(ledgerPath, "utf8")) as {
      createdAt: string;
      spentUsd: number;
      modelRequests: number;
      userTurns: number;
      lastRefusalCode: string | null;
    };
    expect(saved.spentUsd).toBe(0.01599);
    expect(saved.modelRequests).toBe(2);
    expect(saved.userTurns).toBe(2);
    expect(saved.lastRefusalCode).toBeNull();
    expect(Date.now() - Date.parse(saved.createdAt)).toBeLessThan(60_000);

    saved.createdAt = old;
    writeFileSync(ledgerPath, JSON.stringify(saved));
    const again = resolveSmokeBudgetFromEnv(env);
    if (!again.active || !("controller" in again)) {
      throw new Error("expected active controller");
    }
    const refused = again.controller.beginUserTurn({
      conversationId: "cs_later",
      isNewConversation: true,
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.code).toBe("session_expired");
  });
});
