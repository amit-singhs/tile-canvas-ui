#!/usr/bin/env bash
# Start the whole bench on one machine: two skill servers, board-state, two arm
# agents and the UI. Ctrl+C stops all of it.
#
# Nothing here passes a mount or a colour. board-state hands those out, so the
# arms cannot end up stacked on the same spot in the same colour.
set -euo pipefail

DEV="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ARMS="${ARMS:-4}"   # arms to start with (0-4); add more later with tools/add-arm.sh
BOARD="http://127.0.0.1:8096/api/board-state/v1"
LOGS="${LOGS:-$DEV/tile-canvas-ui/.data/logs}"
mkdir -p "$LOGS"
# Start from nothing every time. Saved state remembers arms at the mounts and
# with the reach they had last run; after the bench geometry changes, that is
# exactly how two arms end up working to a layout that no longer exists.
rm -f "$LOGS"/*.log 2>/dev/null || true

for d in so101-ros tile-board-state tile-arm-agent tile-canvas-ui; do
  [ -d "$DEV/$d" ] || { echo "missing repo: $DEV/$d" >&2; exit 1; }
done

pids=()
containers=()
stop() {
  echo ""
  echo "  stopping..."
  for p in "${pids[@]:-}"; do kill "$p" 2>/dev/null || true; done
  for c in "${containers[@]:-}"; do [ -n "$c" ] && docker stop "$c" >/dev/null 2>&1 || true; done
  wait 2>/dev/null || true
}
trap stop EXIT INT TERM

if [ "${ROS:-0}" = "1" ]; then
  # Each arm is its own ROS 2 stack in a container -- ros2_control on simulated
  # motors, the controllers, MoveIt, the skill server -- exactly what will run
  # on the arm's AMD box, where hardware:=real replaces the simulated motors.
  command -v docker >/dev/null || { echo "ROS=1 needs Docker Desktop running" >&2; exit 1; }
  docker image inspect so101-ros >/dev/null 2>&1 || {
    echo "build the ROS image first:  cd $DEV/so101-ros && docker build -t so101-ros -f docker/Dockerfile ." >&2; exit 1; }
  echo "  ROS 2 arms (one container each)"
  for ((i = 0; i < ARMS; i++)); do
    id="arm-$(printf \\$(printf '%03o' $((97 + i))))"
    docker rm -f "so101-$id" >/dev/null 2>&1 || true
    docker run -d --rm --name "so101-$id" \
      -e ROS_DOMAIN_ID=$((i + 1)) -e ROS_AUTOMATIC_DISCOVERY_RANGE=LOCALHOST \
      -p $((8110 + i)):8110 so101-ros arm_id:="$id" > /dev/null
    containers+=("so101-$id")
  done
  echo -n "  waiting for ROS to come up"
  for ((i = 0; i < ARMS; i++)); do
    for t in $(seq 1 90); do
      curl -sf "http://127.0.0.1:$((8110 + i))/healthcheck" >/dev/null && break
      echo -n "."; sleep 2
    done
  done
  echo ""
else
  echo "  skill servers (Python stand-in for the ROS stack; ROS=1 for the real one)"
  for ((i = 0; i < ARMS; i++)); do
    ( cd "$DEV/so101-ros" && exec python3 -m so101_skills.server \
        --backend fake --port $((8110 + i)) --arm-id "arm-$(printf \\$(printf '%03o' $((97 + i))))" ) \
      > "$LOGS/skill-$i.log" 2>&1 &
    pids+=($!)
  done
fi

echo "  board-state (the one shared world)"
( cd "$DEV/tile-board-state" && exec node dev-server/server.js --port 8096 --fresh ) > "$LOGS/board-state.log" 2>&1 &
pids+=($!)
sleep 3

echo "  arm agents"
for ((i = 0; i < ARMS; i++)); do
  ( cd "$DEV/tile-arm-agent" && exec node dev-server/server.js --fresh \
      --port $((8120 + i)) \
      --arm "arm-$(printf \\$(printf '%03o' $((97 + i))))" \
      --board "$BOARD" \
      --skill "http://127.0.0.1:$((8110 + i))" ) > "$LOGS/agent-$i.log" 2>&1 &
  pids+=($!)
done
sleep 2

echo "  UI"
( cd "$DEV/tile-canvas-ui" && npm run --silent build:ui >/dev/null && \
  exec node dev-server/server.js --port 8097 --fresh --board-state "$BOARD" ) > "$LOGS/ui.log" 2>&1 &
pids+=($!)
sleep 4

echo ""
echo "  Open http://localhost:8097/   ($ARMS arms, logs in $LOGS)"
echo "  Ctrl+C to stop everything."
echo ""
wait
