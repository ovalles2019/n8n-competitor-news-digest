#!/usr/bin/env node
// RTO/RPO failover measurement harness.
//
// Runs a continuous write workload and a continuous read probe against the
// service's failover endpoint, injects a failure at a set time, and computes
// MEASURED (not theoretical) recovery numbers:
//
//   RTO  — failure injection -> first SUSTAINED successful responses served
//          by the standby region through the failover endpoint
//   RPO  — failure injection -> timestamp of the newest pre-failure write
//          that survives in the standby (i.e. the real data-loss window)
//
// Modes:
//   --mode sim   (default) targets dr/simulation/sim.mjs
//   --mode aws   probes https://<domain>/health through Route 53 and writes
//                canary items to the DynamoDB global table in the primary
//                region, verifying replicas in the standby region
//
// Examples:
//   node measure.mjs --inject-after 30 --restore-after 150 --duration 270 \
//     --inject-cmd 'curl -s -X POST http://localhost:8309/chaos/fail-primary' \
//     --restore-cmd 'curl -s -X POST http://localhost:8309/chaos/restore'
//
//   node measure.mjs --mode aws --endpoint https://digest.example.com \
//     --table news-digest-state --primary-region us-east-1 --standby-region us-west-2 \
//     --inject-cmd ./inject-failure-aws.sh --restore-cmd ./restore-aws.sh \
//     --inject-after 60 --duration 900

import { execSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1]?.startsWith('--') || arr[i + 1] === undefined ? 'true' : arr[i + 1]]);
    return acc;
  }, []),
);

const CFG = {
  mode: args.mode ?? 'sim',
  endpoint: args.endpoint ?? 'http://localhost:8300',
  standbyEndpoint: args['standby-endpoint'] ?? 'http://localhost:8302',
  injectCmd: args['inject-cmd'] ?? 'curl -s -X POST http://localhost:8309/chaos/fail-primary',
  restoreCmd: args['restore-cmd'] ?? null,
  injectAfterS: Number(args['inject-after'] ?? 30),
  restoreAfterS: args['restore-after'] ? Number(args['restore-after']) : null,
  durationS: Number(args.duration ?? 240),
  writeIntervalMs: Number(args['write-interval'] ?? 250),
  probeIntervalMs: Number(args['probe-interval'] ?? 500),
  sustainedOk: Number(args['sustained-ok'] ?? 3),
  out: args.out ?? 'results.json',
  // aws mode
  table: args.table,
  primaryRegion: args['primary-region'] ?? 'us-east-1',
  standbyRegion: args['standby-region'] ?? 'us-west-2',
};

const runId = `run-${Date.now()}`;
const writes = []; // { seq, tSent, tAck|null, region|null, error|null }
const probes = []; // { t, ok, region|null, latencyMs, error|null }
const events = []; // { t, name }
let seq = 0;

function now() { return Date.now(); }
function event(name) {
  events.push({ t: now(), name });
  console.log(`[${new Date().toISOString()}] EVENT ${name}`);
}

// --- mode adapters ---------------------------------------------------------

let adapter;

