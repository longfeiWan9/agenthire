#!/usr/bin/env bash
# AgentHire D18.5-B3 — Owner-controlled PO self-service startup
#
# Working directory: repository root.
# Do NOT paste API keys or private keys into chat.
# Coding agents must not smoke-test this process (no hire/AI/payment exercise).

set -euo pipefail
cd "$(dirname "$0")/.."

# --- Non-secret capability switches (Category B) ---
export AGENTHIRE_MANUAL_PAYMENT_POLICY=self-service
export AGENTHIRE_MVP_PAID_X402=YES
export AGENTHIRE_MVP_REAL_SESSION_OPS=YES
export AGENTHIRE_LLM_MODE=openai
export AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI=YES

# Bounded PO AI allowance (do not raise above authorized envelope)
export AGENTHIRE_D152D_SMOKE_RUN_ID=d185b3-po-acceptance
export AGENTHIRE_D152D_SMOKE_LEDGER_PATH="$(pwd)/docs/day18/evidence/d185b3/durable/ai-smoke-ledger.json"
export AGENTHIRE_D152D_SMOKE_MAX_MODEL_REQUESTS=60
export AGENTHIRE_D152D_SMOKE_MAX_USER_TURNS=40
export AGENTHIRE_D152D_SMOKE_MAX_CONVERSATIONS=15
export AGENTHIRE_D152D_SMOKE_AGGREGATE_CEILING_USD=1.00
export AGENTHIRE_D152D_SMOKE_MAX_SESSION_MINUTES=120
# Per-request max_output_tokens remains product default 1500 (bounds.ts) — not raised.

# --- Owner-managed secret ---
# Prefer Next.js loading OPENAI_API_KEY from .env.local (never print/export into argv).
# If already exported in this owner shell, keep it; do not echo the value.
if [[ -z "${OPENAI_API_KEY:-}" ]]; then
  # Use awk (not grep) — some shells wrap grep with unsupported --color flags.
  # Checks key NAME presence only; never prints values.
  if [[ -f .env.local ]] && awk -F= '
    $1=="OPENAI_API_KEY" && length($0)>length($1)+1 { found=1; exit }
    END { exit found ? 0 : 1 }
  ' .env.local; then
    echo "OPENAI_API_KEY present in .env.local — Next.js will load it (value not exported here)."
  else
    echo "OPENAI_API_KEY is unset and .env.local has no OPENAI_API_KEY entry."
    echo "Aborting so we never start a financially-enabled app without AI config clarity."
    exit 1
  fi
else
  echo "OPENAI_API_KEY already set in this shell (value not printed)."
fi

# Clear engineering-only overrides that must not ride along
unset AGENTHIRE_EIP3009_STATE_DIR || true

export NEXT_DIST_DIR=.next-prod
mkdir -p "$(dirname "$AGENTHIRE_D152D_SMOKE_LEDGER_PATH")"

echo "Starting AgentHire PO self-service runtime on http://127.0.0.1:3080"
echo "Capabilities: manual self-service, autonomous session ops, real AI (bounded)"
echo "Coding agents: do not automate or exercise this process."

exec npx next start -H 127.0.0.1 -p 3080
