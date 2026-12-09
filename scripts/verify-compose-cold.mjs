import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { fullShowcase } from '../apps/server/src/showcase-inputs.ts';

// Isolated real Compose, real PostgreSQL/S3, and actual headless browser. Run on
// a trusted local Docker engine, with Playwright deps and loopback ports free.
const run = promisify(execFile);
const args = process.argv.slice(2);
assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--release'), 'Use no option or --release.');
const release = args.includes('--release');
const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const local = join(root, '.local');
await mkdir(local, { recursive: true });
assert.equal(await realpath(local), local, '.local must be within this checkout');
const isolated = await mkdtemp(join(local, 'verify-cold-'));
const project = `starport-cold-${isolated.slice(-6).toLowerCase()}`;
const envFile = join(isolated, '.env');
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(?:COMPOSE_|PG|MODEL_)/i.test(key) || /^(?:DATA_ROOT|WEB_PORT|OBJECT_PORT|POSTGRES_PASSWORD|OBJECT_ACCESS_KEY|OBJECT_SECRET_KEY|GENERATION_MODE)$/i.test(key)) {
    delete env[key];
  }
}
const port = (key, fallback) => {
  const value = process.env[key] || fallback;
  assert.match(value, /^\d{4,5}$/u);
  assert.ok(Number(value) > 1024 && Number(value) < 65_536);
  return value;
};
const webPort = port('VERIFY_COLD_WEB_PORT', '18085');
const objectPort = port('VERIFY_COLD_OBJECT_PORT', '18335');
assert.notEqual(webPort, objectPort);
const started = new Date().toISOString();
let phase = 'prepare new isolated data', attempted = false;
const argPrefix = ['compose', '--project-directory', root, '-p', project, '--env-file', envFile, '-f', join(root, 'compose.yaml')];

async function command(name, executable, args, overrides = {}) {
  try {
    return (await run(executable, args, { cwd: root, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
      timeout: 12 * 60_000, windowsHide: true, ...overrides })).stdout;
  } catch (error) {
    // Do not print command lines, environment, browser logs or Docker config. Raw diagnostic stderr stays ignored.
    await writeFile(join(isolated, `${name}.private.stderr`), typeof error?.stderr === 'string' ? error.stderr : 'no stderr available', { mode: 0o600 });
    throw new Error(`subprocess failed: ${name} (${typeof error?.code === 'number' ? error.code : 'unavailable'}).`);
  }
}
const compose = (name, ...args) => command(name, 'docker', [...argPrefix, ...args]);
const node = (name, script, options) => command(name, process.execPath, [join(root, script)], options);
const sql = query => compose('postgres-query', 'exec', '-T', 'db', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'arcade', '-d', 'arcade', '-c', query);

function lines(text) {
  return text.trim().split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line)).flat();
}
async function readStack() {
  return lines(await compose('ps', 'ps', '-a', '--format', 'json')).map(({ Service, State, Health, ExitCode }) =>
    ({ service: Service, state: State, health: Health, exit: ExitCode })).sort((a, b) => a.service.localeCompare(b.service));
}
const longLived = ['api', 'db', 'objects', 'web', 'worker'];
async function waitReady() {
  const deadline = Date.now() + 240_000;
  let stack;
  do {
    stack = await readStack();
    const byService = new Map(stack.map(item => [item.service, item]));
    for (const key of ['init', 'seed']) {
      const found = byService.get(key);
      if (found?.state === 'exited' && found.exit !== 0) throw new Error(`${key} did not exit successfully.`);
    }
    if (longLived.every(key => byService.get(key)?.health === 'healthy') &&
        ['init', 'seed'].every(key => byService.get(key)?.state === 'exited' && byService.get(key)?.exit === 0)) return stack;
    await sleep(2_000);
  } while (Date.now() < deadline);
  await writeFile(join(isolated, 'last-stack.json'), JSON.stringify(stack, null, 2));
  throw new Error('services did not become ready.');
}