if (CFG.mode === 'sim') {
  adapter = {
    async write(s) {
      const res = await fetch(`${CFG.endpoint}/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ seq: s }),
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()).region;
    },
    async probe() {
      const res = await fetch(`${CFG.endpoint}/items/latest`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()).region;
    },
    async standbySeqs() {
      const res = await fetch(`${CFG.standbyEndpoint}/items/seqs`, { signal: AbortSignal.timeout(5000) });
      return (await res.json()).seqs;
    },
  };
} else if (CFG.mode === 'aws') {
  const { DynamoDBClient, PutItemCommand, QueryCommand } = await import('@aws-sdk/client-dynamodb');
  if (!CFG.table) { console.error('--table is required in aws mode'); process.exit(1); }
  const ddbPrimary = new DynamoDBClient({ region: CFG.primaryRegion });
  const ddbStandby = new DynamoDBClient({ region: CFG.standbyRegion });
  adapter = {
    // Canary writes go to the PRIMARY region's replica — the same place the
    // app writes — so replication lag to the standby is what we measure.
    async write(s) {
      await ddbPrimary.send(new PutItemCommand({
        TableName: CFG.table,
        Item: {
          pk: { S: `CANARY#${runId}` },
          sk: { S: String(s).padStart(10, '0') },
          tSent: { N: String(now()) },
          ttl: { N: String(Math.floor(now() / 1000) + 86400) },
        },
      }));
      return CFG.primaryRegion;
    },
    async probe() {
      const res = await fetch(`${CFG.endpoint}/health`, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()).region;
    },
    async standbySeqs() {
      const seqs = [];
      let lastKey;
      do {
        const page = await ddbStandby.send(new QueryCommand({
          TableName: CFG.table,
          KeyConditionExpression: 'pk = :pk',
          ExpressionAttributeValues: { ':pk': { S: `CANARY#${runId}` } },
          ExclusiveStartKey: lastKey,
        }));
        for (const item of page.Items ?? []) seqs.push(Number(item.sk.S));
        lastKey = page.LastEvaluatedKey;
      } while (lastKey);
      return seqs;
    },
  };
} else {
  console.error(`unknown mode ${CFG.mode}`);
  process.exit(1);
}

// --- workload loops --------------------------------------------------------

// Standby observer: snapshot which writes have replicated to the standby,
// once per second. RPO is judged from the first snapshot AFTER the failure —
// at that point the dead region has stopped shipping, so the snapshot is
// exactly the surviving data set. (Judging from a post-restore snapshot
// would hide losses behind catch-up replication.)
const standbySnapshots = []; // { t, seqs: Set }
const observer = setInterval(async () => {
  try {
    const seqs = await adapter.standbySeqs();
    standbySnapshots.push({ t: now(), seqs: new Set(seqs) });
  } catch { /* standby unreachable — skip snapshot */ }
}, 1000);

const writer = setInterval(async () => {
  const s = ++seq;
  const rec = { seq: s, tSent: now(), tAck: null, region: null, error: null };
  writes.push(rec);
  try {
    rec.region = await adapter.write(s);
    rec.tAck = now();
  } catch (err) {
    rec.error = err.name === 'TimeoutError' ? 'timeout' : String(err.message ?? err);
  }
}, CFG.writeIntervalMs);

const prober = setInterval(async () => {
  const t = now();
  try {
    const region = await adapter.probe();
    probes.push({ t, ok: true, region, latencyMs: now() - t, error: null });
  } catch (err) {
    probes.push({ t, ok: false, region: null, latencyMs: now() - t, error: err.name === 'TimeoutError' ? 'timeout' : String(err.message ?? err) });
  }
}, CFG.probeIntervalMs);

// --- schedule chaos --------------------------------------------------------

event('test_started');
let tFail = null;

setTimeout(() => {
  event('failure_injected');
  tFail = now();
  execSync(CFG.injectCmd, { stdio: 'inherit' });
}, CFG.injectAfterS * 1000);

if (CFG.restoreAfterS && CFG.restoreCmd) {
  setTimeout(() => {
    event('primary_restored');
    execSync(CFG.restoreCmd, { stdio: 'inherit' });
  }, CFG.restoreAfterS * 1000);
}

// --- finish + compute ------------------------------------------------------

setTimeout(async () => {
  clearInterval(writer);
  clearInterval(prober);
  clearInterval(observer);
  event('workload_stopped');

  const finalSeqs = new Set(await adapter.standbySeqs().catch(() => []));
  event('standby_inventory_taken');

  const results = compute(finalSeqs);
  mkdirSync('results', { recursive: true });
  const outPath = `results/${CFG.out}`;
  writeFileSync(outPath, JSON.stringify({ runId, config: CFG, events, results, probes, writes }, null, 2));
  printSummary(results);
  console.log(`\nfull timeline written to ${outPath}`);
  process.exit(0);
}, CFG.durationS * 1000);

