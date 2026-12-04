# D13.7-B UX debt — next hire product fix

Recorded 2026-12-04 after PO-confirmed successful Mainnet hire.

## Problems observed

1. **Too many agent / manual steps** to reach Payment review for a Discover-selected Agent402 JSON-validation hire (chat: task → Alice/30 data → schema) even though the live path already has a known demo body.
2. **Reconnect wallet required to load fresh quote is bad UX.** Header Connect alone was not enough in the PO journey; a reconnect / re-bind path was still needed before the one fresh quote appeared.

## Recommended product fix (next authorized hire)

- When Payment review mounts for an authorized Agent402 one-shot experiment **and** the header wallet session is already connected on Base Mainnet (8453), **auto-bind that payer and load the one fresh quote without requiring reconnect**.
- Do not burn the unsigned challenge on cold page load without hire intent; trigger only once Payment review is active for the authorized draft.
- Reduce Discover → hire friction for Agent402 JSON-validation (pre-fill or one-click Alice/30 + schema when the service is already selected).

## Non-goals

- Do not reopen exhausted D13.7-B / D13.5-B permissions.
- Do not auto-Authorize or auto-sign.
- Keep max 1 unsigned / 1 sign / 1 paid / retries 0 for each new experiment.
