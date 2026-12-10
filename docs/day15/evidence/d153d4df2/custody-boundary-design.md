# EIP-3009 isolated signer custody (D15.3-D4D-F2)

**Status:** Implemented + tested interface; **no real keys** this mission.

## Interface

Module `eip3009-isolated-signer-service.ts` wraps the constrained signer:

- Authenticate with opaque service token (not a private key)
- Expose **only** `signTransferWithAuthorization`
- Forbid: `signMessage`, arbitrary typed data, `sendTransaction`, key export, generic recovery, automatic fallback
- Disable is explicit and permanent for the instance
- Policy gates: chain, token, amount ≤ max, recipient, expiry, one-shot consume-before-sign

## Runtime state location

Default macOS: `~/Library/Application Support/AgentHire/eip3009-sessions`  
Override: `AGENTHIRE_EIP3009_STATE_DIR`  
Rejected: paths under `docs/day14|day15` evidence trees or `.git`  
Gitignored: `**/eip3009-sessions/` and `.agenthire-eip3009-state/`

## Single-instance lock

`acquireExclusiveSignerInstanceLock` uses `O_EXCL` pid file `signer-instance.lock`. A second process is rejected. Multi-writer configs are unsupported.

## Crash / recovery

| Failure | Behavior |
|---------|----------|
| Crash after consume, before sign | Attempt burned; no second payment; reconcile read-only |
| Sign failure after consume | Fail-closed; disable/uncertain; no retry |
| Sign ok, submit timeout/uncertain | `disabled_uncertain`; read-only reconcile only |
| Process restart | Ledger + consume marker persist outside repo |
| Concurrent / multi-process consume | Exactly one winner via consume marker `O_EXCL` |

## PO later Gate (NOT this mission)

1. Create session EOA offline on isolated host  
2. Inject key into single signer process; never into Cursor/LLM/browser/repo  
3. Fund ≤ 0.001 USDC on Base Sepolia  
4. One paid attempt; then disable + destroy key + sweep residual  

Local file storage is **not** HSM-grade.
