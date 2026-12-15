/**
 * D18.5-B3 — Direct hire autonomous Execute Hire must invoke live session hire
 * (not a hard-coded "stays gated" stub). Category C: requires armed live session.
 * Isolated source/boundary checks only — no live network.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

function read(rel: string): string {
  return readFileSync(join(process.cwd(), rel), "utf8");
}

describe("D18.5-B3 direct-hire autonomous Execute Hire wiring", () => {
  it("no longer hard-codes the always-gated stub for invoke_autonomous", () => {
    const direct = read("components/DirectHirePrepare.tsx");
    expect(direct).not.toMatch(
      /Live paid execution stays gated for this session\. Set up an active Payment Policies session, then return — this hire will not auto-execute\./,
    );
    expect(direct).toMatch(/actionMvpLiveHire/);
    expect(direct).toMatch(/actionMvpGetSession/);
    expect(direct).toMatch(/signerRuntimeStatus === "armed"/);
    expect(direct).toMatch(/realOpsEnabled === true/);
  });

  it("Category C: refuses execute without an armed live session (clear copy)", () => {
    const direct = read("components/DirectHirePrepare.tsx");
    expect(direct).toMatch(/No active payment session/);
    expect(direct).toMatch(/already been used/);
    expect(direct).toMatch(/will not auto-execute when you return/);
  });

  it("TaskConsole live path remains the reference (armed + realOps)", () => {
    const task = read("components/TaskConsole.tsx");
    expect(task).toMatch(/actionMvpLiveHire/);
    expect(task).toMatch(/liveAutonomousSession/);
    expect(task).toMatch(/signerRuntimeStatus === "armed"/);
  });

  it("Mainnet manual Agent402 path uses Authorize panel (not a closed stub gate)", () => {
    const direct = read("components/DirectHirePrepare.tsx");
    const panel = read("components/BrowserWalletPaymentPanel.tsx");
    expect(direct).toMatch(/BrowserWalletPaymentPanel/);
    expect(panel).toMatch(/selfServiceArmed/);
    expect(panel).toMatch(/selfServiceLiveAuthorize|productLiveAuthorize/);
    // Misleading "stays gated" stub removed from manual Execute Hire hint
    expect(direct).not.toMatch(
      /Use Authorize in the payment panel to continue with manual payment\. Live paid dispatch stays separately gated\./,
    );
  });
});
