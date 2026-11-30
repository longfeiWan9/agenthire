# AgentHire

**Discover. Trust. Hire. Pay. Verify.**

AgentHire is a general-purpose agent discovery, evaluation, and hiring prototype built on **ERC-8004** identity and **x402** payments. It discovers providers across **Base Mainnet** and **Base Sepolia**, matches documented capabilities, prepares draft hires, and retains human-controlled payment execution infrastructure.

It is **not** a wallet analytics platform. Wallet-facts is one example capability among several categories.

**Current status: D10.3 offline application hiring workflow** — unified application hire service + Jambo fresh-hire prep bridge (unauthorized) validated offline (**51** test files / **599** tests). Historical verified external hire on Base Sepolia (Jambo). LLM coordinator exists with deterministic fallback (offline scripted demos). Day-9/10 hire UI wiring is **D10.4** (not started here).

Mode for the default demo: **OFFLINE / NO_SIGNING / NO_LIVE_PAYMENT**.

## Current capabilities

| Area | Status |
| --- | --- |
| General-purpose provider discovery | Implemented (8 representative providers; Mainnet + Sepolia) |
| Multi-network / multi-category catalog | Implemented |
| Deterministic capability matching | Implemented |
| Bounded LLM coordinator | Implemented (OpenAI SDK; offline scripted demos; live gated) |
| Documented service request construction | Implemented (PGA wallet-facts, Agent402 JSON-validation) |
| Generic x402 quote evaluation | Implemented (historical fixtures by default) |
| Draft hire preparation | Implemented (`DRAFT_HIRE / NOT_AUTHORIZED / NO_SIGNING / NO_PAYMENT`) |
| Unified application hiring workflow | Implemented offline (`startApplicationHire` → `ApplicationHireView`) |
| Jambo protocol-demo fresh-hire prep bridge | Implemented unauthorized (`freshQuoteRequired`; no live quote claim) |
| Offline operator execution handoff | Implemented unauthorized (gate closed) |
| Human-controlled payment execution infrastructure | Implemented (gate closed by default) |
| Historical verified external payment evidence | Implemented (Jambo Sepolia; tracked sanitized fixtures) |

## Current limitations

- Application hiring workflow is **CLI / DTO** — Next.js UI consumption is **D10.4**
- Two external capability adapters support **hire preparation only** (PGA, Agent402)
- PGA / Agent402 **paid execution not demonstrated**; Mainnet not payment-executable in app layer
- Jambo fresh-hire prep is **unauthorized**; fixture quotes ≠ live fresh quotes
- Fresh Mainnet unpaid quotation **blocked** in the current Fake-IP DNS environment
- Historical Jambo success is a **protocol smoke test**, not a commercial analytics product claim
- Autonomous / delegated payment is **not** enabled

## Stack

- Node.js **26.x** (see `.node-version`)
- pnpm **9.15.9** via Corepack (`packageManager` in `package.json`)
- TypeScript `5.9.3`, viem `2.58.0`, Vitest `5.1.0`, tsx `4.23.15`, Next.js `15.5.7`
- x402 SDK: `@x402/core` / `@x402/evm` `2.32.0`
- ESM (`"type": "module"`)

## Prerequisites

- Node.js **26.x**
- Corepack → `corepack enable` (honors the pinned pnpm)

Wallet credentials are **not** required for the default offline demonstration.

## Install

```bash
corepack enable
pnpm install --frozen-lockfile
```

## Safe default demonstration (offline, credential-free)

Recommended operator sequence:

```bash
# 1) Inspect the multi-network Day 9 catalog + historical Jambo evidence
pnpm inspect:day9-catalog
pnpm inspect:day9-catalog -- --jambo

# 2) Run all offline hire-prep scenarios
pnpm demo:capability-hire-prep

# 3) Unified application hiring workflow (D10.3 — eight offline scenarios)
pnpm demo:unified-hire-workflow

# 4) Offline scripted LLM coordinator demo (zero OpenAI calls)
pnpm demo:llm-coordinator
```

Individual scenarios (capability hire-prep):

```bash
pnpm demo:capability-hire-prep -- --scenario wallet-facts
pnpm demo:capability-hire-prep -- --scenario json-validation
pnpm demo:capability-hire-prep -- --scenario unintegrated
pnpm demo:capability-hire-prep -- --scenario incomplete
pnpm demo:capability-hire-prep -- --scenario jambo
```

### What you should see

