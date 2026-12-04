# D13.7-B — PO wallet steps (corrected)

App on `http://127.0.0.1:3017` (PID serving agentHire @ build with experiment
`d137b-agent402-mainnet-json-validation`). Stale `:3000` next-dev was killed.

## Exact URL

```
http://127.0.0.1:3017/hire?agent=eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639&service=json-validate&v=d137b-ready
```

Hard refresh (**Cmd+Shift+R**). You must reach **Payment review** (not only the AI chat).

## Clicks to Payment review (Alice / age 30)

1. Open the URL above.
2. In the assistant, submit: `Validate this JSON against my schema.`
3. When asked for data, send: `{"name":"Alice","age":30}`
4. When asked for schema, send:
   `{"type":"object","required":["name","age"],"properties":{"name":{"type":"string"},"age":{"type":"number"}}}`
5. **Hire proposal + Payment review** appear.
6. Confirm callout says **“D13.7-B one-shot READY …”** (NOT “D13.5-B permission is exhausted”).

## Live one-shot (burns the only quote)

7. **Connect Wallet** in the header (or the Connect Wallet button on the payment card) on **Base Mainnet 8453**. Prefer `0xd388…8498`.
8. App binds payer and loads **one** fresh quote (~0.001 USDC). Compact review updates to live fee/recipient.
9. Within ~4 minutes: **Confirm Hire**.
10. **Authorize payment** and personally approve the wallet typed-data prompt.
11. Wait for `valid=true` + settlement.

Limits: 1 quote / 1 Authorize / 1 paid POST / retries 0. No push/merge.
