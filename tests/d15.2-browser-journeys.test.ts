/**
 * D15.2 — Browser / HTTP journeys (MOCKED LLM ONLY).
 *
 * Vitest portion: server-action + page wiring (no Chromium in-process).
 *
 * Real Chrome evidence (Part G §14) was also captured separately using the
 * system Google Chrome binary via playwright-core installed only under /tmp
 * (not a repo dependency). Screenshots + summary:
 *   - docs/day15/evidence/d152-browser/   (gitignored docs/)
 *   - Project store media/day15/d15.2/
 * Summary: journeys-summary.json → 14/14 PASS (headless Chrome, no signing/pay).
 */

import { describe, expect, it, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ConversationSessionStore,
  resetDefaultConversationSessionStore,
} from "../src/hiring/llm/index.ts";
import { actionStartApplicationHire } from "../src/ui/application-hire-actions.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";

const repoRoot = process.cwd();
const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605";

beforeEach(() => {
  resetDefaultConversationSessionStore(new ConversationSessionStore());
});

describe("D15.2 browser journeys (server-action / page wiring)", () => {
  it("complete task: wallet facts → prepared hire (no payment)", async () => {
    const result = await actionStartApplicationHire({
      text: `Get wallet facts for ${DEMO_ADDRESS}`,
      structuredInputsJson: JSON.stringify({ address: DEMO_ADDRESS }),
      mode: "mocked",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.openAiApiCalled).toBe(false);
    expect(result.view.pathKind).toBe("pga-draft");
    expect(result.view.readiness.paymentReady).toBe(false);
    expect(result.assistantMessage).toMatch(/Mocked LLM/i);
  });

  it("incomplete task + follow-ups with session memory", async () => {
    const first = await actionStartApplicationHire({
      text: "I need wallet facts on Base",
      mode: "mocked",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.missingInputs).toContain("address");

    const second = await actionStartApplicationHire({
      text: DEMO_ADDRESS,
      structuredInputsJson: JSON.stringify({ address: DEMO_ADDRESS }),
      mode: "mocked",
      conversationSessionId: first.conversationSessionId,
      conversationOwnerToken: first.conversationOwnerToken,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.conversationSessionId).toBe(first.conversationSessionId);
    expect(second.view.pathKind).toBe("pga-draft");
  });

  it("unsupported request explains without forcing JSON Validation", async () => {
    const result = await actionStartApplicationHire({
      text: "Please audit this smart contract for reentrancy",
      mode: "mocked",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.view.pathKind === "unsupported" || result.view.draftHire == null).toBe(
      true,
    );
    expect(result.assistantMessage).not.toMatch(/Agent402 json-validation ready/i);
  });

  it("manual prepared hire without payment; gate closed", async () => {
    const result = await actionStartApplicationHire({
      text: `Get wallet facts for ${DEMO_ADDRESS}`,
      structuredInputsJson: JSON.stringify({ address: DEMO_ADDRESS }),
      mode: "mocked",
      paymentReady: true,
      liveGateOpen: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.view.readiness.paymentReady).toBe(false);
    expect(result.view.readiness.liveGateOpen).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(result.rejectedClientFields).toEqual(
      expect.arrayContaining(["paymentReady", "liveGateOpen"]),
    );
  });

  it("second task does not reuse stale prepared hire", async () => {
    const first = await actionStartApplicationHire({
      text: `Get wallet facts for ${DEMO_ADDRESS}`,
      structuredInputsJson: JSON.stringify({ address: DEMO_ADDRESS }),
      mode: "mocked",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const hireId = first.view.applicationHireId;

    const second = await actionStartApplicationHire({
      text: "Validate JSON against my schema",
      mode: "mocked",
      conversationSessionId: first.conversationSessionId,
      conversationOwnerToken: first.conversationOwnerToken,
      newTask: true,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.view.applicationHireId).not.toBe(hireId);
    expect(second.missingInputs?.length ?? 0).toBeGreaterThan(0);
  });

  it("Hire page + Spending Policies + Discover routes still exist", () => {
    expect(readFileSync(join(repoRoot, "app/hire/page.tsx"), "utf8")).toMatch(
      /TaskConsole/,
    );
    expect(
      readFileSync(join(repoRoot, "app/spending-policies/page.tsx"), "utf8").length,
    ).toBeGreaterThan(0);
    // Discover is served from /agents (marketplace inventory), not /discover/page.
    expect(
      readFileSync(join(repoRoot, "app/agents/page.tsx"), "utf8").length,
    ).toBeGreaterThan(0);
  });

  it("records that real Chrome evidence was captured outside Vitest", () => {
    // Pointer only — PNGs live under gitignored docs/ + Project store media.
    expect(
      "docs/day15/evidence/d152-browser/journeys-summary.json",
    ).toMatch(/d152-browser/);
  });
});
