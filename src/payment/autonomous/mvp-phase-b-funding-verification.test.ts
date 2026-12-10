import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, chmodSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateMvpOfflineSession,
  confirmMvpOnChainFunding,
  enableMvpLiveAutonomousSession,
  enableMvpOfflineAutonomousSession,
  mockFundMvpOfflineSession,
} from "./eip3009-mvp-offline-session.js";
import { setUsdcBalanceReaderForTests } from "./mvp-session-usdc-balance.js";
import { classifyFundingOutcome } from "./mvp-real-funding.js";
import {
  encodeTestTransferLog,
  PHASE_B_ONE_SHOT_LIMITS,
  PHASE_B_USDC,
  verifyPhaseBFunding,
} from "./mvp-phase-b-funding-verification.js";

describe("Phase B funding verification (offline)", () => {
  const owner = "0x2222222222222222222222222222222222222222" as const;
  const session = "0x1111111111111111111111111111111111111111" as const;

  it("exports Base Sepolia + official USDC + 0.001 ceiling one-shot limits", () => {
    expect(PHASE_B_ONE_SHOT_LIMITS.chainId).toBe(84532);
    expect(PHASE_B_ONE_SHOT_LIMITS.token.toLowerCase()).toBe(
      "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
    );
    expect(PHASE_B_ONE_SHOT_LIMITS.maxFundAtomic).toBe(1000n);
    expect(PHASE_B_ONE_SHOT_LIMITS.autoRetry).toBe(false);
    expect(PHASE_B_ONE_SHOT_LIMITS.autoRefill).toBe(false);
    expect(PHASE_B_ONE_SHOT_LIMITS.fallback).toBe(false);
  });

  it("accepts matching Transfer + success receipt + balance", () => {
    const res = verifyPhaseBFunding({
      chainId: 84532,
      tokenAddress: PHASE_B_USDC,
      sessionAddress: session,
      ownerAddress: owner,
      expectedAmountAtomic: 1000n,
      onChainSessionBalanceAtomic: 1000n,
      sessionMode: "live",
      fundingSource: "on_chain",
      receipt: {
        status: "0x1",
        transactionHash:
          "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        logs: [
          encodeTestTransferLog({
            from: owner,
            to: session,
            value: 1000n,
          }),
        ],
      },
    });
    expect(res.ok).toBe(true);
    expect(res.matchedTransfer?.value).toBe(1000n);
  });

  it("rejects receipt alone when Transfer destination differs", () => {
    const res = verifyPhaseBFunding({
      chainId: 84532,
      tokenAddress: PHASE_B_USDC,
      sessionAddress: session,
      ownerAddress: owner,
      expectedAmountAtomic: 1000n,
      onChainSessionBalanceAtomic: 1000n,
      receipt: {
        status: "0x1",
        logs: [
          encodeTestTransferLog({
            from: owner,
            to: "0x3333333333333333333333333333333333333333",
            value: 1000n,
          }),
        ],
      },
    });
    expect(res.ok).toBe(false);
    expect(res.checks.find((c) => c.id === "transfer_event")?.ok).toBe(false);
  });

  it("rejects wrong token even with success receipt and balance", () => {
    const res = verifyPhaseBFunding({
      chainId: 84532,
      tokenAddress: "0x0000000000000000000000000000000000000001",
      sessionAddress: session,
      ownerAddress: owner,
      expectedAmountAtomic: 1000n,
      onChainSessionBalanceAtomic: 1000n,
      receipt: {
        status: "0x1",
        logs: [
          encodeTestTransferLog({
            token: "0x0000000000000000000000000000000000000001",
            from: owner,
            to: session,
            value: 1000n,
          }),
        ],
      },
    });
    expect(res.ok).toBe(false);
    expect(res.checks.find((c) => c.id === "token_address")?.ok).toBe(false);
  });

  it("rejects pending/unknown and reverted receipts", () => {
    expect(
      verifyPhaseBFunding({
        chainId: 84532,
        tokenAddress: PHASE_B_USDC,
        sessionAddress: session,
        ownerAddress: owner,
        expectedAmountAtomic: 1000n,
        onChainSessionBalanceAtomic: 1000n,
        receipt: { status: null, logs: [] },
      }).checks.find((c) => c.id === "receipt_status")?.ok,
    ).toBe(false);
    expect(
      verifyPhaseBFunding({
        chainId: 84532,
        tokenAddress: PHASE_B_USDC,
        sessionAddress: session,
        ownerAddress: owner,
        expectedAmountAtomic: 1000n,
        onChainSessionBalanceAtomic: 1000n,
        receipt: { status: "0x0", logs: [] },
      }).checks.find((c) => c.id === "receipt_status")?.ok,
    ).toBe(false);
  });

  it("classifies MetaMask reject / insufficient / wrong network without retry", () => {
    expect(
      classifyFundingOutcome({ error: "User rejected the request. 4001" })
        .status,
    ).toBe("rejected");
    expect(
      classifyFundingOutcome({ error: "insufficient funds for transfer" })
        .status,
    ).toBe("insufficient");
    expect(
      classifyFundingOutcome({
        error: "Unrecognized chain. Wrong network unsupported for 84532",
      }).status,
    ).toBe("wrong_network");
  });
});

describe("Phase B runtime gates (offline harness, no public ops)", () => {
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
  let root = "";
  let productDir = "";

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "phase-b-gate-"));
    productDir = join(root, "product");
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    setUsdcBalanceReaderForTests(null);
  });

  afterEach(() => {
    setUsdcBalanceReaderForTests(null);
    if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
    else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
    if (prevReal == null) delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    else process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = prevReal;
    rmSync(root, { recursive: true, force: true });
  });

  it("real ops gate alone does not create or fund a session", () => {
    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    // Enabling the env var alone must not write a product session.
    expect(existsSync(join(productDir, "eip3009-session-product.json"))).toBe(
      false,
    );
  });

  it("offline mock funding cannot activate a live session", () => {
    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    enableMvpLiveAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
    });
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    expect(() =>
      mockFundMvpOfflineSession({ productDir, amountAtomic: 1000n }),
    ).toThrow(/mock_fund_refused_for_live_session/);
  });

  it("live activate requires on-chain funding source", async () => {
    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    const live = enableMvpLiveAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
    });
    setUsdcBalanceReaderForTests(async () => 1000n);
    await confirmMvpOnChainFunding({
      productDir,
      txHash:
        "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      expectedSessionAddress: live.record.sessionAddress!,
    });
    const armed = activateMvpOfflineSession({ productDir });
    expect(armed.ready).toBe(true);
    expect(armed.record.fundingSource).toBe("on_chain");
  });

  it("isolated state dir starts empty and can be chmod 0700", () => {
    const isolated = join(root, "isolated-runtime");
    mkdirSync(isolated, { recursive: true, mode: 0o700 });
    chmodSync(isolated, 0o700);
    expect(existsSync(isolated)).toBe(true);
    // No prior live session file.
    expect(existsSync(join(isolated, "eip3009-session-product.json"))).toBe(
      false,
    );
  });

  it("offline sessions remain separate from live gate", () => {
    const offline = enableMvpOfflineAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
    });
    expect(offline.offline).toBe(true);
    expect(offline.record.sessionMode).toBe("offline");
    mockFundMvpOfflineSession({ productDir, amountAtomic: 1000n });
    const active = activateMvpOfflineSession({ productDir });
    expect(active.ready).toBe(true);
    expect(active.record.fundingSource).toBe("mock");
  });
});
