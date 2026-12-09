/**
 * D15.3-C2 — Product workflow for ERC-7710 periodic permissions on local Anvil.
 * Owner Hybrid SA authorization via B1/B2 lab. OPTION_B gate stays closed for
 * normal product; lab hire requires explicit acknowledgeGateClosed.
 */

import { hashDelegation } from "@metamask/smart-accounts-kit/utils";
import { type Hex, getAddress } from "viem";
import {
  LAB_AGGREGATE_CEILING_ATOMIC,
  LAB_PARENT_TTL_SECONDS,
  LAB_PER_PAYMENT_CEILING_ATOMIC,
  LAB_PERIOD_DURATION_SECONDS,
  LAB_SELLER_LABEL,
  OPTION_B_ERC7710_LAB_GATE,
  attemptLabHire,
  bootstrapErc7710LabEnvironment,
  createPeriodicParentPermission,
  revokeDelegationAsOwner,
  type LabEnvironmentHandles,
  type ParentPermissionRecord,
} from "../erc7710-lab/index.ts";
import {
  tryReconnectRunningLab,
  writeLabEnvironmentSnapshot,
} from "../erc7710-lab/local-environment.ts";
import {
  readPeriodicParentAllowance,
  verifyOwnerSignatureShape,
} from "../erc7710-lab/period-state-reader.ts";
import {
  ManagedPermissionRegistry,
  scopeFromLocalDemoPolicy,
} from "./managed-permission-registry.ts";
import {
  readManagedPermissionRegistry,
  writeManagedPermissionRegistry,
} from "./managed-permission-store.ts";
import {
  PERIODIC_STORE_CONCURRENCY_NOTE,
  readPeriodicProductStore,
  selectPeriodicPermission,
  upsertPeriodicPermission,
  withPeriodicStoreLock,
  writePeriodicProductStore,
} from "./periodic-product-store.ts";
import {
  deserializeDelegation,
  serializeDelegation,
  selectFundablePeriodicPermission,
  type PeriodicProductPermissionRecord,
  type PeriodicProductStore,
} from "./periodic-product-types.ts";
import type { ManagedPermissionScope } from "./policy-presentation.ts";

let labHandles: LabEnvironmentHandles | null = null;

export async function ensurePeriodicLabEnvironment(): Promise<LabEnvironmentHandles> {
  if (labHandles) return labHandles;
  const store = readPeriodicProductStore();
  const known = selectFundablePeriodicPermission(store) ?? store.permissions[0];
  const reattached = await tryReconnectRunningLab(
    known
      ? {
          smartAccountAddress: known.smartAccount,
          caveatEnforcers: known.delegation.caveats.map((c) => c.enforcer),
          payTo: known.payTo,
        }
      : undefined,
  );
  if (reattached) {
    labHandles = reattached;
    return reattached;
  }
  labHandles = await bootstrapErc7710LabEnvironment();
  writeLabEnvironmentSnapshot(labHandles);
  return labHandles;
}

export function getOptionBGateState(): typeof OPTION_B_ERC7710_LAB_GATE {
  return OPTION_B_ERC7710_LAB_GATE;
}

function scopeFromHandles(
  handles: LabEnvironmentHandles,
): ManagedPermissionScope {
  return {
    smartAccountOrOwner: handles.smartAccountAddress,
    network: "eip155:31337",
    chainId: 31337,
    token: handles.token,
    delegate: handles.delegate,
    authorityClass: "erc7710-periodic-parent",
  };
}

function toParentRecord(
  product: PeriodicProductPermissionRecord,
): ParentPermissionRecord {
  return {
    kind: "erc20-period-transfer-parent",
    enforcer: "ERC20PeriodTransferEnforcer",
    token: product.token,
    periodAmount: BigInt(product.periodAmountAtomic),
    periodDuration: product.periodDurationSeconds,
    startDate: product.periodStartUnix,
    beforeThreshold: product.expiresAtUnix,
    delegate: product.delegate,
    delegation: deserializeDelegation(product.delegation),
    permissionContext: product.permissionContext,
    spentAtomic: BigInt(product.spentInCurrentPeriodAtomic ?? "0"),
  };
}

