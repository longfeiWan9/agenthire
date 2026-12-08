/**
 * D15.3-B2 — Documented policy semantics for the B1 periodic parent.
 * Analytical module (no chain writes). Distinguishes periodic vs lifetime.
 */

export const PARENT_POLICY_KIND = "erc20-period-transfer-parent" as const;

export type PolicySemanticsAnswer = {
  readonly id: number;
  readonly question: string;
  readonly answer: string;
  readonly enforcement: "on-chain" | "application" | "framework-documented";
  readonly periodicNotLifetime: boolean;
};

export function describePeriodicParentSemantics(): {
  readonly kind: typeof PARENT_POLICY_KIND;
  readonly enforcer: "ERC20PeriodTransferEnforcer";
  readonly answers: readonly PolicySemanticsAnswer[];
  readonly spendingPoliciesTerminology: {
    readonly preferLabel: string;
    readonly avoidLabel: string;
    readonly displaySuggestion: string;
  };
} {
  return {
    kind: PARENT_POLICY_KIND,
    enforcer: "ERC20PeriodTransferEnforcer",
    answers: [
      {
        id: 1,
        question: "Is the parent a lifetime or periodic ceiling?",
        answer:
          "Periodic. ERC20PeriodTransferEnforcer resets available spend each periodDuration window; unused allowance does not roll over. B1 lab used periodAmount=3000 with periodDuration=86400s — not a lifetime aggregate.",
        enforcement: "on-chain",
        periodicNotLifetime: true,
      },
      {
        id: 2,
        question: "Can the same parent spend again next period?",
        answer:
          "Yes, if still within TimestampEnforcer beforeThreshold and not disabled. At period boundary the period enforcer resets transferred-in-period accounting to allow another periodAmount.",
        enforcement: "on-chain",
        periodicNotLifetime: true,
      },
      {
        id: 3,
        question:
          "Can the delegate issue multiple leaves without weakening restrictions?",
        answer:
          "Yes. Leaves are redelegations under the same parent; each leaf adds ERC20TransferAmountEnforcer + redeemer/payee/timestamp caveats. They cannot raise the parent periodAmount.",
        enforcement: "on-chain",
        periodicNotLifetime: false,
      },
      {
        id: 4,
        question:
          "Can the user grant a second independent parent and increase cumulative delegated authority?",
        answer:
          "Yes. The framework scopes accounting to each delegation identity / enforcer terms. Two parents with periodAmount=3000 each can authorize 6000 total in a period. There is NO wallet-wide global ceiling unless the integrator composes one (e.g. MultiTokenPeriod / app policy). Do not claim a global ceiling when only per-parent limits exist.",
        enforcement: "on-chain",
        periodicNotLifetime: false,
      },
      {
        id: 5,
        question: "Can a revoked parent be reactivated?",
        answer:
          "Framework exposes enableDelegation. A previously disabled delegation can be re-enabled by the delegator via the same owner-authorized UserOp path. Treat re-enable as a distinct privileged action; B2 lab focuses on disable.",
        enforcement: "framework-documented",
        periodicNotLifetime: false,
      },
      {
        id: 6,
        question: "What happens to outstanding leaves after parent revocation?",
        answer:
          "Redeem of any chain that includes the disabled parent reverts. Unused signed leaves become inert for on-chain redemption even if still held off-chain.",
        enforcement: "on-chain",
        periodicNotLifetime: false,
      },
      {
        id: 7,
        question: "What if the owner transfers funds out-of-band?",
        answer:
          "Owner/SA can transfer ERC-20 balances outside the delegation path. Caveats do not freeze owner custody. Keep SA funding minimal; revoke when done.",
        enforcement: "framework-documented",
        periodicNotLifetime: false,
      },
      {
        id: 8,
        question:
          "Which restrictions are contract-enforced vs application policy?",
        answer:
          "On-chain: period amount/token, leaf amount/token, payee calldata, redeemer, timestamp, disable. Application: missing erc7710 reject, optional per-payment pre-guard, product Option B gate CLOSED, fixture labeling.",
        enforcement: "application",
        periodicNotLifetime: true,
      },
    ],
    spendingPoliciesTerminology: {
      preferLabel: "Periodic spending permission (resets each period)",
      avoidLabel: "Lifetime / total aggregate budget (unless ERC20TransferAmountEnforcer parent is used)",
      displaySuggestion:
        "Show periodAmount, periodDuration, period start, current period remaining (if readable), expiry, revoked flag, and token — never label a period enforcer as lifetime.",
    },
  };
}
