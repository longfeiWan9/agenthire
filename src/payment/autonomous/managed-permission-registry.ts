/**
 * D15.3-C1 — Application-level overlap safeguard for AgentHire-managed parents.
 * Fail-closed: never silently create a second overlapping active managed parent.
 * Not a wallet-global guarantee; unknown external delegations are out of scope.
 */

import { scopesOverlap, type ManagedPermissionScope } from "./policy-presentation.js";

export const MANAGED_PERMISSION_REGISTRY_VERSION =
  "d153c1-managed-permission-registry@1" as const;

export type ManagedPermissionRecord = {
  readonly id: string;
  readonly scope: ManagedPermissionScope;
  readonly status: "active" | "pending" | "revoked" | "expired" | "replacing";
  readonly createdAtUnix: number;
  readonly updatedAtUnix: number;
  readonly replacesId: string | null;
};

export type OverlapDecision =
  | { readonly ok: true; readonly kind: "create-allowed" }
  | {
      readonly ok: false;
      readonly kind: "overlap-blocked";
      readonly existing: ManagedPermissionRecord;
      readonly message: string;
    }
  | {
      readonly ok: true;
      readonly kind: "replacement-allowed";
      readonly existing: ManagedPermissionRecord;
    };

type Store = {
  version: typeof MANAGED_PERMISSION_REGISTRY_VERSION;
  records: ManagedPermissionRecord[];
};

const DEFAULT_STORE: Store = {
  version: MANAGED_PERMISSION_REGISTRY_VERSION,
  records: [],
};

export class ManagedPermissionRegistry {
  private store: Store;

  constructor(initial?: Store) {
    this.store = initial
      ? {
          version: MANAGED_PERMISSION_REGISTRY_VERSION,
          records: [...initial.records],
        }
      : { ...DEFAULT_STORE, records: [] };
  }

  static fromJson(raw: unknown): ManagedPermissionRegistry {
    if (!raw || typeof raw !== "object") return new ManagedPermissionRegistry();
    const o = raw as { version?: string; records?: unknown };
    if (!Array.isArray(o.records)) return new ManagedPermissionRegistry();
    const records: ManagedPermissionRecord[] = [];
    for (const r of o.records) {
      if (!r || typeof r !== "object") continue;
      const rec = r as ManagedPermissionRecord;
      if (typeof rec.id !== "string" || !rec.scope) continue;
      records.push(rec);
    }
    return new ManagedPermissionRegistry({
      version: MANAGED_PERMISSION_REGISTRY_VERSION,
      records,
    });
  }

  toJson(): Store {
    return {
      version: MANAGED_PERMISSION_REGISTRY_VERSION,
      records: [...this.store.records],
    };
  }

  list(): readonly ManagedPermissionRecord[] {
    return this.store.records;
  }

  get(id: string): ManagedPermissionRecord | undefined {
    return this.store.records.find((r) => r.id === id);
  }

  findActiveOverlapping(
    scope: ManagedPermissionScope,
  ): ManagedPermissionRecord | undefined {
    return this.store.records.find(
      (r) =>
        (r.status === "active" || r.status === "pending" || r.status === "replacing") &&
        scopesOverlap(r.scope, scope),
    );
  }

  /**
   * Assess create vs replace. Fail closed on overlap unless replaceExistingId is set
   * and matches the overlapping active record.
   */
  assessCreate(input: {
    readonly scope: ManagedPermissionScope;
    readonly replaceExistingId?: string | null;
    readonly nowUnix: number;
  }): OverlapDecision {
    const existing = this.findActiveOverlapping(input.scope);
    if (!existing) {
      return { ok: true, kind: "create-allowed" };
    }
    if (
      input.replaceExistingId &&
      input.replaceExistingId === existing.id &&
      (existing.status === "active" || existing.status === "pending")
    ) {
      return { ok: true, kind: "replacement-allowed", existing };
    }
    return {
      ok: false,
      kind: "overlap-blocked",
      existing,
      message:
        "An active AgentHire-managed permission already covers this scope (smart account, network, token, delegate, authority class). Creating another would stack delegated authority. Use safe replacement, or revoke the existing permission first. AgentHire cannot revoke unknown permissions issued outside its registry.",
    };
  }

  registerCreate(input: {
    readonly id: string;
    readonly scope: ManagedPermissionScope;
    readonly nowUnix: number;
    readonly replaceExistingId?: string | null;
  }):
    | { readonly ok: true; readonly record: ManagedPermissionRecord }
    | {
        readonly ok: false;
        readonly decision: OverlapDecision;
        readonly preserved: ManagedPermissionRecord | null;
      } {
    const decision = this.assessCreate({
      scope: input.scope,
      replaceExistingId: input.replaceExistingId,
      nowUnix: input.nowUnix,
    });
    if (!decision.ok) {
      return {
        ok: false,
        decision,
        preserved: decision.existing,
      };
    }

    if (decision.kind === "replacement-allowed") {
      this.patch(decision.existing.id, {
        status: "replacing",
        updatedAtUnix: input.nowUnix,
      });
    }

    const record: ManagedPermissionRecord = {
      id: input.id,
      scope: input.scope,
      status: "pending",
      createdAtUnix: input.nowUnix,
      updatedAtUnix: input.nowUnix,
      replacesId:
        decision.kind === "replacement-allowed" ? decision.existing.id : null,
    };
    this.store.records.push(record);
    return { ok: true, record };
  }

