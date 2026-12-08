// Record the production build against an already running, disposable demo stack.
// No stack, downloads, mock UI, HAR or credentials file here.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants, createReadStream, existsSync, writeFileSync } from 'node:fs';
import { copyFile, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { chromium } from 'playwright-core';
import { archiveActionTestId, proveArchive } from '../packages/runtime/src/campaign/archive.ts';
import { validateCampaignSpec } from '../packages/runtime/src/campaign/spec.ts';

const WIDTH = 1440, HEIGHT = 900, FPS = 24;
const TITLE = '雨栈回邮案';
const PROMPT = `「${TITLE}」：做一部雨水邮局推理游戏：机戳 02:17，夜船 02:16 离栈，分拣钟快四分钟。`;
const FILES = ['cover.png', 'game.json', 'manifest.json'];
const idPattern = /^[A-Za-z0-9_-]{1,80}$/u;
const digestPattern = /^[0-9a-f]{64}$/u;
const isoPattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u;
const isId = value => typeof value === 'string' && idPattern.test(value);
const isIso = value => typeof value === 'string' && isoPattern.test(value);
const say = text => console.log(`[submission] ${text}`);
let phase = 'inputs';
let browser, db, temp, tempParent;

// Never echo Playwright/PG/FFmpeg exceptions: they may contain browser input, a URL or argv.
class Check extends Error {}
function check(ok, message) { if (!ok) throw new Check(message); }
function validateId(value) { check(isId(value), 'unexpected ID format'); return value; }
function expectStatus(response, expected) {
  const status = response?.status();
  check(status === expected, `HTTP ${Number.isInteger(status) ? status : 'missing'}, expected ${expected}`);
  return status;
}
function loopback(value) {
  check(typeof value === 'string' && /^http:\/\/127\.0\.0\.1(?::\d{1,5})?$/u.test(value), 'use an HTTP 127.0.0.1 origin with no path or query');
  const url = new URL(value);
  check(url.origin === value, 'use a canonical 127.0.0.1 origin');
  return url.origin;
}
function inside(parent, child) {
  const path = relative(parent, child);
  return path !== '' && path !== '..' && !path.startsWith('../') && !path.startsWith('..\\') && !isAbsolute(path);
}
function argumentsFrom(argv) {
  const flags = new Map();
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = argv.slice(i, i + 2);
    check(['--web-url', '--object-url', '--out'].includes(flag) && value && !flags.has(flag), 'invalid arguments; try --help');
    flags.set(flag, value);
  }
  return flags;
}
function childEnv(tmp) {
  const allowed = /^(?:SYSTEMROOT|WINDIR|COMSPEC|PATH|PATHEXT|OS|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMFILES(?:\(X86\))?|HOME|DISPLAY|LANG|LC_ALL|XDG_RUNTIME_DIR|FONTCONFIG_(?:FILE|PATH))$/iu;
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key))),
    ...((process.platform === 'win32' && !process.env.APPDATA && process.env.USERPROFILE)
      ? { APPDATA: join(process.env.USERPROFILE, 'AppData', 'Roaming') } : {}),
    TEMP: tmp, TMP: tmp, TMPDIR: tmp, PYTHONDONTWRITEBYTECODE: '1' };
}
function encoder(env, cwd) {
  const run = (cmd, args) => spawnSync(cmd, args, { env, cwd, windowsHide: true, encoding: 'utf8', timeout: 12_000 });
  const usable = bin => typeof bin === 'string' && bin.length > 0 && run(bin, ['-hide_banner', '-encoders']).stdout?.includes('libx264');
  if (process.env.FFMPEG_EXECUTABLE) {
    check(usable(process.env.FFMPEG_EXECUTABLE), 'FFMPEG_EXECUTABLE does not provide libx264');
    return process.env.FFMPEG_EXECUTABLE;
  }
  if (usable('ffmpeg')) return 'ffmpeg';
  const pythons = process.platform === 'win32' ? [['python'], ['py', '-3']] : [['python3'], ['python']];
  for (const [name, ...prefix] of pythons) {
    const result = run(name, [...prefix, '-B', '-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())']);
    const bin = result.status === 0 ? result.stdout.trim() : '';
    if (usable(bin)) return bin;
  }
  throw new Check('no local FFmpeg with libx264; set FFMPEG_EXECUTABLE or install imageio_ffmpeg ahead of the run');
}

// Ignore screencast frames of an intermediate compositor size. This avoids
// resetting FFmpeg's frame-rate filter when a navigation briefly resizes a tab.
function expectedViewport(jpeg) {
  if (jpeg.length < 10 || jpeg.readUInt16BE(0) !== 0xffd8) return false;
  for (let i = 2; i + 8 < jpeg.length && jpeg[i] === 0xff;) {
    if (jpeg[i + 1] === 0xff) { i++; continue; }
    const marker = jpeg[i + 1], length = jpeg.readUInt16BE(i + 2);
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return jpeg.readUInt16BE(i + 5) === HEIGHT && jpeg.readUInt16BE(i + 7) === WIDTH;
    }
    if (length < 2 || marker === 0xda) return false;
    i += length + 2;
  }
  return false;
}

