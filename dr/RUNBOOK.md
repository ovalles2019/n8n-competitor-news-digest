# DR Runbook — Competitor News Digest Service

The failover itself is **fully automated** (Route 53 health-check failover +
always-on schedulers in both regions). This runbook covers what a human does
around the automation: verify it worked, override it, fail back, and rehearse.

## 0. Prerequisites (one-time setup)

1. `dr/app/build.sh` — stage the Lambda bundle.
2. Create SSM SecureString parameters **in BOTH regions** (SSM is regional;
   the standby must deliver with no copy step at failover time):
   ```bash
   for region in us-east-1 us-west-2; do
     aws ssm put-parameter --region $region --type SecureString \
       --name /digest/prod/openai-api-key    --value '<key>'
     aws ssm put-parameter --region $region --type SecureString \
       --name /digest/prod/slack-webhook-url --value '<url>'
     aws ssm put-parameter --region $region --type SecureString \
       --name /digest/prod/email-from --value 'digest@example.com'
     aws ssm put-parameter --region $region --type SecureString \
       --name /digest/prod/email-to   --value 'you@example.com'
   done
   ```
   Secret rotation must update both regions — a standby with stale secrets
   is a standby that fails at the worst moment.
3. Verify the SES sending identity in **both regions** (SES is regional too).
4. `terraform -chdir=dr/infra apply -var domain_name=digest.example.com -var zone_id=Z...`

## 1. During an incident: verify the automation did its job

You'll know from the `news-digest-dr-alerts` SNS notification
(`primary-region-unhealthy` alarm). Then:

```bash
# 1. Who is DNS answering with?
dig +short digest.example.com

# 2. Who is actually serving? (should report region us-west-2 once failed over)
curl -s https://digest.example.com/health | jq

# 3. Health-check status as Route 53 sees it
aws route53 get-health-check-status --health-check-id <id> \
  --query 'HealthCheckObservations[].StatusReport.Status'

# 4. Is state replication current? (ReplicationLatency, milliseconds)
aws cloudwatch get-metric-statistics --region us-west-2 \
  --namespace AWS/DynamoDB --metric-name ReplicationLatency \
  --dimensions Name=TableName,Value=news-digest-state \
               Name=ReceivingRegion,Value=us-west-2 \
  --start-time "$(date -u -d '15 min ago' +%FT%TZ)" --end-time "$(date -u +%FT%TZ)" \
  --period 60 --statistics Average
```

Expected timeline from first failed health check to standby serving through
DNS: **~40–100 seconds** (measured: see [TEST-REPORT.md](TEST-REPORT.md)).

**There is no "activate standby" step.** If Monday's schedule fires during
the outage, the us-west-2 scheduler invokes its digest Lambda, wins the
`RUN#<week>` conditional claim (the primary can't contest it), and delivers.

## 2. Manual override (force failover when automation hasn't triggered)

Use when the primary is degraded in a way the health check doesn't see
(e.g. SES broken but DynamoDB fine):

```bash
# Invert the health check => Route 53 treats primary as unhealthy => DNS flips
aws route53 update-health-check --health-check-id <id> --inverted
```
Revert with `--no-inverted` when done. This is also the cleanest failover
"big red button" because it exercises the same DNS path as the automation.

## 3. Failback (after us-east-1 recovers)

Failback is also automatic — by design it is a *DNS-only* operation:

1. Primary `/health` starts passing → after 3 consecutive successes
   (~30s) Route 53 marks it healthy → PRIMARY record answers again →
   clients drain back within one TTL (60s).
2. Data written while failed over needs no reconciliation:
   - DynamoDB global table replicated the standby's writes to us-east-1 the
     whole time (multi-active).
   - S3 standby→primary CRR (configured in `infra/replication.tf`) copies
     any digests archived during the outage.
3. **Do not rush it.** If us-east-1 is flapping, keep the health check
   inverted (§2) to pin traffic on us-west-2 until the region is stable —
   flapping DNS is worse than running on the standby for a day.

Post-failback checklist:
- [ ] `curl https://digest.example.com/health` reports `us-east-1`
- [ ] `ReplicationLatency` < 5s both directions
- [ ] S3 `OperationsPendingReplication` ≈ 0 on both buckets
- [ ] This week's `RUN#<week>` item shows exactly one `DELIVERED` claim
- [ ] Alarm state back to OK; un-invert health check if used

## 4. Game day: rehearse the failover (quarterly)

The failure injection throttles the primary's Lambdas to zero concurrency —
the standard way to fake a regional impairment you can't actually cause:

```bash
cd dr/failover-test

# Terraform outputs give the function names/endpoint:
export HEALTH_FN=$(terraform -chdir=../infra output -raw primary_health_function)
export DIGEST_FN=$(terraform -chdir=../infra output -raw primary_digest_function)

node measure.mjs --mode aws \
  --endpoint https://digest.example.com \
  --table news-digest-state \
  --inject-cmd ./inject-failure-aws.sh \
  --restore-cmd ./restore-aws.sh \
  --inject-after 60 --restore-after 600 --duration 900
```

The harness writes canary items to the primary's table replica, probes the
failover endpoint continuously, injects the failure, and prints **measured**
RTO / RPO / failback numbers plus a full timeline JSON in `results/`.
Update [TEST-REPORT.md](TEST-REPORT.md) with each run. A DR plan that hasn't
been exercised since last quarter is a hypothesis, not a plan.

No AWS account handy? The same harness runs against the local two-region
simulation with Route 53-realistic timings: `dr/simulation/run-test.sh`.

## 5. Known gaps

- Duplicate digest delivery is possible during a full partition (accepted
  trade-off — see DR-PLAN §4 "Duplicate over dropped").
- Health check won't catch partial regional failures outside its checked
  dependencies (DynamoDB, S3); §2 is the escape hatch.
- Resolvers that ignore the 60s TTL stretch client-observed failover; the
  15-minute RTO absorbs this.
