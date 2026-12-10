# AgentHire — Autonomous Hiring Workflow Test Readiness Report

Date: 2026-12-10 (Asia/Shanghai)  
Scope: Verify **current** branch/app; document Test A (offline) and Test B (public readiness checklist only).  
Stop line honored: **no** real session key creation for public use, **no** USDC funding, **no** wallet signing, **no** paid x402, **no** public blockchain tx, **no** retries/fallback, **no** financial-gate code changes, **no** merge/push. **No app code changes** in this task.

---

## 1. Branch / app identity

| Field | Value |
| --- | --- |
| Branch | `cursor/d15-mvp-final-po-corrections-531c` |
| HEAD | `6154b3431060345d23e27df7c0d520fd13fc07a9` |
| Expected match | Yes (`6154b34` recommendation-card commit) |
| PO running URL | http://127.0.0.1:3060 (`next dev`, `/hire` 200) |
| Validation URL | http://127.0.0.1:3071 + isolated `AGENTHIRE_EIP3009_STATE_DIR` (did not mutate PO browser; separate server/state) |
| Working tree | Durable evidence JSON dirty under day14/day15 evidence dirs only |

---

## 2. UI functionality verified (observed)

- Four-page nav works; `/payment-policies` → `/spending-policies`.
- Hire is conversational: empty state chips, **Find an Agent**, recommendation card layout, **Review hire**, payment review, offline execute, completed card.
- Payment Policies wizard: Configure → Fund → Activate with actual labels (**Continue**, **Review & confirm mock transfer**, **Activate session**, **Done**).
- Normal payment modes: **Pay manually** / **Pay autonomously**; ERC-7710 / local demo policy **hidden** without `?dev=1`.
- Footer / product copy: **live payment gate closed**.
- Session metrics stay consistent across Hire ↔ Policies + refresh for budget **0.002** (no **1.250** leak).

---

## 3. Step-by-step PO instructions

See companion guide:  
`AgentHire-PO-Autonomous-Hiring-Test-Guide.md` §B (Test A) and §F (Test B checklist).

---

## 4. Services and sample prompts

**Fully supported offline autonomous conversational demos: 2**

1. Prompt: `What's the latest block on Base Sepolia?` → QuickNode latest block · Base Sepolia · independent x402 · quote **0.001 USDC**.
2. Prompt: `What is the chain id on Base Sepolia via QuickNode?` → QuickNode chain id · same network/identity class.

**Not counted as ready conversational autonomous demos**

- JSON chip → no hire prep (**BLOCKED**).
- Wallet-facts chip → catalog match (PGA / Mainnet) — incomplete autonomous Sepolia path.
- Agent402 `#94639` via Discover (Mainnet) — keep separate; details URL observed under `/discover/eip155:8453/.../94639`.

---

## 5. Browser results (Playwright, normal UI)

Evidence JSON: `browser-validation.json`  
Screenshots: `screenshots/*.png` → scaled JPG mirror `media/po-test-guide/`.

### Test A — Offline (executed on `:3071`)

| Checkpoint | Observed |
| --- | --- |
| Configure 0.002 | Preview **0.002 USDC** |
| Unfunded | Status **Awaiting funds**, balance **0.000 USDC** |
| After mock fund + activate | **Active**, balance **0.002 USDC**, budget **0.002 USDC**, **30 min remaining** |
| Nav + refresh | Still **0.002** / Active; `oldAmountsReappeared: false` |
| Recommendation | QuickNode latest block, independent x402, **0.001 USDC** |
| Offline execute | Completed simulated block text; **Paid 0.001 USDC** + synthetic tx |
| After pay | Policies **Completed**, balance **0.000 USDC**, activity “Offline fixture hire · Settled (offline fixture)” (amount line showed **0.002 USDC**) |
| One-shot | Subsequent hire: autonomous unavailable |

**Verdict Test A: PASS** for offline fixture hiring workflow, with defects B1–B3 below.

### Payment-mode matrix (observed reasons)

| Case | Pay manually | Pay autonomously | Observed reason text |
| --- | --- | --- | --- |
| No proposal yet | (choice hidden) | hidden | Payment choice mounts only after **Review hire** |
| No active / completed / disabled | Enabled | Disabled | “No active autonomous session. Set up and activate one under Payment Policies first.” |
| Created unfunded (**Awaiting funds**, bal 0.000) | Enabled | Disabled | Same “No active…” |
| Funded inactive (**Funded**, bal 0.002) | Enabled | Disabled | Same “No active…” |
| Policies **Active** (this run) | Enabled | **Still often Disabled** | Same “No active…” (**defect B1**) while offline execute still succeeds |
| After one-shot Completed | Enabled | Disabled | Same “No active…” |
| Mainnet service (when choice mounts) | Enabled | Disabled | “This service settles on Base Mainnet…” (code path; Agent402 chat hire not reached) |

Legacy **Use local demo policy (dev)** not visible in normal UI (`eipVisible: false`).

### Stale-values check (actual)

| Moment | Status | Balance | Budget |
| --- | --- | --- | --- |
| After create/fund/activate | Active | 0.002 USDC | 0.002 USDC |
| After Hire ↔ Policies | Active | 0.002 USDC | 0.002 USDC |
| After refresh | Active | 0.002 USDC | 0.002 USDC |
| After offline hire | Completed | 0.000 USDC | 0.002 USDC |

---

## 6. Screenshots

Repo: `docs/day15/evidence/d153po-test-guide/screenshots/`  
Store JPGs: `/cursor/stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/media/po-test-guide/`

Includes: session configure/fund/activate, active dashboard, hire empty, recommendation, payment review, completed hire, payment activity, matrix states, Discover, Agent402 details.

---

## 7. Offline / live restrictions

| Path | Status |
| --- | --- |
| Offline mock fund + fixture hire | **Available** in normal UI |
| Real MetaMask fund button | Present; disabled without wallet; live ceiling copy **0.001 USDC** |
| `AGENTHIRE_MVP_REAL_SESSION_OPS=YES` | Required for real session ops; **default off** |
| Public paid x402 / guarded live buyer | **Closed** (`ready: false`) |
| ERC-7710 modes | Developer-only `?dev=1` |

---

## 8. Blockers & recommendations

1. **Fix B1:** Make `HirePaymentChoice` respect the same `session.ready` / refresh cadence as Payment Policies + session strip so **Pay autonomously** enables when status is **Active**.
2. **Fix B2:** Align activity settlement amount with hire quote (0.001) vs session budget (0.002).
3. **Fix B3:** Either wire JSON chip to Agent402/catalog prep or remove/relabel the chip until it works.
4. **Test B:** Keep **NOT READY** until live gate + real ops are explicitly PO-authorized, MetaMask path confirmed end-to-end, autonomous toggle reliable, and receipts are on-chain (not offline fixture). Do not substitute Terminal for missing UI.

---

## 9. Test B readiness verdict

**NOT READY — do not execute.**  
Checklist documented in the Test Guide §F; every live step still depends on closed gates and/or unresolved UI blockers.

---

## 10. Confirmation

- No real funding performed.  
- No wallet signing performed.  
- No public blockchain transaction broadcast.  
- No paid x402 request.  
- No financial authorization gate code changes.  
- No merge or push.  
- App code untouched; documentation + evidence only.  
- PO app `:3060` left running (validation used `:3071`).

---

## Companion deliverable

`AgentHire-PO-Autonomous-Hiring-Test-Guide.md` — environment, walkthrough, services, negatives, public boundaries, QA template.
