// Opt in with GENERATION_TEST_PG_BIN pointing to an installed PostgreSQL bin directory.
// Uses a disposable, project-local cluster only; DATABASE_URL and PG* do not select the target.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { demoModel } from '../apps/server/src/generation/demo.ts';
import { liveModelFromEnv } from '../apps/server/src/generation/live.ts';
import { composeSpec, GenerationError } from '../apps/server/src/generation/model.ts';
import type { ModelFeedback, ModelPort } from '../apps/server/src/generation/model.ts';
import { beginModelStep, claimNextJob, completeJob, failJob, recordStage, renewLease } from '../apps/server/src/generation/repository.ts';
import type { WorkerEvent } from '../apps/server/src/generation/repository.ts';
import { runNextJob } from '../apps/server/src/generation/runner.ts';
import type { WorkerDeps } from '../apps/server/src/generation/runner.ts';
import { demoSeedOwner } from '../apps/server/src/jobs/mode.ts';
import { validateGameSpec } from '../packages/runtime/src/index.ts';

async function freePort(): Promise<number> {
  const server = createServer();
  try {
    await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    return address.port;
  } finally {
    if (server.listening) await new Promise<void>((ok, fail) => server.close(err => err ? fail(err) : ok()));
  }
}

async function disposablePg(t: TestContext, binPath: string) {
  const project = await realpath(fileURLToPath(new URL('..', import.meta.url)));
  // Some native Windows PG builds cannot bootstrap from non-ASCII paths.
  // Accept a pre-existing ASCII alias only if it resolves to this exact project.
  const alias = process.env.GENERATION_TEST_ASCII_ROOT;
  const pgRoot = alias ? resolve(alias) : project;
  if (alias) {
    assert.ok(process.platform === 'win32' && /^[\x20-\x7e]+$/.test(pgRoot));
    assert.equal(await realpath(pgRoot), project);
  }
  const bin = resolve(pgRoot, binPath);
  const exe = (name: string) => join(bin, process.platform === 'win32' ? `${name}.exe` : name);
  assert.ok(existsSync(exe('initdb')) && existsSync(exe('pg_ctl')), 'Use an existing PostgreSQL installation; no downloads');
  const local = join(project, '.local');
  await mkdir(local, { recursive: true });
  assert.equal(await realpath(local), local);
  const fixture = await mkdtemp(join(local, 'generation-pg-'));
  const data = join(fixture, 'db');
  const work = join(pgRoot, relative(project, fixture));
  const pgData = join(work, 'db');
  const cluster = `starport-generation-${randomUUID()}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(?:SYSTEMROOT|WINDIR|COMSPEC|PATH|OS)$/i.test(key)));
  Object.assign(env, { TMP: work, TEMP: work, TMPDIR: work });
  function command(name: string, args: string[]) {
    const result = spawnSync(exe(name), args, { cwd: work, env, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    if (result.status !== 0) throw new Error(`${name} fixture failed (${result.error?.message ?? result.status}):\n${result.stderr ?? ''}${result.stdout ?? ''}`);
  }
  let pool: pg.Pool | undefined;
  t.after(async () => {
    try { await pool?.end(); } finally {
      assert.equal(dirname(fixture), local);
      assert.equal(await realpath(fixture), fixture);
      if (existsSync(data)) assert.equal(await realpath(data), data);
      const pid = join(data, 'postmaster.pid');
      if (existsSync(pid)) command('pg_ctl', ['-D', pgData, '-m', 'fast', '-w', '-t', '15', 'stop']);
      assert.ok(!existsSync(pid), 'PG still running; retaining fixture');
      await rm(fixture, { recursive: true });
    }
  });
  const port = await freePort();
  const user = 'starport_generation_test';
  // Trust is solely for this randomly ported, loopback-only throwaway cluster.
  command('initdb', ['-D', pgData, '-U', user, '--auth=trust', '--no-locale', '--encoding=UTF8']);
  command('pg_ctl', ['-D', pgData, '-l', join(work, 'postgres.log'), '-w', '-t', '15', '-o',
    `-p ${port} -h 127.0.0.1 -c unix_socket_directories= -c cluster_name=${cluster}`, 'start']);
  pool = new pg.Pool({ host: '127.0.0.1', port, user, database: 'postgres', ssl: false,
    password: 'fixture-unused', options: '-c statement_timeout=7000', connectionTimeoutMillis: 3000 });
  const identity = await pool.query<{ name: string }>("SELECT current_setting('cluster_name') AS name");
  assert.equal(identity.rows[0]?.name, cluster, 'Never apply migrations to a different PG cluster');
  const dir = new URL('../infra/migrations/', import.meta.url);
  for (const name of (await readdir(dir)).filter(f => /^\d{3}_[a-z_]+\.sql$/u.test(f)).sort()) {
    await pool.query(await readFile(new URL(name, dir), 'utf8'));
  }
  return { pool, port, user, env, project };
}

const prompt = '「星环快递」：用方向键驾驶飞船，25 秒内收集 7 颗星，撞到碎片扣 1 点生命。';
const privateMarker = 'fixture-private-diagnostic';
const stageStart = (stage: WorkerEvent['stage'], role: WorkerEvent['role']): WorkerEvent =>
  ({ stage, role, outcome: 'started', summary: 'Fixture stage start' });
const uncalled: ModelPort = { async plan() { assert.fail('unexpected Planner'); }, async build() { assert.fail('unexpected Builder'); } };

// Artifact metadata test double. No S3 calls or claim of object-store coverage.
const staged: WorkerDeps['stageArtifact'] = async ({ gameId, versionId, cover, spec, player }) => {
  const prefix = `games/${gameId}/${versionId}/${randomUUID()}/`;
  const meta = (name: string, mime: 'application/json' | 'image/png', data: Uint8Array) => ({
    key: prefix + name, mime, bytes: data.byteLength, sha256: createHash('sha256').update(data).digest('hex'),
  });
  return { prefix, index: { manifest: meta('manifest.json', 'application/json', Buffer.from('{}')),
    spec: meta('game.json', 'application/json', Buffer.from(JSON.stringify(spec))), cover: meta('cover.png', 'image/png', cover),
    ...(player ? { player: meta('assets/player.png', 'image/png', player) } : {}) } };
};

const binPath = process.env.GENERATION_TEST_PG_BIN;
test('Worker runner and repository against disposable PostgreSQL (injected provider/assets/store)',
  { skip: !binPath && 'Set GENERATION_TEST_PG_BIN for real PG coverage', timeout: 90_000 }, async t => {
  assert.ok(binPath);
  const { pool, port, user, env, project } = await disposablePg(t, binPath);
  const owner = randomUUID();
  await pool.query("INSERT INTO users (id, email_normalized, display_name) VALUES ($1, 'fixture@example.invalid', 'Fixture'), ($2, $3, $4)",
    [owner, demoSeedOwner.id, demoSeedOwner.email, demoSeedOwner.displayName]);
  async function enqueue({ mode = 'demo', ownerId = owner, assets = [] as string[], budget = 3 } = {}) {
    const id = randomUUID();
    await pool.query(`WITH queued AS (INSERT INTO jobs (id, owner_id, prompt, mode, input_asset_ids,
        idempotency_key, input_hash, call_budget) VALUES ($1, $2, $3, $4, $5, $1, $6, $7) RETURNING id)
      INSERT INTO job_events (job_id, seq, stage, role, outcome, summary)
        SELECT id, 1, 'plan', 'system', 'queued', 'Queued by fixture' FROM queued`,
    [id, ownerId, prompt, mode, assets, createHash('sha256').update(prompt).digest('hex'), budget]);
    return id;
  }
  async function state(id: string) {
    const { rows: [row] } = await pool.query<{
      status: string; stage: string; attempts: number; call_budget: number; run_token: string | null;
      lease_until: Date | null; finished_at: Date | null; error_code: string | null; error_message: string | null;
      version_id: string | null; game_id: string | null; source_kind: string | null; version_mode: string | null;
      owner_id: string | null; published_version_id: string | null; object_index: unknown;
    }>(`SELECT j.status, j.stage, j.attempts, j.call_budget, j.run_token, j.lease_until, j.finished_at, j.error_code,
      j.error_message, v.game_id, v.id AS version_id, v.source_kind, v.mode AS version_mode, g.owner_id,
      g.published_version_id, v.object_index FROM jobs j LEFT JOIN game_versions v ON v.source_job_id = j.id
      LEFT JOIN games g ON g.id = v.game_id WHERE j.id = $1`, [id]);
    assert.ok(row);
    return row;
  }
  async function events(id: string) {
    const { rows } = await pool.query<{
      seq: number; stage: string; role: string; outcome: string; summary: string; elapsed_ms: number;
      input_summary: Record<string, unknown> | null; output_summary: Record<string, unknown> | null;
    }>(`SELECT seq, stage, role, outcome, summary, elapsed_ms, input_summary, output_summary
      FROM job_events WHERE job_id = $1 ORDER BY seq`, [id]);
    assert.deepEqual(rows.map(row => row.seq), rows.map((_, i) => i + 1));
    assert.ok(rows.every(row => row.elapsed_ms >= 0));
    assert.deepEqual(rows[0] && [rows[0].stage, rows[0].role, rows[0].outcome], ['plan', 'system', 'queued']);
    return rows;
  }
  async function failed(id: string, code: string, budget: number) {
    const row = await state(id);
    assert.equal(row.status, 'failed');
    assert.equal(row.error_code, code);
    assert.equal(row.call_budget, budget);
    assert.equal(row.run_token, null);
    assert.equal(row.lease_until, null);
    assert.equal(row.version_id, null);
    assert.ok(row.finished_at && row.error_message);
    const last = (await events(id)).at(-1);
    assert.equal(last?.outcome, 'error');
    assert.equal(last?.summary, row.error_message);
    assert.equal(last?.output_summary?.code, code);
    return row;
  }
  const work = (overrides: Partial<WorkerDeps> = {}) => runNextJob({ pool,
    readPlayerAsset: async () => assert.fail('unexpected asset read'),
    stageArtifact: async () => assert.fail('unexpected artifact staging'), ...overrides });
  const expire = (id: string) => pool.query("UPDATE jobs SET lease_until = clock_timestamp() - interval '1 second' WHERE id = $1", [id]);
  async function claim() {
    const found = await claimNextJob(pool);
    assert.equal(found.kind, 'claimed');
    return found.job;
  }

  await t.test('three live reservations precede dispatch; one known-invalid repair commits an unpublished draft', async () => {
    const assetId = randomUUID();
    const id = await enqueue({ mode: 'live', assets: [assetId] });
    const asset = new Uint8Array([3, 1, 4]); // Stub for bytes already verified by the asset reader.
    const feedbacks: (ModelFeedback | undefined)[] = [];
    let receivedIndex: unknown;
    assert.equal(await work({
      async readPlayerAsset(ownerId, receivedId) {
        assert.equal(ownerId, owner);
        assert.equal(receivedId, assetId);
        assert.equal((await state(id)).call_budget, 3);
        return asset;
      },
      live: {
        async plan(input, signal) {
          assert.deepEqual(input, { prompt, assetSlots: ['player'] });
          assert.equal((await state(id)).call_budget, 2);
          return demoModel.plan(input, signal);
        },
        async build(plan, feedback) {
          feedbacks.push(feedback);
          assert.equal((await state(id)).call_budget, feedback ? 0 : 1);
          assert.equal((await events(id)).at(-1)?.stage, feedback ? 'repair' : 'build');
          const candidate = composeSpec(plan);
          return feedback ? candidate : { ...candidate, win: { when: 'scoreAtLeast', value: 6 }, privateMarker };
        },
      },
      async stageArtifact(input) {
        assert.equal(input.player, asset);
        assert.deepEqual(validateGameSpec(input.spec).win, { when: 'scoreAtLeast', value: 7 });
        assert.equal((await state(id)).game_id, null);
        const result = await staged(input);
        receivedIndex = result.index;
        return result;
      },
    }), true);
    assert.equal(feedbacks.length, 2);
    assert.equal(feedbacks[0], undefined);
    assert.equal(feedbacks[1]?.code, 'INVALID_GAME_SPEC');
    const row = await state(id);
    assert.equal(row.status, 'succeeded');
    assert.equal(row.stage, 'done');
    assert.equal(row.run_token, null);
    assert.equal(row.lease_until, null);
    assert.equal(row.error_code, null);
    assert.equal(row.attempts, 1);
    assert.equal(row.call_budget, 0);
    assert.ok(row.finished_at && row.game_id && row.version_id && receivedIndex);
    assert.equal(row.owner_id, owner);
    assert.equal(row.source_kind, 'create');
    assert.equal(row.version_mode, 'live');
    assert.equal(row.published_version_id, null);
    assert.deepEqual(row.object_index, receivedIndex);
    const timeline = await events(id);
    assert.deepEqual(timeline.map(e => `${e.stage}/${e.role}/${e.outcome}`), [
      'plan/system/queued', 'plan/planner/started', 'plan/planner/ok', 'plan/artdirector/started', 'plan/artdirector/ok', 'build/builder/started', 'build/builder/ok',
      'validate/worker/started', 'validate/worker/error', 'repair/builder/started', 'repair/builder/ok',
      'validate/worker/started', 'validate/worker/ok', 'store/worker/started', 'store/worker/ok', 'done/worker/ok',
    ]);
    assert.deepEqual(timeline.flatMap(e => e.input_summary?.callBudgetRemaining ?? []), [2, 1, 0]);
    assert.deepEqual(timeline.at(-1)?.output_summary, { gameId: row.game_id, versionId: row.version_id });
    assert.ok(!JSON.stringify(timeline).includes(privateMarker));
    assert.ok(!JSON.stringify(timeline).includes(assetId));
    assert.equal(await work(), false);
  });

  await t.test('a still-invalid repair fails before staging and demo spends no live budget', async () => {
    const id = await enqueue();
    let builds = 0;
    assert.equal(await work({ demo: { ...demoModel, async build() { builds++; return null; } } }), true);
    await failed(id, 'INVALID_GAME_SPEC', 3);
    assert.equal(builds, 2);
    assert.equal((await events(id)).filter(e => e.stage === 'repair' && e.outcome === 'started').length, 1);
  });

  await t.test('store fault and failed version INSERT leave no game, version or success event', async () => {
    const before = await pool.query('SELECT id FROM games ORDER BY id');
    const store = await enqueue();
    assert.equal(await work({ async stageArtifact() { throw new Error(privateMarker); } }), true);
    const row = await failed(store, 'ARTIFACT_STORE_FAILED', 3);
    assert.ok(!JSON.stringify([row, await events(store)]).includes(privateMarker));
    const brokenIndex = await enqueue();
    assert.equal(await work({ async stageArtifact(input) {
      const result = await staged(input);
      result.index.manifest.sha256 = 'bad-hash'; // Real PG constraint fails after games INSERT.
      return result;
    } }), true);
    await failed(brokenIndex, 'GENERATION_FAILED', 3);
    for (const id of [store, brokenIndex]) {
      assert.ok(!(await events(id)).some(e => e.stage === 'done' || (e.stage === 'store' && e.outcome === 'ok')));
    }
    assert.deepEqual((await pool.query('SELECT id FROM games ORDER BY id')).rows, before.rows);
  });

  await t.test('concurrent claims are exclusive; stale tokens are fenced; demo can be reclaimed once', async () => {
    const id = await enqueue();
    const results = await Promise.all([claimNextJob(pool), claimNextJob(pool)]);
    assert.deepEqual(results.map(r => r.kind).sort(), ['claimed', 'idle']);
    const first = results.find(r => r.kind === 'claimed')?.job;
    assert.ok(first);
    assert.equal(first.id, id);
    assert.equal(first.attempts, 1);
    assert.equal(await renewLease(pool, first), true);
    await expire(id);
    assert.equal(await renewLease(pool, first), false);
    const second = await claim();
    assert.equal(second.id, id);
    assert.equal(second.attempts, 2);
    assert.notEqual(second.run_token, first.run_token);
    const store = stageStart('store', 'worker');
    assert.equal(await recordStage(pool, first, store), false);
    assert.equal(await beginModelStep(pool, first, stageStart('plan', 'planner')), 'stale');
    assert.equal(await failJob(pool, first, 'GENERATION_FAILED'), false);
    assert.equal(await recordStage(pool, second, store), true);
    const gameId = randomUUID(), versionId = randomUUID();
    const { index } = await staged({ gameId, versionId, cover: new Uint8Array([1]), spec: {} });
    assert.equal(await completeJob(pool, first, { gameId, versionId, index,
      title: 'Stale draft', instructions: 'None', tags: ['fixture'], summary: 'None' }, 1), false);
    assert.equal((await pool.query('SELECT id FROM games WHERE id = $1', [gameId])).rowCount, 0);
    await expire(id);
    assert.deepEqual(await claimNextJob(pool), { kind: 'expired' });
    assert.equal((await failed(id, 'LEASE_EXPIRED', 3)).attempts, 2);
    assert.equal(await work(), false);
  });

  await t.test('expired demo claims with a dispatched repair are not replayed', async () => {
    const id = await enqueue();
    const job = await claim();
    const repair = stageStart('repair', 'builder');
    assert.equal(await beginModelStep(pool, job, repair), 'started');
    assert.equal(await beginModelStep(pool, job, repair), 'repair');
    await expire(id);
    assert.equal(await work({ demo: uncalled }), true);
    assert.equal((await failed(id, 'LEASE_EXPIRED', 3)).attempts, 1);
    assert.equal((await events(id)).filter(e => e.stage === 'repair' && e.outcome === 'started').length, 1);
  });

  await t.test('unknown live response keeps its reservation and is never retried or repaired', async () => {
    const id = await enqueue({ mode: 'live' });
    let calls = 0;
    assert.equal(await work({ live: { ...demoModel, async build() {
      calls++;
      assert.equal((await state(id)).call_budget, 1);
      throw new GenerationError('MODEL_RESPONSE_UNKNOWN');
    } } }), true);
    await failed(id, 'MODEL_RESPONSE_UNKNOWN', 1);
    assert.ok(!(await events(id)).some(e => e.stage === 'repair'));
    assert.equal(await work({ live: uncalled }), false);
    assert.equal(calls, 1);
  });

  await t.test('expired live reservation is never replayed, even with an enabled provider', async () => {
    const id = await enqueue({ mode: 'live' });
    const job = await claim();
    assert.equal(await beginModelStep(pool, job, stageStart('plan', 'planner')), 'started');
    await expire(id);
    assert.equal(await work({ live: uncalled }), true);
    assert.equal((await failed(id, 'LEASE_EXPIRED', 2)).attempts, 1);
    const timeline = await events(id);
    assert.equal(timeline.filter(e => e.role === 'planner').length, 1);
    assert.equal(timeline.find(e => e.role === 'planner')?.input_summary?.callBudgetRemaining, 2);
  });

  await t.test('mode, seed, asset and budget guards block dispatch; reserved owner still runs demo', async () => {
    const disabled = liveModelFromEnv({ GENERATION_MODE: 'demo',
      MODEL_ENDPOINT: 'https://must-not-connect.invalid/v1/responses', MODEL_ID: 'fixture', MODEL_API_KEY: 'test-only' });
    assert.equal(disabled, undefined); // Exit before touching any socket even if the gate regresses.
    const queuedLive = await enqueue({ mode: 'live' });
    assert.equal(await work({ live: disabled, demo: uncalled }), true);
    await failed(queuedLive, 'LIVE_NOT_CONFIGURED', 3);
    const seedLive = await enqueue({ mode: 'live', ownerId: demoSeedOwner.id });
    assert.equal(await work({ live: uncalled }), true);
    await failed(seedLive, 'LIVE_SYSTEM_FORBIDDEN', 3);
    const zeroBudget = await enqueue({ mode: 'live', budget: 0 });
    assert.equal(await work({ live: uncalled }), true);
    await failed(zeroBudget, 'CALL_BUDGET_EXHAUSTED', 0);
    const unverified = await enqueue({ mode: 'live', assets: [randomUUID()] });
    assert.equal(await work({ live: uncalled, async readPlayerAsset() { throw new Error(privateMarker); } }), true);
    await failed(unverified, 'PLAYER_ASSET_UNAVAILABLE', 3);
    for (const id of [queuedLive, seedLive, zeroBudget, unverified]) {
      assert.equal((await events(id)).length, 2, 'only queued and terminal worker error');
    }
    const seedDemo = await enqueue({ ownerId: demoSeedOwner.id });
    assert.equal(await work({ live: uncalled, stageArtifact: staged }), true);
    const row = await state(seedDemo);
    assert.equal(row.status, 'succeeded');
    assert.equal(row.version_mode, 'demo');
    assert.equal(row.owner_id, demoSeedOwner.id);
    assert.equal(row.call_budget, 3);
    assert.equal(row.published_version_id, null);
  });

  await t.test('production Worker readiness and default-demo gate, with loopback-only endpoints', async t => {
    let requests = 0;
    const trap = createHttpServer((_request, response) => { requests++; response.writeHead(500).end(); });
    await new Promise<void>((ok, fail) => { trap.once('error', fail); trap.listen(0, '127.0.0.1', ok); });
    t.after(async () => {
      trap.closeAllConnections();
      await new Promise<void>((ok, fail) => trap.close(err => err ? fail(err) : ok()));
    });
    const address = trap.address();
    assert.ok(address && typeof address === 'object');
    const trapOrigin = `http://127.0.0.1:${address.port}`;
    const id = await enqueue({ mode: 'live' });
    const workerPort = await freePort();
    // Do not inherit production configuration. No trusted object or model is used.
    const child = spawn(process.execPath, ['apps/server/src/worker.ts'], {
      cwd: project, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: {
        ...env, PGHOST: '127.0.0.1', PGPORT: String(port), PGUSER: user, PGDATABASE: 'postgres', PGPASSWORD: 'fixture-unused',
        WORKER_PORT: String(workerPort), OBJECT_ENDPOINT: trapOrigin, OBJECT_PUBLIC_ENDPOINT: trapOrigin,
        OBJECT_BUCKET: 'fixture-bucket', OBJECT_ACCESS_KEY: 'fixture-only', OBJECT_SECRET_KEY: 'fixture-only',
        MODEL_ENDPOINT: `${trapOrigin}/responses`, MODEL_ID: 'fixture-model', MODEL_API_KEY: 'fixture-only',
      },
    });
    let stderr = '', spawnError: Error | undefined;
    child.on('error', err => { spawnError = err; });
    child.stderr.on('data', data => { stderr = (stderr + String(data)).slice(-3000); });
    const closed = new Promise<void>(done => child.once('close', () => done()));
    t.after(async () => { child.kill(); await closed; });
    const deadline = performance.now() + 15_000;
    let ready = false;
    do {
      if (spawnError) throw spawnError;
      assert.equal(child.exitCode, null, `Worker exited: ${stderr}`);
      const response = await fetch(`http://127.0.0.1:${workerPort}/health`, { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
      if (response?.ok) ready = (await response.json() as { ok?: boolean }).ok === true;
      else await response?.body?.cancel();
      if (ready && (await state(id)).status === 'failed') break;
      await sleep(100);
    } while (performance.now() < deadline);
    assert.equal(ready, true, `Worker readiness did not return 200: ${stderr}`);
    const heartbeat = await pool.query("SELECT 1 FROM service_heartbeats WHERE service = 'worker'");
    assert.equal(heartbeat.rowCount, 1);
    await failed(id, 'LIVE_NOT_CONFIGURED', 3);
    assert.equal(requests, 0, 'neither model nor object endpoint saw a request');
  });
});
