/**
 * D9.2-C C4 — Minimal Jambo /api/demo service response validation.
 *
 * Docs claim static JSON after payment; “no real functionality”.
 * Validation is structural only — does not prove payment or settlement.
 */

export type JamboDemoValidation = {
  readonly ok: boolean;
  readonly reasons: readonly string[];
  readonly demoSemantics: "static-json-claimed";
  readonly provesSettlement: false;
};

/**
 * Accept a JSON object body. Prefer presence of harmless demo markers when
 * present; reject non-objects / empty payloads without inventing required fields
 * beyond "JSON object after 200".
 */
export function validateJamboDemoResponse(input: {
  readonly httpStatus: number;
  readonly body: unknown;
}): JamboDemoValidation {
  const reasons: string[] = [];
  if (input.httpStatus !== 200) {
    reasons.push(`httpStatus ${input.httpStatus} ≠ 200`);
  }
  if (input.body === null || typeof input.body !== "object" || Array.isArray(input.body)) {
    reasons.push("body must be a JSON object");
  } else {
    const obj = input.body as Record<string, unknown>;
    // Soft expectations from demo semantics — informational if missing.
    if (Object.keys(obj).length === 0) {
      reasons.push("empty JSON object");
    }
  }
  return {
    ok: reasons.length === 0,
    reasons,
    demoSemantics: "static-json-claimed",
    provesSettlement: false,
  };
}
