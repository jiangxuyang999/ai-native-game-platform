import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { enterPlayer } from '../tests/player-browser.mjs';
import { assertArtHandoff } from './verify-role-order.mjs';
import { canvasRuntime, campaignRuntime, rogueRuntime } from '@starport/contracts';
import { fullShowcase } from '../apps/server/src/showcase-inputs.ts';
import { archiveActionTestId, proveArchive } from '../packages/runtime/src/campaign/archive.ts';
import { validateCampaignSpec } from '../packages/runtime/src/campaign/spec.ts';
import { validateRogueSpec } from '../packages/runtime/src/rogue/spec.ts';

// Actual local Web/API/Worker/S3; never intercept or fabricate an application response.
const timeout = Number(process.env.TEST_BROWSER_TIMEOUT_MS || 45_000);
assert.ok(Number.isInteger(timeout) && timeout >= 5_000 && timeout <= 120_000);
const id = /^[A-Za-z0-9_-]{1,80}$/u;
const safePath = /^\/starport-private\/games\/[A-Za-z0-9_./-]{1,500}$/u;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const loopback = value => {
  const url = new URL(value);
  assert.equal(url.origin, value);
  assert.ok(['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  return value;
};
const web = loopback(process.env.TEST_WEB_ORIGIN ?? 'http://127.0.0.1:8080');
const objectOrigin = loopback(process.env.TEST_OBJECT_ORIGIN ?? 'http://127.0.0.1:8333');
assert.notEqual(web, objectOrigin);
const color = [233, 31, 170];
let browser, phase = 'configuration';
const proof = { mode: 'demo', runs: [] };

function fixturePng() {
  function chunk(type, bytes) {
    const out = Buffer.alloc(12 + bytes.length);
    out.writeUInt32BE(bytes.length, 0);
    out.write(type, 4, 'ascii');
    bytes.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
    return out;
  }
  const w = 16, h = 16;
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const rgb = Buffer.alloc((1 + w * 3) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgb.set(color, y * (1 + w * 3) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('tEXt', Buffer.from('Description\u0000strip-this-fixture-metadata')),
    chunk('IDAT', deflateSync(rgb)), chunk('IEND', Buffer.alloc(0))]);
}

function at(response, path, method = 'GET') {
  const u = new URL(response.url());
  return u.origin === web && u.pathname === path && response.request().method() === method;
}

async function context() {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  await ctx.route('**/*', route => [web, objectOrigin].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
  return ctx;
}

async function register(ctx) {
  const r = await ctx.request.post(`${web}/api/auth/register`, {
    headers: { Origin: web }, timeout, maxRedirects: 0,
    data: { email: `m2-test-${randomBytes(8).toString('hex')}@example.test`, password: randomBytes(24).toString('base64url') },
  });
  assert.equal(r.status(), 201);
}

async function jobTerminal(page, jobId) {
  // R3 may finish through the live feed, without making a final polling GET. Wait on this job's UI,
  // then independently corroborate the persisted detail through the same creator's read-only API.
  const terminal = page.getByTestId('create-job').and(page.locator(`[data-job-id="${jobId}"]`))
    .and(page.locator('[data-status="succeeded"], [data-status="failed"]'));
  await terminal.waitFor({ timeout: Math.max(100_000, timeout) });
  const detail = await page.request.get(`${web}/api/jobs/${jobId}`, { timeout, maxRedirects: 0 });
  assert.equal(detail.status(), 200);
  const job = await detail.json();
  assert.equal(await terminal.getAttribute('data-status'), job.status);
  if (job.status === 'failed' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(job.error?.code ?? '')) phase += ` (${job.error.code})`;
  assert.equal(job.status, 'succeeded');
  assert.equal(job.jobId, jobId);
  assert.equal(job.mode, 'demo');
  assert.equal(job.stage, 'done');
  assert.match(job.gameId, id);
  assert.match(job.versionId, id);
  assert.ok(job.events.length >= 5);
  assertArtHandoff(job.events);
  const stages = new Set(job.events.map(event => event.stage));
  for (const stage of ['plan', 'build', 'validate', 'store', 'done']) assert.ok(stages.has(stage));
  assert.ok(job.events.some(event => event.stage === 'plan' && event.role === 'planner' && typeof event.outputSummary === 'object'));
  assert.ok(job.events.some(event => event.stage === 'build' && event.role === 'builder' && typeof event.outputSummary === 'object'));
  assert.ok(job.events.some(event => event.stage === 'plan' && event.outcome === 'queued'));
  assert.ok(job.events.some(event => event.outcome === 'started'));
  for (const [i, event] of job.events.entries()) {
    assert.equal(event.seq, i + 1);
    assert.ok(typeof event.summary === 'string' && event.summary.length > 0 && Number.isInteger(event.elapsedMs) && event.elapsedMs >= 0);
  }
  return job;
}

async function startVersion(page, versionId, title) {
  const menu = await enterPlayer(page, { title, observeIdle: true, timeout });
  assert.equal(await page.getByTestId('play-version').getAttribute('data-version-id'), versionId);
  assert.equal(await page.getByTestId('play-runner').getAttribute('sandbox'), 'allow-scripts');
  return menu;
}

// Chromium under heavy emulation may discard a response body from the DevTools
// buffer after it has already delivered it to the page. Capture eagerly. If
// CDP alone lost a body, corroborate it with a separate read and label the
// source. Never substitute or serve a response to the application.
const lostBody = /Network\.getResponseBody/iu;
function observe(page) {
  const downloads = new Map();
  const tickets = new WeakMap();
  function capture(response) {
    return response.body().then(bytes => ({ bytes }), error => ({ error }));
  }
  function handler(response) {
    const url = new URL(response.url());
    if (response.request().resourceType() !== 'fetch') return;
    if (url.origin === objectOrigin && safePath.test(url.pathname)) {
      downloads.set(url.pathname, { response, body: response.status() === 200 ? capture(response) : undefined });
    }
    if (url.origin === web && /^\/api\/(?:games\/[A-Za-z0-9_-]+\/play|versions\/[A-Za-z0-9_-]+\/preview)$/u.test(url.pathname) && response.status() === 200) {
      tickets.set(response, capture(response));
    }
  }
  page.on('response', handler);
  return { page, downloads, tickets, end: () => page.off('response', handler) };
}

async function checkedBody(pending, reread) {
  assert.ok(pending, 'browser must have fetched the response');
  const { bytes, error } = await pending;
  if (bytes) return { bytes, source: 'browser-response' };
  if (!lostBody.test(error?.message ?? '')) throw error;
  return { bytes: await reread(), source: 'separate-http-check' };
}

async function checkObjects(trace, response, job, options = {}) {
  assert.equal(response.status(), 200);
  const ticketUrl = new URL(response.url());
  assert.equal(ticketUrl.origin, web);
  const { bytes: ticketBytes, source: ticketRead } = await checkedBody(trace.tickets.get(response), async () => {
    // Exact same read-only ticket endpoint, in the same owner/visitor context.
    const received = await trace.page.request.get(`${web}${ticketUrl.pathname}`, { timeout, maxRedirects: 0 });
    assert.equal(received.status(), 200);
    try { return await received.body(); } finally { await received.dispose(); }
  });
  const descriptor = JSON.parse(ticketBytes);
  assert.equal(descriptor.gameId, job.gameId);
  assert.equal(descriptor.versionId, job.versionId);
  const entries = { manifest: descriptor.manifest, ...descriptor.downloads };
  const wantsAsset = options.wantsAsset ?? Object.hasOwn(descriptor.downloads, 'player');
  assert.deepEqual(Object.keys(entries).sort(), (wantsAsset ? ['manifest', 'spec', 'cover', 'player'] : ['manifest', 'spec', 'cover']).sort());
  const objectProof = [];
  let manifest, spec;
  for (const [key, entry] of Object.entries(entries)) {
    const url = new URL(entry.url);
    assert.equal(url.origin, objectOrigin);
    assert.match(url.pathname, safePath);
    assert.ok(url.pathname.startsWith(`/starport-private/games/${job.gameId}/${job.versionId}/`));
    const observed = trace.downloads.get(url.pathname);
    assert.ok(observed, 'browser must download each indexed object');
    const fetched = observed.response;
    assert.equal(fetched.status(), 200);
    const fetchedUrl = new URL(fetched.url());
    assert.equal(fetchedUrl.origin, objectOrigin);
    assert.equal(fetchedUrl.pathname, url.pathname);
    if (ticketRead === 'browser-response') assert.equal(fetchedUrl.href === url.href, true, 'browser uses this exact ticket');
    assert.equal(fetched.request().method(), 'GET');
    const headers = await fetched.request().allHeaders();
    assert.equal(headers.origin, web);
    assert.equal(headers.cookie, undefined);
    assert.equal(headers.referer, undefined);
    assert.equal(fetched.headers()['access-control-allow-origin'], web);
    const { bytes, source: digestRead } = await checkedBody(observed.body, async () => {
      // Use the exact address observed from the browser (not a newly signed URL).
      const read = await fetch(fetchedUrl, { redirect: 'error', signal: AbortSignal.timeout(Math.min(timeout, 10_000)) });
      assert.equal(read.status, 200);
      assert.equal(Number(read.headers.get('content-length')), entry.bytes);
      return Buffer.from(await read.arrayBuffer());
    });
    assert.equal(bytes.length, entry.bytes);
    assert.equal(hash(bytes), entry.sha256);
    if (key === 'manifest') manifest = JSON.parse(bytes);
    if (key === 'spec') spec = JSON.parse(bytes);
    if (key === 'player') {
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      if (options.wantsAsset) assert.ok(!bytes.includes(Buffer.from('strip-this-fixture-metadata')));
    }
    objectProof.push({ id: key, path: url.pathname, bytes: bytes.length, hash: entry.sha256, status: fetched.status(), digestRead });
  }
  assert.equal(manifest?.versionId, job.versionId);
  const runtime = options.runtime ?? canvasRuntime;
  assert.equal(manifest?.runtime, runtime);
  if (runtime === canvasRuntime) assert.ok(Number.isInteger(spec?.durationSec));
  else spec = runtime === campaignRuntime ? validateCampaignSpec(spec) : validateRogueSpec(spec);
  if (options.durationSec !== undefined) assert.equal(spec.durationSec, options.durationSec);
  assert.equal(spec?.player.imageRef, wantsAsset ? 'player' : undefined);
  assert.equal(manifest?.files.some(file => file.id === 'player'), wantsAsset);
  return { spec, objectProof, ticketRead };
}

async function canvasColor(page) {
  return page.getByTestId('play-runner').contentFrame().locator('canvas').evaluate(canvas =>
    [...canvas.getContext('2d').getImageData(240, 266, 1, 1).data].slice(0, 3));
}

async function focusPlayCanvas(page) {
  const canvas = page.getByTestId('play-runner').contentFrame().locator('canvas');
  const hasFocus = () => canvas.evaluate(node => node.ownerDocument.hasFocus() && node.ownerDocument.activeElement === node);
  await page.bringToFront();
  await canvas.click();
  if (!await hasFocus()) {
    // Headless pointer focus can race a frame switch. Tab is also an advertised
    // user path. Don't focus the canvas by script or synthesize its key events.
    await page.getByTestId('play-restart').focus();
    await page.keyboard.press('Tab');
  }
  await page.getByTestId('play-runner').contentFrame().locator('canvas:focus').waitFor();
  assert.equal(await hasFocus(), true, 'the runner canvas must have keyboard focus');
}

async function playToEnd(page, expected) {
  const hud = page.getByTestId('play-state');
  await focusPlayCanvas(page);
  await page.keyboard.down('ArrowLeft');
  try {
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="play-state"]')?.getAttribute('data-x')) <= 15,
      undefined, { polling: 100, timeout });
  } finally { await page.keyboard.up('ArrowLeft'); }
  await page.getByTestId('play-outcome').waitFor({ timeout: 30_000 + Math.max(35_000, timeout) });
  const [result, reason, score, hp, elapsedMs] = await Promise.all(['result', 'reason', 'score', 'hp', 'elapsed-ms']
    .map(key => hud.getAttribute(`data-${key}`)));
  assert.equal(reason, expected);
  assert.equal(result, expected === 'survived' ? 'won' : 'lost');
  assert.equal(Number(elapsedMs), 30_000);
  assert.equal(Number(score), 0);
  assert.ok(Number(hp) > 0);
  return { result, reason, score: Number(score), hp: Number(hp), elapsedMs: Number(elapsedMs) };
}

try {
  const tmp = fileURLToPath(new URL('../.local/browser-tmp/', import.meta.url));
  await mkdir(tmp, { recursive: true });
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = tmp;
  phase = 'launch local Chromium';
  browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    channel: process.env.BROWSER_EXECUTABLE ? undefined : process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
    args: ['--disable-background-networking', '--no-first-run', '--no-proxy-server'], timeout });
  const creator = await context(), other = await context(), anonymous = await context();
  const page = await creator.newPage(), visitor = await anonymous.newPage();
  for (const tab of [page, visitor]) { tab.setDefaultTimeout(timeout); tab.setDefaultNavigationTimeout(timeout); }
  phase = 'register the creator through the real Create page';
  assert.equal((await page.goto(`${web}/create`))?.status(), 200);
  await page.getByRole('button', { name: '没有账号？注册', exact: true }).click();
  await page.getByLabel('邮箱', { exact: true }).fill(`m2-test-${randomBytes(8).toString('hex')}@example.test`);
  await page.getByLabel('密码', { exact: true }).fill(randomBytes(24).toString('base64url'));
  const [registration] = await Promise.all([page.waitForResponse(r => at(r, '/api/auth/register', 'POST')),
    page.getByRole('button', { name: '注册', exact: true }).click()]);
  assert.equal(registration.status(), 201);
  await page.getByTestId('create-workspace').waitFor();
  await register(other);
  const request = (ctx, path, key, data) => ctx.request.post(`${web}${path}`, { timeout, maxRedirects: 0,
    headers: { Origin: web, ...(key ? { 'Idempotency-Key': key } : {}) }, ...(data ? { data } : {}) });
  const read = (ctx, path) => ctx.request.get(`${web}${path}`, { timeout, maxRedirects: 0 });
  const getCatalog = async ctx => (await (await read(ctx, '/api/games')).json()).items;
  const baseline = await getCatalog(anonymous);
  const coldTitle = new Map(fullShowcase.map(sample => [sample.input.prompt.match(/^「([^」]+)」/u)?.[1],sample.genre]));
  proof.initialPublic = baseline.map(({ gameId, publishedVersionId }) => ({ gameId, versionId: publishedVersionId }));
  if (process.env.TEST_EXPECT_CLEAN_SEEDS === '1') {
    phase = 'cold public seed count';
    assert.equal(baseline.length, fullShowcase.length);
    assert.deepEqual(baseline.map(seed => seed.title).sort(), [...coldTitle.keys()].sort());
    assert.equal(baseline.filter(row => row.tags.includes('完整战役')).length, fullShowcase.length);
    await visitor.goto(web);
    const search = visitor.getByRole('searchbox', { name: '搜索作品' });
    const tag = visitor.getByLabel('按标签筛选');
    await search.fill('余烬回收班'); await tag.selectOption('完整战役');
    assert.equal(await visitor.getByTestId('game-card').count(), 1);
    assert.equal(await visitor.getByTestId('game-card').locator('h3').textContent(), '余烬回收班');
    await search.fill('这个关键字不会命中任何星港作品');
    await visitor.getByRole('button', { name: '清空筛选' }).click();
    assert.equal(await visitor.getByTestId('game-card').count(), baseline.length);
    proof.catalogFilter = { titleAndTag: true, emptyStateAndClear: true };
    proof.seedPlay = [];
    for (const [index, seed] of baseline.entries()) {
      const label = `cold sample ${index + 1}`;
      phase = `${label}: validate catalog metadata`;
      assert.match(seed.gameId, id); assert.match(seed.publishedVersionId, id);
      assert.ok(seed.title && seed.summary && seed.author && seed.tags.length && Number.isFinite(Date.parse(seed.publishedAt)));
      phase = `${label}: navigate to the public game card`;
      const trace = observe(visitor);
      await visitor.bringToFront();
      assert.equal((await visitor.goto(web))?.status(), 200);
      const link = visitor.getByTestId('play-link').and(visitor.locator(`[href="/games/${seed.gameId}"]`));
      const card = visitor.getByTestId('game-card').filter({ has: link });
      assert.equal(await card.locator('h3').textContent(), seed.title);
      assert.equal(await card.locator('.card-body > p').textContent(), seed.summary);
      assert.equal(await card.locator('.card-meta > span').textContent(), seed.author);
      assert.deepEqual(await card.locator('.card-tags > span').allTextContents(), seed.tags.filter(tag => !['完整战役', '本地演示'].includes(tag)));
      assert.match(await card.locator('.card-badge').innerText(), /完整战役/u);
      assert.equal(await card.locator('time').getAttribute('datetime'), seed.publishedAt);
      phase = `${label}: decode the catalog cover`;
      const cover = card.locator('img');
      await cover.scrollIntoViewIfNeeded();
      await cover.evaluate(img => img.decode());
      phase = `${label}: click through and receive the Play ticket`;
      const path = `/api/games/${seed.gameId}/play`;
      const [ticket] = await Promise.all([visitor.waitForResponse(r => at(r, path)), link.click()]);
      const versionId = seed.publishedVersionId;
      phase = `${label}: load and start the isolated runner`;
      const titleScreen = await startVersion(visitor, versionId, seed.title);
      phase = `${label}: prove Play response, CORS and content digests`;
      const family = coldTitle.get(seed.title);
      const runtime = family === 'rogue' ? rogueRuntime : family ? campaignRuntime : canvasRuntime;
      const files = await checkObjects(trace, ticket, { gameId: seed.gameId, versionId }, { runtime });
      trace.end();
      assert.equal(files.spec.title, seed.title);
      let interaction;
      if (runtime === canvasRuntime) {
        const hud = visitor.getByTestId('play-state');
        const y = Number(await hud.getAttribute('data-y'));
        phase = `${label}: focus the sandboxed canvas`;
        await focusPlayCanvas(visitor);
        phase = `${label}: verify real ArrowUp movement`;
        await visitor.keyboard.down('ArrowUp');
        try {
          await visitor.waitForFunction(initial => Number(document.querySelector('[data-testid="play-state"]')?.getAttribute('data-y')) < initial - 5,
            y, { timeout: Math.min(timeout, 20_000), polling: 100 });
        } finally { await visitor.keyboard.up('ArrowUp'); }
        const movedY = Number(await hud.getAttribute('data-y'));
        assert.ok(movedY < y);
        interaction = { movement: { initialY: y, movedY }, rules: files.spec.win, durationSec: files.spec.durationSec };
      } else {
        phase = `${label}: exercise the real ${family} controls`;
        const frame = visitor.getByTestId('play-runner').contentFrame();
        if (runtime === rogueRuntime) {
          await frame.locator('[data-testid="rogue-run"][data-phase="fight"][data-wave="1"]').waitFor();
          interaction = { waves: files.spec.waves.length, firstAction: 'start directly from the title' };
        } else {
          assert.equal(files.spec.family, family);
          if (family === 'adventure') {
            await frame.getByTestId('sail-scan').click();
            assert.equal(await frame.getByTestId('sail-runner').getAttribute('data-turn'), '1');
          } else if (family === 'defense') {
            await frame.getByTestId('grid-start').click();
            await frame.locator('[data-testid="grid-runner"][data-phase="wave"]').waitFor();
          } else {
            const action = proveArchive(files.spec, 0, [])[0];
            await frame.getByTestId(archiveActionTestId(action)).click();
            await frame.getByTestId('archive-location').waitFor();
          }
          interaction = { chapters: files.spec.chapters.length, firstAction: { adventure:'scan', defense:'start wave', mystery:'visit evidence site' }[family] };
        }
      }
      phase = `${label}: exit back to the public game card`;
      await visitor.getByTestId('play-exit').click();
      await link.waitFor();
      proof.seedPlay.push({ gameId: seed.gameId, versionId, title: seed.title, titleScreen, runtime, coverDecoded: true, ...interaction,
        ticketRead: files.ticketRead, publishedObjectPaths: files.objectProof });
    }
    phase = 'featured covers are distinct';
    const coverHashes = proof.seedPlay.map(item => item.publishedObjectPaths.find(file => file.id === 'cover')?.hash);
    assert.ok(coverHashes.every(Boolean));
    assert.equal(new Set(coverHashes).size, fullShowcase.length);
    proof.catalogFilter.distinctCovers = true;
  }
  assert.equal((await request(anonymous, '/api/jobs', randomUUID(), { prompt: '30 秒坚持', assets: [] })).status(), 401);
  phase = 'asset upload rejects wrong format and oversized files';
  const postFile = async (ctx, name, buffer) => await ctx.request.post(`${web}/api/assets`, { timeout, maxRedirects: 0,
    headers: { Origin: web }, multipart: { file: { name, mimeType: 'image/png', buffer } } });
  assert.equal((await postFile(anonymous, 'fixture.png', fixturePng())).status(), 401);
  const invalid = await postFile(creator, 'not-an-image.png', Buffer.from('not an image'));
  assert.ok([415, 422].includes(invalid.status()));
  const oversized = await postFile(creator, 'oversized.png', Buffer.alloc(2 * 1024 * 1024 + 1));
  assert.equal(oversized.status(), 413);
  proof.invalidImage = { wrongFormat: invalid.status(), oversized: oversized.status(), anonymousUpload: 401 };

  const nameToken = randomBytes(3).toString('hex');
  const runs = [
    { prompt: `「星潮采集${nameToken}」：用方向键移动，30 秒内收集 5 颗星，撞到碎片扣 1 点生命。`, wantsAsset: true,
      win: { when: 'scoreAtLeast', value: 5 }, reason: 'timeout' },
    { prompt: `「航道保卫${nameToken}」：不需要收集，躲过碎片坚持 30 秒即胜，撞到碎片扣 1 点生命。`, wantsAsset: false,
      win: { when: 'surviveUntilEnd' }, reason: 'survived' },
  ];
  for (const item of runs) {
    phase = `open Create (${item.win.when})`;
    assert.equal((await page.goto(`${web}/create`))?.status(), 200);
    await page.getByTestId('create-workspace').waitFor();
    // The first completed job may be recovered after refresh. A visible new-job control starts a blank composer.
    const reset = page.getByTestId('create-new');
    if (await reset.isVisible()) await reset.click();
    const prompt = page.getByTestId('create-prompt');
    await prompt.fill(item.prompt);
    let assetId;
    if (item.wantsAsset) {
      phase = 'upload a real PNG through the composer';
      const [upload] = await Promise.all([
        page.waitForResponse(r => at(r, '/api/assets', 'POST')),
        page.getByTestId('create-upload').setInputFiles({ name: 'fixture-ship.png', mimeType: 'image/png', buffer: fixturePng() }),
      ]);
      assert.equal(upload.status(), 201);
      const asset = await upload.json();
      assert.match(asset.assetId, id);
      assert.equal(asset.width, 16); assert.equal(asset.height, 16);
      assetId = asset.assetId;
      assert.equal((await request(other, '/api/jobs', randomUUID(), { prompt: item.prompt, assets: [{ id: assetId, slot: 'player' }] })).status(), 404);
    }
    phase = `submit and observe ${item.win.when}`;
    let job;
    // Subscribe before clicking, including for an unusually fast Worker.
    const submission = page.waitForResponse(r => at(r, '/api/jobs', 'POST'));
    const terminal = submission.then(async response => {
      assert.equal(response.status(), 202);
      const { jobId, status } = await response.json();
      assert.match(jobId, id); assert.equal(status, 'pending');
      return jobTerminal(page, jobId);
    });
    [job] = await Promise.all([terminal, page.getByTestId('create-submit').click()]);
    const enrolled = await submission;
    const key = enrolled.request().headers()['idempotency-key'];
    assert.match(key, id);
    const payload = { prompt: item.prompt, assets: assetId ? [{ id: assetId, slot: 'player' }] : [] };
    const replay = await request(creator, '/api/jobs', key, payload);
    assert.equal(replay.status(), 202); assert.equal((await replay.json()).jobId, job.jobId);
    assert.equal((await request(creator, '/api/jobs', key, { ...payload, prompt: `${item.prompt} 更换创意` })).status(), 409);
    await page.locator('[data-testid="create-job"][data-status="succeeded"]').waitFor();
    const timeline = page.getByTestId('create-event');
    assert.equal(await timeline.count(), job.events.length);
    for (const role of ['planner', 'artdirector', 'builder']) {
      const event = page.locator(`[data-testid="create-event"][data-role="${role}"][data-outcome="ok"]`).first();
      await event.locator('summary').click();
      const rendered = event.getByTestId('create-event-output');
      await rendered.waitFor();
      assert.ok(Object.keys(JSON.parse(await rendered.textContent())).length > 0);
    }
    phase = 'refresh the completed task without resubmitting';
    assert.equal((await page.reload())?.status(), 200);
    await page.locator(`[data-testid="create-job"][data-job-id="${job.jobId}"][data-status="succeeded"]`).waitFor();

    phase = 'owner-only draft, no anonymous listing or playback';
    const previewUrl = `/api/versions/${job.versionId}/preview`;
    const playUrl = `/api/games/${job.gameId}/play`;
    assert.equal((await read(other, `/api/jobs/${job.jobId}`)).status(), 404);
    assert.equal((await read(other, previewUrl)).status(), 404);
    assert.equal((await read(anonymous, previewUrl)).status(), 401);
    assert.equal((await request(other, `/api/versions/${job.versionId}/publish`)).status(), 404);
    assert.equal((await request(anonymous, `/api/versions/${job.versionId}/publish`)).status(), 401);
    assert.equal((await read(anonymous, playUrl)).status(), 404);
    assert.ok(!(await getCatalog(anonymous)).some(game => game.gameId === job.gameId));

    phase = 'creator preview loads and draws the same remote version';
    const preview = observe(page);
    const [previewTicket] = await Promise.all([page.waitForResponse(r => at(r, previewUrl)), page.getByTestId('create-preview').click()]);
    await page.getByTestId('play-title').waitFor({ timeout }); // Verified files have arrived; no runner yet.
    const before = await checkObjects(preview, previewTicket, job, { wantsAsset: item.wantsAsset, durationSec: 30 });
    const previewTitle = await startVersion(page, job.versionId, before.spec.title);
    preview.end();
    assert.deepEqual(before.spec.win, item.win);
    if (item.wantsAsset) assert.deepEqual(await canvasColor(page), color);
    if (await page.getByTestId('create-publish').count() === 0) await page.getByTestId('play-exit').click();

    phase = 'explicit publication and idempotent receipt';
    const publishUrl = `/api/versions/${job.versionId}/publish`;
    const [published] = await Promise.all([page.waitForResponse(r => at(r, publishUrl, 'POST')), page.getByTestId('create-publish').click()]);
    assert.equal(published.status(), 200);
    const receipt = await published.json();
    assert.deepEqual([receipt.gameId, receipt.versionId], [job.gameId, job.versionId]);
    assert.ok(Number.isFinite(Date.parse(receipt.publishedAt)));
    await page.getByTestId('create-public-link').waitFor();
    const republish = await request(creator, publishUrl);
    assert.equal(republish.status(), 200); assert.deepEqual(await republish.json(), receipt);
    assert.equal((await getCatalog(anonymous)).filter(game => game.gameId === job.gameId).length, 1);

    phase = 'independent anonymous Home and remote Play';
    const publicProof = observe(visitor);
    assert.equal((await visitor.goto(web))?.status(), 200);
    const link = visitor.getByTestId('play-link').and(visitor.locator(`[href="/games/${job.gameId}"]`));
    const [playTicket] = await Promise.all([visitor.waitForResponse(r => at(r, playUrl)), link.click()]);
    const publicTitle = await startVersion(visitor, job.versionId, before.spec.title);
    const after = await checkObjects(publicProof, playTicket, job, { wantsAsset: item.wantsAsset, durationSec: 30 });
    publicProof.end();
    assert.deepEqual(after.spec, before.spec);
    const facts = files => files.map(({ digestRead: _digestSource, ...file }) => file);
    assert.deepEqual(facts(after.objectProof), facts(before.objectProof));
    if (item.wantsAsset) assert.deepEqual(await canvasColor(visitor), color);
    for (const file of after.objectProof) {
      const unsigned = await anonymous.request.get(`${objectOrigin}${file.path}`, { timeout, maxRedirects: 0 });
      assert.equal(unsigned.status(), 403);
    }
    phase = `play the real ${item.win.when} predicate to its game result`;
    const outcome = await playToEnd(visitor, item.reason);
    proof.runs.push({ previewTitle, publicTitle, jobId: job.jobId, gameId: job.gameId, versionId: job.versionId, publishedAt: receipt.publishedAt,
      ...(assetId ? { assetId, playerCanvasRgb: color } : {}), rules: item.win, durationSec: before.spec.durationSec,
      previewTicketRead: before.ticketRead, publishedTicketRead: after.ticketRead, previewObjectPaths: before.objectProof,
      publishedObjectPaths: after.objectProof, unsignedStatus: 403, outcome,
      events: job.events.map(({ seq, stage, role, outcome, elapsedMs }) => ({ seq, stage, role, outcome, elapsedMs })),
      duplicateCreateSameJob: true, duplicatePublishSameTimestamp: true, crossAccountDenied: true, draftAbsentForAnonymous: true,
      taskRestoredOnReload: true, plannerAndBuilderSummariesRendered: true });
  }
  console.log(JSON.stringify({ browser: browser.version(), ...proof }, null, 2));
} catch (error) {
  // No Playwright call logs, credentials, full input, headers, or signed URLs.
  const message = typeof error?.message === 'string' ? error.message : '';
  const hints = [
    [/strict mode violation/iu, 'locator-not-unique'],
    [/Network\.getResponseBody/iu, 'response-body-unavailable'],
    [/net::ERR_ABORTED/u, 'navigation-aborted'],
    [/net::ERR_CONNECTION_RESET/u, 'connection-reset'],
    [/target .*closed|execution context was destroyed/iu, 'page-context-ended'],
    [/image cannot be decoded|EncodingError/iu, 'image-decode-failed'],
  ];
  const hint = hints.find(([pattern]) => pattern.test(message))?.[1];
  console.error(`M2 Create check failed at ${phase} (${error?.name ?? 'Error'}${hint ? `; ${hint}` : ''}).`);
  if (Array.isArray(proof.seedPlay)) console.error(`Completed public sample checks: ${proof.seedPlay.length}/${fullShowcase.length}.`);
  for (const done of proof.runs) console.error(`Completed prior scenario (${done.rules.when}, job ${done.jobId}, version ${done.versionId}).`);
  process.exitCode = 1;
} finally { await browser?.close(); }
