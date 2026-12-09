// R3: record a fresh local production demo. No external footage, synthetic event feed, personal profile or worker pacing.
import { randomUUID, randomBytes } from 'node:crypto';
import { constants, createReadStream, existsSync } from 'node:fs';
import { copyFile, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { chromium } from 'playwright-core';
import { archiveActionTestId, proveArchive } from '../packages/runtime/src/campaign/archive.ts';
import { validateCampaignSpec } from '../packages/runtime/src/campaign/spec.ts';
import { musicTitles } from '../apps/web/src/soundtrack/score.ts';
import { validateRogueSpec } from '../packages/runtime/src/rogue/spec.ts';
import { Check, FORMAT, DEFAULT_VIDEO, TITLE, PROMPT, FILES, FAMILIES, WIDTH, HEIGHT, check, inside, isId, isIso, isDigest,
  runDirectory, plainFile, flagsFrom, childEnv, videoName, receiptName, sha } from './submission-common.mjs';
import { Capture, encoder } from './submission-media.mjs';
import { SpeakerCapture, clock, observeScore, muteScore } from './submission-audio.mjs';
import { eventFact, observeCreatorStream } from './submission-sse.mjs';
import { workingFingerprint } from './submission-source.mjs';
import { verifyReceipt } from './submission-proof.mjs';
const say = s => console.log(`[submission-r3] ${s}`);
let phase = 'preflight', browser, db, temp, tempParent;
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
    row.objectIds.join(',') === 'cover,manifest,spec' && isDigest(row.manifestSha256) &&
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
async function record(flags) {
  const web = loopback(flags.get('--web-url') ?? process.env.TEST_WEB_ORIGIN);
  const objects = loopback(flags.get('--object-url') ?? process.env.TEST_OBJECT_ORIGIN);
  check(web !== objects && process.env.GENERATION_MODE === 'demo', 'only use a disposable loopback demo stack');
  const stage = await runDirectory(process.env.STAGE_EVIDENCE_DIR), families = !flags.has('--main-only');
  const name = flags.get('--out') ?? DEFAULT_VIDEO;
  check(videoName(name), '--out must be a simple, unused MP4 basename');
  const mp4 = join(stage, name), receiptPath = join(stage, receiptName(name));
  check(!existsSync(mp4) && !existsSync(receiptPath), 'output already exists; refusing to overwrite a previous recording');
  const apiFile = resolve(stage, process.env.SUBMISSION_API_LOG || 'api.log'), workerFile = resolve(stage, process.env.SUBMISSION_WORKER_LOG || 'worker.log');
  for (const path of [apiFile, workerFile]) await plainFile(stage, path, 32_000_000);
  const sourceSha256 = await workingFingerprint();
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
  await checkSeedCatalog(db, families);
  const [owner, guest, card] = await Promise.all([maker.newPage(), visitor.newPage(), boards.newPage()]);
  const speaker = new SpeakerCapture(temp);
  await Promise.all([speaker.attach(owner), speaker.attach(guest)]);
  const ownerTrace = consoleFacts(owner), guestTrace = consoleFacts(guest), capture = new Capture(temp, speaker);
  const response = (page, method, path) => page.waitForResponse(res => res.url() === web + path && res.request().method() === method, { timeout });
  async function clickResponse(page, path, button, expected, method = 'POST') {
    const [result] = await Promise.all([response(page, method, path), button.click()]);
    expectStatus(result, expected);
    return result;
  }
  const center = loc => loc.evaluate(node => node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
  const inFrame = (page, id) => page.frameLocator('iframe[data-testid=play-runner]').getByTestId(id);
  const titleCard = async (id, label, title, summary, sections, note, seconds) => {
    await evidenceCard(card, label, title, summary, sections, note); await capture.slate(card, id, seconds);
  };
  await titleCard('intro', 'STARPORT / R3', '星港游戏工坊 · 一封退回的信', '写下雨栈邮局的谜面，追踪制作交接，再以玩家身份查出第一案的结论。',
    panel('本次实录', '<p>一次性账号 → 创作台实际 SSE → 私有标题与试玩 → 发布 → 匿名广场挑选同一款游戏</p>') +
    panel('怎么看', `<p>${families ? '另有四款既有广场作品的开局短切。' : ''}有声段来自游戏自己的扬声器输出；证据页无配乐。</p>`),
    '自动操作真实浏览器。Demo 使用受限本地制作逻辑，不是在线模型或候选人亲测。快速完成的工序按实际记录回顾。', 6);

  phase = 'disposable account: register/logout/login'; say(phase);
  const email = `demo-${randomBytes(5).toString('hex')}@example.test`, password = randomBytes(22).toString('base64url');
  const signed = owner.getByTestId('current-user'), button = name => owner.getByRole('button', { name, exact: true });
  const credentials = async () => {
    await owner.getByLabel('邮箱', { exact: true }).fill(email);
    const field = owner.getByLabel('密码', { exact: true }); check(await field.getAttribute('type') === 'password', 'expected a masked password field'); await field.fill(password);
  };
  expectStatus(await owner.goto(web + '/account', { waitUntil: 'domcontentloaded' }), 200);
  await capture.live(owner, 'auth', async mark => {
    await button('没有账号？注册').click(); await credentials(); await delay(900);
    await clickResponse(owner, '/api/auth/register', button('注册'), 201); await mark('registered', signed);
    await clickResponse(owner, '/api/auth/logout', button('退出登录'), 204); await credentials(); await delay(850);
    await clickResponse(owner, '/api/auth/login', button('登录'), 200); await mark('login', signed);
    await owner.getByRole('link', { name: '打开创作台', exact: true }).click(); await owner.getByTestId('create-workspace').waitFor();
  });
  phase = 'ordinary Create input'; say(phase);
  await capture.live(owner, 'input', async mark => {
    const input = owner.getByTestId('create-prompt'); await input.fill(PROMPT);
    const rec = owner.getByTestId('create-recommendation');
    check(await input.inputValue() === PROMPT && await rec.getAttribute('data-genre') === 'mystery' && await rec.getAttribute('data-length') === 'campaign', 'ordinary input was not routed to a full mystery campaign');
    await mark('prompt', input, 2300);
  });
  phase = 'UI EventSource, persisted rows and visible handoff'; say(phase);
  let job, events, stream, handoff;
  const observer = await observeCreatorStream(owner, web);
  try { await capture.live(owner, 'stream', async mark => {
    const post = await clickResponse(owner, '/api/jobs', owner.getByTestId('create-submit'), 202);
    check(post.request().postDataJSON()?.prompt === PROMPT, 'browser submitted a different input');
    const jobId = validateId((await post.json()).jobId);
    const box = owner.locator(`[data-testid="create-job"][data-job-id="${jobId}"]`); await box.waitFor(); await center(owner.getByTestId('create-feed'));
    await box.and(owner.locator('[data-status="succeeded"]')).waitFor();
    job = { jobId, gameId: validateId(await box.getAttribute('data-game-id')), versionId: validateId(await box.getAttribute('data-version-id')) };
    const result = await db.query(`SELECT seq, stage, role, outcome, elapsed_ms AS "elapsedMs", summary,
      jsonb_strip_nulls(input_summary) AS "inputSummary", jsonb_strip_nulls(output_summary) AS "outputSummary" FROM job_events WHERE job_id=$1 ORDER BY seq`, [jobId]);
    events = result.rows.map(eventFact); stream = await observer.evidence(job, events);
    for (const id of ['plan', 'art', 'build', 'validate', 'store']) {
      check(await owner.getByTestId(`create-station-${id}`).getAttribute('data-tone') === 'delivered', `no actual delivery at station ${id}`);
    }
    const uiRows = await owner.getByTestId('create-event').evaluateAll(nodes => nodes.map(n => [Number(n.dataset.seq), n.dataset.stage, n.dataset.role, n.dataset.outcome]));
    check(JSON.stringify(uiRows) === JSON.stringify(events.map(e => [e.seq, e.stage, e.role, e.outcome])), 'UI timeline differs from persisted event order');
    await mark('timeline', owner.getByTestId('create-production'), 2600);
    // Show a real transition between two delivered wire roles, not a list of predicted stations.
    const to = events.find((e, i) => i && stream.deliveredSeqs.includes(e.seq) && stream.deliveredSeqs.includes(events[i - 1].seq) &&
      e.role.toLowerCase() === 'reviewer' && events[i - 1].role.toLowerCase() === 'builder');
    check(to, 'SSE did not carry the Builder → Reviewer handoff'); const from = events[events.indexOf(to) - 1];
    const row = seq => owner.locator(`[data-testid="create-event"][data-seq="${seq}"]`);
    await row(from.seq).getByTestId('create-event-facts').waitFor(); await center(row(from.seq)); await delay(1700);
    await row(to.seq).locator('[aria-label="交给"]').waitFor(); await mark('handoff', row(to.seq), 2400);
    const art = result.rows.find(e => e.role === 'artdirector' && e.outcome === 'ok');
    check(art?.outputSummary?.scoreCue === musicTitles.mystery, 'art director did not select the performed game score');
    handoff = { fromSeq: from.seq, toSeq: to.seq, artSeq: art.seq, scoreCue: art.outputSummary.scoreCue };
  }); } finally { await observer.close().catch(() => {}); }

  const previewPath = `/api/versions/${job.versionId}/preview`, publishPath = `/api/versions/${job.versionId}/publish`;
  const publicPath = `/games/${job.gameId}`, playPath = `/api${publicPath}/play`;
  const draft = await databaseRow(db, job.jobId);
  check(draft.gameId === job.gameId && draft.versionId === job.versionId && draft.publishedVersionId === null && draft.publishedAt === null && draft.eventCount === events.length, 'draft is already public or does not match Create');
  const before = { anonymous: expectStatus(await read(visitor, '/api/auth/me'), 401), preview: expectStatus(await read(visitor, previewPath), 401),
    stream: expectStatus(await read(visitor, `/api/jobs/${job.jobId}/events?after=0`), 401), play: expectStatus(await read(visitor, playPath), 404) };
  const scores = [];
  async function titleStart(page, game, family, title, mark, key) {
    const screen = page.getByTestId('play-title'), start = screen.getByTestId('play-start');
    await screen.getByRole('heading', { name: title, exact: true }).waitFor(); await start.waitFor();
    check(await page.getByTestId('play-runner').count() === 0 && await page.getByTestId('play-state').count() === 0 &&
      await page.getByTestId('play-version').getAttribute('data-version-id') === game.versionId, 'title did not precede the matching runner');
    await mark(key, screen, 1800); const observeMusic = await observeScore(page, web, family); speaker.decision(page); await start.click();
    const runner = page.getByTestId('play-runner'); await runner.waitFor(); await page.getByTestId('play-state').waitFor({ state: 'attached' });
    check(await runner.getAttribute('sandbox') === 'allow-scripts' && await page.getByRole('heading', { name: title, exact: true }).isVisible(), 'explicit Start did not enter the expected isolated game');
    scores.push({ ...await observeMusic(), cue: musicTitles[family] });
  }
  function downloads(page, game) {
    const prefix = `/starport-private/games/${game.gameId}/${game.versionId}/`;
    const received = new Map();
    let resolveAll;
    const allObjects = new Promise(resolve => { resolveAll = resolve; });
    const observed = response => {
      const url = new URL(response.url());
      const name = url.pathname.split('/').at(-1);
      if (url.origin !== objects || !url.pathname.startsWith(prefix) || !FILES.includes(name) ||
          response.request().method() !== 'GET' || response.status() !== 200 || received.has(name)) return;
      received.set(name, name === 'game.json' ? response.body().catch(() => null) : Promise.resolve(null));
      if (FILES.every(file => received.has(file))) resolveAll();
    };
    page.on('response', observed);
    return async descriptor => {
      let timer;
      try {
        await Promise.all([
          page.getByTestId('play-title').waitFor(),
          Promise.race([
            allObjects,
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Check('the title appeared before all three game objects arrived')), timeout);
            }),
          ]),
        ]);
        const bytes = await received.get('game.json');
        const digest = descriptor?.downloads?.spec?.sha256;
        check(descriptor.gameId === game.gameId && descriptor.versionId === game.versionId &&
          FILES.every(file => received.has(file)) && bytes?.length <= 1_048_576 &&
          isDigest(digest) && sha(bytes) === digest && isDigest(descriptor.manifest?.sha256),
          'browser object reads do not prove this version and rules digest');
        return { raw: JSON.parse(bytes.toString('utf8')), specSha256: digest, manifestSha256: descriptor.manifest.sha256 };
      } finally {
        clearTimeout(timer);
        page.off('response', observed);
      }
    };
  }
  phase = 'private title, real start, game score and real mute'; say(phase);
  let preview, rules;
  await capture.live(owner, 'preview', async mark => {
    const collect = downloads(owner, job), res = await clickResponse(owner, previewPath, owner.getByTestId('create-preview'), 200, 'GET');
    const d = await collect(await res.json()); rules = validateCampaignSpec(d.raw);
    check(rules.title === TITLE && rules.family === 'mystery' && rules.chapters.length === 6 && draft.manifestSha256 === d.manifestSha256, 'unexpected private game rules');
    preview = { specSha256: d.specSha256, manifestSha256: d.manifestSha256 };
    await titleStart(owner, job, 'mystery', TITLE, mark, 'private-title'); await mark('private-start', inFrame(owner, 'archive'), 3300);
    const music = owner.getByTestId('play-music'); await muteScore(owner); await delay(1000); const quietAt = clock();
    await mark('private-muted', music, 1250); speaker.quiet(owner, quietAt, clock());
    await music.click(); await owner.locator('[data-testid="play-music"][data-muted="false"]').waitFor(); await delay(1350);
    await owner.getByTestId('play-exit').click(); const back = owner.getByTestId('create-publish'); await back.waitFor(); await delay(150);
    const exitedAt = clock(); await mark('back-to-draft', back, 1250); await speaker.returned(owner, exitedAt, clock());
  });
  phase = 'explicit local publication'; say(phase);
  let publishedAt;
  await capture.live(owner, 'publish', async mark => {
    const button = owner.getByTestId('create-publish'); await mark('publish-button', button);
    const r = await (await clickResponse(owner, publishPath, button, 200)).json();
    check(r.gameId === job.gameId && r.versionId === job.versionId && isIso(r.publishedAt), 'unexpected publication receipt'); publishedAt = r.publishedAt;
    const link = owner.getByTestId('create-public-link'); await link.waitFor(); check(await link.getAttribute('href') === publicPath, 'public link is not the created game'); await mark('public-link', link);
  });
  phase = 'anonymous catalog → exactly the new card'; say(phase);
  const seeds = await checkSeedCatalog(db, families, job);
  check(expectStatus(await read(visitor, '/api/auth/me'), 401) === before.anonymous, 'visitor is not anonymous');
  async function homeCard(title, game) {
    expectStatus(await guest.goto(web, { waitUntil: 'domcontentloaded' }), 200); await guest.getByTestId('game-count').waitFor();
    check(await guest.getByTestId('current-user').count() === 0, 'authenticated visitor at Home');
    const search = guest.getByRole('searchbox', { name: '搜索作品', exact: true }); await search.fill(title);
    const link = guest.locator(`[data-testid="play-link"][href="/games/${game.gameId}"]`);
    const card = guest.getByTestId('game-card').filter({ has: guest.getByRole('heading', { name: title, exact: true }) }).filter({ has: link });
    await card.waitFor(); check(await card.count() === 1, 'no unique catalog card for the expected title and ID'); return { card, link: card.getByTestId('play-link') };
  }
  let playable, publicPlay;
  await capture.live(guest, 'catalog', async mark => {
    const own = await homeCard(TITLE, job); await mark('own-card', own.card, 2000);
    const collect = downloads(guest, job); const r = await clickResponse(guest, playPath, own.link, 200, 'GET'); playable = await collect(await r.json());
    check(playable.specSha256 === preview.specSha256 && playable.manifestSha256 === preview.manifestSha256, 'public and private versions differ');
  });
  phase = 'new public title, story and actual first-case controls'; say(phase);
  await capture.live(guest, 'play', async mark => {
    const spec = validateCampaignSpec(playable.raw); check(spec.family === 'mystery' && spec.title === TITLE, 'wrong public title');
    await titleStart(guest, job, 'mystery', TITLE, mark, 'public-title'); await mark('public-start', inFrame(guest, 'campaign-chapter'));
    const route = proveArchive(spec, 0, []); check(route?.length > 0 && route.length < 35, 'no bounded first-case path in the actual rules');
    let collected = false;
    for (const action of route) {
      await inFrame(guest, archiveActionTestId(action)).click();
      if (!collected && action.type === 'examine') { await mark('first-case', inFrame(guest, 'archive-reading'), 1900); collected = true; }
      else await delay(['examine', 'verify', 'submit'].includes(action.type) ? 780 : 350);
    }
    const interlude = inFrame(guest, 'campaign-interlude'); await interlude.waitFor(); await center(interlude); await delay(2100);
    const choice = inFrame(guest, 'campaign-choice-0'); await (await choice.isVisible() ? choice : inFrame(guest, 'campaign-next')).click();
    await guest.frameLocator('iframe[data-testid=play-runner]').locator('[data-testid="campaign-runner"][data-part="2"][data-phase="chapter"]').waitFor();
    await mark('second-case', inFrame(guest, 'campaign-chapter'), 2000);
    publicPlay = { specSha256: playable.specSha256, manifestSha256: playable.manifestSha256, files: FILES, actions: route.length, reachedCase: 2 };
  });
  const showcases = [];
  if (families) for (const [family, title] of Object.entries(FAMILIES)) {
    phase = `actual catalog cut: ${family}`; say(phase);
    const game = seeds.find(s => s.title === title), { link } = await homeCard(title, game);
    const collect = downloads(guest, game), r = await clickResponse(guest, `/api/games/${game.gameId}/play`, link, 200, 'GET');
    const d = await collect(await r.json()), spec = family === 'rogue' ? validateRogueSpec(d.raw) : validateCampaignSpec(d.raw);
    check(spec.title === title && (family === 'rogue' || spec.family === family) && d.manifestSha256 === game.manifestSha256, 'seed cut did not load the matching published rules');
    await capture.live(guest, family, async mark => {
      await titleStart(guest, game, family, title, mark, 'title'); let target;
      if (family === 'adventure') {
        const runner = inFrame(guest, 'sail-runner'), before = Number(await runner.getAttribute('data-turn'));
        await inFrame(guest, 'sail-scan').click();
        const dial = inFrame(guest, 'sail-dial-plus');
        if (!(await dial.isVisible())) await inFrame(guest, 'sail-tools').click();
        await dial.click();
        check(Number(await runner.getAttribute('data-turn')) >= before + 2, 'sail controls did not advance turns'); target = inFrame(guest, 'sail-chart');
      } else if (family === 'defense') {
        const slot = guest.frameLocator('iframe[data-testid=play-runner]').locator('[data-testid^="grid-slot-0-"][data-power="empty"]').first();
        const id = await slot.getAttribute('data-testid'); check(/^grid-slot-0-\d+$/u.test(id), 'no actual empty grid slot'); await slot.click();
        await inFrame(guest, 'grid-buy-piercer').click(); check(['on','off'].includes(await inFrame(guest, id).getAttribute('data-power')), 'tower was not installed');
        await inFrame(guest, 'grid-start').click(); target = inFrame(guest, 'grid-runner'); check(await target.getAttribute('data-phase') === 'wave', 'wave did not start');
      } else if (family === 'mystery') {
        const route = proveArchive(spec, 0, []); check(route?.some(a => a.type === 'examine'), 'no case evidence in the sample');
        for (const a of route) { await inFrame(guest, archiveActionTestId(a)).click(); if (a.type === 'examine') break; }
        target = inFrame(guest, 'archive-reading');
      } else {
        target = inFrame(guest, 'rogue-canvas'); await target.waitFor();
        check(await target.evaluate(el => el.ownerDocument.activeElement === el),
          'Rogue entry did not focus the playable canvas');
        const x = Number(await guest.getByTestId('play-state').getAttribute('data-x')); await guest.keyboard.down('KeyD');
        try { await guest.keyboard.press('Space'); await guest.waitForFunction(old => Number(document.querySelector('[data-testid="play-state"]')?.dataset.x) > old + 10, x, { timeout: 5000 }); }
        finally { await guest.keyboard.up('KeyD'); }
      }
      await mark('interaction', target, 2900);
    });
    showcases.push({ family, title, gameId: game.gameId, versionId: game.versionId, specSha256: d.specSha256 });
  }
  phase = 'same-run PostgreSQL and actual browser/API/worker logs'; say(phase);
  const published = await databaseRow(db, job.jobId);
  check(published.publishedVersionId === job.versionId && published.publishedAt === publishedAt && published.eventCount === draft.eventCount && published.manifestSha256 === preview.manifestSha256, 'DB publication does not match the explicit browser action');
  const logs = await serviceFacts(apiFile, workerFile, job), trace = [...traceFor(ownerTrace, 'preview', job), ...traceFor(guestTrace, 'play', job)];
  await titleCard('db', 'EVIDENCE 01 / POSTGRESQL', '同一次任务的草稿与发布指针', '以下是两次只读查询的字段摘录，不是终端录像。',
    panel('jobs → job_events', code(`job ${job.jobId}\n${published.status} / ${published.stage} / ${published.mode} · 数据库 ${events.length} 行，浏览器 SSE 收到其中 ${stream.deliveredSeqs.length} 行`)) +
    panel('game_versions → games', code(`game ${job.gameId}\nversion ${job.versionId}\nsource ${published.sourceKind} · published_version_id: NULL → ${published.publishedVersionId}`)),
    `显式发布 UTC ${published.publishedAt}。预览前匿名鉴权 ${before.preview}，公开 Play 发布前 ${before.play}，发布后 200。`, 9);
  const line = r => `${r.event}  ${r.elapsedMs} ms  |  ${r.loadAttemptId}${r.versionId ? `\n    version ${r.versionId}` : ''}`;
  await titleCard('client', 'EVIDENCE 02 / CLIENT', '浏览器日志 · 不是两份不同游戏', '只投影产品 Console 的 [starport.play] 事件；未显示请求头、对象地址或签名。',
    panel('创作者 · 私有标题后开始', code(trace.slice(0, 2).map(line).join('\n'))) + panel('匿名玩家 · 从自己刚发布的卡进入', code(trace.slice(2).map(line).join('\n'))),
    `游戏内配乐《${handoff.scoreCue}》：两条谱轨由页面实际启动；作者段含关音乐、重新开启和退出回到草稿。非桌面采声或后期另配。`, 9);
  const serviceLine = r => `${r.ts.slice(11, 23)}Z  ${r.event}${r.requestId ? `  (${r.requestId})` : ''}\n    ${r.versionId ? `version ${r.versionId}` : `job ${r.jobId}`}`;
  await titleCard('api', 'EVIDENCE 03 / SERVICES', 'API 和 Worker · 同一任务的服务记录', '从这次隔离运行的 API、Worker 文件只选匹配 job/game/version 的记录。',
    panel('API', code(logs.api.map(serviceLine).join('\n'))) + panel('Worker', code(logs.worker.map(serviceLine).join('\n'))), '这是实际日志的脱敏摘录。没有引用其他批次、用户终端、麦克风或系统音频。', 9);
  phase = 'encode, decode every frame, check BGM and all landmarks'; say(phase);
  await browser.close(); browser = undefined; await db.end(); db = undefined;
  const media = await capture.encode(ffmpeg, env, families);
  check(sourceSha256 === await workingFingerprint(), 'runtime/recording sources changed during the take; rebuild and record a fresh run');
  const receipt = { format: FORMAT, runId: randomUUID(), sourceSha256, prompt: PROMPT, video: { ...media.video, file: name },
    auth: { register: 201, logout: 204, login: 200 }, job, before, events, stream, handoff, preview, publicPlay, database: { draft, published },
    client: trace, services: logs, showcases, scores, audio: media.audio, segments: media.segments };
  verifyReceipt(receipt);
  await copyFile(media.file, mp4, constants.COPYFILE_EXCL); await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  say(`Verified: ${name} (${receipt.video.seconds.toFixed(2)} s, stereo game audio) + ${receiptName(name)}`);
}

