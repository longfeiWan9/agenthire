/**
 * D12.2-B — Ephemeral isolated test signer for offline crypto verification.
 *
 * Generates an in-memory private key for tests / offline harness only.
 * Never reads AGENTHIRE_OPERATOR_PRIVATE_KEY, never persists key material,
 * never enables live payment.
 *
 * ISOLATED_TEST_SIGNER_ONLY / NO_SECRET_ACCESS / NO_REAL_WALLET_SIGNING.
 */

import { getAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { TypedDataSignRequest } from "./guarded-signer-adapter.ts";
import {
  normalizeEip712TypedDataForVerify,
} from "./eip712-signature-verify.ts";

export const ISOLATED_TEST_SIGNER_MODE =
  "D12.2B_ISOLATED_TEST_SIGNER / EPHEMERAL / NO_SECRET_ACCESS" as const;

export type IsolatedTestSigner = {
  readonly mode: typeof ISOLATED_TEST_SIGNER_MODE;
  readonly address: `0x${string}`;
  readonly synthetic: false;
  readonly settlementEligible: false;
  readonly livePayment: false;
  signTypedData(request: TypedDataSignRequest): Promise<`0x${string}`>;
};

/**
 * Create a one-off isolated test signer. Private key stays in closure only.
 */
export function createIsolatedTestSigner(options?: {
  readonly privateKey?: `0x${string}`;
}): IsolatedTestSigner {
  const privateKey = options?.privateKey ?? generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  const address = getAddress(account.address) as `0x${string}`;

  return {
    mode: ISOLATED_TEST_SIGNER_MODE,
    address,
    synthetic: false,
    settlementEligible: false,
    livePayment: false,
    async signTypedData(request) {
      const normalized = normalizeEip712TypedDataForVerify(request);
      const sign = account.signTypedData.bind(account) as (
        args: unknown,
      ) => Promise<`0x${string}`>;
      return sign({
        domain: normalized.domain,
        types: normalized.types,
        primaryType: normalized.primaryType,
        message: normalized.message,
      });
    },
  };
}
