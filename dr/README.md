# DR Re-architecture: Warm Standby with a Real RTO/RPO Target

Re-architecture of the competitor-news digest from a single-region n8n Cloud
workflow into an AWS two-region **warm standby** deployment, designed and
tested against a stated recovery objective:

> **Scenario:** us-east-1 goes down. **RTO ≤ 15 min. RPO ≤ 5 min.**

| Doc | What's in it |
|---|---|
| [DR-PLAN.md](DR-PLAN.md) | The scenario, why warm standby beat the other three canonical AWS strategies, architecture, data classification, cost, and the riskiest assumptions |
| [RUNBOOK.md](RUNBOOK.md) | What a human does around the automated failover: verify, override, fail back, rehearse |
| [TEST-REPORT.md](TEST-REPORT.md) | **Measured** failover numbers from an actual test run — not theoretical ones |

## Layout

| Path | Purpose |
|---|---|
| `app/` | The service itself: `digest` + `health` Lambda handlers (Node 22). The feed-sanitization / link-allowlist hardening is ported intact from the original n8n Code nodes, with unit tests (`npm test`) |
| `infra/` | Terraform for both regions: DynamoDB Global Table, S3 CRR (+ Replication Time Control), Route 53 health-check failover, EventBridge Scheduler in both regions, API Gateway + ACM (`terraform validate` clean) |
| `failover-test/` | `measure.mjs` — the RTO/RPO measurement harness (continuous writes + probes, failure injection, timeline capture). Runs against the real deployment (`--mode aws`) or the simulation. Plus AWS game-day inject/restore scripts |
| `simulation/` | Local two-region model with **Route 53-realistic timing** (10s health checks × 3 failures, 60s DNS TTL, ~800ms async replication lag) so the failover test is reproducible by anyone: `./run-test.sh` |

## The 60-second version

- **Warm standby, not pilot light:** the standby must process work with *no
  prior action* (an unattended Monday-morning schedule can't wait for anyone
  to scale anything up). Everything is deployed and live in us-west-2.
- **No "activate DR" step exists.** Route 53 health-check failover flips DNS;
  EventBridge Scheduler already fires in both regions and a conditional
  write on the DynamoDB global table decides who delivers.
- **Data classification does the cost work:** authoritative state rides
  Global Tables (~1s replication), the regenerable archive rides S3 CRR
  (15-min RTC), secrets are pre-placed in both regions.
- **Measured, not assumed:** `simulation/run-test.sh` fails the primary
  mid-workload and the harness reports RTO, RPO (lost-write accounting),
  write-availability gap, and failback time. Results in
  [TEST-REPORT.md](TEST-REPORT.md).
