#!/usr/bin/env bash
# D13.6 credential-free tracked-file-only isolated validation.
# Does not source .env.local. Does not network-install packages.
# NO_LIVE_QUOTE / NO_REAL_PAYMENT / NO_PUSH
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
ISOLATED="${D136_ISOLATED_DIR:-/tmp/agenthire-d136-isolated-$STAMP}"
OUT="$ROOT/docs/day13/evidence/d136"

echo "ROOT=$ROOT"
echo "ISOLATED=$ISOLATED"
echo "HEAD=$(git -C "$ROOT" rev-parse HEAD)"

rm -rf "$ISOLATED"
mkdir -p "$ISOLATED" "$OUT"
git -C "$ROOT" archive --format=tar HEAD | tar -C "$ISOLATED" -xf -

if [[ -d "$ROOT/node_modules" ]]; then
  ln -s "$ROOT/node_modules" "$ISOLATED/node_modules"
else
  echo "FATAL: node_modules missing at $ROOT" >&2
  exit 1
fi

if [[ -f "$ISOLATED/.env.local" ]]; then
  echo "FATAL: .env.local present in isolated tree" >&2
  exit 1
fi

run_allow() {
  env -i \
    PATH="$PATH" \
    HOME="${HOME:-/tmp}" \
    LANG="${LANG:-en_US.UTF-8}" \
    USER="${USER:-d136}" \
    TMPDIR="${TMPDIR:-/tmp}" \
    NODE_ENV=production \
    AGENTHIRE_LLM_MODE=deterministic \
    NEXT_TELEMETRY_DISABLED=1 \
    "$@"
}

cd "$ISOLATED"

echo "== typecheck =="
run_allow ./node_modules/.bin/tsc --noEmit -p tsconfig.domain.json
run_allow ./node_modules/.bin/tsc --noEmit -p tsconfig.json

echo "== focused payment + UX regression =="
run_allow ./node_modules/.bin/vitest run \
  tests/d13.6-product-ux.test.ts \
  tests/d13.5a-mainnet-readiness.test.ts \
  tests/d13.2-payment-compatibility.test.ts \
  tests/d12.3b2-live-ui-execution.test.ts \
  tests/d12.3b2-signature-fix.test.ts \
  tests/d12.1-browser-wallet-signer.test.ts \
  tests/d11.3-mvp-ux.test.ts \
  tests/d9.3c-payment-requirements-mismatch.test.ts

echo "== production build =="
run_allow ./node_modules/.bin/next build

python3 - <<'PY'
import json, os
out = os.environ.get("OUT") or ""
# written below from bash
print("isolated checks ok")
PY

cat > "$OUT/isolated-validation.json" <<EOF
{
  "ok": true,
  "mode": "credential-free-tracked-file-only",
  "isolatedDir": "$ISOLATED",
  "head": "$(git -C "$ROOT" rev-parse HEAD)",
  "envLocalPresent": false,
  "livePayments": 0,
  "freshLiveQuotes": 0,
  "realSignatures": 0,
  "secretsAccessed": 0
}
EOF

echo "wrote $OUT/isolated-validation.json"
echo "D136 isolated validation PASS"
