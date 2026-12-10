# PO human-only keygen (D15.3-D4D-G2-B)

**Run in your own terminal outside Cursor.** Prefer `unset HISTFILE` / private window so the command is not retained in shell history.  
**Do not paste the private key into Cursor, chat, screenshots, or evidence.**  
**Cursor/coding agents must NOT run these commands for a real session.**

## Custody model (accepted demo risk)

- One fresh Base Sepolia session EOA via the G2-A audited helper  
- Key file outside the repo, mode 0600  
- Constrained EIP-3009 signer + durable one-shot ledger + single signer instance  
- **Explicit:** another process under the **same OS user** (including Cursor) could read the key file. No separate OS user / HSM for this demo.

## Copy-paste command sequence (prints PUBLIC ADDRESS only)

```bash
# 1) Optional: keep this command out of shell history
unset HISTFILE

# 2) Repo root (adjust if needed)
cd /Users/longfeiwang/Desktop/agentHire

# 3) Create key OUTSIDE the repo; confirm real keygen intentionally
export AGENTHIRE_CONFIRM_REAL_SESSION_KEYGEN=YES
export AGENTHIRE_SESSION_KEY_DIR="$HOME/Library/Application Support/AgentHire/eip3009-sessions/keys"

# 4) Generate — stdout contains publicAddress + keyPath only (never the private key)
node src/scripts/d153d4dg1-human-session-eoa-setup.mjs
```

Expected stdout fields: `ok`, `publicAddress`, `keyPath`, `keyMode`, `writeMethod`.  
The private key is only in `keyPath` (0600).

## Hand back to the agent (PUBLIC ADDRESS ONLY)

Paste **only** the `publicAddress` value into chat, for example:

```text
Session public address: 0xYourChecksummedAddressHere
```

Do **not** paste `keyPath` contents or any `0x` + 64-hex private key.

## How the agent will verify (no key access)

1. Checksum / `isAddress` valid  
2. Non-zero address  
3. Not owner EOA `0xBb1631204c8725aB33c5abA778394a12232Ee3F8`  
4. Not Hybrid SA `0xE1589261A29c20Cf4F087Bfa6077b1fffE4d374D`  
5. Bind into product/policy record — record contains **no** secret material  

## After address verification (later gates — not this step)

- Funding ≤ 1000 atomic Sepolia USDC (separate auth)  
- Arm constrained signer (separate step; starts 30‑minute expiry)  
- One paid x402 attempt (separate auth)


## Confirm keyfile (PO terminal only — address only)

After keygen, in your own terminal (not Cursor):

```bash
unset HISTFILE
KEY="$HOME/Library/Application Support/AgentHire/eip3009-sessions/keys/session-0x455534cddc1d9197d89847114255e0680efaf4f8.key"
# Adjust path to the exact keyPath printed at generation time.

node src/scripts/d153d4dg1-human-session-eoa-setup.mjs \
  --print-address-from-keyfile "$KEY" \
  --expect-address 0x455534cddc1d9197D89847114255e0680eFAF4f8
```

Stdout reports `publicAddress`, `keyModeIs0600`, and `matchesExpect` only — never the private key.
