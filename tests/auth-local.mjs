// Optional real PostgreSQL regression. Uses only a disposable project-local cluster.
// node tests/auth-local.mjs [--browser] [path-to-installed-pg-bin]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const wantsBrowser = process.argv.slice(2).includes('--browser');
const binArgs = process.argv.slice(2).filter((arg) => arg !== '--browser');
assert.ok(binArgs.length <= 1, 'usage: node tests/auth-local.mjs [--browser] [path-to-installed-pg-bin]');
// Some native Windows PostgreSQL distributions fail to bootstrap UTF-8 from non-ASCII
// paths. An optional *pre-existing* ASCII alias must resolve to this exact project.
const alias = process.env.AUTH_TEST_ASCII_ROOT;
const pgRoot = alias ? resolve(alias) : project;
if (alias) {
  assert.ok(process.platform === 'win32' && /^[\x20-\x7e]+$/.test(pgRoot));
  assert.equal(await realpath(pgRoot), project, 'PG path alias must resolve to this project');
}
const bin = resolve(pgRoot, binArgs[0] ?? '.local/native-tools/pgsql/bin');
const exe = (name) => join(bin, process.platform === 'win32' ? `${name}.exe` : name);
assert.ok(existsSync(exe('initdb')) && existsSync(exe('pg_ctl')), 'an existing PostgreSQL bin directory is required (no downloads)');
const local = join(project, '.local');
await mkdir(local, { recursive: true });
assert.equal(await realpath(local), local, 'test data parent must be the real project .local directory');
const fixture = await mkdtemp(join(local, 'auth-pg-'));
const data = join(fixture, 'db');
const pgFixture = join(pgRoot, relative(project, fixture));
const pgData = join(pgFixture, 'db');
const cluster = `starport-auth-${randomBytes(8).toString('hex')}`;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(PG|WEB_ORIGIN$|AUTH_TEST_|TMP$|TEMP$|TMPDIR$)/i.test(key)));
Object.assign(env, { TMP: pgFixture, TEMP: pgFixture, TMPDIR: pgFixture });

async function localPort() {
  const listener = createServer();
  try {
    await new Promise((ready, reject) => {
      listener.once('error', reject);
      listener.listen(0, '127.0.0.1', ready);
    });
    return listener.address().port;
  } finally {
    if (listener.listening) await new Promise((done) => listener.close(done));
  }
}

function pg(name, args) {
  const result = spawnSync(exe(name), args, { cwd: pgFixture, env, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  if (result.status !== 0) {
    // Only subprocess output from the dedicated fixture, not from an existing server.
    throw new Error(`${name} fixture command failed (${result.error?.code ?? result.status}):\n${result.stderr ?? ''}${result.stdout ?? ''}`);
  }
}

try {
  const port = await localPort();
  // Trust is confined to this loopback-only throwaway server with no real data.
  pg('initdb', ['-D', pgData, '-U', 'starport_auth_test', '--auth=trust', '--no-locale', '--encoding=UTF8']);
  pg('pg_ctl', ['-D', pgData, '-l', join(pgFixture, 'postgres.log'), '-w', '-t', '15', '-o',
    `-p ${port} -h 127.0.0.1 -c unix_socket_directories= -c cluster_name=${cluster}`, 'start']);
  const testEnv = { ...env, PGHOST: '127.0.0.1', PGPORT: String(port), PGUSER: 'starport_auth_test',
    PGDATABASE: 'postgres', AUTH_TEST_CLUSTER: cluster };
  function runNode(args, childEnv) {
    const result = spawnSync(process.execPath, args, {
      cwd: project, windowsHide: true, stdio: 'inherit', timeout: 150_000, env: childEnv,
    });
    if (result.error) throw result.error;
    return result.status ?? 1;
  }
  process.exitCode = runNode(['--test', 'tests/auth.test.ts'], testEnv);
  if (process.exitCode === 0 && wantsBrowser) {
    process.exitCode = runNode(['tests/auth-browser.mjs'], { ...testEnv, AUTH_TEST_LOCAL_BROWSER: '1' });
  }
} finally {
  // If stop or path verification fails, preserve the fixture rather than deleting live or unrelated data.
  assert.equal(dirname(fixture), local);
  assert.equal(await realpath(fixture), fixture);
  if (existsSync(data)) assert.equal(await realpath(data), data);
  if (existsSync(join(data, 'postmaster.pid'))) pg('pg_ctl', ['-D', pgData, '-m', 'fast', '-w', '-t', '15', 'stop']);
  assert.ok(!existsSync(join(data, 'postmaster.pid')), 'disposable server still running; preserving fixture');
  await rm(fixture, { recursive: true });
}