async function snapshot() {
  return JSON.parse(await sql(`SELECT json_build_object(
    'migrations',(SELECT json_agg(name ORDER BY name) FROM schema_migrations),
    'itemCount',(SELECT count(*) FROM games), 'versionCount',(SELECT count(*) FROM game_versions),
    'jobCount',(SELECT count(*) FROM jobs), 'assetCount',(SELECT count(*) FROM assets),
    'items',(SELECT json_agg(row_to_json(x) ORDER BY x."gameId") FROM (
      SELECT g.id AS "gameId", g.published_version_id AS "versionId", g.published_at AS "publishedAt",
        v.source_kind AS "sourceKind", v.mode, v.title, v.source_job_id AS "jobId", j.status AS "jobStatus",
        j.mode AS "jobMode", j.attempts, j.call_budget AS "callBudget", j.input_asset_ids AS "inputAssets",
        (SELECT count(*) FROM job_events WHERE job_id=j.id) AS "eventCount",
        (SELECT count(*) FROM job_events WHERE job_id=j.id AND role='worker' AND outcome='error'
          AND output_summary->>'code'='LEASE_EXPIRED') AS "leaseRecoveries",
        (SELECT json_agg(json_build_object('id', id, 'path', '/starport-private/' || (entry->>'key'), 'bytes', (entry->>'bytes')::int,
           'hash', entry->>'sha256') ORDER BY id) FROM jsonb_each(v.object_index) AS files(id,entry)) AS objects
      FROM games g JOIN game_versions v ON (v.game_id,v.id)=(g.id,g.published_version_id)
      LEFT JOIN jobs j ON j.id=v.source_job_id AND j.owner_id=g.owner_id) x));`));
}
const matchedObjects = rows => rows.map(({ id, path, bytes, hash }) => ({ id, path, bytes, hash })).sort((a, b) => a.id.localeCompare(b.id));

