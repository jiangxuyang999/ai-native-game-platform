import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import Fastify from 'fastify';
import type { LightMyRequestResponse } from 'fastify';
import { getSessionUser, registerAuthRoutes, requireUser, trustedWriteOrigin } from '../apps/server/src/auth/index.ts';
import { hashPassword, isPasswordInput, PasswordWorkLimitError, verifyPassword } from '../apps/server/src/auth/password.ts';
import { db } from '../apps/server/src/db.ts';

const httpOrigin = 'http://127.0.0.1:8080';
const httpsOrigin = 'https://auth.example.test';
const email = 'new.player+test@example.test';
const password = randomBytes(20).toString('base64url');
const credentials = { email, password };
const register = '/api/auth/register';
const login = '/api/auth/login';
const me = '/api/auth/me';
const logout = '/api/auth/logout';
const privateFixture = '/api/auth-test-only/private';

function makeApi(origin: string, rootGuard = true) {
  process.env.WEB_ORIGIN = origin; // This child test process only.
  const api = Fastify({ logger: false });
  if (rootGuard) api.addHook('onRequest', trustedWriteOrigin);
  registerAuthRoutes(api);
  // Test-only fixtures exercise reuse and do not ship with production routes.
  api.post(privateFixture, async (request, reply) => {
    const user = await requireUser(request, reply);
    return user ? { ownerId: user.id } : reply;
  });
  api.get('/api/auth-test-only/public', async (request) => ({ user: await getSessionUser(request) }));
  return api;
}

function errorIs(response: LightMyRequestResponse, status: number, code: string): { code: string; message: string } {
  assert.equal(response.statusCode, status);
  assert.equal(response.headers['cache-control'], 'no-store');
  const { error } = response.json();
  assert.equal(error.code, code);
  assert.ok(typeof error.message === 'string' && error.message.length > 0);
  assert.ok(typeof error.requestId === 'string' && error.requestId.length > 0);
  assert.ok(response.headers['set-cookie'] === undefined, 'an error response must not emit a session cookie');
  return { code: error.code, message: error.message };
}

function sessionCookie(response: LightMyRequestResponse, secure: boolean, clearing = false): string {
  const value = response.headers['set-cookie'];
  const cookie = Array.isArray(value) && value.length === 1 ? value[0] : value;
  assert.ok(typeof cookie === 'string', 'expected one Set-Cookie header');
  assert.ok(cookie.includes('; HttpOnly') && cookie.includes('; SameSite=Lax') && cookie.includes('; Path=/api'), 'session attributes');
  assert.ok(!cookie.includes('; Domain=') && cookie.includes('; Secure') === secure, 'cookie scope and protocol');
  assert.ok(cookie.includes(clearing ? '; Max-Age=0;' : '; Max-Age=604800'), 'cookie lifetime');
  const pair = cookie.split(';')[0] ?? '';
  assert.ok(clearing ? pair === 'starport_session=' : /^starport_session=[\w-]{43}$/.test(pair), 'opaque session cookie');
  return pair;
}

function hashCookie(pair: string): Buffer {
  return createHash('sha256').update(pair.slice(pair.indexOf('=') + 1), 'ascii').digest();
}

test('scrypt uses independent salts, preserves the input, and bounds bytes and in-flight work', async () => {
  assert.equal(isPasswordInput(''), false);
  assert.equal(isPasswordInput('\ud800'), false);
  assert.equal(isPasswordInput('牌'.repeat(43)), false);
  assert.equal(isPasswordInput('x'.repeat(128)), true);
  const input = ` ${password} 职 `;
  const first = hashPassword(input);
  const second = hashPassword(input);
  await assert.rejects(hashPassword(input), PasswordWorkLimitError);
  const [a, b] = await Promise.all([first, second]);
  assert.ok(a !== b, 'same password should get different salted records');
  assert.equal(await verifyPassword(input, a), true);
  assert.equal(await verifyPassword(input.trim(), a), false);
  assert.equal(await verifyPassword(input, null), false);
  assert.equal(await verifyPassword(input, 'invalid-record'), false);
});

