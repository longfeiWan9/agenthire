/**
 * D15.3-D4D-G — Single-attempt autonomous EIP-3009 hire runner.
 *
 * - Consumes durable one-shot ledger BEFORE signing
 * - Signs ONLY via ConstrainedEip3009Signer / HTTP client
 * - Builds PAYMENT-SIGNATURE with @x402 ExactEvmScheme (v2)
 * - Live paid POST requires explicit confirm env (Phase 2); dry-run uses fixture
 * - Zero retries: any ambiguity ⇒ uncertain + disable signer + read-only reconcile
 */

import { createServer, type Server } from "node:http";
import { ExactEvmScheme } from "@x402/evm";
import { x402Client } from "@x402/core/client";
import { x402HTTPClient } from "@x402/core/http";
import { getAddress, isAddressEqual, type Hex } from "viem";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_MAX_AMOUNT_ATOMIC,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.ts";
import {
  SEPOLIA_QUICKNODE_PINS,
  type MvpSessionPins,
} from "./mvp-session-pins.ts";
import {
  consumeDurableLedger,
  markDurableCompleted,
  markDurableSubmitted,
  markDurableUncertainAndDisable,
  readDurableLedger,
} from "./eip3009-session-durable-ledger.ts";
import type { ConstrainedEip3009Signer } from "./eip3009-session-signer.ts";
import {
  buildPinnedPaymentRequired,
} from "../x402-buyer/protocol-adapter.ts";
import {
  createPinnedPaymentRequirementsSelector,
  pinExactEip3009Offer,
  toSdkPaymentRequirements,
} from "../x402-buyer/offer-pin.ts";
import type { PaymentRequiredEnvelope } from "../x402-buyer/types.ts";
import { parsePaymentResponseHeader } from "../x402-buyer/payment-response.ts";

export const EIP3009_HIRE_RUNNER_VERSION =
  "d153d4d-g-autonomous-hire-runner@1" as const;

export const REQUIRED_OFFER = {
  scheme: "exact",
  network: "eip155:84532",
  amountAtomic: "1000",
  asset: G1_BASE_SEPOLIA_USDC,
  payTo: G1_APPROVED_RECIPIENT,
  extraName: "USDC",
  extraVersion: "2",
} as const;

/** Circle USDC EIP-712 name is "USD Coin". Sepolia fixtures also use "USDC". */
const USDC_EIP712_NAMES = new Set(["USDC", "USD Coin"]);

function isSessionEip3009UsdcExtra(
  extra: Record<string, unknown> | undefined,
): extra is { name: string; version: string } {
  if (!extra) return false;
  const method = extra.assetTransferMethod;
  if (method != null && method !== "eip3009") return false;
  if (extra.verifyingContract != null) return false;
  if (typeof extra.name !== "string" || !USDC_EIP712_NAMES.has(extra.name)) {
    return false;
  }
  return String(extra.version) === REQUIRED_OFFER.extraVersion;
}

export type SelectedExactOffer = {
  readonly index: number;
  readonly scheme: "exact";
  readonly network: "eip155:84532" | "eip155:8453";
  readonly chainId: 84532 | 8453;
  readonly amount: string;
  readonly asset: string;
  readonly payTo: string;
  readonly maxTimeoutSeconds: number;
  readonly extra: { readonly name: string; readonly version: string };
};