async function checkSeedCatalog(db, families, own) {
  const { rows } = await db.query(`SELECT v.title, g.id AS "gameId", v.id AS "versionId", v.source_kind AS kind, v.manifest_sha256 AS "manifestSha256",
    g.owner_id IN ('65d40f74-04fc-48b7-b892-42a7702f09c1','8824309a-d250-4d58-b3d1-abd710c8ad7e') AS seed
    FROM games g JOIN game_versions v ON (g.id,g.published_version_id)=(v.game_id,v.id)`);
  const allowed = ['星港拾光','磁暴回廊','星环快递','雾海潮门','废电轨','末班夜邮', ...Object.values(FAMILIES)];
  check(rows.length <= allowed.length + Number(Boolean(own)) && new Set(rows.map(g => g.title)).size === rows.length && rows.every(g =>
    isId(g.gameId) && isId(g.versionId) && isDigest(g.manifestSha256) && (g.seed && allowed.includes(g.title) || own && g.title === TITLE && g.gameId === own.gameId && g.versionId === own.versionId)),
    'not a clean demo catalog; refusing to film other authors or workstation data');
  check(!families || Object.values(FAMILIES).every(title => rows.some(g => g.title === title && g.kind === 'create')), 'missing a real published four-family seed; use the native submission suite or explicitly --main-only'); return rows;
}

