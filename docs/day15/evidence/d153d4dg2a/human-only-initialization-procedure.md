# Human-only EIP-3009 session initialization (D15.3-D4D-G2-A)

**Do not paste private keys into Cursor, ChatGPT, shell history shared with agents, or screenshots.**  
**Coding agent must not execute these steps for a real session.**

Recommended boundary: separate OS user **or** Terminal.app/iTerm session outside Cursor, with key material never readable by the Cursor/agent UID if possible (separate user + Unix socket signer is the practical isolation target).

## Envelope (audit target — NOT authorization)

- Network: Base Sepolia `84532` / `eip155:84532`
- Token: official Sepolia USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`
- Service: `https://x402.quicknode.com/0g-galileo/`
- payTo: `0xF46394adDdA95A3d5bCC1124605E3d15D204623C`
- Max session funding: **1000** atomic USDC
- Max payment: **1000** atomic; **1** paid attempt; **0** retries; **0** fallbacks; auto-refill **off**

## A — Create session identity

1. Open an isolated terminal (prefer separate OS user).
2. After separate written auth to create a real key:

```bash
export AGENTHIRE_CONFIRM_REAL_SESSION_KEYGEN=YES
export AGENTHIRE_SESSION_KEY_DIR="$HOME/Library/Application Support/AgentHire/eip3009-sessions/keys"
node /path/to/agentHire/src/scripts/d153d4dg1-human-session-eoa-setup.mjs
```

3. Script prints **publicAddress** + `keyPath` only (0600 file via O_EXCL+fsync).

## B — Validate public address

1. Copy `publicAddress` from stdout (not the key file).
2. Confirm it matches `cast wallet address --private-key $(cat keyPath)` **only in the isolated terminal** — do not paste output into Cursor.
3. Record address-only into AgentHire session product / policy package.

## C — Arm the constrained signer

1. Set `AGENTHIRE_EIP3009_STATE_DIR` to app-support path; run `ensureRuntimeStateScaffold` / initialize marker once.
2. Start **one** signer process that loads the key file + service token (prefer process under signer OS user; expose only a local Unix socket to the app).
3. Acquire `signer-instance.lock`. Reject a second instance.
4. Product UI may show armed **only** when this process is live.

## D — Confirm a policy is active

1. Verify durable ledger: chain 84532, USDC, exact payTo, max 1000, one-shot, short expiry.
2. Verify product shows session public address + operational (not ERC-7710) labels.
3. Verify consume-before-sign path; no second attempt available after consume.

## E — Disable signer

1. `disable(reason)` with service token.
2. Mark ledger disabled / `disabled_uncertain` as applicable.
3. Stop process; release lock.

## F — Cleanup

1. `shred`/`rm` key file; confirm gone.
2. Sweep residual USDC from session address with an owner wallet (separate step).
3. Treat any outstanding unused EIP-3009 signature as live until `validBefore`.
4. Never reuse the session address after disable/compromise.

## Explicit non-claims

- `chmod 0600` does **not** stop another process running as the same OS user (including Cursor agents).
- File storage is not HSM-grade.
- Application policy cannot protect funds after private-key compromise.
