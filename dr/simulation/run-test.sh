#!/usr/bin/env bash
# One-command failover test against the local two-region simulation.
#
#   ./run-test.sh
#
# Timeline (Route 53-realistic timing — this test takes ~4.5 minutes):
#   t=0      workload starts (writes every 250ms, probes every 500ms)
#   t=30s    chaos: primary region ("us-east-1") hard-fails
#   t=~60-120s  health checks (10s x 3) + DNS TTL (60s) fail over to standby
#   t=150s   chaos: primary restored — measures automatic failback too
#   t=270s   workload stops; RTO/RPO computed from the recorded timeline
set -euo pipefail
cd "$(dirname "$0")"

SIM_LOG="$(mktemp)"
node sim.mjs >"$SIM_LOG" 2>&1 &
SIM_PID=$!
trap 'kill $SIM_PID 2>/dev/null || true' EXIT

# Wait for all sim ports to come up
for i in $(seq 1 50); do
  if curl -sf http://localhost:8309/status >/dev/null 2>&1; then break; fi
  sleep 0.2
done
echo "simulation up (pid $SIM_PID, log $SIM_LOG)"

cd ../failover-test
node measure.mjs \
  --mode sim \
  --inject-after 30 \
  --restore-after 150 \
  --duration 270 \
  --inject-cmd  'curl -s -X POST http://localhost:8309/chaos/fail-primary' \
  --restore-cmd 'curl -s -X POST http://localhost:8309/chaos/restore' \
  --out "sim-$(date +%Y%m%d-%H%M%S).json"

echo
echo "sim log (chaos + route53 events):"
grep -E 'ROUTE53|REGION|restored|dns resolved' "$SIM_LOG" || true
