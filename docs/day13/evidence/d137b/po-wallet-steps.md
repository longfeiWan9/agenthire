# D13.7-B — PO wallet steps (one-shot)

App rebuilt and restarted on `http://127.0.0.1:3017` with new experiment
`d137b-agent402-mainnet-json-validation` (does **not** reuse exhausted D13.5-B).

## Exact URL (hard refresh)

```
http://127.0.0.1:3017/hire?agent=eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639&service=json-validate
```

Hard refresh: **Cmd+Shift+R** (must clear the old “D13.5-B permission is exhausted” client bundle).

## Clicks (one-shot — no retries)

1. Confirm page shows Agent402 #94639 / JSON validation / Base Mainnet (not Sepolia / not `0x2222…`).
2. **Connect** wallet on **Base Mainnet (8453)**. Prefer prior payer `0xd388…8498`.
3. On connect, product UI binds payer and loads **exactly one** fresh quote (~0.001 USDC). Compact payment review should show live fee/recipient (not the exhausted callout).
4. Within **~4 minutes**, click **Confirm** on the exact presented terms.
5. Click **Authorize** and **personally approve** the wallet typed-data prompt. Coding agent will not approve it.
6. Wait for service result (`valid=true`) + independent settlement verification.

## Limits

- Fresh unsigned quotes: max **1**
- Wallet Authorize / signatures: max **1**
- Paid POSTs: max **1**
- Retries: **0**

If anything fails after the quote is consumed, stop — do not retry without new PO authorization.
