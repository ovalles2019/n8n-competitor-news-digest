# Disaster Recovery Plan — Competitor News Digest Service

## 1. The scenario and the targets

**Disaster scenario:** us-east-1 suffers a regional impairment (the kind of
multi-hour event that has actually happened — Kinesis Nov 2020, us-east-1
Dec 2021). The service must keep working without a human doing anything.

| Objective | Target | Applies to |
|---|---|---|
| **RTO** (recovery time) | **≤ 15 minutes** | The service endpoint and the ability to claim/deliver a digest run |
| **RPO** (data loss) | **≤ 5 minutes** | Authoritative state (run claims, delivery records) |
| RPO — derived data | ≤ 24 hours | Digest archive (regenerable from state + feeds) |

Why these numbers: the digest fires Monday 09:00 CT. A recovery slower than
~15 minutes risks the schedule window entirely; state older than ~5 minutes
could forget an in-flight run claim and double- or zero-deliver. The archive
is derived data — a lost copy is an inconvenience, not a loss, so it gets a
relaxed target instead of paying for synchronous replication it doesn't need.
**Deciding what does *not* need the tight RPO is half the cost win.**

## 2. What the app was, and why it had no DR story

The original implementation was an n8n Cloud workflow: one scheduled
execution in one tenant in one region we don't control. If that region — or
n8n Cloud itself — is down on Monday morning, the digest silently doesn't
happen. No replication, no health checks, no failover, no measurable RTO/RPO.

The re-architecture moves the workload onto AWS primitives that *can* be
replicated and health-checked, while keeping every line of the hardened
feed-sanitization and link-allowlist logic from the original
(`code/*.js` → `dr/app/src/lib/*.mjs`, with unit tests).

## 3. Choosing among AWS's four canonical DR strategies

| Strategy | RTO it can honor | Cost shape | Verdict for this workload |
|---|---|---|---|
| Backup & restore | Hours (redeploy + restore before serving) | Cheapest | ❌ Blows the 15-min RTO |
| Pilot light | 10s of minutes — core data replicated, but compute must be **started/scaled before it can process a request** | Low | ❌ Marginal: "additional action first" is exactly what an unattended Monday-morning failure can't wait for |
| **Warm standby** | **Minutes — a scaled-down but fully functional copy is already serving-capable** | Medium | ✅ **Chosen.** Standby handles the (tiny) load immediately; failover is DNS-only |
| Multi-site active/active | ~Zero | Highest, plus multi-writer conflict complexity | ❌ Overkill for a weekly batch + status endpoint; buys seconds we don't need |

AWS frames this as a straight cost-vs-recovery-speed gradient: pilot light
can't process requests until you act; warm standby costs more precisely
because everything is already deployed and running. **Chosen: warm standby
in us-west-2** — the full stack (Lambdas, API, scheduler, table replica,
bucket) is deployed and live in both regions; only DNS decides who serves.

An honest wrinkle: because the whole stack is serverless, the classic cost
gradient compresses — an idle warm standby here costs almost nothing (see §7),
which is *why* we can afford the strategy one notch "hotter" than the RTO
strictly requires. On an EC2/RDS stack the same choice would be a real
money decision, and pilot light would deserve a much harder look.

## 4. Architecture

```mermaid
flowchart TB
    subgraph clients [Clients / Route 53]
        DNS["digest.example.com<br/>failover routing policy<br/>TTL 60s"]
        HC["Route 53 health check<br/>GET /health on PRIMARY regional endpoint<br/>10s interval x 3 failures"]
    end

    subgraph east ["us-east-1 — PRIMARY"]
        APIGW1["API Gateway /health"]
        H1["Lambda health"]
        D1["Lambda digest"]
        SCH1["EventBridge Scheduler<br/>Mon 09:00 CT (ENABLED)"]
        DDB1[("DynamoDB<br/>news-digest-state")]
        S31[("S3 archive")]
    end

    subgraph west ["us-west-2 — WARM STANDBY (fully deployed, live)"]
        APIGW2["API Gateway /health"]
        H2["Lambda health"]
        D2["Lambda digest"]
        SCH2["EventBridge Scheduler<br/>Mon 09:00 CT (ENABLED)"]
        DDB2[("DynamoDB replica")]
        S32[("S3 archive")]
    end

    DNS -- "PRIMARY record" --> APIGW1
    DNS -. "SECONDARY record<br/>(answers when HC fails)" .-> APIGW2
    HC --> APIGW1
    APIGW1 --> H1
    APIGW2 --> H2
    SCH1 --> D1
    SCH2 --> D2
    D1 --> DDB1
    D2 --> DDB2
    D1 --> S31
    D2 --> S32
    DDB1 <== "Global Table<br/>async, ~1s lag" ==> DDB2
    S31 <== "CRR + RTC (15 min SLA)<br/>bidirectional" ==> S32
```

