/**
 * D15.3-B1 — Local seller fixture using MetaMask Exact ERC-7710 scheme fields.
 *
 * Label: "AgentHire ERC-7710 Lab Fixture" — NOT Agent402 / PGA / third-party.
 * Returns HTTP 402 unpaid challenges; settles via local facilitator before
 * returning a successful service body.
 */

import { createServer, type IncomingMessage, type Server } from "node:http";
import { getAddress, type Address } from "viem";
import {
  LAB_PER_PAYMENT_CEILING_ATOMIC,
  LAB_SELLER_LABEL,
} from "./constants.ts";
import {
  settleLabPayment,
  verifyLabPayment,
} from "./local-facilitator.ts";
import type {
  LabEnvironmentHandles,
  LabPaymentPayload,
  LabPaymentRequirements,
} from "./types.ts";

export type LabSellerFixture = {
  readonly label: typeof LAB_SELLER_LABEL;
  readonly baseUrl: string;
  readonly paidPath: string;
  readonly close: () => Promise<void>;
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function buildRequirements(
  handles: LabEnvironmentHandles,
  amountAtomic: bigint,
  overrides?: Partial<{
    asset: Address;
    payTo: Address;
    assetTransferMethod: string | undefined;
    facilitatorAddresses: readonly Address[];
    /** Offline shape override only — does not change local settlement chain. */
    network: "eip155:31337" | "eip155:84532";
    labFixtureLabel: string;
  }>,
): LabPaymentRequirements | Record<string, unknown> {
  const method =
    overrides && "assetTransferMethod" in overrides
      ? overrides.assetTransferMethod
      : "erc7710";
  const extra: Record<string, unknown> = {
    labFixtureLabel: overrides?.labFixtureLabel ?? LAB_SELLER_LABEL,
  };
  if (method !== undefined) {
    extra.assetTransferMethod = method;
  }
  extra.facilitatorAddresses =
    overrides?.facilitatorAddresses ?? [handles.facilitator];
  if (overrides?.network === "eip155:84532") {
    extra.sepoliaShapeOfflineOnly = true;
    extra.settlementStillLocalAnvil = true;
    extra.notPublicSettlement = true;
  }

  return {
    scheme: "exact",
    network: overrides?.network ?? "eip155:31337",
    asset: getAddress(overrides?.asset ?? handles.token),
    amount: String(amountAtomic),
    payTo: getAddress(overrides?.payTo ?? handles.payTo),
    maxTimeoutSeconds: 60,
    extra,
  };
}

export async function startLabSellerFixture(input: {
  readonly handles: LabEnvironmentHandles;
  readonly amountAtomic?: bigint;
  readonly port?: number;
  readonly requireErc7710?: boolean;
}): Promise<LabSellerFixture> {
  const amountAtomic =
    input.amountAtomic ?? LAB_PER_PAYMENT_CEILING_ATOMIC / 2n;
  const requireErc7710 = input.requireErc7710 !== false;
  const paidPath = "/lab/erc7710/paid-service";

  const server: Server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/lab/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            label: LAB_SELLER_LABEL,
            note: "lab-fixture-not-external-seller",
          }),
        );
        return;
      }

      if (req.method === "POST" && url.pathname === paidPath) {
        const paymentHeader = req.headers["payment-signature"] ??
          req.headers["x-payment"] ??
          req.headers["payment"];
        if (!paymentHeader) {
          const requirements = buildRequirements(
            input.handles,
            amountAtomic,
          ) as LabPaymentRequirements;
          if (
            requireErc7710 &&
            requirements.extra.assetTransferMethod !== "erc7710"
          ) {
            res.writeHead(500);
            res.end("misconfigured fixture");
            return;
          }
          res.writeHead(402, {
            "content-type": "application/json",
            "payment-required": Buffer.from(
              JSON.stringify({
                x402Version: 2,
                accepts: [requirements],
                resource: { url: `${url.origin}${paidPath}` },
              }),
            ).toString("base64url"),
          });
          res.end(
            JSON.stringify({
              x402Version: 2,
              accepts: [requirements],
              error: "Payment required",
              labFixture: LAB_SELLER_LABEL,
            }),
          );
          return;
        }

        const raw =
          typeof paymentHeader === "string"
            ? paymentHeader
            : paymentHeader[0]!;
        let payment: LabPaymentPayload;
        try {
          payment = JSON.parse(raw) as LabPaymentPayload;
        } catch {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "INVALID_PAYMENT_JSON" }));
          return;
        }

        if (
          requireErc7710 &&
          payment.accepted?.extra?.assetTransferMethod !== "erc7710"
        ) {
          res.writeHead(402, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              error: "MISSING_OR_INCOMPATIBLE_ERC7710",
              labFixture: LAB_SELLER_LABEL,
            }),
          );
          return;
        }

        const requirements = payment.accepted;
        const verified = await verifyLabPayment({
          handles: input.handles,
          requirements,
          payment,
        });
        if (!verified.ok) {
          res.writeHead(402, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              error: verified.reason,
              labFixture: LAB_SELLER_LABEL,
            }),
          );
          return;
        }

        const settled = await settleLabPayment({
          handles: input.handles,
          requirements,
          payment,
        });
        if (!settled.ok) {
          // Never return a false success receipt.
          res.writeHead(402, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              error: settled.reason,
              revertMessage: settled.revertMessage,
              settled: false,
              labFixture: LAB_SELLER_LABEL,
            }),
          );
          return;
        }

        res.writeHead(200, {
          "content-type": "application/json",
          "payment-response": JSON.stringify({
            success: true,
            txHash: settled.txHash,
            networkId: "eip155:31337",
          }),
        });
        res.end(
          JSON.stringify({
            message: "lab service delivered after on-chain settlement",
            lab: true,
            label: LAB_SELLER_LABEL,
            txHash: settled.txHash,
            amount: settled.amount.toString(),
          }),
        );
        return;
      }

      // Allow POST body payment for orchestrator-driven tests without headers.
      if (req.method === "POST" && url.pathname === `${paidPath}/direct`) {
        const body = await readBody(req);
        const parsed = JSON.parse(body) as {
          payment: LabPaymentPayload;
        };
        const payment = parsed.payment;
        const requirements = payment.accepted;
        const verified = await verifyLabPayment({
          handles: input.handles,
          requirements,
          payment,
        });
        if (!verified.ok) {
          res.writeHead(402, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: verified.reason, settled: false }));
          return;
        }
        const settled = await settleLabPayment({
          handles: input.handles,
          requirements,
          payment,
        });
        if (!settled.ok) {
          res.writeHead(402, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              error: settled.reason,
              revertMessage: settled.revertMessage,
              settled: false,
            }),
          );
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            message: "lab service delivered after on-chain settlement",
            lab: true,
            label: LAB_SELLER_LABEL,
            txHash: settled.txHash,
            amount: settled.amount.toString(),
          }),
        );
        return;
      }

      res.writeHead(404);
      res.end("not found");
    } catch (error) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  });

  const port = input.port ?? 0;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("lab seller failed to bind");
  }

  return {
    label: LAB_SELLER_LABEL,
    baseUrl: `http://127.0.0.1:${address.port}`,
    paidPath,
    close: async () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

export function buildLabPaymentRequirements(
  handles: LabEnvironmentHandles,
  amountAtomic: bigint,
  overrides?: Parameters<typeof buildRequirements>[2],
): LabPaymentRequirements {
  return buildRequirements(
    handles,
    amountAtomic,
    overrides,
  ) as LabPaymentRequirements;
}
