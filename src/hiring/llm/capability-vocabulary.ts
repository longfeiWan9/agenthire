/**
 * D10.2-C — Canonical capability vocabulary for model-facing discovery.
 * Derived from existing adapter task IDs — not a new capability framework.
 */

import {
  JSON_VALIDATION_CAPABILITY_ID,
  JSON_VALIDATION_TASK_ID,
  JSON_VALIDATION_TASK_TYPE,
} from "../../adapters/agent402-json-validation.ts";
import {
  WALLET_FACTS_CAPABILITY_ID,
  WALLET_FACTS_TASK_ID,
  WALLET_FACTS_TASK_TYPE,
} from "../../adapters/pga-wallet-facts.ts";
import {
  PROTOCOL_DEMO_CAPABILITY_ID,
  PROTOCOL_DEMO_TASK_ID,
  PROTOCOL_DEMO_TASK_TYPE,
} from "../jambo-hire-prep.ts";

export type CapabilityAliasRecord = {
  readonly taskType: string;
  readonly versionedTaskId: string;
  readonly capabilityId: string;
  readonly aliases: readonly string[];
};

export const HIREABLE_CAPABILITY_VOCABULARY: readonly CapabilityAliasRecord[] = [
  {
    taskType: JSON_VALIDATION_TASK_TYPE,
    versionedTaskId: JSON_VALIDATION_TASK_ID,
    capabilityId: JSON_VALIDATION_CAPABILITY_ID,
    aliases: [
      JSON_VALIDATION_TASK_TYPE,
      JSON_VALIDATION_TASK_ID,
      JSON_VALIDATION_CAPABILITY_ID,
      "jsonvalidate",
      "json-validate",
      "json validation",
    ],
  },
  {
    taskType: WALLET_FACTS_TASK_TYPE,
    versionedTaskId: WALLET_FACTS_TASK_ID,
    capabilityId: WALLET_FACTS_CAPABILITY_ID,
    aliases: [
      WALLET_FACTS_TASK_TYPE,
      WALLET_FACTS_TASK_ID,
      WALLET_FACTS_CAPABILITY_ID,
      "wallet facts",
      "base-wallet-facts",
    ],
  },
  {
    // D10.3 — protocol-demo registration for Jambo bridge (not LLM hireable draft).
    taskType: PROTOCOL_DEMO_TASK_TYPE,
    versionedTaskId: PROTOCOL_DEMO_TASK_ID,
    capabilityId: PROTOCOL_DEMO_CAPABILITY_ID,
    aliases: [
      PROTOCOL_DEMO_TASK_TYPE,
      PROTOCOL_DEMO_TASK_ID,
      PROTOCOL_DEMO_CAPABILITY_ID,
      "protocol demo",
      "jambo-protocol-demo",
    ],
  },
] as const;

export function normalizeCapabilityToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Resolve a model-supplied capability token to a vocabulary record, if known.
 * Accepts versioned, unversioned, and cap: forms for documented hireable capabilities.
 */
export function matchCapabilityVocabulary(
  raw: string | null | undefined,
): CapabilityAliasRecord | null {
  if (!raw || typeof raw !== "string") return null;
  const token = normalizeCapabilityToken(raw);
  if (!token) return null;
  for (const record of HIREABLE_CAPABILITY_VOCABULARY) {
    for (const alias of record.aliases) {
      if (normalizeCapabilityToken(alias) === token) return record;
    }
    // Allow unversioned match against versioned id prefix: "json-validation" ↔ "json-validation@1.0"
    if (
      token === record.taskType ||
      token === `${record.taskType}@1.0` ||
      token === record.versionedTaskId ||
      token === record.capabilityId
    ) {
      return record;
    }
  }
  return null;
}

/** True when a free-text query looks like a capability identifier rather than a name search. */
export function looksLikeCapabilityIdentifier(raw: string): boolean {
  const token = normalizeCapabilityToken(raw);
  if (!token) return false;
  if (token.startsWith("cap:")) return true;
  if (token.includes("@")) return true;
  if (matchCapabilityVocabulary(token)) return true;
  // hyphenated capability-style tokens without spaces
  return /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(token) && !token.includes(" ");
}

export function capabilityVocabularyForPrompt(): string {
  return HIREABLE_CAPABILITY_VOCABULARY.map(
    (r) =>
      `- ${r.taskType} | ${r.versionedTaskId} | ${r.capabilityId}`,
  ).join("\n");
}