### Data classification drives the replication choices

| Data | Store | Replication | Effective RPO | Why |
|---|---|---|---|---|
| Run claims, delivery records | DynamoDB **Global Table** | Async multi-active, typically ~1s lag | **~1s** (measured: see TEST-REPORT) | Authoritative; carries the ≤ 5 min target with two orders of magnitude headroom |
| Digest archive (`digests/*.md`) | S3 + **CRR with Replication Time Control** | Async, 99.99% < 15 min, lag metrics in CloudWatch | ≤ 15 min | Derived/regenerable — relaxed target, so RTC's SLA is plenty |
| Secrets (OpenAI key, Slack webhook, SES addresses) | SSM Parameter Store, **written to both regions at setup** | Static (rotation updates both) | 0 | SSM is regional; the standby must deliver without a copy step at failover time |

### Failover requires zero "activation" steps

Two design choices remove every manual step from the critical path:

1. **DNS-only promotion.** Route 53 health-checks the primary's *regional*
   endpoint (never the failover FQDN — that would be circular and cause
   flap-back) and flips the answer to us-west-2 on 3 consecutive failures.
2. **Both schedulers always run.** EventBridge Scheduler fires the digest
   Lambda in *both* regions every Monday. The first region to win a
   conditional `PutItem` (`attribute_not_exists(pk)`) on `RUN#<week>` in the
   global table delivers; the other sees `ConditionalCheckFailedException`
   and exits. The standby therefore needs no scheduler flip, no enablement,
   no scale-up — the definitional warm-standby property that it "can handle
   traffic immediately."

**"Duplicate over dropped":** during a full network partition both regions
could win their local conditional write and the subscriber may get the
digest twice. For a news digest, a duplicate is a shrug and a silent miss is
the actual failure mode, so the conflict-resolution bias is deliberate.
(A payments workload would invert this and need a different design.)

### Failover time budget vs the 15-minute RTO

| Phase | Worst case |
|---|---|
| Health check detection (10s interval × 3 failures + phase) | ~40s |
| Route 53 answer flip | immediate |
| Client DNS cache drain (TTL) | 60s |
| Standby ready to serve | 0 (already serving-capable) |
| **Total (theoretical)** | **~100s** |

Measured numbers from an actual failover test — including the ones that
differ from this table — are in [TEST-REPORT.md](TEST-REPORT.md).

## 5. What's in scope / out of scope

**In scope:** regional failure of every AWS component the service runs on
(Lambda, API GW, DynamoDB, S3, EventBridge Scheduler in us-east-1).

**Out of scope, deliberately:**
- **External dependencies** (RSS feeds, OpenAI, Slack, subscriber inboxes).
  The health check intentionally tests only *regional* dependencies — an
  OpenAI outage affects both regions equally, and failing over on it would
  flap DNS with zero recovery benefit.
- **Route 53 / IAM control planes** are global; a Route 53 *data plane*
  failure is outside this design's blast radius (its data plane holds a
  100% SLA and survives control-plane outages by design).
- **DNS resolvers that ignore TTL** can stretch client-observed RTO past
  the budget; the 15-min target absorbs this.

## 6. Riskiest assumptions, stated plainly

1. **DynamoDB global table replication lag stays ~1s.** It's async with no
   SLA; sustained lag > 5 min would breach RPO silently. Mitigation: the
   `ReplicationLatency` CloudWatch metric with an alarm at 60s.
2. **Both-region schedulers + conditional claim** assumes the global table
   accepts writes in the surviving region during a partition (it does —
   multi-active) and tolerates the duplicate-delivery edge (§4).
3. **Health-check scope** assumes regional-dependency checks are a faithful
   proxy for "this region can run the digest." A partial failure (SES broken,
   DynamoDB fine) would not trigger failover; the digest Lambda's own retry +
   dead-letter alarming covers that gap.

## 7. What the standby actually costs

| Component (standby region) | Monthly |
|---|---|
| Lambda ×2, API GW, EventBridge Scheduler (idle + 4 runs/mo) | ~$0.01 |
| DynamoDB global table replica (replicated writes, PAY_PER_REQUEST) | < $0.50 |
| S3 archive replica + CRR/RTC (KBs/week) | < $0.10 |
| ACM cert, SSM standard params | $0.00 |
| Route 53: hosted zone + 1 HTTPS fast-interval health check | ~$2.50 |
| **Warm-standby premium, total** | **≈ $3/month** |

The serverless stack makes the canonical warm-standby cost objection nearly
vanish for this workload — the real costs are the ones that don't show on
the bill: two regions' worth of deploys to keep identical (solved by
deploying one artifact from one Terraform apply) and a failover path that
rots unless it's exercised (solved by the repeatable game-day in
`failover-test/`).
