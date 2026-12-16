/**
 * Manual wallet payment for the existing QuickNode x402 endpoint.
 *
 * Base Sepolia only. Resource, asset, recipient, and amount come from a
 * fresh quote (or the known pin when live payment is off) and must match
 * the existing seller. One submitted attempt per hire. No new provider,
 * no new network, no Mainnet autonomous payment.
 */

import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddressEqual } from "viem";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_SERVICE_ENDPOINT,
} from "../autonomous/eip3009-demo-session-constants.ts";
import {
  buildAuthorizedLiveHireEnvelope,
  fetchFreshLiveHireQuote,
  reviewLiveHireEnvelope,
} from "../autonomous/mvp-live-hire-quote.ts";
import { extractSellerJsonRpcResult } from "../autonomous/mvp-live-seller-result.ts";
import type { PaymentRequiredEnvelope } from "../x402-buyer/types.ts";
import {
  completeBrowserX402Signing,
  prepareBrowserX402Signing,
} from "../execution-prep/browser-x402-bridge.ts";
import {
  createProcessLocalBrowserSigningSessionStore,
  getDefaultBrowserSigningSessionStore,
  type BrowserSigningSessionStore,
} from "../execution-prep/browser-signing-session.ts";
import { openDurableAuthConsumptionStore } from "../execution-prep/durable-auth-consumption.ts";
import {
  EXPERIMENT_SCOPE_VERSION,
  type ExperimentScope,
} from "../execution-prep/experiment-scope.ts";
import { openAttemptLedger } from "../execution-prep/attempt-ledger.ts";
import type { TypedDataSignRequest } from "../execution-prep/guarded-signer-adapter.ts";

export const QUICKNODE_MANUAL_METHODS = ["eth_blockNumber", "eth_chainId"] as const;
export type QuickNodeManualMethod = (typeof QUICKNODE_MANUAL_METHODS)[number];

export function isQuickNodeManualMethod(
  method: string,
): method is QuickNodeManualMethod {
  return (QUICKNODE_MANUAL_METHODS as readonly string[]).includes(method);
}

/** Existing seller only — not an ERC-8004 registration. */
export function createQuickNodeSepoliaManualScope(input?: {
  readonly expectedPayer?: `0x${string}` | null;
}): ExperimentScope {
  return {
    version: EXPERIMENT_SCOPE_VERSION,
    experimentId: "quicknode-sepolia-existing-x402-manual",
    providerKey: "independent-x402/quicknode/0g-galileo",
    agentId: "quicknode-0g-galileo",
    registryAddress: getAddress("0x0000000000000000000000000000000000000000"),
    registrationNetwork: "eip155:84532",
    serviceId: "quicknode-eth-block-number",
    adapterId: "independent-x402:quicknode-eth-block-number@1",
    endpointUrl: G1_SERVICE_ENDPOINT,
    method: "POST",
    approvedRequestBody: null,
    approvedQuery: null,
    network: "eip155:84532",
    chainId: 84532,
    expectedPayer: input?.expectedPayer ?? null,
    asset: getAddress(G1_BASE_SEPOLIA_USDC),
    wireAsset: G1_BASE_SEPOLIA_USDC,
    payTo: getAddress(G1_APPROVED_RECIPIENT),
    wirePayTo: G1_APPROVED_RECIPIENT,
    maxAmountAtomic: "1000",
    eip712Name: "USDC",
    eip712Version: "2",
    scheme: "exact",
    assetTransferMechanism: "eip3009",
    maxTimeoutSeconds: 60,
    maxSigningRequests: 1,
    maxPaidRequests: 1,
    maxUnsignedChallenges: 1,
    automaticRetries: 0,
    purpose: "existing-quicknode-base-sepolia-x402-manual",
  };
}

