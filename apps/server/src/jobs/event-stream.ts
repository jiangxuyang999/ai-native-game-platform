import { once } from 'node:events';
import type { FastifyInstance } from 'fastify';
import { requireUser, requestDigest } from '../auth/session.ts';
import { sendAuthError as fail } from '../auth/http.ts';
import { gameIdLooksValid } from '../game-artifact.ts';
import { readOwnedJob } from './details.ts';
import { JobWakeups } from './wakeup.ts';

export function resumeCursor(after: unknown, lastEventId: unknown): number | undefined {
  const parse = (x: unknown) => x === undefined ? 0 : typeof x === 'string' && /^(?:0|[1-9]\d{0,9})$/u.test(x) && Number(x) <= 2147483647 ? Number(x) : -1;
  const a = parse(after), b = parse(lastEventId);
  return a < 0 || b < 0 ? undefined : Math.max(a, b);
}

export function registerJobStream(api: FastifyInstance): void {
  const hub = new JobWakeups(), clients = new Map<() => void, string>();
  api.addHook('preClose', async () => { for (const stop of [...clients.keys()]) stop(); await hub.close(); });
  api.get<{ Params: { jobId: string }; Querystring: { after?: string } }>('/api/jobs/:jobId/events', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return reply;
    const jobId = req.params.jobId, digest = requestDigest(req)!;
    const after = resumeCursor(req.query.after, req.headers['last-event-id']);
    if (after === undefined) return fail(req, reply, 400, 'INVALID_EVENT_CURSOR', '制作记录的位置无效。');
    if (!gameIdLooksValid(jobId)) return fail(req, reply, 404, 'JOB_NOT_FOUND', '找不到这项创作任务。');
    if (clients.size >= 96 || Array.from(clients.values()).filter(owner => owner === user.id).length >= 4) {
      reply.header('Retry-After', '5');
      return fail(req, reply, 429, 'STREAM_CAPACITY', '打开的直播间过多，请稍后重连。');
    }
    const res = reply.raw, lifetime = new AbortController();
    let pending = true, reading = false, live = false, closed = false, cursor = after, signature = '';
    let unwatch: (() => void) | undefined, beat: NodeJS.Timeout | undefined;
    const cleanup = () => {
      if (closed) return;
      closed = true; lifetime.abort(); if (beat) clearInterval(beat); unwatch?.(); clients.delete(stop);
      res.off('close', cleanup); res.off('error', cleanup);
    };
    const stop = () => { cleanup(); if (live && !res.writableEnded && !res.destroyed) res.end(); };
    clients.set(stop, user.id); res.once('close', cleanup); res.once('error', cleanup);
    const send = async (chunk: string) => {
      if (!closed && !res.write(chunk)) await once(res, 'drain', { signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(8000)]) });
    };
    async function output(row: NonNullable<Awaited<ReturnType<typeof readOwnedJob>>>, keepalive = false) {
      if (closed) return;
      const { detail, highWater } = row;
      // Update the cursor only from a single authorised DB snapshot, never from NOTIFY.
      if (highWater < cursor) { stop(); return; }
      const next = `${detail.status}:${detail.stage}`;
      if (detail.events.length || next !== signature) {
        await send(`id: ${highWater}\nevent: job\ndata: ${JSON.stringify(detail)}\n\n`);
        cursor = highWater; signature = next;
      } else if (keepalive) await send(': keepalive\n\n');
      if (detail.status === 'succeeded' || detail.status === 'failed') stop();
    }
    async function pump(keepalive = false) {
      pending = true;
      if (!live || closed || reading) return;
      reading = true;
      try {
        do {
          pending = false;
          const row = await readOwnedJob(jobId, user!.id, digest, cursor);
          if (!row) { stop(); return; }
          await output(row, keepalive); keepalive = false;
        } while (pending && !closed);
      } catch { stop(); } finally { reading = false; }
    }
    try {
      unwatch = hub.watch(jobId, () => { void pump(); });
      await hub.listen(); // subscribe before snapshot; commits during setup are coalesced/re-read
      const first = await readOwnedJob(jobId, user.id, digest, cursor);
      if (closed) return reply;
      if (!first) { cleanup(); return fail(req, reply, 404, 'JOB_NOT_FOUND', '找不到这项创作任务。'); }
      if (cursor > first.highWater) { cleanup(); return fail(req, reply, 409, 'EVENT_CURSOR_AHEAD', '记录位置已失效，请重新打开制作单。'); }
      reply.hijack(); live = true; reading = true;
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
      res.flushHeaders(); await send('retry: 1500\n\n'); await output(first); reading = false;
      if (!closed) {
        beat = setInterval(() => { void hub.listen(); void pump(true); }, 8000); beat.unref();
        if (pending) void pump();
      }
      return reply;
    } catch (error) { stop(); if (!live) throw error; return reply; }
  });
}
