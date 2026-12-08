// Local browser fixture for the production Web bundle. API replies are synthetic;
// this is not the Compose/Worker/object-storage acceptance test.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const project = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const user = { id: 'fixture-creator', email: 'creator@example.test', displayName: 'Fixture creator' };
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
  const state = { uploads: [], jobs: [], errors: [], previewIds: [], publishIds: [], complete: false };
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
    const path = new URL(req.url, origin).pathname;
    if (path === '/create') return send(res, 200, index, 'text/html');
    if (assets.has(path)) return send(res, 200, assets.get(path), path.endsWith('.css') ? 'text/css' : 'text/javascript');
    const owner = req.headers.cookie === 'fixture=creator';
    if (!owner) return send(res, 401, { error: { code: 'AUTH_REQUIRED' } });
    if (req.method === 'POST') {
      assert.equal(req.headers.origin, origin, 'POST must carry the real page origin under no-referrer');
      assert.equal(req.headers.referer, `${origin}/create`);
      assert.equal(req.headers['sec-fetch-mode'], 'same-origin');
    }
    if (path === '/api/auth/me') return send(res, 200, user);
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
      events: [event(1, 'plan', 'planner', 'ok'), event(2, 'build', 'builder', 'error')],
      error: { code: 'FIXTURE_BUILD_FAILED', message: '规则构建未完成。' },
    });
    if (path === `/api/jobs/${jobB}`) return send(res, 200, {
      jobId: jobB, status: state.complete ? 'succeeded' : 'running', stage: state.complete ? 'done' : 'plan', mode: 'live',
      events: state.complete ? [event(3, 'done', 'worker', 'ok'), event(1, 'plan', 'planner', 'ok', {
        inputSummary: { promptChars: 8 }, outputSummary: { win: 'surviveUntilEnd' },
      }), event(2, 'build', 'builder', 'ok')] : [event(1, 'plan', 'planner', 'started')],
      ...(state.complete ? { versionId } : {}), // gameId is optional before the publication receipt.
    });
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
  return { origin, state, firstUpload, releaseFirst, finishedFirst };
}

test('Create guards writes, ignores a replaced upload, and restores observable jobs', { timeout: 90_000 }, async t => {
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

    await page.reload();
    await get('create-job').and(page.locator('[data-job-id="fixture-succeeded"][data-status="running"]')).waitFor();
    assert.equal(state.jobs.length, 3);
    state.complete = true;
    await get('create-job').and(page.locator('[data-status="succeeded"]')).waitFor();
    assert.deepEqual(await get('create-event').evaluateAll(events => events.map(el => el.dataset.seq)), ['1', '2', '3']);
    await get('create-event').first().locator('summary').click();
    assert.match(await get('create-event-output').innerText(), /surviveUntilEnd/);
    const journal = await page.evaluate(() => JSON.parse(sessionStorage.getItem('starport.create.v1:fixture-creator')));
    assert.deepEqual(journal, { selected: jobB, entries: [{ jobId: jobB }, { jobId: jobA }] });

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
