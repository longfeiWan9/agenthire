/**
 * D15.3-D4D-G Phase 1 — Localhost HTTP wrapper around IsolatedSignerService.
 *
 * Human-operated arming process only. Never logs private keys or service tokens.
 * Auth: Authorization: Bearer <serviceToken> on mutating routes.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { getAddress, type Hex, isHex } from "viem";
import {
  createIsolatedSignerService,
  type IsolatedSignerService,
  type IsolatedSignerStatus,
} from "./eip3009-isolated-signer-service.ts";
import type { SessionPolicy } from "./eip3009-session-signer.ts";
import { readDurableLedger } from "./eip3009-session-durable-ledger.ts";

export const EIP3009_SIGNER_HTTP_VERSION =
  "d153d4d-g-signer-http-service@1" as const;

export type SignerHttpArmedStatus = {
  readonly version: typeof EIP3009_SIGNER_HTTP_VERSION;
  readonly armed: true;
  readonly enabled: boolean;
  readonly disabledReason: string | null;
  readonly sessionAddress: `0x${string}`;
  readonly listen: { readonly host: string; readonly port: number };
  readonly policy: SessionPolicy;
  readonly sessionId: string;
  readonly ledgerState: string | null;
  readonly activatedAtUnix: number;
  readonly expiresAtUnix: number;
  readonly ttlSeconds: number;
  readonly secrets: "never_included";
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = `${JSON.stringify(body, (_k, v) =>
    typeof v === "bigint" ? v.toString() : v,
  )}\n`;
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  res.end(text);
}

function bearerToken(req: IncomingMessage): string | null {
  const h = req.headers.authorization;
  if (typeof h !== "string") return null;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m?.[1]?.trim() || null;
}

function tokensEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

export type StartSignerHttpServiceInput = {
  readonly privateKey: Hex;
  readonly serviceToken: string;
  readonly policy: SessionPolicy;
  readonly sessionId: string;
  readonly ledgerDir: string;
  readonly host?: string;
  readonly port?: number;
  readonly activatedAtUnix: number;
};

export type SignerHttpServiceHandle = {
  readonly status: () => SignerHttpArmedStatus;
  readonly isolated: IsolatedSignerService;
  readonly close: () => Promise<void>;
  readonly port: number;
  readonly host: string;
};

/**
 * Bind 127.0.0.1 only. Routes:
 * - GET /health — no auth (liveness)
 * - GET /status — no auth (state-only; no secrets)
 * - POST /disable — Bearer token
 * - POST /sign-transfer-with-authorization — Bearer token
 */
export async function startSignerHttpService(
  input: StartSignerHttpServiceInput,
): Promise<SignerHttpServiceHandle> {
  if (!isHex(input.privateKey) || input.privateKey.length !== 66) {
    throw new Error("invalid_private_key_format");
  }
  if (input.serviceToken.length < 16) {
    throw new Error("service_token_too_short");
  }

  const sessionId = input.sessionId;
  const ledgerDir = input.ledgerDir;
  const serviceToken = input.serviceToken;
  const activatedAtUnix = input.activatedAtUnix;
  const expiresAtUnix = input.policy.expiresAtUnix;

  const isolated = createIsolatedSignerService({
    privateKey: input.privateKey,
    policy: input.policy,
    serviceToken,
    getAttemptId: () => readDurableLedger(sessionId, ledgerDir)?.attemptId ?? null,
    requireConsumedAttempt: () =>
      readDurableLedger(sessionId, ledgerDir)?.state === "consumed",
  });

  const host = input.host ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error("signer_http_must_bind_loopback");
  }

  const buildPublicStatus = (): SignerHttpArmedStatus => {
    const st: IsolatedSignerStatus = isolated.status();
    const ledger = readDurableLedger(sessionId, ledgerDir);
    return {
      version: EIP3009_SIGNER_HTTP_VERSION,
      armed: true,
      enabled: st.enabled,
      disabledReason: st.disabledReason,
      sessionAddress: st.sessionAddress!,
      listen: { host, port: (server.address() as { port: number }).port },
      policy: {
        chainId: input.policy.chainId,
        token: getAddress(input.policy.token),
        recipient: getAddress(input.policy.recipient),
        maxAmount: input.policy.maxAmount,
        expiresAtUnix: input.policy.expiresAtUnix,
        oneShot: true,
      },
      sessionId,
      ledgerState: ledger?.state ?? null,
      activatedAtUnix,
      expiresAtUnix,
      ttlSeconds: Math.max(0, expiresAtUnix - activatedAtUnix),
      secrets: "never_included",
    };
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${host}`);
      if (req.method === "GET" && url.pathname === "/health") {
        sendJson(res, 200, { ok: true, version: EIP3009_SIGNER_HTTP_VERSION });
        return;
      }
      if (req.method === "GET" && url.pathname === "/status") {
        sendJson(res, 200, buildPublicStatus());
        return;
      }

      const token = bearerToken(req);
      if (token == null || !tokensEqual(token, serviceToken)) {
        sendJson(res, 401, { ok: false, reason: "auth_required" });
        return;
      }

      if (req.method === "POST" && url.pathname === "/disable") {
        const raw = await readBody(req);
        let reason = "operator_disable";
        try {
          const parsed = JSON.parse(raw || "{}") as { reason?: string };
          if (typeof parsed.reason === "string" && parsed.reason.trim()) {
            reason = parsed.reason.trim().slice(0, 200);
          }
        } catch {
          /* ignore */
        }
        const ok = isolated.disable(reason, { serviceToken });
        sendJson(res, ok ? 200 : 403, {
          ok,
          status: buildPublicStatus(),
        });
        return;
      }

      if (
        req.method === "POST" &&
        url.pathname === "/sign-transfer-with-authorization"
      ) {
        const raw = await readBody(req);
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          sendJson(res, 400, { ok: false, reason: "invalid_json" });
          return;
        }
        const signer = isolated.asConstrainedSigner({ serviceToken });
        if ("ok" in signer && signer.ok === false) {
          sendJson(res, 403, signer);
          return;
        }
        const result = await (
          signer as Exclude<typeof signer, { ok: false }>
        ).signTransferWithAuthorization(body as never);
        // Never echo private material; signature is intentional output.
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      sendJson(res, 404, { ok: false, reason: "not_found" });
    } catch (e) {
      sendJson(res, 500, {
        ok: false,
        reason: `handler_error:${e instanceof Error ? e.message : "unknown"}`,
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(input.port ?? 0, host, () => resolve());
  });

  const addr = server.address();
  if (addr == null || typeof addr === "string") {
    throw new Error("signer_http_bind_failed");
  }

  return {
    status: buildPublicStatus,
    isolated,
    port: addr.port,
    host,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