class Capture {
  constructor(directory) { this.directory = directory; this.timeline = []; this.segments = []; this.files = 0; this.cdpFrames = 0; }
  write(jpeg) {
    const file = `frame-${String(++this.files).padStart(6, '0')}.jpg`;
    writeFileSync(join(this.directory, file), jpeg, { flag: 'wx' });
    return file;
  }
  screenshot(page) { return page.screenshot({ type: 'jpeg', quality: 87, scale: 'css', timeout: 5_000 }); }
  async slate(page, label, seconds) {
    this.timeline.push({ file: this.write(await this.screenshot(page)), seconds });
    this.segments.push({ label, seconds, kind: 'evidence-card' });
  }
  async live(page, label, action) {
    await page.bringToFront();
    const clip = [], start = performance.now();
    let previous, lastSample = -Infinity, captureError, client;
    const capture = (jpeg, kind) => {
      const at = (performance.now() - start) / 1000;
      if (kind === 'cdp' && at - lastSample < .060) return;
      lastSample = at;
      if (previous?.equals(jpeg)) return;
      clip.push({ at, file: this.write(jpeg) });
      previous = jpeg;
      if (kind === 'cdp') ++this.cdpFrames;
    };
    // Capture real viewport frames. Idle pages and Chromium builds that do not
    // emit screencast events are supported with additional live screenshot samples.
    capture(await this.screenshot(page), 'snapshot');
    try {
      client = await page.context().newCDPSession(page);
      client.on('Page.screencastFrame', ({ data, sessionId }) => {
        void client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        try {
          const jpeg = Buffer.from(data, 'base64');
          if (expectedViewport(jpeg)) capture(jpeg, 'cdp');
        } catch (error) { captureError ??= error; }
      });
      await client.send('Page.startScreencast', { format: 'jpeg', quality: 87, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 });
    } catch {
      await client?.detach().catch(() => {});
      client = undefined;
    }
    let running = true;
    const fallback = (async () => {
      while (running && !captureError) {
        await delay(client ? 300 : 100);
        if (running && (performance.now() - start) / 1000 - lastSample > (client ? .50 : .09)) {
          const jpeg = await this.screenshot(page).catch(() => null);
          if (jpeg && running) capture(jpeg, 'snapshot');
        }
      }
    })().catch(error => { captureError ??= error; });
    try { await action(); } finally {
      running = false;
      if (client) {
        await client.send('Page.stopScreencast').catch(() => {});
        await client.detach().catch(() => {});
      }
      await fallback;
    }
    if (captureError) throw captureError;
    capture(await this.screenshot(page), 'snapshot');
    const end = (performance.now() - start) / 1000;
    let total = 0;
    for (const [index, frame] of clip.entries()) {
      // Trim long holds on unchanged screens; never replace an app frame.
      const seconds = index === clip.length - 1 ? Math.max(1.2, Math.min(7, end - frame.at)) :
        Math.max(.042, Math.min(7, clip[index + 1].at - frame.at));
      this.timeline.push({ file: frame.file, seconds });
      total += seconds;
    }
    this.segments.push({ label, seconds: Number(total.toFixed(2)), kind: 'live-browser' });
  }
  async encode(ffmpeg, env) {
    const duration = this.timeline.reduce((seconds, frame) => seconds + frame.seconds, 0);
    check(this.files >= 20 && duration >= 35 && duration < 280, 'capture missing meaningful segments or exceeds the edit budget');
    const concat = ['ffconcat version 1.0', ...this.timeline.flatMap(({ file, seconds }) => [`file '${file}'`, `duration ${seconds.toFixed(5)}`]),
      `file '${this.timeline.at(-1).file}'`, ''];
    await writeFile(join(this.directory, 'timeline.ffconcat'), concat.join('\n'), { flag: 'wx' });
    const command = (args, timeout) => spawnSync(ffmpeg, args, { env, cwd: this.directory, windowsHide: true, encoding: 'utf8', timeout, maxBuffer: 2_000_000 });
    const result = command(['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-f', 'concat', '-safe', '1',
      '-i', 'timeline.ffconcat', '-vf', `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease,pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS}`,
      '-map', '0:v:0', '-map_metadata', '-1', '-map_chapters', '-1', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
      '-pix_fmt', 'yuv420p', '-threads', '4', '-movflags', '+faststart', '-n', 'capture.mp4'], 150_000);
    check(result.status === 0, 'FFmpeg encoding failed or timed out (tool output withheld)');
    const probe = command(['-hide_banner', '-i', 'capture.mp4'], 15_000).stderr ?? '';
    const time = /Duration:\s*(\d+):(\d\d):(\d\d\.\d+)/u.exec(probe);
    const seconds = time && Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]);
    const video = join(this.directory, 'capture.mp4');
    check(seconds >= 35 && seconds <= 300 && /Video: h264[^\r\n]*1440x900/u.test(probe) && !/Audio:/u.test(probe) && (await stat(video)).size > 80_000,
      'encoded video did not pass the real duration, stream and size checks');
    return { video, seconds, frames: this.files, cdpFrames: this.cdpFrames, sha256: await hashFile(video) };
  }
}