function reviewCopy(input: {
  readonly periodAmountAtomic: bigint;
  readonly periodDurationSeconds: number;
  readonly perPaymentMaxAtomic: bigint;
  readonly expiresAtUnix: number;
}): {
  readonly lines: readonly string[];
} {
  const hours = Math.max(1, Math.round(input.periodDurationSeconds / 3600));
  const x = Number(input.periodAmountAtomic) / 1e6;
  const z = Number(input.perPaymentMaxAtomic) / 1e6;
  const expires = new Date(input.expiresAtUnix * 1000).toLocaleString("en-US", {
    timeZone: "Asia/Shanghai",
    dateStyle: "medium",
    timeStyle: "short",
  });
  return {
    lines: [
      `Spend up to ${x} mock USDC every ${hours} hours.`,
      `Maximum ${z} per payment.`,
      `Expires on ${expires} (Asia/Shanghai).`,
      "Applies to this smart account and delegated authority.",
      "This is a permission-specific limit, not a wallet-wide limit.",
    ],
  };
}

export function buildPeriodicCreateReview(input: {
  readonly periodAmountAtomic?: bigint;
  readonly periodDurationSeconds?: number;
  readonly perPaymentMaxAtomic?: bigint;
  readonly ttlSeconds?: number;
}): {
  readonly network: "Local Anvil (eip155:31337)";
  readonly token: "Mock USDC (6 decimals)";
  readonly type: "Periodic";
  readonly publicNetworksDisabled: true;
  readonly lines: readonly string[];
  readonly periodAmountAtomic: string;
  readonly periodDurationSeconds: number;
  readonly perPaymentMaxAtomic: string;
  readonly expiresAtUnix: number;
} {
  const periodAmount = input.periodAmountAtomic ?? LAB_AGGREGATE_CEILING_ATOMIC;
  const periodDuration =
    input.periodDurationSeconds ?? LAB_PERIOD_DURATION_SECONDS;
  const perPayment = input.perPaymentMaxAtomic ?? LAB_PER_PAYMENT_CEILING_ATOMIC;
  const ttl = input.ttlSeconds ?? LAB_PARENT_TTL_SECONDS;
  const expiresAtUnix = Math.floor(Date.now() / 1000) + ttl;
  const copy = reviewCopy({
    periodAmountAtomic: periodAmount,
    periodDurationSeconds: periodDuration,
    perPaymentMaxAtomic: perPayment,
    expiresAtUnix,
  });
  return {
    network: "Local Anvil (eip155:31337)",
    token: "Mock USDC (6 decimals)",
    type: "Periodic",
    publicNetworksDisabled: true,
    lines: copy.lines,
    periodAmountAtomic: periodAmount.toString(),
    periodDurationSeconds: periodDuration,
    perPaymentMaxAtomic: perPayment.toString(),
    expiresAtUnix,
  };
}

function validatePeriodicConfig(input: {
  readonly periodAmountAtomic: bigint;
  readonly periodDurationSeconds: number;
  readonly perPaymentMaxAtomic: bigint;
  readonly ttlSeconds: number;
}): string | null {
  if (input.periodAmountAtomic <= 0n) return "Period allowance must be > 0";
  if (input.periodDurationSeconds < 60) {
    return "Period duration must be at least 60 seconds for lab enforcement";
  }
  if (input.perPaymentMaxAtomic <= 0n) return "Per-payment maximum must be > 0";
  if (input.perPaymentMaxAtomic > input.periodAmountAtomic) {
    return "Per-payment maximum cannot exceed period allowance";
  }
  if (input.ttlSeconds < 60) return "Expiration must be at least 60 seconds";
  return null;
}

