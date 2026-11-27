/**
 * D9.3-A — Final live execution readiness offline/closed-path tests.
 * NO_REAL_SIGNING / NO_LIVE_PAYMENT / NO_EXCEPTION_ACTIVATION.
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  encodeAbiParameters,
  encodeEventTopics,
  parseAbiItem,
  type Hex,
  type Log,
} from "viem";
import {
  assessPublicPayer,
  bindingKeyFor,
  buildDraftJamboExecutionProposal,
  CLOSED_LIVE_EXECUTION_GATE,
  compareOfferToJamboScope,
  createMockGuardedSignerAdapter,
  createOperatorControlledSignerAdapter,
  DRAFT_EXECUTION_PROPOSAL_LABEL,
  exclusiveCreateFile,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  openAttemptLedger,
  resetAttemptLedgerForTests,
  validateJamboDemoResponse,
  verifySettlementFixture,
  verifySettlementLiveReadonly,
} from "../src/payment/execution-prep/index.ts";
import { pinExactEip3009Offer } from "../src/payment/x402-buyer/index.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";

const envelope = JSON.parse(
  readFileSync(
    join(
      process.cwd(),
      "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
    ),
    "utf8",
  ),
) as PaymentRequiredEnvelope;

const pinned = pinExactEip3009Offer({
  offer: envelope.accepts[0]!,
  resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
});

describe("D9.3-A A1 exclusive approval-keyed reservation", () => {
  it("wx exclusive create fails closed on concurrent second create", () => {
    const dir = mkdtempSync(join(tmpdir(), "d93a-wx-"));
    const lock = join(dir, "lock");
    exclusiveCreateFile(lock, "one\n");
    expect(() => exclusiveCreateFile(lock, "two\n")).toThrow(/APPROVAL_LOCK_HELD/);
  });

  it("concurrent reserves for same approval+binding: exactly one wins", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d93a-ledger-"));
    const path = join(dir, "ledger.json");
    resetAttemptLedgerForTests(path);
    const ledger = openAttemptLedger(path);
    const base = {
      approvalFingerprint: "approval-concurrent-1",
      providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
      method: "GET" as const,
      endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      network: pinned.network,
      asset: pinned.asset,
      amountAtomic: pinned.amount,
      payTo: pinned.payTo,
    };
    const results = await Promise.allSettled([
      Promise.resolve().then(() =>
        ledger.reserve({ ...base, attemptId: "c1" }),
      ),
      Promise.resolve().then(() =>
        ledger.reserve({ ...base, attemptId: "c2" }),
      ),
      Promise.resolve().then(() =>
        ledger.reserve({ ...base, attemptId: "c3" }),
      ),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(2);
  });

  it("restart-safe: reopen ledger still sees reserved attempt and blocks re-reserve", () => {
    const dir = mkdtempSync(join(tmpdir(), "d93a-restart-"));
    const path = join(dir, "ledger.json");
    resetAttemptLedgerForTests(path);
    const ledger1 = openAttemptLedger(path);
    ledger1.reserve({
      attemptId: "r1",
      approvalFingerprint: "approval-restart",
      providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
      method: "GET",
      endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      network: pinned.network,
      asset: pinned.asset,
      amountAtomic: pinned.amount,
      payTo: pinned.payTo,
    });
    const ledger2 = openAttemptLedger(path);
    expect(ledger2.list()).toHaveLength(1);
    expect(ledger2.list()[0]!.status).toBe("reserved");
    expect(() =>
      ledger2.reserve({
        attemptId: "r2",
        approvalFingerprint: "approval-restart",
        providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
        method: "GET",
        endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
        network: pinned.network,
        asset: pinned.asset,
        amountAtomic: pinned.amount,
        payTo: pinned.payTo,
      }),
    ).toThrow(/APPROVAL_LOCK_HELD|BINDING/);
  });

  it("binding key includes approval fingerprint", () => {
    const a = bindingKeyFor({
      approvalFingerprint: "fp-aaaa-aaaa",
      providerKey: "p",
      method: "GET",
      endpointUrl: "https://x",
      network: "eip155:84532",
      asset: pinned.asset,
      amountAtomic: "1000",
      payTo: pinned.payTo,
    });
    const b = bindingKeyFor({
      approvalFingerprint: "fp-bbbb-bbbb",
      providerKey: "p",
      method: "GET",
      endpointUrl: "https://x",
      network: "eip155:84532",
      asset: pinned.asset,
      amountAtomic: "1000",
      payTo: pinned.payTo,
    });
    expect(a).not.toBe(b);
  });
});

describe("D9.3-A A2 operator-controlled signer gate", () => {
  it("injected operator backend still refuses while gate closed", async () => {
    let called = false;
    const adapter = createOperatorControlledSignerAdapter({
      pinned,
      gate: CLOSED_LIVE_EXECUTION_GATE,
      backend: {
        address: "0x2222222222222222222222222222222222222222",
        async signTypedData() {
          called = true;
          return "0x00" as `0x${string}`;
        },
      },
    });
    expect(adapter.kind).toBe("operator-controlled");
    expect(adapter.realSigningEnabled).toBe(false);
    await expect(
      adapter.signTypedData({
        domain: {
          name: "USDC",
          version: "2",
          chainId: 84532,
          verifyingContract: pinned.asset,
        },
        types: {},
        primaryType: "TransferWithAuthorization",
        message: { to: pinned.payTo, value: pinned.amount },
      }),
    ).rejects.toThrow(/GATE_CLOSED|closed/);
    expect(called).toBe(false);
  });

  it("mock signer still works offline", async () => {
    const adapter = createMockGuardedSignerAdapter({ pinned });
    const sig = await adapter.signTypedData({
      domain: {
        name: "USDC",
        version: "2",
        chainId: 84532,
        verifyingContract: pinned.asset,
      },
      types: {},
      primaryType: "TransferWithAuthorization",
      message: { to: pinned.payTo, value: pinned.amount },
    });
    expect(sig.startsWith("0x")).toBe(true);
  });
});

describe("D9.3-A A4 live-readonly settlement wiring (fixture client)", () => {
  it("verifies matching Transfer via injected receipt client", async () => {
    const transferAbi = parseAbiItem(
      "event Transfer(address indexed from, address indexed to, uint256 value)",
    );
    const topics = encodeEventTopics({
      abi: [transferAbi],
      eventName: "Transfer",
      args: {
        from: "0x1111111111111111111111111111111111111111",
        to: pinned.payTo,
      },
    }) as [Hex, ...Hex[]];
    const data = encodeAbiParameters([{ type: "uint256" }], [1000n]);
    const log = {
      address: pinned.asset,
      data,
      topics,
      blockHash:
        "0x1111111111111111111111111111111111111111111111111111111111111111" as Hex,
      blockNumber: 1n,
      logIndex: 0,
      transactionHash:
        "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Hex,
      transactionIndex: 0,
      removed: false,
    } satisfies Log;
    const client = {
      async getTransactionReceipt() {
        return {
          status: "success" as const,
          logs: [log],
        };
      },
    };
    const result = await verifySettlementLiveReadonly({
      client,
      txHash:
        "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      expected: {
        network: "eip155:84532",
        asset: pinned.asset,
        payTo: pinned.payTo,
        amountAtomic: "1000",
        attemptId: "d93a-settlement-attempt",
      },
    });
    expect(result.verified).toBe(true);
    expect(result.settlementClaimedByAgentHire).toBe(false);
    expect(result.source).toBe("live-readonly");
  });

  it("fixture path still never claims AgentHire settlement", () => {
    const r = verifySettlementFixture(
      {
        network: "eip155:84532",
        txHash:
          "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        status: "success",
        transfer: {
          asset: pinned.asset,
          from: "0x1111111111111111111111111111111111111111",
          to: pinned.payTo,
          amountAtomic: "1000",
        },
      },
      {
        network: "eip155:84532",
        asset: pinned.asset,
        payTo: pinned.payTo,
        amountAtomic: "1000",
      },
    );
    expect(r.verified).toBe(true);
    expect(r.settlementClaimedByAgentHire).toBe(false);
  });
});

describe("D9.3-A A5 tightened Jambo validation", () => {
  it("rejects HTML string and empty object", () => {
    expect(
      validateJamboDemoResponse({
        httpStatus: 200,
        body: "<html>nope</html>",
      }).ok,
    ).toBe(false);
    expect(
      validateJamboDemoResponse({ httpStatus: 200, body: {} }).ok,
    ).toBe(false);
  });

  it("accepts non-empty JSON object", () => {
    expect(
      validateJamboDemoResponse({
        httpStatus: 200,
        body: { demo: true },
        contentType: "application/json",
      }).ok,
    ).toBe(true);
  });
});

describe("D9.3-A A6 payer designation", () => {
  it("pending without address", async () => {
    const a = await assessPublicPayer({});
    expect(a.status).toBe("PAYER_DESIGNATION_PENDING");
  });

  it("designated with injected balance reader", async () => {
    const a = await assessPublicPayer({
      address: "0x3333333333333333333333333333333333333333",
      reader: {
        async getBalance() {
          return 1n;
        },
        async readContract() {
          return 2n;
        },
      },
    });
    expect(a.status).toBe("DESIGNATED_PUBLIC");
    if (a.status === "DESIGNATED_PUBLIC") {
      expect(a.ethWei).toBe("1");
      expect(a.usdcAtomic).toBe("2");
    }
  });
});

describe("D9.3-A A7/A8 scope compare + proposal label", () => {
  it("fresh historical offer matches Jambo scope", () => {
    const cmp = compareOfferToJamboScope(envelope.accepts[0]!);
    expect(cmp.ok).toBe(true);
    expect(cmp.materialChange).toBe(false);
  });

  it("proposal label exact", () => {
    const p = buildDraftJamboExecutionProposal();
    expect(p.label).toBe(DRAFT_EXECUTION_PROPOSAL_LABEL);
    expect(p.optionBActive).toBe(false);
    expect(p.liveExecutionGateOpen).toBe(false);
  });
});
