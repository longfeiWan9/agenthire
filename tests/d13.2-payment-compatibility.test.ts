/**
 * D13.2 — Controlled differential signing: operator-style vs browser-serialize path.
 * ISOLATED_TEST_SIGNING / NO_LIVE_PAYMENT / NO_SECRET_ACCESS.
 * Mock EIP-1193 isolates the serialize boundary only — not a real extension wallet test.
 * R1 already covered the real browser wallet.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  getAddress,
  hashTypedData,
  parseErc6492Signature,
  parseSignature,
  recoverTypedDataAddress,
  verifyTypedData,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ExactEvmScheme } from "@x402/evm";
import {
  serializeTypedDataForEip1193,
  createBrowserTypedDataSignerBackend,
} from "../src/payment/execution-prep/browser-typed-data-signer.ts";
import { normalizeEip712TypedDataForVerify } from "../src/payment/execution-prep/eip712-signature-verify.ts";
import { createMockEip1193Provider } from "../src/ui/browser-wallet-eip1193.ts";
import type { TypedDataSignRequest } from "../src/payment/execution-prep/guarded-signer-adapter.ts";

const ASSET = getAddress("0x036CbD53842c5426634e7929541eC2318f3dCF7e");
const PAY_TO = getAddress("0x2B7B74C4d8d3B4f6c6f5F01b0c2d9b0b2b2d8C3A");
const EVIDENCE_DIR = join(process.cwd(), "docs/day13/evidence/d132");
const SHARED_NONCE =
  "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;

function fingerprintHex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function buildTypedData(
  from: `0x${string}`,
  nonce: `0x${string}`,
): TypedDataSignRequest {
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
      nonce,
    },
  };
}

/** Facilitator ExactEvmScheme path: ECDSA when hex body length === 130; v = v ?? yParity+27. */
function facilitatorDecode(sig: `0x${string}`) {
  const { signature } = parseErc6492Signature(sig);
  const bodyLen = signature.startsWith("0x")
    ? signature.length - 2
    : signature.length;
  const isECDSA = bodyLen === 130;
  if (!isECDSA) {
    return {
      isECDSA: false as const,
      bodyLen,
      wouldCallBytesOverload: true,
    };
  }
  const parsed = parseSignature(signature);
  const v =
    parsed.v !== undefined ? Number(parsed.v) : Number(parsed.yParity) + 27;
  return {
    isECDSA: true as const,
    bodyLen,
    v,
    yParity: parsed.yParity,
    rPresent: typeof parsed.r === "string",
    sPresent: typeof parsed.s === "string",
    wouldCallVrsOverload: true,
    facilitatorWouldTreatAsEcdsa: true,
  };
}

function summarizeSdkPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object") return { type: typeof payload };
  const p = payload as Record<string, unknown>;
  const accepted = (p.accepted ?? p) as Record<string, unknown>;
  const inner = (p.payload ?? p) as Record<string, unknown>;
  const auth = inner.authorization as Record<string, unknown> | undefined;
  const sig =
    typeof inner.signature === "string"
      ? (inner.signature as `0x${string}`)
      : null;
  return {
    x402Version: p.x402Version ?? null,
    acceptedKeys: accepted && typeof accepted === "object" ? Object.keys(accepted) : [],
    authorization: auth
      ? {
          from: auth.from,
          to: auth.to,
          value: String(auth.value),
          validAfter: String(auth.validAfter),
          validBefore: String(auth.validBefore),
          noncePresent: typeof auth.nonce === "string",
          fieldTypes: {
            value: typeof auth.value,
            validAfter: typeof auth.validAfter,
            validBefore: typeof auth.validBefore,
            nonce: typeof auth.nonce,
          },
        }
      : null,
    signatureFingerprint: sig ? fingerprintHex(sig) : null,
    facilitatorDecode: sig ? facilitatorDecode(sig) : null,
  };
}

