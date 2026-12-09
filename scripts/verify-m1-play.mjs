import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { enterPlayer } from '../tests/player-browser.mjs';

// Default: actual anonymous Home → Play on loopback Compose, no request mocks.
// --fixture: built frontend + two local HTTP servers for controlled bad artifacts.
const fixtureMode = process.argv.includes('--fixture');
const actionTimeout = Number(process.env.TEST_BROWSER_TIMEOUT_MS || 30_000);
assert.ok(Number.isInteger(actionTimeout) && actionTimeout >= 5_000 && actionTimeout <= 120_000, 'test browser timeout range');
const dist = fileURLToPath(new URL('../apps/web/dist/', import.meta.url));
const idPattern = /^[A-Za-z0-9_-]{1,80}$/u;
const digest = data => createHash('sha256').update(data).digest('hex');
const json = data => Buffer.from(JSON.stringify(data));
const knownPath = /^\/[A-Za-z0-9_./-]{1,512}$/u;
let step = 'configuration';
let browser, fixture;

function localOrigin(raw) {
  const url = new URL(raw);
  if (raw !== url.origin || !['http:', 'https:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Expected a loopback HTTP origin');
  return url.origin;
}

function png(width, height, color) {
  function part(tag, data) {
    const block = Buffer.alloc(data.length + 12);
    block.writeUInt32BE(data.length);
    block.write(tag, 4, 'ascii');
    data.copy(block, 8);
    block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4);
    return block;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.alloc((1 + width * 3) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = y * (1 + width * 3) + 1 + x * 3;
    rows.set(color, offset);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', header), part('IDAT', deflateSync(rows)), part('IEND', Buffer.alloc(0))]);
}

const cases = {
  blocked: 'OBJECT', redirect: 'OBJECT', length: 'INTEGRITY', hash: 'INTEGRITY',
  schema: 'SPEC', 'missing-image': 'SPEC', png: 'IMAGE', 'bad-path': 'MANIFEST',
  index: 'MANIFEST', 'wrong-origin': 'DESCRIPTOR', 'expired-changed': 'VERSION_CHANGED',
};
const modes = ['good', 'expired', 'checkpoint', ...Object.keys(cases)];
function artifactFor(gameId, versionId, mode, web, objects, count, checkpointSpec) {
  const spec = mode === 'checkpoint' ? checkpointSpec : {
    schema: 'arcade.game/1', title: '验证 <b>轨道</b>', instructions: '用方向键移动，拾取一颗星。', durationSec: 10,
    player: { move: 'arrows', speed: 4, hp: 2, imageRef: 'player' },
    entities: [{ id: 'star', kind: 'pickup', motion: 'fall', everyMs: 500 }],
    onTouch: [{ entity: 'star', op: 'score', amount: 1, consume: true }],
    win: { when: 'scoreAtLeast', value: 1 }, lose: ['hpZero', 'timeout'],
  };
  const { title } = spec;
  if (mode === 'schema') spec.unknownField = 'not part of the rules schema';
  const root = `/fixture/games/${gameId}/${versionId}/attempt-1`;
  const signed = name => `${objects}${root}/${name}?fixture=${count}`;
  const files = [
    { id: 'spec', path: 'game.json', kind: 'rules', mime: 'application/json', data: json(spec) },
    { id: 'cover', path: 'cover.png', kind: 'image', mime: 'image/png', data: mode === 'png' ? Buffer.from('not an image') : png(64, 32, [43, 60, 120]) },
    ...(!spec.player.imageRef || mode === 'missing-image' ? [] : [{ id: 'player', path: 'assets/player.png', kind: 'image', mime: 'image/png', data: png(16, 16, [25, 237, 87]) }]),
  ];
  const manifest = json({ format: 'arcade.manifest/1', versionId, runtime: mode === 'checkpoint' ? 'arcade.stage/1' : 'arcade.canvas/1', entry: 'spec',
    files: files.map(({ id, path, kind, mime, data }) => ({ id, path: mode === 'bad-path' && id === 'spec' ? '../game.json' : path,
      kind, mime, bytes: data.length, sha256: digest(data) })) });
  const downloads = Object.fromEntries(files.map(({ id, path, data }) => [id, { url: signed(path), bytes: data.length, sha256: digest(data) }]));
  if (mode === 'index') downloads.spec.sha256 = '0'.repeat(64);
  if (mode === 'wrong-origin') downloads.spec.url = `${web}/__play_canary`;
  const ticket = { gameId, versionId, expiresAt: new Date(Date.now() + (mode.startsWith('expired') && count === 1 ? -60_000 : 300_000)).toISOString(),
    manifest: { url: signed('manifest.json'), bytes: manifest.length, sha256: digest(manifest) }, downloads };
  const served = [
    { path: 'manifest.json', mime: 'application/json', data: manifest },
    ...files.map(file => ({ ...file, data: file.id !== 'spec' ? file.data : mode === 'length' ? Buffer.concat([file.data, Buffer.from(' ')]) :
      mode === 'hash' ? Buffer.concat([file.data.subarray(0, -1), Buffer.from(' ')]) : file.data })),
  ].map(file => ({ ...file, pathname: root + '/' + file.path, status: file.path !== 'game.json' ? 200 : mode === 'blocked' ? 403 : mode === 'redirect' ? 302 : 200 }));
  return { title, served, ticket };
}

async function startFixture() {
  await readFile(join(dist, 'index.html'));
  const { makeCheckpointSpec, checkSaveAcrossTabs } = await import('../tests/player-browser-fixture.mjs');
  const checkpointSpec = makeCheckpointSpec();
  const servers = [];
  const counts = new Map(), files = new Map();
  const canaries = [];
  let web, objects;
  const close = () => Promise.all(servers.map(server => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  })));
  async function listen(handler) {
    const server = createServer((req, res) => { void handler(req, res).catch(() => { res.statusCode = 500; res.end(); }); });
    servers.push(server);
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    return `http://127.0.0.1:${server.address().port}`;
  }
  function send(res, status, data, mime = 'application/json') {
    res.writeHead(status, { 'Content-Type': mime, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  }
  function make(gameId, count) {
    const mode = gameId.slice('fixture-'.length);
    const versionId = `${gameId}-v${mode === 'expired-changed' && count > 1 ? 2 : 1}`;
    const item = artifactFor(gameId, versionId, mode, web, objects, count, checkpointSpec);
    for (const file of item.served) files.set(file.pathname, file);
    return item;
  }
  try {
    objects = await listen(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', web);
      res.setHeader('Vary', 'Origin');
      const path = new URL(req.url, objects).pathname;
      if (path === '/__play_canary') { canaries.push('objects'); return send(res, 204); }
      const item = files.get(path);
      if (!item) return send(res, 404);
      if (item.status === 302) res.setHeader('Location', '/__play_canary');
      send(res, item.status, item.status === 200 ? item.data : undefined, item.mime);
    });
    web = await listen(async (req, res) => {
      const path = new URL(req.url, web).pathname;
      if (path === '/__play_canary') { canaries.push('web'); return send(res, 204); }
      if (path === '/api/client-config') return send(res, 200, json({ objectOrigin: objects }));
      if (path === '/api/auth/me') return send(res, 401, '{}');
      if (path === '/api/games') {
        const { title, ticket } = make('fixture-good', 1);
        return send(res, 200, json({ items: [{ gameId: ticket.gameId, publishedVersionId: ticket.versionId, title, summary: 'Loopback fixture',
          author: 'Fixture', tags: ['回归'], coverUrl: ticket.downloads.cover.url, publishedAt: '2026-01-01T00:00:00Z' }] }));
      }
      const gameId = /^\/api\/games\/(fixture-[A-Za-z-]+)\/play$/u.exec(path)?.[1];
      if (gameId && modes.includes(gameId.slice('fixture-'.length))) {
        const count = (counts.get(gameId) ?? 0) + 1;
        counts.set(gameId, count);
        return send(res, 200, json(make(gameId, count).ticket));
      }
      if (path.startsWith('/api/')) return send(res, 404, '{}');
      if (/^\/assets\/[\w.-]+$/u.test(path)) {
        return send(res, 200, await readFile(join(dist, path.slice(1))), extname(path) === '.js' ? 'text/javascript' : 'text/css');
      }
      send(res, 200, await readFile(join(dist, 'index.html')), 'text/html; charset=utf-8');
    });
    return { web, objects, close, counts, canaries, checkSaves: ctx => checkSaveAcrossTabs(ctx, web, checkpointSpec) };
  } catch (error) { await close(); throw error; }
}

async function status(page, expected) {
  await page.waitForFunction(state => [state, 'error'].includes(document.querySelector('[data-testid="play-status"]')?.getAttribute('data-state')), expected);
  const found = await page.getByTestId('play-status').getAttribute('data-state');
  const code = found === 'error' ? await page.getByTestId('play-error').getAttribute('data-code') : null;
  if (expected !== found && code && /^[A-Z_]{1,30}$/u.test(code)) step += ` (${code})`;
  assert.equal(found, expected);
}

async function fromHome(page, web, objectOrigin) {
  const observed = new Map();
  const objectResponse = response => {
    const url = new URL(response.url());
    if (url.origin === objectOrigin && response.request().resourceType() === 'fetch') observed.set(url.pathname, response);
  };
  page.on('response', objectResponse);
  try {
    assert.equal((await page.goto(web))?.status(), 200);
    const specified = process.env.TEST_PLAY_GAME_ID;
    if (specified && !idPattern.test(specified)) throw new Error('Invalid requested game ID');
    const links = page.getByTestId('game-card').getByTestId('play-link');
    // M1's keyboard and timed outcome assertions are for arcade rules, not a campaign now listed first.
    const link = specified ? links.and(page.locator(`[href="/games/${specified}"]`)) : page.getByTestId('catalog-short').getByTestId('play-link').first();
    const href = await link.getAttribute('href');
    const gameId = /^\/games\/([A-Za-z0-9_-]{1,80})$/u.exec(href)?.[1];
    assert.ok(gameId);
    const descriptor = page.waitForResponse(response => new URL(response.url()).pathname === `/api/games/${gameId}/play`);
    const catalog = await page.evaluate(async () => (await fetch('/api/games', { cache: 'no-store' })).json());
    const { publishedVersionId: versionId, title } = catalog.items.find(item => item.gameId === gameId) ?? {};
    assert.match(versionId ?? '', idPattern);
    step = 'anonymous verified title, idle input and real Start';
    const titleScreen = await enterPlayer(page, { title, open: () => link.click(), observeIdle: true, timeout: actionTimeout });
    step = 'version is available on demand, not in the player HUD';
    const diagnostics = page.getByTestId('play-diagnostics'), version = diagnostics.getByTestId('play-version');
    assert.equal(await version.isVisible(), false);
    await diagnostics.getByTestId('play-diagnostics-toggle').click();
    await version.waitFor();
    assert.equal(await version.getAttribute('data-version-id'), versionId);
    await diagnostics.getByTestId('play-diagnostics-toggle').click();
    const ticketResponse = await descriptor;
    assert.equal(ticketResponse.status(), 200);
    const ticket = await ticketResponse.json();
    assert.equal(ticket.gameId, gameId);
    assert.equal(ticket.versionId, versionId);
    const proof = [];
    let spec;
    for (const [id, entry] of Object.entries({ manifest: ticket.manifest, ...ticket.downloads })) {
      step = `real object transfer (${/^(manifest|spec|cover|player)$/u.test(id) ? id : 'unknown-file'})`;
      const url = new URL(entry.url);
      assert.equal(url.origin, objectOrigin);
      assert.match(url.pathname, knownPath);
      const response = observed.get(url.pathname);
      assert.ok(response);
      assert.equal(response.status(), 200);
      assert.equal(response.request().method(), 'GET');
      assert.equal(await response.request().headerValue('origin'), web);
      assert.equal(await response.request().headerValue('cookie'), null);
      assert.equal(await response.request().headerValue('referer'), null);
      assert.equal(await response.headerValue('access-control-allow-origin'), web);
      const data = await response.body();
      assert.equal(data.byteLength, entry.bytes);
      assert.equal(digest(data), entry.sha256);
      if (id === 'spec') spec = JSON.parse(data.toString('utf8'));
      proof.push({ id, path: url.pathname, status: response.status(), bytes: data.length });
    }
    assert.ok(spec);
    assert.equal(spec.title, title);
    return { gameId, versionId, proof, spec, titleScreen };
  } finally { page.off('response', objectResponse); }
}

async function isolation(page, objectOrigin) {
  const iframe = page.getByTestId('play-runner');
  assert.equal(await iframe.getAttribute('sandbox'), 'allow-scripts');
  const handle = await iframe.elementHandle();
  const frame = await handle.contentFrame();
  assert.ok(frame);
  const probe = await frame.evaluate(async origin => {
    const blocks = [];
    document.addEventListener('securitypolicyviolation', event => blocks.push(event.effectiveDirective));
    let parentBlocked = false, storageBlocked = false;
    try { void parent.document.body; } catch (error) { parentBlocked = error.name === 'SecurityError'; }
    try { void localStorage.length; } catch (error) { storageBlocked = error.name === 'SecurityError'; }
    const script = document.createElement('script');
    script.textContent = 'globalThis.__playInlineCanary = true';
    document.body.append(script);
    const fetchBlocked = await fetch(`${origin}/__play_canary`, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(1500) }).then(() => false, () => true);
    await new Promise(resolve => setTimeout(resolve, 80));
    parent.postMessage({ kind: 'READY', protocol: 'starport.play/1', nonce: '0'.repeat(32), versionId: 'fake', seq: 0, stats: {} }, '*');
    return { parentBlocked, storageBlocked, fetchBlocked, blocks, inlineExecuted: globalThis.__playInlineCanary === true };
  }, objectOrigin);
  assert.ok(probe.parentBlocked && probe.storageBlocked && probe.fetchBlocked && !probe.inlineExecuted);
  assert.ok(probe.blocks.includes('connect-src') && probe.blocks.includes('script-src-elem'));
  assert.equal(await page.getByTestId('play-status').getAttribute('data-state'), 'ready');
  assert.equal(await page.getByTestId('play-state').getAttribute('data-elapsed-ms'), '0');
  return frame;
}

