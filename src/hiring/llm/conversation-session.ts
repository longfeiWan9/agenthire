/**
 * D15.2 — Bounded in-memory conversation session store.
 *
 * Server-owned only. Client-supplied history is never authoritative.
 * Explicit limitations: process-local, lost on restart, no DB, no cross-node sync.
 *
 * MOCK_LLM_SAFE / NO_PAYMENT / NO_SIGNING
 */

import { randomBytes } from "node:crypto";

export const CONVERSATION_SESSION_SCHEMA_VERSION =
  "d152-conversation-session@1" as const;

/** Default idle expiry — sessions are not durable. */
export const CONVERSATION_SESSION_TTL_MS = 30 * 60 * 1000;

/** Max retained transcript turns (user + assistant each count). */
export const CONVERSATION_SESSION_MAX_TURNS = 24;

/** Max concurrent in-flight turns per session. */
export const CONVERSATION_SESSION_MAX_IN_FLIGHT = 1;

export type ConversationMessageRole = "user" | "assistant" | "system";

export type ConversationMessage = {
  readonly role: ConversationMessageRole;
  readonly content: string;
  readonly at: string;
};

export type PreparedHireSessionRef = {
  readonly hireJobId: string | null;
  readonly applicationHireId: string | null;
  readonly selectedProviderKey: string | null;
  readonly capabilityId: string | null;
  readonly taskFingerprint: string;
  readonly preparedAt: string;
  /** Prepared hire is unauthorized draft only — never payment. */
  readonly paymentReady: false;
  readonly signingPerformed: false;
};

export type ConversationSessionState = {
  readonly schemaVersion: typeof CONVERSATION_SESSION_SCHEMA_VERSION;
  readonly sessionId: string;
  readonly createdAt: string;
  expiresAt: string;
  readonly ownerToken: string;
  messages: ConversationMessage[];
  objective: string | null;
  selectedProviderKey: string | null;
  selectedCapabilityId: string | null;
  selectedAgentLabel: string | null;
  selectedServiceLabel: string | null;
  knownInputs: Record<string, unknown>;
  missingInputs: string[];
  preparedHire: PreparedHireSessionRef | null;
  /** Cumulative model requests across turns in this session. */
  sessionModelRequests: number;
  sessionToolCalls: number;
  sessionDraftHires: number;
  /** Soft estimated cost accumulator for diagnostics (mock = 0). */
  sessionEstimatedCostUsd: number;
  inFlight: boolean;
  lastTaskFingerprint: string | null;
  transportLabel: "mocked" | "scripted" | "openai" | "deterministic" | "none";
  notes: string[];
};

