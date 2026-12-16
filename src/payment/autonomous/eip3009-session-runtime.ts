/**
 * D15.3-D4D-F — Autonomous EIP-3009 session hire preparation runtime.
 *
 * Workflow: discover → unpaid quote → validate policy → consume one-shot →
 * sign EIP-3009 → prepare paid POST → (optional local fixture fulfill) →
 * settlement evidence.
 *
 * NO live paid x402. NO real session key generation in product paths.
 * Throwaway keys allowed only inside explicit test helpers.
 */

import { getAddress, keccak256, toHex, type Hex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import {
  validateQuoteAgainstPolicy,
  usdcEip712DomainName,
  type ConstrainedEip3009Signer,
  type PaymentQuote,
  type SessionPolicy,
  type SignAuthorizationInput,
  EIP3009_SESSION_SIGNER_VERSION,
  SPENDING_CONTROL_CLASSIFICATION,
} from "./eip3009-session-signer.ts";
import {
  consumeDurableLedger,
  createDurableLedger,
  disableDurableLedger,
  markDurableCompleted,
  markDurableSubmitted,
  markDurableUncertainAndDisable,
  policyFromDurable,
  readDurableLedger,
  type DurableLedgerRecord,
} from "./eip3009-session-durable-ledger.ts";

export const EIP3009_SESSION_RUNTIME_VERSION =
  "d153d4d-f-eip3009-session-runtime@1" as const;

export type UnpaidExactQuote = {
  readonly endpoint: string;
  readonly x402Version: number;
  readonly scheme: "exact";
  readonly network: "eip155:84532";
  readonly chainId: 84532;
  readonly token: `0x${string}`;
  readonly recipient: `0x${string}`;
  readonly amount: bigint;
  readonly extraName: string;
  readonly extraVersion: string;
  readonly validBeforeUnix: number;
  /** Fixture-only result body when local fulfillment is used. */
  readonly fixtureResult?: unknown;
};

export type PreparedAutonomousSessionHire = {
  readonly runtimeVersion: typeof EIP3009_SESSION_RUNTIME_VERSION;
  readonly sessionId: string;
  readonly attemptId: string;
  readonly quote: UnpaidExactQuote;
  readonly authorization: {
    readonly from: `0x${string}`;
    readonly to: `0x${string}`;
    readonly value: string;
    readonly validAfter: string;
    readonly validBefore: string;
    readonly nonce: `0x${string}`;
  };
  readonly signature: `0x${string}`;
  readonly paidPostPrepared: {
    readonly method: "POST";
    readonly url: string;
    readonly headers: {
      readonly "PAYMENT-SIGNATURE": string;
      readonly "Content-Type": "application/json";
    };
    /** Never sent in this milestone */
    readonly submitted: false;
  };
  readonly ledgerState: DurableLedgerRecord["state"];
  readonly fulfillment: "local_fixture" | "not_submitted_independent_seller";
  readonly fixtureResult?: unknown;
  readonly controlsLabel: "OPERATIONAL_PLUS_EIP3009_TOKEN_CRYPTO";
  readonly livePayment: false;
};

/**
 * Test-only constrained signer. Production must inject a custody-backed signer
 * that never exposes generic signMessage / arbitrary typed data.
 */
export function createThrowawayTestConstrainedSigner(input: {
  readonly privateKey: Hex;
  readonly policy: SessionPolicy;
  readonly getAttemptId: () => string | null;
  readonly getState: () => DurableLedgerRecord["state"];
}): ConstrainedEip3009Signer {
  const account = privateKeyToAccount(input.privateKey);
  return {
    interfaceVersion: EIP3009_SESSION_SIGNER_VERSION,
    exposedMethods: ["signTransferWithAuthorization"],
    async signTransferWithAuthorization(req: SignAuthorizationInput) {
      if (input.getState() !== "consumed") {
        return { ok: false, reason: `session_not_consumed:${input.getState()}` };
      }
      if (input.getAttemptId() !== req.attemptId) {
        return { ok: false, reason: "attempt_not_consumed_or_mismatch" };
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
          name: usdcEip712DomainName({
            chainId: input.policy.chainId,
            token: input.policy.token,
          }),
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
  };
}

export function buildSessionPolicyFromQuote(
  quote: UnpaidExactQuote,
  expiresAtUnix: number,
): SessionPolicy {
  return {
    chainId: quote.chainId,
    token: quote.token,
    recipient: quote.recipient,
    maxAmount: quote.amount,
    expiresAtUnix,
    oneShot: true,
  };
}

/**
 * Prepare an autonomous session hire offline. Does NOT submit PAYMENT-SIGNATURE.
 */
export async function prepareAutonomousEip3009SessionHire(input: {
  readonly sessionId: string;
  readonly quote: UnpaidExactQuote;
  readonly signer: ConstrainedEip3009Signer;
  readonly sessionAddress: `0x${string}`;
  readonly ledgerDir?: string;
  readonly useLocalFixtureFulfillment?: boolean;
}): Promise<
  | { readonly ok: true; readonly prepared: PreparedAutonomousSessionHire }
  | { readonly ok: false; readonly reason: string; readonly ledger?: DurableLedgerRecord | null }
> {
  const ledger = readDurableLedger(input.sessionId, input.ledgerDir);
  if (!ledger) {
    return { ok: false, reason: "ledger_not_found", ledger: null };
  }
  const policy = policyFromDurable(ledger);

  const nonce = keccak256(
    toHex(`d4df-hire-${input.sessionId}-${Date.now()}-${Math.random()}`),
  ) as `0x${string}`;
  const paymentQuote: PaymentQuote = {
    chainId: input.quote.chainId,
    token: input.quote.token,
    recipient: input.quote.recipient,
    amount: input.quote.amount,
    validBeforeUnix: input.quote.validBeforeUnix,
    nonce,
  };

  const quoteCheck = validateQuoteAgainstPolicy(policy, paymentQuote);
  if (!quoteCheck.ok) {
    return { ok: false, reason: quoteCheck.reason, ledger };
  }

  const consumed = consumeDurableLedger(input.sessionId, input.ledgerDir);
  if (!consumed.ok) {
    return {
      ok: false,
      reason: consumed.reason,
      ledger: consumed.record,
    };
  }

  const signed = await input.signer.signTransferWithAuthorization({
    attemptId: consumed.record.attemptId!,
    quote: paymentQuote,
    from: input.sessionAddress,
  });
  if (!signed.ok) {
    // Fail closed — attempt already consumed; mark uncertain (no second sign)
    markDurableUncertainAndDisable(
      input.sessionId,
      consumed.record.attemptId!,
      input.ledgerDir,
    );
    return {
      ok: false,
      reason: `sign_failed:${signed.reason}`,
      ledger: readDurableLedger(input.sessionId, input.ledgerDir),
    };
  }

  markDurableSubmitted(
    input.sessionId,
    consumed.record.attemptId!,
    input.ledgerDir,
  );

  const paidPostPrepared = {
    method: "POST" as const,
    url: input.quote.endpoint,
    headers: {
      "PAYMENT-SIGNATURE": signed.signature,
      "Content-Type": "application/json" as const,
    },
    submitted: false as const,
  };

  const useFixture = input.useLocalFixtureFulfillment === true;
  if (useFixture) {
    markDurableCompleted(
      input.sessionId,
      consumed.record.attemptId!,
      input.ledgerDir,
    );
  }

  const prepared: PreparedAutonomousSessionHire = {
    runtimeVersion: EIP3009_SESSION_RUNTIME_VERSION,
    sessionId: input.sessionId,
    attemptId: consumed.record.attemptId!,
    quote: input.quote,
    authorization: signed.authorization,
    signature: signed.signature,
    paidPostPrepared,
    ledgerState: useFixture
      ? "completed"
      : (readDurableLedger(input.sessionId, input.ledgerDir)?.state ??
        "submitted"),
    fulfillment: useFixture
      ? "local_fixture"
      : "not_submitted_independent_seller",
    fixtureResult: useFixture
      ? (input.quote.fixtureResult ?? {
          ok: true,
          message: "LOCAL_FIXTURE_RESULT — not independent seller fulfillment",
        })
      : undefined,
    controlsLabel: "OPERATIONAL_PLUS_EIP3009_TOKEN_CRYPTO",
    livePayment: false,
  };

  return { ok: true, prepared };
}

/** Documented refusal cases for the constrained interface. */
export const SESSION_SIGNER_REFUSAL_CASES = [
  "wrong_chain",
  "wrong_token",
  "unapproved_recipient",
  "amount_above_cap",
  "expired_session",
  "stale_or_mismatched_quote",
  "second_payment_attempt",
  "duplicate_concurrent_attempt",
  "signing_after_disablement",
] as const;

export function createTestSessionBundle(input?: {
  readonly quote?: Partial<UnpaidExactQuote>;
  readonly ledgerDir?: string;
  readonly expiresInSec?: number;
}): {
  readonly sessionId: string;
  readonly privateKey: Hex;
  readonly sessionAddress: `0x${string}`;
  readonly policy: SessionPolicy;
  readonly quote: UnpaidExactQuote;
  readonly signer: ConstrainedEip3009Signer;
  readonly ledgerDir: string;
  readonly spendingControlNote: typeof SPENDING_CONTROL_CLASSIFICATION;
} {
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  const sessionId = `sess_${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 8)}`;
  const now = Math.floor(Date.now() / 1000);
  const quote: UnpaidExactQuote = {
    endpoint: "https://x402.quicknode.com/0g-galileo/",
    x402Version: 2,
    scheme: "exact",
    network: "eip155:84532",
    chainId: 84532,
    token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    recipient: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
    amount: 1000n,
    extraName: "USDC",
    extraVersion: "2",
    validBeforeUnix: now + 300,
    fixtureResult: {
      ok: true,
      demo: "0g-galileo fixture",
      note: "LOCAL_FIXTURE — not real independent seller fulfillment",
    },
    ...input?.quote,
  };
  const policy = buildSessionPolicyFromQuote(
    quote,
    now + (input?.expiresInSec ?? 600),
  );
  const ledgerDir = input?.ledgerDir ?? defaultTestLedgerDir();
  createDurableLedger({
    sessionId,
    policy,
    sessionAddress: account.address,
    dir: ledgerDir,
  });
  const signer = createThrowawayTestConstrainedSigner({
    privateKey,
    policy,
    getAttemptId: () =>
      readDurableLedger(sessionId, ledgerDir)?.attemptId ?? null,
    getState: () =>
      readDurableLedger(sessionId, ledgerDir)?.state ?? "disabled",
  });
  return {
    sessionId,
    privateKey,
    sessionAddress: account.address,
    policy,
    quote,
    signer,
    ledgerDir,
    spendingControlNote: SPENDING_CONTROL_CLASSIFICATION,
  };
}

function defaultTestLedgerDir(): string {
  return `${process.cwd()}/docs/day15/evidence/d153d4df/durable/test-ledgers`;
}
