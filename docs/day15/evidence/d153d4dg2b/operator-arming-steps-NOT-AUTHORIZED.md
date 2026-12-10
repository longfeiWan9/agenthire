# Operator arming steps (NOT AUTHORIZED until separate written GO)

Run in your **own terminal** outside Cursor. Do not paste private keys into chat.

1. `unset HISTFILE`
2. `cd /Users/longfeiwang/Desktop/agentHire`
3. `export AGENTHIRE_EIP3009_STATE_DIR="$HOME/Library/Application Support/AgentHire/eip3009-sessions"`
4. Confirm keyfile mode 0600 and derived address:

```bash
node src/scripts/d153d4dg1-human-session-eoa-setup.mjs \
  --print-address-from-keyfile "$KEY" \
  --expect-address 0x455534cddc1d9197D89847114255e0680eFAF4f8
```

5. Start **one** constrained EIP-3009 signer process with service-token auth + key injection (human-owned process).
6. Acquire `signer-instance.lock`; refuse a second instance.
7. After signer is live, mark product `armed` / set `activatedAtUnix` (starts **30-minute** expiry). Still **no** x402 payment.
8. Wait for separate **payment** authorization before any `PAYMENT-SIGNATURE` / settle.

Cleanup after attempt or uncertainty: disable signer, shred key, sweep residual USDC.
