/**
 * D12.3-B2-Fix — Offline EIP-712 serialize/verify root-cause reproduction.
 * NO_FRESH_JAMBO / NO_REAL_PAYMENT_SIGNING / NO_PAID_REQUEST.
 */

import { describe, expect, it } from "vitest";
import { hashTypedData, getAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  serializeTypedDataForEip1193,
  createBrowserTypedDataSignerBackend,
} from "../src/payment/execution-prep/browser-typed-data-signer.ts";
import {
  normalizeEip712TypedDataForVerify,
  verifyEip712PaymentSignature,
  Eip712SignatureVerifyError,
} from "../src/payment/execution-prep/eip712-signature-verify.ts";
import { fingerprintTypedData } from "../src/payment/execution-prep/browser-signing-session.ts";
import { createMockEip1193Provider } from "../src/ui/browser-wallet-eip1193.ts";
import { formatLiveAuthorizeFailure } from "../src/ui/live-authorize-failure.ts";
import type { TypedDataSignRequest } from "../src/payment/execution-prep/guarded-signer-adapter.ts";

const ASSET = getAddress("0x036CbD53842c5426634e7929541eC2318f3dCF7e");
const PAY_TO = getAddress("0x2B7B74C4d8d3B4f6c6f5F01b0c2d9b0b2b2d8C3A");

function buildTypedData(from: `0x${string}`): TypedDataSignRequest {
  return {
    domain: {
      name: "USDC",
      version: "2",
      chainId: 84532,
      verifyingContract: ASSET,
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
    primaryType: "TransferWithAuthorization",
    message: {
      from,
      to: PAY_TO,
      value: 1000n,
      validAfter: 0n,
      validBefore: 2_000_000_000n,
      nonce:
        "0x18e72942d59d9374653e0906c5c0fdf990015279df148997b3b78dcf70f96488",
    },
  };
}

describe("D12.3-B2-Fix canonical digest A=B=C=D", () => {
  it("wallet JSON serialize digest matches server verify normalize digest", () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const sdkOriginal = buildTypedData(account.address);
    // Simulate RSC/server-action bigint→string boundary (client received).
    const browserReceived = JSON.parse(
      JSON.stringify(sdkOriginal, (_k, v) =>
        typeof v === "bigint" ? v.toString() : v,
      ),
    ) as TypedDataSignRequest;

    const walletJson = serializeTypedDataForEip1193(browserReceived);
    const walletParsed = JSON.parse(walletJson) as {
      types: { EIP712Domain: unknown[]; TransferWithAuthorization: unknown[] };
      domain: { chainId: number };
      message: { value: string };
    };

    expect(walletParsed.types.EIP712Domain?.length).toBe(4);
    expect(typeof walletParsed.domain.chainId).toBe("number");
    expect(walletParsed.message.value).toBe("1000");

    const digestA = hashTypedData(
      normalizeEip712TypedDataForVerify(sdkOriginal),
    );
    const digestB = hashTypedData(
      normalizeEip712TypedDataForVerify(browserReceived),
    );
    const digestC = hashTypedData(
      normalizeEip712TypedDataForVerify(
        JSON.parse(walletJson) as TypedDataSignRequest,
      ),
    );
    const digestD = hashTypedData(
      normalizeEip712TypedDataForVerify(sdkOriginal),
    );

    expect(digestA).toBe(digestB);
    expect(digestB).toBe(digestC);
    expect(digestC).toBe(digestD);
    expect(fingerprintTypedData(sdkOriginal)).toBe(
      fingerprintTypedData(browserReceived),
    );
  });

  it("correct EOA signature verifies; wrong signer fails with recovered hint", async () => {
    const payer = privateKeyToAccount(generatePrivateKey());
    const other = privateKeyToAccount(generatePrivateKey());
    const typedData = buildTypedData(payer.address);
    const fp = fingerprintTypedData(typedData);

    const goodSig = await payer.signTypedData(
      normalizeEip712TypedDataForVerify(typedData),
    );
    const ok = await verifyEip712PaymentSignature({
      typedData,
      signature: goodSig,
      expectedPayer: payer.address,
      expectedTypedDataFingerprint: fp,
    });
    expect(ok.cryptoVerified).toBe(true);
    expect(ok.recoveredAddress.toLowerCase()).toBe(payer.address.toLowerCase());

    const badSig = await other.signTypedData(
      normalizeEip712TypedDataForVerify(typedData),
    );
    await expect(
      verifyEip712PaymentSignature({
        typedData,
        signature: badSig,
        expectedPayer: payer.address,
        expectedTypedDataFingerprint: fp,
      }),
    ).rejects.toMatchObject({
      code: "INVALID_SIGNATURE",
    });
    try {
      await verifyEip712PaymentSignature({
        typedData,
        signature: badSig,
        expectedPayer: payer.address,
        expectedTypedDataFingerprint: fp,
      });
    } catch (err) {
      expect(err).toBeInstanceOf(Eip712SignatureVerifyError);
      expect(String((err as Error).message)).toMatch(/recovered=/i);
      expect(String((err as Error).message)).toMatch(/≠ expected payer/i);
    }
  });

  it("mock EIP-1193 path: serialize → provider → verify against session typed-data", async () => {
    const payer = privateKeyToAccount(generatePrivateKey());
    const sessionTypedData = buildTypedData(payer.address);
    const fp = fingerprintTypedData(sessionTypedData);
    // Client receives RSC-serialized copy.
    const clientTd = JSON.parse(
      JSON.stringify(sessionTypedData, (_k, v) =>
        typeof v === "bigint" ? v.toString() : v,
      ),
    ) as TypedDataSignRequest;

    const provider = createMockEip1193Provider({
      accounts: [payer.address],
      chainId: 84532,
      signResponse: async (args) => {
        const raw = (args.params as unknown[])[1];
        const td =
          typeof raw === "string" ? JSON.parse(raw) : (raw as TypedDataSignRequest);
        return payer.signTypedData(normalizeEip712TypedDataForVerify(td));
      },
    });
    const backend = createBrowserTypedDataSignerBackend({
      provider,
      address: payer.address,
      getBoundChainId: () => 84532,
    });
    const signature = await backend.signTypedData(clientTd);
    const verified = await verifyEip712PaymentSignature({
      typedData: sessionTypedData,
      signature,
      expectedPayer: payer.address,
      expectedTypedDataFingerprint: fp,
    });
    expect(verified.cryptoVerified).toBe(true);
    expect(provider.signTypedDataCalls).toHaveLength(1);
    const callParams = provider.signTypedDataCalls[0]?.params;
    const sent = Array.isArray(callParams) ? callParams[1] : undefined;
    expect(typeof sent).toBe("string");
    expect(String(sent)).toContain("EIP712Domain");
  });
});

describe("D12.3-B2-Fix UI unpaid failure copy", () => {
  it("does not imply payment succeeded when verify fails", () => {
    const msg = formatLiveAuthorizeFailure(
      "EIP-712 crypto verify failed (INVALID_SIGNATURE): viem verifyTypedData returned false for expected payer",
      { walletSignatureReturned: true, paidRequests: 0 },
    );
    expect(msg).toMatch(/could not be verified/i);
    expect(msg).toMatch(/No payment request was submitted/i);
    expect(msg).not.toMatch(/settlement verified/i);
  });
});
