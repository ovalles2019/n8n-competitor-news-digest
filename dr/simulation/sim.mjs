// Local two-region failover simulation.
//
// Faithfully models the DR-relevant behavior of the AWS architecture so the
// failover test harness (dr/failover-test/measure.mjs) can be exercised
// end-to-end without a cloud account, using REAL Route 53 timing parameters:
//
//   "us-east-1"  :8301   region stack (health + state store)
//   "us-west-2"  :8302   region stack (health + state store)
//   replication          async, bidirectional, lag ~ N(mean 800ms, jitter)
//                        — models DynamoDB Global Tables (~1s typical)
//   "route53"    :8300   failover router: health checks on the PRIMARY's
//                        regional endpoint every 10s ("fast" checks),
//                        3 consecutive failures => resolve to standby;
//                        clients honor a 60s DNS TTL (worst-case cache)
//   control      :8309   chaos API: POST /chaos/fail-primary | /chaos/restore
//
// The same harness runs against the real deployment with --mode aws; this
// simulation exists so the measured numbers in dr/TEST-REPORT.md can be
// reproduced by anyone with `node sim.mjs`.

import http from 'node:http';

const CFG = {
  primaryPort: 8301,
  standbyPort: 8302,
  routerPort: 8300,
  controlPort: 8309,
  replicationMeanMs: Number(process.env.SIM_REPL_MEAN_MS ?? 800),
  replicationJitterMs: Number(process.env.SIM_REPL_JITTER_MS ?? 400),
  healthIntervalMs: Number(process.env.SIM_HC_INTERVAL_MS ?? 10_000),
  healthFailureThreshold: Number(process.env.SIM_HC_THRESHOLD ?? 3),
  healthTimeoutMs: 4_000,
  dnsTtlMs: Number(process.env.SIM_DNS_TTL_MS ?? 60_000),
};

function log(msg, extra = {}) {
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));
}

// ---------------------------------------------------------------------------
// Region stack: /health, POST /items, GET /items/latest — plus async
// replication of writes to its peer (last-writer-wins, like global tables).
// ---------------------------------------------------------------------------

class Region {
  constructor(name, port) {
    this.name = name;
    this.port = port;
    this.store = new Map(); // seq -> { seq, tAck, writtenIn }
    this.failed = false;
    this.peer = null;
    this.sockets = new Set();
    this.pendingReplication = new Map(); // seq -> timer
  }

  replicateOut(item) {
    const lag = Math.max(
      50,
      CFG.replicationMeanMs + (Math.random() * 2 - 1) * CFG.replicationJitterMs,
    );
    const timer = setTimeout(() => {
      this.pendingReplication.delete(item.seq);
      this.peer.store.set(item.seq, { ...item, replicatedAt: Date.now() });
    }, lag);
    this.pendingReplication.set(item.seq, timer);
  }

  start() {
    this.server = http.createServer((req, res) => {
      if (this.failed) {
        // Regional outage: connections die, no graceful 500s.
        req.socket.destroy();
        return;
      }
      const url = new URL(req.url, `http://localhost:${this.port}`);

      if (req.method === 'GET' && url.pathname === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ healthy: true, region: this.name }));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/items') {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          if (this.failed) { req.socket.destroy(); return; }
          const { seq } = JSON.parse(body);
          const item = { seq, tAck: Date.now(), writtenIn: this.name };
          this.store.set(seq, item);
          this.replicateOut(item);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, region: this.name, seq }));
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/items/latest') {
        let latest = null;
        for (const item of this.store.values()) {
          if (!latest || item.seq > latest.seq) latest = item;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ region: this.name, count: this.store.size, latest }));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/items/seqs') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ region: this.name, seqs: [...this.store.keys()] }));
        return;
      }

      res.writeHead(404);
      res.end();
    });

    this.server.on('connection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
      if (this.failed) s.destroy();
    });

    this.server.listen(this.port, () => log(`region up`, { region: this.name, port: this.port }));
  }

  fail() {
    this.failed = true;
    for (const s of this.sockets) s.destroy();
    // A down region stops replicating: writes it acked but had not yet
    // shipped are STRANDED there until the region recovers — exactly the
    // window that shows up as measured RPO on the standby side.
    for (const timer of this.pendingReplication.values()) clearTimeout(timer);
    log('REGION FAILED (chaos)', {
      region: this.name,
      strandedUnreplicatedWrites: this.pendingReplication.size,
    });
  }

  restore() {
    this.failed = false;
    // Catch-up replication after recovery (as DynamoDB global tables do).
    const stranded = [...this.pendingReplication.keys()];
    this.pendingReplication.clear();
    for (const seqNum of stranded) this.replicateOut(this.store.get(seqNum));
    log('region restored', { region: this.name, drainingWrites: stranded.length });
  }
}

