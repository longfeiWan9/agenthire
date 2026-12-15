#!/usr/bin/env bash
# AgentHire D18.5-B3 — Owner-controlled PO self-service startup
#
# Run this yourself in a terminal Cursor does not control.
# Do NOT paste API keys or private keys into chat.
# Coding agents must not use this process for smoke tests.
#
# Working directory: repository root (/Users/longfeiwang/Desktop/agentHire)

set -euo pipefail
cd "$(dirname "$0")/.."

# --- Non-secret capability switches (Category B) ---
export AGENTHIRE_MANUAL_PAYMENT_POLICY=self-service
export AGENTHIRE_MVP_PAID_X402=YES
export AGENTHIRE_MVP_REAL_SESSION_OPS=YES
export AGENTHIRE_LLM_MODE=openai
export AGENTHIRE_D152_AUTHORIZE_LIVE_OPENAI=YES
# Optional model override (default is product DEFAULT_AGENTHIRE_OPENAI_MODEL):
# export AGENTHIRE_OPENAI_MODEL=gpt-5.4-mini

# --- Owner-managed secret (never print) ---
# Prefer exporting OPENAI_API_KEY in this shell from your password manager, e.g.:
#   export OPENAI_API_KEY="$(op read 'op://…')"
# or rely on an already-exported key in this owner terminal only.
# Do not paste the key into Cursor. Do not commit .env files with live values
# into chat. If .env.local already holds the key for Next.js, ensure this
# process is owner-only and coding agents do not attach to it.

if [[ -z "${OPENAI_API_KEY:-}" ]]; then
  echo "OPENAI_API_KEY is unset in this shell."
  echo "Export it here (owner terminal) before continuing, or ensure Next.js"
  echo "loads it from your private .env.local without sharing that file in chat."
  echo "Aborting so we never start a financially-enabled app without AI config clarity."
  exit 1
fi

# Clear engineering-only overrides that must not ride along
unset AGENTHIRE_EIP3009_STATE_DIR || true

export NEXT_DIST_DIR=.next-prod
export OPENAI_API_KEY  # keep in this process only

echo "Starting AgentHire PO self-service runtime on http://127.0.0.1:3080"
echo "Capabilities: manual self-service, autonomous session ops, real AI (owner key)"
echo "Coding agents: do not automate this process."

exec npx next start -H 127.0.0.1 -p 3080