async function applyAllowanceRead(
  handles: LabEnvironmentHandles,
  record: PeriodicProductPermissionRecord,
): Promise<PeriodicProductPermissionRecord> {
  const parent = toParentRecord(record);
  const read = await readPeriodicParentAllowance(handles, parent);
  const now = Math.floor(Date.now() / 1000);
  if (read.availability === "unavailable") {
    return {
      ...record,
      remainingAvailability: "unavailable",
      remainingAvailabilityReason: read.reason,
      remainingAtomic: null,
      spentInCurrentPeriodAtomic: null,
      currentPeriodStartUnix: null,
      currentPeriodEndUnix: null,
      status: record.status === "revoked" ? "revoked" : "unverified",
      lastVerifiedAtUnix: now,
      updatedAtUnix: now,
    };
  }
  let status = record.status;
  if (read.disabled) status = "revoked";
  else if (now >= record.expiresAtUnix) status = "expired";
  else if (read.remainingAtomic <= 0n) status = "exhausted";
  else if (record.locallyVerified && !record.pendingConfirmation) status = "active";

  return {
    ...record,
    parentDelegationHash: read.parentDelegationHash,
    onChainDisabled: read.disabled,
    remainingAvailability: "verified",
    remainingAvailabilityReason: null,
    spentInCurrentPeriodAtomic: read.spentInCurrentPeriodAtomic.toString(),
    remainingAtomic: read.remainingAtomic.toString(),
    currentPeriodStartUnix: read.currentPeriodStartUnix,
    currentPeriodEndUnix: read.currentPeriodEndUnix,
    status,
    pendingConfirmation: false,
    lastVerifiedAtUnix: now,
    updatedAtUnix: now,
  };
}

type CreateResult =
  | {
      readonly ok: true;
      readonly permission: PeriodicProductPermissionRecord;
      readonly reviewLines: readonly string[];
      readonly authorization: {
        readonly ownerControlledHybridSa: true;
        readonly signedOffChainDelegation: true;
        readonly onChainRegistrationRequired: false;
        readonly note: string;
      };
    }
  | { readonly ok: false; readonly error: string };

