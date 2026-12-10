#!/usr/bin/env bash
# AgentHire Final MVP — Phase B controlled runtime PREPARATION
#
# Prepares an isolated state directory + env file for a future human-operated
# live funding acceptance. Does NOT:
#   - create a session
#   - generate a funded production EOA for public use
#   - transfer USDC
#   - start a server that already has a session
#   - touch the PO offline app on :3060
#
# Usage:
#   ./src/scripts/phase-b-prepare-live-funding-runtime.sh
#   # Optional: PHASE_B_PORT=3080 PHASE_B_STATE_DIR=... ./src/scripts/...
#
# After separate PO Phase B GO, operator may launch:
#   set -a; source "$ENV_FILE"; set +a
#   pnpm exec next dev -H 127.0.0.1 -p "$PHASE_B_PORT"
# Then follow the human browser procedure (no Terminal for the PO).

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PHASE_B_PORT="${PHASE_B_PORT:-3080}"
DEFAULT_STATE="${HOME}/Library/Application Support/agenthire/phase-b-live-funding"
PHASE_B_STATE_DIR="${PHASE_B_STATE_DIR:-$DEFAULT_STATE}"
EVIDENCE_DIR="${ROOT}/docs/day15/evidence/d153mvp-phase-b"
mkdir -p "$EVIDENCE_DIR"

if [[ "$PHASE_B_PORT" == "3060" ]]; then
  echo "REFUSING: Phase B runtime must not use PO offline port 3060" >&2
  exit 1
fi

case "$PHASE_B_STATE_DIR" in
  "$ROOT"|"$ROOT"/*)
    echo "REFUSING: AGENTHIRE_EIP3009_STATE_DIR must be outside the repo" >&2
    exit 1
    ;;
esac

mkdir -p "$PHASE_B_STATE_DIR"
chmod 700 "$PHASE_B_STATE_DIR"
mkdir -p "$PHASE_B_STATE_DIR/keys" "$PHASE_B_STATE_DIR/product" "$PHASE_B_STATE_DIR/ledgers"
chmod 700 "$PHASE_B_STATE_DIR/keys" "$PHASE_B_STATE_DIR/product" "$PHASE_B_STATE_DIR/ledgers"

ENV_FILE="$PHASE_B_STATE_DIR/runtime.env"
PREPARED_AT="$(TZ=Asia/Shanghai date '+%Y-%m-%d %H:%M:%S %Z')"
cat > "$ENV_FILE" <<EOF
# AgentHire Phase B live funding runtime (PREPARED — not authorized to fund)
# Generated: ${PREPARED_AT}
# Do not source this into the PO offline :3060 process.

AGENTHIRE_MVP_REAL_SESSION_OPS=YES
AGENTHIRE_EIP3009_STATE_DIR=${PHASE_B_STATE_DIR}
AGENTHIRE_LLM_MODE=deterministic
NEXT_TELEMETRY_DISABLED=1
PHASE_B_PORT=${PHASE_B_PORT}
PHASE_B_CHAIN_ID=84532
PHASE_B_USDC=0x036CbD53842c5426634e7929541eC2318f3dCF7e
PHASE_B_MAX_FUND_USDC=0.001
PHASE_B_MAX_FUND_ATOMIC=1000
PHASE_B_AUTO_RETRY=0
PHASE_B_AUTO_REFILL=0
PHASE_B_STATUS=PREPARED_AWAITING_PO_GO
EOF
chmod 600 "$ENV_FILE"

PRODUCT_JSON="$PHASE_B_STATE_DIR/product/eip3009-session-product.json"
if [[ -f "$PRODUCT_JSON" ]]; then
  echo "REFUSING: unexpected existing product session at $PRODUCT_JSON" >&2
  exit 1
fi

PREP_JSON="$EVIDENCE_DIR/runtime-prepared.json"
PHASE_B_PREP_AT="$PREPARED_AT" \
PHASE_B_PREP_PORT="$PHASE_B_PORT" \
PHASE_B_PREP_STATE="$PHASE_B_STATE_DIR" \
PHASE_B_PREP_ENV="$ENV_FILE" \
PHASE_B_PREP_ROOT="$ROOT" \
PHASE_B_PREP_OUT="$PREP_JSON" \
node --input-type=module <<'NODE'
import { writeFileSync } from "node:fs";
const env = process.env;
const payload = {
  version: "d153mvp-phase-b-runtime-prep@1",
  preparedAtAsiaShanghai: env.PHASE_B_PREP_AT,
  status: "PREPARED_AWAITING_PO_GO",
  launched: false,
  sessionCreated: false,
  funded: false,
  port: Number(env.PHASE_B_PREP_PORT),
  stateDir: env.PHASE_B_PREP_STATE,
  envFile: env.PHASE_B_PREP_ENV,
  realOps: "YES",
  chainId: 84532,
  usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  maxFundAtomic: "1000",
  poOfflinePort3060Untouched: true,
  launchCommandAfterGo: `set -a; source "${env.PHASE_B_PREP_ENV}"; set +a; cd "${env.PHASE_B_PREP_ROOT}"; pnpm exec next dev -H 127.0.0.1 -p ${env.PHASE_B_PREP_PORT}`,
};
writeFileSync(env.PHASE_B_PREP_OUT, `${JSON.stringify(payload, null, 2)}\n`);
NODE

echo "Phase B runtime PREPARED (no session, no launch, no funding)."
echo "  stateDir: $PHASE_B_STATE_DIR"
echo "  envFile:  $ENV_FILE"
echo "  port:     $PHASE_B_PORT (do not use 3060)"
echo "  evidence: $PREP_JSON"
echo "Await separate PO Phase B GO before launching or funding."
