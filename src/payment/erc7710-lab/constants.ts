/**
 * D15.3-B1 — Offline ERC-7710 lab constants.
 * LOCAL_ONLY / OFFLINE_BLOCKCHAIN / MOCK_TOKEN / NO_PUBLIC_DEPLOY / NO_REAL_PAYMENT.
 * Uses Foundry anvil public test keys only.
 */

/** Anvil Account #0 — local smart-account owner (public Foundry test key). */
export const LAB_OWNER_PRIVATE_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;

/** Anvil Account #1 — constrained session/delegate key. */
export const LAB_DELEGATE_PRIVATE_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;

/** Anvil Account #2 — local facilitator / redeemer. */
export const LAB_FACILITATOR_PRIVATE_KEY =
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as const;

export const LAB_SELLER_LABEL = "AgentHire ERC-7710 Lab Fixture" as const;

export const LAB_MODE =
  "LOCAL_ONLY / OFFLINE_BLOCKCHAIN / MOCK_TOKEN / NO_PUBLIC_DEPLOY / NO_REAL_PAYMENT / OPTION_B_GATE_CLOSED_BY_DEFAULT" as const;

export const LAB_NETWORK = "eip155:31337" as const;

export const LAB_FRAMEWORK_VERSION = "1.3.0" as const;

/** Default anvil port for this lab (distinct from D14.2 default 8555). */
export const LAB_DEFAULT_ANVIL_PORT = 8769;

/** Aggregate ceiling: 0.003 mock USDC (6 decimals). */
export const LAB_AGGREGATE_CEILING_ATOMIC = 3_000n;

/** Per-payment ceiling: 0.002 mock USDC. */
export const LAB_PER_PAYMENT_CEILING_ATOMIC = 2_000n;

export const LAB_HIRE1_AMOUNT_ATOMIC = 1_000n;
export const LAB_HIRE2_AMOUNT_ATOMIC = 2_000n;
export const LAB_HIRE3_AMOUNT_ATOMIC = 1_000n;

/** Period window for ERC20PeriodTransferEnforcer parent (1 day). */
export const LAB_PERIOD_DURATION_SECONDS = 86_400;

/** Parent permission TTL from issuance. */
export const LAB_PARENT_TTL_SECONDS = 3_600;

/** Leaf expiry relative seconds. */
export const LAB_LEAF_EXPIRY_SECONDS = 600;

export const LAB_PAY_TO =
  "0x00000000000000000000000000000000000000A4" as const;

export const OPTION_B_ERC7710_LAB_GATE = {
  open: false,
  optionBActive: false,
  reason:
    "D15.3-B1 Option B ERC-7710 lab remains CLOSED for product/autonomous use; explicit local test config required",
  mode: LAB_MODE,
} as const;
