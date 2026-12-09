// Tap the game's real speaker connections. No mic/desktop devices, fetched tracks, oscillator
// injection, gain changes, AudioContext.resume(), replacement soundtrack or post-hoc looping.
import { spawnSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { FAMILIES, FPS, ROOT, check, hashFile, sha } from './submission-common.mjs';
export const RATE = 48000, sampleBytes = 4; // stereo s16le
export const clock = () => performance.timeOrigin + performance.now();
export const isAudibleScene = id => ['preview', 'play', ...Object.keys(FAMILIES)].includes(id);
const binding = '__starportRecordingAudioPacket', control = '__starportRecordingSpeakerTap';

function install({ binding, control }) {
  if (globalThis[control] || !globalThis.AudioNode || !globalThis.MediaRecorder) return;
  const proto = AudioNode.prototype, connect = proto.connect, disconnect = proto.disconnect;
  const contexts = new Map(), pending = new Set(); let armed = true;
  const now = () => performance.timeOrigin + performance.now();
  const send = payload => globalThis[binding](payload);
  const stop = bus => { const r = bus.take; bus.take = null; if (r && r.state !== 'inactive') r.stop(); };
  function start(ctx, bus) {
    if (!armed || bus.take || ctx.state !== 'running') return;
    const r = new MediaRecorder(bus.tap.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 160000 });
    const id = [...crypto.getRandomValues(new Uint8Array(12))].map(v => v.toString(16).padStart(2, '0')).join('');
    bus.take = r; let n = 0, ended, stoppedAt;
    const complete = new Promise(ok => { ended = ok; }); pending.add(complete);
    let chain = send({ op: 'begin', id, at: now() });
    const end = () => { stoppedAt ??= now(); };
    bus.end = end;
    r.ondataavailable = ({ data }) => {
      if (!data.size) return;
      chain = chain.then(async () => { const bytes = new Uint8Array(await data.arrayBuffer()); let s = '';
        for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
        await send({ op: 'chunk', id, n: n++, bytes: btoa(s) }); });
    };
    r.onstop = () => { end(); void chain.then(() => send({ op: 'end', id, at: stoppedAt, chunks: n })).catch(() => {}).finally(() => { pending.delete(complete); ended(); }); };
    r.onerror = () => { void send({ op: 'bad', id }).catch(() => {}); };
    r.start(200);
  }
  function get(ctx) {
    let bus = contexts.get(ctx); if (bus) return bus;
    bus = { tap: ctx.createMediaStreamDestination(), edges: new WeakMap(), take: null }; contexts.set(ctx, bus);
    ctx.addEventListener('statechange', () => { try { if (ctx.state === 'running') start(ctx, bus); else { bus.end?.(); stop(bus); } } catch { void send({ op: 'bad' }); } });
    return bus;
  }
  proto.connect = function(...args) {
    const result = Reflect.apply(connect, this, args); // always preserve the application's original connection and return value
    if (args[0] === this.context.destination && typeof this.context.createMediaStreamDestination === 'function') try {
      const ctx = this.context, bus = get(ctx), output = args[1] ?? 0, edges = bus.edges.get(this) ?? new Set();
      if (!edges.has(output)) { Reflect.apply(connect, this, [bus.tap, output, 0]); edges.add(output); bus.edges.set(this, edges); }
      start(ctx, bus);
    } catch { void send({ op: 'bad' }).catch(() => {}); }
    return result;
  };
  proto.disconnect = function(...args) {
    const result = Reflect.apply(disconnect, this, args), bus = contexts.get(this.context), edges = bus?.edges.get(this);
    if (!edges) return result;
    if (!args.length) edges.clear(); else if (typeof args[0] === 'number') edges.delete(args[0]);
    else if (args[0] === this.context.destination) try {
      Reflect.apply(disconnect, this, [bus.tap, ...args.slice(1)]); if (args.length === 1) edges.clear(); else edges.delete(args[1]);
    } catch { void send({ op: 'bad' }).catch(() => {}); }
    return result;
  };
  let loops = 0;
  if (globalThis.AudioBufferSourceNode) {
    const p = AudioBufferSourceNode.prototype, startSource = p.start;
    p.start = function(...args) { const result = Reflect.apply(startSource, this, args);
      if (armed && this.loop && this.buffer?.duration > 1 && contexts.has(this.context)) loops++; return result; };
  }
  Object.defineProperty(globalThis, control, { value: {
    loops: () => loops,
    runningContexts: () => [...contexts.keys()].filter(ctx => ctx.state === 'running').length,
    arm() { loops = 0; armed = true; for (const [ctx, bus] of contexts) start(ctx, bus); },
    async cut() { armed = false; for (const bus of contexts.values()) { bus.end?.(); stop(bus); } await Promise.all([...pending]); },
  } });
}
export class SpeakerCapture {
  sessions = new Map(); tracks = new Map(); cuts = new Map(); error = false;
  constructor(dir) { this.dir = dir; }
  async attach(page) {
    await page.exposeBinding(binding, ({ page: origin, frame }, p) => {
      try {
        const active = this.sessions.get(origin); if (!active) return;
        check(p && p.op !== 'bad' && /^[0-9a-f]{24}$/u.test(p.id), 'invalid speaker capture');
        if (p.op === 'begin') {
          check(!this.tracks.has(p.id) && active.tracks.length < 24 && Number.isFinite(p.at), 'invalid speaker track start');
          const track = { host: frame === origin.mainFrame(), file: join(this.dir, `speaker-${p.id}.webm`), start: p.at + active.offset, bytes: 0, chunks: 0, active };
          writeFileSync(track.file, '', { flag: 'wx' }); this.tracks.set(p.id, track); active.tracks.push(track);
        } else {
          const t = this.tracks.get(p.id); if (!t || t.active !== active) return;
          if (p.op === 'chunk') {
            check(p.n === t.chunks && typeof p.bytes === 'string' && p.bytes.length <= 4_000_000, 'invalid speaker packet');
            const b = Buffer.from(p.bytes, 'base64'); t.bytes += b.length; t.chunks++;
            check(t.bytes <= 12_000_000 && b.length > 0, 'speaker capture too large'); appendFileSync(t.file, b);
          } else { check(p.op === 'end' && p.chunks === t.chunks && Number.isFinite(p.at), 'invalid final speaker packet'); t.end = p.at + active.offset; }
        }
      } catch { this.error = true; } // never print binding input, browser errors or PCM
    });
    await page.addInitScript(install, { binding, control });
  }
  async begin(page, id) {
    const before = clock(), browser = await page.evaluate(() => performance.timeOrigin + performance.now()), after = clock();
    const offset = (before + after) / 2 - browser;
    check(after - before < 150 && Math.abs(offset) < 1000 && !this.sessions.has(page), 'cannot align browser/recorder clocks');
    const cut = { id, offset, tracks: [] }; this.sessions.set(page, cut); this.cuts.set(id, cut);
    for (const f of page.frames()) await f.evaluate(k => globalThis[k]?.arm(), control);
  }
  decision(page) { const c = this.sessions.get(page); check(c && !c.decision, 'audio scene missing title decision'); c.decision = clock(); }
  quiet(page, start, end) { const c = this.sessions.get(page); check(c && end - start >= 850, 'mute interval too short'); c.quiet = [start, end]; }
  async returned(page, start, end) {
    const c = this.sessions.get(page); check(c && end - start >= 850, 'post-exit observation too short');
    check(await page.evaluate(k => globalThis[k]?.runningContexts(), control) === 0, 'game left a running score context after exit'); c.returned = [start, end];
  }
  async end(page, start, end) {
    const c = this.sessions.get(page); c.start = start; c.end = end;
    let timer;
    try {
      await Promise.race([Promise.all(page.frames().map(f => f.evaluate(async k => { await globalThis[k]?.cut(); }, control))), new Promise((_,reject) => { timer = setTimeout(() => reject(new Error('speaker finalization timeout')), 8000); })]);
      check(!this.error && c.tracks.length && c.tracks.every(t => t.end >= t.start && t.chunks > 0), `no complete real speaker track in ${c.id}`);
    } finally { clearTimeout(timer); this.sessions.delete(page); }
  }
  render(segments, frames, ffmpeg, env) {
    const total = frames * RATE / FPS, mix = new Float32Array(total * 2), witnesses = [];
    for (const s of segments.filter(s => isAudibleScene(s.id))) {
      const c = this.cuts.get(s.id), base = s.startFrame * RATE / FPS, length = s.frames * RATE / FPS;
      check(c && c.decision >= c.start && c.decision < c.end && Math.abs(length / RATE * 1000 - (c.end - c.start)) < 60, `audio/video wall times disagree in ${s.id}`);
      let maxDriftMs = 0; const hostPcm = new Float32Array(length);
      for (const t of c.tracks) {
        const r = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-v', 'error', '-xerror', '-protocol_whitelist', 'file', '-i', basename(t.file), '-map', '0:a:0',
          '-vn', '-ac', '2', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], { cwd: this.dir, env, windowsHide: true, timeout: 45000, maxBuffer: 60_000_000 });
        check(r.status === 0 && !r.stderr.length && r.stdout.length % 4 === 0, `invalid WebAudio/Opus stream in ${s.id}`);
        const samples = r.stdout.length / 4, drift = Math.abs(samples / RATE * 1000 - (t.end - t.start)); maxDriftMs = Math.max(maxDriftMs, Math.round(drift));
        check(drift < 300, `speaker capture drift exceeds 300 ms in ${s.id}; refusing to time-stretch or replace it`);
        const offset = Math.round((t.start - c.start) * RATE / 1000);
        for (let i = Math.max(0, -offset); i < Math.min(samples, length - offset); i++) {
          if (t.host) hostPcm[offset + i] += r.stdout.readInt16LE(i * 4);
          const dst = (base + offset + i) * 2; mix[dst] += r.stdout.readInt16LE(i * 4); mix[dst + 1] += r.stdout.readInt16LE(i * 4 + 2);
        }
      }
      const sample = ms => base + Math.round((ms - c.start) * RATE / 1000);
      let hostActiveMs = 0;
      for (let i = 0; i + 4800 <= hostPcm.length; i += 4800) { let power = 0; for (let j = i; j < i + 4800; j += 8) power += hostPcm[j] ** 2; if (Math.sqrt(power / 600) > 18) hostActiveMs += 100; }
      check(hostActiveMs >= 1500, `no sustained host BGM (runner sound effects are insufficient) in ${s.id}`);
      witnesses.push({ hostActiveMs, id: s.id, tracks: c.tracks.length, maxDriftMs, decisionSample: sample(c.decision),
        ...(c.returned ? { exitStartSample: sample(c.returned[0]), exitEndSample: sample(c.returned[1]) } : {}),
        ...(c.quiet ? { muteStartSample: sample(c.quiet[0]), muteEndSample: sample(c.quiet[1]) } : {}) });
    }
    const pcm = Buffer.allocUnsafe(total * 4);
    for (let i = 0; i < mix.length; i++) pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(mix[i]))), i * 2);
    verifySignal(pcm, segments, witnesses, false);
    writeFileSync(join(this.dir, 'speaker.s16le'), pcm, { flag: 'wx' }); return witnesses;
  }
}
// Count active 100 ms bins in the actual PCM (twice: capture, then decoded AAC). Ignore codec-window bleed at cuts.
export function verifySignal(pcm, segments, witnesses, encoded) {
  const sounds = segments.filter(s => isAudibleScene(s.id));
  check(Array.isArray(witnesses) && witnesses.length === sounds.length && sounds.every((s, i) => s.id === witnesses[i].id), 'audio witness layout is incomplete');
  function bins(start, end) { let active = 0;
    for (let i = start; i + 4800 <= end; i += 4800) { let power = 0;
      for (let j = i; j < i + 4800; j += 8) power += pcm.readInt16LE(j * 4) ** 2 + pcm.readInt16LE(j * 4 + 2) ** 2;
      if (Math.sqrt(power / 1200) > 18) active++;
    } return active;
  }
  for (const s of segments) {
    const from = s.startFrame * RATE / FPS, to = (s.startFrame + s.frames) * RATE / FPS, w = witnesses.find(w => w.id === s.id);
    if (!w) { check(!bins(from + 4800, to - 4800), `audio leaked across an edit into ${s.id}`); continue; }
    check(Number.isInteger(w.decisionSample) && w.decisionSample >= from && w.decisionSample < to && Number.isInteger(w.tracks) && w.tracks > 0 &&
      Number.isInteger(w.maxDriftMs) && w.maxDriftMs >= 0 && w.maxDriftMs < 300, 'invalid real-time speaker witness');
    check(!bins(from + 4800, w.decisionSample - 4800), `unexpected title audio before play-start in ${s.id}`);
    const activeMs = bins(w.decisionSample, to - 1200) * 100;
    check(activeMs >= 1500, `no sustained in-game audio in ${s.id}`);
    if (s.id === 'preview') {
      check(Number.isInteger(w.muteStartSample) && Number.isInteger(w.muteEndSample) && w.muteStartSample >= w.decisionSample && w.muteEndSample <= to &&
        w.muteEndSample - w.muteStartSample >= .85 * RATE && !bins(w.muteStartSample + 4800, w.muteEndSample - 2400), 'game mute did not silence the captured preview');
      check(Number.isInteger(w.exitStartSample) && Number.isInteger(w.exitEndSample) && w.exitStartSample > w.muteEndSample && w.exitEndSample <= to &&
        w.exitEndSample - w.exitStartSample >= .85 * RATE && bins(w.muteEndSample + 4800, w.exitStartSample - 4800) >= 3 &&
        !bins(w.exitStartSample + 4800, w.exitEndSample - 2400), 'resumed score did not become silent on actual exit');
    }
    if (encoded) { check(w.decodedActiveMs === undefined || w.decodedActiveMs === activeMs, 'AAC signal differs from recording receipt'); w.decodedActiveMs = activeMs; }
  }
}

