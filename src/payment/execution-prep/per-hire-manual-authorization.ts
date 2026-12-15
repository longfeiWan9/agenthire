/**
 * D14.1-B — Independent per-hire manual authorization.
 *
 * Created only after explicit user approval of the exact current terms.
 * Bound to hireId + quoteFingerprint + approvalFingerprint + payer.
 * Cannot arise from connect / quote load / browse alone.
 *
 * Independent of historical D13.5-B / D13.7-B one-shot experiment permissions.
 *
 * GATE_CLOSED default / NO_AUTO_AUTHORIZE
 */

import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { getAddress, isAddressEqual } from "viem";
import type { QuoteProvenance } from "./quote-provenance.ts";
import type { ManualPaymentPolicy } from "./manual-payment-policy.ts";
import {
  assertIsolatedTestNeverPaysLive,
  policyAllowsAuthorizeUi,
  policyAllowsLiveNetworkPayment,
} from "./manual-payment-policy.ts";
import { assertEligibleForLiveExecution } from "./quote-provenance.ts";

export const PER_HIRE_MANUAL_AUTH_VERSION =
  "d141b-per-hire-manual-authorization@1" as const;

export type PerHireManualAuthStatus =
  | "pending_terms"
  | "authorized"
  | "consumed"
  | "expired"
  | "invalidated";

export type PerHireManualAuthorization = {
  readonly version: typeof PER_HIRE_MANUAL_AUTH_VERSION;
  readonly authorizationId: string;
  readonly hireId: string;
  readonly quoteFingerprint: string;
  readonly approvalFingerprint: string;
  readonly payer: `0x${string}`;
  readonly chainId: 8453;
  readonly amountAtomic: string;
  readonly asset: string;
  readonly recipient: string;
  readonly resourceUrl: string;
  readonly provenance: QuoteProvenance;
  readonly status: PerHireManualAuthStatus;
  readonly authorizedAtIso: string | null;
  readonly expiresAtIso: string;
  readonly consumedAtIso: string | null;
  readonly policyMode: ManualPaymentPolicy["mode"];
  /** True only under activated acceptance (still requires separate Authorize). */
  readonly opensLiveGate: boolean;
  readonly liveNetworkPayment: boolean;
  readonly notes: readonly string[];
};

export class PerHireManualAuthError extends Error {
  readonly code:
    | "TERMS_NOT_EXPLICIT"
    | "QUOTE_MISMATCH"
    | "PAYER_MISMATCH"
    | "EXPIRED"
    | "ALREADY_CONSUMED"
    | "INVALIDATED"
    | "POLICY_DENIES"
    | "PROVENANCE_BLOCKS_LIVE"
    | "NOT_FOUND";
  constructor(code: PerHireManualAuthError["code"], message: string) {
    super(message);
    this.name = "PerHireManualAuthError";
    this.code = code;
  }
}

type StoreShape = {
  readonly version: typeof PER_HIRE_MANUAL_AUTH_VERSION;
  readonly records: readonly PerHireManualAuthorization[];
};

function emptyStore(): StoreShape {
  return { version: PER_HIRE_MANUAL_AUTH_VERSION, records: [] };
}

function authMap(): Map<string, PerHireManualAuthorization> {
  const g = globalThis as typeof globalThis & {
    __d141bPerHireAuth?: Map<string, PerHireManualAuthorization>;
  };
  if (!g.__d141bPerHireAuth) g.__d141bPerHireAuth = new Map();
  return g.__d141bPerHireAuth;
}

function defaultAuthDir(): string {
  return join(process.cwd(), "docs/day14/evidence/d141c/auth");
}

function storePath(dir: string): string {
  return join(dir, "per-hire-manual-auth.json");
}

function atomicWrite(path: string, value: StoreShape): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}

function persist(dir: string): void {
  const records = [...authMap().values()];
  atomicWrite(storePath(dir), {
    version: PER_HIRE_MANUAL_AUTH_VERSION,
    records,
  });
}

function hydrateFromDisk(dir: string): void {
  const path = storePath(dir);
  if (!existsSync(path)) return;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as StoreShape;
    if (parsed.version !== PER_HIRE_MANUAL_AUTH_VERSION) return;
    const map = authMap();
    for (const row of parsed.records) {
      if (row?.hireId) map.set(row.hireId, row);
    }
  } catch {
    /* ignore corrupt — fail closed by leaving memory empty for missing keys */
  }
}

