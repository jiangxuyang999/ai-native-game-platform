import { enterPlayer } from '../tests/player-browser.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const traceId = /^(?:[a-f0-9-]{36}|local-[0-9]{1,12})$/u;
const tracePrefix = '[starport.play] ';

// Only called by the runner that just created an isolated Compose project;
// no CLI or access to a pre-existing stack. No production fault hooks.
export async function verifyReleaseFaults({ project, isolated, compose, sql, waitReady, env, publishedProbe, mark }) {
  assert.match(project, /^starport-cold-[a-z0-9]{6}$/u);
  assert.match(publishedProbe?.gameId ?? '', uuid);
  assert.match(publishedProbe?.versionId ?? '', uuid);
  assert.ok(publishedProbe.title);
  const web = env.TEST_WEB_ORIGIN, objects = env.TEST_OBJECT_ORIGIN;
  const portOrigin = /^http:\/\/127\.0\.0\.1:[0-9]{4,5}$/u;
  assert.match(web, portOrigin); assert.match(objects, portOrigin); assert.notEqual(web, objects);
  const timeout = Number(env.TEST_BROWSER_TIMEOUT_MS || 45_000);
  assert.ok(Number.isInteger(timeout) && timeout >= 5_000 && timeout <= 120_000);
  const tmp = join(isolated, 'fault-browser-tmp');
  await mkdir(tmp);
  const options = { timeout, maxRedirects: 0 };
  let browser;
  let restoreObjects = false, installed = false;
  let faultGame, faultVersion, faultJob;
  const removeTrigger = `DROP TRIGGER IF EXISTS starport_test_reject_publish ON games;
    DROP FUNCTION IF EXISTS starport_test_reject_publish();`;
  try {
    mark('launch isolated failure-check browser');
    browser = await chromium.launch({ headless: true, executablePath: env.BROWSER_EXECUTABLE || undefined,
      channel: env.BROWSER_EXECUTABLE ? undefined : env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
      args: ['--disable-background-networking', '--no-first-run', '--no-proxy-server'], timeout,
      env: { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp } });
    async function context() {
      const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1230, height: 920 } });
      await ctx.route('**/*', route => [web, objects].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
      return ctx;
    }
    const owner = await context();
    const page = await owner.newPage();
    page.setDefaultTimeout(timeout);
    page.setDefaultNavigationTimeout(timeout);
    let guest;
    const read = (ctx, path) => ctx.request.get(`${web}${path}`, options);
    const catalog = async () => {
      const res = await read(guest, '/api/games');
      assert.equal(res.status(), 200);
      return (await res.json()).items;
    };
    const checkState = async () => JSON.parse(await sql(`SELECT json_build_object('gameId', g.id, 'versionId', v.id,
      'jobId', j.id, 'jobStatus', j.status, 'publishedVersionId', g.published_version_id,
      'publishedAt', g.published_at, 'draftVersions', (SELECT count(*) FROM game_versions WHERE game_id=g.id))
      FROM games g JOIN game_versions v ON v.game_id=g.id
      JOIN jobs j ON j.id=v.source_job_id AND j.owner_id=g.owner_id
      WHERE g.id='${faultGame}' AND v.id='${faultVersion}';`));
    const unpublished = async () => {
      const db = await checkState();
      assert.deepEqual([db.gameId, db.versionId, db.jobId, db.jobStatus, db.publishedVersionId, db.publishedAt, db.draftVersions],
        [faultGame, faultVersion, faultJob, 'succeeded', null, null, 1]);
      assert.equal((await read(guest, `/api/games/${faultGame}/play`)).status(), 404);
      assert.equal((await catalog()).filter(card => card.gameId === faultGame).length, 0);
      return db;
    };
    function responseFor(path, method = 'GET') {
      return response => {
        const url = new URL(response.url());
        return url.origin === web && url.pathname === path && response.request().method() === method;
      };
    }
    async function clickPublish(status) {
      const [res] = await Promise.all([page.waitForResponse(responseFor(`/api/versions/${faultVersion}/publish`, 'POST')),
        page.getByTestId('create-publish').click()]);
      assert.equal(res.status(), status);
    }
    // Terminal render and backend read must agree. No browser DevTools-body read
    // needed here: the M2 verifier already proved the exact end-to-end bytes.
    mark('load the dedicated browser Create route');
    assert.equal((await page.goto(`${web}/create`, { waitUntil: 'domcontentloaded' }))?.status(), 200);
    mark('register the fault-test owner from Create');
    await page.getByRole('button', { name: '没有账号？注册', exact: true }).click();
    await page.getByLabel('邮箱', { exact: true }).fill(`m3-test-${randomBytes(8).toString('hex')}@example.test`);
    await page.getByLabel('密码', { exact: true }).fill(randomBytes(24).toString('base64url'));
    const [reg] = await Promise.all([page.waitForResponse(responseFor('/api/auth/register', 'POST')),
      page.getByRole('button', { name: '注册', exact: true }).click()]);
    assert.equal(reg.status(), 201);
    mark('submit the dedicated fault-test job');
    await page.getByTestId('create-workspace').waitFor();
    await page.getByTestId('create-prompt').fill('「恢复演练」：避开碎片，坚持 20 秒即可获胜，碰到碎片扣 1 点生命。');
    const [submitted] = await Promise.all([page.waitForResponse(responseFor('/api/jobs', 'POST')), page.getByTestId('create-submit').click()]);
    assert.equal(submitted.status(), 202);
    mark('wait for the dedicated fault-test job to succeed');
    const jobCard = page.locator('[data-testid="create-job"][data-status="succeeded"][data-mode="demo"]');
    await jobCard.waitFor({ timeout: Math.max(timeout, 100_000) });
    [faultGame, faultVersion, faultJob] = await Promise.all(['game-id', 'version-id', 'job-id'].map(key => jobCard.getAttribute(`data-${key}`)));
    for (const id of [faultGame, faultVersion, faultJob]) assert.match(id, uuid);
    guest = await context();
    const baseline = await unpublished();
    mark('capture the real Create timeline');
    await page.locator('[data-testid="create-event"][data-role="planner"][data-outcome="ok"] summary').first().click();
    await page.locator('[data-testid="create-event"][data-role="builder"][data-outcome="ok"] summary').first().click();
    const screenshots = ['create-timeline.png', 'play-object-unavailable.png', 'play-restored.png'];
    await page.locator('main').screenshot({ path: join(isolated, screenshots[0]), animations: 'disabled', timeout });

    const visitor = await guest.newPage();
    visitor.setDefaultTimeout(timeout);
    visitor.setDefaultNavigationTimeout(timeout);
    const events = [];
    let invalidTrace = false;
    visitor.on('console', message => {
      if (message.type() !== 'info' || !message.text().startsWith(tracePrefix)) return;
      try {
        const event = JSON.parse(message.text().slice(tracePrefix.length));
        assert.ok(event.scope === 'play' && traceId.test(event.loadAttemptId));
        assert.ok(Number.isSafeInteger(event.elapsedMs) && event.elapsedMs >= 0);
        assert.ok(['play.requested', 'play.failed', 'play.ready', 'play.canceled'].includes(event.event));
        const fields = ['event', 'scope', 'loadAttemptId', 'elapsedMs'];
        if (event.event === 'play.failed') { assert.match(event.code, /^[A-Z_]{1,32}$/u); fields.push('code'); }
        if (event.event === 'play.ready') {
          assert.match(event.gameId, /^[a-z0-9-]{1,80}$/u); assert.match(event.versionId, /^[a-z0-9-]{1,80}$/u);
          fields.push('gameId', 'versionId');
        }
        assert.deepEqual(Object.keys(event).sort(), fields.sort());
        events.push(event);
      } catch { invalidTrace = true; }
    });

    mark('stop only the isolated object service');
    restoreObjects = true;
    await compose('fault-stop-objects', 'stop', '--timeout', '12', 'objects');
    mark('failed publication against unavailable storage leaves the draft unchanged');
    await clickPublish(409);
    await page.locator('[data-testid="create-error"][data-code="ARTIFACT_NOT_READY"]').waitFor();
    assert.deepEqual(await unpublished(), baseline);
    mark('public Play refuses to run without object storage');
    await visitor.bringToFront();
    assert.equal((await visitor.goto(`${web}/games/${publishedProbe.gameId}`))?.status(), 200);
    await visitor.locator('[data-testid="play-error"][data-code="OBJECT"]').waitFor();
    assert.equal(await visitor.getByTestId('play-runner').count(), 0);
    assert.equal(await visitor.getByTestId('play-start').count(), 0);
    assert.equal(await visitor.getByTestId('play-resume').count(), 0);
    await visitor.locator('main').screenshot({ path: join(isolated, screenshots[1]), animations: 'disabled', timeout });
    mark('restart object service and retry Play without changing the version');
    await compose('fault-start-objects', 'start', 'objects');
    await waitReady();
    restoreObjects = false;
    await visitor.getByTestId('play-retry').click();
    await enterPlayer(visitor,{title:publishedProbe.title,timeout});
    assert.equal(await visitor.getByTestId('play-version').getAttribute('data-version-id'), publishedProbe.versionId);
    await visitor.locator('main').screenshot({ path: join(isolated, screenshots[2]), animations: 'disabled', timeout });
    // Playwright delivers console messages and locator results on different
    // channels; wait briefly for the terminal console event, then validate it.
    const until = Date.now() + Math.min(timeout, 10_000);
    while (events.length < 4 && !invalidTrace && Date.now() < until) await sleep(100);
    assert.equal(invalidTrace, false, 'browser event contained unexpected or unsafe fields');
    assert.deepEqual(events.map(event => event.event), ['play.requested', 'play.failed', 'play.requested', 'play.ready']);
    assert.equal(events[0].loadAttemptId, events[1].loadAttemptId);
    assert.equal(events[2].loadAttemptId, events[3].loadAttemptId);
    assert.notEqual(events[0].loadAttemptId, events[2].loadAttemptId);
    assert.equal(events[1].code, 'OBJECT');
    assert.equal(events[3].versionId, publishedProbe.versionId);
    await visitor.close();

    mark('fail the real publication transaction before pointer update');
    // Temporary fixture in this disposable database. Every interpolated ID
    // was accepted by the strict UUID parser above; no user text or shell SQL.
    await sql(`CREATE FUNCTION starport_test_reject_publish() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'deliberate publish test fault'; END; $$;
      CREATE TRIGGER starport_test_reject_publish BEFORE UPDATE OF published_version_id ON games
      FOR EACH ROW WHEN (NEW.id = '${faultGame}' AND OLD.published_version_id IS DISTINCT FROM NEW.published_version_id)
      EXECUTE FUNCTION starport_test_reject_publish();`);
    installed = true;
    await page.bringToFront();
    await clickPublish(500);
    await page.locator('[data-testid="create-error"][data-code="INTERNAL"]').waitFor();
    assert.deepEqual(await unpublished(), baseline);
    await sql(removeTrigger);
    installed = false;

    mark('drop the browser reply only after the real publication commits');
    const publishPath = `/api/versions/${faultVersion}/publish`;
    let upstream;
    await page.route(`${web}${publishPath}`, async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      try {
        const result = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout });
        try { upstream = { status: result.status(), data: await result.json().catch(() => null) }; } finally { await result.dispose(); }
      } catch { upstream = { status: 0 }; }
      await route.abort('failed');
    }, { times: 1 });
    await page.getByTestId('create-publish').click();
    await page.locator('[data-testid="create-error"][data-code="NETWORK"]').waitFor();
    assert.equal(upstream?.status, 200);
    const receipt = upstream.data;
    assert.deepEqual([receipt.gameId, receipt.versionId], [faultGame, faultVersion]);
    assert.ok(Number.isFinite(Date.parse(receipt.publishedAt)));
    const committed = await checkState();
    assert.deepEqual({ ...committed, publishedVersionId: null, publishedAt: null }, baseline);
    assert.equal(committed.publishedVersionId, faultVersion);
    assert.equal(new Date(committed.publishedAt).toISOString(), receipt.publishedAt);
    const visible = (await catalog()).filter(card => card.gameId === faultGame);
    assert.deepEqual(visible.map(card => [card.publishedVersionId, card.publishedAt]), [[faultVersion, receipt.publishedAt]]);

    mark('recover the same publication receipt without changing the pointer or time');
    await clickPublish(200);
    await page.getByTestId('create-public-link').waitFor();
    assert.equal(await page.getByTestId('create-published-at').getAttribute('datetime'), receipt.publishedAt);
    assert.deepEqual(await checkState(), committed);
    const visited = await read(guest, `/api/games/${faultGame}/play`);
    assert.equal(visited.status(), 200);
    assert.equal((await visited.json()).versionId, faultVersion);
    return { jobId: faultJob, gameId: faultGame, versionId: faultVersion, publishedAt: receipt.publishedAt,
      objectDownPublish: { status: 409, code: 'ARTIFACT_NOT_READY', pointerUnchanged: true },
      transactionFailure: { status: 500, pointerUnchanged: true },
      lostReply: { upstreamStatus: 200, browserCode: 'NETWORK', confirmedStatus: 200, sameVersionAndTime: true, catalogRows: visible.length },
      restoredPlay: { failedCode: 'OBJECT', runnerAbsentWhenUnavailable: true, retriedVersionId: publishedProbe.versionId, events }, screenshots };
  } finally {
    try { await browser?.close(); }
    finally {
      try { if (installed) await sql(removeTrigger); }
      finally { if (restoreObjects) await compose('fault-restore-objects', 'start', 'objects'); }
    }
  }
}