export function selectAuthorizedExactOffer(
  envelope: PaymentRequiredEnvelope,
  pins: MvpSessionPins = SEPOLIA_QUICKNODE_PINS,
):
  | { readonly ok: true; readonly offer: SelectedExactOffer; readonly matchCount: 1 }
  | { readonly ok: false; readonly reason: string; readonly matchCount: number } {
  if (envelope.x402Version !== 2) {
    return {
      ok: false,
      reason: `x402Version_${envelope.x402Version}_not_2`,
      matchCount: 0,
    };
  }
  const accepts = Array.isArray(envelope.accepts) ? envelope.accepts : [];
  const matches: SelectedExactOffer[] = [];
  accepts.forEach((a, index) => {
    const extra = a.extra as Record<string, unknown> | undefined;
    const ok =
      a.scheme === REQUIRED_OFFER.scheme &&
      a.network === pins.network &&
      String(a.amount) === REQUIRED_OFFER.amountAtomic &&
      String(a.asset).toLowerCase() === pins.asset.toLowerCase() &&
      String(a.payTo).toLowerCase() === pins.recipient.toLowerCase() &&
      isSessionEip3009UsdcExtra(extra);
    if (ok) {
      matches.push({
        index,
        scheme: "exact",
        network: pins.network,
        chainId: pins.chainId,
        amount: String(a.amount),
        asset: String(a.asset),
        payTo: String(a.payTo),
        maxTimeoutSeconds: Number(a.maxTimeoutSeconds),
        extra: { name: extra.name, version: "2" },
      });
    }
  });
  if (matches.length !== 1) {
    return {
      ok: false,
      reason:
        matches.length === 0
          ? "no_matching_authorized_offer"
          : "ambiguous_multiple_matching_offers",
      matchCount: matches.length,
    };
  }
  return { ok: true, offer: matches[0]!, matchCount: 1 };
}

