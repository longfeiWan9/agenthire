import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { GATE2_HYBRID_SA, GATE2_OWNER_EOA } from "./gate2-identities.js";
import {
  activateDemoSessionArming,
  bindVerifiedDemoSessionAddress,
  buildDemoSessionPolicyBinding,
  deriveDemoSessionLifecycle,
  markDemoSessionFundedConfirmed,
  verifyDemoSessionPublicAddress,
} from "./eip3009-demo-session-lifecycle.js";
import {
  draftSelectedSellerSessionProduct,
  readEip3009SessionProduct,
} from "./eip3009-session-product-store.js";

describe("D15.3-D4D-G2-B demo session lifecycle", () => {
  it("verifies public address and rejects owner/hybrid/zero", () => {
    const pk = generatePrivateKey();
    const addr = privateKeyToAccount(pk).address;
    expect(verifyDemoSessionPublicAddress({ address: addr }).ok).toBe(true);
    expect(
      verifyDemoSessionPublicAddress({ address: GATE2_OWNER_EOA }).ok,
    ).toBe(false);
    expect(
      verifyDemoSessionPublicAddress({ address: GATE2_HYBRID_SA }).ok,
    ).toBe(false);
    expect(
      verifyDemoSessionPublicAddress({
        address: "0x0000000000000000000000000000000000000000",
      }).ok,
    ).toBe(false);
  });

  it("draft is never active; created only after address bind; ready only when funded+armed", () => {
    const dir = mkdtempSync(join(tmpdir(), "g2b-demo-"));
    try {
      const draft = draftSelectedSellerSessionProduct({ dir });
      expect(draft.status).toBe("draft_scope");
      expect(draft.status).not.toBe("active");
      expect(draft.expiresAtUnix).toBeNull();
      expect(deriveDemoSessionLifecycle(draft).phase).toBe("draft_scope");
      expect(deriveDemoSessionLifecycle(draft).ready).toBe(false);

      const pk = generatePrivateKey();
      const addr = privateKeyToAccount(pk).address;
      const bound = bindVerifiedDemoSessionAddress({ address: addr, dir });
      expect(bound.ok).toBe(true);
      if (!bound.ok) return;
      expect(bound.record.status).toBe("created");
      expect(bound.record.sessionAddress).toBe(addr);
      expect(bound.record.fundingStatus).toBe("not_funded");
      expect(bound.record.signerRuntimeStatus).toBe("not_armed");
      expect(bound.record.expiresAtUnix).toBeNull();
      expect(bound.lifecycle.phase).toBe("not_funded");
      expect(bound.lifecycle.ready).toBe(false);
      expect(bound.policy.maxPaymentAtomic).toBe("1000");
      expect(bound.policy.activationTtlSec).toBe(1800);

      markDemoSessionFundedConfirmed(dir);
      let life = deriveDemoSessionLifecycle(readEip3009SessionProduct(dir));
      expect(life.phase).toBe("not_armed");
      expect(life.ready).toBe(false);

      activateDemoSessionArming(dir);
      const rec = readEip3009SessionProduct(dir);
      expect(rec.signerRuntimeStatus).toBe("armed");
      expect(rec.activatedAtUnix).not.toBeNull();
      expect(rec.expiresAtUnix).toBe(
        (rec.activatedAtUnix as number) + 1800,
      );
      life = deriveDemoSessionLifecycle(rec);
      expect(life.phase).toBe("ready");
      expect(life.ready).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("policy binding awaits address when null", () => {
    const pkg = buildDemoSessionPolicyBinding(null);
    expect(pkg.status).toBe("PREPARED_AWAITING_ADDRESS");
    expect(pkg.retries).toBe(0);
    expect(pkg.autoRefill).toBe(false);
  });
});
