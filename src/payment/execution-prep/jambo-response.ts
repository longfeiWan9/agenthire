/**
 * D9.2-C / D9.3-A — Jambo /api/demo response validation (conservative).
 *
 * Schema is incomplete in provider docs (“static JSON”, “no real functionality”).
 * Tighten without inventing mandatory product fields.
 */

export type JamboDemoValidation = {
  readonly ok: boolean;
  readonly reasons: readonly string[];
  readonly demoSemantics: "static-json-claimed";
  readonly provesSettlement: false;
  readonly conservatism: "reject-unknown-top-level-types";
};

const FORBIDDEN_TOP_LEVEL_KEYS = new Set([
  "privateKey",
  "seed",
  "mnemonic",
  "PAYMENT-SIGNATURE",
]);

/**
 * Conservative acceptance:
 * - HTTP 200
 * - plain JSON object (not array/string/null)
 * - non-empty
 * - no obvious secret-bearing keys
 * - reject HTML-looking string bodies
 */
export function validateJamboDemoResponse(input: {
  readonly httpStatus: number;
  readonly body: unknown;
  readonly contentType?: string | null;
}): JamboDemoValidation {
  const reasons: string[] = [];
  if (input.httpStatus !== 200) {
    reasons.push(`httpStatus ${input.httpStatus} ≠ 200`);
  }
  if (
    input.contentType &&
    !/application\/json/i.test(input.contentType) &&
    !/json/i.test(input.contentType)
  ) {
    reasons.push(`unexpected content-type ${input.contentType}`);
  }
  if (typeof input.body === "string") {
    reasons.push("body is string (expected JSON object)");
    if (/<html/i.test(input.body)) {
      reasons.push("body looks like HTML");
    }
  } else if (
    input.body === null ||
    typeof input.body !== "object" ||
    Array.isArray(input.body)
  ) {
    reasons.push("body must be a non-array JSON object");
  } else {
    const obj = input.body as Record<string, unknown>;
    if (Object.keys(obj).length === 0) {
      reasons.push("empty JSON object");
    }
    for (const key of Object.keys(obj)) {
      if (FORBIDDEN_TOP_LEVEL_KEYS.has(key)) {
        reasons.push(`forbidden top-level key: ${key}`);
      }
    }
  }
  return {
    ok: reasons.length === 0,
    reasons,
    demoSemantics: "static-json-claimed",
    provesSettlement: false,
    conservatism: "reject-unknown-top-level-types",
  };
}
