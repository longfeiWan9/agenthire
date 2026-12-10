/**
 * Detect Next.js stale Server Action ID failures (dev rebuild / client cache mismatch).
 */

export function isStaleServerActionError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === "string"
        ? err
        : JSON.stringify(err);
  return /Server Action ["'`]?[a-f0-9]+["'`]? was not found|Failed to find Server Action|Cannot find module for page|Failed to find Server Action ".*"/i.test(
    msg,
  );
}

export const STALE_SERVER_ACTION_MESSAGE =
  "This page is out of date with the running app. Reload to continue — your session data on the server is unchanged.";

export function friendlyActionFailure(err: unknown, fallback?: string): string {
  if (isStaleServerActionError(err)) return STALE_SERVER_ACTION_MESSAGE;
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback ?? "Something went wrong. Try again.";
}