function redactSecrets(value: unknown): unknown {
  if (value == null) return value;
  if (typeof value === "string") {
    if (value.startsWith("0x") && value.length === 132) return "[sig_redacted]";
    if (value.length > 80 && /^[A-Za-z0-9+/=]+$/.test(value)) {
      return `[b64_${value.length}]`;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lk = k.toLowerCase();
      if (
        lk.includes("private") ||
        lk.includes("token") ||
        lk === "payment-signature" ||
        lk === "signature"
      ) {
        out[k] = "[redacted]";
      } else {
        out[k] = redactSecrets(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Bridge ConstrainedEip3009Signer → ExactEvmScheme signTypedData.
 * Max one invocation. Validates domain/message against authorized pin.
 */
export function createConstrainedTypedDataBridge(input: {
  readonly signer: ConstrainedEip3009Signer;
  readonly sessionAddress: `0x${string}`;
  readonly attemptId: string;
  readonly expectedAmount: bigint;
  readonly expectedPayTo: `0x${string}`;
  readonly expectedToken: `0x${string}`;
  readonly expectedChainId: number;
  /** EIP-712 domain name from the selected quote. Circle USDC is "USD Coin". */
  readonly expectedDomainName: string;
}): {
  readonly address: `0x${string}`;
  readonly signTypedData: (params: {
    domain: Record<string, unknown>;
    types: Record<string, unknown>;
    primaryType: string;
    message: Record<string, unknown>;
  }) => Promise<Hex>;
  readonly signCalls: () => number;
} {
  let calls = 0;
  return {
    address: input.sessionAddress,
    signCalls: () => calls,
    async signTypedData(params) {
      calls += 1;
      if (calls > 1) throw new Error("sign_limit_exceeded");
      if (params.primaryType !== "TransferWithAuthorization") {
        throw new Error("primaryType_not_TransferWithAuthorization");
      }
      const domain = params.domain;
      if (Number(domain.chainId) !== input.expectedChainId) {
        throw new Error("domain_chainId_mismatch");
      }
      if (
        String(domain.name) !== input.expectedDomainName ||
        String(domain.version) !== "2"
      ) {
        throw new Error("domain_name_version_mismatch");
      }
      if (
        !isAddressEqual(
          getAddress(String(domain.verifyingContract)),
          input.expectedToken,
        )
      ) {
        throw new Error("domain_verifyingContract_mismatch");
      }
      const message = params.message;
      const from = getAddress(String(message.from));
      const to = getAddress(String(message.to));
      const value =
        typeof message.value === "bigint"
          ? message.value
          : BigInt(String(message.value));
      if (!isAddressEqual(from, input.sessionAddress)) {
        throw new Error("from_must_be_session");
      }
      if (!isAddressEqual(to, input.expectedPayTo)) {
        throw new Error("to_payTo_mismatch");
      }
      if (value !== input.expectedAmount) {
        throw new Error("amount_mismatch");
      }
      const validAfter =
        typeof message.validAfter === "bigint"
          ? Number(message.validAfter)
          : Number(message.validAfter);
      const validBefore =
        typeof message.validBefore === "bigint"
          ? Number(message.validBefore)
          : Number(message.validBefore);
      const nonce = String(message.nonce) as Hex;
      const signed = await input.signer.signTransferWithAuthorization({
        attemptId: input.attemptId,
        from,
        validAfterUnix: validAfter,
        quote: {
          chainId: input.expectedChainId,
          token: input.expectedToken,
          recipient: input.expectedPayTo,
          amount: value,
          validBeforeUnix: validBefore,
          nonce,
        },
      });
      if (!signed.ok) {
        throw new Error(`constrained_sign_failed:${signed.reason}`);
      }
      return signed.signature;
    },
  };
}

export type HireRunnerMode = "dry_run_fixture" | "live_paid";

export type HireRunnerResult = {
  readonly version: typeof EIP3009_HIRE_RUNNER_VERSION;
  readonly mode: HireRunnerMode;
  readonly ok: boolean;
  readonly reason?: string;
  readonly sessionId: string;
  readonly attemptId: string | null;
  readonly ledgerState: string | null;
  readonly httpStatus: number | null;
  readonly settlement: {
    readonly claimed: boolean;
    readonly txHash: string | null;
    readonly verifiedOnChain: boolean | null;
    readonly note: string;
  };
  readonly serviceResultPresent: boolean;
  readonly evidence: unknown;
  readonly livePayment: boolean;
  readonly paidPostSubmitted: boolean;
};

async function buildPaymentSignatureHeader(input: {
  readonly envelope: PaymentRequiredEnvelope;
  readonly selected: SelectedExactOffer;
  readonly bridge: ReturnType<typeof createConstrainedTypedDataBridge>;
}): Promise<string> {
  const pinned = pinExactEip3009Offer({
    offer: {
      scheme: input.selected.scheme,
      network: input.selected.network,
      amount: input.selected.amount,
      asset: input.selected.asset,
      payTo: input.selected.payTo,
      maxTimeoutSeconds: input.selected.maxTimeoutSeconds,
      extra: input.selected.extra,
    },
    resourceUrl: input.envelope.resource?.url ?? G1_SERVICE_ENDPOINT,
  });
  const scheme = new ExactEvmScheme(input.bridge);
  const selector = createPinnedPaymentRequirementsSelector(pinned);
  const client = new x402Client(
    selector as unknown as ConstructorParameters<typeof x402Client>[0],
  );
  client.register(pinned.network, scheme);
  client.setSpendControls(false);
  const pinnedRequired = buildPinnedPaymentRequired(input.envelope, pinned);
  const sdkPayload = await client.createPaymentPayload(pinnedRequired as never);
  if (input.bridge.signCalls() !== 1) {
    throw new Error(`expected_1_sign_got_${input.bridge.signCalls()}`);
  }
  const accepted = (sdkPayload as { accepted: Record<string, unknown> }).accepted;
  if (String(accepted.amount) !== REQUIRED_OFFER.amountAtomic) {
    throw new Error("accepted_amount_drift");
  }
  const http = new x402HTTPClient(client);
  const headers = http.encodePaymentSignatureHeader(sdkPayload as never);
  const paymentSignatureHeader = headers["PAYMENT-SIGNATURE"];
  if (!paymentSignatureHeader) {
    throw new Error("missing_PAYMENT-SIGNATURE");
  }
  return paymentSignatureHeader;
}

export async function startLocalFixtureSeller(input: {
  readonly envelope: PaymentRequiredEnvelope;
}): Promise<{
  readonly url: string;
  readonly close: () => Promise<void>;
  readonly server: Server;
}> {
  const server = createServer(async (req, res) => {
    if (req.method === "GET" || req.method === "POST") {
      const pay = req.headers["payment-signature"];
      if (!pay) {
        res.writeHead(402, { "content-type": "application/json" });
        res.end(`${JSON.stringify(input.envelope)}\n`);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        `${JSON.stringify({
          ok: true,
          fixture: true,
          result: "LOCAL_FIXTURE_SERVICE_RESULT",
          settlementResponseHeader: {
            note: "fixture — no on-chain settlement",
          },
        })}\n`,
      );
      return;
    }
    res.writeHead(405);
    res.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (addr == null || typeof addr === "string") {
    throw new Error("fixture_bind_failed");
  }
  return {
    url: `http://127.0.0.1:${addr.port}/`,
    server,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

export async function runAutonomousEip3009Hire(input: {
  readonly mode: HireRunnerMode;
  readonly sessionId: string;
  readonly sessionAddress: `0x${string}`;
  readonly signer: ConstrainedEip3009Signer;
  readonly ledgerDir: string;
  readonly envelope: PaymentRequiredEnvelope;
  /** Live only: seller URL. Dry-run ignores and uses fixture. */
  readonly sellerUrl?: string;
  readonly livePaidConfirm?: boolean;
  readonly disableSigner?: (reason: string) => Promise<void> | void;
  readonly verifySettlementOnChain?: (txHash: string) => Promise<{
    readonly ok: boolean;
    readonly details: unknown;
  }>;
  /** Session pins. Defaults to the Base Sepolia QuickNode offer. */
  readonly pins?: MvpSessionPins;
  /** Paid POST body. Defaults to the QuickNode eth_blockNumber JSON-RPC call. */
  readonly requestBody?: unknown;
  readonly resourceUrl?: string;
}): Promise<HireRunnerResult> {
  const base = {
    version: EIP3009_HIRE_RUNNER_VERSION,
    mode: input.mode,
    sessionId: input.sessionId,
    attemptId: null as string | null,
    ledgerState: readDurableLedger(input.sessionId, input.ledgerDir)?.state ?? null,
    httpStatus: null as number | null,
    settlement: {
      claimed: false,
      txHash: null as string | null,
      verifiedOnChain: null as boolean | null,
      note: "not_attempted",
    },
    serviceResultPresent: false,
    evidence: {} as unknown,
    livePayment: input.mode === "live_paid",
    paidPostSubmitted: false,
  };

  const pins = input.pins ?? SEPOLIA_QUICKNODE_PINS;
  const selected = selectAuthorizedExactOffer(input.envelope, pins);
  if (!selected.ok) {
    return {
      ...base,
      ok: false,
      reason: selected.reason,
      evidence: redactSecrets({ matchCount: selected.matchCount }),
    };
  }

  if (input.mode === "live_paid" && input.livePaidConfirm !== true) {
    return {
      ...base,
      ok: false,
      reason: "live_paid_not_confirmed",
      evidence: { note: "Phase 1 blocks live POST" },
    };
  }

  let fixture: Awaited<ReturnType<typeof startLocalFixtureSeller>> | null = null;
  try {
    const consumed = consumeDurableLedger(input.sessionId, input.ledgerDir);
    if (!consumed.ok) {
      return {
        ...base,
        ok: false,
        reason: consumed.reason,
        ledgerState: consumed.record?.state ?? null,
        evidence: redactSecrets({ ledger: consumed.record }),
      };
    }
    base.attemptId = consumed.record.attemptId;
    base.ledgerState = consumed.record.state;

    const bridge = createConstrainedTypedDataBridge({
      signer: input.signer,
      sessionAddress: getAddress(input.sessionAddress),
      attemptId: consumed.record.attemptId!,
      expectedAmount: G1_MAX_AMOUNT_ATOMIC,
      expectedPayTo: pins.recipient,
      expectedToken: pins.asset,
      expectedChainId: pins.chainId,
      expectedDomainName: selected.offer.extra.name,
    });

    let paymentSignatureHeader: string;
    try {
      paymentSignatureHeader = await buildPaymentSignatureHeader({
        envelope: input.envelope,
        selected: selected.offer,
        bridge,
      });
    } catch (e) {
      markDurableUncertainAndDisable(
        input.sessionId,
        consumed.record.attemptId!,
        input.ledgerDir,
      );
      await input.disableSigner?.("sign_failed_uncertain");
      return {
        ...base,
        ok: false,
        reason: `sign_or_payload_failed:${e instanceof Error ? e.message : "unknown"}`,
        ledgerState:
          readDurableLedger(input.sessionId, input.ledgerDir)?.state ?? null,
        evidence: { failClosed: true },
      };
    }

    markDurableSubmitted(
      input.sessionId,
      consumed.record.attemptId!,
      input.ledgerDir,
    );

    const postUrl =
      input.mode === "dry_run_fixture"
        ? (fixture = await startLocalFixtureSeller({
            envelope: {
              ...input.envelope,
              accepts: [
                toSdkPaymentRequirements(
                  pinExactEip3009Offer({
                    offer: {
                      scheme: selected.offer.scheme,
                      network: selected.offer.network,
                      amount: selected.offer.amount,
                      asset: selected.offer.asset,
                      payTo: selected.offer.payTo,
                      maxTimeoutSeconds: selected.offer.maxTimeoutSeconds,
                      extra: selected.offer.extra,
                    },
                    resourceUrl:
                      input.resourceUrl ??
                      input.envelope.resource?.url ??
                      pins.endpoint,
                  }),
                ),
              ],
            },
          })).url
        : (input.sellerUrl ?? G1_SERVICE_ENDPOINT);

    let res: Response;
    try {
      res = await fetch(postUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": paymentSignatureHeader,
        },
        body: JSON.stringify(
          input.requestBody ?? {
            jsonrpc: "2.0",
            method: "eth_blockNumber",
            params: [],
            id: 1,
          },
        ),
      });
    } catch (e) {
      markDurableUncertainAndDisable(
        input.sessionId,
        consumed.record.attemptId!,
        input.ledgerDir,
      );
      await input.disableSigner?.("post_transport_uncertain");
      return {
        ...base,
        ok: false,
        reason: `post_failed:${e instanceof Error ? e.message : "unknown"}`,
        paidPostSubmitted: input.mode === "live_paid",
        ledgerState:
          readDurableLedger(input.sessionId, input.ledgerDir)?.state ?? null,
        settlement: {
          claimed: false,
          txHash: null,
          verifiedOnChain: null,
          note: "transport_error_uncertain_no_retry",
        },
        evidence: { failClosed: true },
      };
    }

    base.httpStatus = res.status;
    base.paidPostSubmitted = true;
    const bodyText = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(bodyText);
    } catch {
      body = { raw: bodyText.slice(0, 500) };
    }
    const paymentResponse = parsePaymentResponseHeader((name) =>
      res.headers.get(name),
    );

    if (input.mode === "dry_run_fixture") {
      if (res.status !== 200) {
        markDurableUncertainAndDisable(
          input.sessionId,
          consumed.record.attemptId!,
          input.ledgerDir,
        );
        await input.disableSigner?.("fixture_non_200");
        return {
          ...base,
          ok: false,
          reason: `fixture_http_${res.status}`,
          ledgerState:
            readDurableLedger(input.sessionId, input.ledgerDir)?.state ?? null,
          evidence: redactSecrets({ body }),
        };
      }
      markDurableCompleted(
        input.sessionId,
        consumed.record.attemptId!,
        input.ledgerDir,
      );
      await input.disableSigner?.("dry_run_complete");
      return {
        ...base,
        ok: true,
        ledgerState: "completed",
        serviceResultPresent: true,
        settlement: {
          claimed: false,
          txHash: null,
          verifiedOnChain: false,
          note: "dry_run_fixture_no_chain",
        },
        evidence: redactSecrets({
          body,
          mode: "dry_run_fixture",
          paymentSignatureSubmittedOnce: true,
        }),
      };
    }

    // Live path (Phase 2): single attempt, verify settlement or uncertain.
    if (res.status !== 200) {
      markDurableUncertainAndDisable(
        input.sessionId,
        consumed.record.attemptId!,
        input.ledgerDir,
      );
      await input.disableSigner?.(`live_http_${res.status}_uncertain`);
      return {
        ...base,
        ok: false,
        reason: `live_http_${res.status}_uncertain`,
        ledgerState:
          readDurableLedger(input.sessionId, input.ledgerDir)?.state ?? null,
        settlement: {
          claimed: false,
          txHash: paymentResponse.settle?.transaction ?? null,
          verifiedOnChain: null,
          note: "non_200_uncertain_no_retry",
        },
        evidence: redactSecrets({
          body,
          paymentResponse: {
            present: paymentResponse.present,
            settle: paymentResponse.settle,
            parseError: paymentResponse.parseError,
          },
        }),
      };
    }

    const txHash =
      paymentResponse.settle?.transaction ??
      (body as { settlement?: { transaction?: string } })?.settlement
        ?.transaction ??
      (body as { transaction?: string })?.transaction ??
      null;

    if (!txHash || paymentResponse.settle?.success !== true) {
      markDurableUncertainAndDisable(
        input.sessionId,
        consumed.record.attemptId!,
        input.ledgerDir,
      );
      await input.disableSigner?.("ambiguous_settlement_response");
      return {
        ...base,
        ok: false,
        reason: "ambiguous_settlement_response",
        ledgerState:
          readDurableLedger(input.sessionId, input.ledgerDir)?.state ?? null,
        settlement: {
          claimed: Boolean(txHash),
          txHash,
          verifiedOnChain: null,
          note: "http_200_but_missing_clear_settle_success_tx_uncertain_no_retry",
        },
        evidence: redactSecrets({
          body,
          paymentResponse: {
            present: paymentResponse.present,
            settle: paymentResponse.settle,
            parseError: paymentResponse.parseError,
          },
        }),
      };
    }

    let verifiedOnChain: boolean | null = null;
    let verifyDetails: unknown = null;
    if (input.verifySettlementOnChain) {
      const v = await input.verifySettlementOnChain(txHash);
      verifiedOnChain = v.ok;
      verifyDetails = v.details;
    } else {
      // Fail closed: live success requires on-chain verification hook.
      markDurableUncertainAndDisable(
        input.sessionId,
        consumed.record.attemptId!,
        input.ledgerDir,
      );
      await input.disableSigner?.("missing_onchain_verifier");
      return {
        ...base,
        ok: false,
        reason: "missing_onchain_verifier",
        ledgerState:
          readDurableLedger(input.sessionId, input.ledgerDir)?.state ?? null,
        settlement: {
          claimed: true,
          txHash,
          verifiedOnChain: null,
          note: "seller_claimed_settle_but_no_verifier_uncertain",
        },
        evidence: redactSecrets({ body, paymentResponse: paymentResponse.settle }),
      };
    }

    if (verifiedOnChain !== true) {
      markDurableUncertainAndDisable(
        input.sessionId,
        consumed.record.attemptId!,
        input.ledgerDir,
      );
      await input.disableSigner?.("settlement_verify_failed");
      return {
        ...base,
        ok: false,
        reason: "settlement_verify_failed",
        ledgerState:
          readDurableLedger(input.sessionId, input.ledgerDir)?.state ?? null,
        settlement: {
          claimed: true,
          txHash,
          verifiedOnChain: false,
          note: "verify_failed_uncertain_no_retry",
        },
        evidence: redactSecrets({ body, verifyDetails, paymentResponse: paymentResponse.settle }),
      };
    }

    markDurableCompleted(
      input.sessionId,
      consumed.record.attemptId!,
      input.ledgerDir,
    );
    await input.disableSigner?.("live_complete");
    return {
      ...base,
      ok: true,
      ledgerState: "completed",
      serviceResultPresent: true,
      settlement: {
        claimed: true,
        txHash,
        verifiedOnChain: true,
        note: "on_chain_verified",
      },
      evidence: redactSecrets({
        body,
        verifyDetails,
        paymentResponse: paymentResponse.settle,
      }),
    };
  } finally {
    if (fixture) await fixture.close().catch(() => undefined);
  }
}
