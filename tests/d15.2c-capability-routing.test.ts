/**
 * D15.2-C — Capability recognition + conversational routing correction.
 * MOCK_LLM_ONLY / NO_PAID_API / NO_PAYMENT / NO_SIGNING
 */

import { beforeEach, describe, expect, it } from "vitest";
import { coordinateCapabilityRequest } from "../src/hiring/capability-coordinator.ts";
import {
  ConversationSessionStore,
  analyzeMockedHireRequest,
  resetDefaultConversationSessionStore,
  runConversationalTurn,
} from "../src/hiring/llm/index.ts";
import {
  classifyWalletRequest,
  isFactsClarification,
  isFormatClarification,
} from "../src/hiring/wallet-request-kind.ts";
import { mergeStructuredInputs } from "../src/ui/guided-hire-conversation.ts";

const repoRoot = process.cwd();
const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605";

beforeEach(() => {
  resetDefaultConversationSessionStore(new ConversationSessionStore());
});

describe("D15.2-C wallet request classifier", () => {
  it("classifies ambiguous check vs format vs facts", () => {
    expect(classifyWalletRequest("Check a wallet address")).toBe(
      "ambiguous-wallet",
    );
    expect(
      classifyWalletRequest("Is 0x1234 a valid Ethereum address?"),
    ).toBe("address-format");
    expect(
      classifyWalletRequest("Look up wallet facts for this address on Base"),
    ).toBe("wallet-facts");
    expect(isFormatClarification("format only")).toBe(true);
    expect(isFactsClarification("wallet facts")).toBe(true);
  });
});

