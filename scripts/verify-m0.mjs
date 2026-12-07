import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const web = new URL(process.env.TEST_WEB_ORIGIN ?? 'http://127.0.0.1:8080').origin;
const objects = new URL(process.env.TEST_OBJECT_ORIGIN ?? 'http://127.0.0.1:8333').origin;
const pathname = '/starport-private/diagnostics/m0/probe.json';
const actionTimeout = Number(process.env.TEST_BROWSER_TIMEOUT_MS || 30_000);
assert.ok(Number.isInteger(actionTimeout) && actionTimeout >= 5_000 && actionTimeout <= 120_000, 'test browser timeout range');
let step = 'browser launch';
let browser;
try {
  const browserTemp = new URL('../.local/browser-tmp/', import.meta.url);
  await mkdir(browserTemp, { recursive: true });
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = fileURLToPath(browserTemp);
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    channel: process.env.BROWSER_EXECUTABLE ? undefined : (process.env.BROWSER_CHANNEL || 'msedge'),
    headless: true, timeout: actionTimeout,
  });
  step = 'web and API readiness';
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(actionTimeout);
  const response = await page.goto(`${web}/diagnostics`, { waitUntil: 'domcontentloaded' });
  const webStatus = response?.status();
  step = `web diagnostics navigation (HTTP ${webStatus ?? 'missing'})`;
  assert.equal(webStatus, 200, 'web diagnostics page');
  step = 'API readiness from browser origin';
  const health = await page.evaluate(async timeout => {
    const r = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(timeout) });
    const body = await r.json().catch(() => null);
    return { status: r.status, flags: [body?.ok === true, body?.db === true, body?.objects === true] };
  }, Math.min(actionTimeout, 30_000));
  step = `API readiness from browser origin (HTTP ${health.status}; ok/db/objects ${health.flags.join('/')})`;
  assert.deepEqual(health, { status: 200, flags: [true, true, true] });

  step = 'signed direct GET and CORS';
  const signed = page.waitForResponse(res => {
    const url = new URL(res.url());
    return url.origin === objects && url.pathname === pathname && url.searchParams.has('X-Amz-Signature');
  });
  const [remote] = await Promise.all([
    signed, page.getByRole('button', { name: '运行对象存储探针' }).click(),
  ]);
  assert.equal(remote.status(), 200, 'browser signed GET');
  assert.equal(remote.request().method(), 'GET');
  assert.equal(await remote.request().headerValue('origin'), web);
  assert.equal(new URL(remote.url()).searchParams.get('X-Amz-Expires'), '60');
  assert.equal(await remote.headerValue('access-control-allow-origin'), web);
  assert.deepEqual(await remote.json(), { marker: 'starport-private-s3-v1' });
  const result = await page.getByTestId('probe-result').innerText();
  assert.match(result, /200 · 标记已核对/u);

  step = 'unsigned direct GET';
  // Navigation observes the real HTTP status even if a CORS policy hides error bodies from fetch.
  const unsignedTab = await context.newPage();
  const unsigned = await unsignedTab.goto(`${objects}${pathname}`, { timeout: actionTimeout });
  assert.equal(unsigned?.status(), 403, 'browser anonymous navigation');

  step = 'write redacted evidence';
  const evidence = { timestamp: new Date().toISOString(), browser: browser.version(), webOrigin: web,
    objectOrigin: objects, pathname, signedStatus: remote.status(), unsignedStatus: unsigned.status(),
    ttlSec: 60, markerMatched: true };
  const dir = new URL('../.local/', import.meta.url);
  await mkdir(dir, { recursive: true });
  await writeFile(new URL('m0-browser.json', dir), JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence, null, 2));
} catch (error) {
  // Playwright failures may include complete request URLs. Print only the phase and category.
  console.error(`M0 check failed at ${step} (${error.name}). No signed URLs printed.`);
  process.exitCode = 1;
} finally {
  await browser?.close();
}