| Command / scenario | Expected result |
| --- | --- |
| `inspect:day9-catalog` | 8 providers (Mainnet 6 / Sepolia 2), 8 categories, `paymentReady=false`, gate closed |
| `--jambo` / jambo scenario | Historical `VERIFIED_EXTERNAL_HIRE` with Sepolia tx; approvals consumed; **not** reusable authorization |
| `wallet-facts` | PGA #97015 · GET wallet-facts · **historical** quote 7000 atomic USDC · draft hire unauthorized |
| `json-validation` | Agent402 #94639 · POST json-validate · **historical** pinned exact USDC 1000 atomic · draft hire unauthorized |
| `unintegrated` | Quick Intel discoverable; **no** fabricated hire |
| `incomplete` | Missing address → `incomplete`; unknown intent → `unsupported` |

Labels that matter:

- Quotes marked `historical-challenge-fixture` / `historical` are **not** current live pricing.
- Offline / synthetic service fixtures are **not** external paid delivery.
- Draft hire creates **no** active approval and does **not** sign or pay.

Evidence fixtures used by these demos are **tracked** under `tests/fixtures/d94a/` and `tests/fixtures/d94b/`. Day-by-day reports under `docs/day9/` are local/gitignored and are not required for the offline demo.

## Optional read-only network operations

Do **not** run these unless you have suitable public DNS / connectivity. In environments that resolve hosts into Fake-IP (`198.18.0.0/15`), `secure-https` correctly blocks the request.

```bash
# Read-only Base Sepolia receipt re-check for the historical Jambo tx
pnpm reverify:jambo-settlement

# Bounded unpaid 402 probes (no PAYMENT-SIGNATURE, no signing, no keys)
pnpm demo:capability-hire-prep -- --live-unpaid
```

Current known limitation: fresh unpaid Mainnet probes for PGA / Agent402 may be **BLOCKED** by Fake-IP DNS. Do not weaken secure-fetch protections to force connectivity.

## Live payment boundary

Any future paid execution requires **separate human authorization** and applicable payment policy checks (`paymentReady`, live gate, Option B).

Do **not** reuse either consumed Jambo approval. The default README demonstration must never require real signing or payment.

## Other useful scripts

```bash
pnpm typecheck                 # dual tsconfig noEmit
pnpm test                      # vitest run (offline)
pnpm build:catalog             # offline Day-3 catalog from committed evidence
pnpm demo:hirejob:offline      # earlier HireJob offline fixtures
pnpm demo:hirejob:quote:offline
pnpm dev:ui                    # Next.js marketplace UI (older offline explorer; Day 9 hire flow not claimed)
```

Offline gate:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
```

## Architecture (short)

```text
User request
  → src/hiring/application-hiring-service.ts (D10.3 application view)
  → src/hiring/capability-coordinator.ts     (deterministic; + protocol-demo intent)
  → src/hiring/llm/*                         (optional scripted/live-gated LLM)
  → src/marketplace/day9-provider-catalog.ts (ERC-8004 identities + categories)
  → src/adapters/*                           (PGA / Agent402 request construction)
  → src/hiring/draft-hire-proposal.ts        (unauthorized draft hire)
  → src/hiring/jambo-hire-prep.ts            (unauthorized protocol-demo prep)
  → src/hiring/operator-execution-handoff.ts (unauthorized handoff DTO)
  → src/x402/* + src/payment/x402-buyer/*    (quote / buyer infrastructure)
  → src/payment/execution-prep/*             (gated payment; closed by default)
  → src/marketplace/historical-execution.ts  (sanitized historical evidence)
```

Canonical provider identity is `registrationNetwork + registryAddress + agentId` (`identityKey`). Values like `eip155:8453/pga/97015` are internal aliases.

Longer packaging docs (local / Project Context; `docs/` is gitignored):

- `docs/day10/d10.3-unified-application-hiring-workflow.md`
- `docs/demo/mvp-walkthrough.md`
- `docs/day9/day9-final-report.md`
- `docs/day9/architecture-summary.md`
- `docs/day9/jambo-external-payment-case-study.md`
- `docs/day9/day10-handoff.md`

## Security defaults

- **NO_SIGNING** / closed live gate / inactive Option B for default demos
- RPC + metadata allowlists; secure HTTPS (no redirects; blocks Fake-IP / private ranges)
- Do not commit `.env` secrets, raw payment signatures, or reusable authorizations
- Historical attempt ledgers remain consumed

## Next: D10.4 (not started here)

Recommended priorities for human review:

1. Wire Next.js UI to `ApplicationHireView` / Day 9 catalog (tracked fixtures)
2. Interview-ready demonstration narrative
3. Fresh unpaid Mainnet quote verification from a suitable network environment (Day 11 live auth separate)

See `docs/day10/d10.3-unified-application-hiring-workflow.md` §28–29 when available locally.
