/**
 * D18 — JSON task inputs typed into chat (mocked transport only).
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  ConversationSessionStore,
  resetDefaultConversationSessionStore,
  runConversationalTurn,
} from "../src/hiring/llm/index.ts";

const repoRoot = process.cwd();

beforeEach(() => {
  resetDefaultConversationSessionStore(new ConversationSessionStore());
});

describe("D18 chat JSON inputs", () => {
  it("reads labelled data and schema from a single message and prepares the hire", async () => {
    const turn = await runConversationalTurn(
      {
        text: 'Validate this JSON with Agent402. data: {"a":1} schema: {"type":"object","properties":{"a":{"type":"number"}}}',
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(turn.ok).toBe(true);
    expect(turn.missingInputs).toEqual([]);
    expect(turn.preparedHire).toBeTruthy();
    expect(turn.preparedHire?.paymentReady).toBe(false);
  });

  it("accepts bare JSON replies to pending data and schema questions", async () => {
    let turn = await runConversationalTurn(
      { text: "I need to validate some JSON against a schema using Agent402", requestedMode: "mocked" },
      { repoRoot },
    );
    expect(turn.missingInputs).toEqual(expect.arrayContaining(["data", "schema"]));
    const sessionId = turn.sessionId;
    const ownerToken = turn.ownerToken;
    turn = await runConversationalTurn(
      { text: '{"a":1}', sessionId, ownerToken, requestedMode: "mocked" },
      { repoRoot },
    );
    expect(turn.missingInputs).toEqual(["schema"]);
    turn = await runConversationalTurn(
      {
        text: '{"type":"object","properties":{"a":{"type":"number"}}}',
        sessionId,
        ownerToken,
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(turn.missingInputs).toEqual([]);
    expect(turn.preparedHire).toBeTruthy();
    expect(turn.preparedHire?.paymentReady).toBe(false);
  });
});