async function keyboardAndOutcome(page, spec, frame) {
  const canvas = page.getByTestId('play-runner').contentFrame().locator('canvas');
  const hud = page.getByTestId('play-state');
  const y = Number(await hud.getAttribute('data-y'));
  step = 'focus the playable canvas';
  await canvas.click();
  await frame.waitForFunction(() => document.hasFocus() && document.activeElement === document.querySelector('canvas'));
  step = 'real ArrowUp changes coordinates';
  await page.keyboard.down('ArrowUp');
  try {
    await page.waitForFunction(initial => Number(document.querySelector('[data-testid="play-state"]')?.getAttribute('data-y')) < initial - 5,
      y, { polling: 90, timeout: Math.min(actionTimeout, 20_000) });
  } finally { await page.keyboard.up('ArrowUp'); }
  step = 'released key stops movement while the game clock advances';
  async function advanceBy(delta) {
    const time = Number(await hud.getAttribute('data-elapsed-ms'));
    await page.waitForFunction(target => Number(document.querySelector('[data-testid="play-state"]')?.getAttribute('data-elapsed-ms')) > target,
      time + delta, { polling: 90 });
  }
  await advanceBy(170);
  const stopped = Number(await hud.getAttribute('data-y'));
  await advanceBy(110);
  assert.equal(Number(await hud.getAttribute('data-y')), stopped);
  assert.ok(stopped < y);
  step = 'game settles by the verified rule';
  await page.getByTestId('play-outcome').waitFor({ timeout: spec.durationSec * 1000 + Math.max(10_000, actionTimeout) });
  const [result, reason, score, hp, elapsedMs] = await Promise.all(['result', 'reason', 'score', 'hp', 'elapsed-ms'].map(key => hud.getAttribute(`data-${key}`)));
  const expected = Number(hp) === 0 && spec.lose.includes('hpZero') ? 'hpZero' :
    spec.win.when === 'scoreAtLeast' && Number(score) >= spec.win.value ? 'score' : spec.win.when === 'surviveUntilEnd' ? 'survived' :
      spec.lose.includes('timeout') ? 'timeout' : 'timeLimit';
  assert.equal(reason, expected);
  assert.equal(result, ['score', 'survived'].includes(expected) ? 'won' : expected === 'timeLimit' ? 'ended' : 'lost');
  if (['timeout', 'survived', 'timeLimit'].includes(expected)) assert.equal(Number(elapsedMs), spec.durationSec * 1000);
  return { initialY: y, releasedY: stopped, result, reason, score: Number(score), hp: Number(hp) };
}

