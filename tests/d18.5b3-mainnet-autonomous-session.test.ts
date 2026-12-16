/**
 * D18.5-B3 — Base Mainnet autonomous session pins.
 * Isolated. Throwaway key only for domain recovery.
 * No live seller call, no live session key, no funding transfer.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { keccak256, recoverTypedDataAddress, toHex } from "viem";
import { JSON_VALIDATION_ENDPOINT_URL } from "../src/adapters/agent402-json-validation.ts";
import { createIsolatedSignerService } from "../src/payment/autonomous/eip3009-isolated-signer-service.ts";
import { APPROVED_USDC_BY_NETWORK } from "../src/x402/challenge-types.ts";
import { selectAuthorizedExactOffer } from "../src/payment/autonomous/eip3009-autonomous-hire-runner.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";
import {
  readEip3009SessionProduct,
  writeEip3009SessionProduct,
} from "../src/payment/autonomous/eip3009-session-product-store.ts";
import {
  buildAuthorizedLiveHireEnvelope,
  fetchFreshLiveHireQuote,
  reviewLiveHireEnvelope,
} from "../src/payment/autonomous/mvp-live-hire-quote.ts";
import {
  resetMvpLiveHireInFlightForTests,
  runMvpLiveAutonomousHire,
} from "../src/payment/autonomous/mvp-live-autonomous-hire.ts";
import { buildUsdcTransferFundingTx } from "../src/payment/autonomous/mvp-real-funding.ts";
import { interpretHireServiceBody } from "../src/payment/autonomous/mvp-live-seller-result.ts";
import { MVP_LIVE_SPEND_CEILING_ATOMIC } from "../src/payment/autonomous/mvp-session-budget.ts";
import {
  AGENT402_MAINNET_PINS,
  AGENT402_PAY_TO,
  SEPOLIA_QUICKNODE_PINS,
  describeHireSessionNetwork,
  recordMatchesPins,
} from "../src/payment/autonomous/mvp-session-pins.ts";
import { classifyFundingOutcome } from "../src/payment/autonomous/mvp-real-funding.ts";
import {
  readSessionUsdcBalance,
  usdcBalanceTarget,
} from "../src/payment/autonomous/mvp-session-usdc-balance.ts";

const SESSION = "0x1111111111111111111111111111111111111111" as const;
const FROM = "0x2222222222222222222222222222222222222222" as const;

describe("mainnet autonomous session pins", () => {
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
  const prevPaid = process.env.AGENTHIRE_MVP_PAID_X402;
  let root = "";
  let productDir = "";

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mvp-mainnet-pins-"));
    productDir = join(root, "product");
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    delete process.env.AGENTHIRE_MVP_PAID_X402;
    resetMvpLiveHireInFlightForTests();
  });

  afterEach(() => {
    resetMvpLiveHireInFlightForTests();
    if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
    else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
    if (prevReal == null) delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    else process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = prevReal;
    if (prevPaid == null) delete process.env.AGENTHIRE_MVP_PAID_X402;
    else process.env.AGENTHIRE_MVP_PAID_X402 = prevPaid;
    rmSync(root, { recursive: true, force: true });
  });

  function arm(chainId: 8453 | 84532) {
    const now = Math.floor(Date.now() / 1000);
    return writeEip3009SessionProduct(
      {
        sessionId: "mvp_pin_test",
        status: "created",
        sessionAddress: SESSION,
        sessionMode: "live",
        fundingSource: "on_chain",
        fundingStatus: "funded_confirmed",
        signerRuntimeStatus: "armed",
        approvedFundingExposureAtomic: "1000",
        perHireMaximumAtomic: "1000",
        activatedAtUnix: now,
        expiresAtUnix: now + 3600,
        chainId,
      },
      productDir,
    );
  }

  it("stores chain 8453 or 84532 with the matching asset, recipient, and endpoint", () => {
    const mainnet = arm(8453);
    expect(mainnet.chainId).toBe(8453);
    expect(mainnet.networkLabel).toBe("Base Mainnet");
    expect(mainnet.asset.toLowerCase()).toBe(
      "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    );
    expect(mainnet.asset).toBe(APPROVED_USDC_BY_NETWORK["eip155:8453"]);
    expect(mainnet.allowedRecipient).toBe(AGENT402_PAY_TO);
    expect(mainnet.allowedServiceEndpoint).toBe(JSON_VALIDATION_ENDPOINT_URL);
    expect(recordMatchesPins(mainnet, AGENT402_MAINNET_PINS)).toBe(true);

    const sepolia = arm(84532);
    expect(sepolia.chainId).toBe(84532);
    expect(sepolia.networkLabel).toBe("Base Sepolia");
    expect(sepolia.asset).toBe(SEPOLIA_QUICKNODE_PINS.asset);
    expect(sepolia.allowedRecipient).toBe(SEPOLIA_QUICKNODE_PINS.recipient);
    expect(sepolia.allowedServiceEndpoint).toBe(SEPOLIA_QUICKNODE_PINS.endpoint);
    expect(recordMatchesPins(sepolia, AGENT402_MAINNET_PINS)).toBe(false);
  });

  it("keeps the 0.01 USDC ceiling and binds a quote to that network's USDC before any signature", async () => {
    expect(MVP_LIVE_SPEND_CEILING_ATOMIC).toBe(10000n);
    const mainnetEnvelope = buildAuthorizedLiveHireEnvelope({
      endpoint: AGENT402_MAINNET_PINS.endpoint,
      network: AGENT402_MAINNET_PINS.network,
      token: AGENT402_MAINNET_PINS.asset,
      payTo: AGENT402_MAINNET_PINS.recipient,
    });
    const ok = reviewLiveHireEnvelope(
      mainnetEnvelope,
      AGENT402_MAINNET_PINS.endpoint,
      AGENT402_MAINNET_PINS,
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.token).toBe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
      expect(ok.amountAtomic).toBe("1000");
      expect(ok.network).toBe("eip155:8453");
    }
    const sepoliaAsset = reviewLiveHireEnvelope(
      buildAuthorizedLiveHireEnvelope({
        endpoint: AGENT402_MAINNET_PINS.endpoint,
        network: "eip155:8453",
        token: SEPOLIA_QUICKNODE_PINS.asset,
        payTo: AGENT402_MAINNET_PINS.recipient,
      }),
      AGENT402_MAINNET_PINS.endpoint,
      AGENT402_MAINNET_PINS,
    );
    expect(sepoliaAsset.ok).toBe(false);
    if (!sepoliaAsset.ok) expect(sepoliaAsset.reason).toBe("quote_token_mismatch");
    expect(
      selectAuthorizedExactOffer(mainnetEnvelope, SEPOLIA_QUICKNODE_PINS).ok,
    ).toBe(false);

    const hireJson = { data: { name: "Alice" }, schema: { type: "object" } };
    let posted: string | null = null;
    const fetched = await fetchFreshLiveHireQuote({
      endpoint: AGENT402_MAINNET_PINS.endpoint,
      pins: AGENT402_MAINNET_PINS,
      requestBody: hireJson,
      fetchImpl: async (_url, init) => {
        posted = String(init?.body ?? "");
        return new Response(JSON.stringify(mainnetEnvelope), { status: 402 });
      },
    });
    expect(fetched.ok).toBe(true);
    expect(posted).toBe(JSON.stringify(hireJson));
    expect(JSON.parse(posted ?? "{}")).toEqual(hireJson);
  });

  it("refuses a hire when the session chain does not match the service, before any quote", async () => {
    arm(84532);
    let called = false;
    const res = await runMvpLiveAutonomousHire({
      productDir,
      serviceEndpoint: AGENT402_MAINNET_PINS.endpoint,
      requestBody: { data: { name: "Alice" }, schema: { type: "object" } },
      fetchImpl: async () => {
        called = true;
        throw new Error("quote_must_not_be_fetched");
      },
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("The active session is on Base Sepolia.");
    expect(res.paidPostSubmitted).toBe(false);
    expect(called).toBe(false);
  });

  it("exact-matches the Agent402 402 quote and stops before a signature when no key exists", async () => {
    arm(8453);
    process.env.AGENTHIRE_MVP_PAID_X402 = "YES";
    const hireJson = { data: { name: "Alice" }, schema: { type: "object" } };
    const envelope = buildAuthorizedLiveHireEnvelope({
      endpoint: AGENT402_MAINNET_PINS.endpoint,
      network: "eip155:8453",
      token: AGENT402_MAINNET_PINS.asset,
      payTo: AGENT402_MAINNET_PINS.recipient,
    });
    let posted: string | null = null;
    const res = await runMvpLiveAutonomousHire({
      productDir,
      serviceEndpoint: AGENT402_MAINNET_PINS.endpoint,
      methodLabel: "json-validate",
      requestBody: hireJson,
      balanceAtomic: 1000n,
      fetchImpl: async (_url, init) => {
        posted = String(init?.body ?? "");
        return new Response(JSON.stringify(envelope), { status: 402 });
      },
    });
    expect(posted).toBe(JSON.stringify(hireJson));
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("key_missing");
    expect(res.paidPostSubmitted).toBe(false);
    expect(res.quote && "ok" in res.quote && res.quote.ok).toBe(true);
  });

  it("rejects a mismatched quote before signature and does not treat a Sepolia balance as mainnet funding", async () => {
    arm(8453);
    process.env.AGENTHIRE_MVP_PAID_X402 = "YES";
    const res = await runMvpLiveAutonomousHire({
      productDir,
      serviceEndpoint: AGENT402_MAINNET_PINS.endpoint,
      requestBody: { data: {}, schema: { type: "object" } },
      balanceAtomic: 1000n,
      envelope: buildAuthorizedLiveHireEnvelope(),
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/quote_network_mismatch|quote_token_mismatch/);
    expect(res.paidPostSubmitted).toBe(false);

    const target = usdcBalanceTarget(8453);
    expect(target.chainId).toBe(8453);
    expect(target.chainName).toBe("base");
    expect(target.token).toBe(AGENT402_MAINNET_PINS.asset);
    expect(target.token).not.toBe(SEPOLIA_QUICKNODE_PINS.asset);
    expect(usdcBalanceTarget(84532).token).toBe(SEPOLIA_QUICKNODE_PINS.asset);
    const bal = await readSessionUsdcBalance({
      address: SESSION,
      chainId: 8453,
      reader: async () => 1000n,
    });
    expect(bal.chainId).toBe(8453);
    expect(bal.token).toBe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
    expect(bal.balanceAtomic).toBe(1000n);
  });

  it("funds on the session chain and keeps the QuickNode Sepolia path", async () => {
    const mainnetTx = buildUsdcTransferFundingTx({
      sessionId: "mvp_pin_test",
      sessionAddress: SESSION,
      amountAtomic: 1000n,
      from: FROM,
      chainId: 8453,
    });
    expect(mainnetTx.ok).toBe(true);
    if (mainnetTx.ok) {
      expect(mainnetTx.tx.chainId).toBe("0x2105");
      expect(mainnetTx.tx.to.toLowerCase()).toBe(
        "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      );
      expect(mainnetTx.noApproval).toBe(true);
      expect(mainnetTx.tx.data.toLowerCase()).not.toContain("095ea7b3");
    }
    const sepoliaTx = buildUsdcTransferFundingTx({
      sessionId: "mvp_pin_test",
      sessionAddress: SESSION,
      amountAtomic: 1000n,
      from: FROM,
    });
    expect(sepoliaTx.ok).toBe(true);
    if (sepoliaTx.ok) {
      expect(sepoliaTx.request.chainId).toBe(84532);
      expect(sepoliaTx.tx.chainId).toBe("0x14a34");
      expect(sepoliaTx.tx.to).toBe(SEPOLIA_QUICKNODE_PINS.asset);
    }

    arm(84532);
    process.env.AGENTHIRE_MVP_PAID_X402 = "YES";
    const quicknode = await runMvpLiveAutonomousHire({
      productDir,
      serviceEndpoint: SEPOLIA_QUICKNODE_PINS.endpoint,
      methodLabel: "eth_blockNumber",
      balanceAtomic: 1000n,
      envelope: buildAuthorizedLiveHireEnvelope(),
    });
    expect(quicknode.reason).toBe("key_missing");
    expect(quicknode.paidPostSubmitted).toBe(false);
    expect(quicknode.reason).not.toBe("The active session is on Base Sepolia.");

    arm(8453);
    const over = await runMvpLiveAutonomousHire({
      productDir,
      serviceEndpoint: AGENT402_MAINNET_PINS.endpoint,
      requestBody: { data: {}, schema: {} },
      chargeAmountAtomic: 10001n,
      fetchImpl: async () => {
        throw new Error("must_not_quote");
      },
    });
    expect(over.reason).toMatch(/charge_outside_live_ceiling/);
    expect(over.paidPostSubmitted).toBe(false);
  });

  it("keeps an Agent402 body as {valid, errors}", () => {
    expect(
      interpretHireServiceBody({
        body: { valid: false, errors: [{ path: "name" }] },
      }),
    ).toEqual({
      serviceResult: { valid: false, errors: [{ path: "name" }] },
      displayLabel: "false",
    });
    expect(
      interpretHireServiceBody({ body: { result: "0x10" } }),
    ).toBeNull();
    const raw = readEip3009SessionProduct(productDir);
    expect(raw.chainId).toBe(84532);
    writeFileSync(
      join(productDir, "eip3009-session-product.json"),
      `${JSON.stringify({
        ...arm(8453),
        asset: SEPOLIA_QUICKNODE_PINS.asset,
      })}\n`,
    );
    const drifted = readEip3009SessionProduct(productDir);
    expect(recordMatchesPins(drifted, AGENT402_MAINNET_PINS)).toBe(false);
  });

  it("accepts the real Agent402 multi-network quote on eip155:8453 and refuses a different network", async () => {
    const recorded = JSON.parse(
      readFileSync(
        "tests/fixtures/d94b/agent402-jsonvalidate-historical-challenge.json",
        "utf8",
      ),
    ) as PaymentRequiredEnvelope;
    const selected = selectAuthorizedExactOffer(recorded, AGENT402_MAINNET_PINS);
    expect(selected.ok).toBe(true);
    if (selected.ok) {
      expect(selected.matchCount).toBe(1);
      expect(selected.offer.network).toBe("eip155:8453");
      expect(selected.offer.extra.name).toBe("USD Coin");
      expect(selected.offer.asset.toLowerCase()).toBe(
        "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      );
    }
    const reviewed = reviewLiveHireEnvelope(
      recorded,
      AGENT402_MAINNET_PINS.endpoint,
      AGENT402_MAINNET_PINS,
    );
    expect(reviewed.ok).toBe(true);
    if (reviewed.ok) expect(reviewed.network).toBe("eip155:8453");

    const otherNetwork = reviewLiveHireEnvelope(
      buildAuthorizedLiveHireEnvelope({
        network: "eip155:137",
        token: AGENT402_MAINNET_PINS.asset,
        payTo: AGENT402_MAINNET_PINS.recipient,
      }),
      AGENT402_MAINNET_PINS.endpoint,
      AGENT402_MAINNET_PINS,
    );
    expect(otherNetwork.ok).toBe(false);
    if (!otherNetwork.ok) {
      expect(otherNetwork.reason).toBe("quote_network_mismatch");
    }

    arm(8453);
    process.env.AGENTHIRE_MVP_PAID_X402 = "YES";
    const hired = await runMvpLiveAutonomousHire({
      productDir,
      serviceEndpoint: AGENT402_MAINNET_PINS.endpoint,
      requestBody: { data: { name: "Alice" }, schema: { type: "object" } },
      balanceAtomic: 1000n,
      fetchImpl: async () =>
        new Response(JSON.stringify(recorded), { status: 402 }),
    });
    expect(hired.ok).toBe(false);
    expect(hired.reason).toBe("key_missing");
    expect(hired.paidPostSubmitted).toBe(false);
    expect(hired.reason).not.toBe("quote_refused:quote_network_mismatch");

    const wrongName = structuredClone(recorded);
    const mainnetOffer = wrongName.accepts?.find(
      (offer) => offer.network === "eip155:8453" && offer.scheme === "exact",
    );
    if (mainnetOffer?.extra && typeof mainnetOffer.extra === "object") {
      (mainnetOffer.extra as { name: string }).name = "USDC";
    }
    const refused = selectAuthorizedExactOffer(wrongName, AGENT402_MAINNET_PINS);
    expect(refused.ok).toBe(false);
  });

  it("signs Base Mainnet USDC under USD Coin and Sepolia under USDC", async () => {
    const types = {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    } as const;
    async function signedDomain(input: {
      readonly chainId: 8453 | 84532;
      readonly token: `0x${string}`;
      readonly recipient: `0x${string}`;
      readonly domainName: "USD Coin" | "USDC";
    }) {
      const privateKey = generatePrivateKey();
      const account = privateKeyToAccount(privateKey);
      const attemptId = "attempt_domain_isolated";
      const svc = createIsolatedSignerService({
        privateKey,
        serviceToken: "isolated-domain-test",
        policy: {
          chainId: input.chainId,
          token: input.token,
          recipient: input.recipient,
          maxAmount: 1000n,
          expiresAtUnix: Math.floor(Date.now() / 1000) + 600,
          oneShot: true,
        },
        getAttemptId: () => attemptId,
        requireConsumedAttempt: () => true,
      });
      const signer = svc.asConstrainedSigner({
        serviceToken: "isolated-domain-test",
      });
      expect("signTransferWithAuthorization" in signer).toBe(true);
      if (!("signTransferWithAuthorization" in signer)) return;
      const nonce = keccak256(toHex(`domain-${input.chainId}`));
      const validBeforeUnix = Math.floor(Date.now() / 1000) + 120;
      const signed = await signer.signTransferWithAuthorization({
        attemptId,
        from: account.address,
        validAfterUnix: 0,
        quote: {
          chainId: input.chainId,
          token: input.token,
          recipient: input.recipient,
          amount: 1000n,
          validBeforeUnix,
          nonce,
        },
      });
      expect(signed.ok).toBe(true);
      if (!signed.ok) return;
      const message = {
        from: account.address,
        to: input.recipient,
        value: 1000n,
        validAfter: 0n,
        validBefore: BigInt(validBeforeUnix),
        nonce,
      };
      const recovered = await recoverTypedDataAddress({
        domain: {
          name: input.domainName,
          version: "2",
          chainId: input.chainId,
          verifyingContract: input.token,
        },
        types,
        primaryType: "TransferWithAuthorization",
        message,
        signature: signed.signature,
      });
      expect(recovered).toBe(account.address);
      const otherName = input.domainName === "USD Coin" ? "USDC" : "USD Coin";
      const wrong = await recoverTypedDataAddress({
        domain: {
          name: otherName,
          version: "2",
          chainId: input.chainId,
          verifyingContract: input.token,
        },
        types,
        primaryType: "TransferWithAuthorization",
        message,
        signature: signed.signature,
      });
      expect(wrong).not.toBe(account.address);
    }

    expect(AGENT402_MAINNET_PINS.eip712Name).toBe("USD Coin");
    expect(SEPOLIA_QUICKNODE_PINS.eip712Name).toBe("USDC");
    await signedDomain({
      chainId: 8453,
      token: AGENT402_MAINNET_PINS.asset,
      recipient: AGENT402_MAINNET_PINS.recipient,
      domainName: "USD Coin",
    });
    await signedDomain({
      chainId: 84532,
      token: SEPOLIA_QUICKNODE_PINS.asset,
      recipient: SEPOLIA_QUICKNODE_PINS.recipient,
      domainName: "USDC",
    });
  });

  it("keeps a funded mainnet session on Base Mainnet through a later write", () => {
    arm(8453);
    const activated = writeEip3009SessionProduct(
      {
        signerRuntimeStatus: "armed",
        fundingStatus: "funded_confirmed",
        fundingSource: "on_chain",
        remainingSessionBalanceLabel:
          "On-chain funded — 0.001 USDC (Base Mainnet)",
      },
      productDir,
    );
    expect(activated.chainId).toBe(8453);
    expect(activated.networkLabel).toBe("Base Mainnet");
    expect(activated.asset.toLowerCase()).toBe(
      "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    );
    expect(activated.allowedServiceEndpoint).toBe(JSON_VALIDATION_ENDPOINT_URL);
  });

  it("shows Base Mainnet on the hire screen when the armed session matches Agent402", () => {
    const mainnet = describeHireSessionNetwork({
      ready: true,
      serviceNetwork: "eip155:8453",
      record: {
        chainId: 8453,
        sessionId: "mvp_pin_test",
        sessionAddress: SESSION,
      },
    });
    expect(mainnet.tone).toBe("ready");
    expect(mainnet.networkLabel).toBe("Base Mainnet");

    const sepoliaOnMainnet = describeHireSessionNetwork({
      ready: true,
      serviceNetwork: "eip155:8453",
      record: {
        chainId: 84532,
        sessionId: "mvp_pin_test",
        sessionAddress: SESSION,
      },
    });
    expect(sepoliaOnMainnet.tone).toBe("mismatch");
    expect(sepoliaOnMainnet.lead).toBe(
      "The active session is on Base Sepolia.",
    );

    const quicknode = describeHireSessionNetwork({
      ready: true,
      serviceNetwork: "eip155:84532",
      record: {
        chainId: 84532,
        sessionId: "mvp_pin_test",
        sessionAddress: SESSION,
      },
    });
    expect(quicknode.tone).toBe("ready");
    expect(quicknode.networkLabel).toBe("Base Sepolia");
  });

  it("renders the session card and fund check from the stored chain", () => {
    const page = readFileSync(
      "components/AutonomousPaymentsPage.tsx",
      "utf8",
    );
    expect(page).toMatch(/data-testid="ap-network"/);
    expect(page).toMatch(/view\?\.record\.chainId === 8453/);
    expect(page).toMatch(/\{sessionNetworkLabel\}/);
    expect(page).not.toMatch(
      /data-testid="ap-network"[\s\S]{0,120}Base Sepolia/,
    );
    const wizard = readFileSync(
      "components/AutonomousSetupWizard.tsx",
      "utf8",
    );
    expect(wizard).toMatch(/to: fundAsset/);
    expect(wizard).not.toMatch(/0x036CbD53842c5426634e7929541eC2318f3dCF7e/);
    const strip = readFileSync(
      "components/HireSessionContextStrip.tsx",
      "utf8",
    );
    expect(strip).toMatch(/describeHireSessionNetwork/);
    expect(strip).not.toMatch(/Network Base Sepolia\./);
    expect(
      classifyFundingOutcome({
        receiptStatus: "success",
        chainId: 8453,
      }).message,
    ).toBe("Funding confirmed on Base Mainnet.");
    expect(
      classifyFundingOutcome({ receiptStatus: "success" }).message,
    ).toBe("Funding confirmed on Base Sepolia.");
  });
});
