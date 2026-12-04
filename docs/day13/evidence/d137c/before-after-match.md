# D13.7-C before → after pairing

| PO before (defect) | After (D13.7-C) | Defect addressed |
|---|---|---|
| `before/01-stale-hire-proposal.png` — Hire proposal still after success | `after-01-no-stale-proposal.png` (+ `-crop.png`) | Proposal card unmounted; completed card + Start Another Hire |
| `before/02-completed-plus-expired-review.png` — Hire completed + Payment review + Expired quote + disabled Authorize + offline demo | `after-02-completed-no-expiry-warning.png` (+ `-crop.png`) | Payment review left; no expiry warning; completed card only |

Support: `browser-validate.json` hire1 after → `hasProposal=false`, `hasPaymentReview=false`, `hasQuoteExpiredWarning=false`, `hasCompletedCard=true`, `hasStartAnotherHire=true`.

**ok: true**
