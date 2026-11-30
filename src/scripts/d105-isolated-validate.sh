#!/usr/bin/env bash
# D10.5 isolated tracked-source validation (offline / credential-free).
# Does not source .env.local. Does not network-install packages.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
ISOLATED="${D105_ISOLATED_DIR:-/tmp/agenthire-d105-isolated-$STAMP}"
PORT="${D105_PORT:-3010}"
CDP_PORT="${D105_CDP_PORT:-9222}"
BASE="http://127.0.0.1:${PORT}"

echo "ROOT=$ROOT"
echo "ISOLATED=$ISOLATED"
echo "HEAD=$(git -C "$ROOT" rev-parse HEAD)"

rm -rf "$ISOLATED"
mkdir -p "$ISOLATED"
# Tracked export only (no .env.local, no gitignored docs/marketplace evidence).
git -C "$ROOT" archive --format=tar HEAD | tar -C "$ISOLATED" -xf -

# Reuse local deps without network downloads.
if [[ -d "$ROOT/node_modules" ]]; then
  ln -s "$ROOT/node_modules" "$ISOLATED/node_modules"
else
  echo "FATAL: node_modules missing at $ROOT — cannot reuse offline" >&2
  exit 1
fi

# Preserve untracked handoff for reference copy only (not required for build).
if [[ -f "$ROOT/MVP_HANDOFF.md" ]]; then
  cp "$ROOT/MVP_HANDOFF.md" "$ISOLATED/MVP_HANDOFF.md"
fi

# Ensure credential-free: refuse if .env.local leaked into archive.
if [[ -f "$ISOLATED/.env.local" ]]; then
  echo "FATAL: .env.local present in isolated tree" >&2
  exit 1
fi

# Allowlisted env only (macOS env has no -u). OpenAI/wallet/auth vars omitted.
run_allow() {
  env -i \
    PATH="$PATH" \
    HOME="${HOME:-/tmp}" \
    LANG="${LANG:-en_US.UTF-8}" \
    USER="${USER:-d105}" \
    TMPDIR="${TMPDIR:-/tmp}" \
    NODE_ENV=production \
    AGENTHIRE_LLM_MODE=deterministic \
    NEXT_TELEMETRY_DISABLED=1 \
    D105_BASE_URL="$BASE" \
    D105_CDP_PORT="$CDP_PORT" \
    "$@"
}

cd "$ISOLATED"

echo "== typecheck =="
run_allow ./node_modules/.bin/tsc --noEmit -p tsconfig.domain.json
run_allow ./node_modules/.bin/tsc --noEmit -p tsconfig.json

echo "== focused d10.5 + d10.4 tests =="
run_allow ./node_modules/.bin/vitest run tests/d10.5-integrated-validation.test.ts tests/d10.4-frontend-integration.test.ts

echo "== demos (tracked fixtures) =="
run_allow ./node_modules/.bin/tsx src/scripts/inspect-day9-catalog.ts >/tmp/d105-inspect-day9.txt
run_allow ./node_modules/.bin/tsx src/scripts/demo-unified-hire-workflow.ts >/tmp/d105-unified.txt
run_allow ./node_modules/.bin/tsx src/scripts/demo-llm-coordinator.ts >/tmp/d105-llm.txt

echo "== production build =="
run_allow ./node_modules/.bin/next build

echo "== start next (credential-free) =="
run_allow ./node_modules/.bin/next start -p "$PORT" >/tmp/d105-next.log 2>&1 &
NEXT_PID=$!
cleanup() {
  kill "$NEXT_PID" 2>/dev/null || true
  wait "$NEXT_PID" 2>/dev/null || true
}
trap cleanup EXIT

for i in $(seq 1 60); do
  if curl -sf "$BASE" >/dev/null; then
    break
  fi
  sleep 0.5
done
curl -sf "$BASE" >/dev/null

mkdir -p docs/day10/evidence/d105
echo "== browser journeys (CDP) =="
run_allow ./node_modules/.bin/tsx src/scripts/d105-browser-journeys.ts | tee docs/day10/evidence/d105/browser-journeys.stdout.json

echo "== write evidence =="
run_allow ./node_modules/.bin/tsx src/scripts/write-d105-evidence.ts

# Copy evidence back to worktree docs (gitignored local) and keep isolated path printed.
mkdir -p "$ROOT/docs/day10/evidence/d105"
cp -R docs/day10/evidence/d105/. "$ROOT/docs/day10/evidence/d105/"

# HTTP smoke capture
curl -sf "$BASE" > "$ROOT/docs/day10/evidence/d105/home-render.html"
curl -sf "$BASE/demo" > "$ROOT/docs/day10/evidence/d105/demo-render.html"
curl -sf "$BASE/agents" > "$ROOT/docs/day10/evidence/d105/agents-render.html" || true

echo "ISOLATED_OK=$ISOLATED"
echo "EVIDENCE=$ROOT/docs/day10/evidence/d105"
