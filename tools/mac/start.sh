#!/bin/bash
# Living Toronto on a Mac, online through a free Cloudflare quick tunnel.
#   bash tools/mac/start.sh          set up (first run) and start
#   bash tools/mac/start.sh stop     stop the server and the tunnel
#   bash tools/mac/start.sh update   pull the latest code and city, restart the server, keep the tunnel (same public link)
# The public link changes each time the tunnel restarts. Keep the Mac awake while it should be online.
set -e
cd "$(dirname "$0")/../.."
LOG=data/mac; mkdir -p "$LOG"
if [ "$1" = "stop" ]; then pkill -f "server/src/main.ts" || true; pkill -f "cloudflared tunnel .*--url" || true; echo "stopped"; exit 0; fi

command -v brew >/dev/null || { echo "Homebrew is needed: https://brew.sh (then run this again)"; exit 1; }
command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || brew install node
command -v cloudflared >/dev/null || brew install cloudflared

[ -d node_modules ] || npm ci --no-audit --no-fund
sh tools/get-city.sh
npm run build

[ "$1" = "update" ] && git pull -q origin main
pkill -f "server/src/main.ts" || true; [ "$1" = "update" ] && pgrep -f "cloudflared tunnel .*--url" >/dev/null && KEEP=1 || { pkill -f "cloudflared tunnel .*--url" || true; }
NODE_ENV=production nohup npx tsx server/src/main.ts > "$LOG/server.log" 2>&1 &
for i in $(seq 1 30); do curl -sf http://localhost:8787/api/health >/dev/null && break; sleep 1; done
curl -sf http://localhost:8787/api/health >/dev/null || { echo "server did not start; see $LOG/server.log"; tail -20 "$LOG/server.log"; exit 1; }

[ -n "$KEEP" ] && { echo "Server updated; tunnel kept: $(grep -ao 'https://[a-z0-9-]*\.trycloudflare\.com' "$LOG/tunnel.log" | head -1)"; exit 0; }
nohup cloudflared tunnel --no-autoupdate --url http://localhost:8787 > "$LOG/tunnel.log" 2>&1 &
for i in $(seq 1 40); do URL=$(grep -ao 'https://[a-z0-9-]*\.trycloudflare\.com' "$LOG/tunnel.log" | head -1); [ -n "$URL" ] && break; sleep 1; done
echo
echo "Local:  http://localhost:8787"
echo "Public: ${URL:-not ready yet, see $LOG/tunnel.log}"
echo "Stop:   bash tools/mac/start.sh stop"
