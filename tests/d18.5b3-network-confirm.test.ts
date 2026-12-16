import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAINNET_BLOCK_OR_CHAIN_NO_MATCH,
  searchAfterNetworkConfirm,
} from "../src/ui/hire-network-confirm.ts";

function read(rel: string): string {
  return readFileSync(join(process.cwd(), rel), "utf8");
}

describe("hire network confirmation", () => {
  it("does not attach the Sepolia seller until the user chooses Base Sepolia", () => {
    const block = "What's the latest block on Base Mainnet?";
    expect(searchAfterNetworkConfirm(block, "eip155:84532").action).toBe(
      "sepolia-quicknode",
    );
    expect(searchAfterNetworkConfirm(block, "eip155:8453").action).toBe(
      "no-match-on-mainnet",
    );
    const chain = "What is the chain id on Base?";
    expect(searchAfterNetworkConfirm(chain, "eip155:8453").action).toBe(
      "no-match-on-mainnet",
    );
    expect(searchAfterNetworkConfirm(chain, "eip155:84532").action).toBe(
      "sepolia-quicknode",
    );
  });

  it("sends other requests to the live assistant on the confirmed network", () => {
    expect(
      searchAfterNetworkConfirm(
        "Validate this JSON against a schema",
        "eip155:8453",
      ).action,
    ).toBe("live-assistant");
    expect(
      searchAfterNetworkConfirm(
        "Validate this JSON against a schema",
        "eip155:84532",
      ).action,
    ).toBe("live-assistant");
    expect(MAINNET_BLOCK_OR_CHAIN_NO_MATCH).toMatch(/Base Mainnet only/);
    expect(MAINNET_BLOCK_OR_CHAIN_NO_MATCH).toMatch(/will not use the Base Sepolia/);
  });

  it("asks for a network before the demo matcher in the hire chat", () => {
    const ui = read("components/TaskConsole.tsx");
    const submitAt = ui.indexOf("function onSubmitTask");
    const submit = ui.slice(submitAt, ui.indexOf("function runExecuteHire"));
    expect(submit).not.toMatch(/matchConversationalDemoIntent/);
    expect(submit).toMatch(/beginNetworkConfirm/);
    expect(ui).toMatch(/data-testid="hire-network-confirm"/);
    expect(ui).toMatch(/searchAfterNetworkConfirm/);
    expect(ui).not.toMatch(/Ask me for a Base Sepolia service here/);
  });
});
