# AgentHire — Product Owner Autonomous Hiring Test Guide

Date: 2026-12-10 (Asia/Shanghai)  
Mode: READ_ONLY_INSPECTION / LOCAL_APP_VALIDATION / OFFLINE_UI_TESTING  
Authority: QA documentation + validation only — **no code changes**, **no real funding**, **no wallet signing**, **no paid x402**, **no public chain tx**.

---

## A. Test environment

| Item | Observed value |
| --- | --- |
| Branch | `cursor/d15-mvp-final-po-corrections-531c` |
| HEAD | `6154b3431060345d23e27df7c0d520fd13fc07a9` (`fix(d15): redesign Hire recommendation card for readable layout`) |
| Working tree (non-doc noise) | Uncommitted durable session JSON under `docs/day14/evidence/...` and `docs/day15/evidence/d153d4df/...` (runtime evidence; not product source) |
| PO app URL | **http://127.0.0.1:3060** (Next.js `next dev`, listening, `/hire` → 200) |
| Validation app (throwaway) | http://127.0.0.1:3071 with `AGENTHIRE_EIP3009_STATE_DIR=/tmp/agenthire-po-test-guide-*` so PO state on `:3060` was not used for destructive session walks |
| Primary nav | Discover Agents `/` · Hire an Agent `/hire` · Payment Policies `/spending-policies` (alias `/payment-policies` redirects) · How It Works `/how-it-works` |
| Network for autonomous MVP | Base Sepolia (`eip155:84532`) |
| Wallet requirement | Header **Connect Wallet** (EIP-1193 / MetaMask). Headless Chrome: `data-state="unavailable"`, button **disabled**, title “No EIP-1193 wallet detected in this browser”. Offline Test A does **not** require a wallet. |
| Session state | **Simulated / offline** by default (`offline: true` MVP session ledger + mock balances). Footer: “live payment gate closed”. |
| Signer | Offline: throwaway in-process key armed on **Activate session**. Not returned to browser/LLM. Real ops require `AGENTHIRE_MVP_REAL_SESSION_OPS=YES` (**unset / default off**). |
| Real USDC funding UI | Present: **Fund with MetaMask (USDC transfer)** — disabled until wallet connected. Ceiling copy: first public live ceiling **0.001 USDC**. |
| Simulated funding UI | Present: badge **SIMULATED** + **Review & confirm mock transfer** |
| Public paid x402 | **Gated closed** by default (`CLOSED_LIVE_EXECUTION_GATE` / layout footer). Do not open for this guide. |

### Start procedure (if `:3060` is down)

From repo root (document only; do not invent alternate product flows):

```bash
pnpm exec next dev -H 127.0.0.1 -p 3060
```

Leave `AGENTHIRE_MVP_REAL_SESSION_OPS` unset. Optional isolation: `AGENTHIRE_EIP3009_STATE_DIR=/tmp/agenthire-po-qa`.

---

## B. Quick start — offline browser walkthrough (Test A)

Use normal UI only (**no `?dev=1`**). Labels below are **actual** UI strings observed 2026-12-10.

1. Open **http://127.0.0.1:3060/spending-policies** (nav: **Payment Policies**).
2. Click **Create new session →** (`ap-primary-cta`).
3. On **Configure**: set **Session budget (USDC)** to `0.002` → click **Continue** (if prompted, **Confirm & create session**).
4. On **Fund**: confirm **Session wallet** address + **Exact amount** `0.002 USDC`.
   - Offline path: under **SIMULATED**, click **Review & confirm mock transfer**.
   - Real MetaMask button remains for live path; leave it alone for Test A.
5. On **Activate**: Funding should read **Confirmed (simulated)** → click **Activate session** → **Done**.
6. Dashboard should show **Active**, **Available balance 0.002 USDC**, **Session budget 0.002 USDC**, **Base Sepolia**, **30 min remaining**.
7. Open **Hire an Agent** (`/hire`). Composer placeholder **Message AgentHire…**; submit control aria-label **Find an Agent**.
8. Enter: `What's the latest block on Base Sepolia?` → send.
9. Recommendation card: **QuickNode – Get latest block number**, badges **Base Sepolia** + **Independent x402 service**, price **0.001 USDC** / **fresh quote** → click **Review hire**.
10. Payment review shows unpaid quote **0.001 USDC** and **How do you want to pay?**  
    - **Pay manually** / **Pay autonomously** (legacy ERC-7710 hidden without `?dev=1`).  
    - **Observed defect:** even with Payment Policies **Active**, **Pay autonomously** often stays **disabled** with “No active autonomous session…”.  
    - Offline Test A still proceeds via **Execute with autonomous session (offline demo)**.
