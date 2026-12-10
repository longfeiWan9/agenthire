/**
 * Server-action response secret scan for MVP EIP-3009 UI.
 * Allows public settlement tx fields (x402 `transaction`) while refusing keys.
 */

export function isAllowedPublicHexField(key: string): boolean {
  const k = key.toLowerCase();
  return (
    k.includes("tx") ||
    k.includes("hash") ||
    k.includes("receipt") ||
    k === "nonce" ||
    // x402 PAYMENT-RESPONSE settle.transaction is a public Basescan tx hash
    k === "transaction" ||
    k === "settlementtransaction" ||
    k.endsWith("transaction")
  );
}

export function scanMvpActionSecrets(payload: unknown): void {
  const text = JSON.stringify(payload);
  if (
    /"privateKey"|-----BEGIN|AGENTHIRE_SESSION_KEY|serviceToken/.test(text)
  ) {
    throw new Error("REFUSING_SECRET_LEAK_IN_SERVER_ACTION_RESPONSE");
  }
  const re = /"([^"]+)"\s*:\s*"(0x[a-fA-F0-9]{64})"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) != null) {
    if (isAllowedPublicHexField(m[1]!)) continue;
    throw new Error(`REFUSING_SECRET_LEAK_FIELD:${m[1]}`);
  }
}