try {
  fixture = fixtureMode ? await startFixture() : undefined;
  const web = fixture?.web ?? localOrigin(process.env.TEST_WEB_ORIGIN ?? 'http://127.0.0.1:8080');
  const objects = fixture?.objects ?? localOrigin(process.env.TEST_OBJECT_ORIGIN ?? 'http://127.0.0.1:8333');
  assert.notEqual(web, objects);
  step = 'browser launch';
  const browserTemp = new URL('../.local/browser-tmp/', import.meta.url);
  await mkdir(browserTemp, { recursive: true });
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = fileURLToPath(browserTemp);
  browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    channel: process.env.BROWSER_EXECUTABLE ? undefined : process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
    headless: true, args: ['--disable-background-networking', '--no-first-run'] });
  async function contextFor(options = {}) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', ...options });
    // Local proof only; even unexpected page requests cannot go to third-party hosts.
    await ctx.route('**/*', route => [web, objects].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
    return ctx;
  }
  const context = await contextFor();
  assert.equal((await context.request.get(`${web}/api/auth/me`)).status(), 401, 'M1 Play must work anonymously');
  if (fixtureMode) await context.addCookies([{ name: 'play_fixture_canary', value: 'not-a-secret', url: web }]);
  const page = await context.newPage();
  page.setDefaultTimeout(actionTimeout);
  page.setDefaultNavigationTimeout(actionTimeout);
  step = 'anonymous Home and catalog link';
  const { spec, ...evidence } = await fromHome(page, web, objects);
  step = 'opaque frame, real enforced CSP, and forged window message';
  const frame = await isolation(page, objects);
  if (fixture) {
    step = 'verified remote player PNG is drawn; rules are text, not markup';
    assert.equal(await page.getByRole('heading', { name: '验证 <b>轨道</b>' }).count(), 1);
    assert.ok(await frame.evaluate(() => {
      const canvas = document.querySelector('canvas');
      const color = canvas.getContext('2d').getImageData(240, 266, 1, 1).data;
      return color[1] === 237 && color[0] === 25 && color[2] === 87;
    }));
  }
  const outcome = await keyboardAndOutcome(page, spec, frame);
  if (fixture) assert.equal(outcome.reason, 'score');
  step = 'restart the same verified version, then return Home';
  await page.getByTestId('play-restart').click();
  await status(page, 'ready');
  assert.equal(await page.getByTestId('play-state').getAttribute('data-elapsed-ms'), '0');
  await page.getByTestId('play-exit').click();
  await page.getByTestId('play-link').first().waitFor();
  let narrowTitle, scopedSave;
  if (fixture) {
    for (const [mode, code] of Object.entries(cases)) {
      step = `fixture rejects ${mode}`;
      await page.goto(`${web}/games/fixture-${mode}`);
      await status(page, 'error');
      assert.equal(await page.getByTestId('play-error').getAttribute('data-code'), code);
      assert.equal(await page.getByTestId('play-runner').count(), 0);
      assert.equal(await page.getByTestId('play-state').count(), 0);
      assert.equal(await page.getByTestId('play-start').count(), 0);
      assert.equal(await page.getByTestId('play-resume').count(), 0);
      assert.equal(await page.getByTestId('play-retry').isVisible(), true);
      assert.equal(fixture.counts.get(`fixture-${mode}`), mode === 'expired-changed' ? 2 : 1);
    }
    step = 'anonymous 390px title, expired ticket refreshes once for the same version';
    const phone = await contextFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    try {
      const mobile = await phone.newPage();
      await mobile.goto(`${web}/games/fixture-expired`);
      narrowTitle = await enterPlayer(mobile, { title: spec.title, touch: true, observeIdle: true, timeout: actionTimeout });
      assert.equal(await mobile.getByTestId('play-state').getAttribute('data-elapsed-ms'), '0');
    } finally { await phone.close(); }
    assert.equal(fixture.counts.get('fixture-expired'), 2);
    step = 'two tabs: earn, continue and replace a real checkpoint';
    scopedSave = await fixture.checkSaves(context);
    assert.equal(fixture.canaries.length, 0);
  }
  console.log(JSON.stringify({ mode: fixtureMode ? 'loopback HTTP fixture' : 'real deployed loopback', browser: browser.version(),
    ...evidence, isolation: 'opaque origin + enforced CSP', keyboard: outcome,
    ...(fixture ? { refused: cases, expiredSameVersion: true, narrowTitle, scopedSave } : {}) }, null, 2));
} catch (error) {
  // Do not print Playwright error stacks, request objects, or any signed query values.
  console.error(`M1 Play check failed at ${step} (${error?.name ?? 'Error'}). URLs and headers omitted.`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await fixture?.close();
}