  /**
   * Confirm a pending create. On replacement, mark prior revoked only after
   * verified confirmation of the new record.
   */
  confirmActive(input: {
    readonly id: string;
    readonly nowUnix: number;
    readonly verified: boolean;
  }):
    | { readonly ok: true; readonly record: ManagedPermissionRecord }
    | { readonly ok: false; readonly reason: string; readonly preservedPrior: boolean } {
    const rec = this.get(input.id);
    if (!rec) return { ok: false, reason: "unknown-permission", preservedPrior: true };
    if (!input.verified) {
      return {
        ok: false,
        reason: "verification-required-before-active",
        preservedPrior: true,
      };
    }
    if (rec.replacesId) {
      const prior = this.get(rec.replacesId);
      if (prior && prior.status === "replacing") {
        this.patch(prior.id, {
          status: "revoked",
          updatedAtUnix: input.nowUnix,
        });
      }
    }
    const next = this.patch(input.id, {
      status: "active",
      updatedAtUnix: input.nowUnix,
    });
    return { ok: true, record: next! };
  }

  /**
   * Abort a failed replacement / create — preserve prior permission.
   */
  abortPending(input: {
    readonly id: string;
    readonly nowUnix: number;
    readonly reason: string;
  }): {
    readonly ok: true;
    readonly preservedPriorId: string | null;
    readonly reason: string;
  } {
    const rec = this.get(input.id);
    if (!rec) {
      return { ok: true, preservedPriorId: null, reason: input.reason };
    }
    let preservedPriorId: string | null = null;
    if (rec.replacesId) {
      const prior = this.get(rec.replacesId);
      if (prior && prior.status === "replacing") {
        this.patch(prior.id, {
          status: "active",
          updatedAtUnix: input.nowUnix,
        });
        preservedPriorId = prior.id;
      }
    }
    this.patch(input.id, {
      status: "revoked",
      updatedAtUnix: input.nowUnix,
    });
    return { ok: true, preservedPriorId, reason: input.reason };
  }

  markRevoked(input: {
    readonly id: string;
    readonly nowUnix: number;
    readonly verified: boolean;
  }):
    | { readonly ok: true; readonly record: ManagedPermissionRecord }
    | { readonly ok: false; readonly reason: string } {
    const rec = this.get(input.id);
    if (!rec) return { ok: false, reason: "unknown-permission" };
    if (!input.verified) {
      return { ok: false, reason: "verification-required-before-revoked" };
    }
    const next = this.patch(input.id, {
      status: "revoked",
      updatedAtUnix: input.nowUnix,
    });
    return { ok: true, record: next! };
  }

  markExpired(id: string, nowUnix: number): void {
    this.patch(id, { status: "expired", updatedAtUnix: nowUnix });
  }

  /** Replace a pending temp id with the verified on-chain policy id. */
  rebindId(input: {
    readonly fromId: string;
    readonly toId: string;
    readonly nowUnix: number;
  }):
    | { readonly ok: true; readonly record: ManagedPermissionRecord }
    | { readonly ok: false; readonly reason: string } {
    const from = this.get(input.fromId);
    if (!from) return { ok: false, reason: "unknown-from-id" };
    if (this.get(input.toId)) return { ok: false, reason: "to-id-exists" };
    const idx = this.store.records.findIndex((r) => r.id === input.fromId);
    const next: ManagedPermissionRecord = {
      ...from,
      id: input.toId,
      updatedAtUnix: input.nowUnix,
    };
    this.store.records[idx] = next;
    return { ok: true, record: next };
  }

  private patch(
    id: string,
    patch: Partial<ManagedPermissionRecord>,
  ): ManagedPermissionRecord | undefined {
    const idx = this.store.records.findIndex((r) => r.id === id);
    if (idx < 0) return undefined;
    const next = { ...this.store.records[idx], ...patch, id };
    this.store.records[idx] = next;
    return next;
  }
}

export function scopeFromLocalDemoPolicy(input: {
  readonly ownerAddress: string;
  readonly network: string;
  readonly chainId: number;
  readonly tokenAddress: string;
  readonly sessionKeyAddress: string;
}): ManagedPermissionScope {
  return {
    smartAccountOrOwner: input.ownerAddress,
    network: input.network,
    chainId: input.chainId,
    token: input.tokenAddress,
    delegate: input.sessionKeyAddress,
    authorityClass: "local-demo-lifetime",
  };
}
