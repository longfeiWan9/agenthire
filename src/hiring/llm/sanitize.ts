/**
 * D10.2-A — Strip secrets / signer material from LLM tool I/O and logs.
 */

const SECRET_KEY_RE =
  /^(api[_-]?key|authorization|private[_-]?key|secret|password|token|signer|mnemonic|seed|payment[_-]?signature|x-payment)$/i;

const SECRET_VALUE_RE =
  /\b(sk-[a-zA-Z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._\-]+|0x[a-fA-F0-9]{64})\b/g;

export function redactSecretsInString(value: string): string {
  return value.replace(SECRET_VALUE_RE, "[REDACTED]");
}

export function sanitizeForModel(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return redactSecretsInString(value).slice(0, 4000);
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((v) => sanitizeForModel(v, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
        continue;
      }
      out[k] = sanitizeForModel(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export function safeJsonForModel(value: unknown): string {
  return JSON.stringify(sanitizeForModel(value));
}
