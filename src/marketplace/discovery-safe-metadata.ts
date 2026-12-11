/**
 * D17.2 — Safe handling for untrusted discovery metadata / URIs.
 *
 * NO_PAYMENT / NO_SIGNING — rejects paid (HTTP 402) discovery automatically.
 */

const MAX_TEXT = 2_000;
const MAX_URI = 2_048;
const BLOCKED_HOST_SUFFIXES = [
  ".local",
  ".internal",
  ".localhost",
] as const;

export function sanitizeDiscoveryText(
  value: unknown,
  options?: { readonly maxLength?: number; readonly fallback?: string },
): string {
  const fallback = options?.fallback ?? "";
  const max = options?.maxLength ?? MAX_TEXT;
  if (typeof value !== "string") return fallback;
  let text = value.replace(/<[^>]*>/g, " ");
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  text = text.replace(/\s+/g, " ").trim();
  if (!text) return fallback;
  if (text.length > max) return `${text.slice(0, Math.max(0, max - 3)).trimEnd()}...`;
  return text;
}

/**
 * Card-only description formatting: shorten raw URLs so long paths cannot
 * blow out card layout. Details pages keep the unsanitized full description.
 */
export function formatDiscoverCardDescription(
  value: unknown,
  options?: { readonly maxLength?: number; readonly fallback?: string },
): string {
  const fallback = options?.fallback ?? "Service description not available.";
  const max = options?.maxLength ?? 160;
  const cleaned = sanitizeDiscoveryText(value, {
    maxLength: Math.max(max * 2, 400),
    fallback,
  });
  if (!cleaned) return fallback;

  // Replace absolute URLs with a compact host label (or drop trailing profile URLs).
  let text = cleaned.replace(
    /https?:\/\/[^\s<>"']+/gi,
    (match) => {
      try {
        const url = new URL(match.replace(/[),.;]+$/g, ""));
        if (/taskmarket\.dev/i.test(url.hostname)) {
          return "Taskmarket profile";
        }
        return url.hostname.replace(/^www\./i, "");
      } catch {
        return "link";
      }
    },
  );
  text = text
    .replace(/\bProfile:\s*Taskmarket profile\b/gi, "Taskmarket profile")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return fallback;
  if (text.length > max) {
    return `${text.slice(0, Math.max(0, max - 3)).trimEnd()}...`;
  }
  return text;
}

export function isBlockedDiscoveryHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    if (host.endsWith(suffix)) return true;
  }
  // Private / link-local / metadata IP literals
  if (
    /^(127\.|10\.|0\.|169\.254\.|224\.|255\.|::1$|fc|fd|fe80)/i.test(host)
  ) {
    return true;
  }
  if (/^(192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) return true;
  return false;
}

export type SafeUriResult =
  | { readonly ok: true; readonly href: string }
  | { readonly ok: false; readonly reason: string };

export function validateSafeHttpsUri(
  value: unknown,
  options?: { readonly maxLength?: number },
): SafeUriResult {
  if (typeof value !== "string") {
    return { ok: false, reason: "not_string" };
  }
  const trimmed = value.trim();
  const max = options?.maxLength ?? MAX_URI;
  if (!trimmed || trimmed.length > max) {
    return { ok: false, reason: "empty_or_too_long" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "non_https" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "userinfo_forbidden" };
  }
  if (isBlockedDiscoveryHostname(parsed.hostname)) {
    return { ok: false, reason: "blocked_host" };
  }
  parsed.hash = "";
  return { ok: true, href: parsed.toString() };
}

export function assertUnpaidDiscoveryStatus(status: number): void {
  if (status === 402) {
    throw new Error(
      "paid_discovery_http_402_rejected — AgentHire never satisfies HTTP 402 for discovery",
    );
  }
}
