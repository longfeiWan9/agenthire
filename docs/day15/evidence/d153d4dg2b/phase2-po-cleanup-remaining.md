# PO cleanup remaining (after SUCCESS)

1. If the arming terminal is still open: `Ctrl-C` to stop the signer process.
2. Remove the key file (do not paste contents anywhere):

```bash
KEY="$HOME/Library/Application Support/AgentHire/eip3009-sessions/keys/session-0x455534cddc1d9197d89847114255e0680efaf4f8.key"
# Prefer shred if available:
shred -u "$KEY" 2>/dev/null || rm -f "$KEY"
```

3. Remove the service token file:

```bash
rm -f "$HOME/Library/Application Support/AgentHire/eip3009-sessions/service-token"
```

4. Optional: remove `signer-instance.lock` if left behind after process exit.
5. Do **not** reuse this session address. Residual USDC is already **0** — no sweep required.