export type ConversationSessionStoreOptions = {
  readonly ttlMs?: number;
  readonly maxTurns?: number;
  readonly now?: () => number;
};

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString("hex")}`;
}

export function fingerprintTask(args: {
  readonly text: string;
  readonly structuredInputs?: Record<string, unknown>;
  readonly selectedProviderKey?: string | null;
  readonly capabilityId?: string | null;
}): string {
  const payload = JSON.stringify({
    text: args.text.trim().toLowerCase(),
    structuredInputs: args.structuredInputs ?? null,
    selectedProviderKey: args.selectedProviderKey ?? null,
    capabilityId: args.capabilityId ?? null,
  });
  // Lightweight non-crypto fingerprint for stale-hire isolation (not a secret).
  let h = 0;
  for (let i = 0; i < payload.length; i++) {
    h = (h * 31 + payload.charCodeAt(i)) | 0;
  }
  return `tf_${(h >>> 0).toString(16)}`;
}

/**
 * Process-local session store. Not durable across restarts or workers.
 */
export class ConversationSessionStore {
  private readonly sessions = new Map<string, ConversationSessionState>();
  private readonly ttlMs: number;
  private readonly maxTurns: number;
  private readonly now: () => number;

  constructor(options: ConversationSessionStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? CONVERSATION_SESSION_TTL_MS;
    this.maxTurns = options.maxTurns ?? CONVERSATION_SESSION_MAX_TURNS;
    this.now = options.now ?? Date.now;
  }

  create(args?: {
    readonly ownerToken?: string;
    readonly transportLabel?: ConversationSessionState["transportLabel"];
  }): ConversationSessionState {
    this.cleanupExpired();
    const t = this.now();
    const session: ConversationSessionState = {
      schemaVersion: CONVERSATION_SESSION_SCHEMA_VERSION,
      sessionId: newId("cs"),
      createdAt: iso(t),
      expiresAt: iso(t + this.ttlMs),
      ownerToken: args?.ownerToken ?? newId("own"),
      messages: [],
      objective: null,
      selectedProviderKey: null,
      selectedCapabilityId: null,
      selectedAgentLabel: null,
      selectedServiceLabel: null,
      knownInputs: {},
      missingInputs: [],
      preparedHire: null,
      sessionModelRequests: 0,
      sessionToolCalls: 0,
      sessionDraftHires: 0,
      sessionEstimatedCostUsd: 0,
      inFlight: false,
      lastTaskFingerprint: null,
      transportLabel: args?.transportLabel ?? "mocked",
      notes: [
        "IN_MEMORY_ONLY / NO_DB / LOST_ON_RESTART",
        "Client-supplied conversation history is not trusted",
      ],
    };
    this.sessions.set(session.sessionId, session);
    return session;
  }

  get(sessionId: string): ConversationSessionState | null {
    this.cleanupExpired();
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    if (Date.parse(session.expiresAt) <= this.now()) {
      this.sessions.delete(sessionId);
      return null;
    }
    return session;
  }

  /**
   * Load session only when ownerToken matches. Prevents cross-session reuse.
   */
  getAuthorized(
    sessionId: string,
    ownerToken: string,
  ): ConversationSessionState | null {
    const session = this.get(sessionId);
    if (!session) return null;
    if (session.ownerToken !== ownerToken) return null;
    return session;
  }

  touch(session: ConversationSessionState): void {
    session.expiresAt = iso(this.now() + this.ttlMs);
  }

  appendMessage(
    session: ConversationSessionState,
    role: ConversationMessageRole,
    content: string,
  ): void {
    session.messages.push({
      role,
      content: content.slice(0, 4_000),
      at: iso(this.now()),
    });
    if (session.messages.length > this.maxTurns) {
      session.messages = session.messages.slice(-this.maxTurns);
    }
    this.touch(session);
  }

  tryBeginTurn(session: ConversationSessionState): boolean {
    if (session.inFlight) return false;
    session.inFlight = true;
    this.touch(session);
    return true;
  }

  endTurn(session: ConversationSessionState): void {
    session.inFlight = false;
    this.touch(session);
  }

  clearPreparedHire(session: ConversationSessionState): void {
    session.preparedHire = null;
  }

  resetForNewTask(session: ConversationSessionState): void {
    session.objective = null;
    session.selectedProviderKey = null;
    session.selectedCapabilityId = null;
    session.selectedAgentLabel = null;
    session.selectedServiceLabel = null;
    session.knownInputs = {};
    session.missingInputs = [];
    session.preparedHire = null;
    session.lastTaskFingerprint = null;
    session.sessionModelRequests = 0;
    session.sessionToolCalls = 0;
    session.sessionDraftHires = 0;
    session.sessionEstimatedCostUsd = 0;
    // Drop prior-task user/assistant turns so contextText cannot revive a
    // stale capability match (e.g. old wallet-facts wording) on the new task.
    session.messages = [];
    this.touch(session);
  }

  delete(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  size(): number {
    this.cleanupExpired();
    return this.sessions.size;
  }

  cleanupExpired(): number {
    const t = this.now();
    let removed = 0;
    for (const [id, session] of this.sessions) {
      if (Date.parse(session.expiresAt) <= t) {
        this.sessions.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  /** Test helper — force-expire a session. */
  forceExpire(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.expiresAt = iso(this.now() - 1);
  }
}

/** Default process-local store for the Next.js server runtime. */
let defaultStore: ConversationSessionStore | null = null;

export function getDefaultConversationSessionStore(): ConversationSessionStore {
  if (!defaultStore) {
    defaultStore = new ConversationSessionStore();
  }
  return defaultStore;
}

/** Tests only — replace / clear the default store. */
export function resetDefaultConversationSessionStore(
  store?: ConversationSessionStore,
): void {
  defaultStore = store ?? new ConversationSessionStore();
}

export function describeConversationSessionLimitations(): readonly string[] {
  return [
    "In-memory only — lost on process restart",
    "Not shared across multiple Node workers / serverless instances",
    `Idle TTL ${CONVERSATION_SESSION_TTL_MS}ms`,
    `Max ${CONVERSATION_SESSION_MAX_TURNS} transcript turns retained`,
    "Owner token required; client cannot forge another user's session",
    "Stale prepared hire bound to task fingerprint — not reusable across tasks",
  ] as const;
}
