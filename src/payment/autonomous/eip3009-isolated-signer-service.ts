/**
 * D15.3-D4D-F2 — Isolated constrained EIP-3009 signer service (design + testable).
 *
 * NO real key generation in product paths. Throwaway keys only via explicit
 * test factory. Never exposes generic signMessage / arbitrary typed-data /
 * arbitrary transactions. Disable is explicit and permanent for the instance.
 */

import { getAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  EIP3009_SESSION_SIGNER_VERSION,
  validateQuoteAgainstPolicy,
  type ConstrainedEip3009Signer,
  type PaymentQuote,
  type SessionPolicy,
  type SignAuthorizationInput,
} from "./eip3009-session-signer.ts";

export const EIP3009_ISOLATED_SIGNER_VERSION =
  "d153d4d-f2-isolated-signer-service@1" as const;

export type SignerServiceAuth = {
  /** Opaque service token — never a private key. Compared in constant-time-ish. */
  readonly serviceToken: string;
};

export type IsolatedSignerStatus = {
  readonly version: typeof EIP3009_ISOLATED_SIGNER_VERSION;
  readonly enabled: boolean;
  readonly disabledReason: string | null;
  readonly sessionAddress: `0x${string}` | null;
  readonly policy: SessionPolicy | null;
  readonly exposedMethods: readonly ["signTransferWithAuthorization"];
  readonly forbids: readonly [
    "signMessage",
    "signTypedDataArbitrary",
    "sendTransaction",
    "exportPrivateKey",
    "genericRecovery",
    "automaticFallback",
  ];
};

export type IsolatedSignerService = {
  readonly status: () => IsolatedSignerStatus;
  readonly authenticate: (auth: SignerServiceAuth) => boolean;
  readonly disable: (reason: string, auth: SignerServiceAuth) => boolean;
  readonly asConstrainedSigner: () => ConstrainedEip3009Signer;
};

function tokensEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

/**
 * Create an isolated signer bound to an injected private key (tests only).
 * Production: PO loads key into a separate process and never passes it through
 * Cursor/LLM/browser/repo.
 */
export function createIsolatedSignerService(input: {
  readonly privateKey: Hex;
  readonly policy: SessionPolicy;
  readonly serviceToken: string;
  readonly getAttemptId: () => string | null;
  readonly requireConsumedAttempt: () => boolean;
}): IsolatedSignerService {
  const account = privateKeyToAccount(input.privateKey);
  let enabled = true;
  let disabledReason: string | null = null;

  const status = (): IsolatedSignerStatus => ({
    version: EIP3009_ISOLATED_SIGNER_VERSION,
    enabled,
    disabledReason,
    sessionAddress: account.address,
    policy: input.policy,
    exposedMethods: ["signTransferWithAuthorization"],
    forbids: [
      "signMessage",
      "signTypedDataArbitrary",
      "sendTransaction",
      "exportPrivateKey",
      "genericRecovery",
      "automaticFallback",
    ],
  });

  const authenticate = (auth: SignerServiceAuth): boolean =>
    tokensEqual(auth.serviceToken, input.serviceToken);

  const disable = (reason: string, auth: SignerServiceAuth): boolean => {
    if (!authenticate(auth)) return false;
    enabled = false;
    disabledReason = reason;
    return true;
  };

  const asConstrainedSigner = (): ConstrainedEip3009Signer => ({
    interfaceVersion: EIP3009_SESSION_SIGNER_VERSION,
    exposedMethods: ["signTransferWithAuthorization"],
    async signTransferWithAuthorization(req: SignAuthorizationInput) {
      if (!enabled) {
        return {
          ok: false,
          reason: `signer_disabled:${disabledReason ?? "disabled"}`,
        };
      }
      if (!input.requireConsumedAttempt()) {
        return { ok: false, reason: "attempt_not_consumed" };
      }
      if (input.getAttemptId() !== req.attemptId) {
        return { ok: false, reason: "attempt_mismatch" };
      }
      const v = validateQuoteAgainstPolicy(input.policy, req.quote);
      if (!v.ok) return { ok: false, reason: v.reason };
      if (getAddress(req.from) !== getAddress(account.address)) {
        return { ok: false, reason: "from_must_be_session_eoa" };
      }

      const message = {
        from: req.from,
        to: req.quote.recipient,
        value: req.quote.amount,
        validAfter: BigInt(req.validAfterUnix ?? 0),
        validBefore: BigInt(req.quote.validBeforeUnix),
        nonce: req.quote.nonce,
      };
      const signature = await account.signTypedData({
        domain: {
          name: "USDC",
          version: "2",
          chainId: input.policy.chainId,
          verifyingContract: input.policy.token,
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
        message,
      });
      return {
        ok: true,
        signature,
        authorization: {
          from: message.from,
          to: message.to,
          value: message.value.toString(),
          validAfter: message.validAfter.toString(),
          validBefore: message.validBefore.toString(),
          nonce: message.nonce,
        },
      };
    },
  });

  return { status, authenticate, disable, asConstrainedSigner };
}

/** PO-facing initialization notes — not executable custody. */
export const PO_SIGNER_INIT_PROCEDURE = {
  status: "DOCUMENTATION_ONLY_NOT_EXECUTED",
  steps: [
    "On an isolated host (not Cursor/cloud agent), generate session EOA offline",
    "Store private key in OS keychain/HSM/0600 file outside the repo",
    "Export address-only into AgentHire session product record",
    "Configure AGENTHIRE_EIP3009_STATE_DIR to a gitignored app-support path",
    "Start a single authorized signer process with service token + key injection",
    "Acquire exclusive instance lock; reject second process",
    "After one-shot complete/uncertain/disable: destroy key material; never reuse",
  ],
  localSecretStorageLimitations: [
    "File-based secrets can be read by any process with the same OS user",
    "No claim of HSM-grade protection for local demo storage",
    "Compromise of the session private key bypasses all application policy",
  ],
} as const;

export type { PaymentQuote, SessionPolicy };