// Attach before the real CTA. Match the two responses to the project score assets by digest, never by
// a claimed soundtrack name alone. This reads the listened-to bytes; it does not feed them to FFmpeg.
export async function observeScore(page, web, family) {
  const parts = ['bed', 'pulse'];
  const expected = await Promise.all(parts.map(p => hashFile(join(ROOT, 'apps/web/src/soundtrack/audio', `${family}-${p}.ogg`))));
  const seen = new Map();
  const onResponse = r => {
    const u = new URL(r.url()); if (u.origin !== web || r.status() !== 200 || r.request().frame() !== page.mainFrame()) return;
    const match = new RegExp(`^${family}-(bed|pulse)(?:-[A-Za-z0-9_-]+)?\\.ogg$`, 'u').exec(u.pathname.split('/').at(-1));
    if (match) seen.set(match[1], r.body().then(b => b.length <= 2_000_000 && b.toString('ascii', 0, 4) === 'OggS' ? sha(b) : null).catch(() => null));
  };
  page.on('response', onResponse);
  return async () => {
    try {
      const music = page.locator(`[data-family="${family}"] [data-testid="play-music"][aria-pressed="true"][data-muted="false"]`);
      await music.waitFor(); await page.waitForFunction(k => globalThis[k]?.loops() >= 2, control, { timeout: 12000 });
      const actual = await Promise.all(parts.map(p => seen.get(p))), mood = await music.getAttribute('data-mood');
      check(actual.every((d,i) => d === expected[i]) && ['play','rest','danger','ending'].includes(mood), 'could not bind the game BGM to two browser-read, project-owned score stems');
      const scheduledLoops = await page.evaluate(k => globalThis[k].loops(), control);
      return { family, mood, scheduledLoops, bedSha256: actual[0], pulseSha256: actual[1] };
    } finally { page.off('response', onResponse); }
  };
}
export async function muteScore(page) {
  await page.getByTestId('play-music').click(); await page.locator('[data-testid="play-music"][aria-pressed="false"][data-muted="true"]').waitFor();
}
