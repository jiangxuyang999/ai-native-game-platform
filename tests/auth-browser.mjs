// Browser regression against an already running M1 Web origin (loopback only).
// Creates one randomly named synthetic test account; never prints or writes its credentials.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const actionTimeout = Number(process.env.TEST_BROWSER_TIMEOUT_MS || 10_000);
assert.ok(Number.isInteger(actionTimeout) && actionTimeout >= 5_000 && actionTimeout <= 120_000, 'test browser timeout range');
let phase = 'prepare fixture';
let browser;
let fixture;
let temp;
let local;
let failureStatus;
function status(actual, expected) {
  if (actual !== expected) failureStatus = ` (HTTP ${actual ?? 'missing'}, expected ${expected})`;
  assert.equal(actual, expected);
}

try {
  if (process.env.AUTH_TEST_LOCAL_BROWSER === '1') {
    // Explicit local-only harness; the default (guest) path tests the real app shell and proxy.
    const { startAuthBrowserFixture } = await import('./auth-browser-fixture.mjs');
    fixture = await startAuthBrowserFixture();
  }
  const url = new URL(fixture?.origin ?? process.env.TEST_WEB_ORIGIN ?? 'http://127.0.0.1:8080');
  assert.ok(['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  assert.ok(!url.username && !url.password);
  const web = url.origin;
  const root = await realpath(fileURLToPath(new URL('..', import.meta.url)));
  local = join(root, '.local');
  await mkdir(local, { recursive: true });
  assert.equal(await realpath(local), local);
  temp = await mkdtemp(join(local, 'auth-browser-'));
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = temp;

  phase = 'launch Chromium';
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    channel: process.env.BROWSER_EXECUTABLE ? undefined : (process.env.BROWSER_CHANNEL || 'msedge'),
    args: ['--disable-background-networking', '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost, EXCLUDE [::1]'],
    headless: true,
  });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', (route) => new URL(route.request().url()).origin === web ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(actionTimeout);
  page.setDefaultNavigationTimeout(Math.max(30_000, actionTimeout));
  const protectedContent = page.getByTestId('create-workspace');
  const signedIn = page.getByTestId('current-user');
  const emailField = page.getByLabel('邮箱', { exact: true });
  const passwordField = page.getByLabel('密码', { exact: true });
  const apiMe = `${web}/api/auth/me`;
  const email = `auth-browser-${randomBytes(8).toString('hex')}@example.test`;
  const password = randomBytes(20).toString('base64url');

  async function submit(path, button, expected) {
    const [response] = await Promise.all([
      page.waitForResponse((res) => res.url() === `${web}/api/auth/${path}` && res.request().method() === 'POST'),
      page.getByRole('button', { name: button, exact: true }).click(),
    ]);
    status(response.status(), expected);
  }

  phase = 'anonymous Create';
  status((await page.goto(`${web}/create`))?.status(), 200);
  await emailField.waitFor({ state: 'visible' });
  assert.equal(await protectedContent.count(), 0);
  status((await context.request.get(apiMe)).status(), 401);

  phase = 'browser registration through the Web origin';
  await page.getByRole('button', { name: '没有账号？注册', exact: true }).click();
  await emailField.fill(email);
  await passwordField.fill(password);
  await submit('register', '注册', 201);
  await protectedContent.waitFor({ state: 'visible' });
  await signedIn.waitFor({ state: 'visible' });
  assert.ok((await signedIn.textContent())?.match(/玩家-[a-f0-9]{8}/), 'expected a public name independent of email');
  const cookies = await context.cookies(apiMe);
  const saved = cookies.find((cookie) => cookie.name === 'starport_session');
  assert.ok(saved?.httpOnly && saved.sameSite === 'Lax' && saved.path === '/api' && saved.secure === (url.protocol === 'https:'),
    'expected scope and flags on the actual stored cookie');

  phase = 'reload and direct Account navigation retain the session';
  status((await page.reload())?.status(), 200);
  await protectedContent.waitFor({ state: 'visible' });
  await signedIn.waitFor({ state: 'visible' });
  status((await page.goto(`${web}/account`))?.status(), 200);
  await signedIn.waitFor({ state: 'visible' });
  const replay = await browser.newContext();
  await replay.addCookies([saved]); // Separate jar proves server-side revocation independently of the clearing header.
  status((await replay.request.get(apiMe)).status(), 200);

  phase = 'untrusted Origin does not revoke the session';
  status((await context.request.post(`${web}/api/auth/logout`, { headers: { Origin: 'null' } })).status(), 403);
  status((await context.request.get(apiMe)).status(), 200);

  phase = 'logout and old-cookie rejection';
  await submit('logout', '退出登录', 204);
  await emailField.waitFor({ state: 'visible' });
  assert.ok(!(await context.cookies(apiMe)).some((cookie) => cookie.name === 'starport_session'), 'cookie cleared from browser');
  status((await replay.request.get(apiMe)).status(), 401);
  await replay.close();
  status((await page.goto(`${web}/create`))?.status(), 200);
  await emailField.waitFor({ state: 'visible' });
  assert.equal(await protectedContent.count(), 0);

  phase = 'wrong password and successful login';
  await emailField.fill(email);
  await passwordField.fill(`${password}x`);
  await submit('login', '登录', 401);
  await page.getByRole('alert').filter({ hasText: '邮箱或密码不正确。' }).waitFor();
  await passwordField.fill(password);
  await submit('login', '登录', 200);
  await protectedContent.waitFor({ state: 'visible' });
  await submit('logout', '退出登录', 204);
  await emailField.waitFor({ state: 'visible' });
  status((await context.request.get(apiMe)).status(), 401);
  console.log(`Auth Chromium passed (${fixture ? 'isolated test shell + real pg' : 'integrated Web + API'}): 201 register, reload/Account, 403 Origin, 204 logout, replay 401, 401/200 login, Create relocked.`);
} catch {
  // Playwright errors can contain data from requests or inputs. Report only the phase and HTTP status.
  console.error(`Auth Chromium failed at: ${phase}${failureStatus ?? ''}`);
  process.exitCode = 1;
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await fixture?.close();
    } finally {
      if (temp) {
        assert.equal(dirname(temp), local);
        assert.equal(await realpath(temp), temp);
        await rm(temp, { recursive: true });
      }
    }
  }
}
