/**
 * D15.3-B1 — Offline hire orchestrator for the ERC-7710 lab slice.
 * Exactly one paid attempt per hire call. Verifies settlement against chain.
 */

import { getAddress } from "viem";
import {
  buildOptionBLabPaymentPayload,
  type OptionBLabBuyerConfig,
  rejectIfMissingErc7710,
} from "./buyer-adapter.ts";
import { LAB_SELLER_LABEL } from "./constants.ts";
import { readTokenBalance } from "./local-environment.ts";
import {
  settleLabPayment,
  verifyLabPayment,
} from "./local-facilitator.ts";
import { buildLabPaymentRequirements } from "./seller-fixture.ts";
import type {
  LabEnvironmentHandles,
  LabHireResult,
  LabPaymentRequirements,
  ParentPermissionRecord,
} from "./types.ts";

let hireCounter = 0;

export async function attemptLabHire(input: {
  readonly handles: LabEnvironmentHandles;
  readonly parent: ParentPermissionRecord;
  readonly amountAtomic: bigint;
  readonly hireId?: string;
  readonly requirementsOverrides?: Parameters<
    typeof buildLabPaymentRequirements
  >[2];
  readonly buyerConfigExtras?: Partial<
    Omit<OptionBLabBuyerConfig, "enabledExplicitly" | "mode" | "acknowledgeGateClosed" | "parent">
  >;
  /** When true, skip redeem and force a settlement failure path for tests. */
  readonly forceSettlementFailure?: boolean;
}): Promise<LabHireResult> {
  const hireId = input.hireId ?? `lab-hire-${++hireCounter}`;
  const amount = input.amountAtomic;

  const requirements = buildLabPaymentRequirements(
    input.handles,
    amount,
    input.requirementsOverrides,
  );

  const methodCheck = rejectIfMissingErc7710({
    assetTransferMethod: (requirements.extra as { assetTransferMethod?: unknown })
      .assetTransferMethod,
  });
  if (methodCheck) {
    return {
      ok: false,
      hireId,
      amount,
      reason: methodCheck.reason,
      settle: null,
      attempts: 1,
      layer: methodCheck.layer,
      enforcingContractOrCheck: methodCheck.enforcingContractOrCheck,
    };
  }

  const buyerConfig: OptionBLabBuyerConfig = {
    enabledExplicitly: true,
    mode: "OFFLINE_LAB_ONLY",
    acknowledgeGateClosed: true,
    parent: input.parent,
    ...input.buyerConfigExtras,
  };

  const built = await buildOptionBLabPaymentPayload({
    handles: input.handles,
    config: buyerConfig,
    requirements: requirements as LabPaymentRequirements,
  });
  if (!built.ok) {
    return {
      ok: false,
      hireId,
      amount,
      reason: built.reason,
      settle: null,
      attempts: 1,
      layer: built.layer,
      enforcingContractOrCheck: built.enforcingContractOrCheck,
    };
  }

  const payment = built.payment;
  const verified = await verifyLabPayment({
    handles: input.handles,
    requirements: payment.accepted,
    payment,
  });
  if (!verified.ok) {
    return {
      ok: false,
      hireId,
      amount,
      reason: verified.reason,
      settle: null,
      attempts: 1,
      layer: "seller",
      enforcingContractOrCheck: "local-facilitator:verifyLabPayment",
    };
  }

  if (input.forceSettlementFailure) {
    return {
      ok: false,
      hireId,
      amount,
      reason: "FORCED_SETTLEMENT_FAILURE",
      settle: {
        ok: false,
        settled: false,
        reason: "FORCED_SETTLEMENT_FAILURE",
        txHash: null,
        liveFacilitator: false,
        enforcingContracts: ["test-harness"],
      },
      attempts: 1,
      layer: "seller",
      enforcingContractOrCheck: "orchestrator:forceSettlementFailure",
    };
  }

  const balanceBefore = await readTokenBalance(
    input.handles,
    input.handles.payTo,
  );
  const settle = await settleLabPayment({
    handles: input.handles,
    requirements: payment.accepted,
    payment,
  });

  if (!settle.ok) {
    // Under concurrency another hire may move payTo balance; only assert
    // local non-effect when this attempt produced no settlement tx.
    if (settle.txHash === null) {
      const balanceAfter = await readTokenBalance(
        input.handles,
        input.handles.payTo,
      );
      if (balanceAfter < balanceBefore) {
        throw new Error(
          "INVARIANT: failed settlement decreased payTo balance — aborting",
        );
      }
    }
    return {
      ok: false,
      hireId,
      amount,
      reason: settle.reason,
      settle,
      attempts: 1,
      layer: "on-chain",
      enforcingContractOrCheck:
        settle.revertMessage ??
        settle.enforcingContracts.join("|"),
    };
  }

  // Exactly one attempt; confirm chain delta.
  const expected = balanceBefore + amount;
  if (settle.payToBalanceAfter !== expected) {
    return {
      ok: false,
      hireId,
      amount,
      reason: "SETTLEMENT_BALANCE_MISMATCH",
      settle,
      attempts: 1,
      layer: "on-chain",
      enforcingContractOrCheck: "MockERC20.balanceOf(payTo)",
    };
  }

  return {
    ok: true,
    hireId,
    amount,
    settle,
    serviceBody: {
      message: "lab service delivered after on-chain settlement",
      lab: true,
    },
    attempts: 1,
  };
}

export function describeLabFixtureBoundary(): {
  readonly label: typeof LAB_SELLER_LABEL;
  readonly isExternalSeller: false;
  readonly isAgent402: false;
  readonly productOptionBActive: false;
} {
  return {
    label: LAB_SELLER_LABEL,
    isExternalSeller: false,
    isAgent402: false,
    productOptionBActive: false,
  };
}

export function normalizeAddress(value: string): string {
  return getAddress(value);
}
