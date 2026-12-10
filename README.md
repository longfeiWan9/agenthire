# AgentHire

**Discover. Trust. Hire. Pay. Verify.**

AgentHire is a general-purpose agent discovery and hiring prototype built on **ERC-8004** identity and **x402** payments. It discovers providers across **Base Mainnet** and **Base Sepolia**, prepares hires conversationally, and supports human-controlled payment — including an autonomous EIP-3009 session path for Base Sepolia demos.

**Current status: MVP accepted for the agreed demo scope (Dec 2026).**  
Default mode: **payment gate closed** / `NO_LIVE_PAYMENT` unless an explicit operator GO arms it.

See also: [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`DEMO.md`](./DEMO.md) · [`SECURITY.md`](./SECURITY.md)

## Product surfaces

| Page | Route |
| --- | --- |
| Discover Agents | `/` |
| Hire an Agent | `/hire` |
| Payment Policies | `/spending-policies` |
| How It Works | `/how-it-works` |

## Confirmed MVP capabilities

| Capability | Status |
| --- | --- |
| ERC-8004 discovery / catalog | Confirmed |
| Manual EIP-3009 hiring (Base Mainnet) | Confirmed (historical Agent402 path) |
| Browser-driven autonomous EIP-3009 (Base Sepolia) | Confirmed (human-funded session; gated paid hire) |
| Conversational Hire + four-page UX | Confirmed |
| Software-enforced one-shot / budget limits | Confirmed |
| Receipt + seller result display (no new payment) | Confirmed |
| Residual-balance warning on disable | Confirmed (no sweep) |

## Not implemented / not proven

- Contract-enforced aggregate ceilings for EIP-3009 session EOAs
- Verified ERC-8004 identity linkage for the QuickNode Base Sepolia demo (it is an **independent x402** service)
- Production key custody / multi-user tenancy
- Autonomous Base Mainnet via the session workflow
- Wallet recovery / session fund withdrawal

## Stack

- Node.js **26.x** (see `.node-version`)
- pnpm **9.15.9** via Corepack
- TypeScript `5.9.3`, viem `2.58.0`, Vitest `5.1.0`, Next.js `15.5.7`
- x402 SDK: `@x402/core` / `@x402/evm` `2.32.0`

## Install

```bash
corepack enable
pnpm install --frozen-lockfile
```

## Safe default demo (closed gate)

```bash
unset AGENTHIRE_MVP_PAID_X402 AGENTHIRE_MVP_REAL_SESSION_OPS
pnpm typecheck
pnpm test
pnpm dev:ui
```

Footer must show: `live payment gate closed`.

Offline hire-prep scripts remain available:

```bash
pnpm inspect:day9-catalog
pnpm demo:capability-hire-prep
pnpm demo:unified-hire-workflow
pnpm demo:llm-coordinator
```

## Live payment boundary

Any live paid x402 Execute requires:

1. Explicit human funding / session setup when using autonomous mode
2. A separate PO **PAID-HIRE GO**
3. Operator shell only: `AGENTHIRE_MVP_PAID_X402=YES` for that one process
4. Immediate disarm after the authorized attempt

Do **not** leave the paid gate armed. Do not reuse consumed approvals.

## Developer checks

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm test:d153b1:erc7710
forge test   # optional; Foundry
```

## Docs convention

- **Tracked** product docs: this README, `ARCHITECTURE.md`, `DEMO.md`, `SECURITY.md`.
- **Local / gitignored** `docs/` day reports and evidence stay on disk for operators and are **not** pushed to GitHub by default (see `.gitignore`). Historical tracked evidence under older `docs/day*` paths that were already committed remains for provenance.

## Security defaults

- Closed live payment gate; no secrets in the UI
- Server-action secret scan on responses
- Session runtime state outside the repo (`AGENTHIRE_EIP3009_STATE_DIR`)
- Never commit `.env` / private keys / reusable authorizations
