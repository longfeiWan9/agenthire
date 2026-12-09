/**
 * D15.3-B1 — Offline ERC-7710 lab types.
 */

import type { ChildProcess } from "node:child_process";
import type {
  Delegation,
  MetaMaskSmartAccount,
  SmartAccountsEnvironment,
} from "@metamask/smart-accounts-kit";
import type {
  Account,
  Address,
  Chain,
  Hex,
  PublicClient,
  Transport,
  WalletClient,
} from "viem";
import type { LAB_MODE, LAB_SELLER_LABEL } from "./constants.ts";

export type LabWallet = WalletClient<Transport, Chain, Account>;

export type LabEnvironmentHandles = {
  readonly mode: typeof LAB_MODE;
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly network: "eip155:31337";
  readonly frameworkVersion: "1.3.0";
  readonly environment: SmartAccountsEnvironment;
  readonly owner: Address;
  readonly delegate: Address;
  readonly facilitator: Address;
  readonly payTo: Address;
  readonly token: Address;
  readonly smartAccountAddress: Address;
  readonly smartAccount: MetaMaskSmartAccount;
  readonly publicClient: PublicClient;
  readonly ownerWallet: LabWallet;
  readonly delegateAccount: Account;
  readonly facilitatorWallet: LabWallet;
  readonly anvil: ChildProcess | null;
  readonly mockErc20Abi: readonly unknown[];
};

export type ParentPermissionRecord = {
  readonly kind: "erc20-period-transfer-parent";
  readonly enforcer: "ERC20PeriodTransferEnforcer";
  readonly token: Address;
  readonly periodAmount: bigint;
  readonly periodDuration: number;
  readonly startDate: number;
  readonly beforeThreshold: number;
  readonly delegate: Address;
  readonly delegation: Delegation;
  readonly permissionContext: Hex;
  readonly spentAtomic: bigint;
};

export type LabPaymentRequirements = {
  readonly scheme: "exact";
  readonly network: "eip155:31337" | "eip155:84532";
  readonly asset: Address;
  readonly amount: string;
  readonly payTo: Address;
  readonly maxTimeoutSeconds: number;
  readonly extra: {
    readonly assetTransferMethod: "erc7710";
    readonly facilitatorAddresses: readonly Address[];
    readonly labFixtureLabel: string;
    readonly sepoliaShapeOfflineOnly?: boolean;
    readonly settlementStillLocalAnvil?: boolean;
    readonly notPublicSettlement?: boolean;
  };
};

export type LabPaymentPayload = {
  readonly x402Version: 2;
  readonly scheme: "exact";
  readonly network: "eip155:31337";
  readonly payload: {
    readonly delegationManager: Hex;
    readonly permissionContext: Hex;
    readonly delegator: Hex;
  };
  readonly accepted: LabPaymentRequirements;
};

export type LabSettleResult =
  | {
      readonly ok: true;
      readonly settled: true;
      readonly txHash: Hex;
      readonly amount: bigint;
      readonly payToBalanceAfter: bigint;
      readonly liveFacilitator: false;
      readonly enforcingContracts: readonly string[];
    }
  | {
      readonly ok: false;
      readonly settled: false;
      readonly reason: string;
      readonly txHash: Hex | null;
      readonly liveFacilitator: false;
      readonly enforcingContracts: readonly string[];
      readonly revertMessage?: string;
    };

export type LabHireResult =
  | {
      readonly ok: true;
      readonly hireId: string;
      readonly amount: bigint;
      readonly settle: Extract<LabSettleResult, { ok: true }>;
      readonly serviceBody: { readonly message: string; readonly lab: true };
      readonly attempts: 1;
    }
  | {
      readonly ok: false;
      readonly hireId: string;
      readonly amount: bigint;
      readonly reason: string;
      readonly settle: LabSettleResult | null;
      readonly attempts: 1;
      readonly layer: "application" | "on-chain" | "seller";
      readonly enforcingContractOrCheck: string;
    };

export type EnforcementLayer = "on-chain" | "application" | "seller";
