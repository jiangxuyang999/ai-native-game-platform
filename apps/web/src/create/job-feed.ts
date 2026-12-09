import { CreateError, createError, isActive, parseJobDetail, readJob } from './create-api.ts';
import type { JobDetail } from './create-api.ts';

export type FeedPhase = 'loading' | 'connecting' | 'live' | 'recovering' | 'paused' | 'inaccessible' | 'ended';
export type Observation = { jobId: string; phase: FeedPhase; detail?: JobDetail; error?: CreateError };
type Source = EventTarget & { close(): void };
type FeedIO = {
  snapshot: typeof readJob;
  connect: (jobId: string, after: number) => Source;
  wait: (ms: number, run: () => void) => () => void;
};
const browserIO: FeedIO = {
  snapshot: readJob,
  // A relative, same-origin EventSource sends the session cookie. No token in the URL.
  connect: (id, after) => new EventSource(`/api/jobs/${id}/events?after=${after}`),
  wait: (ms, run) => { const timer = window.setTimeout(run, ms); return () => window.clearTimeout(timer); },
};
const cursor = (job: JobDetail) => job.events.at(-1)?.seq ?? 0;
const badFrame = () => new CreateError('BAD_RESPONSE', '制作记录不完整，将以任务快照核对。');

/** Commit the cursor only along with a fully parsed frame. Overlapping replay never rewrites a row. */
export function appendJobFrame(current: JobDetail, data: unknown, lastEventId: string): JobDetail {
  if (!isActive(current.status)) return current;
  if (typeof data !== 'string' || !/^\d{1,16}$/u.test(lastEventId)) throw badFrame();
  let value: unknown;
  try { value = JSON.parse(data); } catch { throw badFrame(); }
  const batch = parseJobDetail(current.jobId, value, 'delta');
  const id = Number(lastEventId), previous = cursor(current), tail = batch.events.at(-1)?.seq;
  if (!Number.isSafeInteger(id) || batch.mode !== current.mode ||
      (tail === undefined ? id > previous : id !== tail)) throw badFrame();
  if (id < previous || (id === previous && isActive(batch.status) &&
      (tail !== undefined || (current.status === 'running' && batch.status === 'pending')))) return current;
  const fresh = batch.events.filter(event => event.seq > previous);
  // Empty frames can carry a stage transition, a draft receipt or a failure at the same cursor.
  return { ...batch, events: fresh.length ? current.events.concat(fresh) : current.events };
}

/** One owner/selection, one GET or stream at a time. Contains no submission or publication path. */
export function observeJob(jobId: string, notify: (state: Observation) => void, io: FeedIO = browserIO) {
  let detail: JobDetail | undefined;
  let phase: FeedPhase = 'loading';
  let closed = false, mayResume = true, recoveryReads = 0;
  let read: AbortController | undefined;
  let source: Source | undefined, detach: (() => void) | undefined, cancelWait: (() => void) | undefined;

  function emit(next: FeedPhase, error?: CreateError) {
    if (closed) return;
    phase = next;
    notify({ jobId, phase, detail, error });
  }
  function disconnect() {
    const old = source;
    source = undefined; // Invalidate already queued callbacks, even if a new stream has opened.
    detach?.(); detach = undefined;
    old?.close();
  }
  function recover(error: CreateError, tryStream: boolean) {
    disconnect();
    if (closed) return;
    // One direct resume at the accepted cursor. On persistent failure use at most three
    // recovery GETs (1/2/4 s) per selection/manual retry, including snapshot read failures.
    const resume = tryStream && mayResume && detail !== undefined;
    if (!resume && recoveryReads >= 3) { emit('paused', error); return; }
    if (resume) mayResume = false;
    const ms = resume ? 750 : 1_000 * 2 ** recoveryReads++;
    emit('recovering', error);
    if (closed) return;
    cancelWait = io.wait(ms, () => {
      cancelWait = undefined;
      if (!closed) { if (resume) listen(); else void snapshot(); }
    });
  }
  function listen() {
    if (closed || !detail || !isActive(detail.status)) return;
    emit('connecting');
    if (closed) return;
    let pipe: Source;
    try { pipe = io.connect(jobId, cursor(detail)); }
    catch { recover(new CreateError('STREAM_UNAVAILABLE', '实时连接暂不可用。'), false); return; }
    source = pipe;
    const active = () => !closed && source === pipe;
    // A server that never opens a stream is also a connection failure. Once opened,
    // silence is valid: no watchdog polling, no idle timeout, no estimated progress.
    const cancelHandshake = io.wait(15_000, () => {
      if (active()) recover(new CreateError('STREAM_TIMEOUT', '等待实时连接超时。'), false);
    });
    const opened = () => { if (active()) { cancelHandshake(); emit('live'); } };
    const lost = () => {
      if (active()) recover(new CreateError('STREAM_LOST', '实时连接已中断。'), true);
    };
    const received = (event: Event) => {
      if (!active()) return;
      cancelHandshake();
      const frame = event as MessageEvent<unknown>;
      const before = detail!;
      try {
        if (typeof location !== 'undefined' && frame.origin !== location.origin) throw badFrame();
        detail = appendJobFrame(before, frame.data, frame.lastEventId);
      } catch (cause) { recover(createError(cause), false); return; }
      // An open/identical first frame is not progress: a flapping endpoint cannot reset the budget.
      if (cursor(detail) > cursor(before) || detail.status !== before.status || detail.stage !== before.stage) mayResume = true;
      if (!isActive(detail.status)) { disconnect(); emit('ended'); }
      else emit('live');
    };
    pipe.addEventListener('open', opened);
    pipe.addEventListener('job', received);
    pipe.addEventListener('error', lost);
    detach = () => {
      cancelHandshake();
      pipe.removeEventListener('open', opened);
      pipe.removeEventListener('job', received);
      pipe.removeEventListener('error', lost);
    };
  }
  async function snapshot() {
    if (closed) return;
    const op = new AbortController();
    read = op;
    try {
      const next = await io.snapshot(jobId, op.signal);
      if (closed || read !== op) return;
      if (!detail || cursor(next) >= cursor(detail)) detail = next;
      if (isActive(detail.status)) listen(); else emit('ended');
    } catch (cause) {
      if (closed || read !== op) return;
      const error = createError(cause);
      if (error.status === 401 || error.status === 403 || error.status === 404) {
        detail = undefined;
        emit('inaccessible', error);
      } else recover(error, false);
    } finally { if (read === op) read = undefined; }
  }
  emit('loading');
  void snapshot();
  return {
    retry() {
      if (closed || (phase !== 'paused' && phase !== 'inaccessible')) return;
      mayResume = true; recoveryReads = 0;
      emit('loading'); void snapshot();
    },
    close() {
      closed = true;
      cancelWait?.(); cancelWait = undefined;
      read?.abort(); read = undefined;
      disconnect();
    },
  };
}