describe("D15.2-C conversational routing", () => {
  it('"Check a wallet address" asks format-vs-facts clarification (no hire)', async () => {
    const turn = await runConversationalTurn(
      { text: "Check a wallet address", requestedMode: "mocked" },
      { repoRoot },
    );
    expect(turn.ok).toBe(true);
    expect(turn.openAiApiCalled).toBe(false);
    expect(turn.preparedHire).toBeNull();
    expect(turn.missingInputs).toContain("walletCheckKind");
    expect(turn.assistantMessage.toLowerCase()).toMatch(
      /format\/checksum|wallet-facts|which do you want/,
    );
    expect(turn.assistantMessage.toLowerCase()).not.toMatch(
      /could not confidently match|can't force that into an executable hire/,
    );
  });

  it('"Is 0x1234 a valid Ethereum address?" rejects format locally with no hire', async () => {
    const turn = await runConversationalTurn(
      {
        text: "Is 0x1234 a valid Ethereum address?",
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(turn.ok).toBe(true);
    expect(turn.preparedHire).toBeNull();
    expect(turn.view?.detectedIntent).toBe("address-format-check");
    expect(turn.assistantMessage.toLowerCase()).toMatch(
      /local address check|free, no hire|does not look like|invalid|too short|checksum|hex/,
    );
    expect(turn.view?.draftHire?.ok).not.toBe(true);
  });

  it('"Look up wallet facts for this address on Base" routes PGA when eligible', async () => {
    const turn = await runConversationalTurn(
      {
        text: `Look up wallet facts for ${DEMO_ADDRESS} on Base`,
        structuredInputs: { address: DEMO_ADDRESS },
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(turn.ok).toBe(true);
    expect(turn.view?.detectedIntent).toBe("wallet-facts");
    expect(turn.preparedHire).not.toBeNull();
    expect(turn.assistantMessage.toLowerCase()).toMatch(
      /prepared|wallet|pga|unauthorized hire/,
    );
  });

  it('"Validate my JSON" routes Agent402 when eligible', async () => {
    const turn = await runConversationalTurn(
      {
        text: "Validate my JSON",
        structuredInputs: {
          data: { name: "ok" },
          schema: {
            type: "object",
            properties: { name: { type: "string" } },
            required: ["name"],
          },
        },
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(turn.ok).toBe(true);
    expect(turn.view?.detectedIntent).toBe("json-validation");
    expect(turn.preparedHire).not.toBeNull();
  });

  it('"Check this JSON against my schema" collects missing inputs', async () => {
    const turn = await runConversationalTurn(
      {
        text: "Check this JSON against my schema",
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(turn.ok).toBe(true);
    expect(turn.preparedHire).toBeNull();
    expect(turn.view?.detectedIntent).toBe("json-validation");
    expect(turn.missingInputs.length).toBeGreaterThan(0);
    expect(turn.assistantMessage.toLowerCase()).toMatch(/json|data|schema/);
  });

  it('"Audit this Solidity contract" asks for token address without inventing a hire', async () => {
    const turn = await runConversationalTurn(
      { text: "Audit this Solidity contract", requestedMode: "mocked" },
      { repoRoot },
    );
    expect(turn.ok).toBe(true);
    expect(turn.preparedHire).toBeNull();
    expect(
      turn.view?.pathKind === "incomplete" ||
        turn.view?.pathKind === "quickintel-draft" ||
        turn.view?.phase === "INPUT_REQUIRED" ||
        turn.view?.phase === "CANDIDATES_READY" ||
        (turn.missingInputs?.includes("address") ?? false),
    ).toBe(true);
    expect(turn.assistantMessage.toLowerCase()).not.toMatch(
      /i've prepared an unauthorized hire/,
    );
  });

  it("clarification retains context and routes the chosen path", async () => {
    const first = await runConversationalTurn(
      { text: "Check a wallet address", requestedMode: "mocked" },
      { repoRoot },
    );
    expect(first.missingInputs).toContain("walletCheckKind");

    const formatPath = await runConversationalTurn(
      {
        text: "format only",
        sessionId: first.sessionId,
        ownerToken: first.ownerToken,
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(formatPath.ok).toBe(true);
    expect(formatPath.preparedHire).toBeNull();
    expect(
      formatPath.view?.detectedIntent === "address-format-check" ||
        formatPath.assistantMessage.toLowerCase().includes("local address"),
    ).toBe(true);

    const factsFirst = await runConversationalTurn(
      { text: "Check a wallet address", requestedMode: "mocked" },
      { repoRoot },
    );
    const factsPath = await runConversationalTurn(
      {
        text: `wallet facts for ${DEMO_ADDRESS}`,
        sessionId: factsFirst.sessionId,
        ownerToken: factsFirst.ownerToken,
        structuredInputs: { address: DEMO_ADDRESS },
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(factsPath.view?.detectedIntent).toBe("wallet-facts");
    expect(factsPath.preparedHire).not.toBeNull();
  });

  it("equivalent natural phrasings still clarify or route correctly", async () => {
    for (const text of [
      "Please check this wallet address",
      "Can you check a wallet address for me?",
      "Review a wallet address",
    ]) {
      const turn = await runConversationalTurn(
        { text, requestedMode: "mocked" },
        { repoRoot },
      );
      expect(turn.missingInputs).toContain("walletCheckKind");
      expect(turn.preparedHire).toBeNull();
    }
  });

  it("sessions stay isolated and stale prepared hires clear on new task", async () => {
    const a = await runConversationalTurn(
      {
        text: `Look up wallet facts for ${DEMO_ADDRESS} on Base`,
        structuredInputs: { address: DEMO_ADDRESS },
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(a.preparedHire).not.toBeNull();

    const b = await runConversationalTurn(
      { text: "Validate my JSON", requestedMode: "mocked" },
      { repoRoot },
    );
    expect(b.sessionId).not.toBe(a.sessionId);
    expect(b.preparedHire).toBeNull();

    const switched = await runConversationalTurn(
      {
        text: "Audit this Solidity contract",
        sessionId: a.sessionId,
        ownerToken: a.ownerToken,
        newTask: true,
        requestedMode: "mocked",
      },
      { repoRoot },
    );
    expect(switched.preparedHire).toBeNull();
  });

  it("catalog security hire-prep stays incomplete without address", () => {
    const result = coordinateCapabilityRequest(
      { text: "Audit this Solidity contract" },
      { repoRoot },
    );
    expect(result.hirePreparationSupported).toBe(false);
    expect(["incomplete", "unsupported", "unintegrated"]).toContain(
      result.requestState,
    );
    expect(result.notes.join(" ").toLowerCase()).toMatch(
      /safety guarantee|missing|incomplete|not integrated|do not fabricate|unsupported|unintegrated|discoverable|detected/,
    );
  });

  it("mergeStructuredInputs persists walletCheckKind clarifications", () => {
    const format = mergeStructuredInputs({
      existing: {},
      followUpText: "format / checksum only",
      missingRequiredInputs: ["walletCheckKind"],
    });
    expect(format.inputs.walletCheckKind).toBe("format");

    const facts = mergeStructuredInputs({
      existing: {},
      followUpText: "balances and wallet facts",
      missingRequiredInputs: ["walletCheckKind"],
    });
    expect(facts.inputs.walletCheckKind).toBe("facts");
  });

  it("mocked analyzer distinguishes address-format from wallet-facts", () => {
    expect(
      analyzeMockedHireRequest({ text: "Check a wallet address" }).intent,
    ).toBe("wallet-check-ambiguous");
    expect(
      analyzeMockedHireRequest({
        text: "Is 0x1234 a valid Ethereum address?",
      }).intent,
    ).toBe("address-format");
    expect(
      analyzeMockedHireRequest({
        text: "Look up wallet facts for this address on Base",
      }).intent,
    ).toBe("wallet-facts");
    expect(
      analyzeMockedHireRequest({ text: "Validate my JSON" }).intent,
    ).toBe("json-validation");
  });
});