async function createPeriodicProductPermissionUnlocked(input?: {
  readonly periodAmountAtomic?: bigint;
  readonly periodDurationSeconds?: number;
  readonly perPaymentMaxAtomic?: bigint;
  readonly ttlSeconds?: number;
  readonly replaceExistingId?: string | null;
  readonly forceInvalidSignature?: boolean;
}): Promise<CreateResult> {
    const periodAmount =
      input?.periodAmountAtomic ?? LAB_AGGREGATE_CEILING_ATOMIC;
    const periodDuration =
      input?.periodDurationSeconds ?? LAB_PERIOD_DURATION_SECONDS;
    const perPayment =
      input?.perPaymentMaxAtomic ?? LAB_PER_PAYMENT_CEILING_ATOMIC;
    const ttl = input?.ttlSeconds ?? LAB_PARENT_TTL_SECONDS;
    const invalid = validatePeriodicConfig({
      periodAmountAtomic: periodAmount,
      periodDurationSeconds: periodDuration,
      perPaymentMaxAtomic: perPayment,
      ttlSeconds: ttl,
    });
    if (invalid) return { ok: false, error: invalid };

    const handles = await ensurePeriodicLabEnvironment();
    const scope = scopeFromHandles(handles);
    const registry = readManagedPermissionRegistry();
    const now = Math.floor(Date.now() / 1000);
    const pendingId = `periodic-pending-${now}-${Math.random().toString(16).slice(2, 8)}`;

    const assessed = registry.registerCreate({
      id: pendingId,
      scope,
      nowUnix: now,
      replaceExistingId: input?.replaceExistingId ?? null,
    });
    if (!assessed.ok) {
      writeManagedPermissionRegistry(registry);
      return {
        ok: false,
        error: assessed.decision.ok
          ? "Overlap blocked"
          : assessed.decision.message,
      };
    }
    writeManagedPermissionRegistry(registry);

    let parent: ParentPermissionRecord;
    try {
      parent = await createPeriodicParentPermission(handles, {
        periodAmount,
        periodDuration,
        ttlSeconds: ttl,
      });
      if (input?.forceInvalidSignature) {
        parent = {
          ...parent,
          delegation: {
            ...parent.delegation,
            signature: "0x00" as Hex,
          },
        };
      }
    } catch (err) {
      const live = readManagedPermissionRegistry();
      live.abortPending({
        id: pendingId,
        nowUnix: Math.floor(Date.now() / 1000),
        reason: err instanceof Error ? err.message : String(err),
      });
      writeManagedPermissionRegistry(live);
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const sig = verifyOwnerSignatureShape(parent);
    const delegationHash = (() => {
      try {
        return hashDelegation(parent.delegation) as Hex;
      } catch {
        return null;
      }
    })();

    // Off-chain signed parent: Pending until local verification of signature +
    // enforcer readable state. Framework does not require a registration tx.
    let record: PeriodicProductPermissionRecord = {
      id: pendingId,
      budgetKind: "periodic-erc7710-lab",
      title: "Agent spending permission",
      status: "pending",
      pendingConfirmation: true,
      network: "eip155:31337",
      chainId: 31337,
      token: getAddress(parent.token),
      tokenDecimals: 6,
      tokenLabel: "Mock USDC",
      smartAccount: handles.smartAccountAddress,
      owner: handles.owner,
      delegate: getAddress(parent.delegate),
      facilitator: handles.facilitator,
      payTo: handles.payTo,
      periodAmountAtomic: parent.periodAmount.toString(),
      periodDurationSeconds: parent.periodDuration,
      periodStartUnix: parent.startDate,
      perPaymentMaxAtomic: perPayment.toString(),
      expiresAtUnix: parent.beforeThreshold,
      parentDelegationHash: delegationHash,
      permissionContext: parent.permissionContext,
      delegation: serializeDelegation(parent.delegation),
      signatureValid: sig.signatureLooksValid,
      locallyVerified: false,
      onChainDisabled: false,
      remainingAvailability: "unavailable",
      remainingAvailabilityReason: "Pending local verification",
      spentInCurrentPeriodAtomic: null,
      remainingAtomic: null,
      currentPeriodStartUnix: null,
      currentPeriodEndUnix: null,
      lastVerifiedAtUnix: null,
      createdAtUnix: now,
      updatedAtUnix: now,
      replacesId: input?.replaceExistingId ?? null,
      lastRevokeTxHash: null,
      lastSettleTxHash: null,
      note: "Pending local verification of owner-signed periodic parent delegation",
      labOnly: true,
      optionBActive: false,
      browserWalletImplied: false,
    };

    if (!sig.signatureLooksValid) {
      const live = readManagedPermissionRegistry();
      live.abortPending({
        id: pendingId,
        nowUnix: Math.floor(Date.now() / 1000),
        reason: "invalid-owner-signature",
      });
      writeManagedPermissionRegistry(live);
      record = {
        ...record,
        status: "unverified",
        pendingConfirmation: false,
        note: "Owner signature invalid — permission not activated",
      };
      upsertPeriodicPermission(record);
      return {
        ok: false,
        error: "Invalid owner signature — permission left non-active",
      };
    }

    // Local verification: signature ok + period enforcer readable.
    const verified = await applyAllowanceRead(handles, {
      ...record,
      locallyVerified: true,
    });
    if (verified.remainingAvailability === "unavailable") {
      const live = readManagedPermissionRegistry();
      live.abortPending({
        id: pendingId,
        nowUnix: Math.floor(Date.now() / 1000),
        reason: verified.remainingAvailabilityReason ?? "read-failed",
      });
      writeManagedPermissionRegistry(live);
      const failed = {
        ...verified,
        status: "unverified" as const,
        pendingConfirmation: false,
        locallyVerified: false,
        note: "Local verification failed — permission not activated",
      };
      upsertPeriodicPermission(failed);
      return {
        ok: false,
        error:
          verified.remainingAvailabilityReason ??
          "Local verification failed",
      };
    }

    const active: PeriodicProductPermissionRecord = {
      ...verified,
      id: delegationHash ?? pendingId,
      status: "active",
      pendingConfirmation: false,
      locallyVerified: true,
      note: "Active after local verification of owner-signed periodic parent (no on-chain registration tx required)",
    };

    const live = readManagedPermissionRegistry();
    if (delegationHash && delegationHash !== pendingId) {
      live.rebindId({
        fromId: pendingId,
        toId: delegationHash,
        nowUnix: Math.floor(Date.now() / 1000),
      });
    }
    const confirmId = delegationHash ?? pendingId;
    const confirmed = live.confirmActive({
      id: confirmId,
      nowUnix: Math.floor(Date.now() / 1000),
      verified: true,
    });
    if (!confirmed.ok) {
      live.abortPending({
        id: confirmId,
        nowUnix: Math.floor(Date.now() / 1000),
        reason: confirmed.reason,
      });
      writeManagedPermissionRegistry(live);
      const failed = {
        ...active,
        status: "unverified" as const,
        pendingConfirmation: false,
        note: `Registry confirmation failed (${confirmed.reason})`,
      };
      upsertPeriodicPermission(failed);
      return { ok: false, error: confirmed.reason };
    }
    writeManagedPermissionRegistry(live);
    upsertPeriodicPermission(active);
    selectPeriodicPermission(active.id);

    const review = reviewCopy({
      periodAmountAtomic: periodAmount,
      periodDurationSeconds: periodDuration,
      perPaymentMaxAtomic: perPayment,
      expiresAtUnix: parent.beforeThreshold,
    });

  return {
    ok: true,
    permission: active,
    reviewLines: review.lines,
    authorization: {
      ownerControlledHybridSa: true,
      signedOffChainDelegation: true,
      onChainRegistrationRequired: false,
      note:
        "Owner signed the parent delegation via Hybrid smart account. Signing an off-chain delegation is not an on-chain registration; Active means locally verified signature + readable enforcer state.",
    },
  };
}

export async function createPeriodicProductPermission(input?: {
  readonly periodAmountAtomic?: bigint;
  readonly periodDurationSeconds?: number;
  readonly perPaymentMaxAtomic?: bigint;
  readonly ttlSeconds?: number;
  readonly replaceExistingId?: string | null;
  /** Test hook: leave invalid signature. */
  readonly forceInvalidSignature?: boolean;
}): Promise<CreateResult> {
  return withPeriodicStoreLock(() =>
    createPeriodicProductPermissionUnlocked(input),
  );
}

export async function refreshPeriodicProductPermission(
  id: string,
): Promise<
  | { readonly ok: true; readonly permission: PeriodicProductPermissionRecord }
  | { readonly ok: false; readonly error: string }
> {
  const store = readPeriodicProductStore();
  const found = store.permissions.find((p) => p.id === id);
  if (!found) return { ok: false, error: "Permission not found" };
  try {
    const handles = await ensurePeriodicLabEnvironment();
    const next = await applyAllowanceRead(handles, found);
    upsertPeriodicPermission(next);
    return { ok: true, permission: next };
  } catch (err) {
    const failed: PeriodicProductPermissionRecord = {
      ...found,
      remainingAvailability: "unavailable",
      remainingAvailabilityReason:
        err instanceof Error ? err.message : String(err),
      status: found.status === "revoked" ? "revoked" : "unverified",
      updatedAtUnix: Math.floor(Date.now() / 1000),
    };
    upsertPeriodicPermission(failed);
    return { ok: false, error: failed.remainingAvailabilityReason! };
  }
}

type RevokeResult =
  | {
      readonly ok: true;
      readonly permission: PeriodicProductPermissionRecord;
      readonly txHash: Hex;
      readonly mode: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly permission: PeriodicProductPermissionRecord | null;
    };

async function revokePeriodicProductPermissionUnlocked(
  id: string,
): Promise<RevokeResult> {
  const store = readPeriodicProductStore();
  const found = store.permissions.find((p) => p.id === id);
  if (!found) {
    return { ok: false, error: "Permission not found", permission: null };
  }
  const pending: PeriodicProductPermissionRecord = {
    ...found,
    pendingConfirmation: true,
    status: "pending",
    note: "Revocation pending owner UserOp confirmation",
    updatedAtUnix: Math.floor(Date.now() / 1000),
  };
  upsertPeriodicPermission(pending);

  try {
    const handles = await ensurePeriodicLabEnvironment();
    const parent = toParentRecord(found);
    const result = await revokeDelegationAsOwner(handles, parent.delegation);
    const after = await applyAllowanceRead(handles, {
      ...pending,
      lastRevokeTxHash: result.txHash,
    });
    if (!after.onChainDisabled) {
      const restored = {
        ...found,
        pendingConfirmation: false,
        note: "Revocation did not verify disabled on-chain; prior state preserved",
        updatedAtUnix: Math.floor(Date.now() / 1000),
      };
      upsertPeriodicPermission(restored);
      return {
        ok: false,
        error: "Revocation did not verify disabled on-chain",
        permission: restored,
      };
    }
    const revoked: PeriodicProductPermissionRecord = {
      ...after,
      status: "revoked",
      pendingConfirmation: false,
      lastRevokeTxHash: result.txHash,
      note: "Revoked after verified owner UserOp disableDelegation. Settled payments are not reversed. Framework may allow privileged re-enable — not irrevocable.",
    };
    const registry = readManagedPermissionRegistry();
    registry.markRevoked({
      id: revoked.id,
      nowUnix: Math.floor(Date.now() / 1000),
      verified: true,
    });
    writeManagedPermissionRegistry(registry);
    upsertPeriodicPermission(revoked);
    return {
      ok: true,
      permission: revoked,
      txHash: result.txHash,
      mode: result.mode,
    };
  } catch (err) {
    const restored = {
      ...found,
      pendingConfirmation: false,
      note: "Revocation failed; prior permission preserved",
      updatedAtUnix: Math.floor(Date.now() / 1000),
    };
    upsertPeriodicPermission(restored);
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      permission: restored,
    };
  }
}