try {
  phase = 'check that the Docker engine uses a local socket';
  const endpoint = (env.DOCKER_CONTEXT || !env.DOCKER_HOST) ? (await command('docker-context', 'docker',
    ['context', 'inspect', '--format', '{{ (index .Endpoints "docker").Host }}'])).trim() : env.DOCKER_HOST;
  assert.match(endpoint, /^(?:unix:\/|npipe:\/\/\/\/\.\/pipe\/)/iu);
  await mkdir(join(isolated, 'scripts'));
  await writeFile(join(isolated, 'scripts/setup.mjs'), await readFile(join(root, 'scripts/setup.mjs')));
  const dataRoot = join(isolated, 'data').replaceAll('\\', '/');
  env.DATA_ROOT = dataRoot;
  env.WEB_PORT = webPort;
  env.OBJECT_PORT = objectPort;
  env.GENERATION_MODE = 'demo';
  await command('setup', process.execPath, [join(isolated, 'scripts/setup.mjs')], { cwd: isolated });
  await appendFile(envFile, '\nGENERATION_MODE=demo\n');
  console.log(`Isolated Compose project ${project}; fresh database and object directories. Mode: demo.`);
  phase = 'Docker Compose up --build -d';
  await compose('config-check', 'config', '--quiet');
  attempted = true;
  await compose('up', 'up', '--build', '-d');
  console.log('Compose up succeeded. Checking five services and both one-time jobs.');
  const stack = await waitReady();
  phase = 'prove the clean default catalog and repeat init/seed';
  const initialLogs = lines(await compose('seed-logs', 'logs', '--no-color', '--no-log-prefix', 'init', 'seed'));
  const before = await snapshot();
  assert.ok(before.migrations.includes('004_create_jobs.sql'));
  assert.ok(initialLogs.some(row => row.event === 'migrations_ready' && row.applied === before.migrations.length));
  assert.ok(!initialLogs.some(row => row.event === 'curated_ready'));
  const seedCount=fullShowcase.length, createCount=seedCount;
  assert.deepEqual([before.itemCount, before.versionCount, before.jobCount, before.assetCount], [seedCount, seedCount, createCount, 0]);
  assert.deepEqual(before.items.map(row=>row.title).sort(), fullShowcase.map(seed=>seed.input.prompt.match(/^「([^」]+)」/u)?.[1]).sort());
  for (const row of before.items) {
    assert.ok(row.jobId && row.eventCount >= 5);
    assert.deepEqual([row.sourceKind, row.mode, row.jobMode, row.jobStatus, row.callBudget], ['create', 'demo', 'demo', 'succeeded', 3]);
    // A delayed local Worker may reclaim demo work once. Require the durable
    // event that proves the recovery; never accept unbounded or silent retries.
    assert.ok(row.attempts === 1 || row.attempts === 2, 'seed exceeded the bounded demo claim count');
    assert.equal(Number(row.leaseRecoveries), row.attempts - 1, 'seed claim count must match persisted lease recovery events');
  }
  const init2 = lines(await compose('init-replay', 'run', '--rm', '-T', '--no-deps', 'init'));
  const seed2 = lines(await compose('seed-replay', 'run', '--rm', '-T', '--no-deps', 'seed'));
  assert.ok(init2.some(row => row.event === 'migrations_ready' && row.applied === 0));
  assert.ok(!init2.some(row => row.event === 'curated_ready'));
  for(const row of before.items.filter(row=>row.sourceKind==='create')){
    assert.ok(initialLogs.some(log=>log.event==='create_seed_ready'&&log.jobId===row.jobId&&log.versionId===row.versionId));
    assert.ok(seed2.some(log=>log.event==='create_seed_ready'&&log.jobId===row.jobId&&log.versionId===row.versionId));
    assert.equal(row.jobStatus,'succeeded');
  }
  assert.deepEqual(await snapshot(), before);
  console.log(`Cold seed checks passed (${before.items.length} public games); repeated init and seed unchanged.`);

  phase = 'real Chromium Auth, cold catalog and Create-to-Play';
  const browserEnv = { ...env, TEST_EXPECT_CLEAN_SEEDS: '1', TEST_WEB_ORIGIN: `http://127.0.0.1:${webPort}`,
    TEST_OBJECT_ORIGIN: `http://127.0.0.1:${objectPort}` };
  const auth = await node('browser-auth', 'tests/auth-browser.mjs', { env: browserEnv });
  console.log('Real browser Auth checks passed.');
  const browser = JSON.parse(await node('browser-create', 'scripts/verify-m2-create.mjs', { env: browserEnv }));
  phase = 'correlate browser responses and database object index';
  assert.equal(browser.mode, 'demo');
  assert.equal(browser.runs.length, 2);
  assert.equal(browser.seedPlay.length, seedCount);
  assert.equal(browser.catalogFilter?.titleAndTag,true);
  assert.equal(browser.catalogFilter?.distinctCovers,true);
  const after = await snapshot();
  assert.deepEqual([after.itemCount, after.versionCount, after.jobCount, after.assetCount], [seedCount+2, seedCount+2, createCount+2, 1]);
  const asset = JSON.parse(await sql(`SELECT json_build_object('assetId', a.id, 'path', '/starport-private/' || a.object_key,
    'bytes', a.bytes, 'hash', a.sha256, 'mime', a.mime, 'width', a.width, 'height', a.height)
    FROM assets a JOIN jobs j ON j.owner_id=a.owner_id AND a.id=ANY(j.input_asset_ids);`));
  assert.match(asset.path, /^\/starport-private\/assets\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.png$/u);
  const original = await fetch(`${browserEnv.TEST_OBJECT_ORIGIN}${asset.path}`, { redirect: 'error', signal: AbortSignal.timeout(8_000) });
  assert.equal(original.status, 403);
  await original.body?.cancel();
  for (const [expected, plays] of [[before.items, browser.seedPlay], [after.items.filter(row => !before.items.some(item => item.gameId === row.gameId)), browser.runs]]) {
    assert.equal(expected.length, plays.length);
    for (const play of plays) {
      const row = expected.find(item => item.gameId === play.gameId);
      assert.ok(row);
      assert.equal(row.versionId, play.versionId);
      if (play.jobId) {
        assert.equal(row.jobId, play.jobId);
        assert.equal(row.jobStatus, 'succeeded');
        assert.equal(row.mode, 'demo');
        assert.equal(row.eventCount, play.events.length);
        assert.equal(new Date(row.publishedAt).toISOString(), play.publishedAt);
        assert.deepEqual(row.inputAssets, play.assetId ? [play.assetId] : []);
        if (play.assetId) {
          assert.equal(play.assetId, asset.assetId);
          const copied = row.objects.find(object => object.id === 'player');
          assert.deepEqual([copied?.bytes, copied?.hash], [asset.bytes, asset.hash]);
          assert.deepEqual([asset.mime, asset.width, asset.height], ['image/png', 16, 16]);
        }
      }
      assert.deepEqual(matchedObjects(row.objects), matchedObjects(play.publishedObjectPaths));
    }
  }
  console.log(`Real browser checks passed for ${seedCount} samples and 2 new Create-to-Play runs.`);
  // Preserve the successful normal browser/database evidence even if an
  // intentionally injected fault check or screenshots fail later.
  if (release) await writeFile(join(isolated, 'core-redacted.json'), `${JSON.stringify({ started, project, stack, seedUnchanged: true,
    databaseBefore: before, databaseAfter: after, auth: auth.trim(), browser }, null, 2)}\n`);
  let faults, final;
  if (release) {
    phase = 'prepare isolated release faults';
    const { verifyReleaseFaults } = await import('./verify-m3-faults.mjs');
    const { gameId, versionId, previewTitle: title } = browser.runs[0];
    faults = await verifyReleaseFaults({ project, isolated, compose, sql, waitReady, env: browserEnv, publishedProbe: { gameId, versionId, title },
      mark: step => { phase = `release: ${step}`; } });
    phase = 'correlate failure checks with unchanged samples and restored stack';
    final = await snapshot();
    assert.deepEqual([final.itemCount, final.versionCount, final.jobCount, final.assetCount], [seedCount+3, seedCount+3, createCount+3, 1]);
    const faultVersion = final.items.find(item => item.gameId === faults.gameId);
    assert.deepEqual([faultVersion?.jobId, faultVersion?.versionId, new Date(faultVersion?.publishedAt).toISOString()],
      [faults.jobId, faults.versionId, faults.publishedAt]);
    assert.deepEqual(final.items.filter(item => item.gameId !== faults.gameId), after.items);
    assert.deepEqual(await waitReady(), stack);
    console.log('Release fault checks passed (real storage outage, transaction rollback and a dropped browser reply).');
  }
  const paths = (final ?? after).items.map(row => row.gameId);
  const api = lines(await compose('api-logs', 'logs', '--no-color', '--no-log-prefix', 'api'));
  const worker = lines(await compose('worker-logs', 'logs', '--no-color', '--no-log-prefix', 'worker'));
  const web = (await compose('web-logs', 'logs', '--no-color', '--no-log-prefix', 'web')).split(/\r?\n/u);
  const trace = browser.runs.map(({ jobId, gameId, versionId }) => {
    const enqueued = api.find(row => row.event === 'job_enqueued' && row.jobId === jobId);
    const published = api.find(row => row.event === 'version_published' && row.versionId === versionId);
    const workerEvents = worker.filter(row => row.jobId === jobId).map(({ event, stage, outcome, elapsedMs, mode }) => ({ event, stage, outcome, elapsedMs, mode }));
    const webRead = web.find(line => line.startsWith(`GET /api/games/${gameId}/play 200 `));
    assert.ok(enqueued && published && webRead, 'expected Web + API correlated records');
    assert.ok(workerEvents.some(row => row.event === 'job_claimed') && workerEvents.some(row => row.event === 'job_succeeded'), 'expected Worker claim and completion');
    const filterId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/u.test(value) ? value : undefined;
    return { jobId, versionId, web: `GET /api/games/${gameId}/play 200`, api: { enqueued: filterId(enqueued.requestId), published: filterId(published.requestId) }, workerEvents };
  });
  if (faults) {
    phase = 'correlate failure recovery with Web and API logs';
    const publishPath = `/api/versions/${faults.versionId}/publish`;
    const publishStatus = web.filter(line => line.startsWith(`POST ${publishPath} `)).map(line => Number(line.split(' ')[2]));
    const committed = api.filter(row => row.event === 'version_published' && row.versionId === faults.versionId);
    const unavailable = api.filter(row => row.event === 'publish_artifact_unavailable' && row.versionId === faults.versionId);
    assert.deepEqual(publishStatus, [409, 500, 200, 200]);
    assert.equal(committed.length, 1);
    assert.equal(unavailable.length, 1);
    faults.serviceLog = { webPublishStatus: publishStatus, apiSingleCommit: true, apiArtifactUnavailable: true };
  }
  assert.equal(paths.length, new Set(paths).size);
  const { path: _privateAssetPath, ...publicAssetFacts } = asset;
  const proof = { started, project, stack, initReplay: { applied: 0 }, seedUnchanged: true, databaseBefore: before, databaseAfter: after,
    asset: { ...publicAssetFacts, originalUnsignedStatus: original.status, playerCopyVerified: true }, auth: auth.trim(), browser, trace,
    ...(faults ? { databaseFinal: final, faults } : {}) };
  const receipt = join(isolated, 'cold-redacted.json');
  await writeFile(receipt, `${JSON.stringify(proof, null, 2)}\n`);
  console.log(`Real browser Create and Play checks passed; redacted receipt: ${receipt}`);
} catch (error) {
  // Only safe test phases and subprocess labels in stdout. Detailed stderr is local-only.
  const safe = typeof error?.message === 'string' && /^subprocess failed:/u.test(error.message) ? ` ${error.message}` : '';
  const errorName = typeof error?.name === 'string' && /^[A-Za-z0-9_]{1,36}$/u.test(error.name) ? error.name : 'Error';
  const hints = [/waiting for locator/iu, /navigating to/iu, /waiting for event "response"/iu, /network\.getresponsebody/iu];
  const tags = ['locator-wait', 'navigation-wait', 'response-wait', 'devtools-body-unavailable'];
  const hint = typeof error?.message === 'string' ? hints.findIndex(pattern => pattern.test(error.message)) : -1;
  console.error(`Cold Compose verification failed at ${phase} (${errorName}${hint >= 0 ? `; ${tags[hint]}` : ''}).${safe} Local diagnostics: ${isolated}`);
  process.exitCode = 1;
  if (attempted) {
    try {
      const details = await compose('diagnostics', 'logs', '--no-color', '--tail', '60', 'init', 'seed', 'api', 'worker', 'web');
      await writeFile(join(isolated, 'stack.private.log'), details, { mode: 0o600 });
    } catch { /* The stack may not have started. The earlier phase error is authoritative. */ }
  }
} finally {
  if (attempted) {
    try { await compose('down', 'down', '--timeout', '15'); }
    catch { console.error('Could not stop the identified isolated Compose project; check its status manually.'); process.exitCode = 1; }
  }
}
