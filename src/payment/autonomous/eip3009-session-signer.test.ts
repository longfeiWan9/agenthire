import { describe, expect, it } from "vitest";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { keccak256, toHex, getAddress } from "viem";
import {
  EIP3009_SESSION_SIGNER_VERSION,
  SessionAttemptLedger,
  SPENDING_CONTROL_CLASSIFICATION,
  buildPublicSessionAuthorizationPackageNotAuthorized,
  validateQuoteAgainstPolicy,
  type ConstrainedEip3009Signer,
  type PaymentQuote,
  type SessionPolicy,
  type SignAuthorizationInput,
} from "./eip3009-session-signer.js";

const SEPOLIA_USDC =
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const;

function policy(overrides: Partial<SessionPolicy> = {}): SessionPolicy {
  const now = Math.floor(Date.now() / 1000);
  return {
    chainId: 84532,
    token: SEPOLIA_USDC,
    recipient: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
    maxAmount: 1_000_000n,
    expiresAtUnix: now + 600,
    oneShot: true,
    ...overrides,
  };
}

function quote(overrides: Partial<PaymentQuote> = {}): PaymentQuote {
  const now = Math.floor(Date.now() / 1000);
  return {
    chainId: 84532,
    token: SEPOLIA_USDC,
    recipient: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
    amount: 100_000n,
    validBeforeUnix: now + 300,
    nonce: keccak256(toHex(`q-${Math.random()}`)),
    ...overrides,
  };
}

/** Test-only constrained signer with throwaway key — not live custody. */
function createTestConstrainedSigner(
  ledger: SessionAttemptLedger,
  privateKey: `0x${string}`,
): ConstrainedEip3009Signer {
  const account = privateKeyToAccount(privateKey);
  return {
    interfaceVersion: EIP3009_SESSION_SIGNER_VERSION,
    exposedMethods: ["signTransferWithAuthorization"] as const,
    async signTransferWithAuthorization(input: SignAuthorizationInput) {
      if (ledger.state !== "consumed" || ledger.attemptId !== input.attemptId) {
        return { ok: false, reason: "attempt_not_consumed_or_mismatch" };
      }
      const v = validateQuoteAgainstPolicy(ledger.policy, input.quote);
      if (!v.ok) return { ok: false, reason: v.reason };
      if (getAddress(input.from) !== getAddress(account.address)) {
        return { ok: false, reason: "from_must_be_session_eoa" };
      }
      const message = {
        from: input.from,
        to: input.quote.recipient,
        value: input.quote.amount,
        validAfter: BigInt(input.validAfterUnix ?? 0),
        validBefore: BigInt(input.quote.validBeforeUnix),
        nonce: input.quote.nonce,
      };
      const signature = await account.signTypedData({
        domain: {
          name: "USDC",
          version: "2",
          chainId: ledger.policy.chainId,
          verifyingContract: ledger.policy.token,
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

describe("D15.3-D4D-E EIP-3009 session signer constraints", () => {
  it("validates quotes against policy", () => {
    const p = policy();
    expect(validateQuoteAgainstPolicy(p, quote())).toEqual({ ok: true });
    expect(
      validateQuoteAgainstPolicy(p, quote({ chainId: 8453 })),
    ).toMatchObject({ ok: false, reason: "chain_mismatch" });
    expect(
      validateQuoteAgainstPolicy(p, quote({ amount: 9_000_000n })),
    ).toMatchObject({ ok: false, reason: "amount_exceeds_max" });
    expect(
      validateQuoteAgainstPolicy(
        p,
        quote({
          recipient: "0x0000000000000000000000000000000000000001",
        }),
      ),
    ).toMatchObject({ ok: false, reason: "recipient_mismatch" });
  });

  it("consumes one-shot attempt and rejects concurrent second consume", () => {
    const ledger = new SessionAttemptLedger(policy());
    const a = ledger.consume();
    const b = ledger.consume();
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.reason).toContain("session_not_active");
    expect(ledger.state).toBe("consumed");
  });

  it("fail-closes after crash: consume then no retry", () => {
    const ledger = new SessionAttemptLedger(policy());
    const c = ledger.consume();
    expect(c.ok).toBe(true);
    // Simulate process kill after consume before submit — restart with same durable state
    expect(ledger.state).toBe("consumed");
    const retry = ledger.consume();
    expect(retry.ok).toBe(false);
  });

  it("marks uncertain outcomes as disabled without automatic refill", () => {
    const ledger = new SessionAttemptLedger(policy());
    const c = ledger.consume();
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    ledger.markSubmitted(c.attemptId);
    ledger.markUncertainAndDisable(c.attemptId);
    expect(ledger.state).toBe("disabled_uncertain");
    expect(ledger.consume().ok).toBe(false);
  });

  it("constrained signer signs only after consume and matching quote", async () => {
    const key = generatePrivateKey();
    const account = privateKeyToAccount(key);
    const ledger = new SessionAttemptLedger(policy());
    const signer = createTestConstrainedSigner(ledger, key);
    expect(signer.exposedMethods).toEqual(["signTransferWithAuthorization"]);

    const before = await signer.signTransferWithAuthorization({
      attemptId: "none",
      quote: quote(),
      from: account.address,
    });
    expect(before.ok).toBe(false);

    const c = ledger.consume();
    expect(c.ok).toBe(true);
    if (!c.ok) return;

    const badAmount = await signer.signTransferWithAuthorization({
      attemptId: c.attemptId,
      quote: quote({ amount: 50_000_000n }),
      from: account.address,
    });
    expect(badAmount.ok).toBe(false);

    const ok = await signer.signTransferWithAuthorization({
      attemptId: c.attemptId,
      quote: quote(),
      from: account.address,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.signature.startsWith("0x")).toBe(true);
  });

  it("builds NOT_AUTHORIZED public package and keeps Hybrid intact flag", () => {
    const pkg = buildPublicSessionAuthorizationPackageNotAuthorized({
      chainId: 84532,
      token: SEPOLIA_USDC,
      sellerPayTo: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
      maxAmount: "100000",
      expiresAtUnix: Math.floor(Date.now() / 1000) + 600,
      sellerEndpoint: "https://x402.quicknode.com/0g-galileo/",
    });
    expect(pkg.status).toBe("NOT_AUTHORIZED");
    expect(SPENDING_CONTROL_CLASSIFICATION.keepHybridErc7710Intact).toBe(true);
    expect(
      SPENDING_CONTROL_CLASSIFICATION.absenceOfErc7710PeriodicContractEnforcement
        .length,
    ).toBeGreaterThan(10);
  });
});
