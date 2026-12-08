/**
 * D15.3-B1 — Isolated experimental Option B buyer adapter (offline only).
 *
 * Default product gate stays CLOSED. Requires explicit lab config + parent
 * permission context. Builds one leaf via createx402DelegationProvider under
 * the shared parent; does not open live autonomous payment.
 */

import { createx402DelegationProvider } from "@metamask/smart-accounts-kit/experimental";
import { x402Erc7710Client } from "@metamask/x402";
import { type Address, getAddress } from "viem";
import {
  LAB_LEAF_EXPIRY_SECONDS,
  LAB_PER_PAYMENT_CEILING_ATOMIC,
  OPTION_B_ERC7710_LAB_GATE,
} from "./constants.ts";
import type {
  LabEnvironmentHandles,
  LabPaymentPayload,
  LabPaymentRequirements,
  ParentPermissionRecord,
} from "./types.ts";

export type OptionBLabBuyerConfig = {
  readonly enabledExplicitly: true;
  readonly mode: "OFFLINE_LAB_ONLY";
  readonly acknowledgeGateClosed: true;
  readonly parent: ParentPermissionRecord;
  readonly maxPerPaymentAtomic?: bigint;
  readonly expirySeconds?: number;
  readonly redeemers?: readonly Address[];
};

export function assertOptionBLabConfig(
  config: OptionBLabBuyerConfig | null | undefined,
): asserts config is OptionBLabBuyerConfig {
  if (!config || config.enabledExplicitly !== true) {
    throw new Error(
      "Option B ERC-7710 lab buyer requires explicit local test config (enabledExplicitly=true)",
    );
  }
  if (OPTION_B_ERC7710_LAB_GATE.open || OPTION_B_ERC7710_LAB_GATE.optionBActive) {
    throw new Error("Product Option B gate must remain CLOSED during lab use");
  }
}

export function rejectIfMissingErc7710(input: {
  readonly assetTransferMethod?: unknown;
}): {
  readonly ok: false;
  readonly reason: "MISSING_OR_INCOMPATIBLE_ERC7710";
  readonly layer: "application";
  readonly enforcingContractOrCheck: "buyer-adapter:assetTransferMethod";
} | null {
  if (input.assetTransferMethod !== "erc7710") {
    return {
      ok: false,
      reason: "MISSING_OR_INCOMPATIBLE_ERC7710",
      layer: "application",
      enforcingContractOrCheck: "buyer-adapter:assetTransferMethod",
    };
  }
  return null;
}

export async function buildOptionBLabPaymentPayload(input: {
  readonly handles: LabEnvironmentHandles;
  readonly config: OptionBLabBuyerConfig;
  readonly requirements: LabPaymentRequirements;
}): Promise<
  | { readonly ok: true; readonly payment: LabPaymentPayload }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly layer: "application";
      readonly enforcingContractOrCheck: string;
    }
> {
  assertOptionBLabConfig(input.config);
  const missing = rejectIfMissingErc7710({
    assetTransferMethod: input.requirements.extra.assetTransferMethod,
  });
  if (missing) return missing;

  const amount = BigInt(input.requirements.amount);
  const maxPer =
    input.config.maxPerPaymentAtomic ?? LAB_PER_PAYMENT_CEILING_ATOMIC;
  if (amount > maxPer) {
    return {
      ok: false,
      reason: "PER_PAYMENT_CEILING_EXCEEDED",
      layer: "application",
      enforcingContractOrCheck:
        "buyer-adapter:maxPerPaymentAtomic (app guard; on-chain leaf also caps via ERC20TransferAmountEnforcer)",
    };
  }

  const redeemers = (
    input.config.redeemers ?? [input.handles.facilitator]
  ).map((a) => getAddress(a));

  const provider = createx402DelegationProvider({
    account: input.handles.delegateAccount,
    environment: input.handles.environment,
    parentPermissionContext: input.config.parent.permissionContext,
    expirySeconds: input.config.expirySeconds ?? LAB_LEAF_EXPIRY_SECONDS,
    redeemers: { addresses: redeemers, requireRedeemers: true },
  });

  // Also exercise the MetaMask x402 client wrapper for payload shape.
  const client = new x402Erc7710Client({ delegationProvider: provider });
  const created = await client.createPaymentPayload(2, input.requirements);
  const body = created.payload as {
    delegationManager?: string;
    permissionContext?: string;
    delegator?: string;
  };
  if (
    !body.delegationManager ||
    !body.permissionContext ||
    !body.delegator
  ) {
    return {
      ok: false,
      reason: "INVALID_BUYER_PAYLOAD",
      layer: "application",
      enforcingContractOrCheck: "x402Erc7710Client.createPaymentPayload",
    };
  }

  return {
    ok: true,
    payment: {
      x402Version: 2,
      scheme: "exact",
      network: "eip155:31337",
      payload: {
        delegationManager: body.delegationManager as `0x${string}`,
        permissionContext: body.permissionContext as `0x${string}`,
        delegator: body.delegator as `0x${string}`,
      },
      accepted: input.requirements,
    },
  };
}