export type QuickNodeManualTerms = {
  readonly endpoint: typeof G1_SERVICE_ENDPOINT;
  readonly method: QuickNodeManualMethod;
  readonly network: "eip155:84532";
  readonly networkLabel: "Base Sepolia";
  readonly amountAtomic: "1000";
  readonly amountLabel: "0.001 USDC";
  readonly token: typeof G1_BASE_SEPOLIA_USDC;
  readonly payTo: typeof G1_APPROVED_RECIPIENT;
  readonly freshQuote: boolean;
};

type SessionNote = {
  readonly hireId: string;
  readonly sessionId: string;
  readonly payer: string;
  readonly method: QuickNodeManualMethod;
  readonly endpoint: typeof G1_SERVICE_ENDPOINT;
};

function assertHireId(hireId: string): string {
  const id = hireId.trim();
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) {
    throw new Error("invalid_hire_id");
  }
  return id;
}

function submittedPath(dir: string, hireId: string): string {
  return join(dir, `${hireId}.submitted`);
}

function sessionNotePath(dir: string, sessionId: string): string {
  return join(dir, `session-${sessionId}.json`);
}

function assertSessionId(sessionId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) {
    throw new Error("invalid_session_id");
  }
  return sessionId;
}

export function defaultQuickNodeManualDir(): string {
  const override = process.env.AGENTHIRE_QUICKNODE_MANUAL_DIR?.trim();
  if (override) return override;
  return join(
    process.env.AGENTHIRE_EIP3009_STATE_DIR?.trim() ||
      join(
        process.env.HOME || "/tmp",
        "Library",
        "Application Support",
        "AgentHire",
        "eip3009-sessions",
      ),
    "quicknode-manual",
  );
}

function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

function hireAlreadySubmitted(dir: string, hireId: string): boolean {
  return existsSync(submittedPath(dir, hireId));
}

function markHireSubmitted(dir: string, hireId: string): void {
  writeFileSync(submittedPath(dir, hireId), `${new Date().toISOString()}\n`, {
    flag: "wx",
  });
}

async function loadEnvelope(input: {
  readonly method: QuickNodeManualMethod;
  readonly submitLive: boolean;
  readonly envelope?: PaymentRequiredEnvelope;
  readonly fetchImpl?: typeof fetch;
}): Promise<{ envelope: PaymentRequiredEnvelope; freshQuote: boolean }> {
  if (input.envelope && !input.submitLive) {
    return { envelope: input.envelope, freshQuote: false };
  }
  if (!input.submitLive) {
    return {
      envelope: buildAuthorizedLiveHireEnvelope({
        endpoint: G1_SERVICE_ENDPOINT,
      }),
      freshQuote: false,
    };
  }
  const quote = await fetchFreshLiveHireQuote({
    endpoint: G1_SERVICE_ENDPOINT,
    method: input.method,
    fetchImpl: input.fetchImpl,
    envelope: input.envelope,
  });
  if (!quote.ok) {
    throw new Error(quote.reason);
  }
  return { envelope: quote.envelope, freshQuote: true };
}

function assertPinned(envelope: PaymentRequiredEnvelope): void {
  const resource = envelope.resource?.url;
  if (typeof resource === "string" && resource !== G1_SERVICE_ENDPOINT) {
    throw new Error("quote_endpoint_mismatch");
  }
  const reviewed = reviewLiveHireEnvelope(envelope, G1_SERVICE_ENDPOINT);
  if (!reviewed.ok) throw new Error(reviewed.reason);
  if (reviewed.network !== "eip155:84532") {
    throw new Error("quote_network_mismatch");
  }
  if (reviewed.amountAtomic !== "1000") throw new Error("quote_amount_mismatch");
  if (!isAddressEqual(getAddress(reviewed.token), getAddress(G1_BASE_SEPOLIA_USDC))) {
    throw new Error("quote_token_mismatch");
  }
  if (!isAddressEqual(getAddress(reviewed.payTo), getAddress(G1_APPROVED_RECIPIENT))) {
    throw new Error("quote_payTo_mismatch");
  }
}

