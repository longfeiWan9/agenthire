# Human session EOA initialization guide (D15.3-D4D-G1)

**Status:** DOCUMENTATION + dry-run tested only.  
**Coding agent must NOT create a real session key.** Real key creation requires separate explicit human authorization.

## Preconditions

- Isolated local signing host (not Cursor cloud agent, not shared laptop browser profile)
- Base Sepolia USDC faucet/source ready for a **later** funding Gate (do not fund yet)
- Selected unpaid offer still valid: 1000 atomic USDC → `0xF463…623C` on `eip155:84532`

## 1. Generate session EOA (human only)

On the isolated host, after separate written authorization:

```bash
export AGENTHIRE_CONFIRM_REAL_SESSION_KEYGEN=YES
export AGENTHIRE_SESSION_KEY_DIR="$HOME/Library/Application Support/AgentHire/eip3009-sessions/keys"
node src/scripts/d153d4dg1-human-session-eoa-setup.mjs
```

The script:

- Refuses to run without `AGENTHIRE_CONFIRM_REAL_SESSION_KEYGEN=YES`
- Refuses repo / docs / `.git` paths
- Writes the private key to a **0600** file under a **0700** directory outside the repo
- Prints **only** the public address (+ paths). The private key is never printed.

Throwaway tests use `--throwaway` + `AGENTHIRE_ALLOW_THROWAWAY_KEYGEN=1` only.

## 2. Record public address

- Copy `publicAddress` into the AgentHire EIP-3009 session product record (address only)
- Do **not** paste the private key into chat, Cursor, browser `localStorage`, git, screenshots, or logs

## 3. Local secret storage & permissions

| Item | Requirement |
|------|-------------|
| Key directory | `0700`, outside repo (default Application Support path) |
| Key file | `0600`, single session address filename |
| Limitations | Same OS user can read the file; not HSM-grade; compromise bypasses app policy |

## 4. Startup / arming authentication

1. Set `AGENTHIRE_EIP3009_STATE_DIR` to the app-support sessions dir (gitignored)
2. Start **one** isolated signer process; inject key file + opaque service token
3. Acquire `signer-instance.lock` (reject second process)
4. Product UI must flip to armed **only** when this process is live — drafts stay `no signer / not armed`

## 5. Signer-disable procedure

1. Authenticate with service token → `disable(reason)`
2. Mark durable ledger disabled / `disabled_uncertain` as applicable
3. Update product `signerRuntimeStatus` → `disabled`
4. Stop process; release lock

## 6. Emergency shutdown

1. Kill signer process immediately
2. `chmod`/`shred`/`rm` the key file
3. Treat any outstanding unused EIP-3009 signature as residual risk until `validBefore`
4. Sweep residual USDC from the session address with an owner-controlled wallet (separate step)

## 7. Residual balance & pending-authorization risks

- Session USDC balance ≤ 0.001 is fully at risk if the key leaks
- An unused signed `transferWithAuthorization` remains spendable by a facilitator/seller until `validBefore`
- Keep expiry short (≤ 30 minutes recommended); never auto-retry after uncertainty
