/**
 * D14.2 — Constrained autonomous delegate signer.
 *
 * Signs ONLY EIP-712 Redeem digests for the local SpendingPolicyDelegationManager.
 * Never signs eth_sendTransaction as owner. Never exposes key to UI / LLM / logs.
 *
 * LOCAL_DEMO_ONLY — uses Foundry anvil Account #1 (public deterministic key) by
 * default when AGENTHIRE_DELEGATE_PRIVATE_KEY is unset. That key is widely known
 * and MUST NOT be used on any public network.
 */

import { createHash, randomBytes } from "node:crypto";
import {
  type Address,
  type Hex,
  type PrivateKeyAccount,
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  hexToBytes,
  parseSignature,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

/** Anvil Account #1 — public Foundry test key. Local demo only. */
export const LOCAL_ANVIL_DELEGATE_PRIVATE_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;

export const DELEGATE_SIGNER_MODE =
  "LOCAL_CONSTRAINED_DELEGATE / NO_OWNER_KEY / NO_UI_EXPOSURE" as const;

export type RedeemTypedData = {
  readonly domain: {
    readonly name: "AgentHireSpendingPolicy";
    readonly version: "1";
    readonly chainId: number;
    readonly verifyingContract: Address;
  };
  readonly types: {
    readonly Redeem: readonly [
      { readonly name: "policyId"; readonly type: "bytes32" },
      { readonly name: "payTo"; readonly type: "address" },
      { readonly name: "amount"; readonly type: "uint256" },
      { readonly name: "nonce"; readonly type: "bytes32" },
      { readonly name: "chainId"; readonly type: "uint256" },
      { readonly name: "verifyingContract"; readonly type: "address" },
    ];
  };
  readonly primaryType: "Redeem";
  readonly message: {
    readonly policyId: Hex;
    readonly payTo: Address;
    readonly amount: bigint;
    readonly nonce: Hex;
    readonly chainId: bigint;
    readonly verifyingContract: Address;
  };
};

export type ConstrainedDelegateSigner = {
  readonly mode: typeof DELEGATE_SIGNER_MODE;
  readonly address: Address;
  readonly account: PrivateKeyAccount;
  /** Fingerprint of key material for evidence — never the key itself. */
  readonly keyFingerprint: string;
  signRedeem(input: {
    readonly policyId: Hex;
    readonly payTo: Address;
    readonly amount: bigint;
    readonly nonce: Hex;
    readonly chainId: number;
    readonly verifyingContract: Address;
  }): Promise<{
    readonly typedData: RedeemTypedData;
    readonly signature: Hex;
    readonly v: number;
    readonly r: Hex;
    readonly s: Hex;
  }>;
};

function fingerprintPrivateKey(pk: Hex): string {
  return createHash("sha256").update(hexToBytes(pk)).digest("hex").slice(0, 16);
}

function resolvePrivateKey(
  env: Record<string, string | undefined> = process.env,
): Hex {
  const raw = env.AGENTHIRE_DELEGATE_PRIVATE_KEY?.trim();
  if (raw && /^0x[0-9a-fA-F]{64}$/.test(raw)) {
    return raw as Hex;
  }
  // Ephemeral for unit tests when explicitly requested.
  if (env.AGENTHIRE_DELEGATE_EPHEMERAL === "1") {
    return generatePrivateKey();
  }
  return LOCAL_ANVIL_DELEGATE_PRIVATE_KEY;
}

export function createConstrainedDelegateSigner(
  env: Record<string, string | undefined> = process.env,
): ConstrainedDelegateSigner {
  const pk = resolvePrivateKey(env);
  const account = privateKeyToAccount(pk);
  const keyFingerprint = fingerprintPrivateKey(pk);

  return {
    mode: DELEGATE_SIGNER_MODE,
    address: getAddress(account.address),
    account,
    keyFingerprint,
    async signRedeem(input) {
      const verifyingContract = getAddress(input.verifyingContract);
      const payTo = getAddress(input.payTo);
      const typedData: RedeemTypedData = {
        domain: {
          name: "AgentHireSpendingPolicy",
          version: "1",
          chainId: input.chainId,
          verifyingContract,
        },
        types: {
          Redeem: [
            { name: "policyId", type: "bytes32" },
            { name: "payTo", type: "address" },
            { name: "amount", type: "uint256" },
            { name: "nonce", type: "bytes32" },
            { name: "chainId", type: "uint256" },
            { name: "verifyingContract", type: "address" },
          ],
        },
        primaryType: "Redeem",
        message: {
          policyId: input.policyId,
          payTo,
          amount: input.amount,
          nonce: input.nonce,
          chainId: BigInt(input.chainId),
          verifyingContract,
        },
      };

      const signature = await account.signTypedData(typedData);
      const parsed = parseSignature(signature);
      return {
        typedData,
        signature,
        v: Number(parsed.v),
        r: parsed.r,
        s: parsed.s,
      };
    },
  };
}

export function newRedeemNonce(): Hex {
  return `0x${randomBytes(32).toString("hex")}` as Hex;
}

/** Redact helper — ensures logs never include private keys. */
export function redactSecrets(value: string): string {
  return value
    .replace(/0x[0-9a-fA-F]{64}/g, "0x[REDACTED_32_BYTES]")
    .replace(/AGENTHIRE_DELEGATE_PRIVATE_KEY=\S+/g, "AGENTHIRE_DELEGATE_PRIVATE_KEY=[REDACTED]");
}

export function encodePolicyIdPreview(parts: {
  readonly owner: Address;
  readonly delegate: Address;
  readonly asset: Address;
  readonly allowedPayTo: Address;
}): Hex {
  // Diagnostic only — on-chain policyId uses counter + expiry.
  return `0x${createHash("sha256")
    .update(
      encodeAbiParameters(
        [
          { type: "address" },
          { type: "address" },
          { type: "address" },
          { type: "address" },
        ],
        [
          getAddress(parts.owner),
          getAddress(parts.delegate),
          getAddress(parts.asset),
          getAddress(parts.allowedPayTo),
        ],
      ),
    )
    .digest("hex")}` as Hex;
}

export function assertNoKeyMaterialInText(text: string, knownKey?: Hex): void {
  if (knownKey && text.toLowerCase().includes(knownKey.toLowerCase())) {
    throw new Error("delegate private key leaked into text");
  }
  if (/AGENTHIRE_DELEGATE_PRIVATE_KEY\s*=\s*0x[0-9a-fA-F]{64}/.test(text)) {
    throw new Error("delegate private key env assignment leaked into text");
  }
}
