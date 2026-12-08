/**
 * D15.2 / D15.2-B — chat window layout invariants (source-level).
 * MOCK_LLM_ONLY / NO_PAYMENT
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

describe("D15.2 UX chat window", () => {
  it("structures a bounded chat window with header, transcript, and pinned composer", () => {
    const consoleSrc = read("components/TaskConsole.tsx");
    const windowIdx = consoleSrc.indexOf('data-testid="hire-chat-window"');
    const transcriptIdx = consoleSrc.indexOf('data-testid="hire-chat-transcript"');
    const dockIdx = consoleSrc.indexOf('data-testid="hire-chat-composer-dock"');
    const formIdx = consoleSrc.indexOf('data-testid="hire-conversation-form"');
    const recommendationIdx = consoleSrc.indexOf('data-testid="hire-recommendation"');
    const preparingIdx = consoleSrc.indexOf('data-testid="task-preparing"');

    expect(windowIdx).toBeGreaterThan(-1);
    expect(transcriptIdx).toBeGreaterThan(windowIdx);
    expect(preparingIdx).toBeGreaterThan(transcriptIdx);
    expect(dockIdx).toBeGreaterThan(preparingIdx);
    expect(formIdx).toBeGreaterThan(dockIdx);
    // D15.2-B: recommendation lives inside the conversation / prepared-hire card.
    expect(recommendationIdx).toBeGreaterThan(transcriptIdx);
    expect(recommendationIdx).toBeLessThan(dockIdx);
    expect(consoleSrc).toMatch(/hire-assistant-mode-badge/);
    expect(consoleSrc).toMatch(/aria-live="polite"/);
    expect(consoleSrc).toMatch(/hire-chat-thinking/);
    expect(consoleSrc).toMatch(/data-ux="chat-window-v2b"/);
  });

  it("keeps prepared-hire review inline in the transcript/conversation", () => {
    const consoleSrc = read("components/TaskConsole.tsx");
    const transcriptIdx = consoleSrc.indexOf('data-testid="hire-chat-transcript"');
    const resultIdx = consoleSrc.indexOf('data-testid="task-result-ok"');
    const dockIdx = consoleSrc.indexOf('data-testid="hire-chat-composer-dock"');
    expect(resultIdx).toBeGreaterThan(transcriptIdx);
    expect(resultIdx).toBeLessThan(dockIdx);
    expect(consoleSrc).toMatch(/hire-chat-inline-card/);
  });

  it("shows a labeled New conversation control in the chat header", () => {
    const consoleSrc = read("components/TaskConsole.tsx");
    const headerIdx = consoleSrc.indexOf('className="hire-chat-header"');
    const headerSlice = consoleSrc.slice(headerIdx, headerIdx + 2500);
    expect(headerIdx).toBeGreaterThan(-1);
    expect(headerSlice).toMatch(/hire-assistant-mode-badge/);
    expect(headerSlice).toMatch(/data-testid="hire-new-conversation"/);
    expect(headerSlice.indexOf("hire-assistant-mode-badge")).toBeLessThan(
      headerSlice.indexOf('data-testid="hire-new-conversation"'),
    );
    // Visible text label (not icon-only).
    expect(headerSlice).toMatch(/<span>New conversation<\/span>/);
    expect(consoleSrc).toMatch(/function startNewConversation/);
    expect(consoleSrc).toMatch(/resetConversationState\(\)/);
  });

  it("styles a chat window panel with scrollable transcript and docked composer", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/\.hire-chat-window\s*\{/);
    expect(css).toMatch(/\.hire-chat-composer-dock\s*\{/);
    expect(css).toMatch(/\.hire-payment-choice\s*\{/);
    expect(css).toMatch(/\.hire-chat-thinking\s*\{/);
    expect(css).toMatch(/hire-thinking-pulse/);
    expect(css).toMatch(/\.hire-assistant-mode-badge/);
  });
});
