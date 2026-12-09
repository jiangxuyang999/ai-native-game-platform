// Observe *the creator page's* native EventSource, before pressing Submit. Never open an extra
// subscriber, route/fulfil a request, or promote a REST/DB snapshot to wire evidence.
import { setTimeout as delay } from 'node:timers/promises';
import { check, isId, sha } from './submission-common.mjs';
const atom = v => typeof v === 'string' && /^[a-z][a-z0-9_-]{0,31}$/iu.test(v);
const stable = v => v === undefined || v === null ? 'null' : Array.isArray(v) ? `[${v.map(stable)}]` :
  typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v);
export function eventFact(e) {
  check(e && Number.isInteger(e.seq) && e.seq > 0 && atom(e.stage) && atom(e.role) && atom(e.outcome) && typeof e.summary === 'string' &&
    Number.isInteger(e.elapsedMs) && e.elapsedMs >= 0, 'invalid job event fields');
  const { seq, stage, role, outcome, elapsedMs } = e;
  // Compare full handoff contents without copying prompt text, free text, object keys or future private fields into the receipt.
  return { seq, stage, role, outcome, elapsedMs, payloadSha256: sha(stable([e.summary, e.inputSummary, e.outputSummary])) };
}
export function wireFrame({ eventName, eventId, data }, jobId, after) {
  check(eventName === 'job' && /^\d{1,10}$/u.test(eventId) && typeof data === 'string' && Buffer.byteLength(data) <= 1_048_576, 'unexpected job SSE frame');
  let v; try { v = JSON.parse(data); } catch { check(false, 'invalid job SSE JSON'); }
  check(v?.jobId === jobId && v.mode === 'demo' && ['pending', 'running', 'succeeded', 'failed'].includes(v.status) && Array.isArray(v.events) && v.events.length <= 256,
    'SSE frame is not a bounded delta for the submitted job');
  const events = v.events.map(eventFact), cursor = Number(eventId);
  check(cursor >= after && (events.length ? cursor === events.at(-1).seq : cursor === after) && events.every((e, i) => e.seq > (i ? events[i - 1].seq : after)),
    'SSE cursor is not consistent with ordered event rows');
  if (v.status === 'succeeded') check(isId(v.gameId) && isId(v.versionId), 'SSE success frame lacks the actual draft identity');
  return { cursor, status: v.status, events, ...(v.status === 'succeeded' ? { gameId: v.gameId, versionId: v.versionId } : {}) };
}
export async function observeCreatorStream(page, web) {
  const cdp = await page.context().newCDPSession(page), connections = new Map(); let error;
  // Read only URL origin, pathname, numeric cursor, MIME and status. No request headers, URL strings or bodies are logged.
  cdp.on('Network.responseReceived', ({ requestId, type, response }) => {
    try {
      const u = new URL(response.url), match = /^\/api\/jobs\/([\w-]{1,80})\/events$/u.exec(u.pathname);
      if (type !== 'EventSource' || u.origin !== web || !match || response.status !== 200 || response.mimeType.split(';')[0] !== 'text/event-stream') return;
      const after = u.searchParams.get('after') ?? '0';
      check([...u.searchParams.keys()].every(k => k === 'after') && /^\d{1,10}$/u.test(after) && connections.size < 16, 'unexpected SSE query or reconnect budget');
      connections.set(requestId, { jobId: match[1], after: Number(after), batches: [] });
    } catch (e) { error = e; }
  });
  cdp.on('Network.eventSourceMessageReceived', msg => {
    const conn = connections.get(msg.requestId);
    if (!conn || msg.eventName !== 'job' || error) return;
    try {
      check(conn.batches.length < 256, 'SSE exceeds capture budget');
      conn.batches.push(wireFrame(msg, conn.jobId, conn.batches.at(-1)?.cursor ?? conn.after));
    } catch (e) { error = e; }
  });
  await cdp.send('Network.enable');
  return {
    async evidence(job, persisted) {
      for (let i = 0; i < 25 && !error && ![...connections.values()].some(c => c.jobId === job.jobId && c.batches.some(b => b.status === 'succeeded')); i++) await delay(80);
      if (error) throw error;
      const seen = [...connections.values()].filter(c => c.jobId === job.jobId), batches = seen.flatMap(c => c.batches);
      check(seen.length && batches.some(b => b.status === 'succeeded' && b.gameId === job.gameId && b.versionId === job.versionId),
        'no terminal job frame from the creator UI EventSource; a finished REST snapshot or recorder-side subscriber does not count');
      const seqs = new Set();
      for (const b of batches) for (const e of b.events) {
        check(stable(e) === stable(persisted.find(p => p.seq === e.seq)), 'SSE content differs from the same PostgreSQL event'); seqs.add(e.seq);
      }
      check(persisted.length > 0 && persisted.every((e, i) => e.seq === i + 1), 'persisted event sequence has a gap');
      const deliveredSeqs = [...seqs].sort((a, b) => a - b);
      check(deliveredSeqs.length >= 3 && ['build', 'validate', 'store'].every(stage => persisted.some(e => seqs.has(e.seq) && e.stage === stage && e.outcome === 'ok')),
        'the actual SSE did not carry build/review/store rows for the handoff; do not substitute polling or slow the worker');
      return { transport: 'EventSource', eventName: 'job', contentType: 'text/event-stream', status: 200, connections: seen.length,
        batches: batches.length, deliveredSeqs, terminalCursor: batches.find(b => b.status === 'succeeded').cursor };
    }, close: () => cdp.detach(),
  };
}
