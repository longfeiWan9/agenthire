/**
 * D15.2-B — Conversational UX & input validation corrections.
 * MOCK_LLM_ONLY / NO_PAID_API / NO_LIVE_PAYMENT
 */

import { describe, expect, it, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress } from "viem";
import { validateEvmAddress } from "../src/adapters/evm-address.ts";
import { validateWalletFactsInput } from "../src/adapters/pga-wallet-facts.ts";
import { validateJsonValidationInput } from "../src/adapters/agent402-json-validation.ts";
import {
  ConversationSessionStore,
  resetDefaultConversationSessionStore,
  runConversationalTurn,
} from "../src/hiring/llm/index.ts";
import { mergeStructuredInputs } from "../src/ui/guided-hire-conversation.ts";

const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605";
const BAD_CHECKSUM = "0x5932E2003d309d478Bc80F301faCc84e2BB2c605";
const root = process.cwd();

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

beforeEach(() => {
  resetDefaultConversationSessionStore(new ConversationSessionStore());
});

describe("D15.2-B EVM address validation (adapter boundary)", () => {
  it("accepts exact 20-byte hex; lower/upper ok; mixed must match EIP-55", () => {
    expect(validateEvmAddress(DEMO_ADDRESS).ok).toBe(true);
    expect(validateEvmAddress(DEMO_ADDRESS.toLowerCase()).ok).toBe(true);
    expect(
      validateEvmAddress(`0x${DEMO_ADDRESS.slice(2).toUpperCase()}`).ok,
    ).toBe(true);
    const bad = validateEvmAddress(BAD_CHECKSUM);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("invalidChecksum");
    expect(validateEvmAddress("0xabc").ok).toBe(false);
    expect(validateEvmAddress("vitalik.eth").ok).toBe(false);
    expect(validateEvmAddress(42).ok).toBe(false);
  });

  it("wallet-facts adapter rejects bad checksum and never invents ENS", () => {
    expect(validateWalletFactsInput({ address: BAD_CHECKSUM }).ok).toBe(false);
    expect(validateWalletFactsInput({ address: "vitalik.eth" }).ok).toBe(false);
    const ok = validateWalletFactsInput({ address: DEMO_ADDRESS.toLowerCase() });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.address).toBe(getAddress(DEMO_ADDRESS.toLowerCase()));
  });

  it("json-validation rejects wrong schema type", () => {
    const bad = validateJsonValidationInput({
      data: { hello: "world" },
      schema: "not-an-object",
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("invalidSchema");
  });
});

describe("D15.2-B conversational invalid → correction", () => {
  it("malformed / bad-checksum address never yields prepared hire; correction does", async () => {
    const first = await runConversationalTurn({
      text: `Get wallet facts for ${BAD_CHECKSUM}`,
      requestedMode: "mocked",
    });
    expect(first.ok).toBe(true);
    expect(first.preparedHire).toBeNull();
    expect(first.view?.pathKind).toBe("incomplete");
    expect(first.missingInputs).toContain("address");
    expect(first.assistantMessage).toMatch(/checksum|address/i);

    const second = await runConversationalTurn({
      text: DEMO_ADDRESS,
      structuredInputs: { address: DEMO_ADDRESS },
      sessionId: first.sessionId,
      ownerToken: first.ownerToken,
      requestedMode: "mocked",
    });
    expect(second.ok).toBe(true);
    expect(second.preparedHire).not.toBeNull();
    expect(second.view?.pathKind).toBe("pga-draft");
    expect(second.view?.draftHire?.ok).toBe(true);
  });

  it("multi-turn JSON validation with malformed then corrected payload", async () => {
    const first = await runConversationalTurn({
      text: "Validate this JSON payload against a schema",
      requestedMode: "mocked",
    });
    expect(first.ok).toBe(true);
    expect(first.preparedHire).toBeNull();
    expect(first.missingInputs).toEqual(expect.arrayContaining(["data", "schema"]));

    const badMerge = mergeStructuredInputs({
      existing: {},
      followUpText: '{"hello":',
      missingRequiredInputs: ["data", "schema"],
    });
    expect(badMerge.parseError).toMatch(/JSON/i);
    expect(badMerge.inputs.data).toBeUndefined();

    const dataMerge = mergeStructuredInputs({
      existing: {},
      followUpText: '{"hello":"world"}',
      missingRequiredInputs: ["data", "schema"],
    });
    expect(dataMerge.parseError).toBeNull();
    expect(dataMerge.inputs.data).toEqual({ hello: "world" });

    const schemaMerge = mergeStructuredInputs({
      existing: dataMerge.inputs,
      followUpText:
        '{"type":"object","properties":{"hello":{"type":"string"}},"required":["hello"]}',
      missingRequiredInputs: ["schema"],
    });
    expect(schemaMerge.inputs.schema).toMatchObject({ type: "object" });

    const ready = await runConversationalTurn({
      text: "here is data and schema",
      structuredInputs: schemaMerge.inputs,
      sessionId: first.sessionId,
      ownerToken: first.ownerToken,
      requestedMode: "mocked",
    });
    expect(ready.ok).toBe(true);
    expect(ready.preparedHire).not.toBeNull();
    expect(ready.view?.pathKind).toBe("agent402-draft");
  });

  it("unsupported task does not invent a prepared hire", async () => {
    const turn = await runConversationalTurn({
      text: "Please audit this smart contract for reentrancy",
      requestedMode: "mocked",
    });
    expect(turn.ok).toBe(true);
    expect(turn.preparedHire).toBeNull();
    expect(
      turn.view?.pathKind === "incomplete" ||
        turn.view?.phase === "INPUT_REQUIRED" ||
        (turn.missingInputs?.includes("address") ?? false) ||
        /can't force|no hire-prep|Discover|address|Quick Intel/i.test(
          turn.assistantMessage,
        ),
    ).toBe(true);
  });
});