function compute(standbySeqs) {
  const failoverProbeWindow = probes.filter((p) => tFail && p.t >= tFail);

  // RTO: first probe (after failure) that starts a run of `sustainedOk`
  // consecutive successes served by the standby region.
  let rtoMs = null;
  let firstOkMs = null;
  const standbyRegionName = CFG.mode === 'sim' ? 'us-west-2' : CFG.standbyRegion;
  for (let i = 0; i < failoverProbeWindow.length; i++) {
    const window = failoverProbeWindow.slice(i, i + CFG.sustainedOk);
    if (window.length < CFG.sustainedOk) break;
    if (window.every((p) => p.ok && p.region === standbyRegionName)) {
      rtoMs = failoverProbeWindow[i].t - tFail;
      break;
    }
  }
  const firstOk = failoverProbeWindow.find((p) => p.ok);
  if (firstOk) firstOkMs = firstOk.t - tFail;

  // RPO: among writes ACKED before the failure, find those missing from the
  // standby at failover time (first snapshot taken >= 2s after the failure,
  // when the dead region has stopped shipping). The data-loss window is the
  // failure time minus the ack time of the newest write that DID survive.
  const survivorSnapshot =
    standbySnapshots.find((s) => tFail && s.t >= tFail + 2000)
    ?? standbySnapshots.at(-1)
    ?? { t: null, seqs: standbySeqs };
  const ackedPreFail = writes.filter((w) => w.tAck && tFail && w.tAck < tFail);
  const lost = ackedPreFail.filter((w) => !survivorSnapshot.seqs.has(w.seq));
  const survivors = ackedPreFail.filter((w) => survivorSnapshot.seqs.has(w.seq));
  const newestSurvivor = survivors.at(-1);
  const rpoMs = tFail && newestSurvivor ? tFail - newestSurvivor.tAck : null;

  // Writes lost at failover but recovered by catch-up replication after the
  // primary was restored (present in the FINAL inventory).
  const recoveredAfterRestore = lost.filter((w) => standbySeqs.has(w.seq)).length;

  // Write-availability gap: acked-write timeline hole around the failover.
  const failedWrites = writes.filter((w) => w.error && tFail && w.tSent >= tFail);
  const firstWriteAfterFail = writes.find((w) => w.tAck && w.tAck > tFail);
  const writeGapMs = firstWriteAfterFail ? firstWriteAfterFail.tAck - tFail : null;

  // Failback (if the primary was restored during the run): time from restore
  // to sustained probes served by the primary again.
  let failbackMs = null;
  const restoreEvent = events.find((e) => e.name === 'primary_restored');
  if (restoreEvent) {
    const primaryName = CFG.mode === 'sim' ? 'us-east-1' : CFG.primaryRegion;
    const post = probes.filter((p) => p.t >= restoreEvent.t);
    for (let i = 0; i < post.length; i++) {
      const window = post.slice(i, i + CFG.sustainedOk);
      if (window.length < CFG.sustainedOk) break;
      if (window.every((p) => p.ok && p.region === primaryName)) {
        failbackMs = post[i].t - restoreEvent.t;
        break;
      }
    }
  }

  return {
    tFail,
    rtoMs,
    firstOkAfterFailMs: firstOkMs,
    rpoMs,
    lostWrites: lost.length,
    recoveredAfterRestore,
    ackedPreFailWrites: ackedPreFail.length,
    failedWritesDuringOutage: failedWrites.length,
    writeAvailabilityGapMs: writeGapMs,
    failbackMs,
    totalProbes: probes.length,
    totalWrites: writes.length,
  };
}

function printSummary(r) {
  const fmt = (ms) => (ms === null ? 'n/a' : `${(ms / 1000).toFixed(1)}s`);
  console.log('\n================ FAILOVER TEST RESULTS ================');
  console.log(`  mode                      ${CFG.mode}`);
  console.log(`  RTO (sustained recovery)  ${fmt(r.rtoMs)}`);
  console.log(`  first OK after failure    ${fmt(r.firstOkAfterFailMs)}`);
  console.log(`  RPO (data-loss window)    ${fmt(r.rpoMs)}`);
  console.log(`  lost writes at failover   ${r.lostWrites} of ${r.ackedPreFailWrites} acked pre-failure (${r.recoveredAfterRestore} recovered by catch-up after restore)`);
  console.log(`  write availability gap    ${fmt(r.writeAvailabilityGapMs)}`);
  console.log(`  failback after restore    ${fmt(r.failbackMs)}`);
  console.log('=======================================================');
}
