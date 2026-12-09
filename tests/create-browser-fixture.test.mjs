// Local browser fixture for the production Web bundle. API replies are synthetic;
// this is not the Compose/Worker/object-storage acceptance test.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const project = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const user = { id: 'fixture-creator', email: 'creator@example.test', displayName: 'Fixture creator' };
const other = { id: 'fixture-other', email: 'other@example.test', displayName: 'Other creator' };
const jobA = 'fixture-failed';
const jobB = 'fixture-succeeded';
const versionId = 'fixture-draft';
const gameId = 'fixture-game-from-receipt';
const publishedAt = '2026-12-07T09:30:00.000Z';
const event = (seq, stage, role, outcome, meta = {}) => ({ seq, stage, role, outcome, summary: `Fixture event ${seq}`, elapsedMs: seq, ...meta });

async function startFixture(t) {
  const dist = join(project, 'apps', 'web', 'dist'); // Run npm run build first.
  const index = await readFile(join(dist, 'index.html'));
  const assets = new Map(await Promise.all((await readdir(join(dist, 'assets'))).map(async name =>
    [`/assets/${name}`, await readFile(join(dist, 'assets', name))])));
  const state = { uploads: [], jobs: [], errors: [], previewIds: [], publishIds: [], reads: [], connections: [] };
  let detail = { jobId: jobB, status: 'running', stage: 'plan', mode: 'live', events: [event(1, 'plan', 'planner', 'ok', {
    summary: '已确定短局的胜利条件。', inputSummary: { promptChars: 8 },
    outputSummary: { win: 'surviveUntilEnd', durationSec: 30, artKit: ['星港轨道提案'], coreLoop: '看落点 → 躲碎片',
      payoff: '连躲碎片保持连击，结算分数随连击提高。', testPlay: '检查倒计时归零时的结算画面。', scoreCue: '轨道小样' },
  })] };
  const streams = new Set();
  function deliver(stream) {
    const events = detail.events.filter(e => e.seq > stream.after);
    stream.after = events.at(-1)?.seq ?? stream.after;
    stream.res.write(`id: ${stream.after}\nevent: job\ndata: ${JSON.stringify({ ...detail, events })}\n\n`);
    if (detail.status === 'succeeded' || detail.status === 'failed') stream.res.end();
  }
  function advance(change, events = []) {
    detail = { ...detail, ...change, events: detail.events.concat(events) };
    for (const stream of streams) deliver(stream);
  }
  function disconnect() {
    for (const stream of streams) { streams.delete(stream); stream.res.end(); }
  }
  function corruptFrame() {
    for (const { res } of streams) res.write(`id: 999\nevent: job\ndata: ${JSON.stringify({ ...detail, jobId: jobA, events: [], status: 'succeeded', versionId: 'not-ours' })}\n\n`);
  }
  const firstUpload = Promise.withResolvers();
  const releaseFirst = Promise.withResolvers();
  const finishedFirst = Promise.withResolvers();
  let origin;
  const server = createServer((req, res) => void route(req, res).catch(error => {
    state.errors.push(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }));
  function send(res, status, data, mime = 'application/json') {
    if (res.destroyed) return;
    res.writeHead(status, { 'Content-Type': mime, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    res.end(mime === 'application/json' ? JSON.stringify(data) : data);
  }
  async function route(req, res) {
    const url = new URL(req.url, origin), path = url.pathname;
    if (path === '/create') return send(res, 200, index, 'text/html');
    if (assets.has(path)) return send(res, 200, assets.get(path), path.endsWith('.css') ? 'text/css' : 'text/javascript');
    if (req.method === 'POST') {
      assert.equal(req.headers.origin, origin, 'POST must carry the real page origin under no-referrer');
      assert.equal(req.headers.referer, `${origin}/create`);
      assert.equal(req.headers['sec-fetch-mode'], 'same-origin');
    }
    if (req.method === 'POST' && path === '/api/auth/login') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const account = JSON.parse(Buffer.concat(chunks).toString('utf8')).email === other.email ? other : user;
      res.setHeader('Set-Cookie', `fixture=${account === user ? 'creator' : 'other'}; HttpOnly; SameSite=Strict; Path=/`);
      return send(res, 200, account);
    }
    const account = req.headers.cookie === 'fixture=creator' ? user : req.headers.cookie === 'fixture=other' ? other : null;
    if (!account) return send(res, 401, { error: { code: 'AUTH_REQUIRED' } });
    if (path === '/api/auth/me') return send(res, 200, account);
    if (path === '/api/auth/logout' && req.method === 'POST') {
      res.writeHead(204, { 'Set-Cookie': 'fixture=; Max-Age=0; Path=/' }); return res.end();
    }
    if (account !== user) return send(res, 404, { error: { code: 'NOT_OWNER' } });
    if (path === '/api/assets' && req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const form = await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
      assert.deepEqual([...form.keys()], ['file']);
      const file = form.get('file');
      state.uploads.push({ name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
      const obsolete = state.uploads.length === 1;
      if (obsolete) { firstUpload.resolve(); await releaseFirst.promise; }
      send(res, 201, { assetId: obsolete ? 'fixture-obsolete' : 'fixture-current', kind: 'image', width: 2, height: 2 });
      if (obsolete) finishedFirst.resolve();
      return;
    }
    if (path === '/api/jobs' && req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const key = req.headers['idempotency-key'];
      assert.match(key, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
      state.jobs.push({ key, body: Buffer.concat(chunks).toString('utf8') });
      if (state.jobs.length === 1) return send(res, 503, { error: { code: 'FIXTURE_UNCONFIRMED' } });
      if (state.jobs.length === 2) return send(res, 202, { jobId: jobA, status: 'running' });
      if (state.jobs.length >= 4) return send(res, 409, { error: { code: 'IDEMPOTENCY_MISMATCH' } });
      return send(res, 202, { jobId: jobB, status: 'pending' });
    }
    if (path === `/api/jobs/${jobA}`) return send(res, 200, {
      jobId: jobA, status: 'failed', stage: 'build', mode: 'demo',
      events: [event(1, 'plan', 'planner', 'ok'), event(2, 'plan', 'artdirector', 'ok', { outputSummary: {
        kitLabel: '回收员与监察机', scoreCue: '回收场夜班', assetSource: '平台审核素材库', playerSlot: '已绑定上传角色',
        coverArt: '原创标题插画', coverBytes: 72518,
      } }), event(3, 'build', 'builder', 'error')],
      error: { code: 'FIXTURE_BUILD_FAILED', message: '规则构建未完成。' },
    });
    if (path === `/api/jobs/${jobB}` && req.method === 'GET') {
      state.reads.push(jobB);
      return send(res, 200, { ...detail, events: [...detail.events].reverse() }); // Legacy snapshot ordering.
    }
    if (path === `/api/jobs/${jobB}/events` && req.method === 'GET') {
      assert.match(req.headers.accept, /text\/event-stream/u);
      assert.match(url.searchParams.get('after'), /^\d+$/u);
      const after = Math.max(Number(url.searchParams.get('after')), Number(req.headers['last-event-id'] ?? 0));
      assert.ok(after <= detail.events.at(-1).seq);
      state.connections.push(after);
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
      const stream = { after, res }; streams.add(stream);
      res.once('close', () => streams.delete(stream));
      deliver(stream); // Includes an empty first frame if the snapshot is up to date.
      return;
    }
    if (path === '/api/client-config') return send(res, 200, { objectOrigin: 'http://127.0.0.1' });
    if (path === `/api/versions/${versionId}/preview`) {
      state.previewIds.push(versionId);
      return send(res, 404, { error: { code: 'FIXTURE_UNAVAILABLE' } });
    }
    if (path === `/api/versions/${versionId}/publish` && req.method === 'POST') {
      state.publishIds.push(versionId);
      return send(res, 200, { gameId, versionId: state.publishIds.length === 1 ? 'fixture-unrelated' : versionId, publishedAt });
    }
    send(res, 404, { error: { code: 'NOT_FOUND' } });
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    releaseFirst.resolve();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return { origin, state, firstUpload, releaseFirst, finishedFirst, streams, advance, disconnect, corruptFrame };
}

test('Create receives credentialed SSE, resumes missed handoffs, isolates accounts/history, and never replays writes', { timeout: 90_000 }, async t => {
  const fixture = await startFixture(t);
  const { origin, state } = fixture;
  const local = join(project, '.local');
  await mkdir(local, { recursive: true });
  assert.equal(await realpath(local), local);
  const temp = await mkdtemp(join(local, 'create-browser-'));
  t.after(async () => {
    assert.equal(dirname(temp), local);
    assert.equal(await realpath(temp), temp, 'Refusing to remove a relocated fixture');
    await rm(temp, { recursive: true });
  });
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = temp;
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    channel: process.env.BROWSER_EXECUTABLE ? undefined : process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
    args: ['--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  // Close before the browser's temporary directory is removed.
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 400, height: 850 } });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const get = name => page.getByTestId(name);
    await page.goto(`${origin}/create`);
    await page.getByRole('heading', { name: '邮箱登录' }).waitFor();
    assert.equal(await get('create-workspace').count(), 0);
    await context.addCookies([{ name: 'fixture', value: 'creator', url: origin }]);
    await page.reload();
    await get('create-prompt').fill('  躲避碎片，坚持 30 秒。  ');
    assert.ok(await get('create-workspace').evaluate(el => el.scrollWidth <= el.clientWidth), 'Create should fit a narrow viewport');

    const upload = get('create-upload');
    const submit = get('create-submit');
    await upload.setInputFiles({ name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
    await get('create-error').and(page.locator('[data-code="ASSET_TYPE"]')).waitFor();
    assert.equal(await submit.isDisabled(), true);
    assert.equal(state.uploads.length, 0);
    async function image(type) {
      return Buffer.from(await page.evaluate(type => {
        const image = document.createElement('canvas');
        image.width = image.height = 2;
        image.getContext('2d').fillRect(0, 0, 2, 2);
        return image.toDataURL(type).split(',')[1];
      }, type), 'base64');
    }
    const png = await image('image/png');
    const jpeg = await image('image/jpeg');
    await upload.setInputFiles({ name: 'local-first.png', mimeType: 'image/png', buffer: png });
    await fixture.firstUpload.promise;
    assert.equal(await submit.isDisabled(), true);
    await upload.setInputFiles({ name: 'local-replacement.jpeg', mimeType: 'image/jpeg', buffer: jpeg });
    await get('create-asset').and(page.locator('[data-asset-id="fixture-current"][data-state="uploaded"]')).waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="create-asset-thumbnail"]')?.naturalWidth === 2);
    fixture.releaseFirst.resolve();
    await fixture.finishedFirst.promise;
    assert.equal(await get('create-asset').getAttribute('data-asset-id'), 'fixture-current');
    assert.deepEqual(state.uploads, [
      { name: 'player.png', type: 'image/png', bytes: png }, { name: 'player.jpg', type: 'image/jpeg', bytes: jpeg },
    ]);

    await submit.click();
    await get('create-retry').waitFor();
    assert.equal(await get('create-retry').textContent(), '确认提交结果');
    assert.equal(await get('create-prompt').isDisabled(), true);
    assert.equal(await upload.isDisabled(), true);
    await get('create-retry').click();
    await get('create-job').and(page.locator('[data-status="failed"]')).waitFor();
    assert.deepEqual(state.jobs[0], state.jobs[1], 'unconfirmed submission keeps the exact key and body');
    assert.deepEqual(JSON.parse(state.jobs[0].body), { prompt: '躲避碎片，坚持 30 秒。', assets: [{ id: 'fixture-current', slot: 'player' }] });
    assert.equal(await get('create-mode').textContent(), 'Demo · 模拟模型');
    assert.equal(await get('create-error').textContent(), '规则构建未完成。');
    assert.equal(await get('create-retry').textContent(), '用原输入重试');
    await get('create-retry').click();
    await get('create-job').and(page.locator('[data-job-id="fixture-succeeded"][data-status="running"]')).waitFor();
    assert.notEqual(state.jobs[2].key, state.jobs[0].key, 'a confirmed failed job needs a new key');
    assert.equal(state.jobs[2].body, state.jobs[0].body);
    assert.equal(await get('create-mode').textContent(), 'Live · 真实模型');

    const feed = phase => get('create-feed').and(page.locator(`[data-phase="${phase}"]`));
    const seqs = () => get('create-event').evaluateAll(events => events.map(el => Number(el.dataset.seq)));
    async function noStreams() {
      for (let i = 0; i < 100 && fixture.streams.size; i++) await delay(20);
      assert.equal(fixture.streams.size, 0, 'old SSE socket must close');
    }
    await feed('live').waitFor(); assert.deepEqual(state.connections, [1]);
    assert.equal(await page.getByRole('heading', { name: '本次制作事件' }).count(), 1);
    const eventPanel = page.locator('aside[aria-label="制作事件记录"]');
    assert.match(await eventPanel.innerText(), /交接与验收/u);
    assert.match(await eventPanel.innerText(), /玩家实际操作.*私有试玩/u);
    assert.equal(state.reads.length, 1); assert.deepEqual(await seqs(), [1]);
    await delay(1_200); // Longer than the removed 900ms poll: idle stream means no GET and no fabricated stage.
    assert.equal(state.reads.length, 1); assert.deepEqual(await seqs(), [1]);
    async function visibleCard(id, expected) {
      const visible = await get(`create-station-${id}`).innerText(); // Not textContent: facts must be outside closed diagnostics.
      for (const fact of expected) assert.ok(visible.includes(fact), `${id} must show ${fact}`);
      return visible;
    }
    const planFacts = ['玩家循环：看落点 → 躲碎片', '关卡回报（按本作玩法）：连躲碎片保持连击，结算分数随连击提高。',
      '计划验收画面：检查倒计时归零时的结算画面。', '拟用配乐：轨道小样', '胜利条件：坚持 30 秒'];
    await visibleCard('plan', planFacts);
    assert.doesNotMatch(await visibleCard('art', ['等待记录']), /轨道小样|星港轨道提案|已交付/u);
    assert.doesNotMatch(await visibleCard('validate', ['等待记录']), /归零|已交付|实际检查/u);
    assert.ok(!(await get('create-job').innerText()).includes(jobB), 'IDs hidden by default');
    assert.ok(!(await get('create-event-output').first().isVisible()), 'raw JSON closed by default');

    await page.reload(); await feed('live').waitFor();
    assert.equal(state.reads.length, 2); assert.deepEqual(state.connections, [1, 1]);
    fixture.advance({}, [event(2, 'plan', 'artdirector', 'started', { summary: '正在按创作单选素材。',
      inputSummary: { kitLabel: '星港轨道提案', playerSlot: true } })]);
    await get('create-event').and(page.locator('[data-seq="2"]')).waitFor();
    assert.doesNotMatch(await visibleCard('art', ['已开工', '角色要求：使用上传的角色图']), /选用套件|分轨配乐|已交付/u);
    fixture.advance({}, [event(3, 'plan', 'artdirector', 'ok', { summary: '已选好这一局的图集。', outputSummary: {
      kitLabel: '星港轨道图集', assetSource: '平台审核素材库', playerSlot: '已绑定上传角色', coverArt: '根据本局规则绘制', scoreCue: '碎星短跑',
    } })]);
    const art = get('create-event').and(page.locator('[data-seq="3"]'));
    await art.waitFor(); assert.match(await art.innerText(), /选用套件：星港轨道图集/u);
    assert.match(await get('create-event').and(page.locator('[data-seq="2"]')).innerText(), /玩法策划 → 美术指导/u);
    const artFacts = ['已交付', '选用套件：星港轨道图集', '原创分轨配乐：碎星短跑', '素材来源：平台审核素材库',
      '玩家角色：已绑定上传角色', '封面：根据本局规则绘制'];
    assert.doesNotMatch(await visibleCard('art', artFacts), /轨道小样|字节/u); // No measured size for this procedural cover.
    await visibleCard('plan', planFacts);
    assert.equal(await art.getByTestId('create-event-output').isVisible(), false);
    fixture.disconnect();
    fixture.advance({ stage: 'build' }, [event(4, 'build', 'builder', 'started', { inputSummary: { kitLabel: '星港轨道图集' } })]); // Committed during the gap.
    await get('create-event').and(page.locator('[data-seq="4"]')).waitFor();
    assert.deepEqual(state.connections, [1, 1, 3]); assert.equal(state.reads.length, 2, 'direct SSE resume, not polling');
    assert.deepEqual(await seqs(), [1, 2, 3, 4]);
    assert.match(await get('create-event').last().innerText(), /接手素材：星港轨道图集/u);
    fixture.advance({ stage: 'validate' }); // Empty status delta, no invented reviewer record.
    await get('create-job').and(page.locator('[data-stage="validate"]')).waitFor(); assert.deepEqual(await seqs(), [1, 2, 3, 4]);

    await get('create-history').selectOption(jobA);
    await get('create-job').and(page.locator('[data-status="failed"]')).waitFor(); await noStreams();
    assert.doesNotMatch(await visibleCard('art', ['原创分轨配乐：回收场夜班', '封面：原创标题插画（72,518 字节）']), /碎星短跑/u);
    assert.equal(await get('create-event-output').first().isVisible(), false);
    await get('create-history').selectOption(jobB); await feed('live').waitFor(); assert.equal(state.connections.at(-1), 4);
    assert.doesNotMatch(await visibleCard('art', artFacts), /字节|回收场夜班/u);
    await get('create-new').click(); await get('create-prompt').waitFor(); await noStreams();
    await get('create-history').selectOption(jobB); await feed('live').waitFor();
    assert.equal(await get('create-asset').count(), 0); assert.equal(state.jobs.length, 3);

    async function logout() {
      await page.getByRole('button', { name: '退出登录' }).click(); await page.getByRole('heading', { name: '邮箱登录' }).waitFor();
      assert.equal(await get('create-workspace').count(), 0); await noStreams();
    }
    async function login(account) {
      await page.getByLabel('邮箱', { exact: true }).fill(account.email); await page.getByLabel('密码').fill('fixture-only');
      await page.getByRole('button', { name: '登录', exact: true }).click(); await get('create-workspace').waitFor();
    }
    await logout(); const accountReads = state.reads.length, accountStreams = state.connections.length;
    await login(other); await get('create-prompt').waitFor();
    assert.equal(await get('create-history').count(), 0); assert.equal(await get('create-event').count(), 0);
    fixture.advance({ stage: 'validate' }, [event(5, 'build', 'builder', 'ok'), event(6, 'validate', 'reviewer', 'started')]);
    assert.equal(state.reads.length, accountReads); assert.equal(state.connections.length, accountStreams);
    await logout(); await login(user); await feed('live').waitFor(); assert.equal(state.connections.at(-1), 6);
    assert.deepEqual(await seqs(), [1, 2, 3, 4, 5, 6]); assert.equal(state.jobs.length, 3);

    const preFallback = state.reads.length;
    fixture.corruptFrame(); await feed('recovering').waitFor(); await noStreams();
    fixture.advance({ stage: 'validate' }, [event(7, 'validate', 'reviewer', 'ok', { outputSummary: { paths: 2 } })]);
    await feed('live').waitFor(); assert.equal(state.reads.length, preFallback + 1); assert.equal(state.connections.at(-1), 7);
    assert.equal(await get('create-preview').count(), 0, 'foreign terminal frame is never accepted');
    fixture.advance({ stage: 'store' }, [event(8, 'store', 'worker', 'started'), event(9, 'store', 'worker', 'ok', { outputSummary: { files: 3 } })]);
    await get('create-event').and(page.locator('[data-seq="9"]')).waitFor();
    fixture.advance({ status: 'succeeded', stage: 'done', versionId }); // No new rows, real draft receipt + EOF.
    await get('create-job').and(page.locator('[data-status="succeeded"]')).waitFor(); await feed('ended').waitFor(); await noStreams();
    assert.deepEqual(await seqs(), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.match(await get('create-station-repair').innerText(), /无返修记录/u);
    assert.match(await get('create-station-store').innerText(), /3 个草稿文件/u);
    await visibleCard('plan', planFacts); assert.doesNotMatch(await visibleCard('validate', ['实际检查：2 条路线']), /计划验收画面|归零/u);
    assert.ok(await get('create-workspace').evaluate(el => el.scrollWidth <= el.clientWidth), 'active desk fits 400px');
    await page.setViewportSize({ width: 1180, height: 820 });
    const main = await get('create-job').boundingBox(), log = await page.locator('ol[aria-label="按执行顺序排列的制作事件"]').boundingBox();
    assert.ok(main && log && main.x + main.width < log.x, 'desktop desk and handoffs sit side by side');
    const diagnostics = get('create-diagnostics'); await diagnostics.locator('summary').click();
    assert.match(await diagnostics.innerText(), /fixture-draft/u); await diagnostics.locator('summary').click();
    const terminalStreams = state.connections.length;
    const planner = get('create-event').first(); await planner.locator('summary').click();
    assert.match(await planner.getByTestId('create-event-output').innerText(), /surviveUntilEnd/);
    const journal = await page.evaluate(() => JSON.parse(sessionStorage.getItem('starport.create.v1:fixture-creator')));
    assert.deepEqual(journal, { selected: jobB, entries: [{ jobId: jobB }, { jobId: jobA }] });

    assert.match(await get('create-job').innerText(), /玩家视角.*本作操作与关卡回报/u);
    await get('create-preview').click();
    await get('play-error').and(page.locator('[data-code="UNAVAILABLE"]')).waitFor();
    assert.deepEqual(state.previewIds, [versionId]);
    assert.equal(await get('create-publish').count(), 0);
    await get('play-exit').click();
    await get('create-event').last().waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'create-preview');
    assert.equal(await get('create-job').getAttribute('data-version-id'), versionId);

    await get('create-publish').click();
    await get('create-error').and(page.locator('[data-code="BAD_RESPONSE"]')).waitFor();
    assert.equal(await get('create-public-link').count(), 0);
    assert.equal(await get('create-publish').textContent(), '重试发布');
    await get('create-publish').click();
    await get('create-public-link').waitFor();
    assert.equal(await get('create-public-link').getAttribute('href'), `/games/${gameId}`);
    assert.equal(await get('create-published-at').getAttribute('datetime'), publishedAt);
    assert.deepEqual(state.publishIds, [versionId, versionId]);
    await page.reload();
    await get('create-public-link').waitFor();
    assert.equal(state.publishIds.length, 2, 'reload must not replay publication');

    await get('create-history').selectOption(jobA);
    await get('create-job').and(page.locator('[data-status="failed"]')).waitFor();
    assert.equal(await get('create-retry').count(), 0, 'raw failed-job inputs do not survive reload');
    await get('create-history').selectOption(jobB);
    await get('create-public-link').waitFor();
    assert.equal(state.jobs.length, 3);
    assert.equal(state.connections.length, terminalStreams, 'terminal history never resubscribes');

    await get('create-new').click();
    await get('create-prompt').fill('再次创作');
    await get('create-submit').click();
    await get('create-error').and(page.locator('[data-code="IDEMPOTENCY_MISMATCH"]')).waitFor();
    assert.equal(await get('create-job').count(), 0);
    assert.equal(await get('create-retry').count(), 0, 'conflicting submission is not offered a same-key replay');
    assert.equal(await get('create-prompt').inputValue(), '再次创作');
    assert.equal(state.jobs.length, 4, 'conflict must not silently create or replay a job');
    assert.deepEqual(JSON.parse(state.jobs[3].body), { prompt: '再次创作', assets: [], preferences: { length: 'campaign' } });
    assert.deepEqual(state.errors, []);
  } finally { await browser.close(); }
});