11. Click **Execute with autonomous session (offline demo)**.
12. Completed card: simulated block result + **Paid 0.001 USDC · Base Sepolia** + synthetic `tx 0x…`.
13. Return to **Payment Policies**: status **Completed**, balance **0.000 USDC**, activity **Offline fixture hire · Settled (offline fixture)** (observed activity amount may show full session budget; see Report).
14. Confirm one-shot: **Pay autonomously** unavailable on a new hire until a new session is created/activated.

**Test A verdict: PASS (offline fixture path), with noted Pay-autonomously toggle defect.**

---

## C. Supported test tasks

**Genuinely supported end-to-end in conversational Hire (offline autonomous fixture):** **2**

| # | Display name | Capability | Network | Exact nontechnical prompt | Identity | Manual / autonomous | Path | Expected result | Limitations |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | QuickNode – Get latest block number | Latest block via x402 RPC gateway | Base Sepolia | `What's the latest block on Base Sepolia?` | **Independent x402** (no verified ERC-8004) | Both advertised; offline execute uses autonomous fixture | **Simulated** offline hire | “Latest block number retrieved via offline fixture…” | Not a live seller call in Test A |
| 2 | QuickNode – Get chain id | `eth_chainId` via same gateway | Base Sepolia | `What is the chain id on Base Sepolia via QuickNode?` | Independent x402 | Both advertised | Simulated recommendation verified; same offline pay path | Chain-id style fixture result when executed | Same as #1 |

**Partial / separate (do not count as full autonomous Hire demos today):**

| Name | How reached | Notes |
| --- | --- | --- |
| PGA Agent (AI) / wallet facts | Chip `Look up wallet facts for an address` | Assistant matches catalog capability; needs address inputs; **Base Mainnet** → autonomous session cannot pay |
| Agent402 JSON Validation | Discover → Agent402 `#94639` (Base Mainnet) | Keep **separate** from Sepolia autonomous MVP. Conversational chip `Validate some JSON against a schema` currently **fails to prepare a hire** (“could not confidently match…”) — **BLOCKED** in chat |
| Jambo / other Discover cards | Discover catalog | Catalog / prep surfaces; not validated as offline autonomous one-click demos in this run |

Live unpaid x402 seller probe was **not** executed in this QA (avoid any paid risk). Product shows offline **fresh quote 0.001 USDC** for QuickNode; public endpoint reference remains https://x402.quicknode.com/0g-galileo/ for Test B planning only.

---

## D. Expected results (offline Test A)

- Session budget display matches entered value (e.g. **0.002 USDC**).
- Before mock fund: **Awaiting funds**, available **0.000 USDC**.
- After mock fund + activate: **Active**, available equals funded amount.
- Hire recommendation uses normal UI font (not monospace prose).
- Completed hire shows simulated service output + paid label.
- Payment Policies activity lists an offline fixture settlement; session becomes **Completed** / **Ended** after one-shot consume.
- Stale check: after create **0.002**, navigate Hire ↔ Policies + refresh — values stay **0.002**; old amounts such as **1.250** must not reappear (**observed: no leak**).

---

## E. Negative scenarios

| Scenario | How to try | Observed / expected |
| --- | --- | --- |
| No / inactive / unfunded / disabled session | Hire → Review hire | **Pay manually** enabled; **Pay autonomously** disabled + “No active autonomous session. Set up and activate one under Payment Policies first. Open Payment Policies” |
| Funded but not activated | Stop wizard after mock fund | Policies status **Funded**; autonomous still disabled (not active) |
| Insufficient budget | Session **0.0005** vs quote **0.001** | Toggle still gated by “no active session” defect in this run; do not treat toggle text as budget reasoning. Prefer asserting budget math on Policies metrics + refuse live spend over ceiling |
| No compatible service | `Please find me a unicorn riding service on Mars` | Assistant declines / cannot match |
| Duplicate payment | After one-shot **Completed**, retry autonomous | Autonomous unavailable until new session; offline execute must not silently re-use spent session |
| Wrong-network (Mainnet service) | Agent402 / PGA via Discover or catalog hire | Copy (when payment choice mounts): Base Sepolia session cannot pay Mainnet |
| Expired session | Wait out 30 min window after activate | Status leaves Active; autonomous disabled — **not re-timed in this run** (time-gated) |

---

## F. Public payment readiness & authorization boundaries (Test B — DO NOT EXECUTE)

Reference seller: https://x402.quicknode.com/0g-galileo/ · Base Sepolia **84532** · official USDC · x402 exact / EIP-3009 · ~**0.001 USDC** subject to fresh quote · **one** paid attempt · **no** retries / fallback / auto-refill.

### Intended UI sequence (checklist only)