export async function revokePeriodicProductPermission(
  id: string,
): Promise<RevokeResult> {
  return withPeriodicStoreLock(() =>
    revokePeriodicProductPermissionUnlocked(id),
  );
}

/**
 * Safe replacement: prefer disable old before activating new.
 * On failure after old revoked: truthful replacement-failed; do not invent restore.
 */
export async function replacePeriodicProductPermission(input: {
  readonly existingId: string;
  readonly periodAmountAtomic?: bigint;
  readonly periodDurationSeconds?: number;
  readonly perPaymentMaxAtomic?: bigint;
  readonly ttlSeconds?: number;
}): Promise<
  | {
      readonly ok: true;
      readonly permission: PeriodicProductPermissionRecord;
      readonly revokedPrevious: true;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly oldRevoked: boolean;
      readonly permission: PeriodicProductPermissionRecord | null;
    }
> {
  return withPeriodicStoreLock(async () => {
    const revoke = await revokePeriodicProductPermissionUnlocked(
      input.existingId,
    );
    if (!revoke.ok) {
      return {
        ok: false,
        error: `Replacement aborted: could not revoke prior permission (${revoke.error})`,
        oldRevoked: false,
        permission: revoke.permission,
      };
    }
    const created = await createPeriodicProductPermissionUnlocked({
      periodAmountAtomic: input.periodAmountAtomic,
      periodDurationSeconds: input.periodDurationSeconds,
      perPaymentMaxAtomic: input.perPaymentMaxAtomic,
      ttlSeconds: input.ttlSeconds,
      replaceExistingId: null,
    });
    if (!created.ok) {
      const failedNote: PeriodicProductPermissionRecord | null = revoke.permission
        ? {
            ...revoke.permission,
            status: "replacement-failed",
            note: `Replacement failed after old permission revoked: ${created.error}. Old permission remains revoked on-chain; AgentHire does not silently restore it.`,
            updatedAtUnix: Math.floor(Date.now() / 1000),
          }
        : null;
      if (failedNote) upsertPeriodicPermission(failedNote);
      return {
        ok: false,
        error: `replacement failed; old permission revoked — ${created.error}`,
        oldRevoked: true,
        permission: failedNote,
      };
    }
    return {
      ok: true,
      permission: created.permission,
      revokedPrevious: true,
    };
  });
}

