# EIP-3009 session custody boundary (design only — NOT executed)

**Milestone:** D15.3-D4D-F  
**Status:** DOCUMENTATION ONLY — no real session credentials generated

## Principles

1. Session EOA ≠ owner wallet.
2. Real private key is created only in a later human-operated Gate, on an isolated machine/process.
3. Key material never enters Cursor chat, LLM context, browser `localStorage`, git, or application logs.
4. Coordinator / assistant receives **no** private keys, raw signing API, or unrestricted tx execution.
5. Constrained interface exposes **only** `signTransferWithAuthorization` after durable one-shot `consume()`.
6. Application policy does **not** protect funds after raw-key compromise — the entire session USDC balance is at risk.

## Later human-operated initialization (future Gate)

1. Operator boots an air-gapped or dedicated signing host.
2. Generate session key offline (`cast wallet new` or equivalent) — **not** in this agent.
3. Persist key in OS keychain / HSM / sealed file with 0600 permissions outside the repo.
4. Export **address only** into AgentHire session product record.
5. Fund address with hard USDC ceiling (= one-shot max) on Base Sepolia via operator wallet.
6. Confirm policy: chain 84532, USDC, `payTo`, amount, expiry.
7. Run one paid attempt; disable session; sweep residual funds.

## Permissions & process separation

| Process | May see |
|---------|---------|
| Cursor / cloud agent | Policy JSON, public address, unpaid quotes |
| Next.js UI | Session status fields (no secrets) |
| Signing service | Key + constrained sign requests |
| LLM / assistant | Hire intent text only |

## Rotation & cleanup

- One-shot: after complete/uncertain/disable, destroy key material.
- Never reuse a compromised session address.
- Rotate by creating a **new** session (new address), never by raising allowance on the old key.

## Explicit non-claims

- Not ERC-7710 periodic contract enforcement.
- Not Hybrid SA custody.
- App counters / UI maxAmount ≠ on-chain aggregate ceiling.
