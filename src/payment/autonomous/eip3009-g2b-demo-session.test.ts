import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { GATE2_HYBRID_SA, GATE2_OWNER_EOA } from "./gate2-identities.js";
import { G1_APPROVED_RECIPIENT } from "./eip3009-demo-session-constants.js";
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
  it("verifies public address and rejects owner/hybrid/payTo/anvil/zero", () => {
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
      verifyDemoSessionPublicAddress({ address: G1_APPROVED_RECIPIENT }).ok,
    ).toBe(false);
    expect(
      verifyDemoSessionPublicAddress({
        address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      }).ok,
    ).toBe(false);
    expect(
      verifyDemoSessionPublicAddress({
        address: "0x0000000000000000000000000000000000000000",
      }).ok,
    ).toBe(false);
  });

  it("keyfile helper prints address only and compares expect-address", () => {
    const keyDir = mkdtempSync(join(tmpdir(), "g2b-keychk-"));
    try {
      const pk = generatePrivateKey();
      const addr = privateKeyToAccount(pk).address;
      const keyPath = join(keyDir, `session-${addr.toLowerCase()}.key`);
      writeFileSync(keyPath, `${pk}\n`, { mode: 0o600 });
      chmodSync(keyPath, 0o600);
      const script = join(
        process.cwd(),
        "src/scripts/d153d4dg1-human-session-eoa-setup.mjs",
      );
      const res = spawnSync(
        process.execPath,
        [
          script,
          "--print-address-from-keyfile",
          keyPath,
          "--expect-address",
          addr,
        ],
        { encoding: "utf8" },
      );
      expect(res.status).toBe(0);
      expect(res.stdout).not.toMatch(/0x[a-fA-F0-9]{64}/);
      const out = JSON.parse(res.stdout) as {
        publicAddress: string;
        matchesExpect: boolean;
        keyModeIs0600: boolean;
      };
      expect(out.publicAddress).toBe(addr);
      expect(out.matchesExpect).toBe(true);
      expect(out.keyModeIs0600).toBe(true);
      rmSync(keyPath, { force: true });
    } finally {
      rmSync(keyDir, { recursive: true, force: true });
    }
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
      expect(bound.policy.activationTtlSec).toBe(3600);

      markDemoSessionFundedConfirmed(dir);
      let life = deriveDemoSessionLifecycle(readEip3009SessionProduct(dir));
      expect(life.phase).toBe("not_armed");
      expect(life.ready).toBe(false);

      activateDemoSessionArming(dir);
      const rec = readEip3009SessionProduct(dir);
      expect(rec.signerRuntimeStatus).toBe("armed");
      expect(rec.activatedAtUnix).not.toBeNull();
      expect(rec.expiresAtUnix).toBe(
        (rec.activatedAtUnix as number) + 3600,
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
