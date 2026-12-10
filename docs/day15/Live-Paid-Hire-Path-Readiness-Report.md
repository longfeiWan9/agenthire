# Live Paid Hire Path — Readiness Report

Date: 2026-12-10 (Asia/Shanghai)  
Branch: `cursor/d15-mvp-live-browser-funding-531c`  
Scope: Implementation + offline/mocked verification only.  
**Stop line:** no paid x402, no real signing, no funds movement, no mainnet, no ERC-7710/7702.

---

## Verdict: **READY TO REQUEST PAID-HIRE GO** (execution still **BLOCKED**)

The browser-driven live autonomous hire path is implemented behind existing gates. Mocked live paid hire + full refusal matrix pass offline. Live readiness UI on `:3080` shows an Active funded session, fresh unpaid quote review (amount / payTo / network / token), and **live payment gate closed**. The public paid POST remains blocked until a separate explicit PO paid-hire GO sets `AGENTHIRE_MVP_PAID_X402=YES`.

---

## 1. Phase B disabled session — root cause

### What was disabled

| Field | Value |
| --- | --- |
| Session id | `mvp_mxhbhvvx_obdbdj` |
| Session EOA | `0x01ABF1D7a6Aad271c6f0E79151ac417CD5458188` |
| Product status | `disabled` |
| Signer | `disabled` |
| Settlement note | `Disabled: operator_disable` |
| Snapshot time | 2026-12-10 16:55 Asia/Shanghai (`2026-12-10T08:55:04.745Z`) |
| Evidence | `/tmp/phase-b-session-backup.json` + ledger `session-ledger-mvp_mxhbhvvx_obdbdj.json` |

### Root cause

**PO (or operator) clicked product UI “Disable session”.**

That maps to `actionMvpDisable({ reason: "operator_disable" })` → `disableMvpOfflineSession`, which:

1. Marks the durable ledger `disabled` (attemptId remains `null` — hire never consumed).
2. **Deletes the session key file** (`unlinkSync` on the key path).
3. Writes product `status=disabled`, `signerRuntimeStatus=disabled`, `settlementResult=Disabled: operator_disable`.

This was **not** expiry, **not** Done/Activate failure, and **not** a silent bug. Create-new-session with `forceDisableFirst` would have written `replaced_by_operator` instead.

### Is the 0.001 USDC on that EOA usable for hire?

**No — not by the app.**

| Check | Result |
| --- | --- |
| On-chain USDC (Base Sepolia official) | **1000 atomic / 0.001 USDC still present** on `0x01AB…` (read-only `balanceOf`) |
| Session key in Phase B state dir | **Missing** (deleted by Disable) |
| Re-arm | Refuses with `session_key_missing — … on-chain USDC on this EOA cannot be spent by the app (no sweep UI)` |
| Sweep / return-funds UI | **Gap** — none exists; do not invent ungated sweep |

Funds on `0x01AB…` are stranded unless a **separate** funded-sweep GO + gated UI is authorized later.

### Current usable session (replacement)

After disable, a **new** live session was created and funded:

| Field | Value |
| --- | --- |
| Session id | `mvp_mxhbtz7z_mswml3` |
| Session EOA | `0x7285d3c8B0ff71bA1b8A3846003DFB2494278603` |
| Status | **Active / armed** |
| Funding | on-chain confirmed `0x9fcb2138…` — **0.001 USDC** on-chain |
| Key | Present (`session-0x7285….key`, mode 0600) |
| Ledger | `active`, `attemptId=null` (unused) |
| TTL at capture | ~23 min remaining (screenshot 17:08 Asia/Shanghai) |

**This session is the correct hire target** after paid-hire GO.

### Product recovery UI

| Path | When | Behavior |
| --- | --- | --- |
| **Re-arm funded session** | Live + on-chain funded + not completed + soft-disabled **with key still present** + unused ledger + verified on-chain balance ≥ budget | Re-creates active ledger, re-arms signer for same wallet/policy |
| **Create new session** | Key wiped (Disable / replace) or one-shot already used | New EOA + fund again; prior USDC stranded without sweep GO |
| Terminal for PO | Never required for the hire journey | Operator-only for env/GO flags |

---

## 2. Implemented live path (gated)