export async function prepareQuickNodeWalletPayment(input: {
  readonly hireId: string;
  readonly payer: `0x${string}`;
  readonly method: string;
  readonly ledgerDir: string;
  readonly submitLive?: boolean;
  readonly envelope?: PaymentRequiredEnvelope;
  readonly fetchImpl?: typeof fetch;
  readonly sessionStore?: BrowserSigningSessionStore;
}): Promise<{
  readonly terms: QuickNodeManualTerms;
  readonly sessionId: string;
  readonly typedData: TypedDataSignRequest;
}> {
  const hireId = assertHireId(input.hireId);
  if (!isQuickNodeManualMethod(input.method)) {
    throw new Error("unsupported_method");
  }
  const payer = getAddress(input.payer) as `0x${string}`;
  const dir = ensureDir(input.ledgerDir);
  if (hireAlreadySubmitted(dir, hireId)) {
    throw new Error("one_attempt_already_used");
  }
  const submitLive = input.submitLive === true;
  const loaded = await loadEnvelope({
    method: input.method,
    submitLive,
    envelope: input.envelope,
    fetchImpl: input.fetchImpl,
  });
  assertPinned(loaded.envelope);
  const scope = createQuickNodeSepoliaManualScope({ expectedPayer: payer });
  const store = input.sessionStore ?? getDefaultBrowserSigningSessionStore();
  const approvalFingerprint = createHash("sha256")
    .update(`qn-manual:${hireId}:${payer}:${randomUUID()}`)
    .digest("hex");
  const prepared = await prepareBrowserX402Signing({
    envelope: loaded.envelope,
    payer,
    approvalFingerprint,
    hireId,
    ledger: openAttemptLedger(join(dir, "attempts.json")),
    sessionStore: store,
    durableAuthStore: openDurableAuthConsumptionStore(
      join(dir, "durable-auth.json"),
    ),
    experimentScope: scope,
    liveExecution: false,
  });
  const message = prepared.typedData.message;
  const to = getAddress(String(message.to));
  const value = BigInt(String(message.value));
  const chainId = Number(prepared.typedData.domain.chainId);
  if (!isAddressEqual(to, getAddress(G1_APPROVED_RECIPIENT))) {
    throw new Error("typed_data_recipient_mismatch");
  }
  if (value !== 1000n) throw new Error("typed_data_amount_mismatch");
  if (chainId !== 84532) throw new Error("typed_data_chain_mismatch");
  const note: SessionNote = {
    hireId,
    sessionId: prepared.session.sessionId,
    payer,
    method: input.method,
    endpoint: G1_SERVICE_ENDPOINT,
  };
  writeFileSync(
    sessionNotePath(dir, prepared.session.sessionId),
    `${JSON.stringify(note)}\n`,
    "utf8",
  );
  return {
    terms: {
      endpoint: G1_SERVICE_ENDPOINT,
      method: input.method,
      network: "eip155:84532",
      networkLabel: "Base Sepolia",
      amountAtomic: "1000",
      amountLabel: "0.001 USDC",
      token: G1_BASE_SEPOLIA_USDC,
      payTo: G1_APPROVED_RECIPIENT,
      freshQuote: loaded.freshQuote,
    },
    sessionId: prepared.session.sessionId,
    typedData: prepared.typedData,
  };
}

