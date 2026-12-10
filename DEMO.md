# AgentHire — Demo Operation Guide

**Mode:** offline / closed payment gate by default.  
**Never** set `AGENTHIRE_MVP_PAID_X402=YES` without an explicit PO paid-hire GO.

## Start the UI (safe)

```bash
corepack enable
pnpm install --frozen-lockfile
unset AGENTHIRE_MVP_PAID_X402 AGENTHIRE_MVP_REAL_SESSION_OPS
pnpm dev:ui
```

Confirm the footer reads: `live payment gate closed`.

## Four-page walkthrough (no spend)

1. **Discover Agents** — browse the catalog; open an agent detail if desired.
2. **Hire an Agent** — try `What's the latest block on Base Sepolia?` (offline recommendation / quote pin). Do not Execute a live paid hire unless authorized.
3. **Payment Policies** — inspect session status and payment activity for completed demos.
4. **How It Works** — product narrative.

## Offline autonomous session (mock fund)

Under Payment Policies, create/fund/activate using the **offline mock** path when available. This does not move on-chain USDC.

## Authorized live Base Sepolia demo (operator only)

Requires separate human GO for each of: real session ops, funding, and paid hire.

1. Shell only (never paste keys into the UI): set `AGENTHIRE_MVP_REAL_SESSION_OPS=YES` and a gitignored `AGENTHIRE_EIP3009_STATE_DIR`.
2. Create session in UI → fund exact **0.001 USDC** from the owner wallet → activate.
3. Only after a **PAID-HIRE GO**: set `AGENTHIRE_MVP_PAID_X402=YES`, restart that process, Execute **once**, then unset and restart.
4. Disarm immediately. One-shot session is spent.

## Regression commands (offline)

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm test:d153b1:erc7710
forge test   # if Foundry installed
```

## Claim boundary

QuickNode demo hires are **independent x402** services on Base Sepolia. They are **not** verified ERC-8004 identity hires.
