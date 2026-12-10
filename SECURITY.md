# AgentHire — Security & Payment Authorization Model

## Defaults

| Control | Default |
| --- | --- |
| Live paid x402 (`AGENTHIRE_MVP_PAID_X402`) | **Closed** (must equal `YES` to open) |
| Real session keygen / funding ops (`AGENTHIRE_MVP_REAL_SESSION_OPS`) | **Closed** |
| ERC-7710 product path | Developer-only (`?dev=1`); not the MVP autonomous flow |
| Option B / delegated spending in default UI | Inactive / not the closed-gate demo path |

## Authorization layers

1. **Human wallet consent** for manual EIP-3009 transfers / typed data.
2. **Human funding** of autonomous session EOAs (exact budget).
3. **Software session ledger** — one-shot consume, disable, expiry, amount ceiling.
4. **Operator env gate** for the live paid POST itself.
5. **Server-action secret scan** — refuses private-key-like fields in UI responses; public settlement tx hashes are allowlisted.

## Confirmed in MVP demo scope

- Manual EIP-3009 hiring on Base Mainnet (historical Agent402 path).
- Browser-driven autonomous EIP-3009 on Base Sepolia with human-controlled funding.
- Software-enforced one-shot / budget checks for the session path.
- Receipt + seller result display without requiring a new payment.
- Residual-balance warning when disabling a funded unused live session (no sweep).

## Not implemented / not proven

- Contract-enforced aggregate ceilings on the EIP-3009 session EOA balance.
- Verified ERC-8004 linkage for the QuickNode demo service.
- Production key custody / multi-user tenancy.
- Autonomous Base Mainnet via the session workflow.
- Wallet recovery / session-fund withdrawal UI.

## Secrets hygiene

- Never commit `.env`, `.env.local`, private keys, or service tokens.
- Runtime session state lives outside the repo (`AGENTHIRE_EIP3009_STATE_DIR`).
- `docs/` is gitignored for local reports/evidence; do not force-add daily reports to GitHub.
- If a real secret is found in tracked history, **stop** — do not rewrite shared history without an explicit incident process.