export async function completeQuickNodeWalletPayment(input: {
  readonly hireId: string;
  readonly sessionId: string;
  readonly payer: `0x${string}`;
  readonly signature: `0x${string}`;
  readonly ledgerDir: string;
  readonly submitLive?: boolean;
  readonly fetchImpl?: typeof fetch;
  readonly sessionStore?: BrowserSigningSessionStore;
}): Promise<{
  readonly submitted: true;
  readonly paid: boolean;
  readonly uncertain: boolean;
  readonly httpStatus: number | null;
  readonly displayLabel: string | null;
  readonly oneAttempt: true;
}> {
  const hireId = assertHireId(input.hireId);
  const sessionId = assertSessionId(input.sessionId);
  const payer = getAddress(input.payer) as `0x${string}`;
  const dir = ensureDir(input.ledgerDir);
  if (hireAlreadySubmitted(dir, hireId)) {
    throw new Error("one_attempt_already_used");
  }
  const notePath = sessionNotePath(dir, sessionId);
  if (!existsSync(notePath)) throw new Error("unknown_payment_session");
  const note = JSON.parse(readFileSync(notePath, "utf8")) as SessionNote;
  if (note.hireId !== hireId || !isAddressEqual(getAddress(note.payer), payer)) {
    throw new Error("hire_binding_mismatch");
  }
  if (note.endpoint !== G1_SERVICE_ENDPOINT) {
    throw new Error("quote_endpoint_mismatch");
  }
  const store = input.sessionStore ?? getDefaultBrowserSigningSessionStore();
  const completed = await completeBrowserX402Signing({
    sessionId,
    signature: input.signature,
    sessionStore: store,
    durableAuthStore: openDurableAuthConsumptionStore(
      join(dir, "durable-auth.json"),
    ),
    signatureVerification: "eip712-crypto",
  });
  try {
    markHireSubmitted(dir, hireId);
  } catch {
    throw new Error("one_attempt_already_used");
  }
  const submitLive = input.submitLive === true;
  if (!submitLive) {
    return {
      submitted: true,
      paid: false,
      uncertain: false,
      httpStatus: null,
      displayLabel: null,
      oneAttempt: true,
    };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchImpl(G1_SERVICE_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "PAYMENT-SIGNATURE": completed.paymentSignatureHeader,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: note.method,
        params: [],
        id: 1,
      }),
      redirect: "error",
    });
  } catch {
    return {
      submitted: true,
      paid: false,
      uncertain: true,
      httpStatus: null,
      displayLabel: null,
      oneAttempt: true,
    };
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    body = null;
  }
  const seller = extractSellerJsonRpcResult({ body }, note.method);
  return {
    submitted: true,
    paid: res.ok,
    uncertain: !res.ok,
    httpStatus: res.status,
    displayLabel: seller.ok ? seller.displayLabel : null,
    oneAttempt: true,
  };
}

/** Terms preview. Does not reserve an attempt and does not pay. */
export async function previewQuickNodeManualTerms(input: {
  readonly method: string;
  readonly submitLive?: boolean;
  readonly fetchImpl?: typeof fetch;
}): Promise<QuickNodeManualTerms> {
  if (!isQuickNodeManualMethod(input.method)) {
    throw new Error("unsupported_method");
  }
  const submitLive = input.submitLive === true;
  if (!submitLive) {
    return {
      endpoint: G1_SERVICE_ENDPOINT,
      method: input.method,
      network: "eip155:84532",
      networkLabel: "Base Sepolia",
      amountAtomic: "1000",
      amountLabel: "0.001 USDC",
      token: G1_BASE_SEPOLIA_USDC,
      payTo: G1_APPROVED_RECIPIENT,
      freshQuote: false,
    };
  }
  const quote = await fetchFreshLiveHireQuote({
    endpoint: G1_SERVICE_ENDPOINT,
    method: input.method,
    fetchImpl: input.fetchImpl,
  });
  if (!quote.ok) throw new Error(quote.reason);
  assertPinned(quote.envelope);
  return {
    endpoint: G1_SERVICE_ENDPOINT,
    method: input.method,
    network: "eip155:84532",
    networkLabel: "Base Sepolia",
    amountAtomic: "1000",
    amountLabel: "0.001 USDC",
    token: G1_BASE_SEPOLIA_USDC,
    payTo: G1_APPROVED_RECIPIENT,
    freshQuote: true,
  };
}

export function createQuickNodeManualSessionStore(): BrowserSigningSessionStore {
  return createProcessLocalBrowserSigningSessionStore();
}