describe("D15.2-B Hire UX source invariants", () => {
  it("keeps payment choice contextual and recommendation inside conversation", () => {
    const consoleSrc = read("components/TaskConsole.tsx");
    const hireSrc = read("app/hire/page.tsx");
    expect(consoleSrc).toMatch(/HirePaymentChoice/);
    expect(consoleSrc).not.toMatch(/PaymentModeBanner/);
    expect(consoleSrc).toMatch(/data-testid="hire-recommendation"/);
    expect(consoleSrc).not.toMatch(/hire-recommendation-under-composer/);
    expect(hireSrc).toMatch(/developerSurface =\s*sp\.dev === "1"/);
    expect(hireSrc).not.toMatch(/Mocked conversational LLM is on/);
    // Conversational Hire: recommendation card lives in-chat (no curated demo panel).
    expect(consoleSrc).toMatch(/HireRecommendationCard/);
    expect(consoleSrc).toMatch(/proposalUiStage === "recommendation"/);
    expect(read("components/HireRecommendationCard.tsx")).toMatch(
      /data-testid="hire-recommendation-card"/,
    );
    expect(consoleSrc).not.toMatch(/Curated demo services/);
  });

  it("keeps a labeled New conversation button in the AI Assistant header", () => {
    const consoleSrc = read("components/TaskConsole.tsx");
    const css = read("app/globals.css");
    expect(consoleSrc).toMatch(
      /hire-chat-header[\s\S]*hire-new-conversation[\s\S]*<span>New conversation<\/span>/,
    );
    expect(consoleSrc).toMatch(/hire-assistant-mode-badge/);
    expect(css).toMatch(/\.hire-new-conversation\s*\{[\s\S]*white-space:\s*nowrap/);
    expect(css).not.toMatch(
      /\.hire-new-conversation\s*\{[^}]*width:\s*2\.25rem/,
    );
  });

  it("isolates manual vs policy payment actions and gates offline demo", () => {
    const panel = read("components/BrowserWalletPaymentPanel.tsx");
    expect(panel).toMatch(/data-payment-route=\{policyRoute \? "policy" : "manual"\}/);
    expect(panel).toMatch(/policyRoute \? \([\s\S]*autonomous-local-settle/);
    expect(panel).toMatch(/showConfirm \? \([\s\S]*browser-wallet-confirm-fresh-terms/);
    expect(panel).toMatch(/developerSurface \? \([\s\S]*browser-wallet-offline-demo/);
    expect(panel).toMatch(/Complete offline demo hire/);
    const css = read("app/globals.css");
    expect(css).toMatch(/\.hire-chat-empty \.example-row\s*\{[\s\S]*flex-wrap:\s*nowrap/);
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{[\s\S]*\.hire-chat-empty \.example-row[\s\S]*flex-wrap:\s*wrap/);
  });

  it("skip-link is outside sticky header and visually hidden until focus", () => {
    const header = read("components/SiteHeader.tsx");
    const css = read("app/globals.css");
    expect(header).toMatch(/skip-link/);
    expect(header.indexOf("skip-link")).toBeLessThan(header.indexOf("site-header"));
    expect(css).toMatch(/clip-path:\s*inset\(50%\)/);
    expect(css).toMatch(/\.skip-link:focus/);
  });
});