1. Browser with MetaMask on Base Sepolia; header **Connect Wallet** enabled (not “unavailable”).
2. Payment Policies → **Create new session →** with budget **≤ 0.001 USDC** for first public live ceiling.
3. Fund step: **Fund with MetaMask (USDC transfer)** to shown session EOA (plain USDC transfer, **no approval**).
4. Wait for on-chain receipt / balance recognition → **Activate session** (arms constrained signer).
5. Hire conversational QuickNode task → **Review hire** → select autonomous (when enabled) → confirm **one** paid settle.
6. Verify public USDC transfer + settlement receipt (explorer / activity — product must surface real receipt, not “offline fixture”).
7. Session disabled/retired after one-shot; no automatic refill.

### Exact gates / flags (default safe)

| Gate | Default | Meaning |
| --- | --- | --- |
| `AGENTHIRE_MVP_REAL_SESSION_OPS` | **unset / not `YES`** | Offline mock create/fund/activate/hire allowed; real ops refused unless explicitly `YES` |
| `MVP_LIVE_SPEND_CEILING_ATOMIC` | `1000` (0.001 USDC) | Live funding/spend ceiling |
| Live execution / guarded buyer | **closed** | `ready: false`, footer “live payment gate closed” |
| Offline fixture hire | Available in normal Hire as **Execute with autonomous session (offline demo)** | **Simulated** — not public settlement |

### Test B readiness: **NOT READY**

Blockers that still prevent presenting Test B as executable PO UI today:

1. **Live payment gate closed** by product default — public paid x402 must not be treated as available.
2. **`AGENTHIRE_MVP_REAL_SESSION_OPS`** must be explicitly enabled for real session ops; still an operator/config step, not a normal-UI toggle.
3. **Connect Wallet / MetaMask funding** requires a real browser wallet; headless/unavailable wallet blocks real fund button.
4. **Pay autonomously** control observed **disabled** while Policies showed **Active** — PO cannot rely on the primary autonomous choice alone.
5. Post-pay activity may label **Settled (offline fixture)** — live settlement UX not validated.
6. Any remaining Terminal / env / signer arming outside the wizard = **UI/product BLOCKER** until fully in-product.

---

## G. Known blockers

| ID | Type | Detail |
| --- | --- | --- |
| B1 | Engineering defect | **Pay autonomously** disabled with “No active autonomous session” even when Payment Policies shows **Active** / strip sometimes “available”. Offline demo execute still works. |
| B2 | Engineering / ledger UX | Completed hire text **Paid 0.001 USDC** vs activity line amount **0.002 USDC** on same one-shot (observed). |
| B3 | Product gap | Empty-state chip **Validate some JSON against a schema** does not prepare a hire in chat. |
| B4 | Intentional offline gate | Live payment gate closed; public x402 not PO-executable. |
| B5 | Intentional config gate | Real session ops behind `AGENTHIRE_MVP_REAL_SESSION_OPS=YES`. |
| B6 | Environment | Without MetaMask, **Connect Wallet** disabled; real fund path unavailable. |

---

## H. Compact QA feedback template

```
Date / tester:
App URL / branch / HEAD:
Test A offline: PASS / FAIL / BLOCKED at step __
  Session budget shown:
  Balance after fund:
  Hire prompt used:
  Recommendation title / price:
  Pay autonomously enabled? (Y/N) UI reason:
  Offline execute result:
  Policies status / activity after:
Test B public: NOT EXECUTED / READY / NOT READY
  Blockers:
Wallet connected? MetaMask network?
Defects / screenshots:
Confirmation: no real funding, signing, public tx, or paid x402: Y/N
```

---

## Conceptual autonomous workflow map (current product)

| Step | Page | Actual control | REAL / SIMULATED / N/A | Evidence |
| --- | --- | --- | --- | --- |
| Connect wallet | Any | **Connect Wallet** | REAL when EIP-1193 present; else N/A disabled | Header `header-wallet` |
| Configure autonomous | `/spending-policies` | **Create new session →** | SIMULATED ledger default | Wizard Configure |
| Create session | Wizard | **Continue** / **Confirm & create session** | SIMULATED EOA + budget | Session address shown |
| Fund | Wizard | **Review & confirm mock transfer** or **Fund with MetaMask…** | SIMULATED / REAL (gated) | SIMULATED badge / disabled real button without wallet |
| Activate | Wizard | **Activate session** | SIMULATED arming offline | Signer “Waiting” → Ready |
| Hire | `/hire` | Composer + **Find an Agent** | SIMULATED coordinator | Deterministic demo note |
| Quote | Recommendation / review | **Review hire** | Offline displayed quote (not live paid) | 0.001 USDC fresh quote |
| Pay autonomously | Review | **Pay autonomously** + **Execute with autonomous session (offline demo)** | Toggle flaky; execute **SIMULATED** | See B1 |
| Result | Hire | Completed card | SIMULATED output | Fixture copy |
| Settlement / completion | Policies | Activity list | SIMULATED “offline fixture” | Status Completed |

---

*End of Test Guide. Screenshots: `docs/day15/evidence/d153po-test-guide/screenshots/` and store `media/po-test-guide/`.*
