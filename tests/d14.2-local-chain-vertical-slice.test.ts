/**
 * D14.2 — Real local-anvil token transfers + direct bypass.
 * Requires anvil + forge build artifacts. LOCAL_CHAIN_ONLY.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runD142LocalVerticalSlice } from "../src/scripts/d142-local-vertical-slice.ts";

const hasArtifacts =
  existsSync(
    join(
      process.cwd(),
      "contracts/out/SpendingPolicyDelegationManager.sol/SpendingPolicyDelegationManager.json",
    ),
  ) && existsSync(join(process.cwd(), "contracts/out/MockERC20.sol/MockERC20.json"));

describe.runIf(hasArtifacts)("D14.2 local anvil vertical slice", () => {
  it(
    "deploys, pays 0.001 then 0.002, rejects over-limit, observes bypass",
    async () => {
      const report = await runD142LocalVerticalSlice({
        port: 8556,
        evidenceDir: join(process.cwd(), "docs/day14/evidence/d142-d143"),
      });
      expect(report.ok).toBe(true);
      const redeem1 = report.steps.find((s) => s.step === "redeem_0_001");
      const redeem2 = report.steps.find((s) => s.step === "redeem_0_002");
      const over = report.steps.find((s) => s.step === "reject_over_limit");
      const bypass = report.steps.find(
        (s) => s.step === "direct_bypass_observation",
      );
      expect(redeem1 && (redeem1.result as { ok: boolean }).ok).toBe(true);
      expect(redeem2 && (redeem2.result as { ok: boolean }).ok).toBe(true);
      expect(over && (over.result as { ok: boolean }).ok).toBe(false);
      expect(bypass?.autonomousRedeemStillBlocked).toBe(true);
      expect(BigInt(report.balances.payTo)).toBeGreaterThan(0n);
    },
    120_000,
  );
});