Flow behind `AGENTHIRE_MVP_REAL_SESSION_OPS=YES` (+ paid POST only when `AGENTHIRE_MVP_PAID_X402=YES`):

1. Hire → QuickNode `0g-galileo` recommendation  
2. Fresh unpaid x402 quote  
3. Payment review: exact amount, payTo, network, token  
4. Execute with autonomous session  
5. Constrained EIP-3009 signer from funded session  
6. Single paid POST (no retry / fallback / refill)  
7. Seller result card + settlement / Basescan link  
8. One-shot ledger → Completed / disabled + payment activity  

Guards: duplicate-click in-flight lock; quote amount / payTo / token / network mismatch refusal; ambiguous settlement fail-close (no retry); no silent fallback to manual/offline; on-chain balance pre-check before sign.

Key modules:

- `src/payment/autonomous/mvp-live-hire-quote.ts` (+ browser-safe `mvp-live-hire-quote-display.ts`)
- `src/payment/autonomous/mvp-live-autonomous-hire.ts` (`runMvpLiveAutonomousHire`, `rearmMvpLiveFundedSession`)
- `src/ui/eip3009-mvp-actions.ts` (`actionMvpLiveHire`, `actionMvpPrepareLiveHireQuote`, `actionMvpRearmLiveSession`)
- `components/TaskConsole.tsx`, `components/AutonomousPaymentsPage.tsx`

---

## 3. Offline / mocked verification

| Suite | Result |
| --- | --- |
| `mvp-live-autonomous-hire.test.ts` | **12 passed** (success, mismatch, 402 re-quote, insufficient balance, expired, disabled, duplicate, seller error, ambiguous settlement, PAID_X402 block, re-arm) |
| `src/payment/autonomous` vitest | **90+ passed** (full autonomous package) |
| `tsc --noEmit` | **0** |
| `NEXT_DIST_DIR=.next-live-hire-build next build` | **OK** |

Paid public x402 was **not** executed. Mocked seller + injected signer/settlement only.

---

## 4. Live-mode readiness screenshots (no paid execution)

Repo: `docs/day15/evidence/d153-live-paid-hire-readiness/screenshots/`  
Store mirror: `/cursor/stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/media/live-hire/`

| Shot | Shows |
| --- | --- |
| `01-payment-policies-live-armed.png` | Active live session `mvp_mxhbtz7z_mswml3`, 0.001 USDC, Base Sepolia, footer **live payment gate closed** |
| `02-hire-live-ready.png` | QuickNode recommendation + fresh quote 0.001 USDC |
| `03-payment-review-no-paid-exec.png` | Payment review (amount / payTo / network / token) + Autonomous selected; **Execute not run** |

Capture notes: `capture-notes.json` (Asia/Shanghai 17:08).

---

## 5. Runtime integrity

| Runtime | Status |
| --- | --- |
| `:3060` offline app | Left intact (listening) |
| `:3080` Phase B | Left intact — **no restart this turn** (before/after N/A) |
| Phase B state dir | `~/Library/Application Support/agenthire/phase-b-live-funding` unchanged aside from normal product reads |
| `AGENTHIRE_MVP_PAID_X402` on `:3080` | **unset** (paid gate closed) |
| `AGENTHIRE_MVP_REAL_SESSION_OPS` on `:3080` | `YES` |

---

## 6. Gaps (explicit)

1. **No sweep UI** for stranded USDC after Disable deletes the key (`0x01AB…` still holds 0.001). Requires separate GO.  
2. Product **Disable session** is destructive to the key; soft-disable-with-key re-arm exists for unused ledgers only.  
3. Paid hire still requires operator to set `AGENTHIRE_MVP_PAID_X402=YES` on the `:3080` process **after** GO (implies controlled restart — announce before/after when that happens).

---

## 7. Proposed paid-hire GO text (exact)

Copy/paste for PO approval:

