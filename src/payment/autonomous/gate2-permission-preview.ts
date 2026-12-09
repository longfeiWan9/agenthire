/**
 * D15.3-D4A — Fail-closed Gate 2 permission preview.
 * Builds ONE parent-level ERC-7710 periodic aggregate from REAL SDK encodings.
 * Unsigned only. No wallet request. Offline fixture amounts unless overridden.
 */

import {
  CaveatType,
  createDelegation,
  getSmartAccountsEnvironment,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import {
  SIGNABLE_DELEGATION_TYPED_DATA,
  hashDelegation,
  toDelegationStruct,
} from "@metamask/smart-accounts-kit/utils";
import {
  type Address,
  type Hex,
  getAddress,
  pad,
} from "viem";
import { formatUsdcAtomic } from "./policy-presentation.ts";
import {
  GATE2_ARCHITECTURE,
  GATE2_CHAIN_ID,
  GATE2_DELEGATION_MANAGER,
  GATE2_FRAMEWORK_VERSION,
  GATE2_HYBRID_SA,
  GATE2_NETWORK,
  GATE2_NETWORK_LABEL,
  GATE2_OWNER_EOA,
  GATE2_USDC,
  GATE2_USDC_DECIMALS,
} from "./gate2-identities.ts";
import {
  GATE2_OFFLINE_FIXTURE_LABEL,
  gate2OfflineFixture,
  type Gate2OfflineFixture,
} from "./gate2-offline-fixture.ts";

export const GATE2_PERMISSION_PREVIEW_VERSION =
  "d153d4a-gate2-permission-preview@1" as const;

export type Gate2PreviewLifecycleState =
  | "offline-simulated"
  | "prepared-unsigned"
  | "signed"
  | "active-verified-public";

export type Gate2EncodedCaveat = {
  readonly role: string;
  readonly enforcer: Address;
  readonly terms: Hex;
  readonly args: Hex;
  readonly human: string;
};

export type Gate2PermissionPreview = {
  readonly version: typeof GATE2_PERMISSION_PREVIEW_VERSION;
  readonly authorized: false;
  readonly lifecycleState: Gate2PreviewLifecycleState;
  readonly fixtureLabel: typeof GATE2_OFFLINE_FIXTURE_LABEL | null;
  readonly chain: {
    readonly chainId: typeof GATE2_CHAIN_ID;
    readonly network: typeof GATE2_NETWORK;
    readonly label: typeof GATE2_NETWORK_LABEL;
  };
  readonly controllerEoa: typeof GATE2_OWNER_EOA;
  readonly delegatorHybrid: typeof GATE2_HYBRID_SA;
  readonly delegate: Address;
  readonly redeemer: Address;
  readonly paymentToken: {
    readonly address: typeof GATE2_USDC;
    readonly symbol: "USDC";
    readonly decimals: typeof GATE2_USDC_DECIMALS;
  };
  readonly amounts: {
    readonly maxPerPaymentAtomic: bigint | null;
    readonly maxPerPaymentUsdc: string | null;
    readonly maxPerPaymentEnforcedOnChain: false;
    readonly maxPerPaymentNote: string;
    readonly aggregatePerPeriodAtomic: bigint;
    readonly aggregatePerPeriodUsdc: string;
    readonly aggregateEnforcedOnChain: true;
  };
  readonly period: {
    readonly durationSeconds: number;
    readonly resetSemantics: string;
    readonly startUnix: number;
    readonly expiryUnix: number;
    readonly startIsoUtc: string;
    readonly expiryIsoUtc: string;
  };
  readonly payTo: Address;
  readonly caveats: readonly Gate2EncodedCaveat[];
  readonly replay: {
    readonly salt: Hex;
    readonly delegationHash: Hex;
    readonly authority: Hex;
    readonly note: string;
  };
  readonly signing: {
    readonly method: "eth_signTypedData_v4";
    readonly domainName: "DelegationManager";
    readonly domainVersion: "1";
    readonly verifyingContract: typeof GATE2_DELEGATION_MANAGER;
    readonly primaryType: "Delegation";
    readonly expectedSignerSurface: "owner-eoa-as-hybrid-signer";
    readonly hybridValidation: "ERC-1271 HybridDeleGator owner path";
    readonly typedData: {
      readonly domain: {
        readonly chainId: typeof GATE2_CHAIN_ID;
        readonly name: "DelegationManager";
        readonly version: "1";
        readonly verifyingContract: typeof GATE2_DELEGATION_MANAGER;
      };
      readonly types: typeof SIGNABLE_DELEGATION_TYPED_DATA;
      readonly primaryType: "Delegation";
      readonly message: ReturnType<typeof toDelegationStruct>;
    };
    readonly effectOfSignature: string;
  };
  readonly publicTxRequiredToCreate: false;
  readonly fundingRequiredToCreate: false;
  readonly revocation: {
    readonly mechanism: string;
    readonly limitations: readonly string[];
  };
  readonly architecture: typeof GATE2_ARCHITECTURE;
  readonly frameworkVersion: typeof GATE2_FRAMEWORK_VERSION;
  readonly unsignedDelegation: Delegation;
  readonly humanReviewLines: readonly string[];
  readonly developerEvidence: {
    readonly rawAtomicNextToHuman: true;
    readonly sdkDerived: true;
  };
};

export type BuildGate2PreviewInput = {
  readonly fixture?: Gate2OfflineFixture;
  readonly lifecycleState?: Exclude<
    Gate2PreviewLifecycleState,
    "signed" | "active-verified-public"
  >;
  /** Overrides — still fail-closed validated by envelope guards. */
  readonly delegate?: Address;
  readonly redeemer?: Address;
  readonly payTo?: Address;
  readonly token?: Address;
  readonly periodAmountAtomic?: bigint;
  readonly perPaymentAtomicPreference?: bigint;
  readonly periodDurationSeconds?: number;
  readonly startUnix?: number;
  readonly expiryUnix?: number;
  readonly salt?: Hex;
  readonly chainId?: number;
  readonly controllerEoa?: Address;
  readonly delegatorHybrid?: Address;
};

function isoUtc(unix: number): string {
  return new Date(unix * 1000).toISOString();
}

function roleForEnforcer(
  enforcer: Address,
  env: ReturnType<typeof getSmartAccountsEnvironment>,
): { role: string; human: string } {
  const e = getAddress(enforcer);
  const map: Record<string, { role: string; human: string }> = {
    [getAddress(env.caveatEnforcers.ValueLteEnforcer)]: {
      role: "native-value-lte",
      human: "Native value must be ≤ 0 (no ETH transfer via this permission)",
    },
    [getAddress(env.caveatEnforcers.ERC20PeriodTransferEnforcer)]: {
      role: "erc20-period-aggregate",
      human: "Parent-level USDC aggregate ceiling per period (enforceable)",
    },
    [getAddress(env.caveatEnforcers.TimestampEnforcer)]: {
      role: "timestamp-window",
      human: "Valid only between start and expiry timestamps",
    },
    [getAddress(env.caveatEnforcers.RedeemerEnforcer)]: {
      role: "redeemer-restriction",
      human: "Only the listed redeemer may call redeemDelegations",
    },
    [getAddress(env.caveatEnforcers.AllowedTargetsEnforcer)]: {
      role: "allowed-targets",
      human: "Calls may only target the payment token contract",
    },
    [getAddress(env.caveatEnforcers.AllowedMethodsEnforcer)]: {
      role: "allowed-methods",
      human: "Only ERC-20 transfer(address,uint256) selector allowed",
    },
    [getAddress(env.caveatEnforcers.AllowedCalldataEnforcer)]: {
      role: "allowed-calldata-recipient",
      human: "Transfer recipient (payTo) pinned in calldata",
    },
  };
  return (
    map[e] ?? {
      role: "unknown-enforcer",
      human: `SDK-encoded caveat at ${e}`,
    }
  );
}

/**
 * Build an unsigned, SDK-encoded Gate 2 permission preview.
 * Defaults to clearly labeled offline fixture values.
 */
export function buildGate2PermissionPreview(
  input: BuildGate2PreviewInput = {},
): Gate2PermissionPreview {
  const fixture = input.fixture ?? gate2OfflineFixture();
  const chainId = input.chainId ?? GATE2_CHAIN_ID;
  if (chainId !== GATE2_CHAIN_ID) {
    throw new Error(
      `Gate2 preview rejected: expected chainId ${GATE2_CHAIN_ID}, got ${chainId}`,
    );
  }

  const controller = getAddress(
    input.controllerEoa ?? GATE2_OWNER_EOA,
  ) as typeof GATE2_OWNER_EOA;
  const delegator = getAddress(
    input.delegatorHybrid ?? GATE2_HYBRID_SA,
  ) as typeof GATE2_HYBRID_SA;

  if (controller.toLowerCase() !== GATE2_OWNER_EOA.toLowerCase()) {
    throw new Error(
      `Gate2 preview rejected: controller EOA must be ${GATE2_OWNER_EOA}`,
    );
  }
  if (delegator.toLowerCase() !== GATE2_HYBRID_SA.toLowerCase()) {
    throw new Error(
      `Gate2 preview rejected: Hybrid delegator must be ${GATE2_HYBRID_SA}`,
    );
  }
  if (controller.toLowerCase() === delegator.toLowerCase()) {
    throw new Error(
      "Gate2 preview rejected: owner EOA must not equal Hybrid delegator",
    );
  }

  const delegate = getAddress(input.delegate ?? fixture.delegate);
  const redeemer = getAddress(input.redeemer ?? fixture.redeemer);
  const payTo = getAddress(input.payTo ?? fixture.payTo);
  const token = getAddress(input.token ?? fixture.token) as typeof GATE2_USDC;
  if (token.toLowerCase() !== GATE2_USDC.toLowerCase()) {
    throw new Error(`Gate2 preview rejected: token must be Base Sepolia USDC`);
  }

  const periodAmount =
    input.periodAmountAtomic ?? fixture.periodAmountAtomic;
  const perPaymentPref =
    input.perPaymentAtomicPreference ?? fixture.perPaymentAtomicPreference;
  const periodDuration =
    input.periodDurationSeconds ?? fixture.periodDurationSeconds;
  const startUnix = input.startUnix ?? fixture.startUnix;
  const expiryUnix = input.expiryUnix ?? fixture.expiryUnix;
  const salt = (input.salt ?? fixture.salt) as Hex;

  if (periodAmount <= 0n) {
    throw new Error("Gate2 preview rejected: period aggregate must be > 0");
  }
  if (perPaymentPref > periodAmount) {
    throw new Error(
      "Gate2 preview rejected: per-payment preference exceeds period aggregate",
    );
  }
  if (periodDuration <= 0) {
    throw new Error("Gate2 preview rejected: period duration must be > 0");
  }
  if (expiryUnix <= startUnix) {
    throw new Error("Gate2 preview rejected: expiry must be after start");
  }

  const env = getSmartAccountsEnvironment(GATE2_CHAIN_ID);
  if (
    getAddress(env.DelegationManager).toLowerCase() !==
    GATE2_DELEGATION_MANAGER.toLowerCase()
  ) {
    throw new Error(
      "Gate2 preview rejected: SDK DelegationManager does not match pinned address",
    );
  }

  const unsigned = createDelegation({
    environment: env,
    from: delegator,
    to: delegate,
    salt,
    scope: {
      type: CaveatType.Erc20PeriodTransfer,
      tokenAddress: token,
      periodAmount,
      periodDuration,
      startDate: startUnix,
    },
    caveats: [
      {
        type: CaveatType.Timestamp,
        afterThreshold: startUnix,
        beforeThreshold: expiryUnix,
      },
      {
        type: CaveatType.Redeemer,
        redeemers: [redeemer],
      },
      {
        type: CaveatType.AllowedTargets,
        targets: [token],
      },
      {
        type: CaveatType.AllowedMethods,
        selectors: ["0xa9059cbb"],
      },
      {
        type: CaveatType.AllowedCalldata,
        startIndex: 16,
        value: pad(payTo),
      },
    ],
  });

  if (unsigned.signature !== "0x") {
    throw new Error("Gate2 preview rejected: expected unsigned signature 0x");
  }

  const message = toDelegationStruct({ ...unsigned, signature: "0x" });
  const delegationHash = hashDelegation(unsigned) as Hex;

  const caveats: Gate2EncodedCaveat[] = unsigned.caveats.map((c) => {
    const meta = roleForEnforcer(c.enforcer as Address, env);
    return {
      role: meta.role,
      enforcer: getAddress(c.enforcer) as Address,
      terms: c.terms as Hex,
      args: (c.args ?? "0x") as Hex,
      human: meta.human,
    };
  });

  const periodCaveat = caveats.find((c) => c.role === "erc20-period-aggregate");
  if (!periodCaveat) {
    throw new Error(
      "Gate2 preview rejected: missing ERC20PeriodTransferEnforcer caveat",
    );
  }

  const lifecycleState = input.lifecycleState ?? "offline-simulated";
  const aggregateUsdc = formatUsdcAtomic(periodAmount);
  const perPaymentUsdc = formatUsdcAtomic(perPaymentPref);

  const humanReviewLines = [
    `State: ${lifecycleState === "offline-simulated" ? "Offline simulated (not active)" : "Prepared but unsigned (not active)"}`,
    `Network: ${GATE2_NETWORK_LABEL} (${GATE2_CHAIN_ID})`,
    `Who controls the money: you, via Hybrid smart account ${GATE2_HYBRID_SA}`,
    `Controller wallet (owner EOA): ${GATE2_OWNER_EOA}`,
    `Who may spend (session delegate): ${delegate}`,
    `Who may redeem: ${redeemer}`,
    `What: Base Sepolia USDC ${GATE2_USDC}`,
    `Period ceiling (enforceable): ${aggregateUsdc} USDC (${periodAmount.toString()} atomic) every ${periodDuration}s`,
    `Per-payment preference (NOT a separate on-chain ceiling): ${perPaymentUsdc} USDC (${perPaymentPref.toString()} atomic)`,
    `Where (payTo): ${payTo}`,
    `Starts: ${isoUtc(startUnix)} · Expires: ${isoUtc(expiryUnix)}`,
    `Period reset: sliding windows of ${periodDuration}s from start (ERC20PeriodTransferEnforcer)`,
    `Signing format: eth_signTypedData_v4 · verifyingContract ${GATE2_DELEGATION_MANAGER}`,
    `Effect of signature: authorizes this Hybrid-bound parent permission only; does not send a public transaction by itself`,
    `Public tx / funding required to create: none`,
    `How to stop: owner submits Hybrid UserOp → DelegationManager.disableDelegation; off-chain signature alone is not globally enumerable`,
    fixture.label,
  ] as const;

  return {
    version: GATE2_PERMISSION_PREVIEW_VERSION,
    authorized: false,
    lifecycleState,
    fixtureLabel: fixture.label,
    chain: {
      chainId: GATE2_CHAIN_ID,
      network: GATE2_NETWORK,
      label: GATE2_NETWORK_LABEL,
    },
    controllerEoa: GATE2_OWNER_EOA,
    delegatorHybrid: GATE2_HYBRID_SA,
    delegate,
    redeemer,
    paymentToken: {
      address: GATE2_USDC,
      symbol: "USDC",
      decimals: GATE2_USDC_DECIMALS,
    },
    amounts: {
      maxPerPaymentAtomic: perPaymentPref,
      maxPerPaymentUsdc: perPaymentUsdc,
      maxPerPaymentEnforcedOnChain: false,
      maxPerPaymentNote:
        "Not contract-enforced on this parent. Parent on-chain ceiling is the period aggregate only. Lab leaves may add ERC20TransferAmountEnforcer per redemption; that is composition under the parent — not a wallet-wide or parent-level per-payment reset. Application policy may still pre-check this preference.",
      aggregatePerPeriodAtomic: periodAmount,
      aggregatePerPeriodUsdc: aggregateUsdc,
      aggregateEnforcedOnChain: true,
    },
    period: {
      durationSeconds: periodDuration,
      resetSemantics:
        "ERC20PeriodTransferEnforcer: spent amount resets each periodDuration window measured from startDate",
      startUnix,
      expiryUnix,
      startIsoUtc: isoUtc(startUnix),
      expiryIsoUtc: isoUtc(expiryUnix),
    },
    payTo,
    caveats,
    replay: {
      salt,
      delegationHash,
      authority: unsigned.authority as Hex,
      note: "Salt + caveats + parties determine the delegation hash; changing any field yields a different permission.",
    },
    signing: {
      method: "eth_signTypedData_v4",
      domainName: "DelegationManager",
      domainVersion: "1",
      verifyingContract: GATE2_DELEGATION_MANAGER,
      primaryType: "Delegation",
      expectedSignerSurface: "owner-eoa-as-hybrid-signer",
      hybridValidation: "ERC-1271 HybridDeleGator owner path",
      typedData: {
        domain: {
          chainId: GATE2_CHAIN_ID,
          name: "DelegationManager",
          version: "1",
          verifyingContract: GATE2_DELEGATION_MANAGER,
        },
        types: SIGNABLE_DELEGATION_TYPED_DATA,
        primaryType: "Delegation",
        message,
      },
      effectOfSignature:
        "Produces an off-chain signed parent delegation with Hybrid SA as delegator. Does not broadcast, fund, or activate on-chain until a later authorized redeem/disable path.",
    },
    publicTxRequiredToCreate: false,
    fundingRequiredToCreate: false,
    revocation: {
      mechanism:
        "Owner-controlled Hybrid ERC-4337 UserOp calling DelegationManager.disableDelegation(delegation)",
      limitations: [
        "Requires a later public UserOp (gas) — not part of Gate 2A offline preview",
        "Off-chain signed delegations are not globally enumerable from chain alone",
        "disableDelegation does not erase historical redeems already executed",
        "MetaMask Activity export may still be needed to audit unknown signatures",
      ],
    },
    architecture: GATE2_ARCHITECTURE,
    frameworkVersion: GATE2_FRAMEWORK_VERSION,
    unsignedDelegation: unsigned,
    humanReviewLines,
    developerEvidence: {
      rawAtomicNextToHuman: true,
      sdkDerived: true,
    },
  };
}

/** Serialize preview for JSON evidence (bigint → string). */
export function serializeGate2Preview(
  preview: Gate2PermissionPreview,
): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify(preview, (_k, v) =>
      typeof v === "bigint" ? v.toString() : v,
    ),
  ) as Record<string, unknown>;
}