const primary = new Region('us-east-1', CFG.primaryPort);
const standby = new Region('us-west-2', CFG.standbyPort);
primary.peer = standby;
standby.peer = primary;
primary.start();
standby.start();

// ---------------------------------------------------------------------------
// Route 53 model: endpoint health checker + failover resolution + client TTL
// ---------------------------------------------------------------------------

const healthState = {
  consecutiveFailures: 0,
  consecutiveSuccesses: 0,
  primaryHealthy: true, // health-checker verdict (not ground truth)
};

async function runHealthCheck() {
  let ok = false;
  try {
    const res = await fetch(`http://localhost:${CFG.primaryPort}/health`, {
      signal: AbortSignal.timeout(CFG.healthTimeoutMs),
    });
    ok = res.ok;
  } catch {
    ok = false;
  }

  if (ok) {
    healthState.consecutiveSuccesses += 1;
    healthState.consecutiveFailures = 0;
    if (!healthState.primaryHealthy && healthState.consecutiveSuccesses >= CFG.healthFailureThreshold) {
      healthState.primaryHealthy = true;
      log('ROUTE53: primary health check RECOVERED — failing back');
    }
  } else {
    healthState.consecutiveFailures += 1;
    healthState.consecutiveSuccesses = 0;
    log('route53 health check failed', { consecutive: healthState.consecutiveFailures });
    if (healthState.primaryHealthy && healthState.consecutiveFailures >= CFG.healthFailureThreshold) {
      healthState.primaryHealthy = false;
      log('ROUTE53: primary marked UNHEALTHY — failover record now answers standby');
    }
  }
}
setInterval(runHealthCheck, CFG.healthIntervalMs);

// Client-side DNS cache: re-resolve only after TTL expiry (worst case: the
// client cached the primary's answer the instant before the outage).
const dnsCache = { target: null, resolvedAt: 0 };

function resolveTarget() {
  const now = Date.now();
  if (!dnsCache.target || now - dnsCache.resolvedAt > CFG.dnsTtlMs) {
    dnsCache.target = healthState.primaryHealthy ? primary : standby;
    dnsCache.resolvedAt = now;
    log('dns resolved', { answer: dnsCache.target.name });
  }
  return dnsCache.target;
}

const router = http.createServer((req, res) => {
  const target = resolveTarget();
  const proxy = http.request(
    { host: 'localhost', port: target.port, path: req.url, method: req.method, headers: req.headers, timeout: 5000 },
    (upstream) => {
      res.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(res);
    },
  );
  proxy.on('error', () => { res.writeHead(502); res.end('{"error":"upstream unreachable"}'); });
  proxy.on('timeout', () => proxy.destroy(new Error('timeout')));
  req.pipe(proxy);
});
router.listen(CFG.routerPort, () => log('router (route53 model) up', { port: CFG.routerPort, ttlMs: CFG.dnsTtlMs }));

// ---------------------------------------------------------------------------
// Chaos control API
// ---------------------------------------------------------------------------

const control = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/chaos/fail-primary') {
    primary.fail();
    res.writeHead(200); res.end('{"ok":true}');
    return;
  }
  if (req.method === 'POST' && req.url === '/chaos/restore') {
    primary.restore();
    res.writeHead(200); res.end('{"ok":true}');
    return;
  }
  if (req.method === 'GET' && req.url === '/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      primaryFailed: primary.failed,
      routerAnswer: healthState.primaryHealthy ? primary.name : standby.name,
      primaryItems: primary.store.size,
      standbyItems: standby.store.size,
    }));
    return;
  }
  res.writeHead(404); res.end();
});
control.listen(CFG.controlPort, () => log('chaos control up', { port: CFG.controlPort }));