test('standalone Auth rejects bad origins before parsing, and rejects invalid inputs without hitting pg', async (t) => {
  const api = makeApi(httpOrigin, false);
  t.after(() => api.close());
  const badOrigins = [undefined, 'null', 'http://localhost:8080', 'http://127.0.0.1:8081',
    'https://127.0.0.1:8080', [httpOrigin, httpOrigin], `${httpOrigin}, ${httpOrigin}`];
  for (const url of [register, login, logout]) {
    for (const origin of badOrigins) {
      const headers: Record<string, string | string[]> = {
        host: '127.0.0.1:8080', 'x-forwarded-proto': 'http', referer: `${httpOrigin}/`, 'content-type': 'application/json',
      };
      if (origin !== undefined) headers.origin = origin;
      errorIs(await api.inject({ method: 'POST', url, headers, payload: '{' }), 403, 'ORIGIN_FORBIDDEN');
    }
  }
  const headers = { origin: httpOrigin, 'content-type': 'application/json' };
  for (const invalidEmail of ['a@@example.test', '.a@example.test', 'a@-example.test', 'a@invalid', '邮箱@example.test']) {
    errorIs(await api.inject({ method: 'POST', url: register, headers, payload: { email: invalidEmail, password } }), 400, 'INVALID_EMAIL');
  }
  errorIs(await api.inject({ method: 'POST', url: register, headers, payload: { email: ' Curated@System.Invalid ', password } }), 400, 'RESERVED_EMAIL');
  for (const invalidPassword of ['short', '牌'.repeat(43), { value: 12 }]) {
    errorIs(await api.inject({ method: 'POST', url: register, headers, payload: { email, password: invalidPassword } }), 400, 'INVALID_PASSWORD');
  }
  errorIs(await api.inject({ method: 'POST', url: register, headers, payload: { email, password: 'x'.repeat(5000) } }), 413, 'INVALID_REQUEST');
  errorIs(await api.inject({ method: 'GET', url: me }), 401, 'AUTH_REQUIRED');
  const duplicate = `starport_session=${randomBytes(32).toString('base64url')}`;
  errorIs(await api.inject({ method: 'GET', url: me, headers: { cookie: `${duplicate}; ${duplicate}` } }), 401, 'AUTH_REQUIRED');
  const out = await api.inject({ method: 'POST', url: logout, headers: { origin: httpOrigin } });
  assert.equal(out.statusCode, 204);
  sessionCookie(out, false, true);
});

test('root guard and requireUser protect other write routes without restricting public GET', async (t) => {
  const api = makeApi(httpOrigin);
  t.after(() => api.close());
  errorIs(await api.inject({ method: 'POST', url: privateFixture }), 403, 'ORIGIN_FORBIDDEN');
  errorIs(await api.inject({ method: 'POST', url: privateFixture, headers: { origin: httpOrigin } }), 401, 'AUTH_REQUIRED');
  const response = await api.inject('/api/auth-test-only/public');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { user: null });
});

test('non-loopback HTTP configuration is refused before serving Auth', async (t) => {
  const api = Fastify();
  t.after(() => api.close());
  process.env.WEB_ORIGIN = 'http://auth.example.test';
  assert.throws(() => registerAuthRoutes(api), /HTTPS outside loopback/);
});

