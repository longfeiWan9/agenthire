# Autonomous Payments Next.js server (:3060)

**URL:** http://127.0.0.1:3060/spending-policies

## Why Server Action IDs go stale

`next build` (or a production compile) writing into the same `.next` folder that `next dev` uses invalidates Server Action hashes. The browser keeps old client bundles and posts action IDs the live server no longer knows → `Server Action "…" was not found on the server.`

## Prevention

- `next dev` uses `.next`
- `pnpm build` / `pnpm start` set `NEXT_DIST_DIR=.next-prod` (see `package.json` + `next.config.ts`)
- Never run `next build` against the live :3060 `.next` while the app is open

## Clean restart

```bash
lsof -tiTCP:3060 -sTCP:LISTEN | xargs kill 2>/dev/null
rm -rf .next
nohup env AGENTHIRE_EIP3009_STATE_DIR="$HOME/Library/Application Support/AgentHire/eip3009-sessions-mvp1" \
  AGENTHIRE_MVP_REAL_SESSION_OPS= BROWSER=none \
  ./node_modules/.bin/next dev -p 3060 -H 127.0.0.1 \
  >/tmp/agenthire-mvp1-logs/next-3060.log 2>&1 &
```
