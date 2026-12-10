# AgentHire — Architecture Overview

Product status: **MVP accepted for the agreed demo scope** (Dec 2026).  
Default runtime: payment gate **closed** (`AGENTHIRE_MVP_PAID_X402` must not be `YES`).

## Surfaces

| Route | Purpose |
| --- | --- |
| `/` Discover Agents | ERC-8004 catalog browse / search |
| `/hire` Hire an Agent | Conversational hire preparation + payment review |
| `/spending-policies` Payment Policies | EIP-3009 autonomous session setup / activity |
| `/how-it-works` | Product explanation |

## Core flows

```text
Discover
  → marketplace catalog (ERC-8004 identities + categories)
  → agent detail pages

Hire (conversational)
  → NL / example prompts
  → recommendation card (catalog or independent x402 demo)
  → payment review (manual MetaMask or autonomous session)
  → result / receipt (when authorized)

Payment Policies
  → create session EOA (software-constrained)
  → human fund exact USDC on Base Sepolia
  → activate → one-shot autonomous hire
  → completed / disabled ledger + activity
```

## Payment model (honest)

- **Manual EIP-3009** browser wallet path: proven on **Base Mainnet** (Agent402 historical hires).
- **Autonomous EIP-3009 session path**: proven on **Base Sepolia** with human-controlled funding and a separately armed paid gate.
- Limits for the session EOA are **software-enforced** (ledger + policy), not a smart-contract aggregate ceiling on the session wallet.
- Live paid x402 POST requires explicit operator env `AGENTHIRE_MVP_PAID_X402=YES` for one authorized GO, then disarm.

## Identity claim boundary

- Catalog agents may carry verified ERC-8004 registration metadata.
- The QuickNode Base Sepolia x402 demo is an **independent x402 service** — its ERC-8004 identity was **not** verified. Do not describe it as a verified ERC-8004 agent hire.

## Modules (selected)

- `src/marketplace/*` — catalog / discovery
- `src/hiring/*` — application hire / coordinator
- `src/payment/autonomous/*` — EIP-3009 session, live hire runner, settlement verify
- `src/ui/*` — server actions (secret-scanned)
- `components/*` — Next.js product UI
- `src/payment/erc7710-lab/*` — offline ERC-7710 lab (developer / outside default MVP flow)

## Runtime state (not in git)

Default macOS path: `~/Library/Application Support/agenthire/` (or `AgentHire/`).  
Override with `AGENTHIRE_EIP3009_STATE_DIR`. Never store private keys under `docs/` or the repo tree.