const cluster = process.env.AUTH_TEST_CLUSTER;
test('V1 Auth against disposable PostgreSQL (Fastify inject; real SQL and crypto)', { skip: !cluster }, async (t) => {
  t.after(() => db.end());
  // The runner creates this cluster itself. Refuse to run any DDL against an existing/shared server.
  assert.ok(cluster && /^starport-auth-[a-f0-9]{16}$/.test(cluster));
  assert.equal(process.env.PGHOST, '127.0.0.1');
  const { rows: [target] } = await db.query(`
    SELECT current_setting('cluster_name') AS cluster, current_database() AS database, current_user AS role
  `);
  assert.equal(target?.cluster, cluster);
  assert.equal(target?.database, 'postgres');
  assert.equal(target?.role, 'starport_auth_test');
  for (const name of ['001_services.sql', '002_auth.sql']) {
    await db.query(await readFile(new URL(`../infra/migrations/${name}`, import.meta.url), 'utf8'));
  }
  const api = makeApi(httpOrigin);
  t.after(() => api.close());
  const post = (url: string, payload?: object, cookie?: string, origin = httpOrigin) => api.inject({
    method: 'POST', url, payload, headers: { origin, ...(cookie ? { cookie } : {}) },
  });
  const who = (cookie: string) => api.inject({ method: 'GET', url: me, headers: { cookie } });
  let first = '';
  let second = '';
  let id = '';
  let displayName = '';

  await t.test('registration is atomic, deduplicates concurrent normalized variants, and stores only hashes', async () => {
    const rows = await Promise.all([post(register, credentials), post(register, { email: ` ${email.toUpperCase()} `, password })]);
    assert.deepEqual(rows.map((response) => response.statusCode).sort(), [201, 409]);
    const success = rows.find((response) => response.statusCode === 201)!;
    const duplicate = rows.find((response) => response.statusCode === 409)!;
    errorIs(duplicate, 409, 'EMAIL_IN_USE');
    first = sessionCookie(success, false);
    const user = success.json();
    id = user.id;
    displayName = user.displayName;
    assert.match(displayName, /^玩家-[a-f0-9]{8}$/);
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(user, { id, email, displayName });
    const { rows: [row] } = await db.query(`
      SELECT u.password_hash, s.token_hash, s.revoked_at,
        s.expires_at BETWEEN now() + interval '6 days 23 hours' AND now() + interval '7 days' AS lifetime_ok
      FROM users u JOIN sessions s ON s.user_id = u.id WHERE u.email_normalized = $1
    `, [email]);
    assert.ok(row?.password_hash.startsWith('scrypt-v1$') && !row.password_hash.includes(password), 'stored password is a salted hash');
    assert.ok(hashCookie(first).equals(row?.token_hash), 'stored session is the digest, not the cookie');
    assert.equal(row?.revoked_at, null);
    assert.equal(row?.lifetime_ok, true);
    assert.equal((await db.query('SELECT 1 FROM sessions WHERE user_id = $1', [id])).rowCount, 1);
  });

  await t.test('refresh and protected access recognize the current user, not headers or forged cookies', async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await who(first);
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers['cache-control'], 'no-store');
      assert.ok(response.headers['set-cookie'] === undefined, 'me should not refresh token lifetime');
      assert.deepEqual(response.json(), { id, email, displayName });
    }
    const protectedResponse = await api.inject({ method: 'POST', url: privateFixture,
      headers: { cookie: first, origin: httpOrigin, 'x-user-id': 'untrusted' } });
    assert.equal(protectedResponse.statusCode, 200);
    assert.deepEqual(protectedResponse.json(), { ownerId: id });
    const fake = `starport_session=${randomBytes(32).toString('base64url')}`;
    errorIs(await who(fake), 401, 'AUTH_REQUIRED');
  });

  await t.test('login masks wrong, missing and system-disabled accounts and issues a fresh real session on success', async () => {
    const system = 'curated@system.invalid';
    await db.query('INSERT INTO users (email_normalized, display_name, password_hash) VALUES ($1, $2, NULL)', [system, 'Starport']);
    await assert.rejects(db.query(`UPDATE users SET password_hash = 'disabled-test' WHERE email_normalized = $1`, [system]), { code: '23514' });
    assert.equal((await db.query('SELECT 1 FROM auth_identities')).rowCount, 0);
    const wrong = errorIs(await post(login, { email, password: `${password}x` }), 401, 'INVALID_CREDENTIALS');
    const missing = errorIs(await post(login, { email: 'missing@example.test', password }), 401, 'INVALID_CREDENTIALS');
    const disabled = errorIs(await post(login, { email: system, password }), 401, 'INVALID_CREDENTIALS');
    assert.deepEqual(wrong, missing);
    assert.deepEqual(disabled, missing);
    const response = await post(login, { email: email.toUpperCase(), password });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { id, email, displayName });
    second = sessionCookie(response, false);
    assert.ok(first !== second, 'a successful login creates a fresh token');
  });

  await t.test('foreign Origin cannot revoke a valid session; successful logout revokes only that cookie', async () => {
    errorIs(await post(logout, undefined, first, 'http://127.0.0.1:8333'), 403, 'ORIGIN_FORBIDDEN');
    assert.equal((await who(first)).statusCode, 200);
    const response = await post(logout, undefined, first);
    assert.equal(response.statusCode, 204);
    sessionCookie(response, false, true);
    assert.equal((await db.query('SELECT 1 FROM sessions WHERE token_hash = $1 AND revoked_at IS NOT NULL', [hashCookie(first)])).rowCount, 1);
    errorIs(await who(first), 401, 'AUTH_REQUIRED');
    errorIs(await post(privateFixture, undefined, first), 401, 'AUTH_REQUIRED');
    assert.equal((await post(logout, undefined, first)).statusCode, 204);
    assert.equal((await who(second)).statusCode, 200);
  });

  await t.test('DB write failures roll back registration and do not falsely signal successful logout', async () => {
    // Intentional failure on the throwaway database only: real PG transaction, not a mocked query.
    await db.query('ALTER TABLE sessions ADD CONSTRAINT auth_test_reject_writes CHECK (false) NOT VALID');
    try {
      const rollbackEmail = 'rollback@example.test';
      errorIs(await post(register, { email: rollbackEmail, password }), 500, 'INTERNAL');
      assert.equal((await db.query('SELECT 1 FROM users WHERE email_normalized = $1', [rollbackEmail])).rowCount, 0);
      errorIs(await post(logout, undefined, second), 500, 'INTERNAL');
      assert.equal((await who(second)).statusCode, 200);
    } finally {
      await db.query('ALTER TABLE sessions DROP CONSTRAINT auth_test_reject_writes');
    }
    await db.query("UPDATE sessions SET expires_at = CURRENT_TIMESTAMP - interval '1 second' WHERE token_hash = $1", [hashCookie(second)]);
    errorIs(await who(second), 401, 'AUTH_REQUIRED');
    errorIs(await post(privateFixture, undefined, second), 401, 'AUTH_REQUIRED');
  });

  await t.test('an HTTPS deployment emits and clears cookies with Secure', async () => {
    const httpsApi = makeApi(httpsOrigin);
    try {
      const headers = { origin: httpsOrigin };
      const result = await httpsApi.inject({ method: 'POST', url: login, headers, payload: credentials });
      assert.equal(result.statusCode, 200);
      const cookie = sessionCookie(result, true);
      const response = await httpsApi.inject({ method: 'POST', url: logout, headers: { ...headers, cookie } });
      assert.equal(response.statusCode, 204);
      sessionCookie(response, true, true);
    } finally {
      await httpsApi.close();
      process.env.WEB_ORIGIN = httpOrigin;
    }
  });
});
