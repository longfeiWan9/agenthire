/**
 * D9.3-B Stage 2 — Operator-controlled local signer bootstrap.
 *
 * Reads a private key from env only when present. Never logs, prints, or
 * persists the key material. Presence checks only return booleans/lengths.
 */

import { getAddress, isAddressEqual } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { OperatorSignerBackend } from "./guarded-signer-adapter.ts";

export const OPERATOR_PRIVATE_KEY_ENV = "AGENTHIRE_OPERATOR_PRIVATE_KEY" as const;

export type OperatorSignerPresence = {
  readonly envVar: typeof OPERATOR_PRIVATE_KEY_ENV;
  readonly present: boolean;
  readonly valueLength: number | null;
};

export function detectOperatorPrivateKeyPresence(
  env: NodeJS.ProcessEnv = process.env,
): OperatorSignerPresence {
  const raw = env[OPERATOR_PRIVATE_KEY_ENV];
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return {
      envVar: OPERATOR_PRIVATE_KEY_ENV,
      present: false,
      valueLength: null,
    };
  }
  return {
    envVar: OPERATOR_PRIVATE_KEY_ENV,
    present: true,
    valueLength: raw.trim().length,
  };
}

/**
 * Create a LocalAccount-backed signer backend from env.
 * Throws without including key material in the error message.
 */
export function createOperatorSignerBackendFromEnv(input: {
  readonly expectedAddress: `0x${string}`;
  readonly env?: NodeJS.ProcessEnv;
}): OperatorSignerBackend {
  const env = input.env ?? process.env;
  const presence = detectOperatorPrivateKeyPresence(env);
  if (!presence.present) {
    throw new Error(
      `${OPERATOR_PRIVATE_KEY_ENV} is not set (operator-controlled signer required)`,
    );
  }
  const raw = env[OPERATOR_PRIVATE_KEY_ENV]!.trim();
  const hex = (raw.startsWith("0x") ? raw : `0x${raw}`) as `0x${string}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(
      `${OPERATOR_PRIVATE_KEY_ENV} has invalid format (expected 32-byte hex)`,
    );
  }
  const account = privateKeyToAccount(hex);
  if (
    !isAddressEqual(getAddress(account.address), getAddress(input.expectedAddress))
  ) {
    throw new Error(
      `operator signer address ${account.address} ≠ expected payer ${input.expectedAddress}`,
    );
  }
  return {
    address: getAddress(account.address) as `0x${string}`,
    async signTypedData(request) {
      // EIP-712 shape is validated by guarded adapter before this backend runs.
      const sign = account.signTypedData.bind(account) as (
        args: unknown,
      ) => Promise<`0x${string}`>;
      return sign({
        domain: request.domain,
        types: request.types,
        primaryType: request.primaryType,
        message: request.message,
      });
    },
  };
}

export function awaitingOperatorHandoffInstructions(input: {
  readonly payer: `0x${string}`;
  readonly approvalFingerprint: string;
}): {
  readonly status: "AWAITING_OPERATOR";
  readonly instructions: readonly string[];
} {
  return {
    status: "AWAITING_OPERATOR",
    instructions: [
      `Export ${OPERATOR_PRIVATE_KEY_ENV} in a local shell owned by the operator (do not paste into chat/Agent Store).`,
      `The key must control exactly ${input.payer}.`,
      `Also export AGENTHIRE_PUBLIC_PAYER_ADDRESS=${input.payer}.`,
      `Confirm approval fingerprint still equals ${input.approvalFingerprint}.`,
      "From worktree /Users/longfeiwang/Desktop/agentHire-demo-mvp on demo/mvp:",
      "  pnpm demo:jambo:live-execute",
      "Script performs max one sign + one paid request, then closes the gate.",
      "Unset AGENTHIRE_OPERATOR_PRIVATE_KEY after the attempt.",
      "Never commit .env files containing the key.",
    ],
  };
}
