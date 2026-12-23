#!/usr/bin/env bash
# Add one more arm to a running bench -- on this Mac, or on another Mac on the
# same network. It takes the next free place on the bench; arms already there
# do not move. Up to 4 arms. Ctrl+C takes it away again.
#
#   ./tools/add-arm.sh                              # Python simulator, this Mac
#   ROS=1 ./tools/add-arm.sh                        # the ROS 2 stack (Docker)
#   BOARD_HOST=192.168.1.10 ./tools/add-arm.sh      # board-state runs on another Mac
#
# ADVERTISE=<this Mac's IP> overrides the address the viewer uses to reach it.
set -euo pipefail

DEV="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BOARD_HOST="${BOARD_HOST:-127.0.0.1}"
BOARD="http://$BOARD_HOST:8096/api/board-state/v1"
LOGS="${LOGS:-$DEV/tile-canvas-ui/.data/logs}"
mkdir -p "$LOGS"

curl -sf "$BOARD/healthcheck" >/dev/null || { echo "board-state is not answering at $BOARD -- start the bench first" >&2; exit 1; }

# a name nobody on the bench has yet: arm-a, arm-b, ...
ID="${ARM_ID:-$(curl -s "$BOARD/state" | python3 -c '
import json, sys
used = {a["id"] for a in json.load(sys.stdin).get("arms", [])}
print(next("arm-" + c for c in "abcdefghijklmnop" if "arm-" + c not in used))')}"

# free local ports: skill server 8110+i, agent 8120+i
i=0
while lsof -iTCP:$((8110 + i)) -sTCP:LISTEN >/dev/null 2>&1 || lsof -iTCP:$((8120 + i)) -sTCP:LISTEN >/dev/null 2>&1; do i=$((i + 1)); done
SKILL=$((8110 + i)); AGENT=$((8120 + i))

# the address the viewer on the board-state Mac reaches this arm at
if [ "$BOARD_HOST" = "127.0.0.1" ] || [ "$BOARD_HOST" = "localhost" ]; then
  HOST="${ADVERTISE:-127.0.0.1}"
else
  HOST="${ADVERTISE:-$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I | awk '{print $1}')}"
fi

pids=(); container=""
stop() {
  echo ""; echo "  removing $ID..."
  for p in "${pids[@]:-}"; do kill "$p" 2>/dev/null || true; done
  [ -n "$container" ] && docker stop "$container" >/dev/null 2>&1 || true
}
trap stop EXIT INT TERM

if [ "${ROS:-0}" = "1" ]; then
  container="so101-$ID"
  docker rm -f "$container" >/dev/null 2>&1 || true
  docker run -d --rm --name "$container" -e ROS_DOMAIN_ID=$((20 + i)) \
    -e ROS_AUTOMATIC_DISCOVERY_RANGE=LOCALHOST -p $SKILL:8110 so101-ros arm_id:="$ID" >/dev/null
  echo -n "  $ID: ROS 2 coming up"
  for t in $(seq 1 90); do curl -sf "http://127.0.0.1:$SKILL/healthcheck" >/dev/null && break; echo -n "."; sleep 2; done
  echo ""
else
  ( cd "$DEV/so101-ros" && exec python3 -m so101_skills.server --backend fake --port $SKILL --arm-id "$ID" ) \
    > "$LOGS/skill-$ID.log" 2>&1 &
  pids+=($!)
  sleep 2
fi

( cd "$DEV/tile-arm-agent" && exec node dev-server/server.js --fresh --port $AGENT --arm "$ID" \
    --board "$BOARD" --skill "http://127.0.0.1:$SKILL" --advertise "$HOST" ) > "$LOGS/agent-$ID.log" 2>&1 &
pids+=($!)

echo "  $ID joined the bench at $BOARD (skill :$SKILL, agent :$AGENT, seen at $HOST)."
echo "  Ctrl+C takes it away."
wait
