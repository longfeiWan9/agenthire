# MVP1 Next.js offline server

**Working URL:** http://127.0.0.1:3060  
**Routes:** `/spending-policies` (200), `/hire` (200). There is no `/assistant` route (404) — use `/hire?assistant=deterministic`.

## Why it broke

`next build` during Day 1 left a stale `.next` cache while an old `next dev -p 3060` was still running, so the Mac got **HTTP 500** (`Cannot find module './865.js'` / missing vendor chunks). The process was listening, but pages failed.

## Restart (persistent, offline-safe)

```bash
cd /Users/longfeiwang/Desktop/agentHire
# free port
lsof -tiTCP:3060 -sTCP:LISTEN | xargs kill 2>/dev/null
pkill -f "next dev -p 3060" 2>/dev/null
sleep 1
rm -rf .next
mkdir -p "$HOME/Library/Application Support/AgentHire/eip3009-sessions-mvp1" \
  /tmp/agenthire-mvp1-logs
nohup env \
  AGENTHIRE_EIP3009_STATE_DIR="$HOME/Library/Application Support/AgentHire/eip3009-sessions-mvp1" \
  AGENTHIRE_MVP_REAL_SESSION_OPS= \
  BROWSER=none \
  ./node_modules/.bin/next dev -p 3060 -H 127.0.0.1 \
  >/tmp/agenthire-mvp1-logs/next-3060.log 2>&1 &
echo $! >/tmp/agenthire-mvp1-logs/next-3060.pid
# wait then check
sleep 3
curl -sS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3060/spending-policies
```

Env: real session ops **off**; mock funding / fixture hire are the Day-1 product defaults (no public funding/signing/payment).