export async function executeLabHireWithSelectedPeriodic(input: {
  readonly permissionId: string;
  readonly amountAtomic: bigint;
  readonly acknowledgeGateClosed: true;
  readonly hireId?: string;
}): Promise<
  | {
      readonly ok: true;
      readonly hire: Extract<
        Awaited<ReturnType<typeof attemptLabHire>>,
        { ok: true }
      >;
      readonly permission: PeriodicProductPermissionRecord;
      readonly sellerLabel: typeof LAB_SELLER_LABEL;
      readonly selectedMatchesPolicies: true;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly hire: Awaited<ReturnType<typeof attemptLabHire>> | null;
      readonly permission: PeriodicProductPermissionRecord | null;
    }
> {
  if (OPTION_B_ERC7710_LAB_GATE.optionBActive) {
    return {
      ok: false,
      error: "Product Option B gate must remain closed",
      hire: null,
      permission: null,
    };
  }
  if (!input.acknowledgeGateClosed) {
    return {
      ok: false,
      error: "Lab hire requires acknowledgeGateClosed",
      hire: null,
      permission: null,
    };
  }

  const store = readPeriodicProductStore();
  const found = store.permissions.find((p) => p.id === input.permissionId);
  if (!found) {
    return {
      ok: false,
      error: "Selected permission not found in Spending Policies store",
      hire: null,
      permission: null,
    };
  }
  if (store.selectedPermissionId !== found.id) {
    selectPeriodicPermission(found.id);
  }
  if (found.status !== "active" && found.status !== "exhausted") {
    return {
      ok: false,
      error: `Permission status ${found.status} cannot settle lab hires`,
      hire: null,
      permission: found,
    };
  }

  const handles = await ensurePeriodicLabEnvironment();
  // Ensure selected parent identity is the same object used for hire (no hidden second parent).
  const parent = toParentRecord(found);
  const hire = await attemptLabHire({
    handles,
    parent,
    amountAtomic: input.amountAtomic,
    hireId: input.hireId,
    buyerConfigExtras: {
      maxPerPaymentAtomic: BigInt(found.perPaymentMaxAtomic),
    },
  });

  if (!hire.ok) {
    // Failed payments must not be counted as settled spending.
    const refreshed = await applyAllowanceRead(handles, found);
    upsertPeriodicPermission(refreshed);
    return {
      ok: false,
      error: hire.reason,
      hire,
      permission: refreshed,
    };
  }

  const refreshed = await applyAllowanceRead(handles, {
    ...found,
    lastSettleTxHash: hire.settle.txHash,
  });
  upsertPeriodicPermission(refreshed);
  return {
    ok: true,
    hire,
    permission: refreshed,
    sellerLabel: LAB_SELLER_LABEL,
    selectedMatchesPolicies: true,
  };
}

export function listPeriodicProductPermissions(): PeriodicProductStore {
  return readPeriodicProductStore();
}

export function periodicConcurrencyNote(): string {
  return PERIODIC_STORE_CONCURRENCY_NOTE;
}

/** Exported for tests that need to inject handles without re-bootstrap. */
export function __setLabHandlesForTests(
  handles: LabEnvironmentHandles | null,
): void {
  labHandles = handles;
}

// Keep unused import referenced for type docs / future lifetime scope helper.
void scopeFromLocalDemoPolicy;
void writePeriodicProductStore;
void ManagedPermissionRegistry;
