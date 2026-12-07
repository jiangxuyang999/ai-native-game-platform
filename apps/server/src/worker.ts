import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { readPlayerAsset } from './assets/player.ts';
import { log } from './config.ts';
import { db } from './db.ts';
import { stageArtifact } from './game-artifact.ts';
import { liveModelFromEnv } from './generation/live.ts';
import { runNextJob } from './generation/runner.ts';

// Configure once before exposing readiness. The live factory requires GENERATION_MODE=live.
const live = liveModelFromEnv();
const stop = new AbortController();
const { signal } = stop;
let lastHeartbeat = 0;
let queueReady = false;
const pause = (ms: number) => sleep(ms, undefined, { signal }).catch(() => {});

async function heartbeat(): Promise<void> {
  let unavailable = false;
  while (!signal.aborted) {
    try {
      await db.query(`INSERT INTO service_heartbeats (service) VALUES ('worker')
        ON CONFLICT (service) DO UPDATE SET seen_at = now()`);
      lastHeartbeat = Date.now();
      unavailable = false;
    } catch {
      lastHeartbeat = 0;
      if (!unavailable) log('worker', 'heartbeat_unavailable');
      unavailable = true;
    }
    await pause(2_000);
  }
}

async function poll(): Promise<void> {
  const deps = {
    pool: db, readPlayerAsset, stageArtifact, live, signal,
    onQueueReady() {
      if (!queueReady && !signal.aborted) log('worker', 'queue_ready');
      queueReady = true;
    },
    report: (event: string, fields: Record<string, unknown>) => log('worker', event, fields),
  };
  let unavailable = false;
  while (!signal.aborted) {
    try {
      const processed = await runNextJob(deps);
      unavailable = false;
      if (!processed) await pause(600);
    } catch {
      queueReady = false;
      if (!unavailable && !signal.aborted) log('worker', 'queue_unavailable');
      unavailable = true;
      await pause(2_000);
    }
  }
}

const server = createServer((req, res) => {
  const healthy = !signal.aborted && queueReady && Date.now() - lastHeartbeat < 7_000;
  const healthRequest = req.method === 'GET' && req.url === '/health';
  res.writeHead(healthRequest ? (healthy ? 200 : 503) : 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ ok: healthRequest && healthy }));
});
server.listen(Number(process.env.WORKER_PORT ?? 3001), '127.0.0.1');
const loops = Promise.all([heartbeat(), poll()]);
for (const name of ['SIGTERM', 'SIGINT'] as const) process.once(name, () => {
  if (signal.aborted) return;
  stop.abort();
  server.close();
  void loops.finally(() => db.end()).catch(() => { process.exitCode = 1; });
});
