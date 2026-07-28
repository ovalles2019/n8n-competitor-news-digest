# Failover Test Report

**Run:** 2026-07-28 16:22 UTC · `failover-test/results/sim-20260728-162216.json` (full timeline: 539 probes, 1,078 writes)
**Harness:** `failover-test/measure.mjs` · **Target:** local two-region simulation (`simulation/sim.mjs`)

## What was tested, honestly

This run measures the failover *mechanics* — health-check detection, DNS
failover with client TTL caching, async replication loss, catch-up drain,
and automatic failback — against the **local two-region simulation**
configured with the production Route 53 parameters (10s health-check
interval × 3-failure threshold, 60s DNS TTL) and DynamoDB-Global-Tables-like
replication lag (~800ms ± 400ms). These numbers are **really measured from a
live failover under continuous load**, not computed from a spec sheet — but
they are simulation measurements. The same harness runs unchanged against
the real deployment (`--mode aws`, §5); the table there is to be filled from
a cloud game day.

**Method:** the harness writes every 250ms and probes every 500ms through
the failover endpoint, snapshots the standby's replicated data every 1s,
hard-fails the primary at t=30s (connections destroyed, replication halted,
in-flight writes stranded — a regional outage, not a graceful shutdown),
restores it at t=150s, and computes recovery numbers from the recorded
timeline.

## 2. Measured results

| Metric | **Measured** | Target | Headroom |
|---|---|---|---|
| **RTO** (failure → sustained responses from standby via failover endpoint) | **30.5 s** | ≤ 15 min | **~29×** |
| **RPO** (data-loss window at failover moment) | **0.96 s** | ≤ 5 min | **~310×** |
| Lost writes at failover | 3 of 119 acked pre-failure (all 3 recovered by catch-up after the region came back) | — | — |
| Write-availability gap (last primary ack → first standby ack) | 30.6 s | — | — |
| Automatic failback (restore → sustained primary responses) | 30.6 s | — | — |

## 3. Timeline (from the run log)

| t | Event |
|---|---|
| 16:22:16.2 | Workload starts; client DNS resolves → us-east-1 |
| 16:22:46.2 | **Chaos: us-east-1 hard-fails.** 3 acked writes stranded unreplicated |
| 16:23:16.1 | Health checker marks primary **UNHEALTHY** (3 × 10s checks = 29.8s detection) |
| 16:23:16.8 | Client re-resolves → **us-west-2**; probes and writes succeed from standby (RTO stops at 30.5s) |
| 16:24:46.3 | **Chaos: primary restored.** The 3 stranded writes drain to the standby (catch-up replication) |
| 16:25:16.1 | Health check passes 3× → primary healthy; DNS answers us-east-1 again (failback 30.6s) |
| 16:26:46.2 | Workload stops; standby inventory taken; results computed |

## 4. Analysis — including what the numbers *don't* say

**The 30.5s RTO had favorable TTL phase.** Detection cost its full ~30s, but
the client's 60s DNS cache happened to expire ~0.2s after Route 53 flipped
the answer, so cache drain added almost nothing this run. Worst case is
detection (~30–40s) + a full 60s TTL ≈ **100s** — the number to plan
against. Either way the 15-minute budget holds with ~9× headroom, which is
the room reserved for the real world's misbehaving DNS resolvers that hold
answers past TTL.

**RPO 0.96s is the async-replication story working as designed.** At the
instant of failure, exactly the writes acked in the last ~1s (3 of 119) had
not yet shipped to the standby — matching the ~800ms configured lag, and the
same order as DynamoDB Global Tables' typical sub-second
`ReplicationLatency`. Two honest footnotes:
- Because this outage was *recoverable*, those 3 writes drained back after
  restore — permanent loss was zero. The 0.96s figure is the RPO for the
  scenario that matters: the region never comes back.
- RPO scales with replication lag, not with anything this architecture
  pins down contractually. Global Tables has no lag SLA, which is exactly
  why the plan pairs it with a `ReplicationLatency` alarm (DR-PLAN §6).

**The 30.6s write-availability gap is a real behavior to know about:** writes
through the failover endpoint fail between the outage and DNS flip (122
failed attempts recorded). For this workload that's benign — the Monday
scheduler fires in *both* regions and the standby's run claim needs no DNS —
but any future synchronous-write client must retry across ~100s worst case.

**Failback was automatic and symmetric** (30.6s: 3 healthy checks + TTL
phase), with zero reconciliation — the standby's writes had replicated back
continuously, which is what makes failback a DNS-only non-event.

## 5. Reproduce

```bash
# Simulation (no AWS account needed, ~4.5 min, Route 53-realistic timing):
dr/simulation/run-test.sh

# Real deployment (cloud game day — see RUNBOOK §4 for full setup):
cd dr/failover-test
node measure.mjs --mode aws \
  --endpoint https://digest.example.com --table news-digest-state \
  --inject-cmd ./inject-failure-aws.sh --restore-cmd ./restore-aws.sh \
  --inject-after 60 --restore-after 600 --duration 900
```

### Cloud game-day results (fill in from a deployed run)

| Date | RTO | RPO | Lost writes | Failback | Notes |
|---|---|---|---|---|---|
| _pending first cloud game day_ | | | | | |
