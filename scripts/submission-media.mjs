// CFR encoder: each recorded JPEG is actually fed to FFmpeg for its assigned ticks. There is no
// guessed concat timestamp. Inspect/decode the finished MP4, including every marked frame, on both sides of packaging.
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { RATE, clock, isAudibleScene, verifySignal } from './submission-audio.mjs';
import { Check, WIDTH, HEIGHT, FPS, check, hashFile, privateText, segmentLayout } from './submission-common.mjs';

export function encoder(env, cwd) {
  const run = (cmd, args) => spawnSync(cmd, args, { env, cwd, windowsHide: true, encoding: 'utf8', timeout: 12000 });
  const usable = bin => bin && run(bin, ['-hide_banner', '-encoders']).stdout?.includes('libx264');
  if (process.env.FFMPEG_EXECUTABLE) {
    check(usable(process.env.FFMPEG_EXECUTABLE), 'FFMPEG_EXECUTABLE lacks libx264'); return process.env.FFMPEG_EXECUTABLE;
  }
  if (usable('ffmpeg')) return 'ffmpeg';
  for (const [name, ...prefix] of process.platform === 'win32' ? [['python'], ['py', '-3']] : [['python3'], ['python']]) {
    const r = run(name, [...prefix, '-B', '-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())']);
    if (r.status === 0 && usable(r.stdout.trim())) return r.stdout.trim();
  }
  throw new Check('no local FFmpeg with libx264 (PATH, FFMPEG_EXECUTABLE or preinstalled imageio_ffmpeg)');
}
export async function inspectVideo(file, ffmpeg, env, segments, expectedFrames, audio) {
  const run = (args, timeout, pcm = false) => spawnSync(ffmpeg, ['-nostdin', '-hide_banner', ...args], {
    cwd: dirname(file), env, windowsHide: true, encoding: pcm ? 'buffer' : 'utf8', timeout, maxBuffer: pcm ? 62_000_000 : 2_000_000 });
  const input = ['-protocol_whitelist', 'file', '-i', basename(file)];
  const probe = run(input, 15000).stderr ?? '';
  const t = /Duration:\s*(\d+):(\d\d):(\d\d\.\d+)/u.exec(probe);
  const seconds = t && +t[1] * 3600 + +t[2] * 60 + +t[3];
  check(seconds >= 35 && seconds <= 300 && /Input #0, mov,mp4/u.test(probe) && /Video: h264[^\r\n]*yuvj?420p[^\r\n]*1440x900[^\r\n]*\b24 fps/u.test(probe) &&
    /Audio: aac[^\r\n]*48000 Hz, stereo/u.test(probe) && (probe.match(/Stream #0:\d+[^\r\n]*: (?:Audio|Video|Subtitle|Data|Attachment):/gu) ?? []).length === 2, 'MP4 container duration, codec, size, rate or stream layout failed');
  // framehash, not packet hash: a decode error/truncated GOP or off-by-one marker invalidates delivery.
  const r = run(['-v', 'error', '-xerror', ...input, '-map', '0:v:0', '-an', '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p', '-threads', '2', '-f', 'framehash', '-hash', 'sha256', 'pipe:1'], 180000);
  check(r.status === 0 && !r.stderr?.trim(), 'could not decode the complete MP4 without errors');
  const hashes = [...r.stdout.matchAll(/^0,\s*(-?\d+),\s*(-?\d+),\s*1,\s*1944000,\s*([0-9a-f]{64})\s*$/gmu)];
  check(hashes.length === expectedFrames && hashes.every((m, i) => +m[1] === i && +m[2] === i) && Math.abs(seconds - expectedFrames / FPS) <= .011,
    'decoded frame count/timestamps disagree with the container or edit');
  for (const s of segments) for (const m of s.marks) {
    const digest = hashes[m.frame]?.[3]; check(digest && (!m.decodedSha256 || m.decodedSha256 === digest), `MP4 landmark does not match: ${s.id}/${m.id}`);
    m.decodedSha256 = digest;
  }
  const decoded = run(['-v', 'error', '-xerror', ...input, '-map', '0:a:0', '-vn', '-ac', '2', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], 90000, true);
  const sampleCount = decoded.stdout?.length / 4, expectedSamples = expectedFrames * RATE / FPS;
  check(decoded.status === 0 && !decoded.stderr.length && sampleCount >= expectedSamples && sampleCount - expectedSamples <= 1024, 'AAC duration does not match the complete viewport edit');
  verifySignal(decoded.stdout, segments, audio, true);
  const bytes = (await stat(file)).size; check(bytes > 80000 && bytes <= 200_000_000, 'unexpected MP4 byte size');
  return { file: basename(file), width: WIDTH, height: HEIGHT, fps: FPS, frames: expectedFrames, seconds, bytes, sha256: await hashFile(file) };
}
function viewport(jpeg) {
  if (jpeg.length < 10 || jpeg.readUInt16BE(0) !== 0xffd8) return false;
  for (let i = 2; i + 8 < jpeg.length && jpeg[i] === 0xff;) {
    if (jpeg[i + 1] === 0xff) { i++; continue; }
    const marker = jpeg[i + 1], length = jpeg.readUInt16BE(i + 2);
    if ([0xc0, 0xc1, 0xc2].includes(marker)) return jpeg.readUInt16BE(i + 5) === HEIGHT && jpeg.readUInt16BE(i + 7) === WIDTH;
    if (length < 2) return false; i += length + 2;
  }
  return false;
}
async function safeViewport(page) {
  for (const frame of page.frames()) {
    // Inspect rendered text/visible inputs only. Do not read password values, href, src, headers, cookies, storage or HAR.
    const text = await frame.evaluate(() => [document.body?.innerText ?? '', ...Array.from(document.querySelectorAll('input:not([type=password]):not([type=hidden]),textarea')).filter(e => e.getClientRects().length).map(e => e.value)].join('\n'));
    check(text.length <= 200000 && !privateText(text), 'privacy guard: a rendered screen contains a URL, credential, personal email or machine path');
  }
}
export class Capture {
  segments = []; edit = []; files = 0; frames = 0;
  constructor(dir, speaker) { this.dir = dir; this.speaker = speaker; }
  screenshot(page) { return page.screenshot({ type: 'jpeg', quality: 88, scale: 'css', timeout: 5000 }); }
  write(jpeg) {
    check(viewport(jpeg) && this.files < 8000, 'invalid viewport or capture budget exceeded');
    const file = join(this.dir, `frame-${String(++this.files).padStart(5, '0')}.jpg`); writeFileSync(file, jpeg, { flag: 'wx' }); return file;
  }
  add(id, kind, clip) {
    const s = { id, kind, startFrame: this.frames, frames: 0, sourceFrames: clip.length, marks: [] };
    for (const c of clip) {
      if (c.mark) s.marks.push({ id: c.mark, frame: this.frames });
      this.edit.push({ file: c.file, ticks: c.ticks }); this.frames += c.ticks; s.frames += c.ticks;
    }
    check(this.frames <= FPS * 300, 'edit exceeds five minutes; no movie was certified'); this.segments.push(s);
  }
  async slate(page, id, seconds) {
    await safeViewport(page); this.add(id, 'card', [{ file: this.write(await this.screenshot(page)), ticks: seconds * FPS, mark: id }]);
  }
  async live(page, id, action) {
    await page.bringToFront(); await safeViewport(page);
    const sound = isAudibleScene(id); if (sound) await this.speaker.begin(page, id);
    const clip = []; let last, lastAt = -Infinity, client, running = true, failure;
    const sample = (jpeg, mark, cdp = false) => {
      const at = clock() / 1000;
      if (!running || cdp && (at - lastAt < .085 || !viewport(jpeg))) return;
      if (!mark && last?.equals(jpeg)) return;
      clip.push({ at, file: this.write(jpeg), mark }); last = jpeg; lastAt = at;
    };
    sample(await this.screenshot(page));
    try {
      client = await page.context().newCDPSession(page);
      client.on('Page.screencastFrame', ({ data, sessionId }) => {
        void client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        try { if (!failure) sample(Buffer.from(data, 'base64'), undefined, true); } catch (e) { failure = e; }
      });
      await client.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 });
    } catch { await client?.detach().catch(() => {}); client = null; }
    const watch = (async () => {
      while (running && !failure) {
        await delay(client ? 320 : 120); if (!running) break;
        try { await safeViewport(page); } catch (e) { if (e instanceof Check) throw e; /* navigation can destroy a context; anchors are checked strictly */ }
        if (clock() / 1000 - lastAt > (client ? .48 : .10)) {
          const jpeg = await this.screenshot(page).catch(() => null); if (jpeg) sample(jpeg);
        }
      }
    })().catch(e => { failure = e; });
    const mark = async (name, loc, dwell = 1300) => {
      if (failure) throw failure;
      await loc.waitFor({ state: 'visible' }); await loc.scrollIntoViewIfNeeded();
      const box = await loc.boundingBox(); check(box && box.x < WIDTH && box.x + box.width > 0 && box.y < HEIGHT && box.y + box.height > 0, `landmark outside viewport: ${id}/${name}`);
      await safeViewport(page); sample(await this.screenshot(page), name); await delay(dwell); // reading time, never service pacing
    };
    let end;
    try { await action(mark); await safeViewport(page); sample(await this.screenshot(page)); end = clock() / 1000; }
    finally { running = false; await client?.send('Page.stopScreencast').catch(() => {}); await client?.detach().catch(() => {}); await watch; }
    if (failure) throw failure;
    if (sound) await this.speaker.end(page, clip[0].at * 1000, end * 1000);
    let target = 0, placed = 0;
    for (const [i, c] of clip.entries()) {
      // Real sample timing, rounded cumulatively. Only long static waits are trimmed.
      const seconds = (clip[i + 1]?.at ?? end) - c.at;
      target += (sound ? seconds : Math.min(5, seconds)) * FPS;
      c.ticks = Math.max(c.mark ? 1 : 0, Math.round(target) - placed); placed += c.ticks;
    }
    this.add(id, 'browser', clip.filter(c => c.ticks > 0));
  }
  async encode(ffmpeg, env, families) {
    segmentLayout(this.segments, this.frames, families, false);
    const audio = this.speaker.render(this.segments, this.frames, ffmpeg, env);
    const file = await muxRecordedFrames(this.dir, this.edit, ffmpeg, env);
    const video = await inspectVideo(file, ffmpeg, env, this.segments, this.frames, audio);
    return { file, video, segments: this.segments, audio };
  }
}

// Component boundary: evidence is certified only by Capture.encode + inspectVideo + verifyReceipt.
export async function muxRecordedFrames(directory, edit, ffmpeg, env) {
  const file = join(directory, 'capture.mp4');
  const child = spawn(ffmpeg, ['-hide_banner', '-v', 'error', '-nostdin', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', 'pipe:0',
    '-f', 's16le', '-ar', String(RATE), '-ac', '2', '-i', 'speaker.s16le', '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '160k', '-map_metadata', '-1', '-map_chapters', '-1', '-vf', 'setsar=1', '-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast',
    '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-n', basename(file)], { cwd: directory, env, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
  const done = new Promise(resolve => { child.once('error', () => resolve(-1)); child.once('close', resolve); });
  const timer = setTimeout(() => child.kill('SIGKILL'), 240000);
  async function* images(edit) { for (const { file, ticks } of edit) { const b = await readFile(file); for (let i = 0; i < ticks; i++) yield b; } }
  try { await pipeline(Readable.from(images(edit)), child.stdin); check(await done === 0, 'FFmpeg encode failed'); }
  finally { clearTimeout(timer); if (child.exitCode === null) child.kill(); await done; }
  return file;
}