export function resetPerHireManualAuthForTests(): void {
  authMap().clear();
}

export function getPerHireManualAuthorization(
  hireId: string,
): PerHireManualAuthorization | null {
  return authMap().get(hireId) ?? null;
}

/**
 * Explicit user confirmation of exact current terms → per-hire authorization.
 * Does not open the live gate. Does not perform wallet spend.
 */
export function createPerHireManualAuthorization(input: {
  readonly hireId: string;
  readonly quoteFingerprint: string;
  readonly approvalFingerprint: string;
  readonly payer: `0x${string}`;
  readonly chainId: number;
  readonly amountAtomic: string;
  readonly asset: string;
  readonly recipient: string;
  readonly resourceUrl: string;
  readonly provenance: QuoteProvenance;
  readonly policy: ManualPaymentPolicy;
  readonly explicitUserApproval: true;
  readonly confirmedExactTerms: true;
  readonly nowIso?: string;
  readonly evidenceDir?: string;
}): PerHireManualAuthorization {
  assertIsolatedTestNeverPaysLive(input.policy);

  if (input.explicitUserApproval !== true || input.confirmedExactTerms !== true) {
    throw new PerHireManualAuthError(
      "TERMS_NOT_EXPLICIT",
      "per-hire authorization requires explicit user approval of exact current terms",
    );
  }
  if (input.chainId !== 8453) {
    throw new PerHireManualAuthError(
      "PAYER_MISMATCH",
      `chainId ${input.chainId} ≠ 8453`,
    );
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(input.payer)) {
    throw new PerHireManualAuthError("PAYER_MISMATCH", "invalid payer");
  }

  const liveArmed = policyAllowsLiveNetworkPayment(input.policy);
  if (liveArmed) {
    try {
      assertEligibleForLiveExecution(input.provenance);
    } catch {
      throw new PerHireManualAuthError(
        "PROVENANCE_BLOCKS_LIVE",
        `provenance=${input.provenance} cannot authorize live signing/execution`,
      );
    }
  } else if (
    input.policy.mode === "acceptance" &&
    !input.policy.realAcceptanceActivated
  ) {
    throw new PerHireManualAuthError(
      "POLICY_DENIES",
      "acceptance mode requested but durable activation is not active",
    );
  } else if (
    input.policy.mode === "self-service" &&
    !input.policy.liveNetworkPaymentEnabled
  ) {
    throw new PerHireManualAuthError(
      "POLICY_DENIES",
      "self-service mode requested but AGENTHIRE_MVP_PAID_X402 is not YES",
    );
  }

  const constraints = input.policy.constraints;
  if (input.amountAtomic !== constraints.perHireMaxAtomic) {
    throw new PerHireManualAuthError(
      "QUOTE_MISMATCH",
      `amount ${input.amountAtomic} ≠ policy per-hire max ${constraints.perHireMaxAtomic}`,
    );
  }
  if (
    getAddress(input.asset) !== constraints.asset ||
    getAddress(input.recipient) !== constraints.recipient
  ) {
    throw new PerHireManualAuthError(
      "QUOTE_MISMATCH",
      "asset/recipient outside operational policy constraints",
    );
  }
  if (input.resourceUrl !== constraints.endpointUrl) {
    throw new PerHireManualAuthError(
      "QUOTE_MISMATCH",
      "resource/endpoint outside operational policy constraints",
    );
  }

  const now = input.nowIso ? new Date(input.nowIso) : new Date();
  const expiresAt = new Date(now.getTime() + constraints.validityMs);
  const payer = getAddress(input.payer) as `0x${string}`;

  const record: PerHireManualAuthorization = {
    version: PER_HIRE_MANUAL_AUTH_VERSION,
    authorizationId: randomUUID(),
    hireId: input.hireId,
    quoteFingerprint: input.quoteFingerprint,
    approvalFingerprint: input.approvalFingerprint,
    payer,
    chainId: 8453,
    amountAtomic: input.amountAtomic,
    asset: getAddress(input.asset),
    recipient: getAddress(input.recipient),
    resourceUrl: input.resourceUrl,
    provenance: input.provenance,
    status: "authorized",
    authorizedAtIso: now.toISOString(),
    expiresAtIso: expiresAt.toISOString(),
    consumedAtIso: null,
    policyMode: input.policy.mode,
    opensLiveGate: liveArmed,
    liveNetworkPayment: liveArmed,
    notes: [
      "Per-hire manual authorization after explicit terms confirmation",
      "Independent of D13.5-B / D13.7-B experiment one-shots",
      `policy.mode=${input.policy.mode}; authorizeUi=${policyAllowsAuthorizeUi(input.policy)}`,
      liveArmed
        ? "Acceptance active — Confirm arms Authorize; wallet spend still requires PO Authorize + signature"
        : "Does not open live gate; policy alone is not wallet spend",
      `provenance=${input.provenance}`,
    ],
  };

  authMap().set(input.hireId, record);
  const dir = input.evidenceDir ?? defaultAuthDir();
  try {
    persist(dir);
  } catch {
    /* best-effort durable mirror */
  }
  return record;
}

