import { createServer } from 'node:http';
import { log } from './config.ts';
import { db } from './db.ts';

let lastHeartbeat = 0;
let stopping = false;
let wasReady = false;
let timer: NodeJS.Timeout | undefined;
let cycle: Promise<void>;

async function tick(): Promise<void> {
  try {
    await db.query(`INSERT INTO service_heartbeats (service) VALUES ('worker')
      ON CONFLICT (service) DO UPDATE SET seen_at = now()`);
    lastHeartbeat = Date.now();
    if (!wasReady) log('worker', 'heartbeat_ready');
    wasReady = true;
  } catch {
    if (wasReady || lastHeartbeat === 0) log('worker', 'heartbeat_unavailable');
    wasReady = false;
  } finally {
    if (!stopping) timer = setTimeout(() => { cycle = tick(); }, 2000);
  }
}

const server = createServer((req, res) => {
  const ready = !stopping && Date.now() - lastHeartbeat < 7000;
  res.writeHead(req.url === '/health' ? (ready ? 200 : 503) : 404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: ready && req.url === '/health' }));
});
server.listen(Number(process.env.WORKER_PORT ?? 3001), '127.0.0.1');
cycle = tick();

for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => {
  stopping = true;
  clearTimeout(timer);
  server.close();
  void cycle.then(() => db.end()).catch(() => { process.exitCode = 1; });
});