if (process.argv.slice(2).includes('--help')) say(`Usage: node scripts/record-submission.mjs [--main-only] [--out simple-name.mp4] [--web-url ORIGIN] [--object-url ORIGIN]
Windows disposable stack (project root): npm run build; $env:STAGE_VERIFY_SUITE='submission'; npm run verify:stage-native
Direct run requires an isolated, already running loopback production demo: GENERATION_MODE=demo, TEST_WEB_ORIGIN, TEST_OBJECT_ORIGIN,
STAGE_EVIDENCE_DIR and PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD. Reads api.log and worker.log only in that run.
Optional: BROWSER_CHANNEL / BROWSER_EXECUTABLE / FFMPEG_EXECUTABLE. Native wrapper supplies its own disposable environment.
Output: STAGE_EVIDENCE_DIR/${DEFAULT_VIDEO} and ${receiptName(DEFAULT_VIDEO)}. Requires actual R3 UI SSE, title CTA and game BGM. No downloads, push or commit.`);
else {
  try { await record(flagsFrom(process.argv.slice(2), ['--web-url', '--object-url', '--out'], ['--main-only'])); }
  catch (e) { console.error(`[submission-r3] Failed at ${phase}: ${e instanceof Check ? e.message : e?.name === 'TimeoutError' ? 'UI timeout (check the R3 build/test IDs)' : 'details withheld'}`); process.exitCode = 1; }
  finally {
    await browser?.close().catch(() => {}); await db?.end().catch(() => {});
    if (temp && tempParent && inside(tempParent, temp) && await realpath(temp).catch(() => '') === temp && basename(temp).startsWith('recording-'))
      await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }).catch(() => {});
  }
}
