/**
 * D12.1 — Browser EIP-1193 wallet + guarded typed-data signer tests.
 * Mock EIP-1193 only. NO_REAL_WALLET_SIGNING / NO_PAYMENT / GATE_CLOSED.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assessBrowserPaymentSigningAvailability,
  createBrowserTypedDataSignerBackend,
  createGuardedBrowserTypedDataSigner,
  serializeTypedDataForEip1193,
} from "../src/payment/execution-prep/browser-typed-data-signer.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  createOperatorControlledSignerAdapter,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  validateEip3009TypedDataForPin,
  type LiveExecutionGate,
} from "../src/payment/execution-prep/index.ts";
import {
  pinExactEip3009Offer,
} from "../src/payment/x402-buyer/index.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";
import { sanitizeClientApplicationHirePayload } from "../src/ui/application-hire-boundary.ts";
import {
  createBrowserWalletController,
  createMockEip1193Provider,
  detectBrowserEthereum,
  isJamboPaymentNetworkReady,
  JAMBO_SEPOLIA_CHAIN_ID,
  JAMBO_SEPOLIA_CHAIN_ID_HEX,
  parseEip1193ChainId,
} from "../src/ui/browser-wallet-eip1193.ts";
import {
  createMockWalletController,
  runMockBrowserJamboExecution,
} from "../src/ui/browser-wallet-mock.ts";
import { actionStartApplicationHire } from "../src/ui/application-hire-actions.ts";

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

const payer = "0x1111111111111111111111111111111111111111" as const;

function matchingTypedData(overrides?: {
  readonly chainId?: number;
  readonly to?: string;
  readonly value?: string | bigint;
  readonly from?: string;
  readonly verifyingContract?: string;
  readonly primaryType?: string;
}) {
  return {
    domain: {
      name: String(pinned.extra.name ?? "USDC"),
      version: String(pinned.extra.version ?? "2"),
      chainId: overrides?.chainId ?? 84532,
      verifyingContract: overrides?.verifyingContract ?? pinned.asset,
    },
    types: {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: overrides?.primaryType ?? "TransferWithAuthorization",
    message: {
      from: overrides?.from ?? payer,
      to: overrides?.to ?? pinned.payTo,
      value: overrides?.value ?? pinned.amount,
      validAfter: 0n,
      validBefore: 2n ** 53n,
      nonce:
        "0x0000000000000000000000000000000000000000000000000000000000000001",
    },
  };
}

describe("D12.1 A — EIP-1193 adapter lifecycle", () => {
  it("detects SSR / missing provider without prompting", () => {
    expect(detectBrowserEthereum(null).reason).toBe("ssr");
    expect(detectBrowserEthereum({}).available).toBe(false);
    const provider = createMockEip1193Provider();
    expect(detectBrowserEthereum({ ethereum: provider }).available).toBe(true);
  });

  it("parses Base Sepolia chain id hex 0x14a34", () => {
    expect(parseEip1193ChainId(JAMBO_SEPOLIA_CHAIN_ID_HEX)).toBe(84532);
    expect(parseEip1193ChainId("84532")).toBe(84532);
  });

  it("connects explicitly, tracks account/chain, and app-disconnects", async () => {
    const provider = createMockEip1193Provider({
      accounts: [payer],
      chainId: JAMBO_SEPOLIA_CHAIN_ID,
    });
    const wallet = createBrowserWalletController({ provider });
    expect(wallet.snapshot().state).toBe("disconnected");

    const connected = await wallet.connect();
    expect(connected.state).toBe("connected");
    expect(connected.account).toBe(payer.toLowerCase());
    expect(connected.chainId).toBe(84532);
    expect(connected.caip2).toBe("eip155:84532");
    expect(connected.jamboNetworkReady).toBe(true);
    expect(connected.synthetic).toBe(false);
    expect(isJamboPaymentNetworkReady(connected)).toBe(true);

    const methods = provider.calls.map((c) => c.method);
    expect(methods).toContain("eth_requestAccounts");
    expect(methods).toContain("eth_chainId");
    expect(methods).not.toContain("wallet_switchEthereumChain");

    const disconnected = wallet.disconnect();
    expect(disconnected.state).toBe("disconnected");
    expect(disconnected.account).toBeNull();
    wallet.dispose();
  });

  it("records rejection and wrong-network without auto-switch", async () => {
    const rejectProvider = createMockEip1193Provider({ rejectConnect: true });
    const rejectedWallet = createBrowserWalletController({
      provider: rejectProvider,
    });
    const rejected = await rejectedWallet.connect();
    expect(rejected.state).toBe("rejected");
    rejectedWallet.dispose();

    const wrong = createMockEip1193Provider({
      accounts: [payer],
      chainId: 8453,
    });
    const wallet = createBrowserWalletController({ provider: wrong });
    const snap = await wallet.connect();
    expect(snap.state).toBe("wrong-network");
    expect(snap.jamboNetworkReady).toBe(false);
    expect(isJamboPaymentNetworkReady(snap)).toBe(false);
    expect(
      wrong.calls.some((c) => c.method === "wallet_switchEthereumChain"),
    ).toBe(false);
    wallet.dispose();
  });

  it("reacts to accountsChanged / chainChanged listeners", async () => {
    const provider = createMockEip1193Provider({
      accounts: [payer],
      chainId: 84532,
    });
    const wallet = createBrowserWalletController({ provider });
    await wallet.connect();
    provider.setChainId(8453);
    expect(wallet.snapshot().state).toBe("wrong-network");
    provider.setChainId(84532);
    expect(wallet.snapshot().state).toBe("connected");
    provider.setAccounts([]);
    expect(wallet.snapshot().state).toBe("disconnected");
    wallet.dispose();
  });
});

describe("D12.1 B — guarded typed-data signer", () => {
  it("serializes bigint fields safely for eth_signTypedData_v4", () => {
    const req = matchingTypedData({ value: 1000n });
    const json = serializeTypedDataForEip1193(req);
    const parsed = JSON.parse(json) as {
      message: { value: string; validAfter: string };
    };
    expect(parsed.message.value).toBe("1000");
    expect(parsed.message.validAfter).toBe("0");
    expect(json).toContain("TransferWithAuthorization");
  });

  it("CLOSED gate never reaches provider eth_signTypedData_v4", async () => {
    const provider = createMockEip1193Provider({ accounts: [payer] });
    const backend = createBrowserTypedDataSignerBackend({
      provider,
      address: payer,
      getBoundChainId: () => 84532,
    });
    const adapter = createGuardedBrowserTypedDataSigner({
      pinned,
      backend,
      gate: CLOSED_LIVE_EXECUTION_GATE,
      expectedPayer: payer,
    });

    await expect(adapter.signTypedData(matchingTypedData())).rejects.toThrow(
      /GATE_CLOSED|closed/i,
    );
    expect(provider.signTypedDataCalls).toHaveLength(0);
    expect(backend.providerSignInvocations()).toBe(0);
    expect(adapter.realSigningEnabled).toBe(false);
  });

  it("operator-controlled composition also blocks provider when gate closed", async () => {
    const provider = createMockEip1193Provider({ accounts: [payer] });
    const backend = createBrowserTypedDataSignerBackend({
      provider,
      address: payer,
      getBoundChainId: () => 84532,
    });
    const adapter = createOperatorControlledSignerAdapter({
      pinned,
      backend,
      gate: CLOSED_LIVE_EXECUTION_GATE,
    });
    await expect(adapter.signTypedData(matchingTypedData())).rejects.toThrow(
      /GATE_CLOSED|closed/i,
    );
    expect(provider.signTypedDataCalls).toHaveLength(0);
  });

  it("rejects wrong token / recipient / amount / chain / primary type before provider", async () => {
    const provider = createMockEip1193Provider({ accounts: [payer] });
    const backend = createBrowserTypedDataSignerBackend({
      provider,
      address: payer,
      getBoundChainId: () => 84532,
    });
    // Open gate only to prove validation still blocks provider.
    const openGate: LiveExecutionGate = {
      open: true,
      reason: "test-only local gate — not product default",
      optionBActive: false,
      realSigningAuthorized: true,
      livePaymentAuthorized: true,
    };
    const adapter = createGuardedBrowserTypedDataSigner({
      pinned,
      backend,
      gate: openGate,
      expectedPayer: payer,
    });

    await expect(
      adapter.signTypedData(matchingTypedData({ to: "0x0000000000000000000000000000000000000001" })),
    ).rejects.toThrow(/payTo|to/i);
    await expect(
      adapter.signTypedData(matchingTypedData({ value: "999" })),
    ).rejects.toThrow(/amount|value/i);
    await expect(
      adapter.signTypedData(
        matchingTypedData({
          verifyingContract: "0x00000000000000000000000000000000000000aa",
        }),
      ),
    ).rejects.toThrow(/verifyingContract|asset/i);
    await expect(
      adapter.signTypedData(matchingTypedData({ chainId: 8453 })),
    ).rejects.toThrow(/chainId/i);
    await expect(
      adapter.signTypedData(matchingTypedData({ primaryType: "Permit" })),
    ).rejects.toThrow(/TransferWithAuthorization|primaryType/i);

    expect(provider.signTypedDataCalls).toHaveLength(0);
  });

  it("wrong bound chain refuses before provider even with open gate", async () => {
    const provider = createMockEip1193Provider({ accounts: [payer] });
    const backend = createBrowserTypedDataSignerBackend({
      provider,
      address: payer,
      getBoundChainId: () => 8453,
    });
    const openGate: LiveExecutionGate = {
      open: true,
      reason: "test-only",
      optionBActive: false,
      realSigningAuthorized: true,
      livePaymentAuthorized: true,
    };
    const adapter = createGuardedBrowserTypedDataSigner({
      pinned,
      backend,
      gate: openGate,
      expectedPayer: payer,
    });
    await expect(adapter.signTypedData(matchingTypedData())).rejects.toThrow(
      /CHAIN_MISMATCH|chain/i,
    );
    expect(provider.signTypedDataCalls).toHaveLength(0);
  });

  it("with open test gate + matching request, provider receives eth_signTypedData_v4 once", async () => {
    const provider = createMockEip1193Provider({
      accounts: [payer],
      signResponse: ("0x" + "ab".repeat(65)) as `0x${string}`,
    });
    const backend = createBrowserTypedDataSignerBackend({
      provider,
      address: payer,
      getBoundChainId: () => 84532,
    });
    const openGate: LiveExecutionGate = {
      open: true,
      reason: "test-only local gate — not product default",
      optionBActive: false,
      realSigningAuthorized: true,
      livePaymentAuthorized: true,
    };
    const adapter = createGuardedBrowserTypedDataSigner({
      pinned,
      backend,
      gate: openGate,
      expectedPayer: payer,
    });
    const sig = await adapter.signTypedData(matchingTypedData());
    expect(sig.startsWith("0x")).toBe(true);
    expect(provider.signTypedDataCalls).toHaveLength(1);
    expect(provider.signTypedDataCalls[0]?.method).toBe("eth_signTypedData_v4");
    const params = provider.signTypedDataCalls[0]?.params as unknown[];
    expect(String(params?.[0]).toLowerCase()).toBe(payer.toLowerCase());
    const body = JSON.parse(String(params?.[1])) as {
      primaryType: string;
      message: { value: string };
    };
    expect(body.primaryType).toBe("TransferWithAuthorization");
    expect(body.message.value).toBe(pinned.amount);
  });

  it("validateEip3009TypedDataForPin still protects pin fields", () => {
    expect(() =>
      validateEip3009TypedDataForPin(
        pinned,
        matchingTypedData({ value: "1" }),
      ),
    ).toThrow(/amount|value/i);
  });
});

describe("D12.1 C — UI / product / security regressions", () => {
  it("signing availability stays closed and paymentReady false when connected", () => {
    const closed = assessBrowserPaymentSigningAvailability({
      gate: CLOSED_LIVE_EXECUTION_GATE,
      walletConnected: true,
      jamboNetworkReady: true,
    });
    expect(closed.canPromptWallet).toBe(false);
    expect(closed.paymentReady).toBe(false);
    expect(closed.liveGateOpen).toBe(false);
    expect(closed.code).toBe("GATE_CLOSED");
  });

  it("client cannot inject paymentReady / liveGateOpen / optionBActive", () => {
    const sanitized = sanitizeClientApplicationHirePayload({
      text: "Run the Jambo Base Sepolia protocol demo",
      paymentReady: true,
      liveGateOpen: true,
      optionBActive: true,
    });
    expect(sanitized.rejectedClientFields).toEqual(
      expect.arrayContaining([
        "paymentReady",
        "liveGateOpen",
        "optionBActive",
      ]),
    );
  });

  it("mock wallet path still works offline and stays labeled mock", async () => {
    const hire = await actionStartApplicationHire({
      text: "Prepare a Jambo Base Sepolia protocol demo hire",
      preferredNetwork: "eip155:84532",
      mode: "scripted",
      scriptedScenario: "protocol-demo",
    });
    expect(hire.ok).toBe(true);
    if (!hire.ok) return;
    const wallet = createMockWalletController();
    await wallet.connect();
    const ok = await runMockBrowserJamboExecution({
      view: hire.view,
      wallet,
      userApprovedPayment: true,
    });
    expect(ok.labeledMock).toBe(true);
    expect(ok.realSigningPerformed).toBe(false);
    expect(ok.livePaymentSubmitted).toBe(false);
    expect(ok.liveGateOpen).toBe(false);
    expect(ok.paymentReady).toBe(false);
  });

  it("CLOSED_LIVE_EXECUTION_GATE remains closed and Option B inactive", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.optionBActive).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.realSigningAuthorized).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.livePaymentAuthorized).toBe(false);
    expect(JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic).toBe("1000");
    expect(JAMBO_SEPOLIA_SMOKE_SCOPE.network).toBe("eip155:84532");
  });

  it("wire-casing pin fields remain present on pinned offer", () => {
    expect(pinned.wireAsset).toBeTruthy();
    expect(pinned.wirePayTo).toBeTruthy();
    expect(pinned.wireAsset).not.toBe("");
    expect(pinned.wirePayTo).not.toBe("");
  });
});
