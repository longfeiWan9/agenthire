# Operator arming procedure (AUTHORIZED — D4D-G Phase 1)

**Run in your own terminal outside Cursor.**  
Do **not** paste the private key or service token into chat, Cursor, screenshots, or shared logs.

Authorized scope: Base Sepolia `84532`; session `0x455534cddc1d9197D89847114255e0680eFAF4f8`; official USDC; payTo `0xF463…623C`; max **1000** atomic; **30-minute** TTL starting at arming; one constrained signer instance.

## Same-OS-user limit (read this)

`chmod 600` does **not** stop Cursor/agents running as your macOS user from reading the key or token files. This demo accepts that risk. Stronger isolation needs a separate OS user / host. Hand the token to the coordinator **only** via the token file / env var you control — never paste the token into chat.

## 1) Generate a service token (PO-only)

```bash
unset HISTFILE
STATE="$HOME/Library/Application Support/AgentHire/eip3009-sessions"
mkdir -p "$STATE"
TOKEN_FILE="$STATE/service-token"
openssl rand -hex 32 > "$TOKEN_FILE"
chmod 600 "$TOKEN_FILE"
# Do NOT cat/print this into Cursor. Remember the path only.
```

## 2) Confirm keyfile address (address only)

```bash
cd /Users/longfeiwang/Desktop/agentHire
KEY="$STATE/keys/session-0x455534cddc1d9197d89847114255e0680efaf4f8.key"
# If your key filename differs, point KEY at the real 0600 key path.
chmod 600 "$KEY"
node src/scripts/d153d4dg1-human-session-eoa-setup.mjs \
  --print-address-from-keyfile "$KEY" \
  --expect-address 0x455534cddc1d9197D89847114255e0680eFAF4f8
```

Expect JSON with `"matchesExpect": true` and **no** 64-byte hex key in stdout.

## 3) Arm the constrained signer (starts 30m clock)

Keep this process running until payment finishes or you emergency-disable.

```bash
cd /Users/longfeiwang/Desktop/agentHire
export AGENTHIRE_CONFIRM_ARM_SIGNER=YES
export AGENTHIRE_EIP3009_STATE_DIR="$HOME/Library/Application Support/AgentHire/eip3009-sessions"
export AGENTHIRE_SESSION_KEY_FILE="$KEY"
export AGENTHIRE_EIP3009_SIGNER_TOKEN_FILE="$TOKEN_FILE"
export AGENTHIRE_EXPECT_SESSION_ADDRESS=0x455534cddc1d9197D89847114255e0680eFAF4f8
export AGENTHIRE_SESSION_ID=demo_6b1a122d
export AGENTHIRE_SIGNER_HTTP_PORT=17845

npx tsx src/scripts/d153d4dg-arm-constrained-signer.ts
```

Stdout is **state-only** (`armed`, `sessionAddress`, `listen`, `expiresAtUnix`). No secrets.

## 4) Confirm armed (state-only)

In a **second** terminal:

```bash
curl -s http://127.0.0.1:17845/status | python3 -m json.tool
```

Check:

- `"armed": true`
- `"enabled": true`
- `"sessionAddress": "0x455534cddc1d9197D89847114255e0680eFAF4f8"`
- `"ledgerState": "active"`
- `expiresAtUnix` ≈ now + 1800

Also: `cat "$STATE/armed-status.json"` (no secrets).

## 5) Tell the coordinator

Reply in the AgentHire thread with exactly: **`armed`**  
(Do not include the token, key, or file contents.)

For Phase 2, the hire runner process on your machine will read:

```bash
export AGENTHIRE_EIP3009_SIGNER_TOKEN_FILE="$TOKEN_FILE"
export AGENTHIRE_SIGNER_HTTP_BASE_URL=http://127.0.0.1:17845
export AGENTHIRE_EIP3009_STATE_DIR="$STATE"
```

Still never paste the token into chat.

## 6) Emergency disable

```bash
curl -s -X POST http://127.0.0.1:17845/disable \
  -H "Authorization: Bearer $(cat "$TOKEN_FILE")" \
  -H 'content-type: application/json' \
  -d '{"reason":"emergency"}'
# Then Ctrl-C the arming process if still running.
```

After completion or any uncertainty: disable signer, shred/rm the key, sweep residual USDC.