> **PAID-HIRE GO — AgentHire Final MVP (Base Sepolia only)**  
> I authorize **one** live paid autonomous x402 hire on **Base Sepolia (84532)** using the current Phase B runtime on **http://127.0.0.1:3080**, session **`mvp_mxhbtz7z_mswml3`** / wallet **`0x7285d3c8B0ff71bA1b8A3846003DFB2494278603`**, official USDC **`0x036CbD53842c5426634e7929541eC2318f3dCF7e`**, ceiling **1000 atomic (0.001 USDC)**, QuickNode **`https://x402.quicknode.com/0g-galileo/`**, payTo **`0xF46394adDdA95A3d5bCC1124605E3d15D204623C`**.  
> Operator may set **`AGENTHIRE_MVP_PAID_X402=YES`** for that process only, for a **single attempt**, with **no retry / no fallback / no refill / no mainnet / no ERC-7710 / no ERC-7702**.  
> If the attempt fails or is ambiguous, stop; do not spend again.  
> This GO does **not** authorize sweeping stranded funds on `0x01AB…`.

---

## 8. Exact PO browser steps (after GO + operator arms paid flag)

**PO uses browser only (no Terminal).** Operator separately restarts `:3080` with `AGENTHIRE_MVP_PAID_X402=YES` and announces before/after.

1. Open **http://127.0.0.1:3080/spending-policies** — confirm **Active**, session `mvp_mxhbtz7z_mswml3`, balance **0.001 USDC**, Base Sepolia.  
2. Open **Hire an Agent** → ask for latest Base Sepolia block / QuickNode.  
3. Confirm recommendation **QuickNode — Get latest block number**, fresh quote **0.001 USDC**.  
4. **Review hire** → verify Payment review: amount **0.001 USDC**, payTo `0xF463…`, network **Base Sepolia**, token official USDC.  
5. Choose **Pay autonomously** → **Execute with autonomous session** **once**.  
6. Expect seller result + settlement / Basescan link; Payment Policies shows Completed/disabled + payment activity.  
7. If any mismatch, error, timeout, or ambiguous settlement → **stop** (no second click).

Until GO: do **not** click Execute for live paid; footer must remain **live payment gate closed**.

---

## 9. PO paid-hire execution outcome (2026-12-10 Asia/Shanghai)

### Verdict: **SETTLED ON-CHAIN** (UI false failure; one-shot **spent**)

PO executed once under PAID-HIRE GO. USDC moved; no second attempt.

| Field | Value |
| --- | --- |
| Session | `mvp_mxhbtz7z_mswml3` / `0x7285d3c8B0ff71bA1b8A3846003DFB2494278603` |
| Attempt id | `attempt_1796894143_42680fe2` |
| Ledger | consumed → `disabled_uncertain` at runtime → **completed** after post-hoc verify |
| Settlement tx | `0x9139b584068e5bb8b7938ec11e3274bf48c1087ebf658b794c62a86b7ad8d0bd` |
| Basescan | https://sepolia.basescan.org/tx/0x9139b584068e5bb8b7938ec11e3274bf48c1087ebf658b794c62a86b7ad8d0bd |
| Transfer | official USDC `0x036CbD…` · from session → payTo `0xF463…` · **1000 atomic (0.001 USDC)** · receipt success |
| Session balance now | **0** USDC |
| Seller JSON-RPC result body | **Not persisted** (lost at UI boundary when secret scan threw); payment + transfer verified |
| Key | Deleted (one-shot) |
| PAID_X402 now | **Disarmed** (`unset` / gate closed); `:3080` restarted after fixes |
| New GO needed for another hire? | **Yes** — current GO covered one attempt; session spent |

### Root causes

1. **`REFUSING_SECRET_LEAK_FIELD:transaction`** — server-action secret scan treated x402 `settle.transaction` (public tx hash) as a secret. Fired **after** paid POST + settlement when wrapping the response → UI showed leak error instead of result. Tx hash was already written to payment activity.
2. **Default settlement verifier always returned `ok:false`** (`default_verifier_not_configured`) → runner marked `settlement_verify_failed` / `disabled_uncertain` even though chain settlement succeeded.
3. **“(offline demo)” label** — Execute button used `liveAutonomousSession = live && armed`; after one-shot disable, `armed` became false so label fell back to offline demo. Fixed: live session path keeps live wording; spent sessions show “Session one-shot spent — create a new session” and disable the button.

### Fixes (local commit; mocked tests)

