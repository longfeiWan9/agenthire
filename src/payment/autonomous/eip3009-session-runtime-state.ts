/**
 * D15.3-D4D-F2 — Persistent runtime state location + single-instance lock
 * for EIP-3009 session ledgers.
 *
 * Default: ~/Library/Application Support/AgentHire/eip3009-sessions (macOS)
 * or ~/.config/agenthire/eip3009-sessions. Override: AGENTHIRE_EIP3009_STATE_DIR.
 * Never under docs/ or git-tracked paths for production acceptance tests.
 */

import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";
import { homedir, platform } from "node:os";
import { join } from "node:path";

export const EIP3009_RUNTIME_STATE_VERSION =
  "d153d4d-f2-runtime-state@1" as const;

export function defaultEip3009RuntimeStateDir(): string {
  if (process.env.AGENTHIRE_EIP3009_STATE_DIR?.trim()) {
    return process.env.AGENTHIRE_EIP3009_STATE_DIR.trim();
  }
  if (platform() === "darwin") {
    return join(
      homedir(),
      "Library",
      "Application Support",
      "AgentHire",
      "eip3009-sessions",
    );
  }
  if (platform() === "win32") {
    const base =
      process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
    return join(base, "AgentHire", "eip3009-sessions");
  }
  return join(homedir(), ".config", "agenthire", "eip3009-sessions");
}

export function assertRuntimeStateDirAllowed(dir: string): {
  readonly ok: true;
} | { readonly ok: false; readonly reason: string } {
  const normalized = dir.replace(/\\/g, "/");
  if (normalized.includes("/docs/day15/") || normalized.includes("/docs/day14/")) {
    return {
      ok: false,
      reason:
        "runtime state must not live under docs/ evidence trees (reset/git risk)",
    };
  }
  if (normalized.includes("/.git/") || normalized.endsWith("/.git")) {
    return { ok: false, reason: "runtime state must not live under .git" };
  }
  return { ok: true };
}

export type InstanceLockHandle = {
  readonly dir: string;
  readonly pid: number;
  readonly release: () => void;
};

/**
 * Exclusive single-signer-instance lock via O_EXCL pid file.
 * Unsupported multi-writer configs are rejected.
 */
export function acquireExclusiveSignerInstanceLock(
  dir: string = defaultEip3009RuntimeStateDir(),
):
  | { readonly ok: true; readonly handle: InstanceLockHandle }
  | { readonly ok: false; readonly reason: string } {
  const allow = assertRuntimeStateDirAllowed(dir);
  if (!allow.ok) return allow;

  mkdirSync(dir, { recursive: true });
  const lockPath = join(dir, "signer-instance.lock");
  try {
    const fd = openSync(lockPath, "wx");
    const body = `${JSON.stringify({
      version: EIP3009_RUNTIME_STATE_VERSION,
      pid: process.pid,
      acquiredAtIso: new Date().toISOString(),
    })}\n`;
    writeSync(fd, body);
    closeSync(fd);
    return {
      ok: true,
      handle: {
        dir,
        pid: process.pid,
        release: () => {
          try {
            const raw = JSON.parse(readFileSync(lockPath, "utf8")) as {
              pid?: number;
            };
            if (raw.pid === process.pid) unlinkSync(lockPath);
          } catch {
            /* ignore */
          }
        },
      },
    };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      let holder = "unknown";
      try {
        holder = readFileSync(lockPath, "utf8").trim();
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        reason: `another_signer_instance_holds_lock:${holder.slice(0, 120)}`,
      };
    }
    return {
      ok: false,
      reason: `lock_acquire_failed:${String((e as Error).message ?? e)}`,
    };
  }
}

export function runtimeLedgerDir(
  dir: string = defaultEip3009RuntimeStateDir(),
): string {
  return join(dir, "ledgers");
}

/** Best-effort exclusive create for consume CAS across processes. */
export function tryExclusiveCreate(path: string, contents: string): boolean {
  try {
    const fd = openSync(path, "wx");
    writeSync(fd, contents);
    closeSync(fd);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
}

export function writeAtomicFile(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}`;
  writeFileSync(tmp, contents);
  renameSync(tmp, path);
}

const INIT_MARKER = "runtime-initialized.json";

export function runtimeInitMarkerPath(
  dir: string = defaultEip3009RuntimeStateDir(),
): string {
  return join(dir, INIT_MARKER);
}

/**
 * Explicit human/runtime initialization. Missing marker ⇒ fail closed
 * (do not silently recreate a fresh unconsumed authorization).
 */
export function ensureRuntimeStateScaffold(
  dir: string = defaultEip3009RuntimeStateDir(),
): string {
  const allow = assertRuntimeStateDirAllowed(dir);
  if (!allow.ok) throw new Error(allow.reason);
  mkdirSync(runtimeLedgerDir(dir), { recursive: true });
  const readme = join(dir, "README.txt");
  if (!existsSync(readme)) {
    writeFileSync(
      readme,
      [
        "AgentHire EIP-3009 session runtime state",
        "NOT git-tracked. Do not copy private keys here.",
        `version=${EIP3009_RUNTIME_STATE_VERSION}`,
        "",
      ].join("\n"),
    );
  }
  const marker = runtimeInitMarkerPath(dir);
  if (!existsSync(marker)) {
    writeAtomicFile(
      marker,
      `${JSON.stringify({
        version: EIP3009_RUNTIME_STATE_VERSION,
        initializedAtIso: new Date().toISOString(),
        note: "Explicit scaffold — consume/create require this marker",
      })}\n`,
    );
  }
  return dir;
}

/**
 * Fail closed when the durable runtime directory was never initialized.
 * Missing state must NOT be treated as a fresh unconsumed authorization.
 */
export function assertRuntimeStateInitialized(
  dir: string = defaultEip3009RuntimeStateDir(),
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const allow = assertRuntimeStateDirAllowed(dir);
  if (!allow.ok) return allow;
  if (!existsSync(dir)) {
    return { ok: false, reason: "runtime_state_dir_missing" };
  }
  if (!existsSync(runtimeInitMarkerPath(dir))) {
    return { ok: false, reason: "runtime_state_not_initialized" };
  }
  if (!existsSync(runtimeLedgerDir(dir))) {
    return { ok: false, reason: "runtime_ledger_dir_missing" };
  }
  return { ok: true };
}