async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

const esc = value => String(value).replace(/[&<>"']/gu, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const code = value => `<pre>${esc(value)}</pre>`;
const panel = (title, content) => `<section><h2>${esc(title)}</h2>${content}</section>`;
async function evidenceCard(page, kicker, title, summary, sections, footer) {
  await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
    *{box-sizing:border-box} html,body{height:100%;margin:0} body{background:#0b1321;color:#edf3fd;font:23px/1.45 system-ui,'Microsoft YaHei',sans-serif}
    main{padding:46px 78px 45px;min-height:100%;background:radial-gradient(ellipse at 95% 4%,#253354 0,transparent 52%),linear-gradient(130deg,#101b2c,#0b1321 73%)}
    .kicker{color:#86e2d4;font:700 17px/1.1 ui-monospace,Consolas,monospace;letter-spacing:.18em;margin:0 0 16px}
    h1{margin:0 0 9px;font-size:48px;line-height:1.18} p{margin:0 0 22px;color:#c1d2e4} section{border:1px solid #364963;border-left:3px solid #6ecac0;background:#132137;padding:13px 20px;margin:0 0 12px;border-radius:9px}
    h2{font-size:22px;margin:0 0 6px;color:#a8f0e7} section p{margin:3px 0} pre{margin:0;font:18px/1.43 ui-monospace,Consolas,'Microsoft YaHei',monospace;white-space:pre-wrap;overflow-wrap:anywhere}
    footer{margin-top:19px;color:#a0b6d0;font-size:18px}
  </style><main><div class="kicker">${esc(kicker)}</div><h1>${esc(title)}</h1><p>${esc(summary)}</p>${sections}<footer>${esc(footer)}</footer></main></html>`);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  check(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'evidence card overflows the frame');
}

async function databaseRow(db, jobId) {
  // Explicit projection: not SELECT *, no account, session or storage URLs.
  const { rows } = await db.query(`SELECT j.id AS "jobId", j.status, j.stage, j.mode,
      v.game_id AS "gameId", v.id AS "versionId", v.source_kind AS "sourceKind", v.manifest_sha256 AS "manifestSha256",
      ARRAY(SELECT jsonb_object_keys(v.object_index) ORDER BY 1) AS "objectIds",
      g.published_version_id AS "publishedVersionId", g.published_at AS "publishedAt",
      (SELECT count(*)::int FROM job_events e WHERE e.job_id = j.id) AS "eventCount"
    FROM jobs j JOIN game_versions v ON v.source_job_id = j.id JOIN games g ON g.id = v.game_id
    WHERE j.id = $1 AND g.owner_id = j.owner_id`, [jobId]);
  check(rows.length === 1, 'the recorded job is not present exactly once in the isolated database');
  const row = rows[0];
  for (const id of [row.jobId, row.gameId, row.versionId]) validateId(id);
  if (row.publishedVersionId !== null) validateId(row.publishedVersionId);
  check(row.status === 'succeeded' && row.stage === 'done' && row.mode === 'demo' && row.sourceKind === 'create' &&
    row.objectIds.join(',') === 'cover,manifest,spec' && digestPattern.test(row.manifestSha256) &&
    Number.isInteger(row.eventCount) && row.eventCount >= 8, 'database row is not the expected completed demo artifact');
  return { ...row, publishedAt: row.publishedAt?.toISOString() ?? null };
}
async function logsFrom(path, accept) {
  const reader = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  const result = [];
  for await (const line of reader) {
    if (line.length > 8192 || !line.startsWith('{')) continue;
    try { const picked = accept(JSON.parse(line)); if (picked) result.push(picked); } catch { /* unrelated or partial line */ }
  }
  return result;
}
async function serviceFacts(apiFile, workerFile, job) {
  for (let retry = 0; retry < 12; retry++) {
    const api = await logsFrom(apiFile, row => {
      if (row?.service !== 'api' || !isIso(row.ts) || !isId(row.requestId)) return;
      if (row.event === 'job_enqueued' && row.jobId === job.jobId && row.mode === 'demo')
        return { ts: row.ts, event: row.event, requestId: row.requestId, jobId: job.jobId, mode: row.mode };
      if (['preview_issued', 'version_published'].includes(row.event) && row.gameId === job.gameId && row.versionId === job.versionId)
        return { ts: row.ts, event: row.event, requestId: row.requestId, versionId: job.versionId };
    });
    const worker = await logsFrom(workerFile, row => {
      if (row?.service !== 'worker' || !isIso(row.ts) || row.jobId !== job.jobId || row.mode !== 'demo') return;
      if (row.event === 'job_claimed' && Number.isInteger(row.attempt)) return { ts: row.ts, event: row.event, jobId: job.jobId, attempt: row.attempt };
      if (row.event === 'job_succeeded' && row.gameId === job.gameId && row.versionId === job.versionId)
        return { ts: row.ts, event: row.event, jobId: job.jobId, versionId: job.versionId };
    });
    if (['job_enqueued', 'preview_issued', 'version_published'].every(event => api.some(row => row.event === event)) &&
      ['job_claimed', 'job_succeeded'].every(event => worker.some(row => row.event === event))) {
      return { api: api.filter((row, index) => api.findIndex(x => x.event === row.event) === index),
        worker: worker.filter((row, index) => worker.findIndex(x => x.event === row.event) === index) };
    }
    await delay(180);
  }
  throw new Check('API/Worker files lack the actual enqueued, preview, published, claimed or succeeded event for this job');
}
function consoleFacts(page) {
  const rows = [];
  page.on('console', msg => {
    const text = msg.text(), prefix = '[starport.play] ';
    if (!text.startsWith(prefix) || text.length > 1000) return;
    try {
      const row = JSON.parse(text.slice(prefix.length));
      if (!['preview', 'play'].includes(row.scope) || !['play.requested', 'play.ready'].includes(row.event) ||
        !isId(row.loadAttemptId) || !Number.isInteger(row.elapsedMs) || row.elapsedMs < 0) return;
      if (row.event === 'play.ready' && (!isId(row.gameId) || !isId(row.versionId))) return;
      rows.push({ event: row.event, loadAttemptId: row.loadAttemptId, scope: row.scope, elapsedMs: row.elapsedMs,
        ...(row.event === 'play.ready' ? { gameId: row.gameId, versionId: row.versionId } : {}) });
    } catch { /* never echo the original Console text */ }
  });
  return rows;
}
function traceFor(rows, scope, job) {
  const ready = rows.find(row => row.event === 'play.ready' && row.scope === scope && row.gameId === job.gameId && row.versionId === job.versionId);
  const request = ready && rows.find(row => row.event === 'play.requested' && row.scope === scope && row.loadAttemptId === ready.loadAttemptId);
  check(ready && request, 'actual browser Console lacked matching Play trace messages');
  return [request, ready];
}
async function realLog(stage, name, variable) {
  const path = resolve(stage, process.env[variable] || name);
  check(inside(stage, path) && await realpath(path) === path, `${name} must be a real file under STAGE_EVIDENCE_DIR`);
  const info = await stat(path);
  check(info.isFile() && info.size <= 32_000_000, `${name} is not a readable bounded service log file`);
  return path;
}

async function record(flags) {
  const root = await realpath(fileURLToPath(new URL('..', import.meta.url)));
  const local = join(root, '.local');
  const web = loopback(flags.get('--web-url') ?? process.env.TEST_WEB_ORIGIN);
  const objects = loopback(flags.get('--object-url') ?? process.env.TEST_OBJECT_ORIGIN);
  check(web !== objects && process.env.GENERATION_MODE === 'demo', 'give separate loopback Web/Object origins and use only the disposable GENERATION_MODE=demo stack');
  check(Boolean(process.env.STAGE_EVIDENCE_DIR), 'STAGE_EVIDENCE_DIR is required');
  const stage = resolve(root, process.env.STAGE_EVIDENCE_DIR);
  check(inside(local, stage) && await realpath(local) === local && await realpath(stage) === stage,
    'STAGE_EVIDENCE_DIR must be an existing real project .local subdirectory');
  const mp4 = resolve(stage, flags.get('--out') ?? 'submission-demo.mp4');
  check(inside(stage, mp4) && /^[A-Za-z0-9][A-Za-z0-9_.-]*\.mp4$/u.test(basename(mp4)) &&
    await realpath(dirname(mp4)) === dirname(mp4), '--out must be an MP4 file under STAGE_EVIDENCE_DIR');
  const receiptPath = mp4.slice(0, -4) + '-receipt.json';
  check(!existsSync(mp4) && !existsSync(receiptPath), 'choose an unused output name; existing evidence is never overwritten');
  const [apiFile, workerFile] = await Promise.all([realLog(stage, 'api.log', 'SUBMISSION_API_LOG'), realLog(stage, 'worker.log', 'SUBMISSION_WORKER_LOG')]);
  const pgPort = Number(process.env.PGPORT), timeout = Number(process.env.TEST_BROWSER_TIMEOUT_MS || 25_000);
  check(process.env.PGHOST === '127.0.0.1' && Number.isInteger(pgPort) && pgPort > 0 && pgPort < 65536 &&
    isId(process.env.PGUSER) && isId(process.env.PGDATABASE), 'give the disposable loopback PGHOST/PGPORT/PGUSER/PGDATABASE');
  check(Number.isInteger(timeout) && timeout >= 5000 && timeout <= 120_000, 'browser timeout is out of range');

  phase = 'discover local FFmpeg';
  tempParent = stage;
  temp = await mkdtemp(join(stage, 'recording-'));
  const env = childEnv(temp);
  // Playwright itself uses node:os.tmpdir() to create a temporary profile.
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = temp;
  const ffmpeg = encoder(env, temp);
  phase = 'connect to the isolated read-only PostgreSQL session';
  db = new pg.Client({ host: '127.0.0.1', port: pgPort, user: process.env.PGUSER, database: process.env.PGDATABASE,
    password: process.env.PGPASSWORD || (() => ''), ssl: false, connectionTimeoutMillis: 5_000, statement_timeout: 5_000,
    application_name: 'starport-submission-readonly', options: '-c default_transaction_read_only=on' });
  db.on('error', () => {});
  await db.connect();
  check((await db.query('SHOW transaction_read_only')).rows[0]?.transaction_read_only === 'on', 'PG recording session must be read-only');
  phase = 'launch the isolated Chromium browser';
  browser = await chromium.launch({ headless: true, env, timeout, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } :
    { channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chromium') }),
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  const options = { viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1, serviceWorkers: 'block', locale: 'zh-CN', reducedMotion: 'reduce' };
  async function context(isEvidence = false) {
    const ctx = await browser.newContext(options);
    ctx.setDefaultTimeout(timeout);
    ctx.setDefaultNavigationTimeout(timeout);
    await ctx.route('**/*', route => {
      const origin = new URL(route.request().url()).origin;
      return !isEvidence && (origin === web || origin === objects) ? route.continue() : route.abort('blockedbyclient');
    });
    await ctx.routeWebSocket('**/*', ws => ws.close());
    return ctx;
  }
  const [maker, visitor, boards] = await Promise.all([context(), context(), context(true)]);
  const read = (ctx, path) => ctx.request.get(web + path, { timeout, maxRedirects: 0 });
  const health = await read(maker, '/api/health');
  expectStatus(health, 200);
  const services = await health.json();
  check(services.ok && services.db && services.objects, 'API health does not confirm database and object store');
  const [owner, guest, card] = await Promise.all([maker.newPage(), visitor.newPage(), boards.newPage()]);
  const ownerTrace = consoleFacts(owner), guestTrace = consoleFacts(guest), capture = new Capture(temp);
  const response = (page, method, path) => page.waitForResponse(res => res.url() === web + path && res.request().method() === method, { timeout });
  async function clickResponse(page, path, button, expected, method = 'POST') {
    const [result] = await Promise.all([response(page, method, path), button.click()]);
    expectStatus(result, expected);
    return result;
  }
  const center = loc => loc.evaluate(node => node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
  const inFrame = (page, id) => page.frameLocator('iframe[data-testid=play-runner]').getByTestId(id);
  async function ready(page, version) {
    await page.locator('[data-testid="play-status"][data-state="ready"]').waitFor();
    check(await page.getByTestId('play-version').getAttribute('data-version-id') === version, 'Play is not running the recorded version');
    check(await page.getByTestId('play-runner').getAttribute('sandbox') === 'allow-scripts', 'runner iframe permissions unexpectedly changed');
    await inFrame(page, 'campaign-chapter').waitFor();
    check(/01\s*\/\s*06/u.test(await inFrame(page, 'campaign-chapter').textContent()), 'this is not the six-case campaign');
  }
  const titleCard = (label, title, summary, sections, note, seconds) => evidenceCard(card, label, title, summary, sections, note)
    .then(() => capture.slate(card, label, seconds));
  await titleCard('STARPORT / LOCAL DEMO', '星港游戏工坊 · 从创意到发布',
    '生产构建、本机回环访问。这段录制演示用一句话制作六案推理战役。',
    panel('路线', '<p>邮箱注册与登录 → 生成时间线 → 私有试玩 → 显式发布 → 广场匿名游玩 → 数据库与日志</p>') +
    panel('录制说明', '<p>由 Playwright 自动操作并捕获真实页面。静止等待可剪短；证据页只显示本次运行的脱敏字段。</p>'),
    'Demo：策划和规则生成使用受限演示逻辑；校验、数据库、对象存储和浏览器执行都真实发生。', 6);

  phase = 'email registration, logout, and login'; say(phase);
  const email = `demo-${randomBytes(5).toString('hex')}@example.test`;
  const password = randomBytes(22).toString('base64url');
  const emailInput = owner.getByLabel('邮箱', { exact: true });
  const passwordInput = owner.getByLabel('密码', { exact: true });
  const signedIn = owner.getByTestId('current-user');
  const button = name => owner.getByRole('button', { name, exact: true });
  async function loginFields() {
    await emailInput.fill(email);
    check(await passwordInput.getAttribute('type') === 'password', 'Auth must use a masked password field');
    await passwordInput.fill(password);
    await delay(1100);
  }
  expectStatus(await owner.goto(web + '/account', { waitUntil: 'domcontentloaded' }), 200);
  await emailInput.waitFor();
  await capture.live(owner, '邮箱注册、退出、重新登录', async () => {
    await delay(850);
    await button('没有账号？注册').click();
    await delay(1100);
    await loginFields();
    await clickResponse(owner, '/api/auth/register', button('注册'), 201);
    await signedIn.waitFor();
    await delay(1700);
    await clickResponse(owner, '/api/auth/logout', button('退出登录'), 204);
    await owner.getByRole('heading', { name: '邮箱登录', exact: true }).waitFor();
    await delay(900);
    await loginFields();
    await clickResponse(owner, '/api/auth/login', button('登录'), 200);
    await signedIn.waitFor();
    await delay(1700);
    await owner.getByRole('link', { name: '打开创作台', exact: true }).click();
    await owner.getByTestId('create-workspace').waitFor();
  });

  phase = 'one prompt and genuine persisted creation stages'; say(phase);
  let job, stages;
  await capture.live(owner, '一句话 Create 与 Agent 时间线', async () => {
    await owner.getByTestId('create-prompt').fill(PROMPT);
    const recommendation = owner.getByTestId('create-recommendation');
    check(await recommendation.getAttribute('data-genre') === 'mystery' && /完整战役/u.test(await recommendation.textContent()),
      'ordinary no-length prompt did not recommend a complete mystery campaign');
    await delay(2200);
    const queued = await clickResponse(owner, '/api/jobs', owner.getByTestId('create-submit'), 202);
    const jobId = validateId((await queued.json()).jobId);
    await owner.locator('[data-testid="create-job"][data-status="succeeded"]').waitFor();
    const details = await read(maker, `/api/jobs/${jobId}`);
    expectStatus(details, 200);
    const result = await details.json();
    check(result.jobId === jobId && result.status === 'succeeded' && result.mode === 'demo' && result.stage === 'done', 'Create is not the expected successful demo job');
    job = { jobId, gameId: validateId(result.gameId), versionId: validateId(result.versionId) };
    stages = (result.events ?? []).map(({ seq, stage, role, outcome, elapsedMs }) => ({ seq, stage, role, outcome, elapsedMs }));
    check(stages.every(event => Number.isInteger(event.seq) && ['plan', 'build', 'validate', 'repair', 'store', 'done'].includes(event.stage) &&
      ['system', 'planner', 'builder', 'reviewer', 'worker'].includes(event.role) && ['queued', 'started', 'ok', 'rejected', 'repaired'].includes(event.outcome) &&
      Number.isInteger(event.elapsedMs) && event.elapsedMs >= 0), 'unexpected Create event record');
    await delay(1200);
    for (const [stage, role] of [['plan', 'planner'], ['build', 'builder'], ['validate', 'reviewer'], ['store', 'worker']]) {
      const item = owner.locator(`[data-testid="create-event"][data-stage="${stage}"][data-role="${role}"][data-outcome="ok"]`).last();
      await item.waitFor();
      const summary = item.locator('summary');
      await center(item);
      if (await summary.count()) {
        await summary.click();
        await center(item.getByTestId('create-event-output').or(item.getByTestId('create-event-input')).last());
        await delay(2100);
        await summary.click();
      } else await delay(1500);
    }
    await center(owner.getByTestId('create-preview'));
  });

  phase = 'private preview and anonymous denial'; say(phase);
  const previewPath = `/api/versions/${job.versionId}/preview`;
  const publishPath = `/api/versions/${job.versionId}/publish`;
  const publicPath = `/games/${job.gameId}`, playPath = `/api${publicPath}/play`;
  const draft = await databaseRow(db, job.jobId);
  check(draft.gameId === job.gameId && draft.versionId === job.versionId && draft.publishedVersionId === null && draft.publishedAt === null &&
    draft.eventCount === stages.length, 'draft is already public or does not match Create');
  const before = { account: expectStatus(await read(visitor, '/api/auth/me'), 401),
    preview: expectStatus(await read(visitor, previewPath), 401), play: expectStatus(await read(visitor, playPath), 404) };
  let specDigest;
  await capture.live(owner, '创作者打开私有试玩', async () => {
    await delay(800);
    const ticket = await clickResponse(owner, previewPath, owner.getByTestId('create-preview'), 200, 'GET');
    const descriptor = await ticket.json();
    specDigest = descriptor.downloads?.spec?.sha256;
    check(descriptor.versionId === job.versionId && typeof specDigest === 'string' && digestPattern.test(specDigest), 'preview descriptor did not match the stored game');
    await ready(owner, job.versionId);
    await delay(1800);
    await center(inFrame(owner, 'archive'));
    await delay(2400);
    await owner.getByTestId('play-exit').click();
    await owner.getByTestId('create-publish').waitFor();
  });

  phase = 'explicit local publish'; say(phase);
  let publishedAt;
  await capture.live(owner, '显式单击发布并取得公开版本', async () => {
    const publish = owner.getByTestId('create-publish');
    await center(publish);
    await delay(1400);
    const result = await (await clickResponse(owner, publishPath, publish, 200)).json();
    publishedAt = result.publishedAt;
    check(result.gameId === job.gameId && result.versionId === job.versionId && isIso(publishedAt), 'publish receipt does not match the draft');
    const link = owner.getByTestId('create-public-link');
    await link.waitFor();
    check(await link.getAttribute('href') === publicPath, 'published link is not this game’s safe relative URL');
    await center(link);
    await delay(2700);
  });

  phase = 'anonymous Home, signed-object Play, and real case interactions'; say(phase);
  const unauthenticated = expectStatus(await read(visitor, '/api/auth/me'), 401);
  const downloaded = new Set();
  let specResponse;
  guest.on('response', res => {
    const url = new URL(res.url());
    if (url.origin !== objects || res.status() !== 200 || !url.pathname.startsWith(`/starport-private/games/${job.gameId}/${job.versionId}/`)) return;
    const name = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
    if (FILES.includes(name)) downloaded.add(name);
    if (name === 'game.json') specResponse = res;
  });
  let publicPlayStatus, actions, version;
  expectStatus(await guest.goto(web, { waitUntil: 'domcontentloaded' }), 200);
  await guest.getByTestId('game-count').waitFor();
  await capture.live(guest, '新会话从 Home 匿名游玩并通过第一案', async () => {
    check(await guest.getByTestId('current-user').count() === 0, 'visitor unexpectedly has an authenticated UI session');
    await delay(1650);
    const search = guest.getByRole('searchbox', { name: '搜索作品', exact: true });
    if (await search.count()) { await center(search); await search.fill(TITLE); await delay(1200); }
    const link = guest.locator(`[data-testid="play-link"][href="${publicPath}"]`);
    await center(link);
    await delay(1850);
    const ticket = await clickResponse(guest, playPath, link, 200, 'GET');
    publicPlayStatus = ticket.status();
    const descriptor = await ticket.json();
    check(descriptor.versionId === job.versionId && descriptor.downloads?.spec?.sha256 === specDigest, 'anonymous Play received a different game version or rules digest');
    await ready(guest, job.versionId);
    version = await guest.getByTestId('play-version').getAttribute('data-version-id');
    check(FILES.every(file => downloaded.has(file)) && specResponse, 'Play did not actually download the three checked objects');
    let bytes;
    try { bytes = await specResponse.body(); }
    catch {
      // Some Chromium builds evict a navigation's DevTools response body.
      // The observed 200 browser request remains required. Read that exact
      // loopback address in memory only, never a logged URL or a replacement ticket.
      const retry = await visitor.request.get(specResponse.url(), { timeout, maxRedirects: 0 });
      expectStatus(retry, 200);
      bytes = await retry.body();
    }
    check(bytes.length <= 1_048_576 && createHash('sha256').update(bytes).digest('hex') === specDigest, 'actual browser game bytes do not match the preview digest');
    const spec = validateCampaignSpec(JSON.parse(bytes.toString('utf8')));
    check(spec.family === 'mystery' && spec.title === TITLE && spec.chapters.length === 6, 'browser loaded an unexpected game');
    await delay(2300);
    await center(inFrame(guest, 'archive'));
    await delay(1650);
    const route = proveArchive(spec, 0, []);
    check(route?.length > 0 && route.length < 35, 'cannot derive the first-case walkthrough from the actual game rules');
    for (const action of route) {
      await inFrame(guest, archiveActionTestId(action)).click();
      await delay(['examine', 'verify', 'submit'].includes(action.type) ? 930 : 370);
    }
    actions = route.length;
    const interlude = inFrame(guest, 'campaign-interlude');
    await interlude.waitFor(); await center(interlude); await delay(2600);
    const choice = inFrame(guest, 'campaign-choice-0'), next = inFrame(guest, 'campaign-next');
    await (await choice.isVisible() ? choice : next).click();
    await guest.frameLocator('iframe[data-testid=play-runner]').locator('[data-testid="campaign-runner"][data-part="2"][data-phase="chapter"]').waitFor();
    await center(inFrame(guest, 'campaign-chapter'));
    await delay(3300);
  });

  phase = 'match real PostgreSQL records, service logs and browser Console'; say(phase);
  const published = await databaseRow(db, job.jobId);
  check(published.publishedVersionId === job.versionId && published.publishedAt === publishedAt && published.eventCount === draft.eventCount &&
    published.manifestSha256 === draft.manifestSha256 && published.versionId === version, 'database published pointer/timestamp does not match this browser run');
  const logs = await serviceFacts(apiFile, workerFile, job);
  const trace = [...traceFor(ownerTrace, 'preview', job), ...traceFor(guestTrace, 'play', job)];
  await titleCard('EVIDENCE 01 / POSTGRESQL', '实际数据库 · 同一版本从私有变为发布', '用只读 PostgreSQL 连接按本次 job ID 查询；实际结果摘录：',
    panel('jobs + job_events', code(`id = ${published.jobId}\nstatus = ${published.status}   stage = ${published.stage}   mode = ${published.mode}   event_count = ${published.eventCount}`)) +
    panel('game_versions', code(`id = ${published.versionId}\nsource_kind = ${published.sourceKind}   object_index keys = ${published.objectIds.join(', ')}`)) +
    panel('games', code(`id = ${published.gameId}\npublished_version_id: ${draft.publishedVersionId ?? 'NULL'} → ${published.publishedVersionId}\npublished_at (UTC): ${published.publishedAt}`)),
    '来源：jobs JOIN game_versions JOIN games，并按同一 job 聚合 job_events。未读取人员、会话或存储签名字段。', 13);
  const showTrace = row => `${row.event} / ${row.scope}  ·  ${row.elapsedMs} ms\n    attempt ${row.loadAttemptId}${row.versionId ? `\n    version ${row.versionId}` : ''}`;
  await titleCard('EVIDENCE 02 / BROWSER CONSOLE', '前端日志 · 两次实际加载', '来自两个独立浏览器上下文中应用的 [starport.play] Console 记录：',
    panel('创作者 · 私有试玩', code(trace.slice(0, 2).map(showTrace).join('\n'))) +
    panel('访客 · 不登录 Play', code(trace.slice(2).map(showTrace).join('\n'))) +
    panel('同版本、同规则摘要', code(`GET /api/auth/me  ${unauthenticated}    GET /api/versions/:versionId/preview  ${before.preview}（访客）\nGET /api/games/:gameId/play  ${before.play} → ${publicPlayStatus}\n浏览器成功读取：${FILES.join(' · ')}`)),
    '会话与签名查询串不进入画面或回执；影片实际操作了第一案，画面已进入第二案。', 13);
  const apiLine = row => `${row.ts.slice(11, 23)}Z  ${row.event}  (${row.requestId})\n    ${row.jobId ? 'job     ' + row.jobId : 'version ' + row.versionId}`;
  const workerLine = row => `${row.ts.slice(11, 23)}Z  ${row.event}${row.attempt ? `  attempt=${row.attempt}` : ''}\n    job     ${row.jobId}`;
  await titleCard('EVIDENCE 03 / BACKEND SERVICES', '后端日志 · API 与 Worker 同一任务', '从隔离服务正在写入的日志中筛选本次 job 和 version，只显示白名单字段：',
    panel('API · api.log', code(logs.api.map(apiLine).join('\n'))) + panel('Worker · worker.log', code(logs.worker.map(workerLine).join('\n'))),
    '未复制请求正文、Cookie、私密对象地址或签名。此处为实测记录的排版摘录，并非模拟终端。', 13);

  phase = 'encode and validate MP4'; say(phase);
  const browserVersion = browser.version();
  await browser.close(); browser = undefined;
  await db.end(); db = undefined;
  const { video, seconds, frames, cdpFrames, sha256 } = await capture.encode(ffmpeg, env);
  const receipt = { kind: 'automated-production-loopback-capture', scope: 'disposable demo stack; partial model simulation only',
    browser: browserVersion, video: basename(mp4), seconds, sha256, width: WIDTH, height: HEIGHT, fps: FPS, frames, cdpFrames,
    recording: 'actual Chromium viewport frames; static waits may be shortened; cards are labeled excerpts; no audio',
    auth: { registered: 201, loggedOut: 204, loggedIn: 200 }, prompt: PROMPT, ...job, stages,
    preview: { anonymousBeforePublish: before.preview, owner: 200 }, publicPlay: { anonymousAccount: unauthenticated,
      beforePublish: before.play, afterPublish: publicPlayStatus, files: FILES, sameVersion: true, verifiedSpecSha256: specDigest,
      firstCaseActions: actions, shownCase: 2, totalCases: 6 }, database: { draft, published }, console: trace, serviceLogs: logs, segments: capture.segments };
  phase = 'write finished files';
  await copyFile(video, mp4, constants.COPYFILE_EXCL);
  await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  say(`Ready: ${basename(mp4)} (${seconds.toFixed(2)} sec) and ${basename(receiptPath)}`);
}

if (process.argv.slice(2).includes('--help')) {
  say(`Usage: node scripts/record-submission.mjs [--web-url ORIGIN] [--object-url ORIGIN] [--out FILE.mp4]
Run only against an already running isolated production demo (it registers a disposable account and publishes one local game).
Pass TEST_WEB_ORIGIN, TEST_OBJECT_ORIGIN, GENERATION_MODE=demo, STAGE_EVIDENCE_DIR, and PGHOST/PGPORT/PGUSER/PGDATABASE/PGPASSWORD.
Reads api.log and worker.log in STAGE_EVIDENCE_DIR (or project-local SUBMISSION_API_LOG / SUBMISSION_WORKER_LOG there).
Optional: BROWSER_EXECUTABLE, BROWSER_CHANNEL, FFMPEG_EXECUTABLE, TEST_BROWSER_TIMEOUT_MS.
Default output: STAGE_EVIDENCE_DIR/submission-demo.mp4 and submission-demo-receipt.json. No network downloads.`);
} else {
  try { await record(argumentsFrom(process.argv.slice(2))); }
  catch (error) {
    console.error(`[submission] Failed at ${phase}${error instanceof Check ? `: ${error.message}` : ` (${error?.name === 'TimeoutError' ? 'timed out' : 'details withheld'})`}`);
    process.exitCode = 1;
  } finally {
    await browser?.close().catch(() => {});
    await db?.end().catch(() => {});
    // Remove only the temporary child directory created by this run.
    if (temp && tempParent && inside(tempParent, temp) && await realpath(temp).catch(() => '') === temp && basename(temp).startsWith('recording-')) {
      await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }).catch(() => {});
    }
  }
}
