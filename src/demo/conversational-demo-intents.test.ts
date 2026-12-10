import { describe, expect, it } from "vitest";
import { matchConversationalDemoIntent } from "./conversational-demo-intents.js";

describe("conversational-demo-intents", () => {
  it("maps latest block NL to QuickNode eth_blockNumber", () => {
    const m = matchConversationalDemoIntent(
      "What's the latest block on Base Sepolia?",
    );
    expect(m?.kind).toBe("quicknode-latest-block");
    expect(m?.method).toBe("eth_blockNumber");
    expect(m?.requestBody.method).toBe("eth_blockNumber");
    expect(m?.identityLabel).toMatch(/Independent x402/);
  });

  it("does not invent matches for unrelated tasks", () => {
    expect(matchConversationalDemoIntent("Book sushi in Tokyo")).toBeNull();
  });
});