- Allowlist public hex fields including `transaction` (`mvp-action-secret-scan.ts`); still refuse `privateKey` / unlabeled secrets.
- Wire real Base Sepolia USDC Transfer verifier as default live hire settlement check (`mvp-live-settlement-verify.ts`).
- TaskConsole live/spent Execute labeling.
- Offline tests: secret scan + settlement verify + existing live-hire suite (**96** autonomous-area tests green).

### Screenshots

- `04-paid-gate-open-armed.png` — gate OPEN pre-Execute  
- `05-post-hire-completed-disarmed.png` — Completed + settled activity; gate closed  
- `06-create-new-session-wizard.png` — spent session → Create new session wizard (0.001 / 60 min); no create

Store mirror: `/cursor/stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/media/live-hire/`

---

## 10. Next-session prep (seller result UI) — READY FOR NEW GO

Date: 2026-12-10 ~17:23 Asia/Shanghai  
**Preparation only — not a GO. `AGENTHIRE_MVP_PAID_X402` remains unset.**

### Verdict: **READY TO REQUEST NEW COMBINED GO**

| Check | Status |
| --- | --- |
| Seller JSON-RPC result extract + persist to activity before response | Fixed + tested |
| Result card shows hex + decoded (`eth_blockNumber`) + Basescan + Completed | Fixed |
| Nested `settle.transaction` stripped from public hire response | Tested vs secret scan |
| Create new session CTA on spent session → wizard budget **0.001** / **60 min** | Verified (shot 06); **no create performed** |
| Archive spent product on explicit replace | `product/archive/eip3009-session-product-<id>.json` |
| Funding ceiling 1000 atomic | Unchanged |
| PAID_X402 / gate | **unset / closed** |
| :3080 restart this prep | **Not required** |
| :3060 | Untouched |

### Session TTL

- **60 minutes** after Activate (`DEMO_SESSION_ACTIVATION_TTL_SEC = 3600`).
- Financial ceiling still **1000 atomic / 0.001 USDC**.
- Longer TTL is product timing only — does not raise spend limits.

### PO wallet (read-only; last session owner)

| Address | USDC | ETH |
| --- | --- | --- |
| `0xd388aB098ed3E84c0D808776440B48F685198498` | **10.984** (≥ 0.001) | **~0.0226** (gas OK) |

Header wallet chip shows ETH/USDC when MetaMask is connected on Base Sepolia.

---

## 11. Combined GO execution — SETTLED (2026-12-10 Asia/Shanghai)

### Verdict: **SUCCESS — one-shot spent; no further spend authorized**

| Field | Value |
| --- | --- |
| Session id | `mvp_mxhcpfbv_290p3w` |
| Session address | `0x86324BdA877213c5bc540BC6D2D1159f47a660De` |
| Fund tx | `0xd6599c1bb067b5b8ae08bea6868140be6aed4e509a06e1830f053fa092071b35` |
| Hire / settlement tx | `0x3ca0888fa905411930e03365cf7b37adbe7b79488c3d8a8b20decfc27946e927` |
| Basescan | https://sepolia.basescan.org/tx/0x3ca0888fa905411930e03365cf7b37adbe7b79488c3d8a8b20decfc27946e927 |
| Transfer | official USDC · from session → payTo `0xF463…` · **1000 atomic** · receipt success |
| Session balance after | **0** |
| Seller result | `eth_blockNumber → 0x42e380e (70137870)` (persisted in activity + product) |
| Ledger | `completed`, attempt `attempt_1796894848_21ad4693` |
| Product | `completed` / signer disabled / key deleted |
| Extra transfers / attempts | **None** |
| PAID_X402 | **Disarmed** after verify; gate closed |
| Disarm restart | before `2026-12-10 17:28:30 CST` → after `17:28:36 CST` |
| :3060 | Intact |

Screenshots: `07-new-session-gate-open.png`, `08-second-hire-completed-disarmed.png`

### Remaining gaps (no further spend)

1. **Stranded USDC** on `0x01AB…` (**0.001**) — key wiped by earlier Disable; no sweep UI / GO.  
2. Prior spent session `0x7285…` balance **0** (already spent).  
3. **JSON chip defect** (known UX) — not blocking settlement; activity now also surfaces `sellerResultLabel` when present.  
4. Any further live hire needs a **new explicit GO** + new session.
