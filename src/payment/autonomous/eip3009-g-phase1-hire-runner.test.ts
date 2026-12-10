import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { getAddress } from "viem";
import {
  createDurableLedger,
  readDurableLedger,
} from "./eip3009-session-durable-ledger.js";
import { createIsolatedSignerService } from "./eip3009-isolated-signer-service.js";
import { startSignerHttpService } from "./eip3009-signer-http-service.js";
import { createSignerHttpClient } from "./eip3009-signer-http-client.js";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_MAX_AMOUNT_ATOMIC,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.js";
import {
  runAutonomousEip3009Hire,
  selectAuthorizedExactOffer,
} from "./eip3009-autonomous-hire-runner.js";
import type { PaymentRequiredEnvelope } from "../x402-buyer/types.js";

function fixtureEnvelope(): PaymentRequiredEnvelope {
  return {
    x402Version: 2,
    resource: { url: G1_SERVICE_ENDPOINT, mimeType: "application/json" },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:84532",
        amount: "1000000",
        payTo: G1_APPROVED_RECIPIENT,
        maxTimeoutSeconds: 60,
        asset: G1_BASE_SEPOLIA_USDC,
        extra: { name: "USDC", version: "2" },
      },
      {
        scheme: "exact",
        network: "eip155:84532",
        amount: "1000",
        payTo: G1_APPROVED_RECIPIENT,
        maxTimeoutSeconds: 60,
        asset: G1_BASE_SEPOLIA_USDC,
        extra: { name: "USDC", version: "2" },
      },
      {
        scheme: "exact",
        network: "eip155:84532",
        amount: "100",
        payTo: G1_APPROVED_RECIPIENT,
        maxTimeoutSeconds: 604900,
        asset: G1_BASE_SEPOLIA_USDC,
        extra: {
          name: "GatewayWalletBatched",
          version: "1",
          verifyingContract: "0x0077777d7EBA4688BDeF3E311b846F25870A19B9",
        },
      },
    ],
  };
}

describe("D15.3-D4D-G Phase 1 hire runner (throwaway only)", () => {
  it("selects exactly one authorized offer by fields", () => {
    const sel = selectAuthorizedExactOffer(fixtureEnvelope());
    expect(sel.ok).toBe(true);
    if (sel.ok) {
      expect(sel.matchCount).toBe(1);
      expect(sel.offer.amount).toBe("1000");
      expect(sel.offer.index).toBe(1);
    }
  });

  it("dry-run succeeds once via HTTP constrained signer then fails closed on retry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d4dg-dry-"));
    const pk = generatePrivateKey();
    const account = privateKeyToAccount(pk);
    const sessionId = `throwaway_${Date.now().toString(16)}`;
    const now = Math.floor(Date.now() / 1000);
    const policy = {
      chainId: 84532,
      token: G1_BASE_SEPOLIA_USDC,
      recipient: G1_APPROVED_RECIPIENT,
      maxAmount: G1_MAX_AMOUNT_ATOMIC,
      expiresAtUnix: now + 1800,
      oneShot: true as const,
    };
    createDurableLedger({
      sessionId,
      policy,
      sessionAddress: account.address,
      dir,
    });

    const token = "throwaway-test-token-32chars-min";
    const http = await startSignerHttpService({
      privateKey: pk,
      serviceToken: token,
      policy,
      sessionId,
      ledgerDir: dir,
      activatedAtUnix: now,
    });
    try {
      const status = (await (
        await fetch(`http://127.0.0.1:${http.port}/status`)
      ).json()) as { armed?: boolean; sessionAddress?: string };
      expect(status.armed).toBe(true);
      expect(getAddress(status.sessionAddress as `0x${string}`)).toBe(
        getAddress(account.address),
      );
      expect(JSON.stringify(status)).not.toMatch(/private/i);
      expect(JSON.stringify(status)).not.toContain(token);

      const client = createSignerHttpClient({
        baseUrl: `http://127.0.0.1:${http.port}`,
        serviceToken: token,
      });

      const first = await runAutonomousEip3009Hire({
        mode: "dry_run_fixture",
        sessionId,
        sessionAddress: account.address,
        signer: client.asConstrainedSigner(),
        ledgerDir: dir,
        envelope: fixtureEnvelope(),
        disableSigner: async (reason) => {
          await client.disable(reason);
        },
      });
      expect(first.ok).toBe(true);
      expect(first.livePayment).toBe(false);
      expect(first.paidPostSubmitted).toBe(true);
      expect(first.ledgerState).toBe("completed");
      expect(readDurableLedger(sessionId, dir)?.state).toBe("completed");

      const second = await runAutonomousEip3009Hire({
        mode: "dry_run_fixture",
        sessionId,
        sessionAddress: account.address,
        signer: client.asConstrainedSigner(),
        ledgerDir: dir,
        envelope: fixtureEnvelope(),
      });
      expect(second.ok).toBe(false);
      expect(second.reason).toMatch(/session_not_active|completed/);
    } finally {
      await http.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses live_paid without confirm flag", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d4dg-liveblock-"));
    try {
      const pk = generatePrivateKey();
      const account = privateKeyToAccount(pk);
      const sessionId = `block_${Date.now().toString(16)}`;
      const now = Math.floor(Date.now() / 1000);
      createDurableLedger({
        sessionId,
        policy: {
          chainId: 84532,
          token: G1_BASE_SEPOLIA_USDC,
          recipient: G1_APPROVED_RECIPIENT,
          maxAmount: G1_MAX_AMOUNT_ATOMIC,
          expiresAtUnix: now + 600,
          oneShot: true,
        },
        sessionAddress: account.address,
        dir,
      });
      const svc = createIsolatedSignerService({
        privateKey: pk,
        serviceToken: "tokentokentokentoken",
        policy: {
          chainId: 84532,
          token: G1_BASE_SEPOLIA_USDC,
          recipient: G1_APPROVED_RECIPIENT,
          maxAmount: G1_MAX_AMOUNT_ATOMIC,
          expiresAtUnix: now + 600,
          oneShot: true,
        },
        getAttemptId: () => readDurableLedger(sessionId, dir)?.attemptId ?? null,
        requireConsumedAttempt: () =>
          readDurableLedger(sessionId, dir)?.state === "consumed",
      });
      const signer = svc.asConstrainedSigner({
        serviceToken: "tokentokentokentoken",
      });
      if ("ok" in signer && signer.ok === false) throw new Error("auth");
      const result = await runAutonomousEip3009Hire({
        mode: "live_paid",
        sessionId,
        sessionAddress: account.address,
        signer: signer as Exclude<typeof signer, { ok: false }>,
        ledgerDir: dir,
        envelope: fixtureEnvelope(),
        livePaidConfirm: false,
      });
      expect(result.ok).toBe(false);
      expect(result.reason).toBe("live_paid_not_confirmed");
      expect(readDurableLedger(sessionId, dir)?.state).toBe("active");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails closed when offer amount is wrong", () => {
    const env: PaymentRequiredEnvelope = {
      x402Version: 2,
      accepts: [
        {
          scheme: "exact",
          network: "eip155:84532",
          amount: "1000000",
          payTo: G1_APPROVED_RECIPIENT,
          maxTimeoutSeconds: 60,
          asset: G1_BASE_SEPOLIA_USDC,
          extra: { name: "USDC", version: "2" },
        },
      ],
    };
    const sel = selectAuthorizedExactOffer(env);
    expect(sel.ok).toBe(false);
  });
});
