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

  it("maps chain id NL to QuickNode eth_chainId", () => {
    const m = matchConversationalDemoIntent(
      "What is the chain id on Base Sepolia via QuickNode?",
    );
    expect(m?.kind).toBe("quicknode-chain-id");
    expect(m?.method).toBe("eth_chainId");
  });

  it("does not invent matches for unrelated tasks", () => {
    expect(matchConversationalDemoIntent("Book sushi in Tokyo")).toBeNull();
    expect(
      matchConversationalDemoIntent("Validate some JSON against a schema"),
    ).toBeNull();
  });
});
