/**
 * Extract/display helpers for live hire seller JSON-RPC results.
 * Persistence-friendly plain fields (no nested settle.transaction).
 */

export type MvpSellerJsonRpcResult = {
  readonly ok: true;
  readonly method: string;
  readonly resultHex: string;
  readonly resultDecoded: string | null;
  readonly displayLabel: string;
  readonly rawResult: unknown;
};

export type MvpSellerJsonRpcFailure = {
  readonly ok: false;
  readonly reason: string;
};

/**
 * Pull JSON-RPC `result` from hire runner evidence (`{ body: { result } }`).
 */
export function extractSellerJsonRpcResult(
  evidence: unknown,
  methodLabel = "eth_blockNumber",
): MvpSellerJsonRpcResult | MvpSellerJsonRpcFailure {
  if (evidence == null || typeof evidence !== "object") {
    return { ok: false, reason: "evidence_missing" };
  }
  const body = (evidence as { body?: unknown }).body;
  if (body == null || typeof body !== "object") {
    return { ok: false, reason: "body_missing" };
  }
  const result = (body as { result?: unknown }).result;
  if (result == null) {
    return { ok: false, reason: "result_missing" };
  }
  if (typeof result === "string") {
    const decoded =
      methodLabel === "eth_blockNumber" || methodLabel === "eth_chainId"
        ? decodeHexQuantity(result)
        : null;
    return {
      ok: true,
      method: methodLabel,
      resultHex: result,
      resultDecoded: decoded,
      displayLabel: formatSellerDisplay(methodLabel, result, decoded),
      rawResult: result,
    };
  }
  const asText = JSON.stringify(result);
  return {
    ok: true,
    method: methodLabel,
    resultHex: asText,
    resultDecoded: null,
    displayLabel: `${methodLabel} → ${asText}`,
    rawResult: result,
  };
}

export function decodeHexQuantity(hex: string): string | null {
  if (!/^0x[0-9a-fA-F]+$/.test(hex)) return null;
  try {
    return BigInt(hex).toString(10);
  } catch {
    return null;
  }
}

export function formatSellerDisplay(
  method: string,
  hex: string,
  decoded: string | null,
): string {
  if (decoded != null && (method === "eth_blockNumber" || method === "eth_chainId")) {
    return `${method} → ${hex} (${decoded})`;
  }
  return `${method} → ${hex}`;
}

/**
 * Public response shape for UI/server actions — no nested settle.transaction.
 */
export function toPublicSellerResult(
  extracted: MvpSellerJsonRpcResult | MvpSellerJsonRpcFailure,
): {
  readonly ok: boolean;
  readonly method?: string;
  readonly resultHex?: string;
  readonly resultDecoded?: string | null;
  readonly displayLabel?: string;
  readonly reason?: string;
} {
  if (!extracted.ok) {
    return { ok: false, reason: extracted.reason };
  }
  return {
    ok: true,
    method: extracted.method,
    resultHex: extracted.resultHex,
    resultDecoded: extracted.resultDecoded,
    displayLabel: extracted.displayLabel,
  };
}
