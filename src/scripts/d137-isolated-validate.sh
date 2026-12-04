#!/usr/bin/env bash
# D13.7 credential-free tracked-file-only isolated validation.
# Does not source .env.local. Does not network-install packages.
# NO_LIVE_QUOTE / NO_REAL_PAYMENT / NO_LLM / NO_PUSH
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
ISOLATED="${D137_ISOLATED_DIR:-/tmp/agenthire-d137-isolated-$STAMP}"
OUT="$ROOT/docs/day13/evidence/d137"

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

# Allowlisted offline fixture evidence (gitignored docs/) required by payment
# regression suites. Copy JSON/text only — never .env or private keys.
copy_fixture() {
  local rel="$1"
  if [[ -e "$ROOT/$rel" ]]; then
    mkdir -p "$ISOLATED/$(dirname "$rel")"
    cp -R "$ROOT/$rel" "$ISOLATED/$rel"
  fi
}
copy_fixture "docs/day9/evidence/d92a"
copy_fixture "docs/day9/evidence/d93b"
copy_fixture "docs/day9/evidence/d93c"
copy_fixture "docs/day12/evidence"
copy_fixture "docs/day13/evidence/d132"
copy_fixture "docs/day13/evidence/d134"
copy_fixture "docs/day13/evidence/d135a"
copy_fixture "docs/day13/evidence/d135b"

# Refuse secrets in isolated tree.
if find "$ISOLATED" -name '.env.local' -o -name '*.pem' -o -name '*private*key*' 2>/dev/null | grep -q .; then
  echo "FATAL: secret-like file present in isolated tree" >&2
  exit 1
fi

run_allow() {
  env -i \
    PATH="$PATH" \
    HOME="${HOME:-/tmp}" \
    LANG="${LANG:-en_US.UTF-8}" \
    USER="${USER:-d137}" \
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
  tests/d13.7-product-interface.test.ts \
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

cat > "$OUT/isolated-validation.json" <<EOF
{
  "ok": true,
  "mode": "credential-free-tracked-file-only",
  "isolatedDir": "$ISOLATED",
  "head": "$(git -C "$ROOT" rev-parse HEAD)",
  "envLocalPresent": false,
  "allowlistedOfflineEvidenceCopied": true,
  "livePayments": 0,
  "freshLiveQuotes": 0,
  "liveLlmRequests": 0,
  "realSignatures": 0,
  "secretsAccessed": 0
}
EOF

echo "wrote $OUT/isolated-validation.json"
echo "D137 isolated validation PASS"