describe("D13.2 operator vs browser-serialize compatibility", () => {
  it("same identity+nonce: digests equal; both recover; facilitator ECDSA-decodeable; SDK payloads aligned", async () => {
    const privateKey = generatePrivateKey();
    const account = privateKeyToAccount(privateKey);
    const td = buildTypedData(account.address, SHARED_NONCE);
    const norm = normalizeEip712TypedDataForVerify(td);

    // Path A — operator-style: LocalAccount.signTypedData (same as OperatorSignerBackend)
    const digestA = hashTypedData(norm);
    const sigA = await account.signTypedData(norm);
    const recoveredA = await recoverTypedDataAddress({
      ...norm,
      signature: sigA,
    });
    const verifyA = await verifyTypedData({
      ...norm,
      address: account.address,
      signature: sigA,
    });

    // Path B — browser serialize → mock EIP-1193 → LocalAccount signs wallet JSON
    const provider = createMockEip1193Provider({
      accounts: [account.address],
      chainId: 84532,
      signResponse: async (args) => {
        const raw = (args.params as unknown[])[1];
        const parsed =
          typeof raw === "string" ? JSON.parse(raw) : (raw as TypedDataSignRequest);
        return account.signTypedData(normalizeEip712TypedDataForVerify(parsed));
      },
    });
    const browserBackend = createBrowserTypedDataSignerBackend({
      provider,
      address: account.address,
      getBoundChainId: () => 84532,
    });
    const clientTd = JSON.parse(
      JSON.stringify(td, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
    ) as TypedDataSignRequest;
    const walletJson = serializeTypedDataForEip1193(clientTd);
    const digestB = hashTypedData(
      normalizeEip712TypedDataForVerify(JSON.parse(walletJson)),
    );
    const sigB = await browserBackend.signTypedData(clientTd);
    const recoveredB = await recoverTypedDataAddress({
      ...norm,
      signature: sigB,
    });
    const verifyB = await verifyTypedData({
      ...norm,
      address: account.address,
      signature: sigB,
    });

    expect(digestA).toBe(digestB);
    expect(verifyA).toBe(true);
    expect(verifyB).toBe(true);
    expect(recoveredA.toLowerCase()).toBe(account.address.toLowerCase());
    expect(recoveredB.toLowerCase()).toBe(account.address.toLowerCase());

    const decodeA = facilitatorDecode(sigA);
    const decodeB = facilitatorDecode(sigB);
    expect(decodeA.isECDSA).toBe(true);
    expect(decodeB.isECDSA).toBe(true);
    if (decodeA.isECDSA && decodeB.isECDSA) {
      expect(decodeA.v).toBeGreaterThanOrEqual(27);
      expect(decodeA.v).toBeLessThanOrEqual(28);
      expect(decodeB.v).toBeGreaterThanOrEqual(27);
      expect(decodeB.v).toBeLessThanOrEqual(28);
    }

    // Same nonce + deterministic ECDSA → byte-identical signatures expected for same key/digest
    expect(sigA).toBe(sigB);

    // SDK ExactEvmScheme.createPaymentPayload — distinct nonces (SDK createNonce) to avoid artificial reuse
    const requirements = {
      scheme: "exact",
      network: "eip155:84532",
      amount: "1000",
      // some SDK shapes use maxAmountRequired; ExactEvmScheme EIP-3009 uses amount
      payTo: PAY_TO,
      maxTimeoutSeconds: 300,
      asset: ASSET,
      extra: { name: "USDC", version: "2" },
      resource: "https://example.invalid/d13.2",
      description: "d13.2 isolated",
      mimeType: "application/json",
    };

    const schemeOp = new ExactEvmScheme({
      address: account.address,
      async signTypedData(params: TypedDataSignRequest) {
        return account.signTypedData(normalizeEip712TypedDataForVerify(params));
      },
    });
    const schemeBr = new ExactEvmScheme({
      address: account.address,
      async signTypedData(params: TypedDataSignRequest) {
        const client = JSON.parse(
          JSON.stringify(params, (_k, v) =>
            typeof v === "bigint" ? v.toString() : v,
          ),
        ) as TypedDataSignRequest;
        return browserBackend.signTypedData(client);
      },
    });

    const payloadOp = await schemeOp.createPaymentPayload(2, requirements as never);
    const payloadBr = await schemeBr.createPaymentPayload(2, requirements as never);

    const sumOp = summarizeSdkPayload(payloadOp);
    const sumBr = summarizeSdkPayload(payloadBr);

    expect(sumOp.authorization).toBeTruthy();
    expect(sumBr.authorization).toBeTruthy();
    expect((sumOp.authorization as { validAfter: string }).validAfter).toBe("0");
    expect((sumBr.authorization as { validAfter: string }).validAfter).toBe("0");
    expect((sumOp.authorization as { value: string }).value).toBe("1000");
    expect((sumBr.authorization as { value: string }).value).toBe("1000");
    expect((sumOp.authorization as { to: string }).to.toLowerCase()).toBe(
      PAY_TO.toLowerCase(),
    );
    expect((sumBr.authorization as { to: string }).to.toLowerCase()).toBe(
      PAY_TO.toLowerCase(),
    );
    expect(
      (sumOp.authorization as { fieldTypes: { value: string } }).fieldTypes.value,
    ).toBe("string");
    expect(
      (sumBr.authorization as { fieldTypes: { value: string } }).fieldTypes.value,
    ).toBe("string");
    expect((sumOp.facilitatorDecode as { isECDSA: boolean }).isECDSA).toBe(true);
    expect((sumBr.facilitatorDecode as { isECDSA: boolean }).isECDSA).toBe(true);

    const evidence = {
      mode: "D13.2_DIFFERENTIAL_SIGNING_ISOLATED",
      note: "Mock EIP-1193 isolates serialize boundary only — not a real extension wallet test.",
      identity: account.address,
      sharedNonce: SHARED_NONCE,
      digests: {
        operatorPath: digestA,
        browserSerializePath: digestB,
        equal: digestA === digestB,
      },
      recovered: {
        operator: recoveredA,
        browser: recoveredB,
        bothMatchPayer: true,
      },
      signatureStructureSameNonce: {
        operator: decodeA,
        browser: decodeB,
        byteIdentical: sigA === sigB,
        fingerprints: {
          operator: fingerprintHex(sigA),
          browser: fingerprintHex(sigB),
        },
      },
      sdkPayloadRedacted: {
        operator: sumOp,
        browser: sumBr,
        semanticEquivalence: {
          validAfterBothZero: true,
          amountBoth1000: true,
          payToBothMatch: true,
          authFieldTypesBothStrings: true,
          bothFacilitatorEcdsa: true,
          noncesDistinctByDesign: true,
        },
      },
      walletJsonContainsEip712Domain: walletJson.includes("EIP712Domain"),
      at: new Date().toISOString(),
    };

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(
      join(EVIDENCE_DIR, "differential-signing.json"),
      `${JSON.stringify(evidence, null, 2)}\n`,
    );
  });
});