export function assertPerHireAuthUsable(input: {
  readonly hireId: string;
  readonly quoteFingerprint: string;
  readonly approvalFingerprint: string;
  readonly payer: `0x${string}`;
  readonly nowMs?: number;
}): PerHireManualAuthorization {
  const auth = authMap().get(input.hireId);
  if (!auth) {
    throw new PerHireManualAuthError(
      "NOT_FOUND",
      `no per-hire authorization for hire ${input.hireId}`,
    );
  }
  if (auth.status === "consumed") {
    throw new PerHireManualAuthError(
      "ALREADY_CONSUMED",
      "per-hire authorization already consumed",
    );
  }
  if (auth.status === "invalidated") {
    throw new PerHireManualAuthError(
      "INVALIDATED",
      "per-hire authorization invalidated",
    );
  }
  const nowMs = input.nowMs ?? Date.now();
  if (Date.parse(auth.expiresAtIso) <= nowMs) {
    authMap().set(input.hireId, { ...auth, status: "expired" });
    throw new PerHireManualAuthError("EXPIRED", "per-hire authorization expired");
  }
  if (auth.quoteFingerprint !== input.quoteFingerprint) {
    throw new PerHireManualAuthError(
      "QUOTE_MISMATCH",
      "authorization quoteFingerprint mismatch",
    );
  }
  if (auth.approvalFingerprint !== input.approvalFingerprint) {
    throw new PerHireManualAuthError(
      "QUOTE_MISMATCH",
      "authorization approvalFingerprint mismatch",
    );
  }
  if (!isAddressEqual(auth.payer, getAddress(input.payer))) {
    throw new PerHireManualAuthError(
      "PAYER_MISMATCH",
      "authorization payer mismatch",
    );
  }
  if (auth.status !== "authorized") {
    throw new PerHireManualAuthError(
      "TERMS_NOT_EXPLICIT",
      `authorization status=${auth.status}`,
    );
  }
  return auth;
}

export function consumePerHireManualAuthorization(
  hireId: string,
  evidenceDir?: string,
): PerHireManualAuthorization {
  const auth = authMap().get(hireId);
  if (!auth) {
    throw new PerHireManualAuthError("NOT_FOUND", `no auth for hire ${hireId}`);
  }
  if (auth.status === "consumed") {
    throw new PerHireManualAuthError(
      "ALREADY_CONSUMED",
      "already consumed — no second spend",
    );
  }
  const next: PerHireManualAuthorization = {
    ...auth,
    status: "consumed",
    consumedAtIso: new Date().toISOString(),
  };
  authMap().set(hireId, next);
  try {
    persist(evidenceDir ?? defaultAuthDir());
  } catch {
    /* best-effort */
  }
  return next;
}

export function invalidatePerHireManualAuthorization(hireId: string): void {
  const auth = authMap().get(hireId);
  if (!auth) return;
  if (auth.status === "consumed") return;
  authMap().set(hireId, { ...auth, status: "invalidated" });
}

export function loadPerHireManualAuthFromEvidence(dir: string): void {
  hydrateFromDisk(dir);
}

export function perHireAuthFingerprint(auth: PerHireManualAuthorization): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        authorizationId: auth.authorizationId,
        hireId: auth.hireId,
        quoteFingerprint: auth.quoteFingerprint,
        approvalFingerprint: auth.approvalFingerprint,
        payer: auth.payer.toLowerCase(),
      }),
      "utf8",
    )
    .digest("hex");
}
