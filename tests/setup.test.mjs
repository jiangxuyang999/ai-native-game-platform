import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const project = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const local = join(project, '.local');

async function fixture(t) {
  await mkdir(local, { recursive: true });
  assert.equal(await realpath(local), local, 'The fixture parent must be the project .local directory');
  const root = await mkdtemp(join(local, 'setup-test-'));
  t.after(async () => {
    assert.equal(dirname(root), local);
    assert.equal(await realpath(root), root, 'Refusing to remove a relocated fixture');
    await rm(root, { recursive: true });
  });

  const script = join(root, 'scripts', 'setup.mjs');
  await mkdir(dirname(script));
  await copyFile(join(project, 'scripts', 'setup.mjs'), script);

  function run(dataRoot) {
    const env = {};
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    if (dataRoot !== undefined) env.DATA_ROOT = dataRoot;
    const result = spawnSync(process.execPath, [script], {
      cwd: local, // Intentionally not the fixture project root.
      env,
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true,
    });
    assert.ifError(result.error);
    return result;
  }

  return { root, envPath: join(root, '.env'), run };
}

async function initializeMarker(dataRoot) {
  const db = join(dataRoot, 'db');
  await mkdir(db, { recursive: true });
  const marker = join(db, 'PG_VERSION');
  await writeFile(marker, '17\n', { flag: 'wx' });
  return marker;
}

test('creates credentials in an empty project and leaves the existing .env untouched on rerun', async (t) => {
  const { root, envPath, run } = await fixture(t);
  const created = run();
  assert.equal(created.status, 0, created.stderr);
  const original = await readFile(envPath, 'utf8');
  assert.ok(/^POSTGRES_PASSWORD=[0-9a-f]{48}$/m.test(original));
  assert.ok(/^OBJECT_ACCESS_KEY=[0-9a-f]{24}$/m.test(original));
  assert.ok(/^OBJECT_SECRET_KEY=[0-9a-f]{64}$/m.test(original));

  await initializeMarker(join(root, '.local', 'data'));
  const rerun = run();
  assert.equal(rerun.status, 0, rerun.stderr);
  assert.match(rerun.stdout, /left untouched/);
  assert.ok(await readFile(envPath, 'utf8') === original, 'Existing .env changed');
});

for (const [label, selectDataRoot] of [
  ['unset DATA_ROOT', () => undefined],
  ['empty DATA_ROOT', () => ''],
  ['relative DATA_ROOT', () => 'data #\u6d4b\u8bd5'],
  ['absolute DATA_ROOT', (root) => join(root, 'custom data')],
]) {
  test(`refuses to generate .env for initialized PostgreSQL with ${label}`, async (t) => {
    const { root, envPath, run } = await fixture(t);
    const dataRoot = selectDataRoot(root);
    const marker = await initializeMarker(resolve(root, dataRoot || '.local/data'));
    const result = run(dataRoot);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Cannot create \.env: found initialized PostgreSQL data/);
    assert.ok(result.stderr.includes(marker), 'Expected the selected PG_VERSION path in the warning');
    assert.match(result.stderr, /Restore the matching \.env.*DATA_ROOT.*Docker Compose/);
    await assert.rejects(lstat(envPath), { code: 'ENOENT' });
    assert.equal(await readFile(marker, 'utf8'), '17\n');
  });
}

test('allows a fresh explicit DATA_ROOT without touching the old default database', async (t) => {
  const { root, envPath, run } = await fixture(t);
  const marker = await initializeMarker(join(root, '.local', 'data'));
  const result = run('fresh-data');
  assert.equal(result.status, 0, result.stderr);
  assert.ok((await lstat(envPath)).isFile());
  assert.equal(await readFile(marker, 'utf8'), '17\n');
});
