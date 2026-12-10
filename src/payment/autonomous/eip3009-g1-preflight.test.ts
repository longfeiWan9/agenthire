import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  assertPersistedPolicyMatchesPackage,
  buildUnsignedSessionPolicyPackage,
  persistUnsignedPolicyForThrowawayTest,
} from "./eip3009-g1-session-policy.js";
import { draftSelectedSellerSessionProduct } from "./eip3009-session-product-store.js";
import { createIsolatedSignerService } from "./eip3009-isolated-signer-service.js";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { consumeDurableLedger } from "./eip3009-session-durable-ledger.js";
import { keccak256, toHex } from "viem";

describe("D15.3-D4D-G1 preflight", () => {
  it("unsigned policy package pins exact validated offer fields", () => {
    const pkg = buildUnsignedSessionPolicyPackage();
    expect(pkg.status).toBe("UNSIGNED_NOT_AUTHORIZED");
    expect(pkg.chainId).toBe(84532);
    expect(pkg.maxAmountAtomic).toBe("1000");
    expect(pkg.recipient).toBe(
      "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
    );
    expect(pkg.retries).toBe(0);
    expect(pkg.fallback).toBe("none");
    expect(pkg.autoRefill).toBe(false);
    expect(pkg.signerRuntimeExpectedUntilArmed).toBe("no signer / not armed");
  });

  it("persists policy and keeps signer not_armed for drafts", () => {
    const ledgerDir = mkdtempSync(join(tmpdir(), "g1-led-"));
    const productDir = mkdtempSync(join(tmpdir(), "g1-prod-"));
    try {
      const { pkg } = persistUnsignedPolicyForThrowawayTest({
        sessionId: "g1",
        ledgerDir,
        productDir,
      });
      const check = assertPersistedPolicyMatchesPackage({
        sessionId: "g1",
        ledgerDir,
        productDir,
        pkg,
      });
      expect(check.ok).toBe(true);
      const draft = draftSelectedSellerSessionProduct({ dir: productDir });
      expect(draft.status).toBe("draft_scope");
      expect(draft.signerRuntimeStatus).toBe("not_armed");
      expect(draft.signerRuntimeLabel).toBe("no signer / not armed");
    } finally {
      rmSync(ledgerDir, { recursive: true, force: true });
      rmSync(productDir, { recursive: true, force: true });
    }
  });

  it("throwaway setup script writes 0600 key file and prints address only", () => {
    const keyDir = mkdtempSync(join(tmpdir(), "g1-keys-"));
    try {
      const script = join(
        process.cwd(),
        "src/scripts/d153d4dg1-human-session-eoa-setup.mjs",
      );
      const res = spawnSync(process.execPath, [script, "--throwaway"], {
        encoding: "utf8",
        env: {
          ...process.env,
          AGENTHIRE_ALLOW_THROWAWAY_KEYGEN: "1",
          AGENTHIRE_SESSION_KEY_DIR: keyDir,
        },
      });
      expect(res.status).toBe(0);
      const out = JSON.parse(res.stdout) as {
        publicAddress: string;
        keyPath: string;
      };
      expect(out.publicAddress).toMatch(/^0x[a-fA-F0-9]{40}$/);
      expect(res.stdout).not.toMatch(/privateKey/i);
      // private key hex should not appear in stdout (0x + 64 hex after address line)
      const maybeKey = res.stdout.match(/0x[a-fA-F0-9]{64}/);
      expect(maybeKey).toBeNull();
      const mode = statSync(out.keyPath).mode & 0o777;
      expect(mode).toBe(0o600);
      const keyBody = readFileSync(out.keyPath, "utf8").trim();
      expect(keyBody).toMatch(/^0x[a-fA-F0-9]{64}$/);
      expect(privateKeyToAccount(keyBody as `0x${string}`).address).toBe(
        out.publicAddress,
      );
      // shred throwaway immediately
      rmSync(out.keyPath, { force: true });
    } finally {
      rmSync(keyDir, { recursive: true, force: true });
    }
  });

  it("real keygen without human confirm is refused", () => {
    const keyDir = mkdtempSync(join(tmpdir(), "g1-refuse-"));
    try {
      const script = join(
        process.cwd(),
        "src/scripts/d153d4dg1-human-session-eoa-setup.mjs",
      );
      const res = spawnSync(process.execPath, [script], {
        encoding: "utf8",
        env: {
          ...process.env,
          AGENTHIRE_SESSION_KEY_DIR: keyDir,
        },
      });
      expect(res.status).toBe(3);
      expect(res.stderr).toContain("didNotGenerateKey");
    } finally {
      rmSync(keyDir, { recursive: true, force: true });
    }
  });

  it("isolated signer status checks with throwaway credentials", async () => {
    const dir = mkdtempSync(join(tmpdir(), "g1-iso-"));
    try {
      const { policy } = persistUnsignedPolicyForThrowawayTest({
        sessionId: "iso",
        ledgerDir: dir,
        productDir: dir,
      });
      let attemptId: string | null = null;
      const pk = generatePrivateKey();
      const svc = createIsolatedSignerService({
        privateKey: pk,
        policy,
        serviceToken: "g1-throwaway-token",
        getAttemptId: () => attemptId,
        requireConsumedAttempt: () => attemptId != null,
      });
      expect(svc.status().enabled).toBe(true);
      expect(svc.authenticate({ serviceToken: "nope" })).toBe(false);
      const c = consumeDurableLedger("iso", dir);
      expect(c.ok).toBe(true);
      if (!c.ok) return;
      attemptId = c.record.attemptId;
      const signerOr = svc.asConstrainedSigner({
        serviceToken: "g1-throwaway-token",
      });
      expect("signTransferWithAuthorization" in signerOr).toBe(true);
      const signed = await (
        signerOr as Exclude<typeof signerOr, { ok: false }>
      ).signTransferWithAuthorization({
        attemptId: attemptId!,
        from: svc.status().sessionAddress!,
        quote: {
          chainId: 84532,
          token: policy.token,
          recipient: policy.recipient,
          amount: 1000n,
          validBeforeUnix: Math.floor(Date.now() / 1000) + 300,
          nonce: keccak256(toHex("g1")),
        },
      });
      expect(signed.ok).toBe(true);
      expect(svc.disable("g1_test_cleanup", { serviceToken: "g1-throwaway-token" })).toBe(
        true,
      );
      expect(svc.status().enabled).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
